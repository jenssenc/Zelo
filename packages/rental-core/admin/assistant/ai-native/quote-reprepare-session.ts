
/** Human reprepare uses an already-selected original task, not editable internal
 * step/plan references. Retain only the original operation before dispatch;
 * an uncertain reply permits receipt reads and never a second reprepare. */
import { AI_PROPOSAL_DRAFT_VERSION, validateAiQuoteSelectionHttpValue, type AiQuoteSelectionProofDraft,
  type AiApprovalApplicationReferenceDraft, type AiHumanQuoteOrderRepreparePreparationInputDraft,
  type AiHumanQuoteOrderRepreparePreparationDraft, type AiHumanQuoteOrderReprepareRequestDraft,
  type AiTaskMetadataPageDraft, validateAiSceneQuoteCandidateDraft,
  type AiSceneQuoteCandidate, type AiSceneRequestReadDraft, type AiSceneTaskReceiptDraft, type AiSceneQuoteConfirmDraft,
  type AiOriginalQuoteReviewResponseDraft, type AiOriginalQuoteConfirmResponseDraft, type AiOriginalQuoteReceiptResponseDraft,
  type AiQuoteRequestReissuePreparationInputDraft, type AiQuoteRequestReissuePreparationDraft,
  type AiQuoteRequestReissueReferenceDraft, type AiQuoteRequestReissueCreateDraft, type AiQuoteRequestReissueOperationDraft,
  type AiQuoteRequestReissueSelectionPreparationDraft, type AiQuoteRequestReissueSelectDraft,
  type AiQuoteRequestReissueSelectionOperationDraft, type AiSelectedQuoteTaskRequestDraft, type AiSelectedQuoteTaskRunDraft,
  type AiTaskInputFieldDraft, type AiWorkbenchFieldMaterialDraft } from '@rental-os/shared';
import { commandHash } from './budget-settings-session';
import { conversationPresentationInterrupted, conversationReadAccessDenied, conversationReadFailure,
  conversationReceiptUnavailable, conversationResultRefusalNeedsProof } from './conversation-read-errors';
import { inspectWorkbenchQuoteParameterCandidate, type WorkbenchQuoteParameterReview } from './workbench-input-review-session';
import { applyQuoteConditionDraft, editQuoteConditionDraft, quoteNeedsOriginalOrderForm, type QuoteConditionDraft, type QuoteItemListEdit } from './quote-condition-draft';

type Ports = {
  list(input: { sceneCode: string; status: 'waiting_confirmation'; limit: number; cursor?: string }, signal: AbortSignal): Promise<AiTaskMetadataPageDraft>;
  repreparePreparation(input: AiHumanQuoteOrderRepreparePreparationInputDraft, signal: AbortSignal): Promise<unknown>;
  reprepare(input: AiHumanQuoteOrderReprepareRequestDraft, signal: AbortSignal): Promise<unknown>;
  reprepareReceipt(input: AiHumanQuoteOrderReprepareRequestDraft, signal: AbortSignal): Promise<unknown>;
};
export type RepreparedQuoteTarget = {
  taskId: string; runId: string; stepId: string; quoteId: string; proposal: AiApprovalApplicationReferenceDraft;
};
export type QuoteReprepareState = Readonly<{ busy: boolean; locked: boolean; ready: boolean;
  items: AiTaskMetadataPageDraft['items']; nextCursor: string | null; listed: boolean;
  preparation: AiHumanQuoteOrderRepreparePreparationDraft | null;
  replacement: RepreparedQuoteTarget | null; feedback: 'idle' | 'observed' | 'unknown' }>;
const normalized = (value: unknown): unknown => Array.isArray(value) ? value.map(normalized) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalized((value as Record<string, unknown>)[key])])) : value;
const same = (a: unknown, b: unknown) => JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));

function quoteParameterValue(candidate: AiSceneQuoteCandidate, field: AiTaskInputFieldDraft) {
  switch (field.fieldId) {
    case 'quantity': return candidate.items?.[field.target!.rowIndex]?.quantity;
    case 'starts_at': return candidate.start;
    case 'ends_at': return candidate.end;
    case 'pickup_location': return candidate.locationId;
    case 'return_location': return candidate.returnLocationId;
    default: throw Error('AI_INVALID_INPUT');
  }
}
function quoteParameterBasis(candidate: AiSceneQuoteCandidate, field: AiTaskInputFieldDraft) {
  if (field.fieldId === 'pickup_location') return [candidate.locationId, candidate.locationName];
  if (field.fieldId === 'return_location') return [candidate.returnLocationId, candidate.returnLocationName];
  return quoteParameterValue(candidate, field);
}

/** Fill only this explicitly adopted, current original projection. A row target
 * binds the pre-edit candidate; human edits are kept and reported as conflicts. */
export async function mergeWorkbenchQuoteParameters(review: WorkbenchQuoteParameterReview,
  source: AiSceneQuoteCandidate, current: AiSceneQuoteCandidate | null) {
  const checked = inspectWorkbenchQuoteParameterCandidate(review.candidate, review.fieldMaterial);
  if (!same(checked, review) || !validateAiSceneQuoteCandidateDraft(source)
    || current !== null && !validateAiSceneQuoteCandidateDraft(current)) throw Error('AI_INVALID_INPUT');
  const original = structuredClone(source), draft = structuredClone(current ?? source);
  const contract = checked.fieldMaterial.contract!, conflicts: string[] = [];
  const target = contract.fields.find(field => field.fieldId === 'quantity')?.target;
  if (target && (target.candidateInputFingerprint !== await commandHash(original)
    || !original.items?.[target.rowIndex])) throw Error('AI_REVISION_CONFLICT');
  for (const answer of checked.candidate.answers) {
    const field = contract.fields.find(field => field.fieldId === answer.fieldId)!;
    if (field.fieldId === 'quantity') {
      const row = draft.items?.[field.target!.rowIndex], sourceRow = original.items?.[field.target!.rowIndex];
      const { quantity: _sourceQuantity, ...sourceItem } = sourceRow!;
      const { quantity: _draftQuantity, ...draftItem } = row ?? {};
      if (!row || !same(sourceItem, draftItem)) { conflicts.push(field.fieldId); continue; }
    }
    if (!same(quoteParameterBasis(original, field), quoteParameterBasis(draft, field))) {
      if (quoteParameterValue(draft, field) !== answer.value) conflicts.push(field.fieldId);
      continue;
    }
    if (field.fieldId === 'quantity') draft.items![field.target!.rowIndex].quantity = Number(answer.value);
    else if (field.fieldId === 'starts_at') draft.start = String(answer.value);
    else if (field.fieldId === 'ends_at') draft.end = String(answer.value);
    else if (field.kind === 'choice') {
      const option = field.options.find(option => option.value === answer.value)!;
      if (field.fieldId === 'pickup_location') { draft.locationId = option.value; draft.locationName = option.label; }
      else { draft.returnLocationId = option.value; draft.returnLocationName = option.label; }
    }
  }
  if (!same(draft, current ?? source)) delete draft.selectionRevision;
  if (!validateAiSceneQuoteCandidateDraft(draft)) throw Error('AI_INVALID_INPUT');
  return { candidate: draft, conflicts };
}

/** The live wait may disappear after rejection. Retain only its reviewed
 * reference so the server can independently authorize the later historical read. */
