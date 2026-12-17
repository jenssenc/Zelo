/** Task-center detail consumer: bounded events discover default result
 * references. An exact selection uses the original Task and result readers;
 * each server reader owns its authorization. No execution or raw fallback. */
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT,
  type AiTaskSnapshotDraft, type AiTaskEventPageDraft, type AiTaskEventResetDraft,
  type AiTaskModelObservationDraft } from "@rental-os/shared/ai-admin";
import { isAiGatewayModelObservation } from '@rental-os/platform-contracts/ai-gateway';

type Reads = {
  snapshot(taskId: string, signal: AbortSignal): Promise<AiTaskSnapshotDraft>;
  events(taskId: string, after: string, signal: AbortSignal): Promise<AiTaskEventPageDraft | AiTaskEventResetDraft>;
  result(taskId: string, resultId: string, signal: AbortSignal): Promise<AiTaskModelObservationDraft>;
};
export type TaskCenterReadIssue = 'not_granted' | 'unavailable' | 'unknown';
export type TaskCenterModelResultReference = Readonly<{ runId: string; stepId: string; resultId: string }>;
type TaskCenterResultReadIssue = TaskCenterReadIssue | 'not_retained';
type OptionalSourceFailure = (source: 'events' | 'result', error: unknown) => TaskCenterReadIssue | undefined;
const cursor = (value: unknown): value is string => typeof value === "string" && /^(0|[1-9][0-9]{0,19})$/u.test(value);
const invalid = () => Error("AI_RESOURCE_UNAVAILABLE");
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const revision = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0 && (value as number) <= 4294967295;
/** Existing task-center observation limits, shared by its opt-in follower and
 * the active conversation. These bound reads, never Task or model resources. */
export const TASK_CENTER_FOLLOW_LIMITS = Object.freeze({ intervalMs: 3000, durationMs: 600000, maxReads: 200, requestMs: 6000 });
export const taskCenterSnapshotTerminal = (value: AiTaskSnapshotDraft) =>
  ['succeeded', 'partially_succeeded', 'cancelled', 'failed'].includes(value.status);

/** Shared validation for manual detail reads and the opt-in snapshot follower. */
export function validateTaskCenterSnapshot(value: AiTaskSnapshotDraft, taskId: string) {
  if (!value || value.contractVersion !== AI_TASK_DRAFT_VERSION || value.taskId !== taskId || !identifier(value.taskId)
    || !AI_TASK_STATUSES_DRAFT.includes(value.status) || !revision(value.revision)
    || !identifier(value.sceneCode) || !identifier(value.sceneVersion)
    || !cursor(value.cursor) || BigInt(value.cursor) > 18446744073709551615n || !Array.isArray(value.steps) || value.steps.length > 1000
    || new Set(value.steps.map(step => step?.stepId)).size !== value.steps.length
    || new Set(value.steps.map(step => JSON.stringify([step?.runId, step?.sequence]))).size !== value.steps.length
    || value.steps.some(step => !step || !identifier(step.stepId) || !identifier(step.runId) || !revision(step.sequence) || !revision(step.revision)
      || !AI_STEP_STATUSES_DRAFT.includes(step.status) || step.kind !== undefined && !['model', 'confirmation'].includes(step.kind)
      || step.resultId !== undefined && !identifier(step.resultId))) throw invalid();
  return value;
}

const modelResultScenes = new Set(['order_explanation', 'opening_diagnosis', 'quote_clarification']);
export const taskCenterSupportsModelResults = (sceneCode: string) => modelResultScenes.has(sceneCode);

/** Only unique result keys on retained model steps can be opened precisely. */
export function taskCenterModelResults(snapshot: AiTaskSnapshotDraft): (TaskCenterModelResultReference & { sequence: number })[] {
  if (!taskCenterSupportsModelResults(snapshot.sceneCode)) return [];
  const counts = new Map<string, number>();
  for (const { resultId } of snapshot.steps) {
    if (resultId) counts.set(resultId, (counts.get(resultId) ?? 0) + 1);
  }
  return snapshot.steps.flatMap(({ kind, status, resultId, runId, stepId, sequence }) =>
    kind === 'model' && (status === 'succeeded' || status === 'failed') && resultId && counts.get(resultId) === 1
      ? [{ runId, stepId, resultId, sequence }] : []);
}

/** Stable persisted projection, independent of JSON property and row order. */
export function taskCenterSnapshotKey(snapshot: AiTaskSnapshotDraft): string {
  return JSON.stringify([snapshot.taskId, snapshot.revision, snapshot.cursor, snapshot.status, snapshot.sceneCode, snapshot.sceneVersion,
    snapshot.createdAt, snapshot.updatedAt, snapshot.cancelRequestedAt,
    [...snapshot.steps].sort((left, right) => left.stepId.localeCompare(right.stepId)).map(step =>
      [step.stepId, step.runId, step.sequence, step.revision, step.status, step.kind ?? null, step.resultId ?? null])]);
}

