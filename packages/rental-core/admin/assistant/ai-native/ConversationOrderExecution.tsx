import { useRentalAssistant } from "../host";
/** Explicit preparation/read versus first model start. The original host owns
 * permissions, budget and dispatch; unknown starts are observed without replay. */
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { AiConversationTurnObservationDraft } from '@rental-os/shared';

import { ActionButton, Alert, ConfirmAction } from "@rental-os/platform-admin/ui";
import { ConversationOrderExecutionSession } from './conversation-order-execution-session';
import { ConversationOrderResults } from './ConversationOrderResults';
import { ConversationExecutionStatus } from './ConversationExecutionStatus';
import { useOriginalExecutionConfirmation } from './useOriginalExecutionConfirmation';
import { useVisibleObservationHost } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost";
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";

export function ConversationOrderExecution({ identity, conversationId, turn, current }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; current: () => boolean;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const visible = useVisibleObservationHost(), auth = useAuthStore(), epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const { t } = useAiManagementLocale();
  const sessionKey = (value: typeof auth) => JSON.stringify([value.tenant?.tenantId, value.currentWorkspaceId, value.user, value.token, value.sessionVerified]);
  const authorization = sessionKey(auth), binding = JSON.stringify([identity, conversationId, turn, authorization, epoch]);
  const scope = useRef({ binding, turn, current }); scope.current = { binding, turn, current };
  const resultSection = useRef<HTMLElement | null>(null);
  const owns = () => scope.current.binding === binding && !signal.aborted && epoch === currentSessionEpoch()
    && currentSessionSignal() === signal && sessionKey(useAuthStore.getState()) === authorization;
  const permitted = () => owns() && !!auth.token && auth.sessionVerified && !document.hidden && scope.current.current();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* no durable lookup, no start */ }
    return new ConversationOrderExecutionSession(conversationId, aiConversationsApi, permitted, storage,
    `ai-conversation-order-start:${identity}:${conversationId}:${turn.admissionKey}`);
  }, [binding, signal]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const confirmation = useOriginalExecutionConfirmation(state, session.snapshot, permitted);
  useEffect(() => { session.activate(); return () => session.dispose(); }, [session]);
  useEffect(() => { const clear = () => session.retract();
    const unsubscribe = useAuthStore.subscribe(() => { if (!owns()) clear(); });
    document.addEventListener('visibilitychange', clear); signal.addEventListener('abort', clear);
    return () => { session.retract(); unsubscribe(); document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', clear); }; }, [session]);
  const allowed = permitted();
  useEffect(() => { if (!allowed) session.retract(); }, [allowed, session]);
  const check = () => { if (!permitted()) throw Error('AI_SCOPE_CHANGED'); };
  if (!allowed) return null;
  return <section aria-label={t('原订单解读执行')} aria-busy={state.busy}>
    <p>{t('读取准备不执行。明确启动会调用模型并产生用量，仍由原权限、能力、预算和任务资源限制核验。')}</p>
    <ActionButton label={t(state.locked ? '只读核对原执行' : '读取原执行准备')} disabled={state.busy} onAction={() => {
      check(); return state.locked ? session.reconcile() : session.inspect(scope.current.turn);
    }} />
    {state.ready && <ConfirmAction label={t('明确启动订单解读')} disabled={state.busy}
      prompt={t('启动此原轮次的订单解读模型？可能产生费用，不执行订单或资金写入。')}
      onStateChange={confirmation.onStateChange}
      onConfirm={async () => { confirmation.requireCurrent();
        const key = turn.task ? visible?.begin({ taskId: turn.task.taskId, runId: turn.task.runId,
        trigger: 'original_model_start', originKey: turn.original.inputRef, conversationId, turnId: turn.turnId }) ?? null : null;
        try { await session.start(); if (!session.snapshot().acknowledgement || session.snapshot().feedback === 'unknown') visible?.cancel(key); }
        catch (error) { visible?.cancel(key); throw error; } }} />}
    {state.observation && <p>{t(state.ready ? '已读取待执行的原准备，启动时仍会重新核验。' : '当前原准备不能用于首次启动，不自动恢复或重做。')}</p>}
    {state.acknowledgement && <ConversationExecutionStatus execution={state.acknowledgement.outcome} resultTarget={resultSection}
      current={() => permitted() && session.snapshot().acknowledgement === state.acknowledgement} />}
    <section ref={resultSection} tabIndex={-1} aria-label={t('原订单事实与回答')}>
      <ConversationOrderResults identity={identity} conversationId={conversationId} turn={turn} current={permitted} />
    </section>
    {(state.locked || state.feedback === 'unknown') && <Alert type="warning"
      title={t('原执行待核对或不可用；断线和未观察不证明未消耗，不重新启动。')} />}
  </section>;
}
