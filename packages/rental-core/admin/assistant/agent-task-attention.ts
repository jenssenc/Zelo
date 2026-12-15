/** Adapts the owner's original TaskCenter observations to workbench locators.
 * Proposal and question bodies stay out of the returned page and its cache. */
import { AI_TASK_ATTENTION_PAGE_SIZE, bindAiTaskMetadataWindow, isAiTaskMetadataPage, isAiTaskMetadataQuery, projectAiTaskAttentionItem,
  projectAiTaskPreviewMetadata, type AiTaskAttentionItem, type AiTaskAttentionQuery, type AiTaskAttentionSource,
  type AiTaskMetadataQueryDraft, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import { isAiTaskInputContractDraft, type AiApprovalApplicationReferenceDraft, type AiTaskReviewQueryDraft } from '@rental-os/shared';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import { validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import type { createRentalAssistantContext } from './host';
import type { RentalTaskApprovalLocator } from '../task-center/task-approval-attention-location';
import type { RentalTaskInputLocator } from '../task-center/task-input-attention-location';

type Original = AiTaskAttentionItem['original'];
type Task = AiTaskAttentionItem['task'];
type Api = ReturnType<typeof createRentalAssistantContext>['aiTaskCenterApi'];
type Observation = { original: Original; basis?: string };
export type RentalTaskApprovalTarget = AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft };
type ApprovalObservation = Observation & { target: RentalTaskApprovalTarget };
type Observations = { items: Observation[]; incomplete?: boolean };
type Candidate = { task: Task; observations: Observations; recheck(): Promise<Observations> };
// A committed unknown Step increments the Task revision without changing its
// status. The runner's later pause can be interrupted; running is therefore a
// candidate only, never itself evidence of an exception or a handoff request.
const statuses: readonly AiTaskStatusDraft[] = ['running', 'waiting_input', 'waiting_confirmation', 'waiting_external',
  'cancel_requested', 'partially_succeeded', 'failed'];
const id = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,35}$/u.test(value);
const revision = (value: number) => Number.isSafeInteger(value) && value > 0 && value <= 4294967295;
const unavailable = () => Error('AI_RESOURCE_UNAVAILABLE');
const sameTask = (old: Task, now: Task) => old.taskId === now.taskId && old.revision === now.revision && old.status === now.status
  && old.sceneCode === now.sceneCode && old.sceneVersion === now.sceneVersion && old.updatedAt === now.updatedAt
  && old.createdAt === now.createdAt && old.cancelRequestedAt === now.cancelRequestedAt;
const observationKey = ({ original, basis }: Observation) =>
  JSON.stringify([original.kind, original.id, original.revision, original.expiresAt, basis]);
type FilteredAttentionRead = NonNullable<PlatformAgentTaskSource['readFilteredAttention']>;
const collectionKeys = new Set(['cursor', 'query', 'searchSceneCodes', 'sceneCode', 'status', 'createdFrom', 'createdBefore']);

async function observeInput(api: Api, task: Task, signal: AbortSignal, check: () => void): Promise<Observation | null> {
  // The original question has its own read policy; it needs no event access.
  check();
  const value = await api.input(task.taskId, signal);
  check();
  if (value?.taskId !== task.taskId || value.execution !== 'read_only_no_start_no_reconnect_side_effect') throw unavailable();
  if (value.input === null) return null;
  const input = value.input, expiration = Date.parse(input?.expiresAt ?? '');
  if (!input || !id(input.requestId) || !revision(input.revision) || input.revision >= 4294967295 || !Number.isFinite(expiration)
    || !isAiTaskInputContractDraft(input.contract)) throw unavailable();
  // The workbench binds this absolute expiry to the server-authored metadata
  // checkedAt. Comparing it with this browser's wall clock can hide a still
  // current request when the client clock is ahead.
  return { original: { kind: 'input', id: input.requestId, revision: input.revision,
    expiresAt: new Date(expiration).toISOString() } };
}