export function readQuoteReprepareOriginal(storage: Pick<Storage, 'getItem'> | undefined, key: string,
  selection: AiQuoteSelectionProofDraft): AiApprovalApplicationReferenceDraft | null {
  if (!storage) return null;
  const raw = storage.getItem(key); if (raw === null) return null;
  if (raw.length > 2048) throw Error('AI_RESULT_UNKNOWN');
  const value = JSON.parse(raw), ref = value?.original;
  if (!value || Object.keys(value).length !== 2 || !same(value.selection, selection) || !ref
    || Object.keys(ref).sort().join(',') !== 'contractVersion,proposalId,proposalRevision,reviewedPayloadHash'
    || ref.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || typeof ref.proposalId !== 'string'
    || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(ref.proposalId)
    || !Number.isSafeInteger(ref.proposalRevision) || ref.proposalRevision < 1 || ref.proposalRevision > 4294967295
    || typeof ref.reviewedPayloadHash !== 'string' || !/^[a-f0-9]{64}$/u.test(ref.reviewedPayloadHash)) throw Error('AI_RESULT_UNKNOWN');
  return structuredClone(ref);
}
export function retainQuoteReprepareOriginal(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, key: string,
  selection: AiQuoteSelectionProofDraft, original: AiApprovalApplicationReferenceDraft) {
  if (!storage) throw Error('AI_RESULT_UNKNOWN');
  const previous = readQuoteReprepareOriginal(storage, key, selection);
  if (previous && !same(previous, original)) throw Error('AI_REVISION_CONFLICT');
  const raw = JSON.stringify({ selection, original });
  // Validate the exact journal shape before writing, and never overwrite an
  // unreadable or different original with a newly observed proposal.
  readQuoteReprepareOriginal({ getItem: () => raw }, key, selection);
  storage.setItem(key, raw);
  if (storage.getItem(key) !== raw) throw Error('AI_RESULT_UNKNOWN');
  return structuredClone(original);
}

