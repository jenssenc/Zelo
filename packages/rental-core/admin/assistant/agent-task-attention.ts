/** Adapts the owner's original TaskCenter observations to workbench locators.
 * Proposal and question bodies stay out of the returned page and its cache. */
import { AI_TASK_ATTENTION_PAGE_SIZE, bindAiTaskMetadataWindow, isAiTaskMetadataPage, isAiTaskMetadataQuery, projectAiTaskAttentionItem,
  projectAiTaskPreviewMetadata, type AiTaskAttentionItem, type AiTaskAttentionQuery, type AiTaskAttentionSource,
  type AiTaskMetadataQueryDraft, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import type { PlatformAgentTaskSource } from '@rental-os/platform-admin/application';
import { AI_MEMBER_NAME_TASK_APPROVAL, AI_PROPOSAL_DRAFT_VERSION, isAiTaskInputContractDraft, type AiApprovalApplicationReferenceDraft,
  type AiTaskInputContractDraft,
  type AiMemberNameTaskApprovalObservation, type AiTaskReviewQueryDraft } from '@rental-os/shared';
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS } from '@rental-os/platform-admin/core';
import type { createRentalAssistantContext } from './host';
import type { RentalTaskApprovalLocator } from '../task-center/task-approval-attention-location';
import type { RentalTaskInputLocator } from '../task-center/task-input-attention-location';

type Original = AiTaskAttentionItem['original'];
type Task = AiTaskAttentionItem['task'];
type Api = ReturnType<typeof createRentalAssistantContext>['aiTaskCenterApi'];
type Observation = { original: Original; basis?: string };
export type RentalTaskApprovalTarget = AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft };
type ProfileReview = Extract<NonNullable<AiMemberNameTaskApprovalObservation['approval']>, { view: 'review' }>;
export type RentalTaskPendingApprovalBasis = { kind: 'standard'; target: RentalTaskApprovalTarget;
  stepRevision: number; checkpointRef: string; expiresAt: string };
type ProfileApproval = { kind: 'member_name'; review: ProfileReview | undefined };
type ApprovalObservation = Observation & (RentalTaskPendingApprovalBasis | ProfileApproval);
type Observations = { items: Observation[]; incomplete?: boolean };
type Candidate = { task: Task; observations: Observations; recheck(): Promise<Observations> };
// A committed unknown Step increments the Task revision without changing its
// status. The runner's later pause can be interrupted; running is therefore a
// candidate only, never itself evidence of an exception or a handoff request.
const statuses: readonly AiTaskStatusDraft[] = ['running', 'waiting_input', 'waiting_confirmation', 'waiting_external',
  'cancel_requested', 'partially_succeeded', 'failed'];
const unavailable = () => Error('AI_RESOURCE_UNAVAILABLE');
const sameTask = (old: Task, now: Task) => old.taskId === now.taskId && old.revision === now.revision && old.status === now.status
  && old.sceneCode === now.sceneCode && old.sceneVersion === now.sceneVersion && old.updatedAt === now.updatedAt
  && old.createdAt === now.createdAt && old.cancelRequestedAt === now.cancelRequestedAt;
const observationKey = ({ original, basis }: Observation) =>
  JSON.stringify([original.kind, original.id, original.revision, original.expiresAt, basis]);
type FilteredAttentionRead = NonNullable<PlatformAgentTaskSource['readFilteredAttention']>;
const collectionKeys = new Set(['cursor', 'query', 'searchSceneCodes', 'sceneCode', 'status', 'createdFrom', 'createdBefore']);

async function observeInput(api: Api, task: Task, signal: AbortSignal, check: () => void, locator?: RentalTaskInputLocator): Promise<Observation | null> {
  // The original question has its own read policy. The list receives only
  // its locator; the focused form still reads the exact current question.
  check();
  const value = await api.pendingInput(task.taskId, signal, locator && { requestId: locator.requestId, revision: locator.revision });
  check();
  if (value.taskRevision !== task.revision || value.sceneCode !== task.sceneCode || value.sceneVersion !== task.sceneVersion)
    throw Error('AI_REVISION_CONFLICT');
  const { input } = value;
  return input ? { original: { kind: 'input', id: input.requestId, revision: input.revision, expiresAt: input.expiresAt } } : null;
}