async function observeApproval(api: Api, task: Task, target: AiTaskReviewQueryDraft, signal: AbortSignal,
  check: () => void): Promise<ApprovalObservation | null> {
  check();
  const review = await api.review(target, signal);
  check();
  if (review?.taskId !== target.taskId || review.runId !== target.runId || review.stepId !== target.stepId || review.taskRevision !== task.revision
    || review.businessExecution !== 'not_attested' || !id(review.checkpointRef) || !['order', 'settings'].includes(review.kind)) throw unavailable();
  const proposal = review.review?.proposal;
  if (typeof proposal?.status !== 'string' || proposal.payload?.taskId !== task.taskId) throw unavailable();
  if (proposal.status !== 'pending_confirmation') return null;
  const { proposalId, revision: proposalRevision, expiresAt } = proposal.payload;
  const expiration = Math.min(Date.parse(expiresAt), review.kind === 'order' ? Date.parse(review.review.deterministic.quoteExpiresAt) : Infinity);
  if (!id(proposalId) || !revision(proposalRevision) || !Number.isFinite(expiration)
    || typeof proposal.payloadHash !== 'string' || !/^[a-f0-9]{64}$/u.test(proposal.payloadHash)) throw unavailable();
  // The checkpoint and reviewed payload stay private to this comparison.
  return { original: { kind: 'approval', id: proposalId, revision: proposalRevision,
    expiresAt: new Date(expiration).toISOString() }, basis: JSON.stringify([review.checkpointRef, review.kind, proposal.payloadHash]),
    target: { ...target, proposal: { contractVersion: proposal.payload.contractVersion, proposalId, proposalRevision,
      reviewedPayloadHash: proposal.payloadHash } } };
}

function originalAttentionRead(api: Api, locator: { subjectId: string; taskId: string }, signal: AbortSignal, current: () => boolean) {
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  const started = performance.now(), limit = ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
  const command = { limit: 1, initiatorId: locator.subjectId, taskIds: [locator.taskId] };
  const readTaskPage = async () => {
    check(); const requestStarted = performance.now();
    const page = await api.list(command, signal);
    check();
    if (!isAiTaskMetadataPage(page, command) || page.nextCursor !== null) throw unavailable();
    const record = bindAiTaskMetadataWindow(page, requestStarted, limit).records[0];
    return { record, requestStarted, checkedAt: page.readValidity?.checkedAt };
  };
  const readTask = async () => {
    const { record, requestStarted, checkedAt } = await readTaskPage();
    check();
    return record && record.until > performance.now() ? { ...record, requestStarted, checkedAt } : null;
  };
  const until = (first: NonNullable<Awaited<ReturnType<typeof readTask>>>, final: NonNullable<Awaited<ReturnType<typeof readTask>>>,
    expiresAt: string | null) => {
    const checkedAt = Date.parse(final.checkedAt ?? ''), expiration = Date.parse(expiresAt ?? '');
    if (!Number.isFinite(checkedAt) || !Number.isFinite(expiration)) throw unavailable();
    return Math.min(started + limit, first.until, final.until, final.requestStarted + expiration - checkedAt);
  };
  return { readTask, readTaskPage, check, until };
}

/** The original Task may still be readable after a pending item closes.
 * This authorizes only the task's metadata window; the receipt owns its read. */
export async function readRentalTaskAttentionTaskUntil(api: Api, locator: { subjectId: string; taskId: string },
  signal: AbortSignal, current: () => boolean): Promise<number> {
  const read = originalAttentionRead(api, locator, signal, current);
  const { record } = await read.readTaskPage();
  read.check();
  if (!record) throw Error('AI_ACCESS_DENIED');
  if (!(record.until > performance.now())) throw unavailable();
  return record.until;
}

/** The management page must verify the same original item again. No body,
 * decision or continuation is returned from this locating read. */
