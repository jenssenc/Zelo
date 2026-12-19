/** One persisted Run plan and lease fence for public and Rental hosts.
 * A plan is evidence for the original Run, never an executor or a replacement quota. */
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import type { Prisma, PrismaClient, AiTaskStatus } from '@prisma/client';
import { z } from 'zod';
import type { AiTaskPreparationDefinition, AiTaskRunnerLease, AiTaskRunnerPlan, AiTaskRunnerTaskMetadata } from '@rental-os/platform-server/ai-runtime';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { isAiGoalPlan, isAiGoalPlanBoundToRun, type AiGoalPlanDraft } from '@rental-os/platform-contracts/ai-goal-plan';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from '../../task-transactions';
import { AiTaskExecutionBudgetError, isRecoveryTimeLease } from '../task-execution-budget.ports';
import type { AiTaskExecutionScopeSource } from './task-execution-budget.repository';

type Db = Pick<PrismaClient, '$transaction' | 'aiTask' | 'aiRun' | 'aiTaskRunPlan' | 'aiTaskInputRequest' | 'aiTaskInputReceipt'>;
type Tx = Prisma.TransactionClient;
type RunAccess = 'work' | 'settle' | 'accounting' | 'recovery_time';
const unavailable = () => new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
const denied = () => new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
const conflict = () => new AiTaskExecutionBudgetError('AI_REVISION_CONFLICT');
const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);

export const aiTaskRunnerLimitsSchema = z.object({ maxSteps: z.number().int().min(1).max(1000), maxCalls: z.number().int().min(1).max(1000), maxConcurrent: z.literal(1),
  maxTotalMs: z.number().int().min(1).max(86400000), maxStepMs: z.number().int().min(1).max(86400000), maxOutputBytes: z.number().int().min(1).max(16777216) }).strict();
export function isAiTaskRunPlanBounded(plan: Pick<AiTaskRunnerPlan, 'steps' | 'limits'>) {
  return plan.steps.length <= plan.limits.maxSteps && plan.limits.maxStepMs <= plan.limits.maxTotalMs
    && new Set(plan.steps.map(step => step.registrationRef)).size === plan.steps.length;
}
export const aiTaskRunPlanObjectSchema = z.object({ taskId: id.max(36), runId: id.max(36), taskRevision: z.number().int().min(1).max(4294967294),
  steps: z.array(z.object({ registrationRef: id, operation: z.enum(['readonly', 'idempotent', 'external_unknown']), toolCode: id, toolVersion: id }).strict()).max(1000),
  limits: aiTaskRunnerLimitsSchema, goalPlan: z.custom<AiGoalPlanDraft>(isAiGoalPlan).optional()
}).strict();
export const aiTaskRunPlanSchema = aiTaskRunPlanObjectSchema.refine(isAiTaskRunPlanBounded).refine(isAiGoalPlanBoundToRun);

const planProofSchema = z.object({ authorityHash: z.string().regex(/^[a-f0-9]{64}$/u), policyVersion: id.max(64), expiresAt: z.string().datetime({ offset: true }) }).strict();
export interface TaskRunPlanAuthority {
  /** Check the published plan; a supplied Native owns every read for this check. */
  authorize(plan: Readonly<AiTaskRunnerPlan>, lease: Readonly<AiTaskRunnerLease>, tx?: Tx): Promise<z.infer<typeof planProofSchema>>;
  /** Authorizes a bounded preparation interval without authorizing execution. */
  authorizePreparation?(definition: AiTaskPreparationDefinition, lease: AiTaskRunnerLease, tx?: Tx): Promise<z.infer<typeof planProofSchema>>;
  /** Original same-store producer only; new metadata cannot be supplied by a
   * model or backfilled onto an existing immutable plan. */
  prepareGoalPlan?(plan: Readonly<AiTaskRunnerPlan>, lease: Readonly<AiTaskRunnerLease>): Promise<AiGoalPlanDraft | undefined>;
  /** Required whenever goalPlan is present, including before each new action.
   * Original receipt-only reconciliation does not require today's new-work policy. */
  authorizeGoalPlan?(plan: Readonly<AiTaskRunnerPlan>, lease: Readonly<AiTaskRunnerLease>, tx?: Tx): Promise<void>;
}

/** Optional server-owned proof for an explicit operator model-control Run.
 * Returns the original saved resource plan, never a new allowance or a grant.
 * Ordinary and human-answer runs keep their existing lineage reader. */
export type AiTaskControlResourceOrigin = (key: { scopeId: string; taskId: string; runId: string;
  resourceOriginRunId: string }, tx?: Tx) => Promise<AiTaskRunnerPlan>;

/** Original preparation lineage only. Authorization remains with the owning
 * preparation/read participant; this helper opens no transaction or write. */