/** Older watermarks or a changed projection at the same watermark cannot
 * replace current material. This is observation validation, not a state machine. */
export function validateTaskCenterSnapshotProgress(value: AiTaskSnapshotDraft, previous?: AiTaskSnapshotDraft | null): AiTaskSnapshotDraft {
  const next = validateTaskCenterSnapshot(value, value?.taskId);
  if (!previous) return next;
  validateTaskCenterSnapshot(previous, next.taskId);
  if (next.sceneCode !== previous.sceneCode || next.sceneVersion !== previous.sceneVersion || next.createdAt !== previous.createdAt
    || next.revision < previous.revision || BigInt(next.cursor) < BigInt(previous.cursor)
    || next.revision === previous.revision && next.cursor === previous.cursor && taskCenterSnapshotKey(next) !== taskCenterSnapshotKey(previous))
    throw Error('AI_REVISION_CONFLICT');
  const prior = new Map(previous.steps.map(step => [step.stepId, step]));
  if (next.steps.some(step => {
    const before = prior.get(step.stepId);
    return before && (step.runId !== before.runId || step.sequence !== before.sequence || step.kind !== before.kind
      || step.revision < before.revision || step.revision === before.revision
        && (step.status !== before.status || step.resultId !== before.resultId));
  })) throw Error('AI_REVISION_CONFLICT');
  return next;
}

function matchesTaskModelResult(result: AiTaskModelObservationDraft, taskId: string, sceneCode: string, resultId: string, runId?: string) {
  return !(result.model !== undefined && (!isAiGatewayModelObservation(result.model) || result.model.state === 'observed'
    && (result.model.runId !== result.runId || result.status === 'available' && result.model.resultStatus !== 'completed'))
    || result.contractVersion !== AI_TASK_DRAFT_VERSION || result.taskId !== taskId || result.resultId !== resultId
    || runId !== undefined && result.runId !== runId
    || result.sceneCode !== sceneCode || !['available', 'stale', 'unknown', 'failed'].includes(result.status)
    || result.execution !== 'read_only_no_start_no_reconnect_side_effect' || result.businessExecution !== 'not_inferred_from_model_result'
    || !Array.isArray(result.sources) || result.sources.length > 9
    || result.sources.some(source => !source || !['order', 'knowledge'].includes(source.kind)
      || !Number.isInteger(source.index) || source.index < 0 || source.index > 4 || !/^[a-f0-9]{64}$/u.test(source.referenceHash))
    || new Set(result.sources.map(source => `${source.kind}:${source.index}`)).size !== result.sources.length
    || result.status !== 'available' && result.sources.length !== 0
    || result.status === 'available' && (!result.text || typeof result.text.value !== 'string'
      || result.text.value.length > 131072 || result.text.trust !== 'unverified_model_text_not_execution_evidence')
    || result.status !== 'available' && result.text !== null);
}

/** For a known locator the original endpoint verifies the exact retained step.
 * The caller observes the original Task metadata under its own permission. */
export async function readTaskCenterExactModelResult(reads: { resultForStep(taskId: string, reference: TaskCenterModelResultReference,
  signal: AbortSignal): Promise<AiTaskModelObservationDraft> }, task: Pick<AiTaskSnapshotDraft, 'taskId' | 'sceneCode'>,
  reference: TaskCenterModelResultReference, signal: AbortSignal, current: () => boolean) {
  if (!identifier(task.taskId) || !taskCenterSupportsModelResults(task.sceneCode)
    || !identifier(reference.runId) || !identifier(reference.stepId) || !identifier(reference.resultId)) throw invalid();
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  check();
  const result = await reads.resultForStep(task.taskId, reference, signal);
  check();
  if (!result || !matchesTaskModelResult(result, task.taskId, task.sceneCode, reference.resultId, reference.runId)) throw invalid();
  return result;
}

/** An independent history view may classify failures of its optional read
 * ports and select a retained model result from the current Task snapshot.
 * Omitted selection preserves first-page discovery and rejects invalid or
 * revoked events. An explicit selection never grants access or reads events
 * to discover a different result. */