export class QuoteReprepareSession {
  private active = false; private flight: AbortController | null = null;
  private readonly operationKey = crypto.randomUUID(); private readonly listeners = new Set<() => void>();
  private prepared: { input: AiHumanQuoteOrderRepreparePreparationInputDraft; signature: string } | null = null;
  private state: QuoteReprepareState;
  constructor(private readonly selection: AiQuoteSelectionProofDraft, private readonly ports: Ports,
    private readonly current: () => boolean, private readonly original: () => AiApprovalApplicationReferenceDraft | null,
    private readonly writesAllowed: () => boolean,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, private readonly key: string) {
    let locked = true; try { locked = !storage || storage.getItem(key) !== null; } catch { /* no durable locator, no dispatch */ }
    this.state = Object.freeze({ busy: false, locked, ready: false, items: [], nextCursor: null, listed: false,
      preparation: null, replacement: null, feedback: locked ? 'unknown' : 'idle' });
  }
  snapshot = () => this.state;
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  activate() { this.active = true; }
  retract() { this.prepared = null; this.flight?.abort(); this.publish({ ready: false, preparation: null, replacement: null, items: [], nextCursor: null, listed: false }); }
  dispose() { this.active = false; this.flight?.abort(); this.prepared = null; }
  clearPreparation() { this.prepared = null; this.publish({ ready: false, preparation: null, replacement: null }); }
  private publish(patch: Partial<QuoteReprepareState>) { this.state = Object.freeze({ ...this.state, ...patch }); this.listeners.forEach(fn => fn()); }
  private check(signal?: AbortSignal, original?: AiApprovalApplicationReferenceDraft) {
    if (!this.active || !this.current() || signal?.aborted) throw conversationPresentationInterrupted();
    if (original && !same(this.original(), original)) throw Error('AI_REVISION_CONFLICT');
  }
  private journal(): AiHumanQuoteOrderReprepareRequestDraft {
    const raw = this.storage?.getItem(this.key); if (!raw || raw.length > 5120) throw Error('AI_RESULT_UNKNOWN');
    const command = JSON.parse(raw);
    if (!validateAiQuoteSelectionHttpValue('AiHumanQuoteOrderReprepareRequestDraft', command)
      || !same(command.selection, this.selection) || command.command.originalTaskId !== this.selection.taskId
      || command.command.replacement.taskId === this.selection.taskId) throw Error('AI_RESULT_UNKNOWN');
    return command;
  }
  private async read(input: AiHumanQuoteOrderRepreparePreparationInputDraft, signal: AbortSignal) {
    this.check(signal, input.original);
    const value = await this.ports.repreparePreparation(input, signal); this.check(signal, input.original);
    if (!validateAiQuoteSelectionHttpValue('AiHumanQuoteOrderRepreparePreparationDraft', value)
      || !same(value.selection, this.selection) || !same(value.command.original, input.original)
      || value.command.operationKey !== input.operationKey || value.command.originalTaskId !== this.selection.taskId
      || value.replacement.taskId !== input.replacementTaskId || value.replacement.taskId === this.selection.taskId
      || value.command.replacement.taskId !== value.replacement.taskId || value.command.replacement.runId !== value.replacement.runId
      || value.command.replacement.originalInputRef !== value.replacement.originalInputRef
      || value.command.replacement.quoteSelectionRef !== value.replacement.selectionId || value.command.replacement.fingerprint !== value.replacement.inputHash
      || value.originalReview.proposal.payload.taskId !== this.selection.taskId
      || value.originalReview.proposal.payload.proposalId !== input.original.proposalId
      || value.originalReview.proposal.payload.revision !== input.original.proposalRevision
      || value.originalReview.proposal.payloadHash !== input.original.reviewedPayloadHash
      || value.replacementReview.proposal.payload.taskId !== value.replacement.taskId) throw Error('AI_RESULT_UNKNOWN');
    return structuredClone(value);
  }
  private observe(value: unknown, command: AiHumanQuoteOrderReprepareRequestDraft, returned?: RepreparedQuoteTarget) {
    if (!validateAiQuoteSelectionHttpValue('AiHumanQuoteOrderReprepareResponseDraft', value)
      || !same(this.journal(), command) || value.receipt.originalTaskId !== this.selection.taskId
      || value.receipt.operationKey !== command.command.operationKey || !same(value.receipt.original, command.command.original)
      || value.receipt.replacementTaskId !== command.command.replacement.taskId) throw Error('AI_RESULT_UNKNOWN');
    if (value.receipt.state !== 'prepared') {
      this.publish({ replacement: null, feedback: 'unknown' });
      return;
    }
    const next = value.replacement, expected = command.command.replacement, proposal = value.receipt.proposal;
    const payload = next?.review.proposal.payload, action = payload?.actions[0], quote = next?.review.deterministic.target;
    if (!next || next.selection.taskId !== expected.taskId || next.selection.runId !== expected.runId
      || next.selection.selectionId !== expected.quoteSelectionRef || next.selection.originalInputRef !== expected.originalInputRef
      || next.selection.inputHash !== expected.fingerprint || !payload || payload.taskId !== expected.taskId
      || payload.contractVersion !== proposal.contractVersion || payload.proposalId !== proposal.proposalId
      || payload.revision !== proposal.proposalRevision || next.review.proposal.payloadHash !== proposal.reviewedPayloadHash
      || payload.actions.length !== 1 || action?.actionId !== expected.actionId || action.toolCode !== 'rental.order.commit'
      || !quote || !same(quote, action.target)) throw Error('AI_RESULT_UNKNOWN');
    const replacement = { taskId: expected.taskId, runId: expected.runId, stepId: expected.stepId,
      quoteId: quote.resourceId, proposal: structuredClone(proposal) };
    if (returned && !same(returned, replacement)) throw Error('AI_REVISION_CONFLICT');
    this.publish({ replacement, feedback: 'observed' });
  }
  private async run(work: (signal: AbortSignal) => Promise<void>) {
    this.check(); if (this.flight) throw Error('AI_BUSY');
    const controller = new AbortController(); this.flight = controller; this.publish({ busy: true, feedback: 'idle' });
    try { await work(controller.signal); this.check(controller.signal); }
    catch (error) {
      if (this.active) { this.prepared = null; this.publish({ ready: false, preparation: null, replacement: null, feedback: 'unknown' }); }
      throw conversationReadFailure(error, controller.signal);
    }
    finally { if (this.flight === controller) this.flight = null; if (this.active) this.publish({ busy: false }); }
  }
  list = (cursor?: string) => this.run(async signal => {
    if (this.state.locked) throw Error('AI_RESULT_UNKNOWN'); this.clearPreparation();
    const page = await this.ports.list({ sceneCode: 'quote_clarification', status: 'waiting_confirmation', limit: 50, ...(cursor ? { cursor } : {}) }, signal);
    this.check(signal);
    if (!page || !Array.isArray(page.items) || page.items.length > 50 || page.nextCursor !== null && (typeof page.nextCursor !== 'string' || page.nextCursor.length > 4096)
      || page.items.some(row => !/^[0-9a-f-]{36}$/iu.test(row.taskId) || row.sceneCode !== 'quote_clarification'
        || row.status !== 'waiting_confirmation' || row.cancelRequestedAt !== null || !Number.isSafeInteger(row.revision) || row.revision < 1)
      || new Set(page.items.map(row => row.taskId)).size !== page.items.length) throw Error('AI_RESOURCE_UNAVAILABLE');
    this.publish({ items: structuredClone(page.items.filter(row => row.taskId !== this.selection.taskId)), nextCursor: page.nextCursor, listed: true });
  });
  inspect = (replacementTaskId: string) => this.inspectReplacement(replacementTaskId);
  /** An explicitly selected linked quote is already identified by its original
   * receipt. The server still locates/rechecks its real wait and full material. */
  inspectLinked = (selection: AiQuoteSelectionProofDraft, current: () => boolean) => this.inspectReplacement(selection.taskId, { selection, current });
  private inspectReplacement(replacementTaskId: string, linked?: { selection: AiQuoteSelectionProofDraft; current: () => boolean }) { return this.run(async signal => {
    if (this.state.locked || (linked ? !linked.current() || linked.selection.taskId === this.selection.taskId
      || linked.selection.originalInputRef === this.selection.originalInputRef
      : !this.state.items.some(row => row.taskId === replacementTaskId))) throw Error('AI_RESOURCE_UNAVAILABLE');
    const original = this.original(); if (!original) throw Error('AI_RESOURCE_UNAVAILABLE');
    this.clearPreparation();
    const input: AiHumanQuoteOrderRepreparePreparationInputDraft = { selection: this.selection, original: structuredClone(original), replacementTaskId,
      operationKey: this.operationKey, intent: 'inspect' };
    const value = await this.read(input, signal), signature = await commandHash(value); this.check(signal, original);
    if (linked && (!linked.current() || !same(value.replacement, linked.selection))) throw Error('AI_REVISION_CONFLICT');
    this.prepared = { input, signature }; this.publish({ preparation: value, ready: true, feedback: 'observed' });
  }); }
  confirm = () => this.run(async signal => {
    const previous = this.prepared;
    if (this.state.locked || !this.state.ready || !previous || !this.storage || this.storage.getItem(this.key) !== null) throw Error('AI_RESULT_UNKNOWN');
    this.prepared = null; this.publish({ ready: false, preparation: null });
    const value = await this.read(previous.input, signal);
    if (await commandHash(value) !== previous.signature) throw Error('AI_REVISION_CONFLICT');
    const command = { selection: this.selection, command: value.command }, raw = JSON.stringify(command);
    this.check(signal, previous.input.original);
    if (!this.writesAllowed()) throw Error('AI_REVISION_CONFLICT');
    if (raw.length > 5120 || !validateAiQuoteSelectionHttpValue('AiHumanQuoteOrderReprepareRequestDraft', command)) throw Error('AI_RESULT_UNKNOWN');
    this.publish({ locked: true }); this.storage.setItem(this.key, raw);
    if (this.storage.getItem(this.key) !== raw) throw Error('AI_RESULT_UNKNOWN');
    this.check(signal, previous.input.original);
    const response = await this.ports.reprepare(command, signal); this.check(signal); this.observe(response, command);
  });
  reconcile = (returned?: { original: AiApprovalApplicationReferenceDraft; target: RepreparedQuoteTarget }) => this.run(async signal => {
    this.clearPreparation(); const command = this.journal();
    if (returned && !same(returned.original, command.command.original)) throw Error('AI_REVISION_CONFLICT');
    const response = await this.ports.reprepareReceipt(command, signal);
    this.check(signal); this.observe(response, command, returned?.target);
  });
}

