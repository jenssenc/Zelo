/** One browser reader for an admitted Task. Only a confirmed command writes,
 * and only its original operation locator survives an unanswered request. */
import { isAiTaskGuiControlValue, type AiTaskGuiBusinessObjectAck, type AiTaskGuiControlFailureCode,
  type AiTaskGuiControlObservation, type AiTaskGuiControlOperationQuery, type AiTaskGuiControlReceipt } from '@rental-os/platform-contracts/ai-task-control-fence';
import type { AiTaskGuiControlApi, ExplicitTaskGuiControlCommand } from '../api/aiTaskGuiControl';
import { conversationReadAccessDenied } from './conversation-read-errors';

export type TaskGuiControlAction = 'human_takeover' | 'pause' | 'resume';
type Pending = AiTaskGuiControlOperationQuery | 'unreadable' | null;
type Operation = 'observe' | 'read' | 'command' | 'operation';
type Feedback = AiTaskGuiControlFailureCode | 'unavailable' | 'unknown' | 'recorded' | 'status_pending' | null;
export type TaskGuiControlView = Readonly<{
  observation: AiTaskGuiControlObservation | null; taskBasis: string | null;
  pending: Pending; busy: Exclude<Operation, 'observe'> | null; feedback: Feedback;
}>;
export const emptyTaskGuiControlView: TaskGuiControlView = Object.freeze({ observation: null, taskBasis: null, pending: null, busy: null, feedback: null });
const reasonDrafts = new WeakMap<AbortSignal, { owner: symbol; value: string }>();
const clearReasonDraft = (event: Event) => {
  if (event.target instanceof AbortSignal) reasonDrafts.delete(event.target);
};

const acknowledgement = ({ coreId, resourceType, resourceId, revision, stateHash }: AiTaskGuiBusinessObjectAck): AiTaskGuiBusinessObjectAck =>
  ({ coreId, resourceType, resourceId, revision, stateHash });

function observationBasis(observation: AiTaskGuiControlObservation) {
  const { fence } = observation;
  return JSON.stringify([observation.state, fence.taskId, fence.controlState, fence.controlRevision, fence.fencingToken,
    fence.activeOwnerSubjectId, fence.lastControlOperationId, fence.lastControlReason, fence.newDispatchPermitted,
    fence.observedBusinessObjects.map(item => JSON.stringify(acknowledgement(item))).sort(),
    [...fence.inFlightUnknownKeys].sort(), [...observation.allowedActions].sort()]);
}

export function canChangeTaskGuiControl(observation: AiTaskGuiControlObservation | null, action: TaskGuiControlAction) {
  if (!observation?.allowedActions.includes(action)) return false;
  const { fence } = observation;
  return action === 'resume' ? observation.state === 'observed' && fence.controlRevision > 0
    && (fence.controlState === 'paused' || fence.controlState === 'taken_over_by_human') && fence.inFlightUnknownKeys.length === 0
    : fence.controlState !== 'cancelled';
}

export class TaskGuiControlSession {
  private state = emptyTaskGuiControlView;
  private flight: { controller: AbortController; kind: Operation; taskBasis: string } | null = null;
  private readonly listeners = new Set<() => void>();
  private mounted = false;
  private requestSequence = 0;
  private lastFence: AiTaskGuiControlObservation | null = null;
  private readonly draftOwner = Symbol();

  constructor(readonly taskId: string, private readonly api: AiTaskGuiControlApi, private readonly sessionSignal: AbortSignal,
    private readonly currentTaskBasis: () => string | null, private readonly key: string, private readonly draftSignal: AbortSignal) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  activate() { this.mounted = true; this.publish({ pending: this.pending() }); }
  private reasonDraft() {
    const draft = reasonDrafts.get(this.draftSignal);
    if (!this.draftSignal.aborted && draft?.owner === this.draftOwner) return draft;
  }
  readReason() { return this.reasonDraft()?.value ?? ''; }
  writeReason(value: string): boolean {
    const draft = this.reasonDraft();
    if (!draft || !this.active() || this.state.feedback === 'AI_ACCESS_DENIED') return false;
    draft.value = value;
    return true;
  }
  dispose() { this.mounted = false; this.suspend(); }
  suspend() {
    this.flight?.controller.abort(); this.flight = null;
    this.publish({ observation: null, taskBasis: null, busy: null, feedback: null });
  }
  stopObservingDispatch() {
    // An automatic read from an ended Task observation window cannot restore
    // dispatch. An explicit read or the receipt for a sent command can finish.
    if (this.flight?.kind === 'observe') { this.flight.controller.abort(); this.flight = null; }
    const fence = this.state.observation?.fence;
    if (fence?.controlState === 'active' && fence.newDispatchPermitted)
      this.publish({ observation: null, taskBasis: null });
  }
  private taskBasis = () => this.mounted && !document.hidden && !this.sessionSignal.aborted && !this.draftSignal.aborted
    ? this.currentTaskBasis() : null;
  active = () => this.taskBasis() !== null;
  permitsNewDispatch = () => this.state.pending === null && !this.state.busy
    && this.state.observation?.fence.controlState === 'active' && this.state.observation.fence.newDispatchPermitted
    && this.state.taskBasis !== null && this.state.taskBasis === this.taskBasis();