export async function readRentalTaskAttentionApproval(api: Api, locator: RentalTaskApprovalLocator, signal: AbortSignal, current: () => boolean) {
  const read = originalAttentionRead(api, locator, signal, current), { readTask, check } = read;
  const first = await readTask();
  if (!first || first.task.revision !== locator.taskRevision || first.task.status !== 'waiting_confirmation'
    || first.task.cancelRequestedAt !== null) return null;
  const observe = async () => {
    check();
    const snapshot = validateTaskCenterSnapshot(await api.snapshot(locator.taskId, signal), locator.taskId);
    check();
    if (!sameTask(first.task, snapshot)) return null;
    const steps = snapshot.steps.filter(step => step.kind === 'confirmation' && (step.status === 'pending' || step.status === 'running'));
    if (steps.length !== 1) return null;
    const { runId, stepId, revision: stepRevision } = steps[0];
    const observed = await observeApproval(api, first.task, { taskId: locator.taskId, runId, stepId }, signal, check);
    if (!observed || observed.original.id !== locator.proposalId || observed.original.revision !== locator.proposalRevision) return null;
    return { ...observed, stepRevision };
  };
  const before = await observe();
  if (!before) return null;
  const after = await observe(), final = await readTask();
  if (!after || !final || !sameTask(first.task, final.task) || observationKey(before) !== observationKey(after)
    || before.stepRevision !== after.stepRevision || JSON.stringify(before.target) !== JSON.stringify(after.target)) return null;
  const until = read.until(first, final, after.original.expiresAt);
  return until > performance.now() ? { target: after.target, until } : null;
}

export async function readRentalTaskAttentionInput(api: Api, locator: RentalTaskInputLocator, signal: AbortSignal, current: () => boolean) {
  const read = originalAttentionRead(api, locator, signal, current);
  const first = await read.readTask();
  if (!first || first.task.revision !== locator.taskRevision || first.task.status !== 'waiting_input'
    || first.task.cancelRequestedAt !== null) return null;
  const before = await observeInput(api, first.task, signal, read.check);
  if (!before || before.original.id !== locator.requestId || before.original.revision !== locator.revision) return null;
  const after = await observeInput(api, first.task, signal, read.check), final = await read.readTask();
  if (!after || !final || !sameTask(first.task, final.task) || observationKey(before) !== observationKey(after)) return null;
  const until = read.until(first, final, after.original.expiresAt);
  return until > performance.now() ? { until } : null;
}

async function observeCandidate(api: Api, task: Task, signal: AbortSignal, check: () => void): Promise<Candidate | null> {
  const candidate = async (recheck: Candidate['recheck']) => {
    const observations = await recheck();
    return observations.items.length || observations.incomplete ? { observations, task, recheck } : null;
  };
  if (task.cancelRequestedAt === null && task.status === 'waiting_input') return candidate(async () => {
    const value = await observeInput(api, task, signal, check);
    return { items: value ? [value] : [] };
  });
  const snapshot = async () => {
    check();
    const value = validateTaskCenterSnapshot(await api.snapshot(task.taskId, signal), task.taskId);
    check();
    if (!sameTask(task, value)) throw Error('AI_REVISION_CONFLICT');
    return value;
  };
  return candidate(async () => {
    const observed = await snapshot();
    // A stop request ends pending input and approval, but cannot settle an
    // unknown Step. Preserve its reading even when the separate review fails.
    const items: Observation[] = observed.steps.filter(step => step.status === 'unknown')
      .map(step => ({ original: { kind: 'exception', id: step.stepId, revision: step.revision, expiresAt: null },
        basis: JSON.stringify([step.runId, step.sequence]) }));
    if (task.cancelRequestedAt !== null || task.status !== 'waiting_confirmation') return { items };
    const steps = observed.steps.filter(step => step.kind === 'confirmation' && ['pending', 'running'].includes(step.status));
    if (steps.length !== 1) return { items, incomplete: true };
    const { runId, stepId } = steps[0];
    try {
      const approval = await observeApproval(api, task, { taskId: task.taskId, runId, stepId }, signal, check);
      return { items: approval ? [approval, ...items] : items };
    } catch {
      check();
      return { items, incomplete: true };
    }
  });
}

