import type { AiConversationsApi } from "../api/aiConversations";
import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
/** Headless bridge from an explicit console send to the original conversation,
 * admission, Task and model sessions. Stores locators only. Recovery/history
 * never replay a write; approvals and Core mutations remain in their own hosts. */
import { AI_CONVERSATION_DRAFT_VERSION, AI_QUOTE_GOAL_DRAFT_VERSION, validateAiQuoteGoalInputDraft, validateAiConversationObservationDraft,
  validateAiConversationAdmissionDraft, validateAiConversationTaskResultDraft,
  type AiConversationTurnObservationDraft, type AiConversationTaskResultDraft, type AiTaskSnapshotDraft,
  type AiConversationAdmissionResponseDraft, type AiConversationObservationDraft, type AiConversationTurnReferenceDraft,
  type AiQuoteDeliverableDraft, type AiSceneModelExecutionDraft } from '@rental-os/shared';


import { taskCenterSnapshotKey, taskCenterSnapshotTerminal, validateTaskCenterSnapshot,
  validateTaskCenterSnapshotProgress } from "@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader";
import type { AgentRunState } from './archive/agent-run/agent-run-state';
import { ConversationLifecycleSession, type ConversationClosureProof } from '../ai-native/conversation-lifecycle-session';
import { ConversationAdmissionSession, ConversationAdmissionModelRejectedError } from '../ai-native/conversation-admission-session';
import { ConversationTaskCreationSession } from '../ai-native/conversation-task-creation-session';
import { ConversationOrderExecutionSession } from '../ai-native/conversation-order-execution-session';
import { ConversationSceneExecutionSession } from '../ai-native/conversation-opening-execution-session';
import type { LiveVisibleObservationSession } from "@rental-os/rental-legacy-ai-admin/source/ai-native/visible-observation-session";
import { CoreAiConversationPresetSchema, type CoreAiConversationPreset } from '@rental-os/core-contracts/ai';
import { aiGatewayModelSelectionKey, isAiGatewayModelSelection, type AiGatewayModelSelectionDraft } from '@rental-os/platform-contracts/ai-gateway';
import type { AiTaskLiveTextPreviewDraft } from '@rental-os/platform-contracts/ai-original-result';
import type { AiConversationModelsReadDraft } from '@rental-os/shared';
import { RENTAL_STANDARD_AI_SCENES, type RentalStandardAiPresetId } from '@rental-os/rental-core/ai';
import { ConversationTurnPageUnavailable } from '../ai-native/conversation-history-reader';
import { conversationReadAccessDenied, conversationResultRefusalNeedsProof } from '../ai-native/conversation-read-errors';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';

export type NativeScene = 'quote_clarification' | 'order_explanation' | 'opening_diagnosis';
export type NativeFrame = { conversationId: string; scene: NativeScene;
  turn: AiConversationTurnObservationDraft | null; result: AiConversationTaskResultDraft | null;
  phase: 'admission' | 'task' | 'model' | 'result' | 'unknown'; historical: boolean;
  /** A failed model read has no fabricated result. Independently verified Task
   * metadata and original business receipt readers remain available. */
  resultRead?: 'unavailable' | 'refresh_required';
  taskRead?: 'unavailable';
  admissionRejection?: 'model_selection_changed';
  /** Original start acknowledgement, shown only against the Task snapshot
   * verified immediately afterwards. It grants no replay or execution. */
  startExecution?: { taskBasis: string; value: AiSceneModelExecutionDraft };
  /** An explicit historical task keeps its own original turn on every reread. */
  requestedAdmissionKey?: string; expectedTaskId?: string;
  snapshot?: AiTaskSnapshotDraft; observation?: AiConversationObservationDraft; readyForNext?: boolean; contextTurns?: number };
export type NativeSend = { chatId: string; scene: NativeScene; text: string; orderId?: string;
  question?: 'status' | 'fees' | 'payments' | 'next_steps'; sections?: string[]; modelSelection?: AiGatewayModelSelectionDraft;
  deliverable?: AiQuoteDeliverableDraft };
export type NativeAdmissionReference = Pick<AiConversationTurnReferenceDraft, 'conversationId' | 'admissionKey'>;
export type NativeLiveText = AiTaskLiveTextPreviewDraft & NativeAdmissionReference;
type NativeTaskLocation = NativeAdmissionReference & { taskId: string };
export type NativeReplyReference = NativeTaskLocation & {
  turnId: string; runId: string; capabilityVersion: string; inputRef: string; requestHash: string;
};

export function matchesNativeReply(reference: NativeReplyReference, conversationId: string, turn: AiConversationTurnObservationDraft | null | undefined) {
  return reference.conversationId === conversationId && turn?.admissionKey === reference.admissionKey && turn.turnId === reference.turnId
    && turn.task?.taskId === reference.taskId && turn.task.runId === reference.runId && turn.capabilityVersion === reference.capabilityVersion
    && turn.original.inputRef === reference.inputRef && turn.requestHash === reference.requestHash;
}

type Locator = { chatId: string; scene: NativeScene; conversationId: string | null; pending: boolean; beforeAdmission?: true };
export class OriginalConversationLocationMismatch extends Error {
  constructor() { super('AI_ORIGINAL_LOCATOR_MISMATCH'); }
}
export class OriginalConversationMaterialErased extends OriginalConversationLocationMismatch {}
type LiveTextObserver = { current(): boolean; update(value: NativeLiveText | null): void };
type NativeSendObservers = {
  /** Local preflight only. Never add this flag to the admission body. */
  usesCatalogueDefault?: boolean;
  creationPending?(): void;
  admissionDispatched?(reference: NativeAdmissionReference): void;
  modelSelectionRejected?(): void;
  liveText?: LiveTextObserver;
};
type NativeObservation = 'created' | 'admitted' | 'taskCreated' | 'closedRound';
type Options = { api: AiConversationsApi; tasks: Pick<AiTaskCenterApi, 'snapshot'>;
  storage: Storage | undefined; identity: string;
  /** Exact server-described template; the original backend still owns all
   * current restrictions. This only isolates locators and checks responses. */
  capabilityPreset?: CoreAiConversationPreset;
  current(): boolean; changed?(chatId: string, frame: NativeFrame, observation?: NativeObservation): void };
const version = AI_CONVERSATION_DRAFT_VERSION;
const id = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(v);

function emptyClosedHead(value: AiConversationObservationDraft) {
  return value.status === 'active' && value.currentTurn === null && value.revision >= 3;
}

function withoutClosedTurn({ closedTurn: _closedTurn, ...head }: AiConversationObservationDraft) { return head; }

export function nativeClosedTurn(frame: NativeFrame | undefined) {
  const turn = frame?.turn, head = frame?.observation, closed = head?.closedTurn;
  if (head && emptyClosedHead(head) && closed && turn && closed.admissionKey === turn.admissionKey
    && closed.turnId === turn.turnId && closed.originalInputRef === turn.original.inputRef && closed.requestHash === turn.requestHash) return closed;
}

export function canShowNativeLiveText(frame: NativeFrame) {
  return frame.phase === 'model' && !frame.historical && !frame.taskRead
    && (!frame.result || frame.result.status === 'no_unique_result')
    && (!frame.snapshot || frame.snapshot.status !== 'cancel_requested' && !taskCenterSnapshotTerminal(frame.snapshot));
}

export function originalModelCanBeReceived(frame: NativeFrame) {
  const { turn, snapshot, result } = frame;
  const task = turn?.task;
  return !frame.historical && !frame.taskRead && frame.resultRead !== 'unavailable'
    && (!result || result.status === 'no_unique_result') && turn?.material === 'retained' && !!task
    && turn.capabilityCode === frame.scene && snapshot?.taskId === task.taskId
    && snapshot.sceneCode === turn.capabilityCode && snapshot.sceneVersion === turn.capabilityVersion && snapshot.status === 'running'
    && snapshot.steps.some(step => step.runId === task.runId && step.kind === 'model' && step.status === 'running');
}

export function canReceiveNativeLiveText(frame: NativeFrame) {
  return frame.scene === 'opening_diagnosis' && !frame.resultRead && originalModelCanBeReceived(frame);
}

