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
  observation: AiTaskGuiControlObservation | null; pending: Pending; busy: Exclude<Operation, 'observe'> | null; feedback: Feedback;
}>;
export const emptyTaskGuiControlView: TaskGuiControlView = Object.freeze({ observation: null, pending: null, busy: null, feedback: null });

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
  private flight: { controller: AbortController; kind: Operation } | null = null;
  private readonly listeners = new Set<() => void>();
  private mounted = false;
  private lastFence: AiTaskGuiControlObservation | null = null;

  constructor(readonly taskId: string, private readonly api: AiTaskGuiControlApi, private readonly sessionSignal: AbortSignal,
    private readonly current: () => boolean, private readonly key: string) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  activate() { this.mounted = true; this.publish({ pending: this.pending() }); }
  dispose() { this.mounted = false; this.suspend(); }
  suspend() {
    this.flight?.controller.abort(); this.flight = null;
    this.publish({ observation: null, busy: null, feedback: null });
  }
  active = () => this.mounted && !document.hidden && !this.sessionSignal.aborted && this.current();
  permitsNewDispatch = () => this.active() && this.state.pending === null && !this.state.busy
    && this.state.observation?.fence.controlState === 'active' && this.state.observation.fence.newDispatchPermitted;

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

  private accept(observation: AiTaskGuiControlObservation) {
    const previous = this.lastFence;
    if (previous?.state === 'observed' && (observation.state !== 'observed'
      || observation.fence.controlRevision < previous.fence.controlRevision
      || observation.fence.fencingToken < previous.fence.fencingToken)) throw Error('AI_REVISION_CONFLICT');
    this.lastFence = observation;
    if (this.state.observation && observationBasis(this.state.observation) === observationBasis(observation)) return;
    this.publish({ observation });
  }

  private async run(kind: Operation, work: (signal: AbortSignal, check: () => void) => Promise<void>, outer?: AbortSignal) {
    if (!this.active() || outer?.aborted) throw Error('AI_SCOPE_CHANGED');
    if (this.flight && this.flight.kind !== 'observe') throw Error('AI_BUSY');
    this.flight?.controller.abort();
    const flight = { controller: new AbortController(), kind }; this.flight = flight;
    const signal = AbortSignal.any(outer ? [flight.controller.signal, this.sessionSignal, outer] : [flight.controller.signal, this.sessionSignal]);
    const valid = () => this.flight === flight && !signal.aborted && this.active();
    const check = () => { if (!valid()) throw Error('AI_SCOPE_CHANGED'); };
    if (kind !== 'observe') this.publish({ busy: kind, feedback: null });
    try { await work(signal, check); }
    catch (failure) {
      if (this.mounted && !this.sessionSignal.aborted && conversationReadAccessDenied(failure, false)) {
        // The same task's explicit refusal still applies after a pane closes
        // or a control receipt has already been recorded.
        this.publish({ pending: this.pending(), observation: null, feedback: 'AI_ACCESS_DENIED' });
      } else if (valid() && (kind === 'observe' || !this.state.feedback)) {
        const pending = this.pending();
        this.publish({ pending, observation: null, feedback: pending ? 'unknown' : 'unavailable' });
      }
      throw failure;
    } finally {
      if (this.flight === flight) { this.flight = null; if (kind !== 'observe') this.publish({ busy: null }); }
    }
  }

  private readCurrent(kind: 'read' | 'observe', outer?: AbortSignal) {
    return this.run(kind, async (signal, check) => {
      const observation = await this.api.read(this.taskId, signal); check();
      this.accept(observation);
      if (this.state.feedback === 'unavailable' || this.state.feedback === 'status_pending' || this.state.feedback === 'AI_ACCESS_DENIED')
        this.publish({ feedback: null });
    }, outer);
  }
  read = () => this.readCurrent('read');
  observe = (outer?: AbortSignal) => {
    if (this.active() && !this.flight && !outer?.aborted) void this.readCurrent('observe', outer).catch(() => undefined);
  };

  private async settle(value: AiTaskGuiControlReceipt, marker: AiTaskGuiControlOperationQuery,
    signal: AbortSignal, check: () => void, displayCurrent: () => boolean) {
    check();
    if (value.state === 'not_observed') {
      this.publish({ observation: null, feedback: 'unknown' });
      throw Error('AI_RESULT_UNKNOWN');
    }
    if (sessionStorage.getItem(this.key) !== JSON.stringify(marker)) throw Error('AI_RESULT_UNKNOWN');
    sessionStorage.removeItem(this.key);
    if (this.pending() !== null) throw Error('AI_RESULT_UNKNOWN');
    this.publish({ pending: null, observation: null, feedback: value.state === 'rejected' ? value.code : 'recorded' });
    if (value.state === 'rejected') throw Error(value.code);
    if (!displayCurrent()) return;
    try { const fresh = await this.api.read(this.taskId, signal); check(); this.accept(fresh); }
    catch (failure) {
      if (conversationReadAccessDenied(failure, false)) throw failure;
      if (!signal.aborted && this.active()) this.publish({ observation: null, feedback: 'status_pending' });
    }
  }

  command = (action: TaskGuiControlAction, reviewed: AiTaskGuiControlObservation, reason: string,
    displayCurrent: () => boolean, stillReviewed: () => boolean) =>
    this.run('command', async (signal, check) => {
      if (!displayCurrent() || !stillReviewed() || this.state.observation !== reviewed || this.pending() || !canChangeTaskGuiControl(reviewed, action))
        throw Error('AI_SCOPE_CHANGED');
      const fresh = await this.api.read(this.taskId, signal); check(); this.accept(fresh);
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
      this.publish({ pending: marker, observation: null });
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