export function createRentalTaskAttention(api: Api,
  verifiedSubject: (signal: AbortSignal, current: () => boolean) => string): AiTaskAttentionSource & { readFilteredAttention: FilteredAttentionRead } {
  async function read(query: AiTaskAttentionQuery, signal: AbortSignal, current: () => boolean,
    filter: Omit<Parameters<FilteredAttentionRead>[0], 'cursor'> = {}) {
    const subject = verifiedSubject(signal, current);
    const check = () => { if (verifiedSubject(signal, current) !== subject) throw Error('AI_SCOPE_CHANGED'); };
    const outside = filter.status !== undefined && !statuses.includes(filter.status);
    if (query.cursor && (query.taskId || outside)) throw Error('AI_INVALID_INPUT');
    const command: AiTaskMetadataQueryDraft = { ...filter, limit: query.taskId || outside ? 1 : AI_TASK_ATTENTION_PAGE_SIZE,
      initiatorId: subject, ...(filter.status === undefined ? { statuses } : {}), ...(query.cursor ? { cursor: query.cursor } : {}),
      ...(query.taskId ? { taskIds: [query.taskId] } : {}) };
    const page = await api.list(command, signal);
    check();
    if (!isAiTaskMetadataPage(page, command) || page.nextCursor !== null && page.nextCursor === query.cursor) throw unavailable();
    // The requested status cannot have a Rental pending item. Only return an
    // empty match after the same original scoped list has actually answered.
    if (outside) return { items: [], nextCursor: null, incomplete: false };
    const observations = await Promise.allSettled(page.items.map(task => observeCandidate(api, task, signal, check)));
    check();
    const candidates: Candidate[] = [];
    let incomplete = false;
    for (const observation of observations) {
      if (observation.status === 'rejected') {
        // Snapshot/review/input permissions can be narrower than metadata.
        // Reauthorize every original candidate below, including failed reads.
        incomplete = true;
      } else if (observation.value) candidates.push(observation.value);
    }
    // Task metadata alone cannot prove a proposal is still pending or the
    // same question is still open. Re-read the exact original set; a changed
    // original is never substituted for one already selected in this read.
    const confirmed = await Promise.allSettled(candidates.map(async candidate => {
      const renewed = await candidate.recheck();
      const keys = new Set(renewed.items.map(observationKey));
      const retained = candidate.observations.items.filter(item => keys.has(observationKey(item)));
      return { task: candidate.task, retained, incomplete: candidate.observations.incomplete || renewed.incomplete
        || retained.length !== candidate.observations.items.length || retained.length !== renewed.items.length };
    }));
    check();
    // Reauthorize the entire original page after the optional material reads,
    // including tasks without a visible item and the original cursor anchor.
    const fresh = await api.list(command, signal);
    check();
    if (!isAiTaskMetadataPage(fresh, command)) throw unavailable();
    const items: AiTaskAttentionItem[] = [];
    for (const result of confirmed) {
      if (result.status === 'rejected') incomplete = true;
      else {
        if (result.value.incomplete) incomplete = true;
        // The shared reader compares original expiries with the checkedAt
        // carried by the final server metadata window and converts that bound
        // to a monotonic deadline. Do not filter using this browser's clock.
        const originals = result.value.retained.map(item => item.original);
        const item = projectAiTaskAttentionItem(result.value.task, originals);
        if (item) items.push(item);
      }
    }
    const projected = projectAiTaskPreviewMetadata(items, page, fresh);
    return { ...projected, incomplete: incomplete || projected.incomplete };
  }
  return { attentionKinds: ['input', 'approval', 'exception'], readAttention: read,
    async readFilteredAttention(query, signal, current) {
      if (!isAiTaskMetadataQuery(query) || Object.keys(query).some(key => !collectionKeys.has(key))) throw Error('AI_INVALID_INPUT');
      const { cursor, ...filter } = query;
      return read(cursor ? { cursor } : {}, signal, current, filter);
    } };
}