async function observeApproval(api: Api, task: Task, signal: AbortSignal,
  check: () => void, locator?: RentalTaskApprovalLocator): Promise<ApprovalObservation | null> {
  const reference = locator && { proposalId: locator.proposalId, proposalRevision: locator.proposalRevision };
  check();
  const value = await api.pendingApproval(task.taskId, signal, reference);
  check();
  if (value.taskRevision !== task.revision || value.sceneCode !== task.sceneCode || value.sceneVersion !== task.sceneVersion)
    throw Error('AI_REVISION_CONFLICT');
  const { approval } = value;
  if (!approval) return null;
  const { kind, runId, stepId, stepRevision, proposalId, proposalRevision, expiresAt } = approval;
  const target = { taskId: task.taskId, runId, stepId };
  const original: Original = { kind: 'approval', id: proposalId, revision: proposalRevision, expiresAt };
  if (kind === 'standard') return { kind, original, stepRevision, checkpointRef: approval.checkpointRef, expiresAt,
    basis: JSON.stringify([runId, stepId, stepRevision, approval.checkpointRef, approval.reviewedPayloadHash]),
    target: { ...target, proposal: { contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId, proposalRevision,
      reviewedPayloadHash: approval.reviewedPayloadHash } } };
  const basis = JSON.stringify([runId, stepId, stepRevision]);
  if (!reference) return { kind, original, basis, review: undefined };
  const exact = await api.profileApproval({ ...target, view: AI_MEMBER_NAME_TASK_APPROVAL, reference }, signal);
  check();
  if (exact.taskRevision !== task.revision || exact.stepRevision !== stepRevision) throw Error('AI_REVISION_CONFLICT');
  const review = exact.approval;
  if (!review || review.view !== 'review' || review.expiresAt !== expiresAt || Date.parse(expiresAt) <= Date.parse(exact.observedAt)) return null;
  return { kind, original, basis, review };
}

function originalAttentionRead(api: Api, locator: { subjectId: string; taskId: string }, signal: AbortSignal, current: () => boolean) {
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  const started = performance.now(), limit = ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
  const command = { limit: 1, initiatorId: locator.subjectId, taskIds: [locator.taskId] };
  const requireObservation = (metadataUntil: number) => {
    check();
    if (!(Math.min(started + limit, metadataUntil) > performance.now())) throw unavailable();
  };
  const readTaskPage = async () => {
    requireObservation(Infinity);
    const requestStarted = performance.now();
    const page = await api.list(command, signal);
    check();
    if (!isAiTaskMetadataPage(page, command) || page.nextCursor !== null) throw unavailable();
    const record = bindAiTaskMetadataWindow(page, requestStarted, limit).records[0];
    return { record, requestStarted, checkedAt: page.readValidity?.checkedAt };
  };
  const readTask = async () => {
    const { record, requestStarted, checkedAt } = await readTaskPage();
    requireObservation(record?.until ?? Infinity);
    return record ? { ...record, requestStarted, checkedAt } : null;
  };
  const deadline = (first: NonNullable<Awaited<ReturnType<typeof readTask>>>, final: NonNullable<Awaited<ReturnType<typeof readTask>>>,
    expiresAt: string | null) => {
    const checkedAt = Date.parse(final.checkedAt ?? ''), expiration = Date.parse(expiresAt ?? '');
    if (!Number.isFinite(checkedAt) || !Number.isFinite(expiration)) throw unavailable();
    // Only the server's clock can prove the original deadline passed. If the
    // conservative local window ended in flight, require another observation.
    if (expiration <= checkedAt) return null;
    const until = Math.min(started + limit, first.until, final.until, final.requestStarted + expiration - checkedAt);
    requireObservation(until);
    return until;
  };
  return { readTask, requireObservation, deadline };
}

/** The original Task may still be readable after a pending item closes.
 * This authorizes only the task's metadata window; the receipt owns its read. */
export async function readRentalTaskAttentionTask(api: Api, locator: { subjectId: string; taskId: string },
  signal: AbortSignal, current: () => boolean) {
  const read = originalAttentionRead(api, locator, signal, current);
  const record = await read.readTask();
  read.requireObservation(record?.until ?? Infinity);
  if (!record) throw Error('AI_ACCESS_DENIED');
  return { until: record.until, sceneCode: record.task.sceneCode };
}
export const readRentalTaskAttentionTaskUntil = async (...args: Parameters<typeof readRentalTaskAttentionTask>) =>
  (await readRentalTaskAttentionTask(...args)).until;

/** Reopen only this original pending item. An exact material read is protected
 * by the same Task and proposal observations before and after it. */