export function nativeLiveTextCurrent(previous: AiTaskLiveTextPreviewDraft | undefined, next: AiTaskLiveTextPreviewDraft) {
  return !previous || next.revision > previous.revision || next.revision === previous.revision && next.text === previous.text;
}

function waitForLiveText(signal: AbortSignal) {
  return new Promise<void>(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve(); };
    const timer = setTimeout(finish, 1500);
    signal.addEventListener('abort', finish, { once: true });
  });
}

/** Read a bounded preview while the original start is outstanding. */
async function observeLiveText(read: NonNullable<AiConversationsApi['currentLiveResult']>, reference: AiConversationTurnReferenceDraft,
  turn: AiConversationTurnObservationDraft, signal: AbortSignal, current: () => boolean, observer: LiveTextObserver) {
  const visible = () => typeof document === 'undefined' || !document.hidden;
  const interrupted = new AbortController(), hide = () => { if (!visible()) interrupted.abort(); };
  const offline = () => interrupted.abort();
  const active = AbortSignal.any([signal, interrupted.signal, AbortSignal.timeout(120_000)]);
  const clear = () => observer.update(null);
  active.addEventListener('abort', clear, { once: true });
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', hide);
  if (typeof window !== 'undefined') window.addEventListener('offline', offline);
  try {
    let last: AiTaskLiveTextPreviewDraft | undefined;
    for (let reads = 0; reads < 60 && !active.aborted && visible() && current(); reads++) {
      await waitForLiveText(active);
      if (active.aborted || !visible() || !current()) return;
      let result: AiConversationTaskResultDraft;
      try { result = await read(reference, turn, active); }
      catch (error) {
        clear();
        // A concurrent Task update invalidates this read. Observe again under the original fence.
        if ((error as { response?: { status?: number } } | null)?.response?.status === 409
          && !active.aborted && !conversationReadAccessDenied(error, false)) continue;
        return;
      }
      if (active.aborted || !visible() || !current() || result.status !== 'no_unique_result'
        || result.conversationId !== reference.conversationId || result.admissionKey !== reference.admissionKey) return;
      const text = result.liveText;
      if (!text) { clear(); continue; }
      if (text.taskId !== turn.task?.taskId || text.runId !== turn.task?.runId || !nativeLiveTextCurrent(last, text)) return;
      last = text;
      observer.update({ ...text, conversationId: reference.conversationId, admissionKey: reference.admissionKey });
    }
  } finally {
    active.removeEventListener('abort', clear);
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', hide);
    if (typeof window !== 'undefined') window.removeEventListener('offline', offline);
    clear();
  }
}

export class NativeOperatorSession {
  private frames = new Map<string, NativeFrame>();
  private draftRecoveries = new WeakMap<NativeFrame, NativeTaskLocation>();
  private preparedHeadVisits = new WeakSet<NativeFrame>();
  private historyLinks = new Map<string, Locator>();
  private busy = false;
  private lifetime = new AbortController();
  private readonly preset?: CoreAiConversationPreset;
  constructor(private readonly d: Options) {
    this.preset = d.capabilityPreset === undefined ? undefined : Object.freeze(CoreAiConversationPresetSchema.parse(d.capabilityPreset));
  }
  private key(suffix: string) { return `ai-native-console:${this.d.identity}:${this.preset
    ? `preset:${JSON.stringify([this.preset.coreId, this.preset.presetId, this.preset.templateVersion])}:` : ''}${suffix}`; }
  private admissionJournal(conversationId: string) { return `ai-conversation-admission:${this.d.identity}:${conversationId}`; }
  private checkPreset(value: AiConversationObservationDraft, historical = false) {
    const expected = this.preset, actual = value.capabilityBinding;
    if (expected && (!actual || actual.coreId !== expected.coreId || actual.presetId !== expected.presetId
      || actual.templateVersion !== expected.templateVersion || !historical && actual.templateDigest !== expected.templateDigest)) throw Error('AI_SCOPE_CHANGED');
    return !expected || actual?.templateDigest === expected.templateDigest;
  }
  private check(signal: AbortSignal) { if (signal.aborted || !this.d.current()) throw Error('AI_SCOPE_CHANGED'); }
  private restorePreparedHead(frame: NativeFrame, previous: NativeFrame | undefined, sameTemplate: boolean) {
    const head = frame.observation, prior = previous?.observation;
    if (!sameTemplate || !head || !prior || !previous || frame.taskRead || head.status !== 'active' || head.currentTurn !== null
      || previous.conversationId !== frame.conversationId || previous.scene !== frame.scene) return;
    // A visit to another turn can carry the already-verified closure through
    // an unchanged head, but only the conversation head may accept new input.
    const closed = (this.preparedHeadVisits.has(previous) || previous.readyForNext && nativeClosedTurn(previous))
      && head.closedTurn && displaySame(prior, head);
    if (frame.requestedAdmissionKey) {
      if (closed) this.preparedHeadVisits.add(frame);
      return;
    }
    if (!closed && (!previous.readyForNext || nativeClosedTurn(previous)
      || !displaySame(withoutClosedTurn(prior), withoutClosedTurn(head)))) return;
    frame.readyForNext = true;
    if (previous.admissionRejection) {
      frame.admissionRejection = previous.admissionRejection;
      frame.phase = 'admission'; frame.historical = false;
    }
  }
  private async acceptModelRejection(chatId: string, locator: Locator, frame: NativeFrame,
    error: ConversationAdmissionModelRejectedError, signal: AbortSignal): Promise<NativeFrame> {
    this.check(signal);
    if (error.observation.conversationId !== locator.conversationId || locator.conversationId !== frame.conversationId)
      throw Error('AI_SCOPE_CHANGED');
    const observed = await this.metadata(locator, signal, true); this.check(signal);
    this.save({ ...locator, pending: false });
    // A refusal closes only its own key. A different accepted turn must still
    // be read; this cannot authorize a send under an older empty revision.
    if (observed.currentTurn) return this.read(chatId, signal);
    const same = this.checkPreset(observed, true);
    const ready = same && observed.status === 'active' && observed.revision === error.observation.rejection.expectedRevision;
    const result: NativeFrame = { ...frame, turn: null, result: null, snapshot: undefined, observation: observed,
      phase: 'admission', historical: !ready, readyForNext: ready, admissionRejection: 'model_selection_changed' };
    this.publish(chatId, result, signal);
    return result;
  }
  private locators(): Locator[] {
    if (!this.d.storage) throw Error('AI_ORIGINAL_STORAGE_UNAVAILABLE');
    const raw = this.d.storage.getItem(this.key('locators'));
    if (raw === null) return [];
    if (raw.length > 32768) throw Error('AI_ORIGINAL_LOCATOR_DAMAGED');
    const rows: unknown = JSON.parse(raw);
    if (!Array.isArray(rows) || rows.length > 100 || rows.some(row => !row || typeof row !== 'object'
      || !['chatId,conversationId,pending,scene', 'beforeAdmission,chatId,conversationId,pending,scene'].includes(Object.keys(row).sort().join(','))
      || ('beforeAdmission' in row && (row.beforeAdmission !== true || !row.conversationId && !row.pending))
      || !id(row.chatId) || !['quote_clarification', 'order_explanation', 'opening_diagnosis'].includes(row.scene)
      || row.conversationId !== null && !id(row.conversationId) || typeof row.pending !== 'boolean')
      || new Set(rows.map(row => row.chatId)).size !== rows.length) throw Error('AI_ORIGINAL_LOCATOR_DAMAGED');
    return rows;
  }
  private save(locator: Locator) {
    const rows = this.locators(), previous = rows.find(row => row.chatId === locator.chatId);
    if (previous && (previous.scene !== locator.scene || previous.conversationId !== null && previous.conversationId !== locator.conversationId))
      throw Error('AI_ORIGINAL_LOCATOR_CHANGED');
    const next = rows.filter(row => row.chatId !== locator.chatId && (row.pending || row.beforeAdmission || !row.conversationId));
    if (locator.pending || locator.beforeAdmission) next.push(locator);
    if (next.length > 100 || JSON.stringify(next).length > 32768) throw Error('AI_ORIGINAL_STORAGE_FULL');
    for (const row of [...rows, locator]) if (row.conversationId && !row.pending) this.historyLinks.set(row.chatId, row);
    const raw = JSON.stringify(next); this.d.storage!.setItem(this.key('locators'), raw);
    if (this.d.storage!.getItem(this.key('locators')) !== raw) throw Error('AI_ORIGINAL_LOCATOR_CHANGED');
  }
  private publish(chatId: string, frame: NativeFrame, signal: AbortSignal, observation?: NativeObservation) {
    this.check(signal);
    const before = this.frames.get(chatId);
    if (before?.turn?.task?.taskId === frame.turn?.task?.taskId && frame.snapshot && before?.snapshot)
      validateTaskCenterSnapshotProgress(frame.snapshot, before.snapshot);
    const execution = frame.startExecution ?? (before?.conversationId === frame.conversationId && displaySame(before.turn, frame.turn)
      ? before.startExecution : undefined);
    frame.startExecution = execution && !frame.historical && !frame.taskRead && frame.snapshot
      && taskCenterSnapshotKey(frame.snapshot) === execution.taskBasis ? execution : undefined;
    this.frames.set(chatId, frame); this.d.changed?.(chatId, structuredClone(frame), observation);
  }
  frame(chatId: string) { return this.frames.get(chatId) ?? null; }

