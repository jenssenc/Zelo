/** Add the original human goal to the public saved-plan observation.
 * The current owner and frozen input are rechecked before and after the read;
 * this never prepares materials, invokes a model or replaces an old plan. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { TaskPlanObservationReader, hasTaskPlanObservationDatabase, type TaskPlanObservationDatabase } from '@rental-os/ai-native-server/task-observation';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, isAiTaskPlanObservation,
  type AiTaskPlanObservationDraft, type AiTaskOriginalGoalObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { AI_TASK_DRAFT_VERSION, AI_TASK_ORIGINAL_GOAL_LABELS, isAiTaskOriginalGoalLabelQuery,
  type AiTaskOriginalGoalLabelBasisDraft, type AiTaskOriginalGoalLabelPageDraft, type AiTaskOriginalGoalLabelQueryDraft } from '@rental-os/shared';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
import { readOriginalTaskModelProvenance } from './task-request/prisma-original-request.repository';
import { parseStoredOriginalRequest } from './task-request/original-request.validation';

type Database = TaskPlanObservationDatabase & Pick<PrismaClient, 'aiTaskOriginalRequest'>;
type GoalLabelDatabase = Pick<PrismaClient, 'aiTask' | 'aiTaskActionPolicy' | 'aiTaskOriginalRequest'>;
type Task = Prisma.AiTaskGetPayload<{}>;
type Tasks = Pick<AiTaskRepository, 'resolveAccess'>;
export function hasTaskCenterPlanDatabase(db: Partial<Database>): db is Database {
  return typeof db.aiTaskOriginalRequest?.findFirst === 'function' && hasTaskPlanObservationDatabase(db);
}
export function hasTaskCenterGoalLabelDatabase(db: Partial<GoalLabelDatabase>): db is GoalLabelDatabase {
  return typeof db.aiTask?.findFirst === 'function' && typeof db.aiTaskActionPolicy?.findMany === 'function'
    && typeof db.aiTaskOriginalRequest?.findFirst === 'function';
}
async function readGoal(db: Pick<Database, 'aiTaskOriginalRequest'>, task: Task) {
  let goal: AiTaskOriginalGoalObservationDraft = { state: 'not_recorded' };
  let originalHash: string | null = null;
  if (task.inputRef && ['quote_clarification', 'order_explanation', 'opening_diagnosis'].includes(task.sceneCode)) {
    const row = await db.aiTaskOriginalRequest.findFirst({ where: { id: task.inputRef, scopeId: task.scopeId,
      ownerKind: task.ownerKind, ownerId: task.ownerId, audience: task.audience } });
    if (!row || row.id !== task.inputRef || row.scopeId !== task.scopeId || row.ownerId !== task.ownerId
      || row.ownerKind !== task.ownerKind || row.audience !== task.audience || row.sceneCode !== task.sceneCode
      || row.sceneVersion !== task.sceneVersion || row.revision !== task.inputRevision || row.contentHash !== task.inputHash)
      throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
    originalHash = requestFingerprint({ inputRef: row.id, payload: row.payload, status: row.status,
      erasedAt: row.erasedAt?.toISOString() ?? null, revision: row.revision, hash: row.contentHash });
    if (row.erasedAt) goal = { state: 'material_erased' };
    else {
      const original = await readOriginalTaskModelProvenance(db, task);
      const request = parseStoredOriginalRequest(row);
      if (request.sceneCode === 'quote_clarification' && request.input.kind === 'quote_goal') goal = {
        state: 'observed', text: request.input.goalText, inputRef: original.inputRef, inputRevision: original.revision,
        inputHash: original.contentHash, trust: 'original_human_goal_not_business_fact_or_authority',
      };
    }
  }
  return { goal, task: { taskId: task.id, revision: task.revision, cursor: task.eventCursor.toString(),
    status: task.status.toLowerCase(), sceneCode: task.sceneCode, sceneVersion: task.sceneVersion },
    hash: requestFingerprint({ inputRef: task.inputRef, inputRevision: task.inputRevision, inputHash: task.inputHash,
      scopeId: task.scopeId, ownerKind: task.ownerKind, ownerId: task.ownerId, audience: task.audience, originalHash }) };
}

export async function readTaskCenterPlans(db: Database, tasks: Tasks, taskId: string, clock?: () => Date): Promise<AiTaskPlanObservationDraft> {
  const access = await tasks.resolveAccess(taskId, 'read_step_terminal');
  const observe = async () => {
    if ((await tasks.resolveAccess(taskId, 'read_step_terminal')).bindingKey !== access.bindingKey)
      throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    const task = await db.aiTask.findFirst({ where: access.where });
    if (!task || task.id !== taskId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    return readGoal(db, task);
  };
  const before = await observe();
  const result = await new TaskPlanObservationReader(db, tasks, clock).read({ taskId });
  const after = await observe();
  if (before.hash !== after.hash || requestFingerprint(result.task) !== requestFingerprint(after.task)
    || requestFingerprint(before.goal) !== requestFingerprint(after.goal)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  if ((await tasks.resolveAccess(taskId, 'read_step_terminal')).bindingKey !== access.bindingKey)
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const output = { ...result, goal: after.goal };
  if (!isAiTaskPlanObservation(output, taskId) || Buffer.byteLength(JSON.stringify(output), 'utf8') > AI_TASK_PLAN_OBSERVATION_LIMITS.bytes)
    throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
  return output;
}

const labelOperations = ['read_metadata', 'read_events', 'read_step_terminal'] as const;
function titleOf(value: string) {
  const line = value.replace(/[\s\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/gu, ' ').trim();
  const limit = AI_TASK_ORIGINAL_GOAL_LABELS.maxLabelLength;
  return line.length <= limit ? line : `${line.slice(0, limit - 1).replace(/[\ud800-\udbff]$/u, '').trimEnd()}…`;
}

/** The title has the same current owner and field gates as the saved goal,
 * without loading plan steps or model output for every list row. */
