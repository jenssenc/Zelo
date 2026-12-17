/** Presentation location for one GUI visit. The original readers still own
 * task, quote and receipt authority when the workbench opens again. */
import type { AiApprovalApplicationReferenceDraft, AiConversationTurnObservationDraft, AiQuoteSelectionProofDraft } from '@rental-os/shared';
import type { RepreparedQuoteTarget } from './quote-reprepare-session';

export type TaskWorkbenchAnchor = { conversationId: string; admissionKey: string; turnId: string; taskId: string; runId: string;
  capability: AiConversationTurnObservationDraft['capabilityCode']; capabilityVersion: string;
  originalInputRef: string; requestHash: string };

export function workbenchTurnAnchor(conversationId: string, turn: AiConversationTurnObservationDraft | undefined): TaskWorkbenchAnchor | undefined {
  if (turn?.material !== 'retained' || !turn.task) return;
  return { conversationId, admissionKey: turn.admissionKey, turnId: turn.turnId, taskId: turn.task.taskId, runId: turn.task.runId,
    capability: turn.capabilityCode, capabilityVersion: turn.capabilityVersion, originalInputRef: turn.original.inputRef, requestHash: turn.requestHash };
}

export function matchesWorkbenchAnchor(observed: TaskWorkbenchAnchor | undefined, expected: TaskWorkbenchAnchor) {
  return observed?.conversationId === expected.conversationId && observed.admissionKey === expected.admissionKey
    && observed.turnId === expected.turnId && observed.taskId === expected.taskId && observed.runId === expected.runId
    && observed.capability === expected.capability && observed.capabilityVersion === expected.capabilityVersion
    && observed.originalInputRef === expected.originalInputRef && observed.requestHash === expected.requestHash;
}

export type QuoteReprepareReturn = {
  selection: AiQuoteSelectionProofDraft;
  original: AiApprovalApplicationReferenceDraft;
  stepId?: string;
} & ({ kind: 'reissue_conditions' } | { kind: 'replacement_order'; target: RepreparedQuoteTarget; orderId: string });

export type QuoteWorkbenchDestination = { kind: 'quote_conditions' }
  | { kind: 'selected_order'; selection: AiQuoteSelectionProofDraft; orderId: string }
  | { kind: 'step_order'; runId: string; stepId: string; orderId: string; quoteId: string }
  | { kind: 'reprepare'; host: 'approval' | 'selection'; stage: QuoteReprepareReturn };
export type RememberQuoteGuiDeparture = (destination: QuoteWorkbenchDestination) => void | (() => void);
export type OriginalOrderWorkbenchDestination = { kind: 'original_order'; runId: string; orderId: string;
  inputRef: string; contentHash: string };
export type WorkbenchGuiDestination = QuoteWorkbenchDestination | OriginalOrderWorkbenchDestination;
export type WorkbenchGuiReturn = { anchor: TaskWorkbenchAnchor; destination: WorkbenchGuiDestination; exactRoute?: true };

const pendingReturns = new WeakMap<AbortSignal, Map<string, WorkbenchGuiReturn>>();
const anchorKey = (anchor: TaskWorkbenchAnchor) => JSON.stringify([anchor.conversationId, anchor.admissionKey, anchor.taskId]);

export function rememberWorkbenchGuiReturn(session: AbortSignal, intent: WorkbenchGuiReturn) {
  if (session.aborted) return;
  let returns = pendingReturns.get(session);
  if (!returns) {
    returns = new Map();
    pendingReturns.set(session, returns);
    session.addEventListener('abort', () => pendingReturns.delete(session), { once: true });
  }
  const recorded = structuredClone(intent);
  returns.set(anchorKey(intent.anchor), recorded);
  return recorded;
}

export function pendingWorkbenchGuiReturn(session: AbortSignal, conversationId: string | undefined,
  admissionKey: string | undefined, taskId: string | undefined): WorkbenchGuiReturn | undefined {
  if (session.aborted || !conversationId) return;
  let match: WorkbenchGuiReturn | undefined;
  for (const intent of pendingReturns.get(session)?.values() ?? []) {
    if (intent.exactRoute && (!admissionKey || !taskId)) continue;
    if (intent.anchor.conversationId !== conversationId || admissionKey && intent.anchor.admissionKey !== admissionKey
      || taskId && intent.anchor.taskId !== taskId) continue;
    // A conversation-only route can no longer distinguish these two visits.
    if (match) return;
    match = intent;
  }
  return match;
}

export function forgetWorkbenchGuiReturn(session: AbortSignal, intent: WorkbenchGuiReturn) {
  const returns = pendingReturns.get(session), key = anchorKey(intent.anchor);
  if (returns?.get(key) === intent) returns.delete(key);
}
