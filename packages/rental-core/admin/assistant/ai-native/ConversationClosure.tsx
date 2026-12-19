import { useRentalAssistant } from "../host";
/** Explicit original closing fence or terminal-turn release. The server alone
 * proves no Task/unknown effect is left; a local receipt then needs a fresh
 * empty-head read before journal rotation. Never auto-retry or cancel Tasks. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationObservationDraft, type AiConversationObservationDraft } from '@rental-os/shared';

import { ActionButton, Alert, ConfirmAction } from "@rental-os/platform-admin/ui";
import { ConversationLifecycleSession, type ConversationClosureProof } from './conversation-lifecycle-session';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';

type ClosureFeedback = 'read' | 'changed' | 'unknown' | 'unavailable' | 'denied';

export function ConversationClosure({ identity, conversationId, observation, current, onChanged, onRotate, canClose, beforeClose,
  presentationVisible = true }: {
  identity: string; conversationId: string; observation: AiConversationObservationDraft | null; current: () => boolean; onChanged: () => void | Promise<void>;
  canClose: boolean; beforeClose: (observation: AiConversationObservationDraft) => void;
  presentationVisible?: boolean;
  onRotate: (proof: ConversationClosureProof,
    acknowledge: () => void, signal: AbortSignal) => Promise<void>;
}) {
  const { aiConversationsApi, currentSessionEpoch, currentSessionSignal } = useRentalAssistant();

  const { t, locale } = useAiManagementLocale(), label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const owner = JSON.stringify([identity, conversationId, epoch]);
  const scope = useRef({ identity, conversationId, observation, current, onChanged, onRotate, canClose, beforeClose, presentationVisible });
  const presentationGeneration = useRef(0), flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const deniedOwner = useRef<string | null>(null);
  const [progress, setProgress] = useState<{ owner: string; busy: boolean; feedback: ClosureFeedback | null }>({ owner, busy: false, feedback: null });
  scope.current = { identity, conversationId, observation, current, onChanged, onRotate, canClose, beforeClose, presentationVisible };
  const owns = () => mounted.current && scope.current.identity === identity && scope.current.conversationId === conversationId
    && currentSessionSignal() === signal && currentSessionEpoch() === epoch && !signal.aborted;
  const active = () => owns()
    && scope.current.presentationVisible && !document.hidden && scope.current.current();
  const session = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* fail closed */ }
    return new ConversationLifecycleSession(aiConversationsApi, active, storage,
    `ai-conversation-closure:${identity}:${conversationId}`, undefined, true);
  }, [identity, conversationId, signal, epoch]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  useEffect(() => { session.activate(); return () => session.dispose(); }, [session]);
  useLayoutEffect(() => {
    mounted.current = true;
    const retract = () => {
      presentationGeneration.current++; flight.current?.abort(); flight.current = null; session.retract();
      setProgress({ owner, busy: false, feedback: deniedOwner.current === owner ? 'denied' : null });
    };
    retract(); signal.addEventListener('abort', retract);
    document.addEventListener('visibilitychange', retract);
    return () => {
      mounted.current = false; presentationGeneration.current++; flight.current?.abort(); flight.current = null; session.retract();
      signal.removeEventListener('abort', retract); document.removeEventListener('visibilitychange', retract);
    };
  }, [session, signal, presentationVisible]);
  const reviewClose = () => {
    const latest = scope.current.observation, turn = observation?.currentTurn;
    if (!active() || !observation || observation.status !== 'active' || !turn || latest?.status !== 'active'
      || observation.revision !== latest.revision || !displaySame(turn, latest.currentTurn)
      || !validateAiConversationObservationDraft(observation, { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId }))
      throw Error('AI_SCOPE_CHANGED');
    if (!scope.current.canClose || typeof scope.current.beforeClose !== 'function') throw Error('AI_RESULT_UNKNOWN');
    scope.current.beforeClose(observation);
    return { revision: observation.revision, turn };
  };
  const run = async (action: 'close' | 'receipt' | 'rotate' | 'read') => {
    const generation = presentationGeneration.current;
    const presenting = () => generation === presentationGeneration.current && active();
    if (!presenting() || flight.current || session.snapshot().busy || action !== 'read' && deniedOwner.current === owner) throw Error('AI_SCOPE_CHANGED');
    if (action === 'close') reviewClose();
    const request = new AbortController(); flight.current = request;
    const activeSignal = AbortSignal.any([signal, request.signal]);
    setProgress({ owner, busy: true, feedback: deniedOwner.current === owner ? 'denied' : null });
    let reading = true;
    try {
      if (action === 'read') {
        const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId };
        const value = await aiConversationsApi.read(query, activeSignal);
        if (!presenting() || activeSignal.aborted || flight.current !== request) throw Error('AI_SCOPE_CHANGED');
        if (!validateAiConversationObservationDraft(value, query) || value.status !== 'active') throw Error('AI_RESOURCE_UNAVAILABLE');
        deniedOwner.current = null;
        setProgress({ owner, busy: true, feedback: null });
        await scope.current.onChanged();
        return;
      }
      const beforeChange = scope.current.onChanged();
      if (beforeChange) await beforeChange;
      // A read may finish after a fold and reopen. That visible instance must
      // not continue the previous confirmation or receipt interaction.
      if (!presenting()) throw Error('AI_SCOPE_CHANGED');
      reading = false;
      if (action === 'receipt') await session.reconcile();
      else if (action === 'rotate') await session.completeClosure(async (proof, acknowledge, activeSignal) => {
        if (!presenting()) throw Error('AI_SCOPE_CHANGED');
        await scope.current.onRotate(proof, acknowledge, activeSignal);
      });
      else {
        const { revision, turn } = reviewClose();
        await session.close(turn.task ? 'release' : 'closeUnstarted', conversationId, revision, turn.turnId, turn.original.inputRef);
      }
      if (presenting()) {
        reading = true;
        const afterChange = scope.current.onChanged();
        if (afterChange) await afterChange;
      }
    } catch (error) {
      if (owns() && conversationReadAccessDenied(error, false)) {
        deniedOwner.current = owner; session.retract(); setProgress({ owner, busy: false, feedback: 'denied' });
      } else if (presenting() && flight.current === request) {
        const feedback = reading ? 'read' : session.snapshot().locked ? 'unknown'
          : conversationReceiptUnavailable(error) || session.snapshot().feedback === 'conflict' ? 'changed' : 'unavailable';
        setProgress({ owner, busy: false, feedback });
      }
      throw error;
    } finally {
      if (flight.current === request) {
        flight.current = null;
        if (owns()) setProgress(previous => previous.owner === owner ? { ...previous, busy: false } : previous);
      }
    }
  };
  if (!presentationVisible || document.hidden || signal.aborted || !current()) return null;
  const turn = observation?.currentTurn, feedback = progress.owner === owner ? progress.feedback : null;
  const busy = state.busy || progress.owner === owner && progress.busy;
  const denied = deniedOwner.current === owner;
  return <section aria-label={t('原轮次关闭与释放')} aria-busy={busy}>
    <p>{t('关闭未创建请求或释放已终结轮次由服务端核验；不取消任务，不释放未知费用。')}</p>
    {observation && turn && <ConfirmAction key={JSON.stringify([identity, conversationId, observation.revision, turn])}
      label={t(turn.task ? '核验并释放原轮次' : '关闭原请求创建入口')}
      disabled={busy || denied || state.locked || !canClose || observation.status !== 'active'} prompt={t('按原轮次与修订提交关闭或释放？未知副作用仍会拒绝。')}
      onConfirm={() => run('close')} />}
    {observation?.currentTurn && !state.locked && !canClose && <p>{t('缺少匹配的原受理定位，不能在此关闭轮次；不会发送关闭请求。')}</p>}
    {state.locked && <ActionButton label={t('核对原轮次关闭收据')} disabled={busy || denied} onAction={() => run('receipt')} />}
    {state.receipt?.status === 'observed' && <ActionButton label={t('复验空闲对话并准备下一轮')} disabled={busy || denied} onAction={() => run('rotate')} />}
    {feedback && <Alert type="warning" title={feedback === 'denied'
      ? label('当前无权处理原轮次，请重新核对原对话权限。', 'Access to this turn is unavailable. Verify the original conversation access again.')
      : feedback === 'changed'
        ? label('原轮次修订已变化，请重读后重新审阅。', 'The turn revision changed. Read it again before reviewing the action.')
        : feedback === 'unknown'
          ? label('原关闭结果尚未核实，请继续核对同一关闭收据。', 'The closure outcome is unverified. Check the same original receipt again.')
          : feedback === 'read'
            ? label('原对话重读未完成，可在此重新核对。', 'The conversation read did not complete. Check it again here.')
            : label('本次关闭处理未完成，请先重读原对话。', 'This closure action did not complete. Read the original conversation again.')}
      action={<ActionButton variant="secondary" disabled={busy} label={label('重读原对话', 'Read the original conversation again')}
        pendingLabel={label('正在核对原对话…', 'Checking the original conversation…')} onAction={() => run('read')} />} />}
    {state.locked && <Alert type="warning" title={t('原关闭定位已保留；仅核对原收据，空闲复验前不换轮次。')} />}
  </section>;
}