  /** A verified frame can hand off the current in-memory draft once. The
   * existing pending locator stays available if the composer cannot adopt it. */
  recoverTaskDraft(chatId: string, frame: NativeFrame, apply: (location: NativeTaskLocation) => boolean) {
    this.check(this.lifetime.signal);
    const recovered = this.draftRecoveries.get(frame);
    if (this.frames.get(chatId) !== frame || !recovered) return false;
    const locator = this.locate(chatId);
    if (!locator?.pending || locator.conversationId !== recovered.conversationId || locator.scene !== frame.scene
      || !apply({ ...recovered })) return false;
    this.draftRecoveries.delete(frame);
    if (frame.phase === 'result' && this.frames.get(chatId) === frame && this.d.current()) {
      try { this.save({ ...locator, pending: false }); }
      catch { /* The handoff stands. Future sends still check the original storage and journal. */ }
    }
    return true;
  }
  withholdResult(chatId: string) {
    const frame = this.frames.get(chatId);
    if (!frame) return;
    this.publish(chatId, { ...frame, result: null, resultRead: 'unavailable', phase: 'unknown' }, this.lifetime.signal);
  }
  withholdTask(chatId: string) {
    const frame = this.frames.get(chatId);
    if (!frame) return;
    this.publish(chatId, { ...frame, snapshot: undefined, result: null, readyForNext: false,
      taskRead: 'unavailable', resultRead: 'unavailable', phase: 'unknown' }, this.lifetime.signal);
  }
  observeTask(chatId: string, value: AiTaskSnapshotDraft) {
    this.check(this.lifetime.signal);
    const frame = this.frames.get(chatId);
    if (!frame?.turn?.task || frame.taskRead || frame.turn.task.taskId !== value.taskId || frame.turn.capabilityCode !== value.sceneCode
      || frame.turn.capabilityVersion !== value.sceneVersion) throw Error('AI_SCOPE_CHANGED');
    const snapshot = validateTaskCenterSnapshotProgress(value, frame.snapshot);
    if (frame.snapshot && taskCenterSnapshotKey(snapshot) === taskCenterSnapshotKey(frame.snapshot)) return;
    this.publish(chatId, { ...frame, snapshot: structuredClone(snapshot),
      result: null, resultRead: frame.resultRead === 'unavailable' ? 'unavailable' : 'refresh_required',
      phase: frame.phase === 'result' ? 'unknown' : frame.phase }, this.lifetime.signal);
  }

