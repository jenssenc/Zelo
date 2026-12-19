
/** Original clarified quote -> explicit selection -> explicit original host.
 * Persist only operation locators before dispatch. Unknown/reload performs
 * original reads; neither preparation nor the journal grants approval. */
import { AI_CONVERSATION_DRAFT_VERSION, AI_QUOTE_SELECTION_DRAFT_VERSION,
  validateAiConversationAdmissionDraft, validateAiQuoteSelectionHttpValue,
  type AiConversationTurnObservationDraft, type AiConversationTurnReferenceDraft,
  type AiClarifiedQuoteSelectionPreparationInputDraft, type AiClarifiedQuoteSelectionPreparationDraft,
  type AiClarifiedQuoteSelectionRequestDraft, type AiClarifiedQuoteSelectionOriginalOperationReadDraft,
  type AiMerchantDelegatedQuoteSelectionPreparationInputDraft, type AiMerchantDelegatedQuoteSelectionPreparationDraft,
  type AiQuoteSelectionCreateDraft, type AiQuoteSelectionOperationLocatorDraft, type EnterpriseOrderDelegationReference,
  type AiQuoteSelectionReceiptDraft, type AiQuoteSelectionProofDraft, type AiSelectedQuoteTaskRequestDraft,
  type AiSelectedQuoteTaskResultDraft, type AiSelectedQuoteTaskRunDraft } from '@rental-os/shared';
import type { ConfirmedQuoteSource } from './conversation-quote-confirmation-session';
import { commandHash } from './budget-settings-session';
import { conversationPresentationInterrupted, conversationReadAccessDenied, conversationReadFailure, conversationReceiptUnavailable } from './conversation-read-errors';

type Ports = {
  admission(input: AiConversationTurnReferenceDraft, signal: AbortSignal): Promise<unknown>;
  prepare(input: AiClarifiedQuoteSelectionPreparationInputDraft, signal: AbortSignal): Promise<unknown>;
  select(input: AiClarifiedQuoteSelectionRequestDraft, signal: AbortSignal): Promise<unknown>;
  operation(input: AiClarifiedQuoteSelectionOriginalOperationReadDraft, signal: AbortSignal): Promise<unknown>;
  start(input: AiSelectedQuoteTaskRequestDraft, signal: AbortSignal): Promise<unknown>;
  result(input: AiSelectedQuoteTaskRequestDraft, signal: AbortSignal): Promise<unknown>;
  prepareMerchantDelegation?(input: AiMerchantDelegatedQuoteSelectionPreparationInputDraft, signal: AbortSignal): Promise<unknown>;
  selectMerchantDelegation?(input: AiQuoteSelectionCreateDraft, signal: AbortSignal): Promise<unknown>;
  merchantDelegationOperation?(input: AiQuoteSelectionOperationLocatorDraft, signal: AbortSignal): Promise<unknown>;
};
type Journal = { version: 1; command: AiClarifiedQuoteSelectionOriginalOperationReadDraft; phase: 'selected' | 'start_requested' }
  | { version: 2; command: { selection: AiQuoteSelectionOperationLocatorDraft }; phase: 'selected' | 'start_requested' };
type Preparation = AiClarifiedQuoteSelectionPreparationDraft | AiMerchantDelegatedQuoteSelectionPreparationDraft;
type ReturnedSelection = { selection: AiQuoteSelectionProofDraft; orderId?: string };
export type QuoteSelectionState = Readonly<{ busy: boolean; locked: boolean; ready: boolean; startRequested: boolean;
  preparation: Preparation | null; receipt: AiQuoteSelectionReceiptDraft | null;
  run: AiSelectedQuoteTaskRunDraft | null; result: AiSelectedQuoteTaskResultDraft | null;
  feedback: 'idle' | 'observed' | 'unavailable' | 'conflict' | 'unknown' }>;
const normalized = (value: unknown): unknown => Array.isArray(value) ? value.map(normalized) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, normalized((value as Record<string, unknown>)[key])])) : value;
const same = (a: unknown, b: unknown) => JSON.stringify(normalized(a)) === JSON.stringify(normalized(b));