export async function readOriginalPreparationOrigin(database: Pick<Db, 'aiRun' | 'aiTaskRunPlan' | 'aiTaskInputReceipt' | 'aiTaskInputRequest'>, authority: TaskRunPlanAuthority,
  controlResourceOrigin: AiTaskControlResourceOrigin | undefined, nativeScope: boolean,
  definition: AiTaskPreparationDefinition, lease: AiTaskRunnerLease, scopeId: string, transaction?: Tx) {
    const native = nativeScope ? transaction : undefined, db = native ?? database;
    const key = { scopeId, taskId: lease.taskId };
    const run = await db.aiRun.findFirst({ where: { ...key, id: lease.runId } });
    if (!run || run.id !== lease.runId || run.scopeId !== scopeId || run.taskId !== lease.taskId) throw denied();
    const currentDefinition = run.id === definition.runId;
    if (currentDefinition && run.inputReceiptId == null && run.resourceOriginRunId == null) {
      if (run.sequence !== 1) throw denied();
      return definition;
    }
    // A registered successor host may prepare a different formal action after
    // clarification. Its current plan is not a new cumulative resource origin.
    // Preserve the exact original answer/parent chain before accepting either.
    const originId = run.resourceOriginRunId;
    if (run.inputReceiptId == null && originId && run.sequence > 1 && controlResourceOrigin) {
      if (run.actorKind !== 'USER' || (!currentDefinition && originId !== definition.runId)) throw denied();
      const original = aiTaskRunPlanSchema.parse(await controlResourceOrigin({ ...key, runId: run.id,
        resourceOriginRunId: originId }, native));
      const saved = await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: originId } } });
      if (!saved || saved.scopeId !== scopeId || saved.taskId !== lease.taskId || saved.runId !== originId
        || original.taskId !== lease.taskId || original.runId !== originId
        || saved.planHash !== requestFingerprint(saved.payload) || saved.planHash !== requestFingerprint(original)
        || (currentDefinition ? typeof authority.authorizePreparation !== 'function'
          || Object.entries(original.limits).some(([name, ceiling]) => definition.limits[name as keyof typeof definition.limits] > ceiling)
          : requestFingerprint(original.steps) !== requestFingerprint(definition.steps)
            || requestFingerprint(original.limits) !== requestFingerprint(definition.limits))) throw denied();
      return original;
    }
    if (!run.inputReceiptId || !originId || run.sequence < 2
      || (!currentDefinition && originId !== definition.runId)) throw denied();
    const receipt = await db.aiTaskInputReceipt.findUnique({ where: { scopeId_taskId_id: { ...key, id: run.inputReceiptId } } });
    const request = receipt && await db.aiTaskInputRequest.findUnique({ where: { scopeId_taskId_id: { ...key, id: receipt.requestId } } });
    if (!receipt || receipt.id !== run.inputReceiptId || receipt.scopeId !== scopeId || receipt.taskId !== lease.taskId
      || receipt.actorKind !== run.actorKind || receipt.actorId !== run.actorId || !receipt.consumedAt || !receipt.consumedTaskRevision
      || !request || request.id !== receipt.requestId || request.scopeId !== scopeId || request.taskId !== lease.taskId
      || request.status !== 'CONSUMED' || request.planHash !== receipt.planHash
      || request.waitingTaskRevision + 1 !== receipt.consumedTaskRevision) throw denied();
    const parent = await db.aiRun.findFirst({ where: { ...key, id: request.runId } });
    const origin = await db.aiRun.findFirst({ where: { ...key, id: originId } });
    if (!parent || parent.scopeId !== scopeId || parent.taskId !== lease.taskId || parent.id !== request.runId
      || parent.sequence + 1 !== run.sequence || parent.status !== 'SUCCEEDED'
      || (parent.resourceOriginRunId ?? parent.id) !== originId
      || !origin || origin.id !== originId || origin.scopeId !== scopeId || origin.taskId !== lease.taskId
      || origin.sequence !== 1 || origin.status !== 'SUCCEEDED' || origin.inputReceiptId != null || origin.resourceOriginRunId != null) throw denied();
    const saved = await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: origin.id } } });
    if (!saved || saved.scopeId !== scopeId || saved.taskId !== lease.taskId || saved.runId !== origin.id
      || requestFingerprint(saved.payload) !== saved.planHash) throw denied();
    const original = aiTaskRunPlanSchema.parse(saved.payload);
    if (original.taskId !== definition.taskId || original.runId !== originId) throw denied();
    if (currentDefinition) {
      // Only a real preparation authorizer can admit an unpublished successor
      // action. Its limits cannot exceed the original frozen plan; accounting
      // below still uses that original plan's fingerprint and ceilings.
      if (typeof authority.authorizePreparation !== 'function'
        || Object.entries(original.limits).some(([name, ceiling]) => definition.limits[name as keyof typeof definition.limits] > ceiling)) throw denied();
    } else if (requestFingerprint(original.steps) !== requestFingerprint(definition.steps)
      || requestFingerprint(original.limits) !== requestFingerprint(definition.limits)) throw denied();
    return original;
}

type PlanRead = (lease: AiTaskRunnerLease, native: Tx, task?: AiTaskRunnerTaskMetadata) => Promise<{
  scopeId: string; plan: AiTaskRunnerPlan; origin: AiTaskRunnerPlan;
}>;
type PreparationReads = {
  start(lease: AiTaskRunnerLease, definition: AiTaskPreparationDefinition | undefined, native: Tx): Promise<{
    scopeId: string; definition: AiTaskPreparationDefinition; origin: Awaited<ReturnType<typeof readOriginalPreparationOrigin>>;
  }>;
  plan(task: AiTaskRunnerTaskMetadata, lease: AiTaskRunnerLease, native: Tx): Promise<AiTaskRunnerPlan>;
  origin(plan: AiTaskRunnerPlan, lease: AiTaskRunnerLease, native: Tx): Promise<AiTaskRunnerPlan>;
};
const planReaders = new WeakMap<object, { database: object; boundary: object; read: PlanRead; accounting: PlanRead; preparation: PreparationReads }>();
const planReadTokens = new WeakMap<object, { repository: object; read: PlanRead; accounting: PlanRead }>();
const preparationTokens = new WeakMap<object, { repository: object; participant: object; reads: PreparationReads }>();

/** Only the strict factory issues an opaque participant for this exact original
 * repository. No method name, subclass, request flag or arbitrary callback opts in. */
export function originalTaskRunPlanObservation(repository: object, boundary: object): object | undefined {
  const registered = planReaders.get(repository);
  if (!registered || registered.boundary !== boundary || !isStrictAiTaskTransactionBoundary(boundary)) return undefined;
  const token = Object.freeze({});
  planReadTokens.set(token, { repository, read: registered.read, accounting: registered.accounting });
  return token;
}
export function consumeOriginalTaskRunPlanObservation(token: object, repository: object): PlanRead {
  const registered = planReadTokens.get(token);
  if (!registered || registered.repository !== repository) throw unavailable();
  return registered.read;
}
/** A separate original-accounting reader. The work port cannot select this
 * purpose, and the reader rejects any nonempty or recovery-time lease. */
