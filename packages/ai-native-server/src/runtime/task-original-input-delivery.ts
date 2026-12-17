/** Finalize one Core draft delivered from original human input, in its owning
 * transaction. The Core verifies the business receipt and full input provenance;
 * this module owns Task/Run CAS, frozen goal checks, charges and event observation.
 * No HTTP completion command, new lease, Step, dispatch or financial settlement. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import type { AiGoalSpecDraft } from '@rental-os/platform-contracts/ai-goal-plan';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '../task-errors';
import { withRequiredHeldAiTaskTransaction, type AiTaskTransactionBoundary } from '../task-transactions';
import type { TaskPersistenceRepository } from './task-persistence.repository';
import { lockTaskTransition, recordTaskTransition } from './task-transition-commit';
import { evaluateAiTaskTransitionDraft } from './task-transition-draft';
import { aiTaskRunPlanSchema } from './runner/task-run-plan.repository';
import { taskStepChargesValid } from './runner/task-model-count-charge';

const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const deliverySchema = z.object({
  taskId: id, expectedRevision: z.number().int().min(1).max(4294967293),
  source: z.object({ inputRef: id, inputRevision: z.number().int().min(1).max(4294967294),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/u) }).strict(),
  requestId: id, receiptId: id, runId: id,
  criterionId: id, capability: z.object({ coreId: id.max(64), id }).strict(),
  evidencePolicy: id, operationRef: id, resultRef: id,
}).strict();
/** Server-read locators only. Neither these fields nor a model assertion prove delivery. */
export type AiTaskOriginalInputDelivery = z.infer<typeof deliverySchema>;
type Tasks = Pick<TaskPersistenceRepository, 'resolveAccess'>;
type Access = Awaited<ReturnType<Tasks['resolveAccess']>>;
export interface AiTaskOriginalInputDeliveryVerifier {
  /** Current Core authority, original operation and confirmed input, on this Native. */
  assertCurrentDelivery(native: Prisma.TransactionClient): Promise<void>;
  /** Verify original input/answer lineage and the exact Core result for the
   * frozen criterion. Throw on missing, stale, unknown or unauthorized evidence.
   * A root client, a model claim or a current-price reconstruction is not evidence. */
  assertOriginalEvidence(native: Prisma.TransactionClient, context: {
    access: Access; scopeId: string; sceneCode: string; sceneVersion: string;
    originRunId: string; runSequence: number; goal: AiGoalSpecDraft;
  }): Promise<void>;
}
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const witness = (delivery: AiTaskOriginalInputDelivery) => ({ version: 'original-input-delivery-1', ...delivery });
function parse(value: AiTaskOriginalInputDelivery) {
  const result = deliverySchema.safeParse(value);
  if (!result.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  return result.data;
}

/** Only an untouched answer successor can close here. Started work, business
 * commits, several criteria and external terminal goals retain their own paths. */
export async function completeOriginalInputDeliveryIn(native: Prisma.TransactionClient, input: {
  transactions: AiTaskTransactionBoundary<Prisma.TransactionClient>; tasks: Tasks;
  delivery: AiTaskOriginalInputDelivery; verifier: AiTaskOriginalInputDeliveryVerifier;
}) {
  const delivery = parse(input.delivery), { tasks, verifier } = input;
  if (typeof verifier?.assertCurrentDelivery !== 'function' || typeof verifier.assertOriginalEvidence !== 'function') throw unavailable();
  return withRequiredHeldAiTaskTransaction(input.transactions, native, { kind: 'task', taskId: delivery.taskId }, async () => {
    await verifier.assertCurrentDelivery(native);
    const initial = await tasks.resolveAccess(delivery.taskId, 'transition_task');
    const task = await native.aiTask.findFirst({ where: initial.where });
    if (!task || task.id !== delivery.taskId || task.scopeKind !== initial.scope.kind || !initial.scope.tenantId
      || task.inputRef !== delivery.source.inputRef || task.inputRevision !== delivery.source.inputRevision
      || task.inputHash !== delivery.source.inputHash || task.status !== 'RUNNING'
      || task.revision !== delivery.expectedRevision || task.cancelRequestedAt !== null) throw conflict();
    const key = { scopeId: task.scopeId, taskId: task.id };
    const stored = await native.aiTaskOriginalRequest.findFirst({ where: { id: task.inputRef, scopeId: task.scopeId,
      ownerKind: task.ownerKind, ownerId: task.ownerId, audience: task.audience } });
    if (!stored || stored.status !== 'STORED' || stored.erasedAt || stored.contentHash !== task.inputHash
      || stored.sceneCode !== task.sceneCode || stored.sceneVersion !== task.sceneVersion
      || stored.revision !== task.inputRevision || stored.expiresAt <= initial.now) throw denied();
    const command = { taskId: task.id, expectedRevision: task.revision, to: 'succeeded' as const, reason: 'completed' as const };
    // The owning Core transaction must roll this reservation back on any failure.
    const steps = await lockTaskTransition(native, initial, task, command, () => undefined);
    const runs = await native.aiRun.findMany({ where: key, orderBy: { sequence: 'asc' }, take: 33 });
    const run = runs.at(-1), origin = runs[0];
    if (!run || !origin || runs.length > 32 || runs.length !== run.sequence || run.sequence < 2
      || runs.some((row, index) => row.sequence !== index + 1 || row.actorKind !== initial.actorKind || row.actorId !== initial.actorId
        || row.id !== run.id && row.status !== 'SUCCEEDED')
      || run.id !== delivery.runId || run.status !== 'RUNNING' || run.revision !== 1 || !run.fencingToken.equals(0)
      || run.leaseOwnerId !== null || run.leaseExpiresAt !== null || run.inputReceiptId !== delivery.receiptId
      || run.resourceOriginRunId !== origin.id || origin.inputReceiptId !== null || origin.resourceOriginRunId !== null
      || steps.length !== run.sequence - 1
      || runs.slice(0, -1).some(parent => steps.filter(step => step.runId === parent.id).length !== 1)
      || steps.some(step => step.status !== 'SUCCEEDED' || step.effect !== 'NONE' || step.runId === run.id)) throw conflict();
    const empty = { ...key, runId: run.id };
    if (await native.aiTaskRunPlan.findFirst({ where: empty }) || await native.aiTaskActionInput.findFirst({ where: empty })
      || await native.aiTaskResultArtifact.findFirst({ where: empty }) || await native.aiGatewayInvocation.findFirst({ where: empty })
      || await native.aiTaskExecutionBudget.findFirst({ where: empty }) || await native.aiTaskExecutionCharge.findFirst({ where: empty })
      || await native.aiTaskRunPreparation.findFirst({ where: empty }) || await native.aiTaskRunOverhead.findFirst({ where: empty })
      || await native.aiBudgetReservation.findFirst({ where: { scopeId: key.scopeId, runId: run.id } })) throw conflict();
    const receipt = await native.aiTaskInputReceipt.findUnique({ where: { scopeId_taskId_id: { ...key, id: delivery.receiptId } } });
    if (!receipt || receipt.requestId !== delivery.requestId || receipt.actorKind !== initial.actorKind
      || receipt.actorId !== initial.actorId || receipt.audience !== initial.audience
      || receipt.consumedTaskRevision !== delivery.expectedRevision || !receipt.consumedAt) throw denied();
    const root = await native.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: origin.id } } });
    const parsed = root && aiTaskRunPlanSchema.safeParse(root.payload), plan = parsed && parsed.success ? parsed.data : undefined;
    const goal = plan?.goalPlan?.goal, criterion = goal?.completionCriteria[0];
    if (!root || !plan || plan.taskId !== task.id || plan.runId !== origin.id || hash(plan) !== root.planHash
      || !goal || goal.rootTaskId !== task.id || hash(goal.source) !== hash(delivery.source)
      || goal.frozenScope.tenantId !== initial.scope.tenantId || goal.frozenScope.workspaceId !== initial.scope.workspaceId
      || !goal.frozenScope.coreIds.includes(delivery.capability.coreId) || goal.budgetCeiling.resourceOriginRunId !== origin.id
      || goal.criteriaState !== 'defined' || goal.completionCriteria.length !== 1 || !criterion
      || criterion.id !== delivery.criterionId || criterion.kind !== 'scheme_output'
      || criterion.capability.coreId !== delivery.capability.coreId || criterion.capability.id !== delivery.capability.id
      || criterion.evidencePolicy !== delivery.evidencePolicy || criterion.verificationSource !== 'original_input_operation') throw unavailable();
    await verifier.assertOriginalEvidence(native, structuredClone({ access: initial, scopeId: task.scopeId,
      sceneCode: task.sceneCode, sceneVersion: task.sceneVersion, originRunId: origin.id, runSequence: run.sequence, goal }));
    const charges = await native.aiTaskExecutionCharge.findMany({ where: key, take: 5001 });
    // Measured preparation/overhead remains legitimate ACTIVE_MS without a Step.
    // Unresolved charges never become released simply because a result exists.
    if (charges.length > 5000 || charges.some(row => row.status !== 'RECORDED' || row.actualAmount === null
      || row.actualAmount < 0n || row.actualAmount > row.amount || !row.evidenceRef
      || !runs.some(parent => parent.id === row.runId && parent.id !== run.id)
      || (row.stepId === null ? row.resource !== 'ACTIVE_MS' || row.actionId !== null
        || row.stepFingerprint !== null || row.gatewayInvocationId !== null : !steps.some(step => step.id === row.stepId)))) throw unavailable();
    for (const step of steps) {
      const measured = charges.filter(row => row.stepId === step.id);
      if (!taskStepChargesValid(measured, true) || measured.some(row => row.runId !== step.runId || row.actionId !== step.actionId
        || row.stepFingerprint !== step.requestFingerprint)) throw unavailable();
    }
    const current = await tasks.resolveAccess(task.id, 'transition_task');
    if (current.bindingKey !== initial.bindingKey) throw denied();
    if ((await native.aiRun.updateMany({ where: { ...empty, id: run.id, status: 'RUNNING', revision: run.revision,
      fencingToken: run.fencingToken, leaseOwnerId: null, leaseExpiresAt: null, actorId: current.actorId, actorKind: current.actorKind },
      data: { status: 'SUCCEEDED', endedAt: current.now, revision: { increment: 1 }, fencingToken: { increment: 1 } } })).count !== 1) throw conflict();
    return recordTaskTransition(native, initial, task, steps, command, false,
      () => tasks.resolveAccess(task.id, 'transition_task'), { decide: evaluateAiTaskTransitionDraft,
        payload: () => ({ originalInputDelivery: witness(delivery) }) });
  });
}

