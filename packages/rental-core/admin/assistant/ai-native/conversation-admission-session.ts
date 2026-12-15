
/** Typed order/setup/quote admission with the original turn key/hash journal.
 * Unsent review may retain the exact command in the current member's memory.
 * Reopening requires a fresh original head read and explicit confirmation.
 * Once sending is attempted, recovery only reads the original admission. */
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationObservationDraft, validateAiConversationOperationDraft,
  AI_QUOTE_GOAL_DRAFT_VERSION, validateAiQuoteGoalInputDraft, validateAiSceneQuoteCandidateDraft,
  type AiQuoteGoalInputDraft, type AiQuoteDeliverableDraft, type AiSceneQuoteCandidate,
  type AiConversationReferenceDraft,
  type AiConversationObservationDraft, type AiConversationTurnAdmissionDraft, type AiConversationTurnReferenceDraft,
  type AiConversationAdmissionResponseDraft } from '@rental-os/shared';
import { commandHash } from './budget-settings-session';
import { validateAiConversationAdmissionRejectionDraft, type AiConversationAdmissionRejectionDraft } from '@rental-os/shared';
import { isAiGatewayModelSelection, type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import type { ConversationClosureProof } from './conversation-lifecycle-session';
import { conversationReadFailure } from './conversation-read-errors';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Capability = 'order_explanation' | 'opening_diagnosis' | 'quote_clarification';
type Marker = AiConversationTurnReferenceDraft & { expectedRevision: number; requestHash: string; capabilityCode: Capability; rotation?: ConversationClosureProof };
type Ports = { admit(command: AiConversationTurnAdmissionDraft, signal: AbortSignal): Promise<unknown>;
  admission(command: AiConversationTurnReferenceDraft, signal: AbortSignal): Promise<unknown> };
export type ConversationAdmissionUnsent = Readonly<{ kind: 'unsent-admission' }>;
type UnsentAdmission = { storage: Storage; key: string; original: string; command: AiConversationTurnAdmissionDraft;
  lifetime: AbortSignal; withdraw(): void };
const unsentAdmissions = new WeakMap<ConversationAdmissionUnsent, UnsentAdmission>();
/** Retire the exact in-memory request on submission or source withdrawal. */
export function withdrawConversationUnsentAdmission(review: ConversationAdmissionUnsent | undefined) {
  if (!review) return;
  const saved = unsentAdmissions.get(review);
  if (!saved) return;
  saved.lifetime.removeEventListener('abort', saved.withdraw);
  unsentAdmissions.delete(review);
}
export type ConversationAdmissionState = Readonly<{ busy: boolean; locked: boolean; prepared: boolean;
  reviewedInput: { orderId: string; question: 'status' | 'fees' | 'payments' | 'next_steps' } | null;
  reviewedSections: readonly string[] | null;
  reviewedQuote: AiSceneQuoteCandidate | null;
  reviewedGoal: AiQuoteGoalInputDraft | null;
  rotationPending: boolean;
  observation: AiConversationAdmissionResponseDraft | null; feedback: 'idle' | 'prepared' | 'admitted' | 'rejected' | 'unknown' | 'unavailable' }>;
export class ConversationAdmissionModelRejectedError extends Error {
  constructor(readonly observation: AiConversationAdmissionRejectionDraft) {
    super('原请求因模型选择失效被拒绝，请刷新模型列表后明确选择。消息仍保留。');
    this.name = 'ConversationAdmissionModelRejectedError';
  }
}
const JOURNAL_MAX_LENGTH = 2048;
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
function marker(value: unknown, conversationId: string): value is Marker {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const rotating = row.rotation !== undefined;
  if (Object.keys(row).length !== (rotating ? 7 : 6) || Object.keys(row).some(key => !['draftVersion', 'conversationId', 'admissionKey', 'expectedRevision', 'requestHash', 'capabilityCode', ...(rotating ? ['rotation'] : [])].includes(key))) return false;
  if (rotating) {
    const rotation = row.rotation as Record<string, unknown> | null;
    if (!rotation || typeof rotation !== 'object' || Array.isArray(rotation) || Object.keys(rotation).length !== 4
      || Object.keys(rotation).some(key => !['operationKey', 'turnId', 'originalInputRef', 'expectedRevision'].includes(key))
      || !id(rotation.operationKey) || rotation.operationKey.length > 128 || !id(rotation.turnId) || !id(rotation.originalInputRef)
      || !Number.isSafeInteger(rotation.expectedRevision) || rotation.expectedRevision !== (row.expectedRevision as number) + 1) return false;
  }
  return row.draftVersion === AI_CONVERSATION_DRAFT_VERSION && row.conversationId === conversationId
    && id(row.admissionKey) && row.admissionKey.length <= 128 && Number.isSafeInteger(row.expectedRevision)
    && (row.expectedRevision as number) >= 1 && (row.expectedRevision as number) < 4294967294
    && typeof row.requestHash === 'string' && /^[a-f0-9]{64}$/u.test(row.requestHash) && ['order_explanation', 'opening_diagnosis', 'quote_clarification'].includes(row.capabilityCode as string);
}
export class ConversationAdmissionSession {
  private active = true; private request: AbortController | null = null; private listeners = new Set<() => void>();
  private command: AiConversationTurnAdmissionDraft | null = null; private state: ConversationAdmissionState;
  private unsentReview: ConversationAdmissionUnsent | null = null;
  constructor(private readonly conversationId: string, private readonly ports: Ports, private readonly current: () => boolean,
    private readonly storage: Storage | undefined, private readonly key: string, private readonly newKey = () => globalThis.crypto.randomUUID()) {
    let locked = true, rotationPending = false;
    try { const raw = storage?.getItem(key); locked = !storage || raw !== null;
      if (raw && raw.length <= JOURNAL_MAX_LENGTH) { const parsed: unknown = JSON.parse(raw); rotationPending = marker(parsed, conversationId) && !!parsed.rotation; }
    } catch { /* unreadable journal cannot authorize sends */ }
    this.state = Object.freeze({ busy: false, locked, prepared: false, reviewedInput: null, reviewedSections: null, reviewedQuote: null, reviewedGoal: null, rotationPending, observation: null, feedback: locked ? 'unknown' : 'idle' });
  }
  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  activate() { this.active = true; }
  retract() { this.command = null; this.unsentReview = null; this.request?.abort(); this.publish({ prepared: false, reviewedInput: null, reviewedSections: null, reviewedQuote: null, reviewedGoal: null, observation: null, feedback: this.state.locked ? 'unknown' : 'idle' }); }
  dispose() {
    this.active = false; this.command = null; this.unsentReview = null; this.request?.abort();
    this.state = Object.freeze({ ...this.state, prepared: false, reviewedInput: null,
      reviewedSections: null, reviewedQuote: null, reviewedGoal: null, observation: null });
  }
  private check(signal?: AbortSignal) { if (!this.active || !this.current() || signal?.aborted) throw Error('AI_SCOPE_CHANGED'); }
  private publish(patch: Partial<ConversationAdmissionState>) { this.state = Object.freeze({ ...this.state, ...patch }); for (const listener of this.listeners) listener(); }
  private showReviewed(request: AiConversationTurnAdmissionDraft['request']) {
    this.publish({ prepared: true,
      reviewedInput: request.sceneCode === 'order_explanation' ? structuredClone(request.input) : null,
      reviewedSections: request.sceneCode === 'opening_diagnosis' ? [...request.input.sections] : null,
      reviewedQuote: request.sceneCode === 'quote_clarification' && request.input.kind !== 'quote_goal'
        ? structuredClone(request.input.candidate) : null,
      reviewedGoal: request.sceneCode === 'quote_clarification' && request.input.kind === 'quote_goal'
        ? structuredClone(request.input) : null, feedback: 'prepared' });
  }
  prepare = (observation: AiConversationObservationDraft, orderId: string, question: 'status' | 'fees' | 'payments' | 'next_steps',
    modelSelection?: AiGatewayModelSelectionDraft) =>
    this.prepareRequest(observation, { sceneCode: 'order_explanation', input: { orderId, question }, ...(modelSelection ? { modelSelection } : {}) });
  prepareOpening = (observation: AiConversationObservationDraft, sections: string[], modelSelection?: AiGatewayModelSelectionDraft) =>
    this.prepareRequest(observation, { sceneCode: 'opening_diagnosis', input: { sections: [...sections].sort() }, ...(modelSelection ? { modelSelection } : {}) });
  /** Preserve the exact unsent human text. Goal admission carries no default
   * customer/quantity and cannot borrow fields from the separate candidate form. */
  prepareQuoteGoal = (observation: AiConversationObservationDraft, goalText: string, modelSelection?: AiGatewayModelSelectionDraft,
    deliverable?: AiQuoteDeliverableDraft) =>
    this.prepareRequest(observation, { sceneCode: 'quote_clarification', input: {
      kind: 'quote_goal', draftVersion: AI_QUOTE_GOAL_DRAFT_VERSION, goalText, ...(deliverable === undefined ? {} : { deliverable }) },
      ...(modelSelection ? { modelSelection } : {}) });
  prepareQuote = async (observation: AiConversationObservationDraft, candidate: AiSceneQuoteCandidate, modelSelection?: AiGatewayModelSelectionDraft) => {
    this.check();
    let conditions: AiSceneQuoteCandidate;
    // Preserve editing whitespace until explicit review, then use the same
    // ordinary text normalization as the original candidate parser.
    try {
      conditions = structuredClone(candidate);
      for (const key of ['customerName', 'start', 'end', 'locationName', 'returnLocationName'] as const) {
        if (typeof conditions[key] === 'string') conditions[key] = conditions[key]!.trim() || undefined;
      }
      if (conditions.items) conditions.items = conditions.items.map(item => ({ ...item,
        ...(item.productName === undefined ? {} : { productName: item.productName.trim() || undefined }) }));
    } catch { throw Error('AI_INVALID_INPUT'); }
    return this.prepareRequest(observation, { sceneCode: 'quote_clarification', input: { candidate: conditions }, ...(modelSelection ? { modelSelection } : {}) });
  };
  private async prepareRequest(observation: AiConversationObservationDraft, request: AiConversationTurnAdmissionDraft['request']) {
    this.check(); if (this.request) throw Error('AI_BUSY');
    if (request.modelSelection !== undefined && !isAiGatewayModelSelection(request.modelSelection)) throw Error('AI_INVALID_INPUT');
    if (this.state.locked || !this.storage) throw Error('AI_RESULT_UNKNOWN');
    if (!validateAiConversationObservationDraft(observation, { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: this.conversationId })
      || observation.capabilityCode !== request.sceneCode || observation.status !== 'active' || observation.currentTurn !== null
      || (request.sceneCode === 'order_explanation' ? !id(request.input.orderId) || !['status', 'fees', 'payments', 'next_steps'].includes(request.input.question)
        : request.sceneCode === 'opening_diagnosis' ? !request.input.sections.length || request.input.sections.length > 9
          || request.input.sections.some(section => !id(section)) || new Set(request.input.sections).size !== request.input.sections.length
          : request.input.kind === 'quote_goal' ? !validateAiQuoteGoalInputDraft(request.input)
            : Object.keys(request.input).length !== 1 || !validateAiSceneQuoteCandidateDraft(request.input.candidate))) throw Error('AI_INVALID_INPUT');
    const controller = new AbortController(); this.request = controller; this.publish({ busy: true, observation: null });
    try {
      if (this.storage.getItem(this.key) !== null) { this.publish({ locked: true }); throw Error('AI_RESULT_UNKNOWN'); }
      const command: AiConversationTurnAdmissionDraft = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: this.conversationId,
        admissionKey: this.newKey(), expectedRevision: observation.revision, request: structuredClone(request) };
      const original: Marker = { draftVersion: command.draftVersion, conversationId: this.conversationId, admissionKey: command.admissionKey,
        expectedRevision: command.expectedRevision, capabilityCode: request.sceneCode as Capability, requestHash: await commandHash(command.request) };
      this.check(controller.signal); if (!marker(original, this.conversationId)) throw Error('AI_INVALID_INPUT');
      if (this.storage.getItem(this.key) !== null) { this.publish({ locked: true }); throw Error('AI_RESULT_UNKNOWN'); }
      const saved = JSON.stringify(original); if (saved.length > JOURNAL_MAX_LENGTH) throw Error('AI_INVALID_INPUT');
      this.publish({ locked: true });
      this.storage.setItem(this.key, saved); if (this.storage.getItem(this.key) !== saved) throw Error('AI_RESOURCE_UNAVAILABLE');
      this.command = structuredClone(command); this.showReviewed(request);
    } catch (failure) { if (this.active) this.publish({ prepared: false, feedback: this.state.locked ? 'unknown' : 'unavailable' }); throw failure; }
    finally { if (this.request === controller) this.request = null; if (this.active) this.publish({ busy: false }); }
  };
  private original(): Marker {
    const raw = this.storage?.getItem(this.key); if (!raw || raw.length > JOURNAL_MAX_LENGTH) throw Error('AI_RESULT_UNKNOWN');
    const value: unknown = JSON.parse(raw); if (!marker(value, this.conversationId)) throw Error('AI_RESULT_UNKNOWN');
    return value;
  }
  retainUnsent(lifetime: AbortSignal): ConversationAdmissionUnsent {
    this.check(lifetime);
    if (this.request || !this.command || !this.state.prepared || !this.storage) throw Error('AI_RESULT_UNKNOWN');
    if (this.unsentReview) { this.retainedUnsent(this.unsentReview); return this.unsentReview; }
    const review = Object.freeze({ kind: 'unsent-admission' as const });
    const saved: UnsentAdmission = { storage: this.storage, key: this.key, original: JSON.stringify(this.original()),
      command: structuredClone(this.command), lifetime, withdraw: () => withdrawConversationUnsentAdmission(review) };
    unsentAdmissions.set(review, saved); lifetime.addEventListener('abort', saved.withdraw, { once: true });
    this.unsentReview = review;
    return review;
  }
  private retainedUnsent(review: ConversationAdmissionUnsent): UnsentAdmission {
    const saved = unsentAdmissions.get(review);
    if (!saved || saved.lifetime.aborted || saved.storage !== this.storage || saved.key !== this.key
      || saved.command.conversationId !== this.conversationId || saved.original !== JSON.stringify(this.original()))
      throw Error('AI_RESULT_UNKNOWN');
    return saved;
  }
  hasUnsent(review: ConversationAdmissionUnsent | undefined): boolean {
    if (!review) return false;
    try { this.check(); this.retainedUnsent(review); return true; } catch { return false; }
  }
  /** Only this member's undispatched command can release its local marker.
   * A send attempt retires this proof before its first asynchronous operation. */
  discardUnsent(review: ConversationAdmissionUnsent): void {
    this.check();
    if (this.request || this.state.busy || !this.storage) throw Error('AI_BUSY');
    const saved = this.retainedUnsent(review);
    if (this.original().rotation || this.storage.getItem(this.key) !== saved.original) throw Error('AI_RESULT_UNKNOWN');
    this.storage.removeItem(this.key);
    if (this.storage.getItem(this.key) !== null) throw Error('AI_RESULT_UNKNOWN');
    withdrawConversationUnsentAdmission(review);
    this.command = null; this.unsentReview = null;
    this.publish({ locked: false, rotationPending: false, prepared: false, reviewedInput: null, reviewedSections: null,
      reviewedQuote: null, reviewedGoal: null, observation: null, feedback: 'idle' });
  }
  /** Reuse only a command known in this member's memory to have never reached
   * send. The journal or an absent server response cannot recreate this proof. */
  reviewUnsent = async (review: ConversationAdmissionUnsent, reads: {
    read(query: AiConversationReferenceDraft, signal: AbortSignal): Promise<unknown>;
  }, current: () => boolean) => {
    this.check(); if (this.request) throw Error('AI_BUSY');
    if (!current()) throw Error('AI_SCOPE_CHANGED');
    const saved = this.retainedUnsent(review), original = this.original();
    const controller = new AbortController(); this.request = controller;
    this.command = null; this.unsentReview = null;
    this.publish({ busy: true, prepared: false, reviewedInput: null, reviewedSections: null,
      reviewedQuote: null, reviewedGoal: null, observation: null });
    try {
      const query = { draftVersion: original.draftVersion, conversationId: original.conversationId };
      const head = await reads.read(query, controller.signal).catch(failure => {
        throw conversationReadFailure(failure, controller.signal);
      });
      this.check(controller.signal); if (!current()) throw Error('AI_SCOPE_CHANGED');
      if (!validateAiConversationObservationDraft(head, query)) throw Error('AI_RESULT_UNKNOWN');
      if (head.status !== 'active' || head.currentTurn !== null || head.revision !== original.expectedRevision
        || head.capabilityCode !== original.capabilityCode) {
        // A changed head rejects this command's send authority. Its independent
        // proof of no local dispatch remains available for explicit cancellation.
        throw Error('AI_REVISION_CONFLICT');
      }
      const hash = await commandHash(saved.command.request);
      this.check(controller.signal); if (!current()) throw Error('AI_SCOPE_CHANGED');
      if (this.retainedUnsent(review) !== saved || original.rotation || hash !== original.requestHash
        || saved.command.admissionKey !== original.admissionKey || saved.command.expectedRevision !== original.expectedRevision
        || saved.command.request.sceneCode !== original.capabilityCode) throw Error('AI_RESULT_UNKNOWN');
      this.command = structuredClone(saved.command); this.unsentReview = review;
      this.showReviewed(saved.command.request);
    } catch (failure) {
      if (this.active) this.publish({ prepared: false, feedback: 'unknown' });
      throw failure;
    } finally {
      if (this.request === controller) this.request = null;
      if (this.active) this.publish({ busy: false });
    }
  };
  /** A memory-only input view may retain this original lookup after prepare.
   * It cannot reconstruct the command or authorize another admission. */
  draftReference(): Pick<Marker, 'admissionKey' | 'requestHash' | 'expectedRevision'> | null {
    this.check();
    try {
      const original = this.original();
      if (original.rotation) return null;
      return { admissionKey: original.admissionKey, requestHash: original.requestHash, expectedRevision: original.expectedRevision };
    } catch { return null; }
  }
  private observed(value: unknown, original: Marker) {
    if (!validateAiConversationAdmissionDraft(value, original) || !value.result || value.result.capabilityCode !== original.capabilityCode
      || value.result.requestHash !== original.requestHash) throw Error('AI_RESULT_UNKNOWN');
    return structuredClone(value);
  }
  /** Match a receipt already read by the current host to this local journal. */
  matchesReceipt(value: unknown): boolean {
    this.check();
    try {
      const original = this.original();
      return !original.rotation && this.observed(value, original).result !== null;
    } catch { return false; }
  }
  /** A historical turn without this local admission marker cannot participate
   * in two-journal closure. Refuse before creating an unrecoverable close key. */
  assertClosure = (observation: AiConversationObservationDraft) => {
    this.check(); if (this.request) throw Error('AI_BUSY');
    const original = this.original(), turn = observation.currentTurn;
    if (this.state.prepared || this.command || original.rotation
      || !validateAiConversationObservationDraft(observation, { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: this.conversationId })
      || observation.status !== 'active' || observation.capabilityCode !== original.capabilityCode || !turn
      || observation.revision !== original.expectedRevision + 1 || turn.admissionKey !== original.admissionKey
      || turn.requestHash !== original.requestHash || turn.capabilityCode !== original.capabilityCode) throw Error('AI_RESULT_UNKNOWN');
  };
  canClose = (observation: AiConversationObservationDraft | null) => {
    if (!observation) return false;
    try { this.assertClosure(observation); return true; } catch { return false; }
  };
  /** A server operation receipt plus fresh empty-head read closes the old local
   * marker. The receipt alone cannot prove this head is still free. Neither
   * absent admission nor TTL can rotate the old key. No network send here. */
  rotate = async (reads: { operation(query: { draftVersion: typeof AI_CONVERSATION_DRAFT_VERSION; operationKey: string }, signal: AbortSignal): Promise<unknown>;
    read(query: AiConversationReferenceDraft, signal: AbortSignal): Promise<unknown> }, closureKey: string, binding: { turnId: string; originalInputRef: string; expectedRevision: number },
    acknowledge: () => void, presentationSignal?: AbortSignal) => {
    this.check(presentationSignal); if (this.request) throw Error('AI_BUSY');
    if (!this.storage || !id(closureKey) || typeof acknowledge !== 'function') throw Error('AI_RESULT_UNKNOWN');
    const controller = new AbortController(); this.request = controller; this.publish({ busy: true, observation: null });
    const signal = presentationSignal ? AbortSignal.any([controller.signal, presentationSignal]) : controller.signal;
    try {
      const original = this.original(), query = { draftVersion: original.draftVersion, conversationId: original.conversationId, admissionKey: original.admissionKey };
      const admitted = await this.ports.admission(query, signal); this.check(signal);
      const turn = this.observed(admitted, original).result!;
      if (turn.turnId !== binding.turnId || turn.original.inputRef !== binding.originalInputRef) throw Error('AI_RESULT_UNKNOWN');
      const receipt = await reads.operation({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, operationKey: closureKey }, signal); this.check(signal);
      if (!validateAiConversationOperationDraft(receipt, closureKey) || receipt.status !== 'observed' || receipt.conversationId !== this.conversationId
        || !['release_turn', 'close_unstarted'].includes(receipt.operation) || binding.expectedRevision !== original.expectedRevision + 1
        || receipt.revision !== binding.expectedRevision + 1
        || receipt.operation === 'close_unstarted' && (!('creation' in turn) || turn.closeOperationKey !== closureKey)) throw Error('AI_RESULT_UNKNOWN');
      const head = await reads.read({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: this.conversationId }, signal); this.check(signal);
      if (!validateAiConversationObservationDraft(head, { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: this.conversationId })
        || head.status !== 'active' || head.capabilityCode !== original.capabilityCode || head.currentTurn !== null || head.revision !== receipt.revision
        || JSON.stringify(this.original()) !== JSON.stringify(original)) throw Error('AI_RESULT_UNKNOWN');
      const expectedRotation: ConversationClosureProof = { operationKey: closureKey, ...binding };
      if (original.rotation && JSON.stringify(original.rotation) !== JSON.stringify(expectedRotation)) throw Error('AI_RESULT_UNKNOWN');
      const rotating = { ...original, rotation: expectedRotation }, serialized = JSON.stringify(rotating);
      if (serialized.length > JOURNAL_MAX_LENGTH) throw Error('AI_RESULT_UNKNOWN');
      // This tombstone keeps the old admission recoverable until the closure
      // journal is cleared. An interruption at either write resumes read-only.
      this.storage.setItem(this.key, serialized);
      if (this.storage.getItem(this.key) !== serialized) throw Error('AI_RESULT_UNKNOWN');
      this.publish({ locked: true, rotationPending: true, prepared: false, reviewedInput: null, reviewedSections: null, reviewedQuote: null, reviewedGoal: null });
      this.check(signal); acknowledge(); this.check(signal);
      if (this.storage.getItem(this.key) !== serialized) throw Error('AI_RESULT_UNKNOWN');
      this.storage.removeItem(this.key); if (this.storage.getItem(this.key) !== null) throw Error('AI_RESULT_UNKNOWN');
      this.command = null; this.publish({ locked: false, rotationPending: false, prepared: false, reviewedInput: null, reviewedSections: null, reviewedQuote: null, reviewedGoal: null, observation: null, feedback: 'idle' });
      // Presentation may move unsent input only after both original journals
      // have settled and this exact empty head has been reauthorized.
      return { turn: structuredClone(turn), head: structuredClone(head) };
    } catch (failure) { if (this.active) this.publish({ locked: true, prepared: false, reviewedInput: null, reviewedSections: null, reviewedQuote: null, reviewedGoal: null, observation: null, feedback: 'unknown' }); throw failure; }
    finally { if (this.request === controller) this.request = null; if (this.active) this.publish({ busy: false }); }
  };
  resumeRotation = async (reads: Parameters<ConversationAdmissionSession['rotate']>[0], closureJournalCleared: () => boolean,
    expected?: ConversationClosureProof, signal?: AbortSignal, onVerified?: () => void) => {
    this.check(signal); const original = this.original();
    if (!original.rotation || !closureJournalCleared() || expected && (original.rotation.operationKey !== expected.operationKey
      || original.rotation.expectedRevision !== expected.expectedRevision || original.rotation.turnId !== expected.turnId
      || original.rotation.originalInputRef !== expected.originalInputRef)) throw Error('AI_RESULT_UNKNOWN');
    const { operationKey, ...binding } = original.rotation;
    return this.rotate(reads, operationKey, binding, () => {
      if (!closureJournalCleared()) throw Error('AI_RESULT_UNKNOWN');
      onVerified?.();
    }, signal);
  };
  send = () => this.run(true);
  reconcile = () => this.run(false);
  private async run(send: boolean) {
    this.check(); if (this.request) throw Error('AI_BUSY');
    const original = this.original(), command = this.command && structuredClone(this.command);
    if (send && (original.rotation || !command || !this.state.prepared || command.admissionKey !== original.admissionKey)) throw Error('AI_RESULT_UNKNOWN');
    if (send && this.unsentReview) this.retainedUnsent(this.unsentReview);
    const controller = new AbortController(); this.request = controller;
    // Once a send is attempted, even an invalid/unknown reply cannot resend it.
    withdrawConversationUnsentAdmission(this.unsentReview ?? undefined); this.unsentReview = null;
    this.command = null; this.publish({ busy: true, locked: true, prepared: false, reviewedInput: null, reviewedSections: null, reviewedQuote: null, reviewedGoal: null, observation: null });
    try {
      if (send && (command!.conversationId !== original.conversationId || command!.expectedRevision !== original.expectedRevision
        || command!.request.sceneCode !== original.capabilityCode || await commandHash(command!.request) !== original.requestHash)) throw Error('AI_RESULT_UNKNOWN');
      this.check(controller.signal);
      const value = await (send ? this.ports.admit(command!, controller.signal) : this.ports.admission({ draftVersion: original.draftVersion,
        conversationId: original.conversationId, admissionKey: original.admissionKey }, controller.signal));
      this.check(controller.signal);
      if (validateAiConversationAdmissionRejectionDraft(value, original)) {
        if (JSON.stringify(this.original()) !== JSON.stringify(original) || !this.storage) throw Error('AI_RESULT_UNKNOWN');
        this.storage.removeItem(this.key);
        if (this.storage.getItem(this.key) !== null) throw Error('AI_RESULT_UNKNOWN');
        const observation = structuredClone(value);
        // Only the exact durable original refusal closes this journal. A
        // null admission, timeout or ordinary failure cannot release it.
        this.publish({ locked: false, rotationPending: false, observation, feedback: 'rejected' });
        throw new ConversationAdmissionModelRejectedError(observation);
      }
      const observation = this.observed(value, original);
      if (JSON.stringify(this.original()) !== JSON.stringify(original)) throw Error('AI_RESULT_UNKNOWN');
      // Keep the locator after success: a later reload must not prepare a new
      // round from a stale empty-conversation observation. Release is separate.
      this.publish({ observation, feedback: 'admitted' }); return observation;
    } catch (failure) {
      if (this.active && !(failure instanceof ConversationAdmissionModelRejectedError)) this.publish({ observation: null, feedback: 'unknown' });
      throw failure;
    }
    finally { if (this.request === controller) this.request = null; if (this.active) this.publish({ busy: false }); }
  }
}