  private publish(patch: Partial<TaskGuiControlView>) {
    this.state = Object.freeze({ ...this.state, ...patch }); this.listeners.forEach(listener => listener());
  }
  private pending(): Pending {
    try {
      const raw = sessionStorage.getItem(this.key);
      if (raw === null) return null;
      if (raw.length > 512) return 'unreadable';
      const value: unknown = JSON.parse(raw);
      return isAiTaskGuiControlValue('AiTaskGuiControlOperationQuery', value) && value.taskId === this.taskId ? value : 'unreadable';
    } catch { return 'unreadable'; }
  }

  private accept(observation: AiTaskGuiControlObservation, taskBasis: string) {
    const previous = this.lastFence;
    if (previous?.state === 'observed' && (observation.state !== 'observed'
      || observation.fence.controlRevision < previous.fence.controlRevision
      || observation.fence.fencingToken < previous.fence.fencingToken)) throw Error('AI_REVISION_CONFLICT');
    this.lastFence = observation;
    const draft = reasonDrafts.get(this.draftSignal);
    if (draft?.owner !== this.draftOwner) {
      if (!draft) this.draftSignal.addEventListener('abort', clearReasonDraft, { once: true });
      reasonDrafts.set(this.draftSignal, { owner: this.draftOwner, value: draft?.value ?? '' });
    }
    const unchanged = this.state.observation && observationBasis(this.state.observation) === observationBasis(observation);
    if (unchanged && this.state.taskBasis === taskBasis) return;
    this.publish({ observation: unchanged ? this.state.observation : observation, taskBasis });
  }

  private async readFence(signal: AbortSignal, check: () => void) {
    const taskBasis = this.taskBasis();
    if (taskBasis === null) throw Error('AI_SCOPE_CHANGED');
    const observation = await this.api.read(this.taskId, signal); check();
    if (this.taskBasis() !== taskBasis) throw Error('AI_REVISION_CONFLICT');
    this.accept(observation, taskBasis);
    return observation;
  }

  private async run(kind: Operation, work: (signal: AbortSignal, check: () => void) => Promise<void>) {
    const taskBasis = this.taskBasis();
    if (taskBasis === null) throw Error('AI_SCOPE_CHANGED');
    if (this.flight && this.flight.kind !== 'observe') throw Error('AI_BUSY');
    this.flight?.controller.abort();
    const draftAtStart = reasonDrafts.get(this.draftSignal);
    const sequence = ++this.requestSequence;
    const flight = { controller: new AbortController(), kind, taskBasis }; this.flight = flight;
    const signal = AbortSignal.any([flight.controller.signal, this.sessionSignal]);
    const valid = () => this.flight === flight && !signal.aborted && this.active();
    const check = () => { if (!valid()) throw Error('AI_SCOPE_CHANGED'); };
    if (kind !== 'observe') this.publish({ busy: kind, feedback: null });
    try { await work(signal, check); }
    catch (failure) {
      if (!this.sessionSignal.aborted && sequence === this.requestSequence && conversationReadAccessDenied(failure, false)) {
        // A late refusal can withdraw the parked reason. A later authorized
        // read takes ownership before it can restore or change that reason.
        const draft = reasonDrafts.get(this.draftSignal);
        if (draft && (draft === draftAtStart || draft.owner === this.draftOwner)) draft.value = '';
        if (this.mounted) this.publish({ pending: this.pending(), observation: null, taskBasis: null, feedback: 'AI_ACCESS_DENIED' });
      } else if (valid() && (kind === 'observe' || !this.state.feedback)) {
        const pending = this.pending();
        this.publish({ pending, observation: null, taskBasis: null, feedback: pending ? 'unknown' : 'unavailable' });
      }
      throw failure;
    } finally {
      if (this.flight === flight) { this.flight = null; if (kind !== 'observe') this.publish({ busy: null }); }
    }
  }

