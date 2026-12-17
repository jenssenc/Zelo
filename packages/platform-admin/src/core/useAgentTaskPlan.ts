/** Disposable, current-authorized reads of original plans and verification.
 * Hosts own the source, scope and any conversation admission check. This hook
 * never creates a task, approves work or retries execution after a lost reply. */
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { AiTaskSnapshotDraft } from '@rental-os/platform-contracts/ai-task';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, isAiTaskPlanObservation, isAiTaskPlanRead,
  type AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { isAiTaskGoalVerification, type AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { isTransientRefreshError, useAdminRuntime, useAdminSession } from '../runtime';

export interface AgentTaskPlanSource {
  plans(taskId: string, signal: AbortSignal): Promise<AiTaskPlanObservationDraft>;
  verification?(taskId: string, signal: AbortSignal): Promise<AiTaskGoalVerificationDraft>;
}
type TaskBasis = AiTaskPlanObservationDraft['task'] & { steps?: Readonly<AiTaskSnapshotDraft['steps']> };
export interface AgentTaskPlanReadOptions {
  taskId: string;
  /** Change with Core/container, admission, source policy or full Task basis. */
  identity: string;
  /** Optional stable UI owner: change with Core/container, admission and source
   * policy, but not an ordinary Task watermark. Stores only run/section choices;
   * it never replaces identity, taskBasis or the original read authority. */
  presentationIdentity?: string;
  /** An optional revocable UI lifetime for keeping manual choices on remount. */
  presentationSignal?: AbortSignal;
  /** Keep this source stable until its authority or implementation changes. */
  source: AgentTaskPlanSource;
  current(): boolean;
  onAccessDenied(): void;
  /** The original Task watermark and, when available, its full Step projection. */
  taskBasis?: TaskBasis;
  beforeRead?(signal: AbortSignal): Promise<void>;
  /** Additional final source check after the original beforeRead fence. */
  afterRead?(signal: AbortSignal): Promise<void>;
  /** One read on entry/visible return; never polling or an execution command. */
  autoRead?: boolean;
}
const accessDenied = (error: unknown, readCurrent = true) => {
  const failure = error as { code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } } | null;
  return failure?.response?.status === 401 || failure?.response?.status === 403
    || [failure?.code, failure?.response?.data?.code].some(code => code === 'AI_ACCESS_DENIED' || code === 'AI_SCOPE_CHANGED')
    || failure?.message === 'AI_ACCESS_DENIED' || readCurrent && failure?.message === 'AI_SCOPE_CHANGED';
};
const basisKey = (value?: AiTaskPlanObservationDraft['task']) => value && JSON.stringify([
  value.taskId, value.revision, value.cursor, value.status, value.sceneCode, value.sceneVersion,
]);

function matchesRegisteredSteps(result: AiTaskPlanObservationDraft, steps: NonNullable<TaskBasis['steps']>) {
  if (result.status === 'limit_exceeded') return true;
  const byId = new Map(steps.map(step => [step.stepId, step]));
  const countByRun = new Map<string, number>(result.runs.map(run => [run.runId, 0]));
  for (const step of steps) {
    const count = countByRun.get(step.runId);
    if (count === undefined) return false;
    countByRun.set(step.runId, count + 1);
  }
  return result.runs.every(run => {
    if (run.plan.state !== 'observed') return true;
    const registrations = run.plan.steps.flatMap(step => step.registration.state === 'observed' ? [step.registration] : []);
    return registrations.length === countByRun.get(run.runId) && registrations.every(registration => {
      const step = byId.get(registration.stepId);
      // The Task read can omit result references for some kinds and states.
      return step?.runId === run.runId && step.sequence === registration.sequence && step.revision === registration.revision
        && step.status === registration.status && (step.resultId === undefined || step.resultId === registration.resultId);
    });
  });
}

export type AgentTaskPlanViewMode = 'workflow' | 'steps' | 'comparison';
type PlanSelection = { run: string; sections: string[]; mode: AgentTaskPlanViewMode };
const retainedPlanSelections = new WeakMap<AbortSignal, Map<string, PlanSelection>>();

