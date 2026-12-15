/** Add the original human goal to the public saved-plan observation.
 * The current owner and frozen input are rechecked before and after the read;
 * this never prepares materials, invokes a model or replaces an old plan. */
import type { PrismaClient } from '@prisma/client';
import { TaskPlanObservationReader, hasTaskPlanObservationDatabase, type TaskPlanObservationDatabase } from '@rental-os/ai-native-server/task-observation';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, isAiTaskPlanObservation,
  type AiTaskPlanObservationDraft, type AiTaskOriginalGoalObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
import { readOriginalTaskModelProvenance } from './task-request/prisma-original-request.repository';
import { parseStoredOriginalRequest } from './task-request/original-request.validation';

type Database = TaskPlanObservationDatabase & Pick<PrismaClient, 'aiTaskOriginalRequest'>;
export function hasTaskCenterPlanDatabase(db: Partial<Database>): db is Database {
  return typeof db.aiTaskOriginalRequest?.findFirst === 'function' && hasTaskPlanObservationDatabase(db);
}
export async function readTaskCenterPlans(db: Database, tasks: Pick<AiTaskRepository, 'resolveAccess'>,
  taskId: string, clock?: () => Date): Promise<AiTaskPlanObservationDraft> {
  const access = await tasks.resolveAccess(taskId, 'read_step_terminal');
  const readGoal = async () => {
    if ((await tasks.resolveAccess(taskId, 'read_step_terminal')).bindingKey !== access.bindingKey)
      throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    const task = await db.aiTask.findFirst({ where: access.where });
    if (!task || task.id !== taskId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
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
    return { goal, task: { taskId, revision: task.revision, cursor: task.eventCursor.toString(),
      status: task.status.toLowerCase(), sceneCode: task.sceneCode, sceneVersion: task.sceneVersion },
      hash: requestFingerprint({ inputRef: task.inputRef, inputRevision: task.inputRevision, inputHash: task.inputHash,
        scopeId: task.scopeId, ownerKind: task.ownerKind, ownerId: task.ownerId, audience: task.audience, originalHash }) };
  };
  const before = await readGoal();
  const result = await new TaskPlanObservationReader(db, tasks, clock).read({ taskId });
  const after = await readGoal();
  if (before.hash !== after.hash || requestFingerprint(result.task) !== requestFingerprint(after.task)
    || requestFingerprint(before.goal) !== requestFingerprint(after.goal)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  if ((await tasks.resolveAccess(taskId, 'read_step_terminal')).bindingKey !== access.bindingKey)
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const output = { ...result, goal: after.goal };
  if (!isAiTaskPlanObservation(output, taskId) || Buffer.byteLength(JSON.stringify(output), 'utf8') > AI_TASK_PLAN_OBSERVATION_LIMITS.bytes)
    throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
  return output;
}