  private readCurrent(kind: 'read' | 'observe') {
    return this.run(kind, async (signal, check) => {
      await this.readFence(signal, check);
      if (this.state.feedback === 'unavailable' || this.state.feedback === 'status_pending' || this.state.feedback === 'AI_ACCESS_DENIED')
        this.publish({ feedback: null });
    });
  }
  read = () => this.readCurrent('read');
  observe = () => {
    const taskBasis = this.taskBasis(), pendingRead = this.flight;
    if (taskBasis !== null && (!pendingRead || pendingRead.kind === 'observe' && pendingRead.taskBasis !== taskBasis))
      void this.readCurrent('observe').catch(() => undefined);
  };

  private async settle(value: AiTaskGuiControlReceipt, marker: AiTaskGuiControlOperationQuery,
    signal: AbortSignal, check: () => void, displayCurrent: () => boolean) {
    check();
    if (value.state === 'not_observed') {
      this.publish({ observation: null, taskBasis: null, feedback: 'unknown' });
      throw Error('AI_RESULT_UNKNOWN');
    }
    if (sessionStorage.getItem(this.key) !== JSON.stringify(marker)) throw Error('AI_RESULT_UNKNOWN');
    sessionStorage.removeItem(this.key);
    if (this.pending() !== null) throw Error('AI_RESULT_UNKNOWN');
    this.publish({ pending: null, observation: null, taskBasis: null, feedback: value.state === 'rejected' ? value.code : 'recorded' });
    if (value.state === 'rejected') throw Error(value.code);
    if (!displayCurrent()) return;
    try { await this.readFence(signal, check); }
    catch (failure) {
      if (conversationReadAccessDenied(failure, false)) throw failure;
      if (!signal.aborted && this.active()) this.publish({ observation: null, taskBasis: null, feedback: 'status_pending' });
    }
  }

  command = (action: TaskGuiControlAction, reviewed: AiTaskGuiControlObservation, reason: string,
    displayCurrent: () => boolean, stillReviewed: () => boolean) =>
    this.run('command', async (signal, check) => {
      if (!displayCurrent() || !stillReviewed() || this.state.observation !== reviewed || this.state.taskBasis !== this.taskBasis()
        || this.pending() || !canChangeTaskGuiControl(reviewed, action))
        throw Error('AI_SCOPE_CHANGED');
      const fresh = await this.readFence(signal, check);
      if (!displayCurrent() || !stillReviewed() || observationBasis(fresh) !== observationBasis(reviewed) || !canChangeTaskGuiControl(fresh, action)) {
        this.publish({ feedback: 'AI_REVISION_CONFLICT' }); throw Error('AI_REVISION_CONFLICT');
      }
      const marker = { taskId: this.taskId, operationId: crypto.randomUUID() };
      const input: ExplicitTaskGuiControlCommand = action === 'resume'
        ? { ...marker, action, expectedControlRevision: fresh.fence.controlRevision,
          acknowledgedBusinessObjects: fresh.fence.observedBusinessObjects.map(acknowledgement), remainingUnknownKeys: [] }
        : { ...marker, action, expectedControlRevision: fresh.state === 'default_active' ? 0 : fresh.fence.controlRevision, reason: reason.trim() };
      if (!isAiTaskGuiControlValue('AiTaskGuiControlCommand', input) || this.pending()) throw Error('AI_SCOPE_CHANGED');
      const saved = JSON.stringify(marker);
      sessionStorage.setItem(this.key, saved);
      if (sessionStorage.getItem(this.key) !== saved) throw Error('AI_RESULT_UNKNOWN');
      this.publish({ pending: marker, observation: null, taskBasis: null });
      const value = await this.api.command(input, signal);
      await this.settle(value, marker, signal, check, displayCurrent);
    });

  readOperation = (displayCurrent: () => boolean) => this.run('operation', async (signal, check) => {
    const marker = this.pending();
    if (!marker || marker === 'unreadable' || !displayCurrent()) throw Error('AI_SCOPE_CHANGED');
    const value = await this.api.operation(marker, signal);
    await this.settle(value, marker, signal, check, displayCurrent);
  });
}