function rememberPlanSelection(signal: AbortSignal, key: string, selection: PlanSelection) {
  if (signal.aborted) return;
  let values = retainedPlanSelections.get(signal);
  if (!values) {
    values = new Map();
    retainedPlanSelections.set(signal, values);
    signal.addEventListener('abort', () => retainedPlanSelections.delete(signal), { once: true });
  }
  values.delete(key);
  values.set(key, { ...selection, sections: [...selection.sections] });
  const oldest = values.keys().next();
  if (values.size > 32 && !oldest.done) values.delete(oldest.value);
}

export function useAgentTaskPlan(options: AgentTaskPlanReadOptions) {
  const { taskId, identity, presentationIdentity = identity, presentationSignal, source, taskBasis, autoRead = false } = options;
  const runtime = useAdminRuntime(), session = useAdminSession(), epoch = runtime.currentSessionEpoch();
  const sessionKey = JSON.stringify([session.sessionVerified, session.tenant?.tenantId, session.user, epoch]);
  const taskKey = basisKey(taskBasis), key = JSON.stringify([identity, taskId, taskKey, sessionKey]);
  const owner = useMemo(() => ({ key, runtime, source }), [key, runtime, source]);
  const selectionKey = JSON.stringify([presentationIdentity, taskId, sessionKey]);
  const selectionOwner = useMemo(() => ({ key: selectionKey, runtime, source, presentationSignal }), [selectionKey, runtime, source, presentationSignal]);
  type View = { owner: typeof owner; result: AiTaskPlanObservationDraft | null; verification: AiTaskGoalVerificationDraft | null;
    busy: boolean; error: boolean; verificationFailed: boolean };
  const empty = (): View => ({ owner, result: null, verification: null, busy: false, error: false, verificationFailed: false });
  const [view, setView] = useState<View>(empty);
  type Selection = PlanSelection & { owner: typeof selectionOwner };
  const emptySelection = (): Selection => ({ owner: selectionOwner, run: '', sections: [], mode: 'workflow' });
  const restoreSelection = (): Selection => {
    const preference = presentationSignal && !presentationSignal.aborted
      ? retainedPlanSelections.get(presentationSignal)?.get(selectionKey) : undefined;
    return preference ? { ...preference, owner: selectionOwner } : emptySelection();
  };
  const [selection, setSelection] = useState<Selection>(restoreSelection);
  const latestSelection = useRef(selection);
  const replaceSelection = (next: Selection) => { latestSelection.current = next; setSelection(next); };
  const forgetSelection = () => {
    if (presentationSignal) retainedPlanSelections.get(presentationSignal)?.delete(selectionKey);
    replaceSelection(emptySelection());
  };
  const [visibilityRevision, visibleAgain] = useReducer(value => value + 1, 0);
  const scope = useRef({ owner, selectionOwner, options }); scope.current = { owner, selectionOwner, options };
  const mounted = useRef(false), generation = useRef(0), flight = useRef<AbortController | null>(null);
  const deniedOwner = useRef<typeof selectionOwner | null>(null);
  const sameSession = () => {
    const now = runtime.getSession();
    return !runtime.currentSessionSignal().aborted && runtime.currentSessionEpoch() === epoch
      && now.sessionVerified && !!now.tenant?.tenantId && !!now.user && !now.user.isSaasAdmin
      && sessionKey === JSON.stringify([now.sessionVerified, now.tenant.tenantId, now.user, epoch]);
  };
  const permitted = () => {
    try {
      return scope.current.owner === owner && deniedOwner.current !== selectionOwner && !presentationSignal?.aborted && !document.hidden
        && sameSession() && scope.current.options.current();
    } catch { return false; }
  };
  const abortRead = () => { generation.current++; flight.current?.abort(); flight.current = null; };
  useLayoutEffect(() => {
    replaceSelection(restoreSelection());
    presentationSignal?.addEventListener('abort', forgetSelection);
    return () => presentationSignal?.removeEventListener('abort', forgetSelection);
  }, [selectionOwner]);
  useEffect(() => {
    const clear = () => { abortRead(); setView(empty()); };
    // A new read watermark retracts all material, while the user's choice of
    // an original run/section survives in its independently scoped UI state.
    clear(); mounted.current = true;
    const revoke = () => { clear(); forgetSelection(); };
    const signal = runtime.currentSessionSignal();
    const unsubscribe = runtime.subscribe(() => { if (!sameSession()) revoke(); else if (!permitted()) clear(); });
    const visibility = () => { clear(); if (!document.hidden) visibleAgain(); };
    document.addEventListener('visibilitychange', visibility); signal.addEventListener('abort', revoke);
    return () => {
      mounted.current = false; abortRead();
      unsubscribe(); document.removeEventListener('visibilitychange', visibility); signal.removeEventListener('abort', revoke);
    };
  }, [owner]);
  const read = async (verify = false) => {
    if (!mounted.current || flight.current || !permitted()) throw Error('AI_SCOPE_CHANGED');
    if (verify && !source.verification) throw Error('AI_RESOURCE_UNAVAILABLE');
    const controller = new AbortController(), token = ++generation.current;
    const signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]); flight.current = controller;
    setView({ ...empty(), busy: true });
    const active = () => mounted.current && token === generation.current && flight.current === controller && !signal.aborted && permitted();
    const check = () => { if (!active()) throw Error('AI_SCOPE_CHANGED'); };
    let verificationFailure: unknown;
    try {
      if (!isAiTaskPlanRead({ taskId })) throw Error('AI_RESOURCE_UNAVAILABLE');
      await scope.current.options.beforeRead?.(signal); check();
      let verification: AiTaskGoalVerificationDraft | null = null;
      if (verify) {
        try {
          verification = structuredClone(await source.verification!(taskId, signal)); check();
          if (!isAiTaskGoalVerification(verification, taskId)) throw Error('AI_RESOURCE_UNAVAILABLE');
        } catch (error) {
          check();
          // Only a transient verification failure permits an independent fresh
          // plan read. Denial, invalid material and revision conflict retract all.
          if (accessDenied(error) || !isTransientRefreshError(error)) throw error;
          verificationFailure = error; verification = null;
        }
      }
      const result = verification?.plans ?? structuredClone(await source.plans(taskId, signal)); check();
      if (!isAiTaskPlanObservation(result, taskId)
        || new TextEncoder().encode(JSON.stringify(result)).length > AI_TASK_PLAN_OBSERVATION_LIMITS.bytes) throw Error('AI_RESOURCE_UNAVAILABLE');
      if ((taskKey && basisKey(result.task) !== taskKey)
        || (taskBasis?.steps && !matchesRegisteredSteps(result, taskBasis.steps))) throw Error('AI_REVISION_CONFLICT');
      const latest = scope.current.options;
      await latest.beforeRead?.(signal); check();
      if (latest.afterRead) { await latest.afterRead(signal); check(); }
      setView({ owner, result, verification, busy: false, error: false, verificationFailed: verificationFailure !== undefined });
    } catch (error) {
      const reading = active();
      // A refusal still belongs to the same plan owner after closing the pane
      // or observing a new Task revision. A local cancellation grants no such proof.
      if (mounted.current && scope.current.selectionOwner === selectionOwner && sameSession() && accessDenied(error, reading)) {
        deniedOwner.current = selectionOwner;
        abortRead(); setView(empty()); forgetSelection(); scope.current.options.onAccessDenied();
      } else if (reading) setView({ ...empty(), error: true });
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
    // The plan can remain useful while the explicit verification action reports
    // its actual failure. A partial read must not flash a successful check.
    if (verificationFailure !== undefined) throw verificationFailure;
  };
  const latestRead = useRef(read); latestRead.current = read;
  const allowed = permitted();
  useEffect(() => {
    if (!autoRead || !allowed) return;
    const frame = requestAnimationFrame(() => {
      if (mounted.current && permitted() && !flight.current) void latestRead.current().catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [owner, autoRead, allowed, visibilityRevision]);
  useEffect(() => {
    if (allowed) return;
    abortRead(); setView(empty());
  }, [allowed, owner]);
  const { run: selectedRun, sections, mode } = selection.owner === selectionOwner ? selection : emptySelection();
  const select = (update: Partial<PlanSelection>) => {
    if (!permitted() || scope.current.selectionOwner !== selectionOwner) return;
    const current = latestSelection.current;
    const next = { ...(current.owner === selectionOwner ? current : restoreSelection()), ...update };
    replaceSelection(next);
    if (presentationSignal) {
      const { run, sections, mode } = next;
      rememberPlanSelection(presentationSignal, selectionKey, { run, sections, mode });
    }
  };
  return { allowed, permitted, view: allowed && view.owner === owner ? view : empty(), read,
    selectedRun, setSelectedRun: (run: string) => select({ run }), sections, setSections: (next: string[]) => select({ sections: next }),
    mode, setMode: (next: AgentTaskPlanViewMode) => select({ mode: next }) };
}