/** Observe the original transition after independently reading the authorized
 * Core receipt. This never writes/backfills a transition or repeats Core work. */
export async function readOriginalInputDeliveryCompletion(db: Pick<PrismaClient, 'aiTask' | 'aiRun' | 'aiTaskEvent'>,
  tasks: Tasks, value: AiTaskOriginalInputDelivery): Promise<boolean> {
  const delivery = parse(value), access = await tasks.resolveAccess(delivery.taskId, 'read_metadata');
  const task = await db.aiTask.findFirst({ where: access.where });
  if (!task || task.id !== delivery.taskId || task.inputRef !== delivery.source.inputRef
    || task.inputHash !== delivery.source.inputHash || task.inputRevision !== delivery.source.inputRevision) throw denied();
  const key = { scopeId: task.scopeId, taskId: task.id };
  const event = await db.aiTaskEvent.findFirst({ where: { ...key, taskRevision: delivery.expectedRevision + 1, type: 'task.transition' } });
  const run = await db.aiRun.findFirst({ where: { ...key, id: delivery.runId } });
  const payload = event?.payload as { data?: { from?: string; to?: string; reason?: string }; originalInputDelivery?: unknown;
    initiator?: { actorKind?: string; actorId?: string } } | undefined;
  const observed = !!event && task.status === 'SUCCEEDED' && task.revision === delivery.expectedRevision + 1
    && task.eventCursor === event.cursor && run?.status === 'SUCCEEDED' && run.inputReceiptId === delivery.receiptId
    && payload?.data?.from === 'running' && payload.data.to === 'succeeded' && payload.data.reason === 'completed'
    && payload.initiator?.actorKind === access.actorKind && payload.initiator.actorId === access.actorId
    && payload.originalInputDelivery !== undefined && hash(payload.originalInputDelivery) === hash(witness(delivery));
  const closing = await db.aiTask.findFirst({ where: access.where });
  if (!closing || closing.status !== task.status || closing.revision !== task.revision || closing.eventCursor !== task.eventCursor
    || closing.inputRef !== task.inputRef || closing.inputHash !== task.inputHash || closing.inputRevision !== task.inputRevision) throw conflict();
  if ((await tasks.resolveAccess(task.id, 'read_metadata')).bindingKey !== access.bindingKey) throw denied();
  return observed;
}
