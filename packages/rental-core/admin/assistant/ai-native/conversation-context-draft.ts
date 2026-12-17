/** The original standalone console resumes unsent fields on a verified
 * closed round. The shared workbench uses its shell-managed draft instead. */
import { useLayoutEffect, useRef } from 'react';
import { useRentalAssistant } from '../host';
import { useOperator } from '../ai-operator/OperatorContext';
import type { NativeFrame, NativeSend } from '../ai-operator/native-session';

type OrderQuestion = NonNullable<NativeSend['question']> | '';
type Draft = { scene: 'order_explanation'; orderId: string; question: OrderQuestion }
  | { scene: 'opening_diagnosis'; sections: string[] };
type SavedDraft = { round: string; revision: number; value: Draft };
const draftsBySession = new WeakMap<AbortSignal, Map<string, SavedDraft>>();
const clearSession = (event: Event) => { if (event.target instanceof AbortSignal) draftsBySession.delete(event.target); };

export function useConversationContextDraft(frame: NativeFrame | undefined, current: () => boolean, editing: () => boolean) {
  const operator = useOperator(), { currentSessionSignal } = useRentalAssistant();
  const signal = currentSessionSignal(), scene = operator.capability.nativeScene;
  const observation = frame?.observation, turn = frame?.turn;
  const conversation = frame && frame.scene === scene ? JSON.stringify([operator.identity, operator.capability.id, frame.conversationId]) : null;
  const round = conversation && turn?.task && observation?.status === 'active' && observation.currentTurn === null
    ? { key: JSON.stringify([turn.admissionKey, turn.turnId, turn.task.taskId, turn.original, turn.requestHash, observation.revision]),
      revision: observation.revision } : null;
  const ready = frame?.readyForNext === true && !frame.taskRead && !frame.requestedAdmissionKey;
  const restored = useRef<string | null>(null);

  useLayoutEffect(() => {
    if (operator.sharedGoalDraft || !conversation) return;
    const drafts = draftsBySession.get(signal), saved = drafts?.get(conversation);
    if (saved && (observation?.status === 'archived'
      || (observation && observation.revision > saved.revision))) drafts?.delete(conversation);
    if (!round || !ready || restored.current === round.key || signal.aborted || !current()) return;
    restored.current = round.key;
    const matching = saved?.round === round.key ? saved.value : null;
    if (scene === 'order_explanation') {
      operator.setOrderId(matching?.scene === scene ? matching.orderId : '');
      operator.setOrderQuestion(matching?.scene === scene ? matching.question : '');
    } else if (scene === 'opening_diagnosis') operator.setOpeningSections(matching?.scene === scene ? [...matching.sections] : []);
  }, [conversation, round?.key, observation?.revision, observation?.status, ready, operator.active.running,
    operator.readingOriginal, operator.sharedGoalDraft, signal]);

  const stored = () => {
    const saved = conversation && draftsBySession.get(signal)?.get(conversation);
    return saved && saved.round === round?.key ? saved.value : null;
  };
  const remember = (value: Draft) => {
    if (operator.sharedGoalDraft || !conversation || !round || !ready || signal.aborted) return;
    let drafts = draftsBySession.get(signal);
    if (!drafts) {
      drafts = new Map(); draftsBySession.set(signal, drafts);
      signal.addEventListener('abort', clearSession, { once: true });
    }
    drafts.set(conversation, { round: round.key, revision: round.revision, value });
  };
  return {
    forget: () => { if (conversation) draftsBySession.get(signal)?.delete(conversation); },
    setOrderId: (orderId: string) => {
      if (!editing()) return;
      const saved = stored();
      operator.setOrderId(orderId);
      remember({ scene: 'order_explanation', orderId, question: saved?.scene === 'order_explanation' ? saved.question : operator.orderQuestion });
    },
    setOrderQuestion: (question: OrderQuestion) => {
      if (!editing()) return;
      const saved = stored();
      operator.setOrderQuestion(question);
      remember({ scene: 'order_explanation', orderId: saved?.scene === 'order_explanation' ? saved.orderId : operator.orderId, question });
    },
    setOpeningSections: (sections: string[]) => {
      if (!editing()) return;
      operator.setOpeningSections(sections);
      remember({ scene: 'opening_diagnosis', sections: [...sections] });
    },
  };
}