export async function readTaskCenterGoalLabels(db: GoalLabelDatabase, tasks: Tasks, query: AiTaskOriginalGoalLabelQueryDraft,
  clock: () => Date = () => new Date(), signal?: AbortSignal): Promise<AiTaskOriginalGoalLabelPageDraft> {
  if (!isAiTaskOriginalGoalLabelQuery(query)) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  const active = () => { if (signal?.aborted) throw new AiTaskRepositoryError('AI_ACCESS_DENIED'); };
  async function observe(basis: AiTaskOriginalGoalLabelBasisDraft) {
    active();
    const access = await tasks.resolveAccess(basis.taskId, 'read_metadata');
    if (access.actorKind !== 'USER' || access.audience !== 'OPERATOR' || access.scope.kind !== 'WORKSPACE')
      throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    const task = await db.aiTask.findFirst({ where: { ...access.where, sceneCode: basis.sceneCode, sceneVersion: basis.sceneVersion } });
    if (!task) return;
    if (task.ownerId !== access.actorId || task.ownerKind !== access.actorKind || task.audience !== access.audience
      || task.scopeKind !== access.scope.kind || task.archivedAt !== null) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    if (task.id !== basis.taskId || task.revision !== basis.revision || task.sceneCode !== basis.sceneCode
      || task.sceneVersion !== basis.sceneVersion || task.contractVersion !== AI_TASK_DRAFT_VERSION)
      throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    const policies = await db.aiTaskActionPolicy.findMany({ where: { scopeId: task.scopeId, taskId: task.id, operation: { in: [...labelOperations] } },
      select: { operation: true, revision: true, expiresAt: true, requiredPermissions: true }, orderBy: { operation: 'asc' }, take: 4 });
    if (policies.length !== labelOperations.length || labelOperations.some(operation => !policies.some(row => row.operation === operation))) return;
    const until = Math.min(...policies.map(row => row.expiresAt.getTime()));
    if (!Number.isFinite(until) || until <= clock().getTime()) return;
    for (const operation of labelOperations.slice(1)) {
      active();
      if ((await tasks.resolveAccess(task.id, operation)).bindingKey !== access.bindingKey)
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    }
    active();
    const original = await readGoal(db, task);
    const label = original.goal.state === 'observed' ? titleOf(original.goal.text) : '';
    if (!label) return;
    return { label, until, binding: requestFingerprint({ principal: access.bindingKey, task: original.task, input: original.hash,
      policies: policies.map(policy => ({ ...policy, expiresAt: policy.expiresAt.toISOString() })) }) };
  }
  let incomplete = false;
  const items: AiTaskOriginalGoalLabelPageDraft['items'] = [];
  const candidates: { basis: AiTaskOriginalGoalLabelBasisDraft; first: NonNullable<Awaited<ReturnType<typeof observe>>> }[] = [];
  const tryObserve = async (basis: AiTaskOriginalGoalLabelBasisDraft) => {
    try { return await observe(basis); }
    catch (error) {
      active();
      if (!(error instanceof AiTaskRepositoryError) || error.code !== 'AI_ACCESS_DENIED') incomplete = true;
    }
  };
  // Keep original policy/authorization reads bounded on the shared database.
  for (let index = 0; index < query.tasks.length; index += 4) {
    await Promise.all(query.tasks.slice(index, index + 4).map(async basis => {
      const first = await tryObserve(basis);
      if (first) candidates.push({ basis, first });
    }));
  }
  for (let index = 0; index < candidates.length; index += 4) {
    await Promise.all(candidates.slice(index, index + 4).map(async ({ basis, first }) => {
      const after = await tryObserve(basis);
      if (!after) return;
      if (first.binding !== after.binding || first.label !== after.label) { incomplete = true; return; }
      items.push({ ...basis, label: after.label, until: new Date(Math.min(first.until, after.until)).toISOString() });
    }));
  }
  active();
  const checkedAt = clock().toISOString();
  return { view: query.view, checkedAt, items: items.filter(item => Date.parse(item.until) > Date.parse(checkedAt)), incomplete };
}