  /** One verified Task advance can update its original reply while the
   * workspace is closed. A peer read may supersede this observation. */
  async readProgressReply(chatId: string, frame: NativeFrame, signal: AbortSignal, current: () => boolean) {
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    const check = () => {
      this.check(signal);
      if (this.frames.get(chatId) !== frame || !current()) throw Error('AI_SCOPE_CHANGED');
    };
    check();
    const locator = this.locate(chatId), turn = frame.turn, snapshot = frame.snapshot;
    if (frame.historical || frame.taskRead || frame.resultRead !== 'refresh_required' || !turn?.task || !snapshot
      || turn.material !== 'retained' || !locator || locator.conversationId !== frame.conversationId || locator.scene !== frame.scene)
      throw Error('AI_SCOPE_CHANGED');
    const next: NativeFrame = { ...frame, result: null, resultRead: undefined, phase: 'unknown' };
    await this.readTaskResult(next, signal, { followTask: true, basis: snapshot }); check();
    const head = await this.metadata(locator, signal, true); check();
    if (!this.checkPreset(head, true) || head.status !== 'active' || !displaySame(head.currentTurn, turn)) throw Error('AI_REVISION_CONFLICT');
    next.observation = head;
    this.publish(chatId, next, signal);
    return next;
  }
  /** The result consumer closes its read against this same snapshot before
   * adoption. A status response alone never provides a model or business result. */
  adoptResult(chatId: string, value: AiConversationTaskResultDraft, basis: AiTaskSnapshotDraft): NativeFrame {
    this.check(this.lifetime.signal);
    const frame = this.frames.get(chatId);
    if (!frame?.turn || !frame.snapshot || frame.taskRead || taskCenterSnapshotKey(frame.snapshot) !== taskCenterSnapshotKey(basis)
      || !validateAiConversationTaskResultDraft(value, { draftVersion: version, conversationId: frame.conversationId,
        admissionKey: frame.turn.admissionKey }, frame.turn)) throw Error('AI_REVISION_CONFLICT');
    const next: NativeFrame = { ...frame, result: structuredClone(value), resultRead: undefined,
      phase: value.status === 'observed' && value.result.status !== 'unknown' ? 'result' : 'unknown' };
    this.publish(chatId, next, this.lifetime.signal); return next;
  }
  locatorsSnapshot() { return structuredClone(this.locators()); }
  private locate(chatId: string): Locator | undefined {
    return this.locators().find(row => row.chatId === chatId) ?? this.historyLinks.get(chatId);
  }
  hasOriginal(chatId: string) { return !!this.locate(chatId); }
  retract() { this.lifetime.abort(); this.lifetime = new AbortController(); this.frames.clear(); }
  private async metadata(locator: Locator, signal: AbortSignal, historical = false, includeClosedTurn = false) {
    this.check(signal); if (!locator.conversationId) throw Error('AI_RESULT_UNKNOWN');
    const query = { draftVersion: version, conversationId: locator.conversationId,
      ...(includeClosedTurn ? { includeClosedTurn: true as const } : {}) };
    const value = await this.d.api.read(query, signal); this.check(signal);
    if (!validateAiConversationObservationDraft(value, query) || value.capabilityCode !== locator.scene) throw Error('AI_SCOPE_CHANGED');
    this.checkPreset(value, historical);
    return value;
  }
  private async createConversation(locator: Locator, signal: AbortSignal, creationPending?: () => void) {
    this.check(signal); creationPending?.();
    const lifecycle = new ConversationLifecycleSession(this.d.api, () => !signal.aborted && this.d.current(), this.d.storage,
      this.key(`create:${locator.chatId}`), undefined, true);
    const cancel = () => lifecycle.dispose();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const receipt = await lifecycle.create(locator.scene, this.preset ? { coreId: this.preset.coreId,
        presetId: this.preset.presetId, templateVersion: this.preset.templateVersion } : undefined);
      this.check(signal);
      if (receipt.status !== 'observed') throw Error('AI_RESULT_UNKNOWN');
      locator.conversationId = receipt.conversationId; this.save(locator);
    } finally { signal.removeEventListener('abort', cancel); lifecycle.dispose(); }
  }
  private async readInitialConversation(locator: Locator, signal: AbortSignal, origin?: 'created'): Promise<NativeFrame> {
    const lifecycle = new ConversationLifecycleSession(this.d.api, () => !signal.aborted && this.d.current(), this.d.storage,
      this.key(`create:${locator.chatId}`), undefined, true);
    const cancel = () => lifecycle.dispose();
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const receipt = await lifecycle.reconcile(); this.check(signal);
      if (receipt.status !== 'observed' || receipt.operation !== 'create'
        || locator.conversationId && locator.conversationId !== receipt.conversationId) throw Error('AI_RESULT_UNKNOWN');
      const bound: Locator = { ...locator, conversationId: receipt.conversationId, pending: false, beforeAdmission: true };
      const observed = await this.metadata(bound, signal);
      // The original repository creates the empty head and its receipt in one
      // transaction. Any admitted turn advances the revision. The local stage
      // is cleared before preparing an Admission, even if that preparation fails.
      if (observed.status !== 'active' || observed.currentTurn || observed.revision !== receipt.revision
        || this.d.storage?.getItem(this.admissionJournal(receipt.conversationId)) !== null
        || !displaySame(this.locate(locator.chatId), locator)) throw Error('AI_RESULT_UNKNOWN');
      if (!displaySame(locator, bound)) this.save(bound);
      const frame: NativeFrame = { conversationId: receipt.conversationId, scene: locator.scene, turn: null, result: null,
        phase: 'admission', historical: false, observation: observed, readyForNext: true, contextTurns: 0 };
      this.publish(locator.chatId, frame, signal, origin);
      return frame;
    } finally { signal.removeEventListener('abort', cancel); lifecycle.dispose(); }
  }
  /** Only an explicit draft upload may prepare an empty conversation here. */
  async prepareFileDraft(chatId: string, scene: NativeScene, signal: AbortSignal, creationPending: () => void) {
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    this.check(signal);
    if (this.busy) throw Error('AI_BUSY');
    if (!id(chatId) || !this.preset || this.locators().some(row => row.pending)) throw Error('AI_RESULT_UNKNOWN');
    this.busy = true;
    try {
      const locator = this.locate(chatId);
      if (!locator) {
        const pending: Locator = { chatId, scene, conversationId: null, pending: true, beforeAdmission: true };
        this.save(pending);
        await this.createConversation(pending, signal, creationPending);
        const frame = await this.readInitialConversation(pending, signal, 'created');
        return frame.observation!;
      }
      const frame = this.frames.get(chatId);
      if (locator.scene !== scene || !locator.conversationId || !frame?.readyForNext || frame.conversationId !== locator.conversationId
        || frame.requestedAdmissionKey || frame.taskRead || !frame.observation) throw Error('AI_RESULT_UNKNOWN');
      const observed = await this.metadata(locator, signal);
      if (!displaySame(observed, frame.observation) || observed.status !== 'active' || observed.currentTurn
        || this.d.storage?.getItem(this.admissionJournal(locator.conversationId)) !== null) throw Error('AI_REVISION_CONFLICT');
      return observed;
    } finally { this.busy = false; }
  }
  async history(scene: NativeScene, signal: AbortSignal, status: 'active' | 'archived' = 'active', beforeId?: string) {
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    this.check(signal);
    const value = await this.d.api.list({ draftVersion: version, status, ...(beforeId ? { beforeId } : {}), limit: 20, capabilityCode: scene,
      ...(this.preset ? { capabilityPreset: { coreId: this.preset.coreId, presetId: this.preset.presetId,
        templateVersion: this.preset.templateVersion } } : {}) }, signal);
    this.check(signal); return value;
  }
  private async requestedTurn(conversationId: string, scene: NativeScene, admissionKey: string, signal: AbortSignal,
    expectedTaskId?: string) {
    const query = { draftVersion: version, conversationId, admissionKey };
    const value = await this.d.api.admission(query, signal); this.check(signal);
    if (!validateAiConversationAdmissionDraft(value, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    const turn = value.result;
    if (value.rejection || turn && (turn.capabilityCode !== scene
      || expectedTaskId && ('creation' in turn || turn.task && turn.task.taskId !== expectedTaskId)))
      throw new OriginalConversationLocationMismatch();
    // An unobserved receipt or Task is still ambiguous under the original key.
    if (!turn || expectedTaskId && !turn.task) throw Error('AI_RESULT_UNKNOWN');
    return turn;
  }
  private rememberDraftRecovery(locator: Locator, frame: NativeFrame, receipt: AiConversationAdmissionResponseDraft | undefined, signal: AbortSignal) {
    const turn = frame.turn;
    if (!locator.pending || !receipt || frame.historical || frame.requestedAdmissionKey || !turn?.task
      || frame.observation?.currentTurn?.admissionKey !== turn.admissionKey) return false;
    const journal = new ConversationAdmissionSession(frame.conversationId, this.d.api, () => !signal.aborted && this.d.current(), this.d.storage,
      this.admissionJournal(frame.conversationId));
    try {
      if (!journal.matchesReceipt(receipt)) return false;
      this.draftRecoveries.set(frame, { conversationId: frame.conversationId, admissionKey: turn.admissionKey, taskId: turn.task.taskId });
      return true;
    } finally { journal.dispose(); }
  }
  private async readTaskResult(frame: NativeFrame, signal: AbortSignal, options: { includeLiveText?: boolean; followTask?: boolean;
    basis?: AiTaskSnapshotDraft; onInterruptedMaterial?(source: 'result' | 'admission'): void } = {}): Promise<{
    receipt?: AiConversationAdmissionResponseDraft; liveText?: NativeLiveText;
  }> {
    const turn = frame.turn;
    if (!turn?.task) return {};
    const taskId = turn.task.taskId;
    const reference = { draftVersion: version, conversationId: frame.conversationId, admissionKey: turn.admissionKey };
    const verifyTurn = async () => {
      const value = await this.d.api.admission(reference, signal);
      const verified = validateAiConversationAdmissionDraft(value, reference);
      if (verified && value.result && !displaySame(value.result, turn)) {
        if (signal.aborted) options.onInterruptedMaterial?.('admission');
        throw Error('AI_REVISION_CONFLICT');
      }
      this.check(signal);
      if (!verified) throw Error('AI_REVISION_CONFLICT');
      if (!value.result) throw Error('AI_RESULT_UNKNOWN');
      return value;
    };
    const readSnapshot = async (basis = options.basis) => {
      const snapshot = validateTaskCenterSnapshot(await this.d.tasks.snapshot(taskId, signal), taskId); this.check(signal);
      if (snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion) throw Error('AI_SCOPE_CHANGED');
      return validateTaskCenterSnapshotProgress(snapshot, basis);
    };
    const runId = turn.task.runId;
    const read = async (snapshot: AiTaskSnapshotDraft) => {
      let result: NativeFrame['result'] = null, liveText: NativeLiveText | undefined, denied = false;
      try {
        const readLive = options.includeLiveText && canReceiveNativeLiveText({ ...frame, snapshot }) ? this.d.api.currentLiveResult : undefined;
        const live = readLive ? await readLive(reference, turn, signal) : null;
        this.check(signal);
        const previewObservation = live?.status === 'no_unique_result' ? live : null;
        // The active result can become available while the live projection is
        // in flight. Its final content and model metadata use the original read.
        const value = previewObservation ?? await this.d.api.currentResult(reference, turn, signal);
        this.check(signal);
        if (value.status === 'no_unique_result') {
          // Preview bytes belong to this reception. Only the original result
          // observation goes into the published frame.
          const { liveText: preview, ...original } = value;
          result = original;
          if (previewObservation && preview?.taskId === taskId && preview.runId === runId
            && value.conversationId === reference.conversationId && value.admissionKey === reference.admissionKey)
            liveText = { ...preview, conversationId: reference.conversationId, admissionKey: reference.admissionKey };
        } else result = value;
      } catch (error) {
        denied = conversationReadAccessDenied(error, !signal.aborted);
        if (denied && !conversationResultRefusalNeedsProof(error)) throw error;
        if (denied && signal.aborted) options.onInterruptedMaterial?.('result');
        this.check(signal);
      }
      const receipt = await verifyTurn();
      const after = await readSnapshot(snapshot);
      const stable = taskCenterSnapshotKey(snapshot) === taskCenterSnapshotKey(after);
      if (!stable && !options.followTask) throw Error('AI_REVISION_CONFLICT');
      return { receipt, snapshot: after, result, liveText, stable, denied };
    };
    await verifyTurn();
    let observed = await read(await readSnapshot());
    // The same authorized Task can advance during a read. Use its new basis
    // once within this request's existing deadline, leaving both stale bodies out.
    if (!observed.stable && !observed.denied) observed = await read(observed.snapshot);
    frame.snapshot = observed.snapshot;
    frame.result = observed.stable ? observed.result : null;
    frame.resultRead = frame.result ? undefined
      : observed.denied || observed.stable || taskCenterSnapshotTerminal(observed.snapshot) ? 'unavailable' : 'refresh_required';
    if (frame.result?.status === 'observed' && frame.result.result.status !== 'unknown') frame.phase = 'result';
    return { receipt: observed.receipt, liveText: observed.stable ? observed.liveText : undefined };
  }
  async open(chatId: string, conversationId: string, scene: NativeScene, signal: AbortSignal, admissionKey?: string,
    expectedTaskId?: string, expectedReply?: NativeReplyReference) {
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    if (!id(chatId) || !id(conversationId) || admissionKey !== undefined && (!id(admissionKey) || admissionKey.length > 128)
      || expectedTaskId !== undefined && (!id(expectedTaskId) || !admissionKey)) throw Error('AI_INVALID_INPUT');
    if (expectedReply && (expectedReply.conversationId !== conversationId || expectedReply.admissionKey !== admissionKey
      || expectedReply.taskId !== expectedTaskId)) throw new OriginalConversationLocationMismatch();
    this.check(signal);
    const previousFrame = this.frames.get(chatId);
    this.frames.delete(chatId);
    const previous = this.locate(chatId);
    if (previous && (previous.conversationId !== conversationId || previous.scene !== scene)) throw Error('AI_ORIGINAL_LOCATOR_CHANGED');
    if (!admissionKey && previous?.beforeAdmission) return this.readInitialConversation(previous, signal);
    const detail = await this.d.api.detail({ draftVersion: version, conversationId, limit: 20 }, scene, signal).catch((error: unknown) => {
      // A page can contain a revoked, unrelated turn. A revalidated head can
      // supply its current turn or support the independent Admission lookup.
      if (!(error instanceof ConversationTurnPageUnavailable) || !error.conversation
        || (!admissionKey && !error.conversation.currentTurn)) throw error;
      return { conversation: error.conversation, turns: null };
    });
    this.check(signal);
    const sameTemplate = this.checkPreset(detail.conversation, true);
    const locator = { chatId, conversationId, scene, pending: previous?.pending ?? false };
    this.historyLinks.set(chatId, locator);
    const turn = admissionKey ? await this.requestedTurn(conversationId, scene, admissionKey, signal, expectedTaskId)
      : detail.conversation.currentTurn ?? detail.turns?.items[0] ?? null;
    if (expectedReply && !matchesNativeReply(expectedReply, conversationId, turn)) throw new OriginalConversationLocationMismatch();
    if (turn && detail.conversation.capabilityVersion && turn.capabilityVersion !== detail.conversation.capabilityVersion)
      throw Error('AI_SCOPE_CHANGED');
    const frame: NativeFrame = { conversationId, scene, turn, result: null, phase: 'unknown',
      historical: !sameTemplate || detail.conversation.status !== 'active' || detail.conversation.currentTurn === null
        || turn?.admissionKey !== detail.conversation.currentTurn?.admissionKey,
      ...(admissionKey ? { requestedAdmissionKey: admissionKey } : {}), ...(expectedTaskId ? { expectedTaskId } : {}),
      observation: detail.conversation, contextTurns: detail.turns?.items.length };
    const { receipt } = await this.readTaskResult(frame, signal, { followTask: !frame.historical && !!admissionKey && !!expectedTaskId,
      basis: previousFrame?.conversationId === conversationId && displaySame(previousFrame.turn, turn) ? previousFrame.snapshot : undefined });
    const head = await this.metadata(locator, signal, true, sameTemplate && Boolean(turn && emptyClosedHead(detail.conversation)));
    if (!displaySame(withoutClosedTurn(head), withoutClosedTurn(detail.conversation))) throw Error('AI_REVISION_CONFLICT');
    frame.observation = head;
    this.restorePreparedHead(frame, previousFrame, sameTemplate);
    this.rememberDraftRecovery(locator, frame, receipt, signal);
    this.publish(chatId, frame, signal); return frame;
  }
  async read(chatId: string, signal: AbortSignal, expectedTurn?: AiConversationTurnObservationDraft, keepDraftRecovery = false,
    expectedAdmission?: NativeAdmissionReference) {
    return (await this.readFrame(chatId, signal, expectedTurn, keepDraftRecovery, false, expectedAdmission)).frame;
  }

  readReception(chatId: string, signal: AbortSignal, expectedTurn: AiConversationTurnObservationDraft) {
    return this.readFrame(chatId, signal, expectedTurn, false, true);
  }

  private async readFrame(chatId: string, signal: AbortSignal, expectedTurn: AiConversationTurnObservationDraft | undefined,
    keepDraftRecovery: boolean, includeLiveText = false, expectedAdmission?: NativeAdmissionReference): Promise<{ frame: NativeFrame; liveText?: NativeLiveText }> {
    const lifetime = this.lifetime.signal;
    signal = AbortSignal.any([signal, lifetime]);
    this.check(signal);
    const locator = this.locate(chatId); if (!locator) throw Error('AI_ORIGINAL_LOCATOR_MISSING');
    if (expectedAdmission && locator.conversationId !== expectedAdmission.conversationId) throw Error('AI_SCOPE_CHANGED');
    const previous = this.frames.get(chatId);
    const withholdInterrupted = (source: 'result' | 'admission') => {
      if (!previous || this.frames.get(chatId) !== previous || lifetime.aborted || !this.d.current()) return;
      if (source === 'result') this.withholdResult(chatId);
      else this.withholdTask(chatId);
    };
    try {
      if (!locator.conversationId || locator.beforeAdmission) {
        if (expectedTurn || expectedAdmission || !locator.pending && !locator.beforeAdmission) throw Error('AI_RESULT_UNKNOWN');
        return { frame: await this.readInitialConversation(locator, signal) };
      }
      const observed = await this.metadata(locator, signal, true), turn = observed.currentTurn;
      const sameTemplate = this.checkPreset(observed, true);
      const requestedAdmissionKey = previous?.requestedAdmissionKey, expectedTaskId = previous?.expectedTaskId;
      let selectedTurn = requestedAdmissionKey
        ? await this.requestedTurn(locator.conversationId!, locator.scene, requestedAdmissionKey, signal, expectedTaskId)
        : turn ?? previous?.turn ?? null;
      let contextTurns = previous?.observation?.revision === observed.revision ? previous?.contextTurns : undefined;
      if (!selectedTurn) {
        const detail = await this.d.api.detail({ draftVersion: version, conversationId: locator.conversationId!, limit: 20 }, locator.scene, signal);
        this.check(signal);
        if (JSON.stringify(detail.conversation) !== JSON.stringify(observed)) throw Error('AI_REVISION_CONFLICT');
        selectedTurn = detail.turns.items[0] ?? null;
        contextTurns = detail.turns.items.length;
      }
      if (!turn && !requestedAdmissionKey && selectedTurn && selectedTurn === previous?.turn && !selectedTurn.task && emptyClosedHead(observed)) {
        // The pre-closure frame may predate Task creation or the permanent
        // creation fence. Only this admission read can settle which occurred.
        const refreshed = await this.requestedTurn(observed.conversationId, locator.scene, selectedTurn.admissionKey, signal);
        if (refreshed.turnId !== selectedTurn.turnId || refreshed.requestHash !== selectedTurn.requestHash
          || !displaySame(refreshed.original, selectedTurn.original)) throw Error('AI_REVISION_CONFLICT');
        selectedTurn = refreshed;
      }
      if (selectedTurn && observed.capabilityVersion && selectedTurn.capabilityVersion !== observed.capabilityVersion) throw Error('AI_SCOPE_CHANGED');
      if (expectedTurn && (!selectedTurn || selectedTurn.turnId !== expectedTurn.turnId
        || selectedTurn.admissionKey !== expectedTurn.admissionKey || selectedTurn.requestHash !== expectedTurn.requestHash
        || selectedTurn.original.inputRef !== expectedTurn.original.inputRef || selectedTurn.task?.taskId !== expectedTurn.task?.taskId
        || selectedTurn.task?.runId !== expectedTurn.task?.runId))
        throw Error('AI_RESULT_UNKNOWN');
      const frame: NativeFrame = { conversationId: locator.conversationId!, scene: locator.scene, turn: selectedTurn,
        result: null, phase: 'unknown', historical: !sameTemplate || observed.status !== 'active' || turn === null
          || selectedTurn?.admissionKey !== turn?.admissionKey, observation: observed, contextTurns,
        ...(requestedAdmissionKey ? { requestedAdmissionKey } : {}), ...(expectedTaskId ? { expectedTaskId } : {}) };
      if (locator.pending && !turn && !requestedAdmissionKey) {
        const journal = new ConversationAdmissionSession(frame.conversationId, this.d.api, () => !signal.aborted && this.d.current(), this.d.storage,
          this.admissionJournal(frame.conversationId));
        try {
          if (expectedAdmission && journal.draftReference()?.admissionKey !== expectedAdmission.admissionKey) throw Error('AI_RESULT_UNKNOWN');
          await journal.reconcile(); this.check(signal);
        }
        catch (error) {
          if (error instanceof ConversationAdmissionModelRejectedError)
            return { frame: await this.acceptModelRejection(chatId, locator, frame, error, signal) };
          throw error;
        } finally { journal.dispose(); }
      }
      if (expectedAdmission && selectedTurn?.admissionKey !== expectedAdmission.admissionKey) throw Error('AI_RESULT_UNKNOWN');
      const followTask = !frame.historical && Boolean(expectedTurn || requestedAdmissionKey && expectedTaskId);
      const basis = (held: NativeFrame | undefined) => followTask && held?.turn?.admissionKey === selectedTurn?.admissionKey
        && held?.snapshot?.taskId === selectedTurn?.task?.taskId ? held?.snapshot : undefined;
      const sameTurn = previous?.conversationId === frame.conversationId && !!selectedTurn
        && previous.turn?.turnId === selectedTurn.turnId && previous.turn.admissionKey === selectedTurn.admissionKey;
      const { receipt, liveText } = await this.readTaskResult(frame, signal, { includeLiveText, followTask, basis: basis(previous),
        onInterruptedMaterial: sameTurn ? withholdInterrupted : undefined });
      const head = await this.metadata(locator, signal, true, sameTemplate && Boolean(selectedTurn && emptyClosedHead(observed)));
      if (!displaySame(withoutClosedTurn(head), observed)) throw Error('AI_REVISION_CONFLICT');
      const held = this.frames.get(chatId);
      if (frame.snapshot) validateTaskCenterSnapshotProgress(frame.snapshot, basis(held));
      frame.observation = head;
      this.restorePreparedHead(frame, held, sameTemplate);
      const recovered = this.rememberDraftRecovery(locator, frame, receipt, signal);
      this.publish(chatId, frame, signal);
      if (recovered && frame.phase === 'result' && !keepDraftRecovery && !signal.aborted && this.d.current())
        this.save({ ...locator, pending: false });
      return { frame, liveText };
    } catch (error) {
      const refused = conversationReadAccessDenied(error, false);
      const locallyCancelled = signal.aborted && signal.reason instanceof DOMException && signal.reason.name === 'AbortError'
        && this.d.current() && !refused;
      // Stop preserves the last verified location. A definite refusal for
      // the same read can still retract that frame after the local abort.
      if (signal.aborted && refused && previous?.conversationId === locator.conversationId
        && (!expectedAdmission || previous?.turn?.admissionKey === expectedAdmission.admissionKey)) withholdInterrupted('admission');
      else if (!locallyCancelled && this.frames.get(chatId) === previous) this.frames.delete(chatId);
      throw error;
    }
  }
  /** Retire the original pending locator while the verified admission marker
   * still identifies which operation it belongs to. An empty head alone cannot
   * resolve a pending send whose original marker has been lost. */
  acknowledgeClosedRound(chatId: string, proof: ConversationClosureProof, signal: AbortSignal, presentationCurrent: () => boolean) {
    this.check(signal);
    if (this.busy || !presentationCurrent()) throw Error('AI_SCOPE_CHANGED');
    const frame = this.frames.get(chatId), locator = this.locate(chatId), closed = nativeClosedTurn(frame);
    if (!frame || !locator || frame.conversationId !== locator.conversationId || frame.scene !== locator.scene
      || !closed || closed.operationKey !== proof.operationKey || closed.turnId !== proof.turnId
      || closed.originalInputRef !== proof.originalInputRef || frame.observation?.revision !== proof.expectedRevision + 1)
      throw Error('AI_RESULT_UNKNOWN');
    if (locator.pending) this.save({ ...locator, pending: false });
  }
  async nextRound(chatId: string, proof: ConversationClosureProof, signal: AbortSignal, presentationCurrent: () => boolean) {
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    const check = () => { this.check(signal); if (this.busy || !presentationCurrent()) throw Error('AI_SCOPE_CHANGED'); };
    check();
    const locator = this.locate(chatId);
    const previous = this.frames.get(chatId);
    if (!locator?.conversationId || !previous || previous.conversationId !== locator.conversationId || previous.turn?.turnId !== proof.turnId
      || previous.turn.original.inputRef !== proof.originalInputRef) throw Error('AI_RESULT_UNKNOWN');
    const observed = await this.metadata(locator, signal, false, true); check();
    if (observed.revision !== proof.expectedRevision + 1
      || nativeClosedTurn({ ...previous, observation: observed })?.operationKey !== proof.operationKey) throw Error('AI_RESULT_UNKNOWN');
    let contextTurns: number | undefined;
    if (observed.revision >= 15) {
      const detail = await this.d.api.detail({ draftVersion: version, conversationId: locator.conversationId, limit: 9 }, locator.scene, signal);
      check();
      if (!displaySame(withoutClosedTurn(detail.conversation), withoutClosedTurn(observed))) throw Error('AI_REVISION_CONFLICT');
      contextTurns = detail.turns.items.length;
    }
    const latest = this.frames.get(chatId), selected = this.locate(chatId);
    if (!latest || !selected || selected.conversationId !== locator.conversationId || selected.scene !== locator.scene
      || latest.conversationId !== previous.conversationId || latest.requestedAdmissionKey !== previous.requestedAdmissionKey
      || latest.expectedTaskId !== previous.expectedTaskId || !displaySame(latest.turn, previous.turn)) throw Error('AI_SCOPE_CHANGED');
    if (selected.pending || this.d.storage!.getItem(this.admissionJournal(locator.conversationId)) !== null
      || this.d.storage!.getItem(`ai-conversation-closure:${this.d.identity}:${locator.conversationId}`) !== null) throw Error('AI_RESULT_UNKNOWN');
    this.publish(chatId, { ...latest, requestedAdmissionKey: undefined, expectedTaskId: undefined,
      historical: true, observation: observed, readyForNext: (contextTurns ?? 0) <= 8, contextTurns }, signal, 'closedRound');
  }
  async send(input: NativeSend, signal: AbortSignal, visible?: LiveVisibleObservationSession | null,
    observers?: NativeSendObservers): Promise<NativeFrame> {
    input = structuredClone(input);
    signal = AbortSignal.any([signal, this.lifetime.signal]);
    this.check(signal); if (this.busy) throw Error('AI_BUSY');
    if (!id(input.chatId) || !['quote_clarification', 'order_explanation', 'opening_diagnosis'].includes(input.scene) || !input.text.trim()) throw Error('AI_INVALID_INPUT');
    if (input.scene === 'quote_clarification' && !validateAiQuoteGoalInputDraft({ kind: 'quote_goal',
      draftVersion: AI_QUOTE_GOAL_DRAFT_VERSION, goalText: input.text, ...(input.deliverable === undefined ? {} : { deliverable: input.deliverable }) })) throw Error('AI_INVALID_INPUT');
    if (this.preset && input.scene === 'quote_clarification' && input.deliverable === undefined)
      throw Error('请先明确本次交付是保存报价方案，还是经审批创建订单。');
    if (input.scene === 'order_explanation' && !id(input.orderId)) throw Error('请先填写真实订单编号，再发送订单解释请求。');
    if (input.scene === 'order_explanation' && !['status', 'fees', 'payments', 'next_steps'].includes(input.question ?? '')) throw Error('请明确选择本次订单问题。');
    if (input.scene === 'opening_diagnosis' && (!input.sections?.length || input.sections.length > 9
      || input.sections.some(section => !id(section)) || new Set(input.sections).size !== input.sections.length)) throw Error('请明确选择开业检查分区。');
    const existing = this.locate(input.chatId);
    const readyFrame = this.frames.get(input.chatId);
    // Only read()/open() reconcile a prior attempt. A new message is never
    // silently answered with an old result or used to rotate an unknown turn.
    if (existing && (!readyFrame?.readyForNext || existing.scene !== input.scene))
      throw Error('当前轮次已受理，新输入尚未发送。请先核对原结果并使用原补充信息入口。');
    if (this.locators().some(row => row.pending)) throw Error('原请求结果待核对，请先核对上次提交或读取原对话。');
    this.busy = true;
    const live = () => !signal.aborted && this.d.current(), resources: Array<{ dispose(): void }> = [];
    const locator: Locator = { chatId: input.chatId, scene: input.scene, conversationId: existing?.conversationId ?? null, pending: true,
      ...(!existing?.conversationId || existing.beforeAdmission ? { beforeAdmission: true } : {}) };
    let frame: NativeFrame | null = null;
    try {
      if (this.preset) {
        const scene = RENTAL_STANDARD_AI_SCENES[this.preset.presetId as RentalStandardAiPresetId];
        if (!scene || scene.code !== input.scene || !isAiGatewayModelSelection(input.modelSelection))
          throw Error('请先选择当前获准的模型或组织策略。');
        const query: AiConversationModelsReadDraft = { draftVersion: version, capabilityCode: input.scene, capabilityVersion: scene.version,
          ...(existing?.conversationId ? { conversationId: existing.conversationId } : { capabilityPreset: this.preset }) };
        const { catalogue } = await this.d.api.models(query, signal); this.check(signal);
        // Read before any new local operation marker or admission, under the
        // existing busy guard. Changed choices cannot become a new default.
        if (catalogue.status !== 'available') throw Error('模型目录当前不可用，请刷新后核对。消息仍保留。');
        const requestedModel = aiGatewayModelSelectionKey(input.modelSelection);
        if ((observers?.usesCatalogueDefault && aiGatewayModelSelectionKey(catalogue.defaultSelection) !== requestedModel)
          || !catalogue.candidates.some(candidate => aiGatewayModelSelectionKey(candidate.selection) === requestedModel)) {
          observers?.modelSelectionRejected?.();
          throw Error('模型选择已失效，请刷新模型列表并重新选择。消息仍保留。');
        }
      } else if (input.modelSelection !== undefined) throw Error('此旧入口不接受能力内的模型选择。');
      // Check the receipt-proven revision before recording a pending send. A
      // replaced head requires a read, and no new operation was issued here.
      const prepared = nativeClosedTurn(readyFrame) && readyFrame?.observation;
      const checkedHead = prepared ? await this.metadata(locator, signal, false, true) : undefined;
      if (prepared && (this.frames.get(input.chatId) !== readyFrame || !displaySame(prepared, checkedHead))) {
        if (readyFrame && this.frames.get(input.chatId) === readyFrame)
          this.publish(input.chatId, { ...readyFrame, readyForNext: false }, signal);
        throw Error('AI_REVISION_CONFLICT');
      }
      this.save(locator);
      if (!locator.conversationId) await this.createConversation(locator, signal, observers?.creationPending);
      if (!locator.conversationId) throw Error('AI_RESULT_UNKNOWN');
      frame = { conversationId: locator.conversationId, scene: input.scene, turn: null, result: null, phase: 'admission', historical: false };
      this.publish(input.chatId, frame, signal, existing ? undefined : 'created');
      const observed = checkedHead ? withoutClosedTurn(checkedHead) : await this.metadata(locator, signal);
      frame = { ...frame, observation: observed };
      if (locator.beforeAdmission) {
        if (observed.status !== 'active' || observed.revision !== 1 || observed.currentTurn
          || this.d.storage?.getItem(this.admissionJournal(frame.conversationId)) !== null) throw Error('AI_RESULT_UNKNOWN');
        delete locator.beforeAdmission;
        this.save(locator);
      }
      const admission = new ConversationAdmissionSession(frame.conversationId, {
        ...this.d.api,
        admit: (command, requestSignal) => {
          const active = AbortSignal.any([signal, requestSignal]);
          this.check(active);
          // The in-memory reply must follow the actual request key even when the acknowledgement is lost.
          observers?.admissionDispatched?.({ conversationId: command.conversationId, admissionKey: command.admissionKey });
          return this.d.api.admit(command, active);
        },
      }, live, this.d.storage,
        this.admissionJournal(frame.conversationId)); resources.push(admission);
      if (input.scene === 'quote_clarification') await admission.prepareQuoteGoal(observed, input.text, input.modelSelection, input.deliverable);
      else if (input.scene === 'opening_diagnosis') await admission.prepareOpening(observed, input.sections!, input.modelSelection);
      else await admission.prepare(observed, input.orderId!, input.question!, input.modelSelection);
      this.check(signal); await admission.send(); this.check(signal);
      const turn = admission.snapshot().observation?.result;
      if (!turn) throw Error('AI_RESULT_UNKNOWN');
      frame = { ...frame, turn, phase: 'task' }; this.publish(input.chatId, frame, signal, 'admitted');
      const creation = new ConversationTaskCreationSession(frame.conversationId, this.d.api, live, this.d.storage,
        `ai-conversation-task-creation:${this.d.identity}:${frame.conversationId}:${turn.admissionKey}`); resources.push(creation);
      const recovery = await creation.create(turn); this.check(signal);
      if (recovery.task.state !== 'observed') throw Error('AI_RESULT_UNKNOWN');
      const bound = { ...turn, task: { taskId: recovery.task.taskId, runId: recovery.task.runId } };
      // The original creation and recovery receipts agree. Only this send publishes a new Task location.
      frame = { ...frame, turn: bound, phase: 'model' }; this.publish(input.chatId, frame, signal, 'taskCreated');
      let measurement: string | null = null;
      const executionPorts = { ...this.d.api };
      const method = input.scene === 'order_explanation' ? 'orderStart'
        : input.scene === 'opening_diagnosis' ? 'openingStart' : 'quoteStart';
      executionPorts[method] = async (original, requestSignal) => {
        const active = AbortSignal.any([signal, requestSignal]);
        this.check(active);
        measurement = visible?.begin({ taskId: bound.task.taskId, runId: bound.task.runId,
          trigger: 'original_model_start', originKey: bound.original.inputRef,
          conversationId: locator.conversationId!, turnId: bound.turnId }) ?? null;
        const pending = this.d.api[method](original, active);
        const read = this.d.api.currentLiveResult, observer = observers?.liveText;
        if (method !== 'openingStart' || !read || !observer) return pending;
        const end = new AbortController(), reference = { draftVersion: version,
          conversationId: locator.conversationId!, admissionKey: bound.admissionKey };
        const current = () => {
          const frame = this.frames.get(input.chatId);
          return live() && observer.current() && frame?.conversationId === reference.conversationId
            && frame.turn?.admissionKey === bound.admissionKey && frame.turn.turnId === bound.turnId
            && frame.turn.task?.taskId === bound.task.taskId && frame.turn.task.runId === bound.task.runId
            && canShowNativeLiveText(frame);
        };
        void observeLiveText(read, reference, bound, AbortSignal.any([active, end.signal]), current, observer)
          .catch(() => { /* A presentation read does not change the original start. */ });
        try { return await pending; } finally { end.abort(); }
      };
      const execution = input.scene === 'order_explanation'
        ? new ConversationOrderExecutionSession(frame.conversationId, executionPorts, live, this.d.storage,
          `ai-conversation-order-start:${this.d.identity}:${frame.conversationId}:${turn.admissionKey}`)
        : new ConversationSceneExecutionSession(frame.conversationId, executionPorts, live, this.d.storage,
          `ai-conversation-${input.scene === 'opening_diagnosis' ? 'opening' : 'quote'}-start:${this.d.identity}:${frame.conversationId}:${turn.admissionKey}`, undefined, input.scene);
      resources.push(execution); await execution.inspect(bound); this.check(signal);
      if (!execution.snapshot().ready) throw Error('AI_RESOURCE_UNAVAILABLE');
      try {
        await execution.start(); this.check(signal);
        if (!execution.snapshot().acknowledgement || execution.snapshot().feedback === 'unknown') visible?.cancel(measurement);
      } catch (error) { visible?.cancel(measurement); throw error; }
      const acknowledgement = execution.snapshot().acknowledgement;
      const result = await this.read(input.chatId, signal, bound);
      if (acknowledgement && !result.historical && !result.taskRead && result.snapshot) {
        result.startExecution = { taskBasis: taskCenterSnapshotKey(result.snapshot),
          value: structuredClone('outcome' in acknowledgement ? acknowledgement.outcome : acknowledgement.execution) };
        this.publish(input.chatId, result, signal);
      }
      return result;
    } catch (error) {
      if (frame && error instanceof ConversationAdmissionModelRejectedError && live()) {
        await this.acceptModelRejection(input.chatId, locator, frame, error, signal);
        observers?.modelSelectionRejected?.();
        throw error;
      }
      if (frame?.turn?.task) visible?.cancelTask(frame.turn.task.taskId);
      if (frame && live()) {
        const held = this.frames.get(input.chatId);
        const sameTask = held?.turn?.task?.taskId === frame.turn?.task?.taskId && held?.turn?.admissionKey === frame.turn?.admissionKey;
        this.publish(input.chatId, { ...frame, ...(sameTask ? { snapshot: held?.snapshot, taskRead: held?.taskRead,
          resultRead: held?.resultRead } : {}), phase: 'unknown' }, signal);
      }
      throw error;
    } finally { resources.forEach(resource => resource.dispose()); this.busy = false; }
  }
}

/** Only persisted sequence/status enters the original run animation. No synthetic
 * tool names, elapsed execution timings or successful business results. */
type NativeLabel = (chinese: string, english: string) => string;
const defaultLabel: NativeLabel = chinese => chinese;
export function nativeAgentRun(snapshot: AiTaskSnapshotDraft, label: NativeLabel = defaultLabel): AgentRunState {
  const statuses = { queued: 'idle', running: 'working', waiting_input: 'waiting', waiting_confirmation: 'waiting', waiting_external: 'waiting',
    cancel_requested: 'waiting', partially_succeeded: 'partial', succeeded: 'done', failed: 'stopped', cancelled: 'stopped' } as const satisfies Record<AiTaskSnapshotDraft['status'], AgentRunState['status']>;
  return { status: statuses[snapshot.status],
    // Task age is not execution duration. The original timing reader is a
    // separate explicit observation; do not display an inferred stopwatch.
    elapsedMs: 0, elapsedAvailable: false,
    steps: [...snapshot.steps].sort((a, b) => a.sequence - b.sequence).map(step => ({ id: step.stepId,
      mark: step.kind === 'model' ? 'think' : step.kind === 'confirmation' ? 'review' : 'read',
      verb: step.status === 'unknown' ? label('原步骤结果待核对', 'Step result awaiting verification') : step.status === 'pending' ? label('步骤待执行', 'Step pending')
        : step.kind === 'model' ? label('模型步骤', 'Model step') : step.kind === 'confirmation' ? label('原确认步骤', 'Confirmation step') : label('原业务步骤', 'Business step'),
      doneVerb: step.status === 'failed' ? label('步骤失败', 'Failed step') : step.status === 'cancelled' ? label('步骤已取消', 'Cancelled step') : label('步骤已完成', 'Completed step'),
      target: `${step.sequence} · ${step.stepId}`, text: step.status,
      status: step.status === 'succeeded' ? 'done' : step.status === 'failed' || step.status === 'cancelled' ? 'rejected' : step.status })) };
}

export function nativeResultText(frame: NativeFrame, label: NativeLabel = defaultLabel): string {
  if (frame.admissionRejection) return label('原请求已因模型选择失效被拒绝。请刷新模型列表并明确选择；本次未创建任务，输入仍保留。',
    'The original admission was rejected because its model selection changed. Refresh and choose explicitly; this admission created no task.');
  if (frame.turn && 'creation' in frame.turn) return label('原请求已永久关闭，未创建任务。',
    'The original request was permanently closed without creating a task.');
  if (frame.taskRead) return label('任务状态当前无法核实，旧材料已撤下。请重新读取原对话；没有重新执行任务。',
    'The task could not be verified and its old material was withdrawn. Read the original conversation again; no work was restarted.');
  if (frame.resultRead === 'refresh_required') return label('任务已有新进展，正在重新核对成果。', 'The task has changed. Its results are being verified again.');
  if (frame.resultRead === 'unavailable') return label('模型结果暂不可读取，旧答案已撤下。可在右侧核对原任务和业务结果，或再次读取模型结果。',
    'The model result could not be read and its previous answer was withdrawn. Check the original task and business receipts, or read the model result again.');
  const result = frame.result;
  if (result?.status === 'observed' && result.result.status === 'available' && result.result.text) return result.result.text.value;
  if (result?.status === 'material_erased') return label('原输入已按保留规则清理，可从原任务核对收据。', 'The original input expired under the retention policy. Check the receipt on the original task.');
  if (result?.status === 'observed' && result.result.status === 'stale') return label('事实已变化，请回原业务页面核对。', 'The facts have changed. Check the original business page.');
  if (result?.status === 'observed' && result.result.status === 'failed') return label('原任务失败，请核对原任务记录。', 'The original task failed. Check its record.');
  if (frame.taskRead) return label('当前无法核实原任务状态，请重新读取原对话。', 'The original task status is unavailable. Read the original conversation again.');
  if (frame.snapshot?.status === 'waiting_input') return label('原任务等待补充，请查看成果区的待处理事项。', 'The original task requires input. Review the pending item in the workspace.');
  if (frame.snapshot?.status === 'waiting_confirmation') return label('原任务等待确认，请在成果区核对审批材料。', 'The original task requires confirmation. Check the review material in the workspace.');
  if (frame.snapshot?.status === 'waiting_external') return label('原任务正在等待外部结果，可查看原任务记录。', 'The original task is waiting for an external result. Its activity is available to review.');
  if (frame.resultRead === 'unavailable') return label('当前无法读取原模型结果，可独立核对原任务和业务收据。', 'The original model result is unavailable. Check the original task and business receipts independently.');
  if (result?.status === 'no_task_observed') return label('已读取原受理记录，尚未观察到任务关联。', 'The original admission was read. No linked task has been observed yet.');
  if (result?.status === 'no_unique_result') return label('该轮次没有唯一可定位的原模型结果，可从成果区核对已登记的材料。', 'This turn has no uniquely identifiable model result. Check the registered material in the workspace.');
  return label('原结果待核对，请读取原结果。需要补充条件或业务确认时，请在右侧原任务入口办理。', 'Check the original result. Use the original task to add information or confirm an action.');
}

/** A result label uses only its original safe Gateway projection. The current
 * composer choice is never evidence of which model produced an old reply. */
export function nativeResultModel(frame: NativeFrame, label: NativeLabel = defaultLabel) {
  const model = frame.result?.status === 'observed' ? frame.result.result.model : undefined;
  if (!model || model.state !== 'observed') return { id: 'original-model-unavailable',
    name: label('原调用信息未提供', 'Original model information unavailable') };
  return { id: `original-model:${model.invocationId}`,
    name: model.serviceMode === 'tenant_managed' ? model.model : label('平台托管，具体模型名未提供', 'Platform managed, model name not disclosed'),
    note: model.evidence === 'mock' ? label('模拟记录 · 无真实调用证明', 'Mock record · not evidence of a live call')
      : label('来自原调用记录', 'From the original call record') };
}
