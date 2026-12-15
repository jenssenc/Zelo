/** Open the registered task GUI after re-reading its original Admission and
 * current Task. This carries the shared return locator and grants no takeover,
 * cancellation or new execution. The destination owns its own business reads. */
import { useLayoutEffect, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  type AiConversationTurnObservationDraft, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import { useNavigate, useRentalAssistant } from '../host';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';

export function ConversationTaskHandoff({ identity, conversationId, turn, snapshot, visible, current,
  onAccessDenied, onAdmissionChanged }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; snapshot: AiTaskSnapshotDraft;
  visible: boolean; current(): boolean; onAccessDenied(): void; onAdmissionChanged(): void;
}) {
  const { aiConversationsApi, aiTaskCenterApi, APP_ROUTES, canAccessRoute, useAuthStore,
    currentSessionEpoch, currentSessionSignal } = useRentalAssistant();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation(), auth = useAuthStore();
  const { t, locale } = useAiManagementLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const epoch = currentSessionEpoch(), session = currentSessionSignal();
  const actorOf = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, epoch]);
  const actor = actorOf(auth), admissionOwner = JSON.stringify([identity, actor, conversationId, turn]);
  const basis = taskCenterSnapshotKey(snapshot), owner = JSON.stringify([admissionOwner, basis]);
  const route = APP_ROUTES.aiTasks;
  const eligible = validateAiConversationTurnDraft(turn) && !!turn.task && !('creation' in turn)
    && snapshot.taskId === turn.task.taskId && snapshot.sceneCode === turn.capabilityCode && snapshot.sceneVersion === turn.capabilityVersion;
  const scope = useRef({ owner, admissionOwner, visible, current, route, onAccessDenied, onAdmissionChanged });
  scope.current = { owner, admissionOwner, visible, current, route, onAccessDenied, onAdmissionChanged };
  const mounted = useRef(false), flight = useRef<AbortController | null>(null);
  const [view, setView] = useState<{ owner: string; busy: boolean; error: 'changed' | 'unavailable' | null }>({ owner, busy: false, error: null });
  const owns = () => {
    const now = useAuthStore.getState();
    return mounted.current && scope.current.admissionOwner === admissionOwner && currentSessionEpoch() === epoch
      && currentSessionSignal() === session && !session.aborted && now.sessionVerified && !!now.token && !!now.user
      && !now.user.isSaasAdmin && !!now.tenant?.tenantId && !!now.currentWorkspaceId && actorOf(now) === actor;
  };
  const active = () => owns() && eligible && scope.current.owner === owner && scope.current.visible && !document.hidden
    && scope.current.current() && !!route && scope.current.route?.path === route.path && canAccessRoute(route);
  const clear = () => { flight.current?.abort(); flight.current = null; setView({ owner, busy: false, error: null }); };
  const allowed = eligible && visible && !document.hidden && current() && !session.aborted
    && currentSessionEpoch() === epoch && currentSessionSignal() === session && auth.sessionVerified && !!auth.token
    && !!auth.user && !auth.user.isSaasAdmin && !!auth.tenant?.tenantId && !!auth.currentWorkspaceId && !!route && canAccessRoute(route);
  useLayoutEffect(() => {
    mounted.current = true; clear();
    const revoke = () => { if (!active()) clear(); };
    const unsubscribe = useAuthStore.subscribe(revoke);
    session.addEventListener('abort', clear); document.addEventListener('visibilitychange', clear);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      unsubscribe(); session.removeEventListener('abort', clear); document.removeEventListener('visibilitychange', clear);
    };
  }, [owner, session, allowed]);
  const open = async () => {
    if (!active() || flight.current || !turn.task || !route) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, session]);
    const reading = () => active() && !signal.aborted && flight.current === controller;
    const check = () => { if (!reading()) throw Error('AI_SCOPE_CHANGED'); };
    const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
    const verifyAdmission = async () => {
      check();
      const value = await aiConversationsApi.admission(query, signal);
      const verified = validateAiConversationAdmissionDraft(value, query);
      if (verified && value.result && !displaySame(value.result, turn)) {
        if (owns()) { clear(); scope.current.onAdmissionChanged(); }
        throw Error('AI_REVISION_CONFLICT');
      }
      check(); if (!verified) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!value.result) throw Error('AI_RESULT_UNKNOWN');
    };
    const verifyTask = async () => {
      const value = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(snapshot.taskId, signal), snapshot.taskId); check();
      if (taskCenterSnapshotKey(value) !== basis) throw Error('AI_REVISION_CONFLICT');
    };
    setView({ owner, busy: true, error: null });
    let readingOriginal = true;
    try {
      await verifyAdmission(); await verifyTask();
      await verifyAdmission(); await verifyTask();
      check();
      const origin = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: snapshot.taskId });
      check(); readingOriginal = false;
      await navigate(`${route.path}?taskId=${encodeURIComponent(snapshot.taskId)}`, { state: origin });
    } catch (error) {
      if (readingOriginal && owns() && conversationReadAccessDenied(error, false)) { clear(); scope.current.onAccessDenied(); }
      else if (reading()) setView({ owner, busy: false, error: conversationReceiptUnavailable(error) ? 'changed' : 'unavailable' });
      throw error;
    } finally {
      if (flight.current === controller) {
        flight.current = null;
        if (owns()) setView(previous => previous.owner === owner ? { ...previous, busy: false } : previous);
      }
    }
  };
  if (!allowed) return null;
  const shown = view.owner === owner ? view : { busy: false, error: null };
  return <section aria-label={label('原任务管理入口', 'Original task management')} aria-busy={shown.busy}>
    <ActionButton type="button" variant="secondary" disabled={shown.busy} onAction={open}
      label={label('在原任务中处理', 'Open original task controls')}
      pendingLabel={label('正在核对原任务…', 'Checking the original task…')}
      successLabel={label('已打开原任务', 'Original task opened')} />
    {turn.capabilityCode === 'opening_diagnosis' && <p className="operator-caption">
      {label('规则、日历和分区提案可在原任务中核对并继续办理。', 'Review and continue rule, calendar and section proposals in the original task.')}
    </p>}
    {shown.error && <Alert type="warning" title={shown.error === 'changed'
      ? label('原任务依据已变化，请重读原对话后打开。', 'The original task changed. Read the conversation again before opening it.')
      : label('原任务暂时无法打开，可再次核对。', 'The original task could not be opened. Check it again.')} />}
  </section>;
}