export async function readRentalTaskAttentionApproval<Material = never>(api: Api, locator: RentalTaskApprovalLocator, signal: AbortSignal,
  current: () => boolean, options: { profileOnly?: boolean; readMaterial?(basis: RentalTaskPendingApprovalBasis): Promise<Material> } = {}):
  Promise<((RentalTaskPendingApprovalBasis & { material?: Material } | { kind: 'member_name'; review: ProfileReview }) & { until: number }) | null> {
  const read = originalAttentionRead(api, locator, signal, current);
  const { readTask } = read;
  const first = await readTask();
  if (!first || first.task.revision !== locator.taskRevision || first.task.status !== 'waiting_confirmation'
    || first.task.cancelRequestedAt !== null) return null;
  if (options.profileOnly && first.task.sceneCode !== 'ordinary_profile_change') return null;
  const check = () => read.requireObservation(first.until);
  const observe = () => observeApproval(api, first.task, signal, check, locator);
  const before = await observe();
  if (!before) return null;
  const material = before.kind === 'standard' && options.readMaterial ? await options.readMaterial(before) : undefined;
  check();
  const after = await observe(), final = await readTask();
  if (!after || !final || !sameTask(first.task, final.task) || JSON.stringify(before) !== JSON.stringify(after)) return null;
  const until = read.deadline(first, final, after.original.expiresAt);
  if (until === null) return null;
  return after.kind === 'standard' ? { kind: after.kind, target: after.target, stepRevision: after.stepRevision,
    checkpointRef: after.checkpointRef, expiresAt: after.expiresAt, ...(material !== undefined && { material }), until }
    : after.review ? { kind: after.kind, review: after.review, until } : null;
}

export async function readRentalTaskAttentionInput(api: Api, locator: RentalTaskInputLocator, signal: AbortSignal,
  current: () => boolean, options: { readContract?: boolean } = {}) {
  const read = originalAttentionRead(api, locator, signal, current);
  const first = await read.readTask();
  if (!first || first.task.revision !== locator.taskRevision || first.task.status !== 'waiting_input'
    || first.task.cancelRequestedAt !== null) return null;
  const check = () => read.requireObservation(first.until);
  const before = await observeInput(api, first.task, signal, check, locator);
  if (!before || before.original.id !== locator.requestId || before.original.revision !== locator.revision) return null;
  const expiresAt = before.original.expiresAt;
  if (!expiresAt) throw unavailable();
  let contract: AiTaskInputContractDraft | undefined;
  if (options.readContract) {
    check();
    const value = await api.input(locator.taskId, signal);
    check();
    if (value?.taskId !== locator.taskId || value.execution !== 'read_only_no_start_no_reconnect_side_effect') throw unavailable();
    if (!value.input || value.input.requestId !== locator.requestId || value.input.revision !== locator.revision
      || value.input.expiresAt !== expiresAt) throw Error('AI_REVISION_CONFLICT');
    if (!isAiTaskInputContractDraft(value.input.contract)) throw unavailable();
    contract = value.input.contract;
  }
  const after = await observeInput(api, first.task, signal, check, locator), final = await read.readTask();
  if (!after || !final || !sameTask(first.task, final.task) || observationKey(before) !== observationKey(after)) return null;
  const until = read.deadline(first, final, expiresAt);
  return until === null ? null : { until, expiresAt, contract };
}

async function observeCandidate(api: Api, task: Task, signal: AbortSignal, check: () => void): Promise<Candidate | null> {
  const candidate = async (recheck: Candidate['recheck']) => {
    const observations = await recheck();
    return observations.items.length || observations.incomplete ? { observations, task, recheck } : null;
  };
  const exceptions = async (): Promise<Observation[]> => {
    check();
    const observed = await api.terminalSteps(task.taskId, signal);
    check();
    if (observed.taskRevision !== task.revision || observed.sceneCode !== task.sceneCode || observed.sceneVersion !== task.sceneVersion)
      throw Error('AI_REVISION_CONFLICT');
    return observed.steps.map(step => ({ original: { kind: 'exception', id: step.stepId, revision: step.revision, expiresAt: null },
      basis: JSON.stringify([step.runId, step.sequence]) }));
  };
  const pending = async (): Promise<Observation[]> => {
    if (task.cancelRequestedAt !== null) return [];
    if (task.status === 'waiting_input') {
      const value = await observeInput(api, task, signal, check);
      return value ? [value] : [];
    }
    if (task.status !== 'waiting_confirmation') return [];
    const approval = await observeApproval(api, task, signal, check);
    return approval ? [approval] : [];
  };
  return candidate(async () => {
    // Pending input/approval and unresolved effects each retain their own
    // authority and failure state. Stopping new work cannot settle a Step.
    const outcomes = await Promise.allSettled([pending(), exceptions()]);
    check();
    return { items: outcomes.flatMap(result => result.status === 'fulfilled' ? result.value : []),
      incomplete: outcomes.some(result => result.status === 'rejected') };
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
        // Original proposal/input/step permissions can be narrower than metadata.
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
