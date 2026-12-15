import { useRentalAssistant } from "../host";
/** Explicit original quote-model start, followed by original human input and
 * approval readers. Candidate conditions are never Core prices or approval. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AiConversationTurnObservationDraft } from '@rental-os/shared';

import { ActionButton, Alert, ConfirmAction } from "@rental-os/platform-admin/ui";
import { ConversationSceneExecutionSession } from './conversation-opening-execution-session';
import { ConversationResult, type ConversationResultHandle } from './ConversationResult';
import { ConversationExecutionStatus } from './ConversationExecutionStatus';
import { TaskClarification, type TaskClarificationHandle } from './TaskClarification';
import { ConversationQuoteConfirmation } from './ConversationQuoteConfirmation';
import { ConversationQuoteSelection } from './ConversationQuoteSelection';
import { useOriginalExecutionConfirmation } from './useOriginalExecutionConfirmation';
import type { QuoteAnswerReference, ConfirmedQuoteSource } from './conversation-quote-confirmation-session';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { useVisibleObservationHost } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost";

export function ConversationQuoteExecution({ identity, conversationId, turn, current, showResult = true, onAccessDenied }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; current: () => boolean; showResult?: boolean; onAccessDenied?: () => void;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal } = useRentalAssistant();

  const { t } = useAiManagementLocale(), visible = useVisibleObservationHost();
  const epoch = currentSessionEpoch(), signal = currentSessionSignal(), owner = JSON.stringify([identity, conversationId, turn, epoch]);
  const [deniedOwner, setDeniedOwner] = useState<string | null>(null), denial = useRef<string | null>(null);
  const [answer, setAnswer] = useState<{ owner: string; value: QuoteAnswerReference | null } | null>(null);
  const [quoteSource, setQuoteSource] = useState<{ owner: string; value: ConfirmedQuoteSource | null } | null>(null);
  const result = useRef<ConversationResultHandle>(null), inputSection = useRef<HTMLElement>(null);
  const resultSection = useRef<HTMLElement>(null);
  const inputEditor = useRef<TaskClarificationHandle>(null);
  const scope = useRef({ owner, current, onAccessDenied }); scope.current = { owner, current, onAccessDenied };
  const permitted = () => scope.current.owner === owner && !signal.aborted && currentSessionEpoch() === epoch
    && !document.hidden && scope.current.current();
  const active = () => denial.current !== owner && permitted();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* no reliable original reference means no start */ }
    return new ConversationSceneExecutionSession(conversationId, aiConversationsApi, active, storage,
      `ai-conversation-quote-start:${identity}:${conversationId}:${turn.admissionKey}`, undefined, 'quote_clarification');
  }, [owner, signal]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const confirmation = useOriginalExecutionConfirmation(state, session.snapshot, active);
  useEffect(() => { session.activate(); return () => session.dispose(); }, [session]);
  useEffect(() => { setAnswer(null); setQuoteSource(null); }, [owner]);
  const clear = () => { session.retract(); setAnswer(null); setQuoteSource(null); };
  useEffect(() => {
    document.addEventListener('visibilitychange', clear);
    signal.addEventListener('abort', clear);
    return () => { session.retract(); document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', clear); }; }, [session]);
  const allowed = permitted();
  useEffect(() => { if (!allowed) clear(); }, [allowed, session]);
  const deny = () => {
    if (!active()) return;
    denial.current = owner; setDeniedOwner(owner); clear(); scope.current.onAccessDenied?.();
  };
  if (!allowed) return null;
  if (deniedOwner === owner) return <Alert type="warning" title={t('无权限查看 AI 任务')} />;
  const currentAnswer = answer?.owner === owner ? answer.value : null;
  const currentQuote = quoteSource?.owner === owner ? quoteSource.value : null;
  return <section aria-label={t('报价任务')} aria-busy={state.busy}>
    <p>{t('模型用于整理和澄清条件，价格及业务动作仍走原 Core 和确认流程。')}</p>
    <ActionButton label={t(state.locked ? '核对原报价执行' : '读取报价准备')} disabled={state.busy}
      onAction={() => state.locked ? session.reconcile() : session.inspect(turn)} />
    {state.ready && <ConfirmAction label={t('启动报价澄清')} disabled={state.busy}
      onStateChange={confirmation.onStateChange}
      prompt={t('启动此原报价任务？可能产生模型费用，不批准建单或支付。')} onConfirm={async () => {
        confirmation.requireCurrent();
        const key = turn.task ? visible?.begin({ taskId: turn.task.taskId, runId: turn.task.runId,
          trigger: 'original_model_start', originKey: turn.original.inputRef, conversationId, turnId: turn.turnId }) ?? null : null;
        try { await session.start(); if (!session.snapshot().acknowledgement || session.snapshot().feedback === 'unknown') visible?.cancel(key); }
        catch (error) { visible?.cancel(key); throw error; }
      }} />}
    {state.acknowledgement && <ConversationExecutionStatus execution={state.acknowledgement.execution}
      resultTarget={resultSection} current={() => active() && session.snapshot().acknowledgement === state.acknowledgement} />}
    {state.feedback === 'unknown' && <Alert type="warning" title={t('原报价执行待核对，请读取原结果；不会自动重新调用模型。')} />}
    <section ref={resultSection} tabIndex={-1} aria-label={t('原报价成果与审核')}>
    {showResult && <ConversationResult ref={result} identity={identity} conversationId={conversationId} turn={turn} current={active} onAccessDenied={deny}
      onAnswerReceipt={value => { if (active()) setAnswer({ owner, value }); }} />}
    {turn.task && <>{!showResult && <section ref={inputSection} tabIndex={-1} aria-label={t('补充信息')}>
      <TaskClarification ref={inputEditor} key={`${identity}:${turn.task.taskId}`} taskId={turn.task.taskId} identity={identity} current={active} onAccessDenied={deny}
        onReceiptChange={value => { if (active()) setAnswer({ owner, value }); }} />
    </section>}
      <ConversationQuoteConfirmation identity={identity} conversationId={conversationId} turn={turn} answer={currentAnswer} current={active} onAccessDenied={deny}
        onQuoteSource={value => { if (active()) setQuoteSource({ owner, value }); }} onInputRequested={(origin, target) => {
          if (!active()) return;
          if (showResult) { result.current?.focusInput(origin, target); return; }
          const section = inputSection.current;
          if (!section?.isConnected || section.closest('[hidden], [inert]') || !origin.isConnected
            || origin.ownerDocument !== section.ownerDocument) return;
          const focused = section.ownerDocument.activeElement;
          if (focused !== origin && focused !== section.ownerDocument.body) return;
          if (target && inputEditor.current?.focusField(origin, target)) return;
          section.focus({ preventScroll: true }); section.scrollIntoView({ block: 'nearest' });
        }} />
      {turn.quoteDeliverable !== 'saved_quote' && <ConversationQuoteSelection identity={identity} conversationId={conversationId} turn={turn}
        source={currentQuote} answer={currentAnswer} current={active} onAccessDenied={deny} />}</>}
    </section>
  </section>;
}