export function consumeOriginalTaskRunAccountingObservation(token: object, repository: object): PlanRead {
  const registered = planReadTokens.get(token);
  if (!registered || registered.repository !== repository) throw unavailable();
  return registered.accounting;
}

/** Internal factory handshake, separate from work-plan observations. The
 * preparation module supplies its privately registered original instance. */
export function originalTaskRunPreparationObservation(repository: object, boundary: object, participant: object, database: object): object | undefined {
  const registered = planReaders.get(repository);
  if (!registered || registered.database !== database || registered.boundary !== boundary || !isStrictAiTaskTransactionBoundary(boundary)) return undefined;
  const token = Object.freeze({});
  preparationTokens.set(token, { repository, participant, reads: registered.preparation });
  return token;
}
export function consumeOriginalTaskRunPreparationObservation(token: object, repository: object, participant: object): PreparationReads {
  const registered = preparationTokens.get(token);
  if (!registered || registered.repository !== repository || registered.participant !== participant) throw unavailable();
  preparationTokens.delete(token);
  return registered.reads;
}

export class TaskRunPlanRepository<Database extends Db = Db> {
  constructor(protected readonly db: Database, private readonly scopes: AiTaskExecutionScopeSource,
    private readonly planAuthority: TaskRunPlanAuthority, protected readonly wall: () => Date,
    private readonly controlResourceOrigin: AiTaskControlResourceOrigin | undefined,
    private readonly transactions: Pick<AiTaskTransactionBoundary<Tx>, 'withAiTaskTransaction'>,
    protected readonly nativeScope = false) {
    if (typeof db?.$transaction !== 'function' || typeof db?.aiTaskRunPlan?.findUnique !== 'function'
      || typeof scopes?.resolve !== 'function' || typeof planAuthority?.authorize !== 'function') throw unavailable();
    // Registration alone cannot select the observation. The strict resource
    // factory must issue its token and give it only to the two original readers.
    // An external control-origin callback retains the complete legacy route.
    if (new.target === TaskRunPlanRepository && nativeScope && !controlResourceOrigin
      && isStrictAiTaskTransactionBoundary(transactions))
      planReaders.set(this, { database: db, boundary: transactions, read: this.readWorkPlan.bind(this),
        accounting: this.readAccountingPlan.bind(this), preparation: Object.freeze({
        start: this.readPreparationStart.bind(this), plan: this.readPreparationPlan.bind(this),
        origin: this.readPreparationWorkOrigin.bind(this)
      }) });
  }

  private async authorize(plan: AiTaskRunnerPlan, lease: AiTaskRunnerLease, transaction?: Tx) {
    const native = this.nativeScope ? transaction : undefined;
    if (plan.goalPlan) {
      if (!this.planAuthority.authorizeGoalPlan) throw unavailable();
      await this.planAuthority.authorizeGoalPlan(structuredClone(plan), structuredClone(lease), transaction);
    }
    return this.planAuthority.authorize(structuredClone(plan), structuredClone(lease), native);
  }

  protected async access(lease: AiTaskRunnerLease, mode: RunAccess = 'work', transaction?: Tx) {
    lease = structuredClone(lease);
    if (!lease || !id.max(36).safeParse(lease.taskId).success || !id.max(36).safeParse(lease.runId).success || !id.safeParse(lease.holderId).success
      || !/^[1-9][0-9]{0,19}$/u.test(lease.fencingToken) || !Number.isSafeInteger(lease.revision) || lease.revision < 1) throw denied();
    if (mode === 'recovery_time' && (!this.nativeScope || !isRecoveryTimeLease(lease))
      || this.nativeScope && mode === 'work' && 'purpose' in lease && lease.purpose === 'recovery_only') throw denied();
    const operation = mode === 'recovery_time' ? 'recovery_time' : mode === 'accounting' && lease.expiresAt === '' ? 'settle_released_run'
      : this.nativeScope && mode !== 'work' ? 'settle' : 'write';
    const access = structuredClone(await this.scopes.resolve(lease.taskId, lease, operation, this.nativeScope ? transaction : undefined));
    if (!access?.scopeId || access.taskWhere?.id !== lease.taskId || !access.bindingKey) throw denied();
    return access;
  }

  protected async held(db: Pick<PrismaClient, 'aiTask' | 'aiRun'>, lease: AiTaskRunnerLease,
    before: Awaited<ReturnType<TaskRunPlanRepository['access']>>, locked = false, mode: RunAccess = 'work', transaction?: Tx) {
    const current = await this.access(lease, mode, transaction);
    if (current.bindingKey !== before.bindingKey || current.scopeId !== before.scopeId) throw denied();
    return this.heldRows(db, lease, current, locked, mode);
  }

