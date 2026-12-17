import { useRentalAssistant } from "../host";
/** Opening diagnosis uses the original model host and read-only task results.
 * Starting is explicit; it cannot save/publish configuration or grant approval.
 * A retained start marker permits observation, never a second dispatch. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { AI_TASK_RULE_DRAFT_READ_PERMISSIONS, type AiConversationTurnObservationDraft } from '@rental-os/shared';

import { ActionButton, Alert, ConfirmAction } from "@rental-os/platform-admin/ui";
import { ConversationOpeningExecutionSession } from './conversation-opening-execution-session';
import { ConversationResult } from './ConversationResult';
import { ConversationExecutionStatus } from './ConversationExecutionStatus';
import { useOriginalExecutionConfirmation } from './useOriginalExecutionConfirmation';
import { useVisibleObservationHost } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost";
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";

import { TaskRuleDraft } from "../../task-center/TaskRuleDraft";

export function ConversationOpeningExecution({ identity, conversationId, turn, current, showResult = true }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; current: () => boolean; showResult?: boolean;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const visible = useVisibleObservationHost();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const { t } = useAiManagementLocale();
  const readIdentity = JSON.stringify([identity, conversationId, turn]);
  const actorKey = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId,
    value.user, Boolean(value.token), value.sessionVerified]);
  const actor = actorKey(auth), owner = JSON.stringify([readIdentity, epoch, actor]);
  const scope = useRef({ owner, current }); scope.current = { owner, current };
  const resultSection = useRef<HTMLElement | null>(null);
  const owns = () => scope.current.owner === owner && !signal.aborted && currentSessionEpoch() === epoch
    && currentSessionSignal() === signal && actorKey(useAuthStore.getState()) === actor;
  const active = () => owns() && auth.sessionVerified && !!auth.token && !document.hidden && scope.current.current();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* no durable original reference means no start */ }
    return new ConversationOpeningExecutionSession(conversationId, aiConversationsApi, active, storage,
      `ai-conversation-opening-start:${identity}:${conversationId}:${turn.admissionKey}`);
  }, [owner, signal]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const confirmation = useOriginalExecutionConfirmation(state, session.snapshot, active);
  useEffect(() => { session.activate(); return () => session.dispose(); }, [session]);
  useEffect(() => {
    const clear = () => session.retract();
    const unsubscribe = useAuthStore.subscribe(() => { if (!owns()) clear(); });
    document.addEventListener('visibilitychange', clear); signal.addEventListener('abort', clear);
    return () => { session.retract(); unsubscribe(); document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', clear); };
  }, [session]);
  const allowed = active();
  useEffect(() => { if (!allowed) session.retract(); }, [allowed, session]);
  if (!allowed) return null;
  return <section aria-label={t('开业诊断执行')} aria-busy={state.busy}>
    <p>{t('诊断读取所选分区并调用模型，产生用量；保存或发布配置须另行确认。')}</p>
    <ActionButton label={t(state.locked ? '核对原开业诊断' : '读取开业诊断准备')} disabled={state.busy}
      onAction={() => state.locked ? session.reconcile() : session.inspect(turn)} />
    {state.ready && <ConfirmAction label={t('启动开业诊断')} disabled={state.busy}
      onStateChange={confirmation.onStateChange}
      prompt={t('启动此原任务的开业诊断？可能产生模型费用，不修改或发布配置。')} onConfirm={async () => {
        confirmation.requireCurrent();
        const key = turn.task ? visible?.begin({ taskId: turn.task.taskId, runId: turn.task.runId,
        trigger: 'original_model_start', originKey: turn.original.inputRef, conversationId, turnId: turn.turnId }) ?? null : null;
        try { await session.start(); if (!session.snapshot().acknowledgement || session.snapshot().feedback === 'unknown') visible?.cancel(key); }
        catch (error) { visible?.cancel(key); throw error; } }} />}
    {state.acknowledgement && <ConversationExecutionStatus execution={state.acknowledgement.execution}
      resultTarget={showResult ? resultSection : undefined}
      current={() => active() && session.snapshot().acknowledgement === state.acknowledgement} />}
    {state.feedback === 'unknown' && <Alert type="warning" title={t('开业诊断待核对，请读取原结果；不会自动重新调用模型。')} />}
    {turn.capabilityCode === 'opening_diagnosis' && turn.material === 'retained' && turn.task && !('creation' in turn)
      && AI_TASK_RULE_DRAFT_READ_PERMISSIONS.some(permission => auth.hasPermission(permission)) && <TaskRuleDraft
        taskId={turn.task.taskId} identity={readIdentity} current={active}
        onAccessDenied={() => { if (active()) session.retract(); }} />}
    {showResult && <section ref={resultSection} tabIndex={-1} aria-label={t('原任务成果')}>
      <ConversationResult identity={identity} conversationId={conversationId} turn={turn} current={active} />
    </section>}
  </section>;
}
