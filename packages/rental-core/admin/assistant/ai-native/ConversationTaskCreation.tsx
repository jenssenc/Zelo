import { useNavigate, useRentalAssistant } from "../host";
/** One explicit original-turn metadata action. Mounting and recovery never start
 * a Task or model; hidden/scope-changed reads retract their displayed result.
 * The created Task can open its registered reader only after fresh admission
 * and snapshot checks. Its GUI return state carries the original Task locator. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, type AiConversationTurnObservationDraft } from '@rental-os/shared';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';

import { ActionButton, Alert, ConfirmAction } from "@rental-os/platform-admin/ui";
import { ConversationTaskCreationSession } from './conversation-task-creation-session';
import { ConversationOrderExecution } from './ConversationOrderExecution';
import { ConversationOpeningExecution } from './ConversationOpeningExecution';
import { ConversationQuoteExecution } from './ConversationQuoteExecution';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { conversationReadAccessDenied } from './conversation-read-errors';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';

export function ConversationTaskCreation({ identity, conversationId, turn, current, onChanged }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; current: () => boolean; onChanged: () => void;
}) {
  const { aiConversationsApi, aiTaskCenterApi, APP_ROUTES, canAccessRoute, currentSessionSignal, currentSessionEpoch } = useRentalAssistant();

  const { t, locale } = useAiManagementLocale(), navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const signal = currentSessionSignal(), epoch = currentSessionEpoch();
  const scope = useRef({ identity, conversationId, turn, current, onChanged, signal, epoch });
  scope.current = { identity, conversationId, turn, current, onChanged, signal, epoch };
  const mounted = useRef(true);
  const owns = () => mounted.current && scope.current.identity === identity && scope.current.conversationId === conversationId
    && scope.current.turn.admissionKey === turn.admissionKey && scope.current.turn.capabilityCode === turn.capabilityCode
    && scope.current.turn.capabilityVersion === turn.capabilityVersion && scope.current.signal === signal
    && currentSessionSignal() === signal && currentSessionEpoch() === epoch && !signal.aborted;
  const active = () => owns() && !document.hidden && scope.current.current();
  const navigationFlight = useRef<AbortController | null>(null);
  const [navigationFailure, setNavigationFailure] = useState(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, [identity, conversationId, signal, epoch]);
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* no durable locator, no create */ }
    return new ConversationTaskCreationSession(conversationId, aiConversationsApi, active, storage,
    `ai-conversation-task-creation:${identity}:${conversationId}:${turn.admissionKey}`);
  }, [identity, conversationId, turn.admissionKey, turn.capabilityCode, turn.capabilityVersion, signal, epoch]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => { session.activate(); return () => session.dispose(); }, [session]);
  useEffect(() => {
    const clear = () => { session.retract(); navigationFlight.current?.abort(); navigationFlight.current = null; setNavigationFailure(false); };
    clear(); document.addEventListener('visibilitychange', clear); signal.addEventListener('abort', clear);
    return () => { clear(); document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', clear); };
  }, [session, signal]);
  const allowed = active();
  useEffect(() => {
    if (!allowed) { session.retract(); navigationFlight.current?.abort(); navigationFlight.current = null; }
  }, [session, allowed]);
  const run = async (create: boolean) => {
    if (!active() || navigationFlight.current) throw Error('AI_SCOPE_CHANGED');
    const value = await (create ? session.create(scope.current.turn) : session.reconcile());
    if (active()) scope.current.onChanged();
    return value;
  };
  const observedTask = state.recovery?.task.state === 'observed' ? state.recovery.task : turn.task;
  const taskRoute = APP_ROUTES.aiTasks;
  const openTask = async () => {
    if (!active() || state.busy || navigationFlight.current || !observedTask || !taskRoute || !canAccessRoute(taskRoute)) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); navigationFlight.current = controller;
    const activeSignal = AbortSignal.any([signal, controller.signal]);
    const sourceTurn = scope.current.turn, expected = { ...sourceTurn, task: { taskId: observedTask.taskId, runId: observedTask.runId } };
    const check = () => {
      if (!active() || activeSignal.aborted || navigationFlight.current !== controller || !canAccessRoute(taskRoute)
        || !displaySame(scope.current.turn, sourceTurn)) throw Error('AI_SCOPE_CHANGED');
    };
    const admission = async () => {
      check();
      const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: expected.admissionKey };
      const value = await aiConversationsApi.admission(query, activeSignal); check();
      if (!validateAiConversationAdmissionDraft(value, query)) throw Error('AI_REVISION_CONFLICT');
      if (!value.result) throw Error('AI_RESULT_UNKNOWN');
      if (!displaySame(value.result, expected)) throw Error('AI_REVISION_CONFLICT');
    };
    setNavigationFailure(false);
    let checkingOriginal = true;
    try {
      await admission();
      const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(observedTask.taskId, activeSignal), observedTask.taskId); check();
      if (snapshot.sceneCode !== expected.capabilityCode || snapshot.sceneVersion !== expected.capabilityVersion) throw Error('AI_REVISION_CONFLICT');
      await admission();
      const after = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(observedTask.taskId, activeSignal), observedTask.taskId); check();
      if (taskCenterSnapshotKey(after) !== taskCenterSnapshotKey(snapshot)) throw Error('AI_REVISION_CONFLICT');
      checkingOriginal = false;
      const origin = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: observedTask.taskId });
      check();
      await navigate(`${taskRoute.path}?taskId=${encodeURIComponent(observedTask.taskId)}`, { state: origin });
    } catch (error) {
      if (checkingOriginal && owns() && conversationReadAccessDenied(error, false)) { session.retract(); scope.current.onChanged(); }
      if (active() && !activeSignal.aborted && navigationFlight.current === controller) setNavigationFailure(true);
      throw error;
    } finally { if (navigationFlight.current === controller) navigationFlight.current = null; }
  };
  const canCreate = ['order_explanation', 'opening_diagnosis', 'quote_clarification'].includes(turn.capabilityCode) && turn.material === 'retained' && !turn.task && !('creation' in turn);
  if (!allowed) return null;
  return <section aria-label={t('原轮次任务创建')} aria-busy={state.busy}>
    <p>{t('只创建原请求的任务元数据，不启动计划、模型或业务；后续执行须另行明确操作。')}</p>
    {!state.locked && <ConfirmAction label={t('明确创建原任务')} disabled={state.busy || !canCreate}
      prompt={t('为此原轮次创建任务元数据？本次不会调用模型或执行业务。')} onConfirm={() => run(true)} />}
    {state.locked && <ActionButton label={t('核对原任务创建')} disabled={state.busy} onAction={() => run(false)} />}
    {state.feedback === 'unknown' && <Alert type="warning" title={t('原任务创建待核对；未观察到任务不证明未创建，不重发创建请求。')} />}
    {observedTask && taskRoute && canAccessRoute(taskRoute) && <ActionButton variant="secondary" disabled={state.busy}
      label={label('查看已创建原任务', 'View the created task')} pendingLabel={label('正在核对原任务…', 'Checking the original task…')}
      successLabel={label('已打开原任务', 'Original task opened')} onAction={openTask} />}
    {navigationFailure && <Alert type="warning" title={label('原任务暂不可打开，请核对原任务创建与当前轮次。',
      'The original task cannot be opened. Check its creation receipt and the current turn.')} />}
    {turn.capabilityCode === 'order_explanation' && state.recovery?.task.state === 'observed' && <ConversationOrderExecution identity={identity} conversationId={conversationId}
      turn={{ ...turn, task: { taskId: state.recovery.task.taskId, runId: state.recovery.task.runId } }} current={active} />}
    {turn.capabilityCode === 'opening_diagnosis' && state.recovery?.task.state === 'observed' && <ConversationOpeningExecution identity={identity} conversationId={conversationId}
      turn={{ ...turn, task: { taskId: state.recovery.task.taskId, runId: state.recovery.task.runId } }} current={active} />}
    {turn.capabilityCode === 'quote_clarification' && state.recovery?.task.state === 'observed' && <ConversationQuoteExecution identity={identity} conversationId={conversationId}
      turn={{ ...turn, task: { taskId: state.recovery.task.taskId, runId: state.recovery.task.runId } }} current={active} />}
    {state.recovery?.task.state === 'observed' && <p role="status">{t('已观察原任务元数据，不代表模型或业务已执行。')}
      {' '}{safeDisplayText(state.recovery.task.taskId, 191)}</p>}
  </section>;
}
