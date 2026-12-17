/** Re-read the original closure receipt before restoring an empty, active
 * conversation. Visibility changes end this explicit read and its pending
 * rotation. Recovery does not close, admit or execute a task. */
import { useLayoutEffect, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationObservationDraft, validateAiConversationOperationDraft,
  type AiConversationTurnObservationDraft } from '@rental-os/shared';
import { ActionButton, Alert } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useRentalAssistant } from '../host';
import type { ConversationClosureProof } from './conversation-lifecycle-session';
import { conversationReadAccessDenied } from './conversation-read-errors';

type RecoveryFailure = 'changed' | 'unknown' | 'unavailable';

export function ConversationClosedRoundRecovery({ conversationId, turn, revision, current, onRecovered, onAccessDenied }: {
  conversationId: string; turn: AiConversationTurnObservationDraft; revision: number; current(): boolean;
  onRecovered(proof: ConversationClosureProof, signal: AbortSignal): Promise<void>; onAccessDenied(): void;
}) {
  const { aiConversationsApi, currentSessionSignal } = useRentalAssistant();
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const session = currentSessionSignal();
  const owner = JSON.stringify([conversationId, turn, revision]);
  const scope = useRef({ owner, current, onRecovered, onAccessDenied }); scope.current = { owner, current, onRecovered, onAccessDenied };
  const flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const denied = useRef(false), invalidated = useRef(false);
  const [feedback, setFeedback] = useState<{ owner: string; error: RecoveryFailure | null }>({ owner, error: null });
  const visible = current();
  const interrupt = () => {
    flight.current?.abort(); flight.current = null;
    setFeedback({ owner, error: invalidated.current ? 'changed' : null });
  };
  useLayoutEffect(() => {
    mounted.current = true; denied.current = false; invalidated.current = false; interrupt();
    document.addEventListener('visibilitychange', interrupt);
    session.addEventListener('abort', interrupt);
    return () => {
      mounted.current = false; flight.current?.abort(); flight.current = null;
      document.removeEventListener('visibilitychange', interrupt);
      session.removeEventListener('abort', interrupt);
    };
  }, [owner, session]);
  useLayoutEffect(() => { if (!visible) interrupt(); }, [owner, session, visible]);
  const owns = () => mounted.current && scope.current.owner === owner && currentSessionSignal() === session && !session.aborted;
  const active = () => owns() && !denied.current && !invalidated.current && !document.hidden && scope.current.current();
  const recover = async () => {
    if (!active() || flight.current) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([session, controller.signal]);
    const check = () => { if (!active() || signal.aborted || flight.current !== controller) throw Error('AI_SCOPE_CHANGED'); };
    const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, includeClosedTurn: true as const };
    const readClosed = async () => {
      const value = await aiConversationsApi.read(query, signal); check();
      if (!validateAiConversationObservationDraft(value, query) || value.status !== 'active' || value.currentTurn !== null
        || value.capabilityCode !== turn.capabilityCode || value.revision !== revision || !value.closedTurn
        || value.capabilityVersion !== undefined && value.capabilityVersion !== turn.capabilityVersion
        || value.closedTurn.turnId !== turn.turnId || value.closedTurn.admissionKey !== turn.admissionKey
        || value.closedTurn.originalInputRef !== turn.original.inputRef || value.closedTurn.requestHash !== turn.requestHash)
        throw Error('AI_REVISION_CONFLICT');
      return value.closedTurn;
    };
    setFeedback({ owner, error: null });
    try {
      const closed = await readClosed();
      const receipt = await aiConversationsApi.operation({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, operationKey: closed.operationKey }, signal); check();
      if (!validateAiConversationOperationDraft(receipt, closed.operationKey) || receipt.status !== 'observed'
        || receipt.operation !== (turn.task ? 'release_turn' : 'close_unstarted') || receipt.conversationId !== conversationId || receipt.revision !== revision)
        throw Error('AI_RESULT_UNKNOWN');
      const reference = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: closed.admissionKey };
      const admission = await aiConversationsApi.admission(reference, signal); check();
      if (!validateAiConversationAdmissionDraft(admission, reference) || !admission.result) throw Error('AI_RESULT_UNKNOWN');
      const observed = admission.result;
      if (observed.turnId !== closed.turnId || observed.requestHash !== closed.requestHash || !displaySame(observed.original, turn.original)
        || observed.capabilityCode !== turn.capabilityCode || observed.capabilityVersion !== turn.capabilityVersion
        || (turn.task ? !displaySame(observed, turn) : !('creation' in observed) || observed.closeOperationKey !== closed.operationKey))
        throw Error('AI_REVISION_CONFLICT');
      if (!displaySame(await readClosed(), closed)) throw Error('AI_REVISION_CONFLICT');
      check();
      await scope.current.onRecovered({ operationKey: closed.operationKey, expectedRevision: receipt.revision - 1,
        turnId: closed.turnId, originalInputRef: closed.originalInputRef }, signal);
    } catch (failure) {
      const reading = active() && !signal.aborted && flight.current === controller;
      // A current turn's explicit refusal still withdraws its material if the
      // browser was hidden while reading. Local cancellation only ends the read.
      if (owns() && conversationReadAccessDenied(failure, reading)) {
        denied.current = true; interrupt(); scope.current.onAccessDenied();
      } else if (reading) {
        const value = failure as { message?: string; code?: string; response?: { data?: { code?: string } } } | null;
        const code = value?.response?.data?.code ?? value?.code ?? value?.message;
        const error = code === 'AI_REVISION_CONFLICT' ? 'changed' : code === 'AI_RESULT_UNKNOWN' ? 'unknown' : 'unavailable';
        if (error === 'changed') invalidated.current = true;
        setFeedback({ owner, error });
      }
      throw failure;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  if (!visible || document.hidden || denied.current) return null;
  const error = feedback.owner === owner ? feedback.error : null;
  return <>
    <ActionButton variant="secondary" label={label('核对原关闭收据并恢复下一轮', 'Verify the closure receipt and prepare the next turn')}
      disabled={invalidated.current}
      pendingLabel={label('正在核对原关闭收据…', 'Checking the original closure receipt…')}
      successLabel={label('已核对原关闭收据', 'Closure receipt verified')} onAction={recover} />
    {error && <Alert type="warning" title={error === 'changed'
      ? label('原对话或轮次已变化，请先核对原对话。', 'The conversation or turn changed. Check the original conversation first.')
      : error === 'unknown'
        ? label('原关闭结果仍待核对，请继续读取同一关闭收据。', 'The original closure outcome is uncertain. Read the same closure receipt again.')
        : label('暂未读到原关闭收据，可在此重新核对。', 'The original closure receipt could not be read. Check it again here.')} />}
  </>;
}