  /** Row fences only. Never exposed as an authorization or callback port. */
  protected async heldRows(db: Pick<PrismaClient, 'aiTask' | 'aiRun'>, lease: AiTaskRunnerLease,
    current: Awaited<ReturnType<TaskRunPlanRepository['access']>>, locked = false, mode: RunAccess = 'work') {
    const statuses: AiTaskStatus[] = mode === 'accounting'
      ? ['QUEUED', 'RUNNING', 'SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'CANCELLED']
      : mode === 'recovery_time' ? ['RUNNING'] : ['QUEUED', 'RUNNING'];
    const task = await db.aiTask.findFirst({ where: { AND: [current.taskWhere, { scopeId: current.scopeId }] }, select: { id: true, scopeId: true } });
    const receiptOnly = mode === 'accounting' && lease.expiresAt === '';
    const run = await db.aiRun.findFirst({ where: { scopeId: current.scopeId, taskId: lease.taskId, id: lease.runId,
      fencingToken: new prismaRuntime.Decimal(lease.fencingToken), revision: lease.revision, status: { in: statuses },
      ...(receiptOnly ? { OR: [{ status: { in: ['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'CANCELLED'] } },
        { leaseOwnerId: lease.holderId, leaseExpiresAt: { gt: this.wall() } },
        { leaseOwnerId: null, leaseExpiresAt: null }] }
        : { leaseOwnerId: lease.holderId, leaseExpiresAt: { gt: this.wall() } }) },
      select: { id: true, scopeId: true, taskId: true, leaseOwnerId: true, fencingToken: true, revision: true, status: true, leaseExpiresAt: true,
        inputReceiptId: true, resourceOriginRunId: true, sequence: true, actorKind: true, actorId: true } });
    // A released or terminal receipt is not a held execution lease. It can
    // verify original measured time, never reserve or enter ordinary marker writes.
    const terminalReceipt = receiptOnly && run && (!['QUEUED', 'RUNNING'].includes(run.status)
      || run.leaseOwnerId === null && run.leaseExpiresAt === null);
    if (!task || task.id !== lease.taskId || task.scopeId !== current.scopeId || !run || run.id !== lease.runId
      || run.scopeId !== current.scopeId || run.taskId !== lease.taskId
      || run.fencingToken.toFixed(0) !== lease.fencingToken || run.revision !== lease.revision || !statuses.includes(run.status)
      || terminalReceipt && locked
      || !terminalReceipt && (run.leaseOwnerId !== lease.holderId || !run.leaseExpiresAt || run.leaseExpiresAt <= this.wall()
        || lease.expiresAt && Date.parse(lease.expiresAt) !== run.leaseExpiresAt.getTime())) throw denied();
    if (locked && (await db.aiRun.updateMany({ where: { scopeId: current.scopeId, taskId: lease.taskId, id: lease.runId,
      leaseOwnerId: lease.holderId, fencingToken: new prismaRuntime.Decimal(lease.fencingToken), revision: lease.revision,
      status: { in: statuses }, leaseExpiresAt: { gt: this.wall() } }, data: { revision: lease.revision } })).count !== 1) throw denied();
    return run;
  }

  /** One work-purpose read with full current authorization on entry and exit.
   * Nothing escapes until the final owner/lease/time checks complete. No result
   * or authorization is retained for another read, transaction or writer. */
  private async readWorkPlan(leaseValue: AiTaskRunnerLease, native: Tx, provided?: AiTaskRunnerTaskMetadata) {
    const lease = structuredClone(leaseValue), task = provided && structuredClone(provided);
    if (!this.nativeScope || !native || '$transaction' in native || this.controlResourceOrigin
      || isRecoveryTimeLease(lease) || 'purpose' in lease && lease.purpose === 'recovery_only'
      || task && task.taskId !== lease.taskId) throw denied();
    const before = await this.access(lease, 'work', native);
    await this.heldRows(native, lease, before);
    const readTask = (access: typeof before) => native.aiTask.findFirst({ where: {
      AND: [access.taskWhere, { scopeId: access.scopeId }] }, select: {
      id: true, scopeId: true, revision: true, status: true, cancelRequestedAt: true } });
    const current = await readTask(before);
    if (!current || current.id !== lease.taskId || current.scopeId !== before.scopeId
      || !Number.isSafeInteger(current.revision) || current.revision < 1 || current.revision >= 0xffffffff
      || current.cancelRequestedAt !== null || !['QUEUED', 'RUNNING'].includes(current.status)
      || task && (task.revision !== current.revision || task.status !== current.status.toLowerCase()
        || task.cancelRequestedAt !== null)) throw denied();
    // Keep the original current plan authority, including its Native host checks.
    const saved = await this.currentPlan(native, lease, before.scopeId, false, native);
    await this.heldRows(native, lease, before);
    const plan = { ...saved, taskRevision: current.revision };
    const origin = await this.originRows(plan, lease, before, native,
      () => this.heldRows(native, lease, before), native);
    const after = await this.access(lease, 'work', native);
    if (after.scopeId !== before.scopeId || after.bindingKey !== before.bindingKey) throw denied();
    const final = await readTask(after);
    if (!final || final.id !== current.id || final.scopeId !== current.scopeId || final.revision !== current.revision
      || final.status !== current.status || final.cancelRequestedAt !== null) throw denied();
    await this.heldRows(native, lease, after);
    return { scopeId: before.scopeId, plan, origin };
  }

  private preparationNative(native: Tx) {
    if (!this.nativeScope || !native || '$transaction' in native || this.controlResourceOrigin) throw denied();
  }

  private async preparationTask(native: Tx, lease: AiTaskRunnerLease,
    access: Awaited<ReturnType<TaskRunPlanRepository['access']>>) {
    const task = await native.aiTask.findFirst({ where: { AND: [access.taskWhere, { scopeId: access.scopeId }] },
      select: { id: true, scopeId: true, revision: true, status: true, cancelRequestedAt: true } });
    if (!task || task.id !== lease.taskId || task.scopeId !== access.scopeId
      || !Number.isSafeInteger(task.revision) || task.revision < 1 || task.revision >= 0xffffffff) throw denied();
    return task;
  }

  /** Immutable resource lineage for the original reconciliation policy only.
   * No current work admission, reservation or recovery-time grant is derived. */
  private async readAccountingPlan(leaseValue: AiTaskRunnerLease, native: Tx, provided?: AiTaskRunnerTaskMetadata) {
    const lease = structuredClone(leaseValue), metadata = provided && structuredClone(provided);
    this.preparationNative(native);
    if (lease.expiresAt !== '' || 'purpose' in lease && lease.purpose === 'recovery_only'
      || metadata && metadata.taskId !== lease.taskId) throw denied();
    const before = await this.access(lease, 'accounting', native);
    await this.heldRows(native, lease, before, false, 'accounting');
    const task = await this.preparationTask(native, lease, before);
    if (metadata && (task.revision !== metadata.revision || task.status.toLowerCase() !== metadata.status
      || (task.cancelRequestedAt?.toISOString() ?? null) !== metadata.cancelRequestedAt)) throw denied();
    const saved = await this.currentPlan(native, lease, before.scopeId, true, native);
    await this.heldRows(native, lease, before, false, 'accounting');
    const plan = { ...saved, taskRevision: task.revision };
    const origin = await this.originRows(plan, lease, before, native,
      () => this.heldRows(native, lease, before, false, 'accounting'), native);
    const after = await this.access(lease, 'accounting', native);
    if (after.scopeId !== before.scopeId || after.bindingKey !== before.bindingKey) throw denied();
    const current = await this.preparationTask(native, lease, after);
    if (current.revision !== task.revision || current.status !== task.status
      || current.cancelRequestedAt?.getTime() !== task.cancelRequestedAt?.getTime()) throw denied();
    await this.heldRows(native, lease, after, false, 'accounting');
    return { scopeId: before.scopeId, plan, origin };
  }

  private async finishPreparationRead(native: Tx, lease: AiTaskRunnerLease, mode: 'work' | 'settle',
    before: Awaited<ReturnType<TaskRunPlanRepository['access']>>,
    task: Awaited<ReturnType<TaskRunPlanRepository['preparationTask']>>) {
    const after = await this.access(lease, mode, native);
    if (after.scopeId !== before.scopeId || after.bindingKey !== before.bindingKey) throw denied();
    const current = await this.preparationTask(native, lease, after);
    if (current.revision !== task.revision || current.status !== task.status
      || current.cancelRequestedAt?.getTime() !== task.cancelRequestedAt?.getTime()) throw denied();
    await this.heldRows(native, lease, after, false, mode);
  }

  /** Initial preparation facts only. Admission and every marker/budget writer
   * occur after this group's exit authority; no authorization leaves the group. */
  private async readPreparationStart(leaseValue: AiTaskRunnerLease, provided: AiTaskPreparationDefinition | undefined, native: Tx) {
    const lease = structuredClone(leaseValue);
    this.preparationNative(native);
    const before = await this.access(lease, 'work', native);
    const task = await this.preparationTask(native, lease, before);
    if (task.status !== 'RUNNING' || task.cancelRequestedAt !== null) throw denied();
    await this.heldRows(native, lease, before);
    let definition = provided && structuredClone(provided);
    if (!definition) {
      const saved = await this.currentPlan(native, lease, before.scopeId, false, native);
      await this.heldRows(native, lease, before);
      const plan = { ...saved, taskRevision: task.revision };
      const origin = await this.originRows(plan, lease, before, native, () => this.heldRows(native, lease, before), native);
      definition = { taskId: origin.taskId, runId: origin.runId, steps: structuredClone(origin.steps), limits: structuredClone(origin.limits),
        bindingHash: requestFingerprint({ version: 'existing-plan-preparation-1', plan: requestFingerprint(origin) }) };
    }
    if (definition.taskId !== lease.taskId) throw denied();
    const origin = await readOriginalPreparationOrigin(this.db, this.planAuthority, undefined, true,
      definition, lease, before.scopeId, native);
    await this.finishPreparationRead(native, lease, 'work', before, task);
    return { scopeId: before.scopeId, definition, origin };
  }

  /** The measurement's saved-plan read retains settle/originalOnly. It never
   * substitutes current work admission for original accounting evidence. */
  private async readPreparationPlan(value: AiTaskRunnerTaskMetadata, leaseValue: AiTaskRunnerLease, native: Tx) {
    const task = structuredClone(value), lease = structuredClone(leaseValue);
    this.preparationNative(native);
    const before = await this.access(lease, 'settle', native);
    await this.heldRows(native, lease, before, false, 'settle');
    const current = await this.preparationTask(native, lease, before);
    if (current.id !== task.taskId || current.revision !== task.revision) throw denied();
    const plan = await this.currentPlan(native, lease, before.scopeId, true, native);
    if (plan.taskId !== task.taskId) throw denied();
    await this.finishPreparationRead(native, lease, 'settle', before, current);
    return { ...plan, taskRevision: task.revision };
  }

  /** Separate work-purpose lineage read, after settle has completed. This does
   * not reuse its authorization and does not call admission or a writer. */
  private async readPreparationWorkOrigin(value: AiTaskRunnerPlan, leaseValue: AiTaskRunnerLease, native: Tx) {
    const plan = aiTaskRunPlanSchema.parse(structuredClone(value)), lease = structuredClone(leaseValue);
    this.preparationNative(native);
    const before = await this.access(lease, 'work', native);
    const task = await this.preparationTask(native, lease, before);
    const origin = await this.originRows(plan, lease, before, native, () => this.heldRows(native, lease, before), native);
    await this.finishPreparationRead(native, lease, 'work', before, task);
    return origin;
  }

  protected async locked<T>(lease: AiTaskRunnerLease,
    consume: (tx: Tx, access: Awaited<ReturnType<TaskRunPlanRepository['access']>>) => Promise<T>,
    mode: RunAccess = 'work') {
    lease = structuredClone(lease);
    const access = await this.access(lease, mode);
    try {
      return await this.db.$transaction(async tx => {
        const work = async () => {
          await tx.$queryRaw(prismaRuntime.sql`SELECT id FROM ai_tasks WHERE "scopeId" = ${access.scopeId} AND id = ${lease.taskId} FOR UPDATE`);
          await tx.$queryRaw(prismaRuntime.sql`SELECT id FROM ai_runs WHERE "scopeId" = ${access.scopeId} AND "taskId" = ${lease.taskId} AND id = ${lease.runId} FOR UPDATE`);
          await this.held(tx, lease, access, true, mode, tx);
          const result = await consume(tx, access);
          await this.held(tx, lease, access, true, mode, tx);
          return result;
        };
        if (mode === 'work' || this.nativeScope) return this.transactions.withAiTaskTransaction(tx,
          { kind: mode === 'work' ? 'task' : 'task_control', taskId: lease.taskId }, work);
        return work();
      }, { isolationLevel: prismaRuntime.TransactionIsolationLevel.Serializable, maxWait: 2500, timeout: 5000 });
    } catch (error) {
      if (error instanceof AiTaskExecutionBudgetError) throw error;
      throw new AiTaskExecutionBudgetError('AI_STORAGE_UNAVAILABLE');
    }
  }

  /** Internal resource participant: execute no business/model callback in this transaction. */
  withHeldRun<T>(lease: AiTaskRunnerLease, participant: (tx: Prisma.TransactionClient, scopeId: string) => Promise<T>) {
    return this.locked(lease, (tx, access) => participant(tx, access.scopeId));
  }

  /** Infrastructure-only read observation. Keep repeated scope/plan checks on
   * one original Native without the no-op Run update in withHeldRun. Callers
   * may only read: budget commits, markers and effects keep their own boundary.
   * An existing Native is reused; legacy suppliers retain their root reads. */
  async withRunObservation<T>(lease: AiTaskRunnerLease, observe: (tx?: Tx) => Promise<T>, transaction?: Tx): Promise<T> {
    if (!this.nativeScope) return observe();
    if (transaction) return observe(transaction);
    const fixed = structuredClone(lease);
    return this.db.$transaction(tx => this.transactions.withAiTaskTransaction(tx,
      { kind: 'task_control', taskId: fixed.taskId }, () => observe(tx)),
    { isolationLevel: prismaRuntime.TransactionIsolationLevel.Serializable, maxWait: 2500, timeout: 5000 });
  }

  async assertHeldRun(lease: AiTaskRunnerLease, transaction?: Tx): Promise<string> {
    if (this.nativeScope && !transaction) return this.withRunObservation(lease, tx => this.assertHeldRun(lease, tx));
    const native = this.nativeScope ? transaction : undefined;
    const access = await this.access(lease, 'work', native);
    await this.held(native ?? this.db, lease, access, false, 'work', native);
    return access.scopeId;
  }

  /** Original time receipts only. A nonempty deadline still needs the exact
   * live holder; empty released/terminal observation can read saved measurements
   * after release/expiry, never capture, prepare, dispatch or write a new marker. */
  async assertAccountingRun(lease: AiTaskRunnerLease, transaction?: Tx, mode: 'accounting' | 'recovery_time' = 'accounting'): Promise<string> {
    if (this.nativeScope && !transaction) return this.withRunObservation(lease, tx => this.assertAccountingRun(lease, tx, mode));
    const native = this.nativeScope ? transaction : undefined;
    const access = await this.access(lease, mode, native);
    await this.held(native ?? this.db, lease, access, false, mode, native);
    return access.scopeId;
  }

  async withAccountingRun<T>(lease: AiTaskRunnerLease, participant: (tx: Prisma.TransactionClient, scopeId: string) => Promise<T>,
    mode: 'accounting' | 'recovery_time' = 'accounting') {
    if (!lease.expiresAt) throw denied();
    return this.locked(lease, (tx, access) => participant(tx, access.scopeId), mode);
  }

  /** Infrastructure-only final time participant. A terminal/absent holder alone
   * is insufficient: lock the exact released CAS+1 tuple, recheck current receipt
   * authority, and leave owner/deadline/fence untouched. The caller must also own
   * the original same-process measurement; no tool/model callback belongs here. */
  async withReleasedAccountingRun<T>(before: AiTaskRunnerLease, receipt: { released: true; revision: number },
    participant: (tx: Prisma.TransactionClient, scopeId: string) => Promise<T>) {
    before = structuredClone(before); receipt = structuredClone(receipt);
    if (!before.expiresAt || !Number.isFinite(Date.parse(before.expiresAt)) || receipt?.released !== true
      || !Number.isSafeInteger(receipt.revision) || receipt.revision !== before.revision + 1
      || receipt.revision > 0xffffffff) throw denied();
    const lease = { ...before, revision: receipt.revision, expiresAt: '' }, access = await this.access(lease, 'accounting');
    const key = { scopeId: access.scopeId, taskId: lease.taskId, id: lease.runId, revision: lease.revision,
      fencingToken: new prismaRuntime.Decimal(lease.fencingToken), leaseOwnerId: null, leaseExpiresAt: null };
    try {
      return await this.db.$transaction(async tx => {
        const work = async () => {
          await tx.$queryRaw(prismaRuntime.sql`SELECT id FROM ai_tasks WHERE "scopeId" = ${access.scopeId} AND id = ${lease.taskId} FOR UPDATE`);
          await tx.$queryRaw(prismaRuntime.sql`SELECT id FROM ai_runs WHERE "scopeId" = ${access.scopeId} AND "taskId" = ${lease.taskId} AND id = ${lease.runId} FOR UPDATE`);
          await this.held(tx, lease, access, false, 'accounting', tx);
          // The FOR UPDATE lock already fences this observation. A no-op Prisma
          // update would still change AiRun.updatedAt during original-time closure.
          if (!await tx.aiRun.findFirst({ where: key })) throw denied();
          const result = await participant(tx, access.scopeId);
          await this.held(tx, lease, access, false, 'accounting', tx);
          if (!await tx.aiRun.findFirst({ where: key })) throw denied();
          return result;
        };
        return this.nativeScope
          ? this.transactions.withAiTaskTransaction(tx, { kind: 'task_control', taskId: lease.taskId }, work) : work();
      }, { isolationLevel: prismaRuntime.TransactionIsolationLevel.Serializable, maxWait: 2500, timeout: 5000 });
    } catch (error) {
      if (error instanceof AiTaskExecutionBudgetError) throw error;
      throw new AiTaskExecutionBudgetError('AI_STORAGE_UNAVAILABLE');
    }
  }

  async assertExecutable(lease: AiTaskRunnerLease, transaction?: Tx): Promise<void> {
    lease = structuredClone(lease);
    if (this.nativeScope && !transaction) return this.withRunObservation(lease, tx => this.assertExecutable(lease, tx));
    const native = this.nativeScope ? transaction : undefined;
    const access = await this.access(lease, 'work', native);
    const task = await (native ?? this.db).aiTask.findFirst({ where: { AND: [access.taskWhere, { scopeId: access.scopeId, status: 'RUNNING', cancelRequestedAt: null }] },
      select: { id: true, scopeId: true, status: true, cancelRequestedAt: true } });
    if (!task || task.id !== lease.taskId || task.scopeId !== access.scopeId || task.status !== 'RUNNING' || task.cancelRequestedAt !== null) throw denied();
    await this.held(native ?? this.db, lease, access, false, 'work', native);
  }

  async savePlan(value: AiTaskRunnerPlan, lease: AiTaskRunnerLease,
    publishInputs?: (tx: Tx, scopeId: string) => Promise<void>) {
    let plan = aiTaskRunPlanSchema.parse(structuredClone(value)); lease = structuredClone(lease);
    if (this.planAuthority.prepareGoalPlan) {
      const goalPlan = await this.planAuthority.prepareGoalPlan(plan, lease);
      if (plan.goalPlan && requestFingerprint(plan.goalPlan) !== requestFingerprint(goalPlan ?? null)) throw conflict();
      if (goalPlan) plan = aiTaskRunPlanSchema.parse({ ...plan, goalPlan });
    }
    if (plan.taskId !== lease.taskId || plan.runId !== lease.runId || publishInputs && !this.nativeScope) throw denied();
    const proof = planProofSchema.parse(await this.authorize(plan, lease));
    if (Date.parse(proof.expiresAt) <= this.wall().getTime()) throw denied();
    return this.locked(lease, async (tx, access) => {
      const key = { scopeId: access.scopeId, taskId: lease.taskId, runId: lease.runId };
      const hash = requestFingerprint(plan);
      const prior = await tx.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: key } });
      if (prior && (prior.planHash !== hash || prior.authorityHash !== proof.authorityHash || prior.policyVersion !== proof.policyVersion)) throw conflict();
      const current = planProofSchema.parse(await this.authorize(plan, lease, tx));
      if (current.authorityHash !== proof.authorityHash || current.policyVersion !== proof.policyVersion || Date.parse(current.expiresAt) <= this.wall().getTime()) throw denied();
      if (!prior) {
        // Validate the exact JSON persisted by Prisma. Domain interfaces stay
        // closed, and serialization cannot silently change the original hash.
        const payload: Prisma.InputJsonObject = JSON.parse(JSON.stringify(plan));
        aiTaskRunPlanSchema.parse(payload);
        if (requestFingerprint(payload) !== hash) throw conflict();
        const task = await tx.aiTask.updateMany({ where: { AND: [access.taskWhere, { revision: plan.taskRevision, cancelRequestedAt: null }] }, data: { revision: plan.taskRevision } });
        if (task.count !== 1) throw conflict();
        await publishInputs?.(tx, access.scopeId);
        await tx.aiTaskRunPlan.create({ data: { ...key, planHash: hash, authorityHash: proof.authorityHash, policyVersion: proof.policyVersion, payload } });
      }
      if (this.nativeScope) {
        const final = planProofSchema.parse(await this.authorize(plan, lease, tx));
        if (final.authorityHash !== proof.authorityHash || final.policyVersion !== proof.policyVersion
          || Date.parse(final.expiresAt) <= this.wall().getTime()) throw denied();
      }
      return { planHash: hash, replayed: prior !== null };
    });
  }

  async resolve(task: AiTaskRunnerTaskMetadata, lease: AiTaskRunnerLease, recovery: boolean, accountingOnly = false, transaction?: Tx): Promise<AiTaskRunnerPlan> {
    task = structuredClone(task); lease = structuredClone(lease);
    if (accountingOnly && !recovery) throw denied();
    if (this.nativeScope && !transaction) return this.withRunObservation(lease,
      tx => this.resolve(task, lease, recovery, accountingOnly, tx));
    const native = this.nativeScope ? transaction : undefined, db = native ?? this.db;
    const mode = accountingOnly ? 'accounting' : recovery ? 'settle' : 'work';
    const access = await this.access(lease, mode, native);
    await this.held(db, lease, access, false, mode, native);
    const plan = await this.currentPlan(db, lease, access.scopeId, recovery, native);
    if (plan.taskId !== task.taskId) throw denied();
    await this.held(db, lease, access, false, mode, native);
    return { ...plan, taskRevision: task.revision };
  }

  async resourceOrigin(plan: AiTaskRunnerPlan, lease: AiTaskRunnerLease, accountingOnly = false, transaction?: Tx): Promise<AiTaskRunnerPlan> {
    plan = aiTaskRunPlanSchema.parse(structuredClone(plan)); lease = structuredClone(lease);
    if (this.nativeScope && !transaction) return this.withRunObservation(lease,
      tx => this.resourceOrigin(plan, lease, accountingOnly, tx));
    const native = this.nativeScope ? transaction : undefined, db = native ?? this.db;
    const mode = accountingOnly ? 'accounting' : 'work';
    const access = await this.access(lease, mode, native);
    return this.originRows(plan, lease, access, db, () => this.held(db, lease, access, false, mode, native), native);
  }

  private async originRows(plan: AiTaskRunnerPlan, lease: AiTaskRunnerLease,
    access: Awaited<ReturnType<TaskRunPlanRepository['access']>>, db: Db | Tx,
    checkHeld: () => ReturnType<TaskRunPlanRepository['held']>, native?: Tx): Promise<AiTaskRunnerPlan> {
    const held = await checkHeld();
    const key = { scopeId: access.scopeId, taskId: lease.taskId };
    // The exact Native observation just checked this Run and its immutable
    // lineage. No callback or write separates these reads. Reuse that row,
    // never its authorization: all subsequent held/current checks remain.
    // Legacy root readers retain their separate observation.
    const run = this.nativeScope ? held : await db.aiRun.findFirst({ where: { ...key, id: lease.runId } });
    if (!run || run.id !== lease.runId || run.scopeId !== key.scopeId || run.taskId !== key.taskId
      || plan.runId !== run.id || plan.taskId !== key.taskId) throw denied();
    if (run.inputReceiptId == null && run.resourceOriginRunId == null) {
      if (this.nativeScope) await checkHeld();
      return plan;
    }
    if (run.inputReceiptId == null && run.resourceOriginRunId && run.sequence > 1 && this.controlResourceOrigin) {
      if (run.actorKind !== 'USER') throw denied();
      const original = aiTaskRunPlanSchema.parse(await this.controlResourceOrigin({ ...key, runId: run.id,
        resourceOriginRunId: run.resourceOriginRunId }, native));
      const stored = await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: {
        ...key, runId: run.resourceOriginRunId } } });
      if (!stored || stored.scopeId !== key.scopeId || stored.taskId !== key.taskId || stored.runId !== run.resourceOriginRunId
        || original.taskId !== key.taskId || original.runId !== run.resourceOriginRunId
        || stored.planHash !== requestFingerprint(stored.payload) || stored.planHash !== requestFingerprint(original)
        || Object.entries(original.limits).some(([name, ceiling]) => plan.limits[name as keyof typeof plan.limits] > ceiling)) throw denied();
      await checkHeld();
      return original;
    }
    if (!run.inputReceiptId || !run.resourceOriginRunId || run.sequence < 2) throw denied();
    const receipt = await db.aiTaskInputReceipt.findUnique({ where: { scopeId_taskId_id: { ...key, id: run.inputReceiptId } } });
    const request = receipt && await db.aiTaskInputRequest.findUnique({ where: { scopeId_taskId_id: { ...key, id: receipt.requestId } } });
    if (!receipt || receipt.id !== run.inputReceiptId || receipt.scopeId !== key.scopeId || receipt.taskId !== key.taskId
      || receipt.actorKind !== run.actorKind || receipt.actorId !== run.actorId || !receipt.consumedAt || !receipt.consumedTaskRevision
      || !request || request.id !== receipt.requestId || request.scopeId !== key.scopeId || request.taskId !== key.taskId
      || request.status !== 'CONSUMED' || request.planHash !== receipt.planHash || request.waitingTaskRevision + 1 !== receipt.consumedTaskRevision) throw denied();
    const parent = await db.aiRun.findFirst({ where: { ...key, id: request.runId } });
    const origin = await db.aiRun.findFirst({ where: { ...key, id: run.resourceOriginRunId } });
    if (!parent || parent.id !== request.runId || parent.scopeId !== key.scopeId || parent.taskId !== key.taskId
      || parent.sequence + 1 !== run.sequence || parent.status !== 'SUCCEEDED'
      || (parent.resourceOriginRunId ?? parent.id) !== run.resourceOriginRunId
      || !origin || origin.id !== run.resourceOriginRunId || origin.scopeId !== key.scopeId || origin.taskId !== key.taskId
      || origin.sequence !== 1 || origin.inputReceiptId != null || origin.resourceOriginRunId != null || origin.status !== 'SUCCEEDED') throw denied();
    const stored = await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: origin.id } } });
    if (!stored || stored.scopeId !== key.scopeId || stored.taskId !== key.taskId || stored.runId !== origin.id
      || requestFingerprint(stored.payload) !== stored.planHash) throw denied();
    const original = aiTaskRunPlanSchema.parse(stored.payload);
    if (original.taskId !== key.taskId || original.runId !== origin.id
      || Object.entries(original.limits).some(([name, ceiling]) => plan.limits[name as keyof typeof plan.limits] > ceiling)) throw denied();
    await checkHeld();
    return original;
  }

  protected async currentPlan(db: Pick<PrismaClient, 'aiTaskRunPlan'>, lease: AiTaskRunnerLease, scopeId: string, originalOnly = false, transaction?: Tx) {
    const row = await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { scopeId, taskId: lease.taskId, runId: lease.runId } } });
    if (!row) throw unavailable();
    if (row.scopeId !== scopeId || row.taskId !== lease.taskId || row.runId !== lease.runId
      || !/^[a-f0-9]{64}$/u.test(row.authorityHash) || !id.max(64).safeParse(row.policyVersion).success) throw denied();
    const plan = aiTaskRunPlanSchema.parse(structuredClone(row.payload));
    if (plan.taskId !== lease.taskId || plan.runId !== lease.runId || requestFingerprint(plan) !== row.planHash) throw denied();
    // The saved plan was authorized before publication. Reconciliation reads
    // that immutable provenance under current owner/action/lease checks; a
    // closed or replaced *new execution* policy must not erase old debt.
    // Only normal execution/capture reauthorizes a fresh plan here.
    if (!originalOnly) {
      const proof = planProofSchema.parse(await this.authorize(plan, lease, transaction));
      if (proof.authorityHash !== row.authorityHash || proof.policyVersion !== row.policyVersion || Date.parse(proof.expiresAt) <= this.wall().getTime()) throw denied();
    }
    return plan;
  }
}