type ReissuePorts = {
  revalidateParameters?(review: WorkbenchQuoteParameterReview, signal: AbortSignal): Promise<AiWorkbenchFieldMaterialDraft>;
  reissuePreparation(input: AiQuoteRequestReissuePreparationInputDraft, signal: AbortSignal): Promise<AiQuoteRequestReissuePreparationDraft>;
  reissueRequest(input: AiQuoteRequestReissueCreateDraft, signal: AbortSignal): Promise<AiQuoteRequestReissueOperationDraft>;
  reissueOperation(input: AiQuoteRequestReissueReferenceDraft, signal: AbortSignal): Promise<AiQuoteRequestReissueOperationDraft>;
  reviewOriginalQuote(input: AiSceneRequestReadDraft, signal: AbortSignal): Promise<AiOriginalQuoteReviewResponseDraft>;
  confirmOriginalQuote(input: AiSceneQuoteConfirmDraft, signal: AbortSignal): Promise<AiOriginalQuoteConfirmResponseDraft>;
  originalQuoteReceipt(input: AiSceneRequestReadDraft, signal: AbortSignal): Promise<AiOriginalQuoteReceiptResponseDraft>;
  reissuedSelectionPreparation(input: AiQuoteRequestReissueReferenceDraft, signal: AbortSignal): Promise<AiQuoteRequestReissueSelectionPreparationDraft>;
  selectReissuedQuote(input: AiQuoteRequestReissueSelectDraft, signal: AbortSignal): Promise<AiQuoteRequestReissueSelectionOperationDraft>;
  reissuedSelectionOperation(input: AiQuoteRequestReissueReferenceDraft, signal: AbortSignal): Promise<AiQuoteRequestReissueSelectionOperationDraft>;
  start(input: AiSelectedQuoteTaskRequestDraft, signal: AbortSignal): Promise<AiSelectedQuoteTaskRunDraft>;
};
type RequestPhase = 'request' | 'quote' | 'selection' | 'start';
type RequestMarker = { version: 1; reference: AiQuoteRequestReissueReferenceDraft; phase: RequestPhase };
type LinkedRequest = Extract<AiQuoteRequestReissueOperationDraft, { status: 'linked_request_recorded' }>;
type SavedQuote = Extract<AiOriginalQuoteReceiptResponseDraft['result'], { quote: unknown }>;
type QuoteReceipt = { state: 'unread' | 'unverified' | 'unavailable' } | { state: 'saved'; result: SavedQuote };
type QuoteDraftScope = { signal: AbortSignal; owner: string };
type ConditionEdits = { edits: QuoteConditionDraft | null; conflicts: QuoteConditionDraft[] };
type OriginalConditions = ConditionEdits & { original: AiApprovalApplicationReferenceDraft; sourceHash: string; operationKey?: string };
const hiddenQuoteDrafts = new WeakMap<AbortSignal, { owner: string; conditions: OriginalConditions }>();
const clearHiddenQuoteDraft = (event: Event) => { if (event.target instanceof AbortSignal) hiddenQuoteDrafts.delete(event.target); };
export type QuoteRequestReissueState = Readonly<{ busy: boolean; invalid: boolean; phase: RequestPhase | null; unknown: boolean;
  parameterFeedback: 'adopted' | 'conflict' | null; requestEditsRetained: boolean;
  conditionConflicts: readonly QuoteConditionDraft[];
  candidate: AiSceneQuoteCandidate | null; preparation: AiQuoteRequestReissuePreparationDraft | null;
  operation: AiQuoteRequestReissueOperationDraft | null; quoteReview: AiOriginalQuoteReviewResponseDraft | null;
  quoteReceipt: QuoteReceipt; selectionUnavailable: boolean; startResponse: AiSelectedQuoteTaskRunDraft | null;
  selectionPreparation: AiQuoteRequestReissueSelectionPreparationDraft | null; selection: AiQuoteRequestReissueSelectionOperationDraft | null }>;

/** One linked request, original Core quotation and original selection. Only
 * phase/locator metadata persists; unknown phases permit their original reads.
 * Same-proposal source changes retain manual edits for explicit comparison;
 * row positions never rebase themselves onto a different source.
 * This session does not call a model, calculate money or grant a new approval. */