export class ConversationQuoteSelectionSession {
  private active = true; private request: AbortController | null = null;
  private prepared: { value: Preparation; signature: string; source: ConfirmedQuoteSource | null;
    delegation: EnterpriseOrderDelegationReference | null } | null = null;
  private readonly selectionKey = crypto.randomUUID(); private readonly listeners = new Set<() => void>();
  private state: QuoteSelectionState;
  constructor(private readonly conversationId: string, private readonly turn: AiConversationTurnObservationDraft,
    private readonly ports: Ports, private readonly current: () => boolean, private readonly source: () => ConfirmedQuoteSource | null,
    private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | undefined, private readonly key: string,
    private readonly delegation: () => EnterpriseOrderDelegationReference | null = () => null,
    private readonly selectedRun: () => string | undefined = () => undefined,
    private readonly writeAllowed: () => boolean = () => true) {
    let locked = true; try { locked = !storage || storage.getItem(key) !== null; } catch { /* unavailable storage cannot dispatch */ }
    this.state = Object.freeze({ busy: false, locked, ready: false, startRequested: false, preparation: null,
      receipt: null, run: null, result: null, feedback: locked ? 'unknown' : 'idle' });
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  activate() { this.active = true; }
  retract() { this.prepared = null; this.request?.abort(); this.publish({ ready: false, preparation: null, receipt: null, run: null, result: null }); }
  dispose() { this.active = false; this.request?.abort(); this.prepared = null; }
  private publish(patch: Partial<QuoteSelectionState>) { this.state = Object.freeze({ ...this.state, ...patch }); this.listeners.forEach(fn => fn()); }
  private check(signal?: AbortSignal, source?: ConfirmedQuoteSource | null) {
    if (!this.active || !this.current() || signal?.aborted) throw conversationPresentationInterrupted();
    if (source !== undefined && !same(this.source(), source)) throw Error('AI_REVISION_CONFLICT');
  }
  private async verifyTurn(signal: AbortSignal) {
    this.check(signal);
    if (this.turn.capabilityCode !== 'quote_clarification' || this.turn.quoteDeliverable === 'saved_quote'
      || this.turn.material !== 'retained' || !this.turn.task || 'creation' in this.turn)
      throw Error('AI_RESOURCE_UNAVAILABLE');
    const query = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: this.conversationId, admissionKey: this.turn.admissionKey };
    const response = await this.ports.admission(query, signal); this.check(signal);
    if (!validateAiConversationAdmissionDraft(response, query)) throw Error('AI_RESULT_UNKNOWN');
    if (response.result === null) throw Error('AI_RESULT_UNKNOWN');
    if (!same(response.result, this.turn)) throw Error('AI_REVISION_CONFLICT');
  }
  private original(): Journal {
    const raw = this.storage?.getItem(this.key); if (!raw || raw.length > 4096) throw Error('AI_RESULT_UNKNOWN');
    const journal = JSON.parse(raw) as Journal;
    if (!journal || Object.keys(journal).length !== 3 || ![1, 2].includes(journal.version)
      || !['selected', 'start_requested'].includes(journal.phase)) throw Error('AI_RESULT_UNKNOWN');
    if (journal.version === 1) {
      if (!validateAiQuoteSelectionHttpValue('AiClarifiedQuoteSelectionOriginalOperationReadDraft', journal.command)) throw Error('AI_RESULT_UNKNOWN');
      const { selection, clarification } = journal.command;
      if (clarification.original.inputRef !== this.turn.original.inputRef || !clarification.reference
        || clarification.reference.taskId !== selection.taskId) throw Error('AI_RESULT_UNKNOWN');
    } else if (!journal.command || Object.keys(journal.command).length !== 1
      || !validateAiQuoteSelectionHttpValue('AiQuoteSelectionOperationLocatorDraft', journal.command.selection)) throw Error('AI_RESULT_UNKNOWN');
    const { selection } = journal.command;
    if (selection.originalInputRef !== this.turn.original.inputRef || selection.taskId !== this.turn.task?.taskId) throw Error('AI_RESULT_UNKNOWN');
    return journal;
  }
  private save(journal: Journal, expected: string | null) {
    if (!this.storage || this.storage.getItem(this.key) !== expected) throw Error('AI_RESULT_UNKNOWN');
    const raw = JSON.stringify(journal); if (raw.length > 4096) throw Error('AI_RESULT_UNKNOWN');
    this.storage.setItem(this.key, raw); if (this.storage.getItem(this.key) !== raw) throw Error('AI_RESULT_UNKNOWN');
  }
  private bindReceipt(receipt: AiQuoteSelectionReceiptDraft, journal: Journal) {
    const original = journal.command.selection;
    if (receipt.draftVersion !== original.draftVersion || receipt.originalInputRef !== original.originalInputRef
      || receipt.selectionKey !== original.selectionKey || receipt.taskId !== original.taskId || receipt.runId !== original.runId
      || receipt.quoteId !== original.quoteId || receipt.revision !== original.expectedSelectionRevision + 1) throw Error('AI_RESULT_UNKNOWN');
  }
  private proof(receipt: AiQuoteSelectionReceiptDraft): AiQuoteSelectionProofDraft {
    return { draftVersion: receipt.draftVersion, originalInputRef: receipt.originalInputRef, selectionId: receipt.selectionId,
      taskId: receipt.taskId, runId: receipt.runId, inputHash: receipt.inputHash };
  }
  private async readSelectionReceipt(journal: Journal, signal: AbortSignal,
    verifyTurn = () => this.verifyTurn(signal)) {
    await verifyTurn();
    if (journal.version === 2 && !this.ports.merchantDelegationOperation) throw Error('AI_RESOURCE_UNAVAILABLE');
    const value = journal.version === 1 ? await this.ports.operation(journal.command, signal)
      : await this.ports.merchantDelegationOperation!(journal.command.selection, signal);
    this.check(signal); await verifyTurn();
    if (!validateAiQuoteSelectionHttpValue('AiQuoteSelectionReconcileResponseDraft', value) || !same(this.original(), journal))
      throw Error('AI_RESULT_UNKNOWN');
    if (value.state === 'not_observed') return null;
    this.bindReceipt(value.receipt, journal);
    return value.receipt;
  }
  private originalResult(value: unknown, receipt: AiQuoteSelectionReceiptDraft) {
    if (!validateAiQuoteSelectionHttpValue('AiSelectedQuoteTaskResultDraft', value)
      || value.status === 'committed' && (value.order.quoteId !== receipt.quoteId || value.source.resourceId !== value.order.id))
      throw Error('AI_RESULT_UNKNOWN');
    return value;
  }
  isCurrentOrder(receipt: AiQuoteSelectionReceiptDraft, result: AiSelectedQuoteTaskResultDraft) {
    return this.active && this.current() && !this.request && this.state.receipt === receipt && this.state.result === result;
  }
  /** Navigation reuses the locked selection and a fresh Core receipt. Keep the
   * link mounted during the read so the checked order can open the GUI. */
  async readOrderForNavigation(receipt: AiQuoteSelectionReceiptDraft,
    displayed: Extract<AiSelectedQuoteTaskResultDraft, { status: 'committed' }>, signal: AbortSignal,
    onAccessDenied: (source: 'turn' | 'selection') => void) {
    const current = () => !signal.aborted && this.isCurrentOrder(receipt, displayed);
    const check = () => { if (!current()) throw conversationPresentationInterrupted(); };
    const verifyTurn = async () => {
      check();
      try { await this.verifyTurn(signal); }
      catch (error) {
        if (current() && conversationReadAccessDenied(error, false)) onAccessDenied('turn');
        throw error;
      }
      check();
    };
    check();
    let checkingSelection = true;
    try {
      const journal = this.original();
      this.bindReceipt(receipt, journal);
      const observed = await this.readSelectionReceipt(journal, signal, verifyTurn); check();
      // Expiry can change the old quote's status without changing its order receipt.
      if (!observed || !same(this.proof(observed), this.proof(receipt))
        || observed.quoteHash !== receipt.quoteHash || observed.expiresAt !== receipt.expiresAt) {
        this.publish({ receipt: null, run: null, result: null, feedback: 'unknown' });
        return null;
      }
      checkingSelection = false;
      const value = await this.ports.result({ selection: this.proof(observed) }, signal); check();
      checkingSelection = true;
      await verifyTurn();
      if (!same(this.original(), journal)) throw Error('AI_RESULT_UNKNOWN');
      checkingSelection = false;
      const result = this.originalResult(value, observed);
      if (result.status !== 'committed' || result.order.id !== displayed.order.id) {
        this.publish({ result: null, feedback: 'unknown' });
        return null;
      }
      return result.order.id;
    } catch (error) {
      if (current() && (conversationReceiptUnavailable(error) || error instanceof Error && error.message === 'AI_RESULT_UNKNOWN')) {
        this.publish({ ...(checkingSelection ? { receipt: null, run: null } : {}), result: null, feedback: 'unknown' });
        if (checkingSelection && conversationReadAccessDenied(error, false)) onAccessDenied('selection');
      }
      throw error;
    }
  }
  private async preparation(source: ConfirmedQuoteSource | null, signal: AbortSignal) {
    this.check(signal, source); await this.verifyTurn(signal);
    const delegation = this.delegation();
    if (delegation) {
      if (!this.ports.prepareMerchantDelegation || !this.turn.task) throw Error('AI_RESOURCE_UNAVAILABLE');
      const query: AiMerchantDelegatedQuoteSelectionPreparationInputDraft = { draftVersion: AI_QUOTE_SELECTION_DRAFT_VERSION,
        originalInputRef: this.turn.original.inputRef, taskId: this.turn.task.taskId,
        runId: source?.runId ?? this.selectedRun() ?? this.turn.task.runId,
        selectionKey: this.selectionKey, expectedSelectionRevision: 0, merchantDelegation: structuredClone(delegation) };
      const value = await this.ports.prepareMerchantDelegation(query, signal); this.check(signal, source); await this.verifyTurn(signal);
      if (!validateAiQuoteSelectionHttpValue('AiMerchantDelegatedQuoteSelectionPreparationDraft', value)
        || !same(this.delegation(), delegation) || value.selection.originalInputRef !== query.originalInputRef
        || value.selection.taskId !== query.taskId || value.selection.runId !== query.runId
        || query.runId !== (source?.runId ?? this.selectedRun() ?? this.turn.task.runId) || value.selection.selectionKey !== query.selectionKey
        || value.selection.expectedSelectionRevision !== 0 || value.selection.order.quoteId !== value.quote.id
        || value.merchantDelegation.reference.delegationKey !== delegation.delegationKey
        || value.merchantDelegation.reference.expectedRevision !== delegation.expectedRevision
        || delegation.approvalId !== undefined && value.merchantDelegation.reference.approvalId !== delegation.approvalId
        || !same(value.selection.merchantDelegation, value.merchantDelegation.reference)
        || value.material.customer.id !== value.selection.order.customerId
        || value.material.booking.identity !== 'enterprise_employee' || value.selection.order.bookingIdentity?.bookingIdentity !== 'enterprise_employee'
        || value.material.booking.enterpriseContractAndPayer !== value.selection.order.bookingIdentity.enterpriseContractAndPayer
        || value.material.booking.corporateCustomerId !== value.selection.order.bookingIdentity.corporateCustomerId
        || value.material.period.startAt !== value.selection.order.startAt || value.material.period.endAt !== value.selection.order.endAt)
        throw Error('AI_RESULT_UNKNOWN');
      return { value: structuredClone(value), signature: await commandHash(value), source: structuredClone(source), delegation: structuredClone(delegation) };
    }
    if (!source) throw Error('AI_RESOURCE_UNAVAILABLE');
    const query: AiClarifiedQuoteSelectionPreparationInputDraft = { selectionKey: this.selectionKey, expectedSelectionRevision: 0,
      clarification: { original: structuredClone(this.turn.original), reference: structuredClone(source.answer.reference) } };
    const value = await this.ports.prepare(query, signal); this.check(signal, source); await this.verifyTurn(signal);
    if (!validateAiQuoteSelectionHttpValue('AiClarifiedQuoteSelectionPreparationDraft', value)
      || !same(value.clarification, query.clarification) || value.selection.originalInputRef !== query.clarification.original.inputRef
      || value.selection.taskId !== this.turn.task?.taskId || value.selection.taskId !== source.answer.reference.taskId
      || value.selection.runId !== source.runId || value.selection.selectionKey !== query.selectionKey
      || value.selection.expectedSelectionRevision !== 0 || value.selection.order.quoteId !== source.quoteId || value.quote.id !== source.quoteId)
      throw Error('AI_RESULT_UNKNOWN');
    return { value: structuredClone(value), signature: await commandHash(value), source: structuredClone(source), delegation: null };
  }
  inspect = () => this.run('inspect');
  select = () => this.run('select');
  reconcile = (returned?: ReturnedSelection) => this.run('operation', returned);
  start = async () => {
    const run = await this.run('start');
    if (!run || run.kind !== 'run_outcome' || !['succeeded', 'partially_succeeded', 'paused'].includes(run.outcome.status))
      throw Error('AI_RESULT_UNKNOWN');
    return run;
  };
  readResult = async (returned?: ReturnedSelection) => {
    await this.run('result', returned);
    if (this.state.result?.status !== 'committed') throw Error('AI_RESULT_UNKNOWN');
  };
  private async run(action: 'inspect' | 'select' | 'operation' | 'start' | 'result', returned?: ReturnedSelection) {
    this.check(); if (this.request) throw Error('AI_BUSY');
    if ((action === 'select' || action === 'start') && !this.writeAllowed()) throw Error('AI_REVISION_CONFLICT');
    const previous = this.prepared;
    const reviewedSelection = action === 'start' ? this.state.receipt : null;
    if (action === 'select' && (!previous || !this.state.ready || this.state.locked)) throw Error('AI_RESULT_UNKNOWN');
    if (action === 'start' && (this.state.startRequested || reviewedSelection?.state !== 'selected_not_approved')) throw Error('AI_RESULT_UNKNOWN');
    const controller = new AbortController(); this.request = controller; this.prepared = null;
    this.publish({ busy: true, ready: false, preparation: null, result: null, feedback: 'idle' });
    try {
      if (!this.storage) throw Error('AI_RESULT_UNKNOWN');
      if (action === 'inspect' || action === 'select') {
        if (this.state.locked || this.storage.getItem(this.key) !== null) throw Error('AI_RESULT_UNKNOWN');
        const source = action === 'select' ? previous!.source : this.source();
        if (action === 'select' && !same(previous!.delegation, this.delegation())) throw Error('AI_REVISION_CONFLICT');
        const prepared = await this.preparation(source, controller.signal); this.check(controller.signal, source);
        if (action === 'inspect') { this.prepared = prepared; this.publish({ ready: true, preparation: structuredClone(prepared.value), feedback: 'observed' }); return; }
        if (prepared.signature !== previous!.signature) throw Error('AI_REVISION_CONFLICT');
        const s = prepared.value.selection;
        const locator = { draftVersion: AI_QUOTE_SELECTION_DRAFT_VERSION, originalInputRef: s.originalInputRef, taskId: s.taskId,
          runId: s.runId, selectionKey: s.selectionKey, expectedSelectionRevision: s.expectedSelectionRevision, quoteId: s.order.quoteId };
        const journal: Journal = 'clarification' in prepared.value
          ? { version: 1, phase: 'selected', command: { clarification: prepared.value.clarification, selection: locator } }
          : { version: 2, phase: 'selected', command: { selection: locator } };
        if (!this.writeAllowed()) throw Error('AI_REVISION_CONFLICT');
        this.publish({ locked: true }); this.check(controller.signal, source);
        this.save(journal, null); this.check(controller.signal, source);
        if (journal.version === 2 && !this.ports.selectMerchantDelegation) throw Error('AI_RESOURCE_UNAVAILABLE');
        const response = journal.version === 1
          ? await this.ports.select({ selection: s, clarification: journal.command.clarification }, controller.signal)
          : await this.ports.selectMerchantDelegation!(s, controller.signal);
        this.check(controller.signal, source); await this.verifyTurn(controller.signal);
        if (!validateAiQuoteSelectionHttpValue('AiQuoteSelectionSelectResponseDraft', response)) throw Error('AI_RESULT_UNKNOWN');
        this.bindReceipt(response.receipt, journal); if (!same(this.original(), journal)) throw Error('AI_RESULT_UNKNOWN');
        this.publish({ receipt: structuredClone(response.receipt), feedback: 'observed' }); return;
      }
      const journal = this.original(), observed = await this.readSelectionReceipt(journal, controller.signal);
      this.check(controller.signal);
      this.publish({ locked: true, startRequested: journal.phase === 'start_requested', receipt: null, feedback: 'unknown' });
      if (!observed) throw Error('AI_RESULT_UNKNOWN');
      const selection = this.proof(observed);
      if (returned && (journal.phase !== 'start_requested' || !same(selection, returned.selection))) throw Error('AI_REVISION_CONFLICT');
      // The confirmation attests the selected quote the user saw. A fresh
      // receipt may report that it expired or was replaced during the read.
      if (action === 'start' && (journal.phase !== 'selected' || !same(observed, reviewedSelection))) throw Error('AI_REVISION_CONFLICT');
      this.publish({ receipt: structuredClone(observed), feedback: 'observed' });
      if (action === 'operation') return;
      if (action === 'start') {
        const next: Journal = { ...journal, phase: 'start_requested' };
        this.check(controller.signal);
        if (!this.writeAllowed()) throw Error('AI_REVISION_CONFLICT');
        this.save(next, JSON.stringify(journal)); this.publish({ startRequested: true }); this.check(controller.signal);
        const run = await this.ports.start({ selection }, controller.signal); this.check(controller.signal); await this.verifyTurn(controller.signal);
        if (!validateAiQuoteSelectionHttpValue('AiSelectedQuoteTaskRunDraft', run) || !same(this.original(), next)) throw Error('AI_RESULT_UNKNOWN');
        this.publish({ run: structuredClone(run), feedback: run.kind === 'not_started' || run.outcome.status === 'unknown' ? 'unknown' : 'observed' });
        return run;
      }
      const result = await this.ports.result({ selection }, controller.signal); this.check(controller.signal); await this.verifyTurn(controller.signal);
      if (!same(this.original(), journal)) throw Error('AI_RESULT_UNKNOWN');
      const checked = this.originalResult(result, observed);
      if (returned?.orderId && checked.status === 'committed' && checked.order.id !== returned.orderId)
        throw Error('AI_REVISION_CONFLICT');
      this.publish({ result: structuredClone(checked), feedback: 'observed' });
    } catch (error) {
      if (this.active) {
        // A failed read before a locator exists can be explicitly read again.
        // Once a write boundary or unreadable journal is present, recovery must
        // retain the original key even if this attempt did not reach dispatch.
        let locked = this.state.locked;
        try { locked ||= !this.storage || this.storage.getItem(this.key) !== null; } catch { locked = true; }
        const failure = error as { code?: unknown; message?: unknown; response?: { data?: { code?: unknown } } } | null;
        const conflict = [failure?.code, failure?.message, failure?.response?.data?.code].includes('AI_REVISION_CONFLICT');
        this.publish({ locked, ready: false, preparation: null, receipt: null, run: null, result: null,
          feedback: locked ? 'unknown' : conflict ? 'conflict' : 'unavailable' });
      }
      throw conversationReadFailure(error, controller.signal);
    }
    finally { if (this.request === controller) this.request = null; if (this.active) this.publish({ busy: false }); }
  }
}
