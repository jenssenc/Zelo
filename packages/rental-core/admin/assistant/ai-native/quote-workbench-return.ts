/** Presentation location for one GUI visit. The original readers still own
 * task, quote and receipt authority when the workbench opens again. */
import type { AiApprovalApplicationReferenceDraft, AiQuoteSelectionProofDraft } from '@rental-os/shared';
import type { RepreparedQuoteTarget } from './quote-reprepare-session';

export type QuoteWorkbenchAnchor = { conversationId: string; admissionKey: string; turnId: string; taskId: string };
export type QuoteReprepareReturn = {
  selection: AiQuoteSelectionProofDraft;
  original: AiApprovalApplicationReferenceDraft;
  stepId?: string;
} & ({ kind: 'reissue_conditions' } | { kind: 'replacement_order'; target: RepreparedQuoteTarget; orderId: string });

export type QuoteWorkbenchDestination = { kind: 'quote_conditions' }
  | { kind: 'selected_order'; selection: AiQuoteSelectionProofDraft; orderId: string }
  | { kind: 'step_order'; runId: string; stepId: string; orderId: string }
  | { kind: 'reprepare'; host: 'approval' | 'selection'; stage: QuoteReprepareReturn };
export type RememberQuoteGuiDeparture = (destination: QuoteWorkbenchDestination) => void | (() => void);
export type QuoteWorkbenchReturn = { anchor: QuoteWorkbenchAnchor; destination: QuoteWorkbenchDestination };

const pendingReturns = new WeakMap<AbortSignal, QuoteWorkbenchReturn>();

export function rememberQuoteWorkbenchReturn(session: AbortSignal, intent: QuoteWorkbenchReturn) {
  if (session.aborted) return;
  const stored = structuredClone(intent);
  pendingReturns.set(session, stored);
  return () => forgetQuoteWorkbenchReturn(session, stored);
}

export function pendingQuoteWorkbenchReturn(session: AbortSignal, conversationId: string | undefined,
  admissionKey: string | undefined, taskId: string | undefined): QuoteWorkbenchReturn | undefined {
  const intent = session.aborted ? undefined : pendingReturns.get(session);
  if (intent && intent.anchor.conversationId === conversationId && (!admissionKey || intent.anchor.admissionKey === admissionKey)
    && (!taskId || intent.anchor.taskId === taskId)) return intent;
}

export function forgetQuoteWorkbenchReturn(session: AbortSignal, intent: QuoteWorkbenchReturn) {
  if (pendingReturns.get(session) === intent) pendingReturns.delete(session);
}