export class QuoteRequestReissueSession {
  private active = false; private flight: AbortController | null = null;
  private readonly listeners = new Set<() => void>(); private state: QuoteRequestReissueState;
  private conditions: OriginalConditions | null = null;
  constructor(private readonly selection: AiQuoteSelectionProofDraft, private readonly ports: ReissuePorts,
    private readonly current: () => boolean, private readonly original: () => AiApprovalApplicationReferenceDraft | null,
    private readonly writesAllowed: () => boolean,
    private readonly scope: { tenantId: string; workspaceId: string },
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, private readonly key: string,
    private readonly draftScope?: QuoteDraftScope) {
    let phase: RequestPhase | null = null, invalid = false;
    try { phase = this.marker()?.phase ?? null; } catch { invalid = true; }
    this.state = Object.freeze({ busy: false, invalid, phase, unknown: !!phase, parameterFeedback: null, requestEditsRetained: false,
      conditionConflicts: [], candidate: null, preparation: null,
      operation: null, quoteReview: null, quoteReceipt: { state: 'unread' } as const, selectionUnavailable: false,
      selectionPreparation: null, selection: null, startResponse: null });
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<QuoteRequestReissueState>) {
    if (!this.active || !this.current()) return;
    this.state = Object.freeze({ ...this.state, ...patch }); this.listeners.forEach(listener => listener());
  }
  private check(signal?: AbortSignal, original?: AiApprovalApplicationReferenceDraft) {
    if (!this.active || !this.current() || signal?.aborted) throw conversationPresentationInterrupted();
    if (original && !same(original, this.original())) throw Error('AI_REVISION_CONFLICT');
  }
  private checkScope(scope: { tenantId: string; workspaceId: string }) {
    if (scope.tenantId !== this.scope.tenantId || scope.workspaceId !== this.scope.workspaceId) throw Error('AI_SCOPE_CHANGED');
  }
  private marker(): RequestMarker | null {
    if (!this.storage) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    const raw = this.storage.getItem(this.key); if (raw === null) return null;
    if (!raw || raw.length > 2048) throw Error('AI_RESULT_UNKNOWN');
    const value = JSON.parse(raw);
    if (!value || Object.keys(value).sort().join(',') !== 'phase,reference,version' || value.version !== 1
      || !['request', 'quote', 'selection', 'start'].includes(value.phase)
      || !validateAiQuoteSelectionHttpValue('AiQuoteRequestReissueReferenceDraft', value.reference)
      || !same(value.reference.selection, this.selection)) throw Error('AI_RESULT_UNKNOWN');
    return value;
  }
  private retain(value: RequestMarker, previous: RequestMarker | null) {
    if (!this.storage || !same(this.marker(), previous)) throw Error('AI_RESULT_UNKNOWN');
    const raw = JSON.stringify(value); if (raw.length > 2048) throw Error('AI_RESULT_UNKNOWN');
    this.storage.setItem(this.key, raw); if (this.storage.getItem(this.key) !== raw) throw Error('AI_RESULT_UNKNOWN');
    this.publish({ phase: value.phase, unknown: true });
  }
  activate() {
    this.active = true;
    const scope = this.draftScope, parked = scope && hiddenQuoteDrafts.get(scope.signal);
    if (scope && parked && parked.owner !== scope.owner && this.current()) hiddenQuoteDrafts.delete(scope.signal);
  }
  retract(preserveDraft = false) {
    this.flight?.abort(); this.flight = null;
    if (!preserveDraft) this.conditions = null;
    this.state = Object.freeze({ ...this.state, busy: false, unknown: !!this.state.phase, requestEditsRetained: false,
      candidate: preserveDraft && !this.state.phase ? this.state.candidate : null, preparation: null, parameterFeedback: null,
      conditionConflicts: preserveDraft && !this.state.phase ? this.state.conditionConflicts : [],
      operation: null, quoteReview: null, quoteReceipt: { state: 'unread' } as const, selectionUnavailable: false,
      selectionPreparation: null, selection: null, startResponse: null });
    if (this.active) this.listeners.forEach(listener => listener());
  }
  dispose() {
    // The original GUI may unmount this form while the session stays live.
    // Park edits only; proposal authority and prepared confirmations are lost.
    this.parkDraft(); this.active = false; this.retract();
  }
  parkDraft() {
    const scope = this.draftScope, conditions = this.conditions;
    if (!this.active || !scope || scope.signal.aborted || !conditions || (!conditions.edits && !conditions.conflicts.length)
      || !same(conditions.original, this.original())) return;
    try {
      const marker = this.marker();
      if (marker ? !this.matchesRequestEdits(conditions, marker) : !!conditions.operationKey || !this.state.candidate) return;
    } catch { return; }
    hiddenQuoteDrafts.set(scope.signal, { owner: scope.owner, conditions: structuredClone(conditions) });
    scope.signal.addEventListener('abort', clearHiddenQuoteDraft, { once: true });
  }
  forgetHiddenDraft() {
    const scope = this.draftScope;
    if (scope && hiddenQuoteDrafts.get(scope.signal)?.owner === scope.owner) hiddenQuoteDrafts.delete(scope.signal);
  }
  reviewOriginal(original: AiApprovalApplicationReferenceDraft) {
    const scope = this.draftScope, parked = scope && hiddenQuoteDrafts.get(scope.signal);
    if (scope && parked?.owner === scope.owner && !same(parked.conditions.original, original)) hiddenQuoteDrafts.delete(scope.signal);
  }
  private parkedConditions() {
    const scope = this.draftScope, parked = scope && !scope.signal.aborted ? hiddenQuoteDrafts.get(scope.signal) : undefined;
    return parked && parked.owner === scope?.owner ? parked.conditions : null;
  }
  private matchesRequestEdits(conditions: OriginalConditions | null, marker: RequestMarker) {
    return marker.phase === 'request' && conditions?.operationKey === marker.reference.operationKey
      && same(conditions.original, marker.reference.original);
  }
  private readDraft(source: AiQuoteRequestReissuePreparationDraft): ConditionEdits {
    const conditions = this.conditions ?? this.parkedConditions();
    if (!conditions || conditions.operationKey || !same(conditions.original, source.original)) return { edits: null, conflicts: [] };
    if (conditions.sourceHash === source.sourceHash) return structuredClone({ edits: conditions.edits, conflicts: conditions.conflicts });
    // A new source cannot inherit the old item's positional edits. Keep only
    // those manual differences for explicit comparison with the fresh form.
    return structuredClone({ edits: null, conflicts: [...conditions.conflicts, ...(conditions.edits ? [conditions.edits] : [])] });
  }
  private rememberConditions(source: AiQuoteRequestReissuePreparationDraft, draft: ConditionEdits) {
    if (this.marker()) throw Error('AI_RESULT_UNKNOWN');
    this.conditions = { original: structuredClone(source.original), sourceHash: source.sourceHash, ...structuredClone(draft) };
    if (this.draftScope) hiddenQuoteDrafts.delete(this.draftScope.signal);
  }
  clearConditionPreview() { this.publish({ preparation: null, parameterFeedback: null }); }
  private async run(work: (signal: AbortSignal) => Promise<void>, preserveMaterial = false) {
    this.check(); if (this.flight || this.state.invalid) throw Error('AI_OPERATION_BUSY');
    const controller = new AbortController(); this.flight = controller; this.publish({ busy: true });
    try { await work(controller.signal); this.check(controller.signal); }
    catch (error) {
      if (!preserveMaterial && this.flight === controller && !controller.signal.aborted) this.publish({ unknown: !!this.state.phase,
        preparation: null, quoteReview: null, selectionPreparation: null });
      throw conversationReadFailure(error, controller.signal);
    }
    finally { if (this.flight === controller) {
      this.flight = null;
      // A collapsed pane cannot publish material or dispatch more work, but
      // the completed original request must release this session's busy flag.
      if (this.active) {
        this.state = Object.freeze({ ...this.state, busy: false });
        this.listeners.forEach(listener => listener());
      }
    } }
  }
  private input(candidate?: AiSceneQuoteCandidate): AiQuoteRequestReissuePreparationInputDraft {
    const original = this.original(); if (!original || this.state.phase || this.state.unknown || this.marker()) throw Error('AI_RESOURCE_UNAVAILABLE');
    return { selection: this.selection, original: structuredClone(original), intent: 'change_plan', ...(candidate ? { candidate } : {}) };
  }
  private async readConditions(input: AiQuoteRequestReissuePreparationInputDraft, signal: AbortSignal) {
    this.check(signal, input.original);
    const value = await this.ports.reissuePreparation(input, signal); this.check(signal, input.original);
    if (!validateAiQuoteSelectionHttpValue('AiQuoteRequestReissuePreparationDraft', value)
      || !same(value.selection, this.selection) || !same(value.original, input.original) || value.intent !== input.intent
      || input.candidate && !same(input.candidate, value.candidate)) throw Error('AI_REVISION_CONFLICT');
    this.checkScope(value.scope); this.checkScope(value.preparation.scope); return value;
  }
  private showConditions(value: AiQuoteRequestReissuePreparationDraft) {
    const draft = this.readDraft(value);
    const candidate = draft.edits ? applyQuoteConditionDraft(value.candidate, draft.edits) : structuredClone(value.candidate);
    this.rememberConditions(value, draft);
    this.publish({ candidate, preparation: draft.edits || draft.conflicts.length ? null : value,
      parameterFeedback: null, conditionConflicts: draft.conflicts });
  }
  prepareConditions = () => this.run(async signal => this.showConditions(await this.readConditions(this.input(), signal)));
  adoptParameters = (review: WorkbenchQuoteParameterReview, currentReview: () => WorkbenchQuoteParameterReview | null) => this.run(async signal => {
    const checked = inspectWorkbenchQuoteParameterCandidate(review.candidate, review.fieldMaterial), current = this.state.candidate;
    const valid = () => {
      this.check(signal);
      if (!same(currentReview(), checked) || checked.candidate.binding.taskId !== this.selection.taskId
        || checked.candidate.binding.original.inputRef !== this.selection.originalInputRef
        || Date.parse(checked.expiresAt) <= Date.now()) throw Error('AI_REVISION_CONFLICT');
    };
    valid();
    if (!this.ports.revalidateParameters) throw Error('AI_RESOURCE_UNAVAILABLE');
    const source = await this.readConditions(this.input(), signal); valid();
    const material = await this.ports.revalidateParameters(checked, signal); valid();
    if (!same(material, checked.fieldMaterial)) throw Error('AI_REVISION_CONFLICT');
    const draft = this.readDraft(source);
    const sameSource = this.conditions?.sourceHash === source.sourceHash && same(this.conditions.original, source.original);
    const restored = (sameSource ? current : null) ?? (draft.edits ? applyQuoteConditionDraft(source.candidate, draft.edits) : null);
    if (draft.conflicts.length) {
      this.rememberConditions(source, draft);
      this.publish({ candidate: restored ?? structuredClone(source.candidate), preparation: null,
        conditionConflicts: draft.conflicts, parameterFeedback: 'conflict' });
      return;
    }
    const merged = await mergeWorkbenchQuoteParameters(checked, source.candidate, restored); valid();
    // Explicitly adopted parameters are now part of this manual draft. A later
    // re-read or GUI return must not silently drop the user's accepted values.
    this.rememberConditions(source, { ...draft,
      edits: editQuoteConditionDraft(draft.edits, restored ?? source.candidate, merged.candidate) });
    this.publish({ candidate: merged.candidate, preparation: null, conditionConflicts: [],
      parameterFeedback: merged.conflicts.length ? 'conflict' : 'adopted' });
  });
  editConditions(value: AiSceneQuoteCandidate, listEdit?: QuoteItemListEdit) {
    this.check(); if (this.marker() || this.state.busy) throw Error('AI_OPERATION_BUSY');
    if (this.conditions && this.state.candidate) this.conditions.edits = editQuoteConditionDraft(this.conditions.edits, this.state.candidate, value, listEdit);
    this.publish({ candidate: structuredClone(value), preparation: null, parameterFeedback: null });
  }
  resolveConditionConflicts() {
    this.check();
    if (this.state.busy || this.state.phase || this.state.unknown || this.state.invalid || this.marker()
      || !this.conditions || !same(this.conditions.original, this.original()) || !this.state.candidate
      || !this.conditions.conflicts.length) throw Error('AI_REVISION_CONFLICT');
    this.conditions.conflicts = [];
    // This only ends the local comparison. The form still needs its original
    // server review before any new request can be saved.
    this.publish({ conditionConflicts: [], preparation: null, parameterFeedback: null });
  }
  private async reviewCurrentConditions(signal: AbortSignal) {
    if (this.state.conditionConflicts.length) throw Error('AI_REVISION_CONFLICT');
    const candidate = this.state.candidate;
    if (!candidate || !validateAiSceneQuoteCandidateDraft(candidate)) throw Error('AI_INVALID_INPUT');
    const input = this.input(), source = await this.readConditions(input, signal);
    if (this.conditions?.sourceHash !== source.sourceHash || !same(this.conditions.original, source.original)) {
      this.showConditions(source);
      return null;
    }
    let value = source;
    if (!same(candidate, source.candidate)) {
      // The producer includes the candidate in sourceHash. Check the original
      // source on both sides of the edited read to keep these two bases aligned.
      value = await this.readConditions({ ...input, candidate: structuredClone(candidate) }, signal);
      const latest = await this.readConditions(input, signal);
      if (latest.sourceHash !== source.sourceHash) {
        this.showConditions(latest);
        return null;
      }
    }
    if (this.marker()) throw Error('AI_RESULT_UNKNOWN');
    return value;
  }
  inspectConditions = async () => {
    let reviewed = false;
    await this.run(async signal => {
      const value = await this.reviewCurrentConditions(signal);
      if (value) { this.publish({ preparation: value }); reviewed = true; }
    });
    if (!reviewed) throw Error('AI_REVISION_CONFLICT');
  };
  verifyManualForm = async (basis: QuoteRequestReissueState) => {
    if (this.state !== basis || !quoteNeedsOriginalOrderForm(basis.candidate, basis.preparation?.preparation))
      throw conversationPresentationInterrupted();
    let verified = false;
    await this.run(async signal => {
      const current = await this.reviewCurrentConditions(signal);
      if (!current) return;
      verified = quoteNeedsOriginalOrderForm(current.candidate, current.preparation)
        && (!basis.preparation || await this.preparedSignature(basis.preparation) === await this.preparedSignature(current));
      this.check(signal, current.original);
      if (this.marker()) throw Error('AI_RESULT_UNKNOWN');
      this.publish({ preparation: current });
    });
    return verified ? this.state : null;
  };
  private preparedSignature(value: AiQuoteRequestReissuePreparationDraft | AiOriginalQuoteReviewResponseDraft) {
    const p = 'facts' in value ? value.facts : value.preparation;
    return commandHash({ source: 'sourceHash' in value ? value.sourceHash : value.original.contentHash,
      candidate: 'candidate' in value ? value.candidate : undefined, status: p.status,
      ...('request' in p ? { request: p.request, selectionRevision: p.selectionRevision, configVersion: p.configVersion,
        configurationFingerprint: p.configurationFingerprint, addressFingerprint: p.addressFingerprint, availability: p.availability.result }
        : { preparation: { ...p, observedAt: undefined } }) });
  }
  createRequest = () => this.run(async signal => {
    const before = this.state.preparation;
    if (!before || before.preparation.status !== 'ready' || this.state.conditionConflicts.length || this.marker()) throw Error('AI_RESOURCE_UNAVAILABLE');
    const value = await this.readConditions(this.input(structuredClone(before.candidate)), signal);
    if (value.preparation.status !== 'ready' || await this.preparedSignature(before) !== await this.preparedSignature(value)) throw Error('AI_REVISION_CONFLICT');
    const reference: AiQuoteRequestReissueReferenceDraft = { selection: this.selection, original: value.original,
      intent: value.intent, operationKey: crypto.randomUUID() }, marker: RequestMarker = { version: 1, reference, phase: 'request' };
    this.check(signal, value.original);
    if (!this.writesAllowed()) throw Error('AI_REVISION_CONFLICT');
    this.retain(marker, null);
    // Once dispatched, the same operation can still be unknown. Retain only
    // the member's changes in memory under that operation until it is observed.
    if (this.conditions?.edits) {
      this.conditions = { ...this.conditions, operationKey: reference.operationKey };
      this.parkDraft();
    }
    this.publish({ candidate: null, preparation: null, conditionConflicts: [], requestEditsRetained: this.matchesRequestEdits(this.conditions, marker) });
    this.check(signal, value.original);
    const response = await this.ports.reissueRequest({ ...reference, candidate: value.candidate, sourceHash: value.sourceHash,
      decision: 'create_linked_quote_request' }, signal); this.check(signal); this.observeRequest(response, marker);
  });
  private checkRequestObservation(value: AiQuoteRequestReissueOperationDraft, marker: RequestMarker) {
    this.checkScope(value.scope);
    if (!same(value.reference, marker.reference) || !same(this.marker(), marker)) throw Error('AI_RESULT_UNKNOWN');
    if (value.status === 'linked_request_recorded' && (value.original.inputRef === this.selection.originalInputRef
      || value.task.state === 'observed' && value.task.taskId === this.selection.taskId)) throw Error('AI_RESULT_UNKNOWN');
  }
  private observeRequest(value: AiQuoteRequestReissueOperationDraft, marker: RequestMarker) {
    this.checkRequestObservation(value, marker);
    const localEdits = this.matchesRequestEdits(this.conditions, marker);
    const parkedEdits = this.matchesRequestEdits(this.parkedConditions(), marker);
    if (value.status === 'linked_request_recorded') {
      if (localEdits) this.conditions = null;
      if (parkedEdits) this.forgetHiddenDraft();
    }
    this.publish({ operation: value, unknown: value.status !== 'linked_request_recorded' || marker.phase !== 'request',
      requestEditsRetained: value.status === 'not_observed' && (localEdits || parkedEdits) });
  }
  private linked() {
    const marker = this.marker(), value = this.state.operation;
    if (!marker || !value || value.status !== 'linked_request_recorded' || value.task.state !== 'observed'
      || !same(marker.reference, value.reference)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return { marker, original: value.original, task: value.task, admission: value.admission };
  }
  private async readLinkedTaskReceipt(linked: ReturnType<QuoteRequestReissueSession['linked']>, signal: AbortSignal) {
    const request = await this.ports.reissueOperation(linked.marker.reference, signal); this.check(signal);
    this.checkRequestObservation(request, linked.marker);
    if (request.status !== 'linked_request_recorded' || request.task.state !== 'observed') throw Error('AI_RESULT_UNKNOWN');
    if (!same(request.original, linked.original) || request.task.taskId !== linked.task.taskId || request.task.runId !== linked.task.runId)
      throw Error('AI_REVISION_CONFLICT');
    return request.task;
  }
  /** Navigation rechecks the recorded link and Task together. Its read can
   * fail independently of the quote, selection and original operation state. */
  verifyLinkedTask = async (basis: QuoteRequestReissueState,
    observeTask: (task: Extract<AiSceneTaskReceiptDraft, { state: 'observed' }>, signal: AbortSignal) => Promise<string>) => {
    if (this.state !== basis) throw conversationPresentationInterrupted();
    await this.run(async signal => {
      const linked = this.linked();
      const before = await this.readLinkedTaskReceipt(linked, signal);
      const snapshot = await observeTask(before, signal); this.check(signal);
      const after = await this.readLinkedTaskReceipt(linked, signal);
      if (after.revision !== before.revision || after.status !== before.status || await observeTask(after, signal) !== snapshot)
        throw Error('AI_REVISION_CONFLICT');
      this.check(signal);
      if (!same(this.marker(), linked.marker)) throw Error('AI_RESULT_UNKNOWN');
    }, true);
    return this.state;
  };
  inspectQuote = () => this.run(async signal => {
    const linked = this.linked(); if (linked.marker.phase !== 'request' || this.state.unknown) throw Error('AI_RESULT_UNKNOWN');
    const value = await this.ports.reviewOriginalQuote(linked.original, signal); this.check(signal);
    this.checkQuoteSource(value, linked.original);
    this.publish({ quoteReview: value });
  });
  verifyLinkedManualForm = async (basis: QuoteRequestReissueState) => {
    const prior = basis.quoteReview;
    if (this.state !== basis || basis.phase !== 'request' || basis.unknown || !prior || !quoteNeedsOriginalOrderForm(null, prior.facts))
      throw conversationPresentationInterrupted();
    let verified = false;
    await this.run(async signal => {
      const linked = this.linked();
      if (linked.marker.phase !== 'request') throw Error('AI_RESULT_UNKNOWN');
      const before = await this.readLinkedTaskReceipt(linked, signal);
      if (!same(before, linked.task)) throw Error('AI_REVISION_CONFLICT');
      this.checkQuoteSource(prior, linked.original);
      const current = await this.ports.reviewOriginalQuote(linked.original, signal); this.check(signal);
      this.checkQuoteSource(current, linked.original);
      const sameConditions = await this.preparedSignature(prior) === await this.preparedSignature(current);
      this.check(signal);
      const after = await this.readLinkedTaskReceipt(linked, signal);
      if (!same(before, after) || !same(this.marker(), linked.marker)) throw Error('AI_REVISION_CONFLICT');
      verified = sameConditions && quoteNeedsOriginalOrderForm(null, current.facts);
      this.publish({ quoteReview: current });
    });
    return verified ? this.state : null;
  };
  confirmQuote = () => this.run(async signal => {
    const linked = this.linked(), before = this.state.quoteReview;
    if (linked.marker.phase !== 'request' || this.state.unknown || !before || before.facts.status !== 'ready'
      || before.sources.status !== 'prepared_input_sources') throw Error('AI_RESOURCE_UNAVAILABLE');
    const value = await this.ports.reviewOriginalQuote(linked.original, signal); this.check(signal);
    this.checkQuoteSource(value, linked.original);
    if (value.facts.status !== 'ready' || value.sources.status !== 'prepared_input_sources'
      || await this.preparedSignature(before) !== await this.preparedSignature(value)) throw Error('AI_REVISION_CONFLICT');
    const fingerprint = await commandHash(value.facts.request);
    if (fingerprint !== value.sources.inputFingerprint || value.sources.selectionRevision !== value.facts.selectionRevision) throw Error('AI_REVISION_CONFLICT');
    const marker = { ...linked.marker, phase: 'quote' } as const;
    this.check(signal);
    if (!this.writesAllowed()) throw Error('AI_REVISION_CONFLICT');
    this.retain(marker, linked.marker); this.publish({ quoteReview: null });
    const result = await this.ports.confirmOriginalQuote({ ...linked.original, selectionRevision: value.facts.selectionRevision,
      inputFingerprint: fingerprint, confirmQuote: true }, signal); this.check(signal);
    if (result.result.quote && (result.result.quote.period.startAt !== value.facts.request.startAt || result.result.quote.period.endAt !== value.facts.request.endAt)) throw Error('AI_RESULT_UNKNOWN');
    this.observeQuote(result, linked.original, marker, true);
  });
  private checkQuoteSource(value: AiOriginalQuoteReviewResponseDraft | AiOriginalQuoteConfirmResponseDraft | AiOriginalQuoteReceiptResponseDraft,
    original: AiSceneRequestReadDraft) {
    if (value.original.draftVersion !== original.draftVersion || value.original.inputRef !== original.inputRef
      || value.original.sceneCode !== 'quote_clarification') throw Error('AI_SCOPE_CHANGED');
    this.checkScope('facts' in value ? value.facts.scope : value.result.scope);
  }
  private observeQuote(value: AiOriginalQuoteConfirmResponseDraft | AiOriginalQuoteReceiptResponseDraft, original: AiSceneRequestReadDraft,
    marker: RequestMarker, taskObserved: boolean) {
    this.checkQuoteSource(value, original);
    if (!same(this.marker(), marker)) throw Error('AI_RESULT_UNKNOWN');
    const result = value.result;
    const saved = !!result.quote && result.quotePersistence === 'saved' && (result.status === 'quoted' || result.status === 'expired');
    this.publish({ quoteReceipt: saved ? { state: 'saved', result } : { state: 'unverified' },
      ...(marker.phase === 'quote' ? { unknown: !saved || !taskObserved } : {}) });
  }
  private async readQuoteReceipt(request: LinkedRequest, marker: RequestMarker, signal: AbortSignal) {
    let value: AiOriginalQuoteReceiptResponseDraft;
    try { value = await this.ports.originalQuoteReceipt(request.original, signal); }
    catch (error) {
      const needsOriginalProof = conversationResultRefusalNeedsProof(error);
      if (conversationReadAccessDenied(error, false) && !needsOriginalProof) throw error;
      this.check(signal);
      this.checkRequestObservation(request, marker);
      if (needsOriginalProof) await this.confirmLinkedReceiptAccess(request, marker, signal);
      this.check(signal);
      this.publish({ quoteReceipt: { state: conversationReceiptUnavailable(error) ? 'unavailable' : 'unverified' } });
      return;
    }
    this.check(signal);
    this.checkRequestObservation(request, marker);
    this.observeQuote(value, request.original, marker, request.task.state === 'observed');
  }
  private async confirmLinkedReceiptAccess(request: LinkedRequest, marker: RequestMarker, signal: AbortSignal) {
    // An individual receipt can require more permissions than the linked
    // request. Check the original source before retaining any sibling material.
    try {
      const fresh = await this.ports.reissueOperation(marker.reference, signal); this.check(signal);
      this.checkRequestObservation(fresh, marker);
      if (fresh.status !== 'linked_request_recorded' || !same(fresh.original, request.original)
        || request.task.state === 'observed' && (fresh.task.state !== 'observed'
          || fresh.task.taskId !== request.task.taskId || fresh.task.runId !== request.task.runId)) throw Error('AI_RESULT_UNKNOWN');
      this.publish({ operation: fresh });
    } catch (error) {
      if (!signal.aborted && this.flight?.signal === signal)
        this.publish({ operation: null, quoteReceipt: { state: 'unread' }, selection: null, selectionUnavailable: false });
      throw error;
    }
  }
  private checkSelectionPreparation(value: AiQuoteRequestReissueSelectionPreparationDraft,
    linked: ReturnType<QuoteRequestReissueSession['linked']>, quoteId: string) {
    this.checkScope(value.scope);
    if (!same(this.marker(), linked.marker) || !same(value.reference, linked.marker.reference) || !same(value.original, linked.original)
      || value.selection.originalInputRef !== linked.original.inputRef || value.selection.taskId !== linked.task.taskId
      || value.selection.runId !== linked.task.runId || value.selection.order.quoteId !== quoteId) throw Error('AI_RESULT_UNKNOWN');
  }
  inspectSelection = () => this.run(async signal => {
    const linked = this.linked(), quote = this.state.quoteReceipt;
    if (linked.marker.phase !== 'quote' || this.state.unknown || quote.state !== 'saved' || quote.result.status !== 'quoted') throw Error('AI_RESULT_UNKNOWN');
    const value = await this.ports.reissuedSelectionPreparation(linked.marker.reference, signal); this.check(signal);
    this.checkSelectionPreparation(value, linked, quote.result.quote.id);
    this.publish({ selectionPreparation: value });
  });
  selectQuote = () => this.run(async signal => {
    const linked = this.linked(), before = this.state.selectionPreparation, quote = this.state.quoteReceipt;
    if (linked.marker.phase !== 'quote' || this.state.unknown || !before || quote.state !== 'saved'
      || quote.result.status !== 'quoted') throw Error('AI_RESOURCE_UNAVAILABLE');
    const value = await this.ports.reissuedSelectionPreparation(linked.marker.reference, signal); this.check(signal);
    this.checkSelectionPreparation(value, linked, quote.result.quote.id);
    if (value.reviewHash !== before.reviewHash || !this.writesAllowed()) throw Error('AI_REVISION_CONFLICT');
    this.retain({ ...linked.marker, phase: 'selection' }, linked.marker); this.publish({ selectionPreparation: null });
    const result = await this.ports.selectReissuedQuote({ ...linked.marker.reference, reviewHash: value.reviewHash,
      decision: 'select_reissued_quote' }, signal); this.check(signal); this.observeSelection(result);
  });
  private observeSelection(value: AiQuoteRequestReissueSelectionOperationDraft) {
    const linked = this.linked(); this.checkScope(value.scope);
    if (!same(value.reference, linked.marker.reference) || !same(value.original, linked.original)
      || value.selection.state === 'observed' && (value.selection.receipt.originalInputRef !== linked.original.inputRef
        || value.selection.receipt.taskId !== linked.task.taskId || value.selection.receipt.runId !== linked.task.runId)) throw Error('AI_RESULT_UNKNOWN');
    const quote = this.state.quoteReceipt;
    if (quote.state === 'saved' && value.selection.state === 'observed' && value.selection.receipt.quoteId !== quote.result.quote.id)
      throw Error('AI_REVISION_CONFLICT');
    this.publish({ selection: value, unknown: value.selection.state !== 'observed' || linked.marker.phase === 'start' });
  }
  selectionProof(): AiQuoteSelectionProofDraft | null {
    const value = this.state.selection?.selection; if (!value || value.state !== 'observed') return null;
    const receipt = value.receipt;
    return { draftVersion: receipt.draftVersion, originalInputRef: receipt.originalInputRef, selectionId: receipt.selectionId,
      taskId: receipt.taskId, runId: receipt.runId, inputHash: receipt.inputHash };
  }
  startSelection = () => this.run(async signal => {
    const linked = this.linked(), selection = this.selectionProof(), before = this.state.selection;
    if (linked.marker.phase !== 'selection' || this.state.unknown || !selection || linked.admission !== 'current_policies_available'
      || before?.selection.state !== 'observed' || before.selection.receipt.state !== 'selected_not_approved') throw Error('AI_RESOURCE_UNAVAILABLE');
    const request = await this.ports.reissueOperation(linked.marker.reference, signal); this.check(signal);
    const current = this.checkedLinkedTask(request, linked.marker, selection, linked.original);
    if (current.admission !== 'current_policies_available') throw Error('AI_RESOURCE_UNAVAILABLE');
    const checked = await this.ports.reissuedSelectionOperation(linked.marker.reference, signal); this.check(signal);
    if (!same(checked, before) || !this.writesAllowed()) throw Error('AI_REVISION_CONFLICT');
    const marker = { ...linked.marker, phase: 'start' } as const;
    this.retain(marker, linked.marker);
    const value = await this.ports.start({ selection }, signal); this.check(signal);
    if (!validateAiQuoteSelectionHttpValue('AiSelectedQuoteTaskRunDraft', value)) throw Error('AI_RESULT_UNKNOWN');
    const closing = await this.ports.reissueOperation(marker.reference, signal); this.check(signal);
    const observed = this.checkedLinkedTask(closing, marker, selection, linked.original);
    // The start reply explains this attempt. The original comparison read
    // still has to attest that the replacement reached its approval Step.
    this.publish({ operation: observed, startResponse: structuredClone(value) });
  });
  private checkedLinkedTask(value: AiQuoteRequestReissueOperationDraft, marker: RequestMarker,
    selection: AiQuoteSelectionProofDraft, original: AiSceneRequestReadDraft): LinkedRequest {
    this.checkRequestObservation(value, marker);
    if (value.status !== 'linked_request_recorded' || value.task.state !== 'observed' || !same(value.original, original)
      || value.task.taskId !== selection.taskId || value.task.runId !== selection.runId) throw Error('AI_REVISION_CONFLICT');
    return value;
  }
  currentSelection(basis: QuoteRequestReissueState, selection: AiQuoteSelectionProofDraft) {
    if (this.state !== basis || !this.active || !this.current() || !same(selection, this.selectionProof())) return false;
    try { return this.linked().marker.phase === 'start'; } catch { return false; }
  }
  acknowledgePrepared(basis: QuoteRequestReissueState, selection: AiQuoteSelectionProofDraft) {
    if (!this.currentSelection(basis, selection)) throw Error('AI_RESULT_UNKNOWN');
    this.publish({ unknown: false, startResponse: null });
  }
  reconcile = () => this.run(async signal => {
    const marker = this.marker(); if (!marker) throw Error('AI_OPERATION_LOCATOR_UNAVAILABLE');
    this.publish({ operation: null, unknown: true, quoteReview: null, quoteReceipt: { state: 'unread' }, selectionPreparation: null,
      selection: null, selectionUnavailable: false, startResponse: null, requestEditsRetained: this.matchesRequestEdits(this.conditions, marker)
        || this.matchesRequestEdits(this.parkedConditions(), marker) });
    const request = await this.ports.reissueOperation(marker.reference, signal); this.check(signal); this.observeRequest(request, marker);
    if (request.status !== 'linked_request_recorded' || marker.phase === 'request') return;
    await this.readQuoteReceipt(request, marker, signal);
    if (marker.phase === 'quote' || request.task.state !== 'observed') return;
    let selection: AiQuoteRequestReissueSelectionOperationDraft;
    try { selection = await this.ports.reissuedSelectionOperation(marker.reference, signal); }
    catch (error) {
      if (!conversationResultRefusalNeedsProof(error)) throw error;
      this.check(signal);
      await this.confirmLinkedReceiptAccess(request, marker, signal); this.check(signal);
      this.publish({ selectionUnavailable: true });
      return;
    }
    this.check(signal); this.checkRequestObservation(request, marker); this.observeSelection(selection);
  });
}