export async function readTaskCenterDetail(reads: Reads, taskId: string, signal: AbortSignal, current: () => boolean,
  optionalFailure?: OptionalSourceFailure, requestedResult?: TaskCenterModelResultReference | string | null) {
  const check = () => { if (signal.aborted || !current()) throw Error("AI_SCOPE_CHANGED"); };
  const snapshot = async () => {
    check(); const value = await reads.snapshot(taskId, signal); check();
    return validateTaskCenterSnapshot(value, taskId);
  };
  const first = await snapshot();
  // A history selection is only a locator. Require one retained model Step in
  // this freshly authorized Task; never substitute the first-page result if
  // the selected reference disappeared or belongs to another Task/Run.
  const selected = requestedResult ? taskCenterModelResults(first).find(step => typeof requestedResult === 'string'
    ? step.resultId === requestedResult
    : step.resultId === requestedResult.resultId && step.runId === requestedResult.runId && step.stepId === requestedResult.stepId) : undefined;
  let events: Awaited<ReturnType<Reads['events']>> | undefined, eventIssue: TaskCenterReadIssue | undefined;
  if (requestedResult === undefined) {
    try { events = await reads.events(taskId, "0", signal); }
    catch (error) {
      check();
      eventIssue = optionalFailure?.('events', error);
      if (!eventIssue) throw error;
    }
  }
  check();
  let result: AiTaskModelObservationDraft | null = null;
  let resultId: string | undefined, resultRunId: string | undefined, resultIssue: TaskCenterResultReadIssue | undefined;
  let coverage: "reset_required" | "first_page_only" | "retained_events" | "not_requested" | undefined;
  if (requestedResult !== undefined) {
    coverage = "not_requested";
    resultId = selected?.resultId;
    resultRunId = selected?.runId;
    if (!selected) resultIssue = 'not_retained';
  } else if (!eventIssue) {
    if (!events || events.taskId !== taskId || events.contractVersion !== AI_TASK_DRAFT_VERSION) throw invalid();
    if ("status" in events) {
      if (events.status !== "reset_required") throw invalid();
      coverage = "reset_required";
    } else {
      coverage = events.hasMore ? "first_page_only" : "retained_events";
      if (!Array.isArray(events.events) || events.events.length > 50 || !cursor(events.nextCursor) || typeof events.hasMore !== "boolean") throw invalid();
      let previous = 0n;
      for (const event of events.events) {
        if (!event || event.taskId !== taskId || event.contractVersion !== AI_TASK_DRAFT_VERSION || !cursor(event.cursor)
          || BigInt(event.cursor) <= previous || BigInt(event.cursor) > BigInt(first.cursor)) throw invalid();
        if (event.type === "access.revoked") throw Error("AI_ACCESS_DENIED");
        previous = BigInt(event.cursor);
      }
      if (previous.toString() !== events.nextCursor) throw invalid();
      const output = events.events.filter(event => event.type === "task.output_ready").at(-1);
      if (output?.type === "task.output_ready") resultId = output.data.resultId;
    }
    // Existing completed tasks predate output-ready publication. A unique stored
    // model reference can still be reauthorized without backfilling events.
    const persisted = [...new Set(first.steps.flatMap(step => step.resultId ? [step.resultId] : []))];
    resultId ??= persisted.length === 1 ? persisted[0] : undefined;
  } else {
    // An unavailable event stream cannot choose a result. A unique model
    // reference with its run in the verified snapshot can be read independently.
    const references = first.steps.filter(step => step.kind === 'model' && step.resultId !== undefined);
    if (references.length && new Set(references.map(step => JSON.stringify([step.resultId, step.runId]))).size === 1) {
      resultId = references[0].resultId;
      resultRunId = references[0].runId;
    }
  }
  if (taskCenterSupportsModelResults(first.sceneCode) && resultId) {
    try {
      result = await reads.result(taskId, resultId, signal);
      if (!result) throw invalid();
    }
    catch (error) {
      check();
      const failure = error as { response?: { status?: number; data?: { code?: string } } } | null;
      if (failure?.response?.status === 404 && failure.response.data?.code === 'AI_RESOURCE_UNAVAILABLE') {
        if (selected) resultIssue = 'not_retained';
      } else {
        resultIssue = optionalFailure?.('result', error);
        if (!resultIssue) throw error;
      }
    }
    check();
    if (result && !matchesTaskModelResult(result, taskId, first.sceneCode, resultId, resultRunId)) {
      if (!selected) throw invalid();
      result = null;
      resultIssue = 'unavailable';
    }
  }
  const latest = await snapshot();
  if (taskCenterSnapshotKey(latest) !== taskCenterSnapshotKey(first)) throw Error("AI_REVISION_CONFLICT");
  // A step locator is an authorized snapshot fact even if its independent
  // body cannot be read. It carries no content or grant into a return route.
  const resultReference = selected ?? (result ? taskCenterModelResults(latest).find(reference =>
    reference.runId === result.runId && reference.resultId === result.resultId) : undefined);
  return { snapshot: latest, coverage, result, resultReference, eventIssue, resultIssue };
}
