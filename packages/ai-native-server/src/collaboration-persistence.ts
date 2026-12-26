/** Collaboration metadata participates in the original Task Native. It stores
 * plans, session-bound grants and dispatch identity, while Task/Run/Step retain
 * execution facts. A dispatch row never proves a model or business result. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AiTaskRunnerLease } from '@rental-os/platform-server/ai-runtime';
import { randomUUID } from 'node:crypto';
import { aiTaskAccessFromContext } from './runtime/task-owner-access';
import { lockTaskTransition, recordTaskTransition, taskTransitionSelect, type TaskTransitionCommand } from './runtime/task-transition-commit';
import type { AiCollaborationNodeId, AiCollaborationPlan, AiCollaborationPlanNode } from '@rental-os/platform-contracts/ai-collaboration';
import { AI_TEXT_MODEL_STEP_CODE, AI_TOOL_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { z } from 'zod';
import type { createPublicTenantTaskAuthority } from './public-tenant-task-authority';
import { AI_CRM_RENEWAL_TEMPLATE_V1, identifyAiCollaborationCreation, prepareAiCollaborationPlan } from './collaboration-plan';
import { AiTaskRepositoryError } from './task-errors';
import type { AiTaskCreationAuthority } from './task-persistence';
import type { AiApprovalRecord } from './runtime/approval-persistence.repository';
import { aiTaskHasUnresolvedEffects, aiTaskHasUnsettledExecution, canSettlePendingCancellation } from './runtime/task-unresolved-effects';
import { createGuiTakeoverFenceCoordinator, createPrismaGuiFenceStore, type GuiBusinessObjectFingerprint } from './runtime/gui-takeover-fence';
import { parseAiCollaborationPolicy, readAiCollaborationOriginalPolicy, assertAiCollaborationPolicyPlan, collaborationQueueDeadline } from './collaboration-policy';
import { isStoppedRunAccountedOn } from './collaboration-resource-budget';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary, type AiTaskTransactionReference } from './task-transactions';

type Tx = Prisma.TransactionClient;
type Bound = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>['bind']>>;
type Collaboration = Prisma.AiCollaborationGetPayload<{}>;
type NodeInput = { inputRevision: number; inputHash: string };
type InitialPlan = {
  proposal: unknown;
  /** The original host freezes inputs only after the server has assigned the Task and validated the graph. */
  inputs(plan: AiCollaborationPlan): ReadonlyMap<AiCollaborationNodeId, NodeInput>;
};
function planRequestHash(command: { collaborationId: string; expectedRevision: number }, proposal: unknown,
  inputs: ReadonlyMap<AiCollaborationNodeId, NodeInput>) {
  return requestFingerprint({ command, proposal, inputs: [...inputs].sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1) });
}
const template = AI_CRM_RENEWAL_TEMPLATE_V1;
const id = z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const key = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const uint = z.number().int().min(1).max(2147483647);
const nodeInput = z.object({ inputRevision: uint, inputHash: z.string().regex(/^[a-f0-9]{64}$/u) }).strict();
const rootCommand = z.object({ rootTaskId: id, operationKey: key, policyRevision: uint,
  mode: z.enum(['single', 'multi']), policyDeadline: z.date() }).strict();
const mutation = z.object({ collaborationId: id, expectedRevision: uint }).strict();
const control = mutation.extend({ expectedControlRevision: z.number().int().min(0).max(2147483646),
  action: z.enum(['pause', 'human_takeover', 'resume']) });
const dispatchCommand = mutation.extend({ nodeId: z.string().min(1).max(64), taskId: id,
  planRevision: uint, holderId: key, leaseExpiresAt: z.date() }).strict();
const dispatchPreparation = dispatchCommand.omit({ taskId: true });
const fence = z.string().regex(/^[1-9][0-9]{0,18}$/u).refine(value => BigInt(value) <= 9223372036854775807n);
const originalRun = z.object({ participantTaskId: id, participantRevision: uint, runId: id, stepId: id }).strict();
const interruptedStop = mutation.extend({ settle: originalRun.extend({ stepId: id.nullable(), runRevision: uint }) });
const dispatchClaim = mutation.extend({ nodeId: z.string().min(1).max(64), planRevision: uint, reconcile: originalRun.optional(),
  expectedFence: fence.refine(value => BigInt(value) < 9223372036854775807n), holderId: key, leaseExpiresAt: z.date() }).strict();
const approvedVersion = z.object({ proposalId: id, proposalRevision: uint, reviewedPayloadHash: nodeInput.shape.inputHash }).strict();
const interruptedApproval = mutation.extend({ taskRevision: uint, runId: id, runRevision: uint, approval: approvedVersion });
const dispatchLease = z.object({ collaborationId: id, nodeId: z.string().min(1).max(64), taskId: id, reconcile: originalRun.optional(),
  dispatchKey: key, fence, holderId: key, leaseExpiresAt: z.date(), purpose: z.enum(['new_work', 'original_only']) }).strict();
const renewCommand = mutation.extend({ operationKey: key, creationOperationKey: key }).strict();
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
/** The transaction may have committed. The caller must read the same record
 * and original Task before another attempt under any key. */
export class AiCollaborationCommitUnknown extends Error {
  readonly code = 'AI_RESULT_UNKNOWN';
  readonly retryable = false;
  readonly nextAction = 'reconcile';
  constructor() { super('AI_RESULT_UNKNOWN'); }
}
function parse<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
  return result.data;
}
const json = (value: unknown) => JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;

// An expired session binding can be replaced after authentication. An explicitly
// revoked grant or a grant from another assignment cannot be renewed.
async function attachedGrant(tx: Tx, row: Collaboration) {
  if (!row.activeGrantId || row.cancelRequestedAt) return null;
  const grant = await tx.aiCollaborationGrant.findUnique({ where: { id: row.activeGrantId } });
  if (!grant || grant.id !== row.activeGrantId || grant.scopeId !== row.scopeId || grant.collaborationId !== row.id
    || grant.actorId !== row.ownerId || grant.confirmedInputHash !== row.confirmedInputHash
    || grant.policyRevision !== row.policyRevision || grant.purpose !== 'crm_customer_renewal'
    || grant.revokedAt || grant.expiresAt > row.expiresAt) return null;
  return grant;
}

/** Only a hint for the authenticated owner of an already authorized Task. The
 * session identifiers stay on the server. Dispatch still uses currentGrant. */
export async function observeAiCollaborationSessionOn(tx: Tx, row: Collaboration,
  authority: Pick<Bound, 'matchesCollaborationSession'>, clock: () => Date) {
  const grant = await attachedGrant(tx, row);
  if (!grant) return { state: 'unavailable' as const };
  if (grant.expiresAt <= clock() || !authority.matchesCollaborationSession(grant)) return { state: 'renewal_required' as const };
  return { state: 'current' as const, expiresAt: grant.expiresAt };
}

export function createPublicAiCollaborationPersistence(input: {
  db: PrismaClient;
  authority: Bound;
  transactions: AiTaskTransactionBoundary<Tx>;
  /** Same-database current installation and physical-data observer. */
  assertDataAvailable(tx: Tx): Promise<void>;
  /** Verifies exact immutable input and current source rights for this node.
   * It must use the owning Core/knowledge reader on this transaction. */
  assertNodeInput(tx: Tx, row: Readonly<Collaboration>, node: Readonly<AiCollaborationPlanNode>, source: Readonly<NodeInput>): Promise<void>;
  clock?: () => Date;
}) {
  const { db, authority, transactions } = input, clock = input.clock ?? (() => new Date());
  const claims = new WeakMap<object, z.infer<typeof dispatchLease>>();
  if (!isStrictAiTaskTransactionBoundary(transactions) || typeof db?.$transaction !== 'function'
    || typeof authority?.prepareCollaborationPlanOn !== 'function'
    || typeof input.assertDataAvailable !== 'function' || typeof input.assertNodeInput !== 'function') throw unavailable();

  async function policy(tx: Tx, scopeId: string, revision: number) {
    const row = await tx.aiCollaborationPolicy.findUnique({ where: { scopeId_templateId_templateVersion: {
      scopeId, templateId: template.id, templateVersion: template.version
    } } });
    if (!row || row.scopeId !== scopeId || row.templateId !== template.id || row.templateVersion !== template.version
      || row.scopeKind !== 'TENANT' || !row.enabled || row.revision !== revision
      || row.configurationHash !== requestFingerprint(row.configuration) || row.expiresAt <= clock()) throw denied();
    parseAiCollaborationPolicy(row.configuration);
    return row;
  }

  async function locate(tx: Tx, taskId: string, operation: 'read_metadata' | 'transition_task') {
    const context = await authority.actionOn(tx, taskId, operation);
    if (context.scope.kind !== 'tenant' || context.actor.kind !== 'user' || context.audience !== 'operator') throw denied();
    const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeKind: 'TENANT', ownerKind: 'USER',
      ownerId: context.actor.userId, audience: 'OPERATOR', archivedAt: null,
      scope: { kind: 'TENANT', tenantId: context.scope.tenantId, workspaceId: null },
      sceneCode: template.id, sceneVersion: String(template.version)
    }, select: { id: true, scopeId: true, ownerId: true, inputHash: true, inputRevision: true, creationKey: true } });
    if (!task || task.id !== taskId || task.ownerId !== context.actor.userId || !task.inputHash || !task.creationKey) throw denied();
    return { task, tenantId: context.scope.tenantId };
  }

  async function locked(tx: Tx, collaborationId: string, operation: 'read_metadata' | 'transition_task') {
    const { task } = await locate(tx, collaborationId, operation);
    await tx.$queryRaw`SELECT "id" FROM "ai_scopes" WHERE "id" = ${task.scopeId} FOR UPDATE`;
    // Same root lock orders all plan changes, cancellation and dispatch
    // registration. The scheduler must use this lock before a node claim.
    await tx.$queryRaw`SELECT "id" FROM "ai_collaborations" WHERE "scopeId" = ${task.scopeId} AND "id" = ${collaborationId} FOR UPDATE`;
    const row = await tx.aiCollaboration.findUnique({ where: { scopeId_id: { scopeId: task.scopeId, id: collaborationId } } });
    if (!row || row.id !== collaborationId || row.scopeId !== task.scopeId
      || row.rootTaskId !== task.id || row.ownerId !== task.ownerId || row.scopeKind !== 'TENANT'
      || row.confirmedInputHash !== task.inputHash || row.creationKey !== task.creationKey
      || row.templateId !== template.id || row.templateVersion !== template.version) throw denied();
    return row;
  }

  async function change(tx: Tx, row: Collaboration, data: Prisma.AiCollaborationUpdateManyMutationInput) {
    const changed = await tx.aiCollaboration.updateMany({ where: { id: row.id, scopeId: row.scopeId,
      ownerId: row.ownerId, revision: row.revision }, data: { ...data, revision: { increment: 1 } } });
    if (changed.count !== 1) throw conflict();
  }

  async function transact<T>(collaborationId: string, work: (tx: Tx) => Promise<T>, writes = true) {
    let completed = false;
    try {
      const result = await transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(tx =>
      transactions.withAiTaskTransaction(tx, { kind: 'task_control', taskId: collaborationId }, async () => {
        await input.assertDataAvailable(tx);
        const result = await work(tx);
        completed = true;
        return result;
      }), { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 }));
      await authority.actions.resolve(collaborationId, 'read_metadata');
      return result;
    } catch (error) {
      if (writes && (completed || !(error instanceof AiTaskRepositoryError))) throw new AiCollaborationCommitUnknown();
      throw error;
    }
  }

  async function planOn(tx: Tx, row: Collaboration): Promise<AiCollaborationPlan | null> {
    if (!row.planRevision) return null;
    const plan = await tx.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_revision: {
      scopeId: row.scopeId, collaborationId: row.id, revision: row.planRevision
    } } });
    if (!plan || plan.scopeId !== row.scopeId || plan.collaborationId !== row.id || plan.revision !== row.planRevision
      || plan.contentHash !== requestFingerprint(plan.content)) throw unavailable();
    const content = plan.content as unknown as AiCollaborationPlan;
    if (content.collaborationId !== row.id || content.revision !== row.planRevision
      || content.templateId !== template.id || content.templateVersion !== template.version
      || content.mode !== row.mode || !Array.isArray(content.nodes)) throw unavailable();
    return content;
  }

  async function savePlanOn(tx: Tx, row: Collaboration, plan: AiCollaborationPlan, requestHash: string,
    inputs: ReadonlyMap<AiCollaborationNodeId, NodeInput>) {
    assertAiCollaborationPolicyPlan(readAiCollaborationOriginalPolicy(row), plan);
    if (inputs.size !== plan.nodes.length) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    for (const node of plan.nodes) {
      const source = inputs.get(node.nodeId);
      if (!source) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
      await input.assertNodeInput(tx, row, node, source);
    }
    await tx.aiCollaborationPlan.create({ data: { scopeId: row.scopeId, collaborationId: row.id,
      revision: plan.revision, mutationRevision: row.revision, requestHash,
      contentHash: requestFingerprint(plan), content: json(plan) } });
    const stored = await tx.aiCollaborationPlanNode.createMany({ data: plan.nodes.map(node => ({ scopeId: row.scopeId,
      collaborationId: row.id, planRevision: plan.revision, nodeId: node.nodeId, taskKey: node.taskKey,
      dispatchKey: node.dispatchKey, ...inputs.get(node.nodeId)! })) });
    if (stored.count !== plan.nodes.length) throw conflict();
    await change(tx, row, { planRevision: plan.revision });
    return { collaborationId: row.id, revision: row.revision + 1, plan, replayed: false };
  }

  async function currentGrant(tx: Tx, row: Collaboration, purpose: 'work' | 'resume' = 'work') {
    const grant = await attachedGrant(tx, row);
    if (!grant || grant.expiresAt <= clock()) throw denied();
    // Reuse the original Native principal/session fence. Reading an unrelated
    // session row after the root lock would race revocation and invert Auth's
    // lock order. A new session must explicitly renew the grant instead.
    const initialGrant = await tx.aiCollaborationGrant.findUnique({ where: { id: row.id } });
    if (!initialGrant || initialGrant.scopeId !== row.scopeId || initialGrant.collaborationId !== row.id) throw denied();
    const source = await authority.observeCollaborationGrantSourceOn(tx, { rootTaskId: row.rootTaskId,
      operationKey: initialGrant.operationKey,
      mode: row.mode as 'single' | 'multi', policyDeadline: row.expiresAt });
    if (source.sourceSessionId !== grant.sourceSessionId || source.sourceSessionWorkspaceId !== grant.sourceSessionWorkspaceId
      || source.actorId !== row.ownerId || source.actionPolicyRevision !== grant.actionPolicyRevision) throw denied();
    if (purpose === 'work') {
      const fence = await createPrismaGuiFenceStore({ db: tx, clock }).get(source.tenantId, row.id);
      if (fence && (fence.controlState !== 'active' || fence.activeOwnerSubjectId !== row.ownerId)) throw denied();
    }
    const originalPolicy = await tx.aiTaskActionPolicy.findUnique({ where: { scopeId_taskId_operation: {
      scopeId: row.scopeId, taskId: row.rootTaskId, operation: 'transition_task'
    } } });
    if (!originalPolicy || originalPolicy.scopeId !== row.scopeId || originalPolicy.taskId !== row.rootTaskId
      || originalPolicy.operation !== 'transition_task' || originalPolicy.revision !== grant.actionPolicyRevision
      || originalPolicy.expiresAt <= clock()) throw denied();
    const live = await policy(tx, row.scopeId, row.policyRevision);
    readAiCollaborationOriginalPolicy(row);
    if (live.configurationHash !== row.policyHash) throw denied();
    return grant;
  }

  // The root lock orders GUI control, the last check before a new dispatch,
  // and the original business commit. Read-only reconciliation stays available.
  async function controlOn(tx: Tx, row: Collaboration) {
    const context = await authority.actionOn(tx, row.id, 'transition_task');
    if (context.scope.kind !== 'tenant' || context.actor.kind !== 'user' || context.actor.userId !== row.ownerId
      || row.cancelRequestedAt || row.expiresAt <= clock()) throw denied();
    const tenantId = context.scope.tenantId, identity = { tenantId, subjectId: row.ownerId, workspaceId: null };
    const task = await tx.aiTask.findFirst({ where: { id: row.id, scopeId: row.scopeId, cancelRequestedAt: null,
      status: { in: ['QUEUED', 'RUNNING', 'WAITING_INPUT', 'WAITING_CONFIRMATION', 'WAITING_EXTERNAL'] } }, select: { id: true } });
    if (!task) throw conflict();
    const store = createPrismaGuiFenceStore({ db: tx, clock });
    const current = await store.get(tenantId, row.id);
    if (current && (current.activeOwnerSubjectId !== row.ownerId || Object.keys(current.observedBusinessObjects).length)) throw conflict();
    const unsettled = async () => {
      const nodes = await tx.aiCollaborationDispatch.findMany({ where: { scopeId: row.scopeId, collaborationId: row.id },
        select: { taskId: true }, take: template.limits.nodes + 1 });
      if (nodes.length > template.limits.nodes) throw unavailable();
      const pending = [];
      for (const taskId of new Set([row.id, ...nodes.map(item => item.taskId)])) {
        if (await aiTaskHasUnsettledExecution(tx, row.scopeId, taskId, { kind: 'TENANT', tenantId, workspaceId: null })) pending.push(taskId);
      }
      return pending;
    };
    const coordinator = createGuiTakeoverFenceCoordinator({ store, clock, readOriginalInFlightKeys: unsettled,
      authority: { async authorizeTaskControl(caller, id, action) {
        if (id !== row.id || caller.tenantId !== tenantId || caller.subjectId !== row.ownerId || caller.workspaceId !== null
          || (action !== 'control' && action !== 'resume')) return false;
        const live = await authority.actionOn(tx, id, 'transition_task');
        return live.scope.kind === 'tenant' && live.scope.tenantId === tenantId && live.actor.kind === 'user' && live.actor.userId === row.ownerId;
      } } });
    return { current, coordinator, identity, unsettled };
  }

  async function nodeInputOn(tx: Tx, row: Collaboration, node: AiCollaborationPlanNode) {
    const source = await tx.aiCollaborationPlanNode.findUnique({ where: { scopeId_collaborationId_planRevision_nodeId: {
      scopeId: row.scopeId, collaborationId: row.id, planRevision: row.planRevision, nodeId: node.nodeId
    } } });
    if (!source || source.taskKey !== node.taskKey || source.dispatchKey !== node.dispatchKey) throw unavailable();
    await input.assertNodeInput(tx, row, node, source);
    return source;
  }

  // 根 Task 在计划之前创建，绑定本人确认的目标。负责人节点另有含来源和依赖的计划输入。
  function assertTaskInput(row: Collaboration, node: AiCollaborationPlanNode, source: NodeInput,
    task: Awaited<ReturnType<typeof locate>>['task']) {
    const coordinator = node.role === 'coordinator';
    if (task.scopeId !== row.scopeId || task.ownerId !== row.ownerId || task.creationKey !== node.taskKey
      || coordinator !== (task.id === row.rootTaskId)
      || task.inputHash !== (coordinator ? row.confirmedInputHash : source.inputHash)
      || !coordinator && task.inputRevision !== source.inputRevision) throw denied();
  }

  async function verifyDispatchInput(tx: Tx, row: Collaboration, node: AiCollaborationPlanNode,
    dispatch: NodeInput & { taskId: string; dispatchKey: string }, purpose: 'work' | 'reconcile' = 'work') {
    const source = await nodeInputOn(tx, row, node);
    if (dispatch.inputHash !== source.inputHash || dispatch.inputRevision !== source.inputRevision
      || dispatch.dispatchKey !== node.dispatchKey) throw conflict();
    const child = await locate(tx, dispatch.taskId, purpose === 'work' ? 'transition_task' : 'read_metadata');
    assertTaskInput(row, node, source, child.task);
  }

  // 成员确认、拒绝和停止只在原事务内短暂持有空闲 Run。这个租约不能带出事务派发工作。
  async function holdIdleRun(tx: Tx, root: Collaboration, deadline: Date, status: 'QUEUED' | 'RUNNING',
    taskId = root.rootTaskId): Promise<AiTaskRunnerLease> {
    const { scopeId } = root;
    const [run, extra] = await tx.aiRun.findMany({ where: { scopeId, taskId }, take: 2 });
    if (!run || extra || run.sequence !== 1 || run.actorKind !== 'USER' || run.actorId !== root.ownerId
      || run.status !== status || run.leaseOwnerId || run.leaseExpiresAt || run.endedAt
      || (run.status === 'RUNNING') !== !!run.startedAt) throw conflict();
    const holderId = randomUUID();
    const until = new Date(Math.min(deadline.getTime(), clock().getTime() + readAiCollaborationOriginalPolicy(root).maxLeaseMs));
    const acquired = await tx.aiRun.updateMany({ where: { scopeId, taskId, id: run.id, status: run.status,
      revision: run.revision, fencingToken: run.fencingToken, leaseOwnerId: null, leaseExpiresAt: null },
      data: { leaseOwnerId: holderId, leaseExpiresAt: until, revision: { increment: 1 }, fencingToken: { increment: 1 } } });
    if (acquired.count !== 1) throw conflict();
    return { taskId, runId: run.id, holderId, revision: run.revision + 1, expiresAt: until.toISOString(),
      fencingToken: run.fencingToken.plus(1).toFixed(0) };
  }

  async function releaseIdleRun(tx: Tx, scopeId: string, lease: AiTaskRunnerLease, revision: number) {
    const released = await tx.aiRun.updateMany({ where: { scopeId, taskId: lease.taskId, id: lease.runId, revision,
      leaseOwnerId: lease.holderId, leaseExpiresAt: { gt: clock() }, fencingToken: lease.fencingToken },
      data: { leaseOwnerId: null, leaseExpiresAt: null, revision: { increment: 1 } } });
    if (released.count !== 1) throw conflict();
  }

  async function settleStoppedOn(tx: Tx, row: Collaboration, taskId: string, expectedRevision: number,
    status: 'QUEUED' | 'RUNNING', deadline: Date, operation: 'transition_task' | 'claim_recovery_run') {
    const access = async () => aiTaskAccessFromContext(await authority.actionOn(tx, taskId, operation), taskId, clock());
    const caller = await access();
    const requested = await tx.aiTask.findFirst({ where: { ...caller.where, scopeId: row.scopeId,
      status: 'CANCEL_REQUESTED', revision: expectedRevision }, select: taskTransitionSelect });
    if (!requested?.cancelRequestedAt || !caller.scope.tenantId) throw conflict();
    const lease = await holdIdleRun(tx, row, deadline, status, taskId);
    const { runId, holderId, revision, fencingToken } = lease;
    const settle: TaskTransitionCommand = { taskId, expectedRevision, to: 'cancelled',
      reason: 'cancel_settled', lease: { runId, holderId, revision, fencingToken } };
    const steps = await lockTaskTransition(tx, caller, requested, settle, () => {});
    if (steps.some(step => step.runId !== runId)) throw conflict();
    // The original transition derives success or partial success from any committed effect.
    const result = await recordTaskTransition(tx, caller, requested, steps, settle, true, access);
    if (!result.runRevision) throw conflict();
    await releaseIdleRun(tx, row.scopeId, lease, result.runRevision);
    if (await aiTaskHasUnresolvedEffects(tx, row.scopeId, taskId,
      { kind: 'TENANT', tenantId: caller.scope.tenantId, workspaceId: null })) throw conflict();
  }

  async function stopTaskOn(tx: Tx, row: Collaboration, taskId: string) {
    const access = async () => aiTaskAccessFromContext(await authority.actionOn(tx, taskId, 'transition_task'), taskId, clock());
    const caller = await access();
    const task = await tx.aiTask.findFirst({ where: { ...caller.where, scopeId: row.scopeId }, select: taskTransitionSelect });
    if (!task) throw denied();
    if (!task.cancelRequestedAt) {
      const idle = ['QUEUED', 'WAITING_INPUT'].includes(task.status) && caller.scope.tenantId
        && !await aiTaskHasUnsettledExecution(tx, row.scopeId, taskId,
          { kind: 'TENANT', tenantId: caller.scope.tenantId, workspaceId: null });
      const command: TaskTransitionCommand = { taskId, expectedRevision: task.revision, to: 'cancel_requested', reason: 'cancel_requested' };
      const steps = await lockTaskTransition(tx, caller, task, command, () => {});
      await recordTaskTransition(tx, caller, task, steps, command, false, access);
      // 已派发或占用未核清时只记录停止请求，不能据此释放账本或宣称业务回滚。
      const last = steps.at(-1);
      const canSettle = last?.status === 'PENDING' ? caller.scope.tenantId
        && steps.slice(0, -1).every(step => step.status === 'SUCCEEDED' && step.runId === last.runId)
        && await canSettlePendingCancellation(tx, row.scopeId, taskId, last.id, caller.scope.tenantId) : idle;
      if (canSettle && steps.every(step => step.effect === 'NONE')) {
        await settleStoppedOn(tx, row, taskId, task.revision + 1,
          task.status === 'QUEUED' ? 'QUEUED' : 'RUNNING', row.expiresAt, 'transition_task');
      }
    }
  }

  // 持有原根锁后，按固定顺序停止同一计划仍在队列或执行中的专业任务。
  // 已完成的岗位保留原结论。已持有 Run 或未知效果只登记停止请求。
  async function stopCoordinatorOn(tx: Tx, row: Collaboration) {
    const taskId = row.rootTaskId;
    await stopTaskOn(tx, row, taskId);
    const children = await tx.aiCollaborationDispatch.findMany({ where: { scopeId: row.scopeId, collaborationId: row.id,
      taskId: { not: taskId }, task: { status: { in: ['QUEUED', 'RUNNING', 'WAITING_INPUT', 'WAITING_CONFIRMATION', 'WAITING_EXTERNAL'] } } },
      orderBy: { taskId: 'asc' }, take: template.limits.nodes,
      select: { nodeId: true, taskId: true, dispatchKey: true, inputHash: true, inputRevision: true } });
    if (children.length >= template.limits.nodes) throw conflict();
    if (children.length) {
      const plan = await planOn(tx, row);
      for (const child of children) {
        const node = plan?.nodes.find(item => item.nodeId === child.nodeId);
        if (!node || node.role === 'coordinator' || node.dispatchKey !== child.dispatchKey) throw conflict();
        const original = await locate(tx, child.taskId, 'transition_task');
        if (original.task.ownerId !== row.ownerId) throw denied();
        assertTaskInput(row, node, child, original.task);
        await stopTaskOn(tx, row, child.taskId);
      }
    }
    // 只撤下本任务尚待决定的提案，保留原决定、消费和在途结果。
    await tx.aiProposal.updateMany({ where: { scopeId: row.scopeId, taskId, status: 'PENDING_CONFIRMATION', currentRevision: null },
      data: { status: 'CANCELLED', stateRevision: { increment: 1 } } });
    const at = clock();
    await tx.aiCollaborationGrant.updateMany({ where: { scopeId: row.scopeId, collaborationId: row.id, revokedAt: null },
      data: { revokedAt: at } });
    await change(tx, row, { cancelRequestedAt: at });
    return at;
  }

  async function dispatchInputOn(tx: Tx, command: z.infer<typeof dispatchPreparation>) {
    const row = await locked(tx, command.collaborationId, 'transition_task');
    const plan = await planOn(tx, row), grant = await currentGrant(tx, row);
    const node = plan?.nodes.find(item => item.nodeId === command.nodeId);
    if (!node) throw conflict();
    return { row, grant, node, source: await nodeInputOn(tx, row, node) };
  }

  /** 持有租户 scope 和根锁后核对。原步骤、未决占用与运行租约各自构成在途证据。
   * 等待人工时释放空闲槽，等待外部核对时保留未知调用和原准入占用。 */
  async function assertDispatchCapacity(tx: Tx, row: Collaboration, taskId: string, now: Date) {
    const policy = readAiCollaborationOriginalPolicy(row);
    // 旧任务可能已从审批等待恢复，却没有领到派发。只有原分析完成、待办从未启动、
    // 两层租约均已结束且无占用证据，才按空闲计数。再次领取仍须重新核权和抢占并发。
    const settled: Prisma.AiGatewayAccountingReceiptWhereInput = {
      state: 'dispatched', usageHash: { not: null }, inputTokens: { not: null }, outputTokens: { not: null },
      reservation: { status: 'settled', dispatchState: 'completed', ledger: { some: { kind: { in: ['settle', 'reconcile'] } } } }
    };
    const released: Prisma.AiGatewayAccountingReceiptWhereInput = {
      state: 'cancelled', usageHash: null,
      reservation: { status: 'released', dispatchState: 'not_dispatched', ledger: { some: { kind: 'release' } } }
    };
    const idleApproval: Prisma.AiTaskWhereInput = {
      cancelRequestedAt: null,
      collaborationDispatches: { some: { nodeId: 'coordinator:1', leaseExpiresAt: { lte: now } } },
      executionBudget: { is: { reservedSteps: 0n, reservedCalls: 0n, reservedActiveMs: 0n, reservedOutputBytes: 0n } },
      runs: { none: { sequence: { not: 1 } }, some: {
        sequence: 1, status: 'RUNNING', endedAt: null,
        OR: [{ leaseOwnerId: null, leaseExpiresAt: null }, { leaseOwnerId: { not: null }, leaseExpiresAt: { lte: now } }],
        preparations: { none: { completedAt: null } }, overheads: { none: { completedAt: null } },
        executionCharges: { none: { status: { in: ['RESERVED', 'UNKNOWN'] } } },
        steps: { some: { sequence: 2, toolCode: 'crm.customer-task.create-self', toolVersion: '1',
          status: 'PENDING', effect: 'NONE', revision: 1, errorCode: null, resultRef: null,
          executionCharges: { none: {} }, executionPhases: { none: {} }, gatewayInvocations: { none: {} }, resultArtifacts: { none: {} },
          proposalActions: { some: { proposalVersion: { currentFor: { some: { status: 'CONFIRMED' } },
            approvals: { some: { decision: 'APPROVED' } } } } } } }
      } },
      steps: { some: { sequence: 1, toolCode: AI_TEXT_MODEL_STEP_CODE, toolVersion: AI_TOOL_DRAFT_VERSION,
          status: 'SUCCEEDED', effect: 'NONE', resultRef: { not: null },
          gatewayInvocations: { some: { accountingReceipts: { some: settled } },
            none: { accountingReceipts: { none: { OR: [settled, released] } } } } },
        none: { OR: [{ sequence: { gt: 2 } }, { proposalActions: { some: { consumptions: { some: {} } } } }] } }
    };
    const active: Prisma.AiTaskWhereInput = { scopeId: row.scopeId, id: { not: taskId },
      sceneCode: template.id, sceneVersion: String(template.version), OR: [
        { status: 'RUNNING', NOT: idleApproval },
        { runs: { some: { leaseOwnerId: { not: null }, leaseExpiresAt: { gt: now } } } },
        { steps: { some: { OR: [{ status: { in: ['RUNNING', 'UNKNOWN'] } }, { effect: 'POSSIBLE' }] } } },
        // WAITING_EXTERNAL 也可能是准入应答丢失，步骤还在 PENDING。只有原步骤已有结论才可释放。
        { status: 'WAITING_EXTERNAL', OR: [{ steps: { none: {} } }, { steps: { some: { status: 'PENDING' } } }] },
        { status: { in: ['WAITING_EXTERNAL', 'CANCEL_REQUESTED'] }, runs: { some: { OR: [
          { leaseOwnerId: { not: null } }, { leaseExpiresAt: { not: null } },
          { executionCharges: { some: { status: { in: ['RESERVED', 'UNKNOWN'] } } } }
        ] } } },
        { status: 'QUEUED', collaborationDispatches: { some: { leaseExpiresAt: { gt: now } } } }
      ] };
    const tenantActive = await tx.aiTask.count({ where: active, take: policy.maxTenantConcurrent });
    if (tenantActive >= policy.maxTenantConcurrent) throw unavailable();
    if (tenantActive < policy.maxConcurrent) return;
    const rootActive = await tx.aiTask.count({ where: { AND: [active, { OR: [
      { id: row.rootTaskId }, { collaborationDispatches: { some: { scopeId: row.scopeId, collaborationId: row.id } } }
    ] }] } });
    if (rootActive >= policy.maxConcurrent) throw unavailable();
  }

  async function dispatchPurpose(tx: Tx, row: Collaboration, taskId: string) {
    const task = await tx.aiTask.findUnique({ where: { scopeId_id: { scopeId: row.scopeId, id: taskId } } });
    if (!task || task.ownerId !== row.ownerId || task.ownerKind !== 'USER' || task.scopeKind !== 'TENANT'
      || task.audience !== 'OPERATOR' || task.sceneCode !== template.id || task.sceneVersion !== String(template.version)) throw denied();
    // An expired scheduler lease is never non-dispatch evidence. Only the
    // untouched original first Run can start; every other case reads/reconciles
    // the original Task/Run/Step under its separate recovery permission.
    if (task.status !== 'QUEUED' || task.cancelRequestedAt) return 'original_only' as const;
    const runs = await tx.aiRun.findMany({ where: { scopeId: row.scopeId, taskId }, take: 2 });
    if (runs.length !== 1 || runs[0].status !== 'QUEUED' || runs[0].sequence !== 1
      || runs[0].fencingToken.toFixed(0) !== '0' || runs[0].leaseOwnerId !== null || runs[0].leaseExpiresAt !== null
      || await tx.aiStep.findFirst({ where: { scopeId: row.scopeId, taskId }, select: { id: true } })
      || await tx.aiTaskExecutionCharge.findFirst({ where: { scopeId: row.scopeId, taskId }, select: { chargeId: true } }))
      return 'original_only' as const;
    return 'new_work' as const;
  }

  /** A human decision can release only a still untouched successor. Never
   * promote a running, charged or ambiguous business operation into new work. */
  async function assertPendingApproval(tx: Tx, row: Collaboration, expected: z.infer<typeof approvedVersion>,
    status: 'RUNNING' | 'WAITING_CONFIRMATION' = 'RUNNING', taskRevision?: number) {
    const { proposalId, proposalRevision, reviewedPayloadHash } = expected;
    const key = { scopeId: row.scopeId, taskId: row.rootTaskId };
    const [analysis, pending, extra] = await tx.aiStep.findMany({ where: key, orderBy: { sequence: 'asc' }, take: 3 });
    if (!analysis || !pending || extra || analysis.sequence !== 1 || analysis.status !== 'SUCCEEDED' || !analysis.resultRef || pending.id !== proposalId
      || pending.sequence !== 2 || pending.status !== 'PENDING' || pending.effect !== 'NONE' || pending.revision !== 1
      || pending.errorCode !== null || pending.resultRef !== null || pending.runId !== analysis.runId
      || pending.toolCode !== 'crm.customer-task.create-self' || pending.toolVersion !== '1') throw conflict();
    const [approval, duplicate] = await tx.aiApproval.findMany({ where: { ...key, proposalId }, take: 2 });
    if (!approval || duplicate || approval.proposalRevision !== proposalRevision || approval.payloadHash !== reviewedPayloadHash
      || approval.decision !== 'APPROVED' || approval.actorKind !== 'USER' || approval.actorId !== row.ownerId
      || approval.audience !== 'OPERATOR' || approval.expiresAt <= clock() || approval.issuedAt > clock()
      || !await tx.aiProposal.findFirst({ where: { ...key, id: proposalId, status: 'CONFIRMED', currentRevision: proposalRevision,
        currentVersion: { payloadHash: reviewedPayloadHash, expiresAt: approval.expiresAt, actions: { some: {
          sequence: 1, actionId: pending.actionId, requestFingerprint: pending.requestFingerprint } } } }, select: { id: true } })
      || !await tx.aiTask.findFirst({ where: { id: row.id, scopeId: row.scopeId, status, revision: taskRevision, cancelRequestedAt: null } })
      || !await tx.aiRun.findFirst({ where: { ...key, id: pending.runId, status: 'RUNNING', sequence: 1,
        actorKind: 'USER', actorId: row.ownerId, leaseOwnerId: null, leaseExpiresAt: null, endedAt: null,
        preparations: { none: { completedAt: null } }, overheads: { none: { completedAt: null } },
        executionPhases: { none: { stepId: pending.id } }, gatewayInvocations: { none: { stepId: pending.id } } } })
      || await tx.aiApprovalConsumption.findFirst({ where: key })
      || await tx.aiTaskResultArtifact.findFirst({ where: { ...key, stepId: pending.id }, select: { id: true } })
      || await tx.aiTaskExecutionCharge.findFirst({ where: { ...key, OR: [{ stepId: pending.id }, { status: { in: ['RESERVED', 'UNKNOWN'] } }] } })) throw conflict();
    return approval.expiresAt;
  }

  // 旧宿主可能只恢复了任务，新宿主也可能在领取后、启动前中断。
  // 只把未启动的原步骤恢复到等待点，保留原决定、操作键和 Run。
  async function restoreApprovalWait(tx: Tx, row: Collaboration, expected?: z.infer<typeof approvedVersion>) {
    const { scopeId, rootTaskId: taskId } = row;
    const task = await tx.aiTask.findFirst({ where: { scopeId, id: taskId, status: 'RUNNING' }, select: { revision: true } });
    if (!task) {
      if (expected) throw conflict();
      return;
    }
    const dispatch = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
      scopeId, collaborationId: row.id, nodeId: 'coordinator:1' } } });
    if (!dispatch || dispatch.taskId !== taskId || dispatch.leaseExpiresAt > clock()) throw conflict();
    const decision = await tx.aiApproval.findFirst({ where: { scopeId, taskId, decision: 'APPROVED' },
      select: { proposalId: true, proposalRevision: true, payloadHash: true } });
    if (!decision || expected && (expected.proposalId !== decision.proposalId || expected.proposalRevision !== decision.proposalRevision
      || expected.reviewedPayloadHash !== decision.payloadHash)) throw conflict();
    await assertPendingApproval(tx, row, { proposalId: decision.proposalId, proposalRevision: decision.proposalRevision,
      reviewedPayloadHash: decision.payloadHash });
    const lease = await holdIdleRun(tx, row, row.expiresAt, 'RUNNING');
    const waiting = await transitionOn(tx, lease, task.revision, 'waiting_confirmation');
    await releaseIdleRun(tx, scopeId, lease, waiting.lease.revision);
  }

  // 仅在原运行、持有者、租约、修订和围栏均吻合时回收过期租约。调用方须在同一事务核清步骤、用量和收据。
  async function retireExpiredLease(tx: Tx, run: Pick<Prisma.AiRunGetPayload<{}>, 'id' | 'scopeId' | 'taskId' | 'revision'
    | 'status' | 'leaseOwnerId' | 'leaseExpiresAt' | 'fencingToken'>) {
    if (!run.leaseOwnerId || !run.leaseExpiresAt || run.leaseExpiresAt > clock()) throw conflict();
    const retired = await tx.aiRun.updateMany({ where: { scopeId: run.scopeId, taskId: run.taskId, id: run.id,
      revision: run.revision, status: run.status, leaseOwnerId: run.leaseOwnerId, leaseExpiresAt: run.leaseExpiresAt,
      fencingToken: run.fencingToken }, data: { leaseOwnerId: null, leaseExpiresAt: null, revision: { increment: 1 } } });
    if (retired.count !== 1) throw conflict();
  }

  async function assertDispatchOn(tx: Tx, value: unknown, reference: AiTaskTransactionReference) {
    // Queue/HTTP data is a locator, not custody. A claimant must obtain a fresh
    // current-authorized receipt in this binding before entering any Native.
    const lease = value && typeof value === 'object' ? claims.get(value) : undefined;
    if (!lease) throw denied();
    const row = await locked(tx, lease.collaborationId, 'read_metadata');
    const original = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
      scopeId: row.scopeId, collaborationId: row.id, nodeId: lease.nodeId
    } } });
    if (!original || original.taskId !== lease.taskId || original.dispatchKey !== lease.dispatchKey
      || original.holderId !== lease.holderId) throw conflict();
    // Pause and cancellation retire work custody immediately. Let only the
    // original holder surrender its Run under the independent release policy.
    // The Run repository still compares holder, revisions, fence and deadline.
    if (reference.kind === 'task_control' && reference.operation === 'release_run') {
      if (reference.taskId !== original.taskId || original.fence < BigInt(lease.fence)) throw denied();
      await authority.actionOn(tx, original.taskId, 'release_run');
      return;
    }
    if (String(original.fence) !== lease.fence
      || original.leaseExpiresAt.getTime() !== lease.leaseExpiresAt.getTime() || original.leaseExpiresAt <= clock()) throw conflict();
    const taskId = reference.kind === 'task' || reference.kind === 'task_control' ? reference.taskId
      : reference.kind === 'step' ? (await tx.aiStep.findUnique({ where: { id: reference.stepId }, select: { taskId: true } }))?.taskId
        : reference.kind === 'invocation' ? (await tx.aiGatewayInvocation.findUnique({ where: {
          scopeId_callId: { scopeId: row.scopeId, callId: reference.callId } }, select: { taskId: true } }))?.taskId : undefined;
    if (taskId !== original.taskId) throw denied();
    if (lease.purpose === 'new_work') {
      const grant = await currentGrant(tx, row);
      if (original.grantId !== grant.id) throw denied();
      const plan = await planOn(tx, row), node = plan?.nodes.find(node => node.nodeId === original.nodeId);
      if (!node || node.dispatchKey !== original.dispatchKey) throw conflict();
      await verifyDispatchInput(tx, row, node, original);
      if (await tx.aiRun.findFirst({ where: { scopeId: row.scopeId, taskId: original.taskId,
        leaseOwnerId: { not: lease.holderId }, NOT: { leaseOwnerId: null } }, select: { id: true } })) throw conflict();
    } else {
      // Recovery custody does not permit ordinary model/business invocation.
      // The original Task policy must independently admit this read/release.
      if (reference.kind !== 'task_control' || reference.operation && !['claim_recovery_run', 'release_run'].includes(reference.operation)) throw denied();
      await authority.actionOn(tx, original.taskId, reference.operation ?? 'read_step_terminal');
    }
  }

  // Only the coordinator can pause for a member's fields or the original approval.
  // Use the same transition/event CAS as Runner. There is no separate collaboration status.
  async function transitionOn(tx: Tx, lease: AiTaskRunnerLease, revision: number,
    to: 'waiting_input' | 'waiting_confirmation' | 'running') {
    const { taskId, runId, holderId, fencingToken } = lease;
    const access = async () => aiTaskAccessFromContext(await authority.actionOn(tx, taskId, 'transition_task'), taskId, clock());
    const caller = await access();
    const task = await tx.aiTask.findFirst({ where: caller.where, select: taskTransitionSelect });
    if (!task || task.cancelRequestedAt || task.revision !== revision) throw conflict();
    const command: TaskTransitionCommand = { taskId, expectedRevision: revision, to,
      reason: to === 'waiting_input' ? 'input_required' : to === 'waiting_confirmation' ? 'confirmation_required' : 'resume',
      lease: { runId, holderId, fencingToken, revision: lease.revision } };
    const rows = await lockTaskTransition(tx, caller, task, command, () => {});
    if (rows.some(step => step.runId !== runId) || rows[0]?.status !== 'SUCCEEDED'
      || rows.length !== (to === 'waiting_confirmation' || task.status === 'WAITING_CONFIRMATION' ? 2 : 1)
      || rows[1] && (rows[1].status !== 'PENDING' || rows[1].effect !== 'NONE')) throw conflict();
    const result = await recordTaskTransition(tx, caller, task, rows, command, false, access);
    if (!result.runRevision) throw conflict();
    return { taskRevision: result.event.taskRevision, lease: { ...lease, revision: result.runRevision } };
  }

  return Object.freeze({
    async stopRejectedOn(tx: Tx, decision: Readonly<AiApprovalRecord>) {
      const { taskId, scopeId, proposalId, proposalRevision, payloadHash, approvalId } = decision;
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task_control', taskId }, async () => {
        const root = await locked(tx, taskId, 'transition_task');
        if (root.scopeId !== scopeId || root.ownerId !== decision.actorId || decision.decision !== 'rejected'
          || !await tx.aiApproval.findFirst({ where: { scopeId, taskId, proposalId, proposalRevision, payloadHash,
            id: approvalId, actorKind: 'USER', actorId: root.ownerId, audience: 'OPERATOR', decision: 'REJECTED' } })
          || !await tx.aiStep.findFirst({ where: { scopeId, taskId, id: proposalId, status: 'PENDING', effect: 'NONE',
            task: { status: 'WAITING_CONFIRMATION' } } })
          || await tx.aiApprovalConsumption.findFirst({ where: { scopeId, taskId } })) throw conflict();
        await stopCoordinatorOn(tx, root);
      });
    },
    async waitForFieldsOn(tx: Tx, lease: AiTaskRunnerLease, revision: number) {
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task', taskId: lease.taskId }, async () => {
        const row = await locked(tx, lease.taskId, 'transition_task');
        await currentGrant(tx, row);
        return transitionOn(tx, lease, revision, 'waiting_input');
      });
    },
    /** 停止期间的在途步骤仍由原 Runner 核账。释放后只结算已核清的原步骤，
     * 不把取消请求当作没有业务结果的证明。 */
    async settleStoppedRun(claim: object, checkReceipt?: (tx: Tx, resultRef: string) => Promise<void>) {
      const lease = claims.get(claim);
      if (!lease?.reconcile || lease.purpose !== 'original_only') throw denied();
      const { taskId, collaborationId, reconcile: original } = lease;
      return transact(collaborationId, async tx => {
        const reference = { kind: 'task_control', taskId, operation: 'claim_recovery_run' } as const;
        await assertDispatchOn(tx, claim, reference);
        const root = await locked(tx, collaborationId, 'read_metadata');
        if (!root.cancelRequestedAt) throw conflict();
        const key = { taskId, scopeId: root.scopeId };
        const steps = await tx.aiStep.findMany({ where: key, orderBy: { sequence: 'desc' }, take: 3 });
        const last = steps[0];
        if (!last || last.id !== original.stepId || steps.length > (taskId === collaborationId ? 2 : 1)
          || steps.some((step, index) => step.runId !== original.runId || step.sequence !== steps.length - index
            || index > 0 && (step.status !== 'SUCCEEDED' || !step.resultRef || step.effect !== 'NONE'))) throw conflict();
        if (last.status === 'PENDING') {
          const context = await authority.actionOn(tx, taskId, 'claim_recovery_run');
          if (context.scope.kind !== 'tenant' || !await canSettlePendingCancellation(tx, root.scopeId, taskId, last.id,
            context.scope.tenantId)) throw conflict();
        } else {
          if (!checkReceipt || !last.resultRef || !['SUCCEEDED', 'FAILED'].includes(last.status)) throw conflict();
          if (last.effect === 'COMMITTED') {
            if (taskId !== collaborationId || last.sequence !== 2) throw conflict();
            await checkReceipt(tx, last.resultRef);
          } else if (await tx.aiApprovalConsumption.findFirst({ where: key, select: { actionId: true } })) throw conflict();
        }
        const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: root.scopeId, status: 'CANCEL_REQUESTED',
          // 核对仅可补记最后一步的一次结果。任何其他修订都需重新打开原任务。
          revision: { in: [original.participantRevision, original.participantRevision + 1] } }, select: { revision: true } });
        if (!task) throw conflict();
        await settleStoppedOn(tx, root, taskId, task.revision, 'RUNNING', lease.leaseExpiresAt, 'claim_recovery_run');
        await assertDispatchOn(tx, claim, reference);
        await change(tx, root, {});
      });
    },
    /** 只有原分析已核清、第二步从未登记时，才把中断的负责人退回待填写。
     * 原 Run 核账退出后另取短租约，两次状态变更和最后的原账复核一起提交。 */
    async restoreInputWait(claim: object, check: (tx: Tx) => Promise<void>) {
      const lease = claims.get(claim);
      if (!lease?.reconcile || lease.purpose !== 'original_only' || lease.nodeId !== 'coordinator:1'
        || lease.taskId !== lease.collaborationId) throw denied();
      const { taskId, reconcile: original } = lease;
      return transact(taskId, async tx => {
        await assertDispatchOn(tx, claim, { kind: 'task_control', taskId });
        const root = await locked(tx, taskId, 'transition_task'), { scopeId } = root;
        if (root.cancelRequestedAt || root.expiresAt <= clock()) throw denied();
        const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId, cancelRequestedAt: null,
          status: { in: ['RUNNING', 'WAITING_EXTERNAL'] }, proposals: { none: {} },
          revision: { in: [original.participantRevision, original.participantRevision + 1] },
          steps: { some: { id: original.stepId, runId: original.runId, sequence: 1, status: 'SUCCEEDED', resultRef: { not: null } },
            none: { sequence: { gt: 1 } } } },
          select: { revision: true, status: true, scope: { select: { tenantId: true } } } });
        if (!task?.scope.tenantId) throw conflict();
        await check(tx);
        const held = await holdIdleRun(tx, root, root.expiresAt, 'RUNNING');
        const current = task.status === 'WAITING_EXTERNAL' ? await transitionOn(tx, held, task.revision, 'running')
          : { lease: held, taskRevision: task.revision };
        const paused = await transitionOn(tx, current.lease, current.taskRevision, 'waiting_input');
        await releaseIdleRun(tx, scopeId, held, paused.lease.revision);
        if (await aiTaskHasUnsettledExecution(tx, scopeId, taskId, { kind: 'TENANT', tenantId: task.scope.tenantId, workspaceId: null }))
          throw conflict();
        await assertDispatchOn(tx, claim, { kind: 'task_control', taskId });
        if (root.expiresAt <= clock()) throw denied();
        await change(tx, root, {});
      });
    },
    /** A member response may move only an idle, measured original Run. The short
     * lease exists only within this transaction. It cannot invoke any tool. */
    async continueCoordinator<T>(command: { taskId: string; expectedRevision: number; taskRevision: number;
      from: 'WAITING_INPUT' | 'WAITING_CONFIRMATION' },
      participant: (tx: Tx, current: { taskRevision: number; lease: AiTaskRunnerLease }) => Promise<{ result: T;
        taskRevision: number; runRevision: number }>) {
      const { taskId, from } = command;
      return transact(taskId, async tx => {
        const root = await locked(tx, taskId, 'transition_task');
        const { scopeId } = root;
        const grant = await currentGrant(tx, root);
        if (root.revision !== command.expectedRevision) throw conflict();
        const task = await tx.aiTask.findFirst({ where: { scopeId, id: taskId, status: from, revision: command.taskRevision,
          cancelRequestedAt: null }, select: { id: true } });
        const scope = await tx.aiScope.findUnique({ where: { id: scopeId } });
        if (!task || !scope?.tenantId
          || await aiTaskHasUnsettledExecution(tx, scopeId, taskId, { tenantId: scope.tenantId, kind: 'TENANT', workspaceId: null })) throw conflict();
        const lease = await holdIdleRun(tx, root, grant.expiresAt, 'RUNNING');
        // 兼容分开恢复的旧宿主。恢复本身也必须经过并发检查。
        if (from === 'WAITING_CONFIRMATION') await assertDispatchCapacity(tx, root, taskId, clock());
        const resumed = await transitionOn(tx, lease, command.taskRevision, 'running');
        const saved = await participant(tx, resumed);
        let releaseRevision = resumed.lease.revision;
        if (from === 'WAITING_INPUT') {
          if (saved.taskRevision !== resumed.taskRevision + 1 || saved.runRevision !== resumed.lease.revision + 1) throw conflict();
          const paused = await transitionOn(tx, { ...lease, revision: saved.runRevision }, saved.taskRevision, 'waiting_confirmation');
          releaseRevision = paused.lease.revision;
        } else if (saved.taskRevision !== resumed.taskRevision || saved.runRevision !== releaseRevision) throw conflict();
        await releaseIdleRun(tx, scopeId, lease, releaseRevision);
        // Invalidate custody from analysis even if its lease has time left.
        const changed = await tx.aiCollaborationDispatch.updateMany({ where: { scopeId, collaborationId: taskId,
          taskId, nodeId: 'coordinator:1' }, data: { fence: { increment: 1n }, leaseExpiresAt: clock() } });
        if (changed.count !== 1) throw conflict();
        await currentGrant(tx, root);
        await change(tx, root, {});
        return saved.result;
      });
    },
    /** Used by the original Native participant before/after every child write;
     * the returned lease alone is neither business permission nor a Run lease. */
    assertDispatchOn,
    async control(value: unknown, verifyBasis: (tx: Tx, root: Readonly<Collaboration>) => Promise<void>) {
      const command = parse(control, value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        const { current, coordinator, identity } = await controlOn(tx, row);
        const operationId = requestFingerprint([identity, command]);
        if (current?.lastControlOperationId === operationId) return current;
        if (row.revision !== command.expectedRevision || (current?.controlRevision ?? 0) !== command.expectedControlRevision) throw conflict();
        // 批准写在原提案上，协作修订可能未变。持有根锁后核实决定，避免并发接管把已批准的动作交给人工重填。
        if (command.action === 'human_takeover' && await tx.aiApproval.findFirst({ where: {
          scopeId: row.scopeId, taskId: row.rootTaskId, decision: 'APPROVED' }, select: { id: true } })) throw conflict();
        const args = { identity, taskId: row.id, operationId, expectedControlRevision: command.expectedControlRevision };
        if (command.action === 'resume') {
          await currentGrant(tx, row, 'resume');
          await verifyBasis(tx, row);
          await restoreApprovalWait(tx, row);
        } else if (current?.controlState === 'taken_over_by_human' || command.action === 'pause' && current?.controlState === 'paused') throw conflict();
        const result = command.action === 'resume'
          ? await coordinator.resumeAfterControl({ ...args, acknowledgedBusinessObjects: [] })
          : await coordinator.applyControlAction({ ...args, action: command.action, reason: command.action });
        if (!result.ok) throw conflict();
        // A later resume must never restore custody to a holder from before the pause.
        if (command.action !== 'resume') await tx.aiCollaborationDispatch.updateMany({
          where: { scopeId: row.scopeId, collaborationId: row.id }, data: { fence: { increment: 1n }, leaseExpiresAt: clock() } });
        await change(tx, row, {});
        return result.record;
      });
    },
    async commitManual<T>(value: unknown, save: (tx: Tx, root: Readonly<Collaboration>) =>
      Promise<{ object: GuiBusinessObjectFingerprint; result: T }>) {
      const command = parse(control.omit({ action: true }), value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        const { current, coordinator, identity, unsettled } = await controlOn(tx, row);
        if (row.revision !== command.expectedRevision || current?.controlState !== 'taken_over_by_human'
          || current.controlRevision !== command.expectedControlRevision || (await unsettled()).length) throw conflict();
        const { result, object } = await save(tx, row);
        const recorded = await coordinator.recordGuiBusinessMutation({ identity, taskId: row.id, object });
        if (!recorded.ok || row.expiresAt <= clock()) throw conflict();
        await stopCoordinatorOn(tx, row);
        return result;
      });
    },
    /** Reviewing a proposed effect needs the current coordinator, but must not
     * claim a Run, extend the user's grant or re-dispatch a finished step. */
    async assertCoordinatorOn(tx: Tx, taskId: string, expectedRevision?: number) {
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task_control', taskId }, async () => {
        await input.assertDataAvailable(tx);
        const row = await locked(tx, taskId, 'transition_task');
        // 先核成员已见的修订。旧页遇到暂停或换会话时，可明确告知本次尚未写决定。
        if (expectedRevision !== undefined && row.revision !== expectedRevision) throw conflict();
        const grant = await currentGrant(tx, row), plan = await planOn(tx, row);
        const node = plan?.nodes.find(item => item.role === 'coordinator');
        if (!node || !plan || node.taskKey !== row.creationKey) throw denied();
        const original = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
          scopeId: row.scopeId, collaborationId: row.id, nodeId: node.nodeId
        } } });
        if (!original || original.taskId !== taskId || original.grantId !== grant.id) throw denied();
        await verifyDispatchInput(tx, row, node, original);
        return { scopeId: row.scopeId, ownerId: row.ownerId, collaborationRevision: row.revision, planRevision: plan.revision,
          planHash: requestFingerprint(plan), goalHash: row.confirmedInputHash, expiresAt: new Date(grant.expiresAt) };
      });
    },
    /** Same holder and evidence checks as an approved claim. Reviewing never changes the wait or the fence. */
    async assertApprovedReviewOn(tx: Tx, taskId: string, expected: z.infer<typeof approvedVersion>) {
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task_control', taskId }, async () => {
        const row = await locked(tx, taskId, 'transition_task');
        await currentGrant(tx, row);
        const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: row.scopeId }, select: { status: true } });
        if (!task || (task.status !== 'WAITING_CONFIRMATION' && task.status !== 'RUNNING')) throw conflict();
        if (task.status === 'RUNNING') {
          const dispatch = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
            scopeId: row.scopeId, collaborationId: taskId, nodeId: 'coordinator:1' } } });
          if (!dispatch || dispatch.taskId !== taskId || dispatch.leaseExpiresAt > clock()) throw conflict();
        }
        await assertPendingApproval(tx, row, parse(approvedVersion, expected), task.status);
      });
    },
    /** 原批准后的进程可能在取得 Run 租约、登记执行前退出。只恢复等待点，绝不从核对动作派发。 */
    async reconcileApprovedWait(value: unknown, checkAnalysisOn: (tx: Tx) => Promise<void>) {
      const { collaborationId: taskId, expectedRevision, taskRevision, runId, runRevision, approval } = parse(interruptedApproval, value);
      return transact(taskId, async tx => {
        const root = await locked(tx, taskId, 'transition_task');
        if (root.revision !== expectedRevision || root.cancelRequestedAt || root.expiresAt <= clock()) throw conflict();
        const caller = await authority.actionOn(tx, taskId, 'claim_recovery_run');
        if (caller.scope.kind !== 'tenant' || caller.actor.kind !== 'user' || caller.actor.userId !== root.ownerId) throw denied();
        const { scopeId } = root;
        const dispatch = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_taskId: { scopeId, taskId } } });
        const plan = await planOn(tx, root), node = plan?.nodes.find(item => item.nodeId === 'coordinator:1');
        if (!node || !dispatch || dispatch.nodeId !== node.nodeId || dispatch.collaborationId !== taskId
          || dispatch.leaseExpiresAt > clock()) throw conflict();
        await verifyDispatchInput(tx, root, node, dispatch, 'reconcile');
        const run = await tx.aiRun.findFirst({ where: { id: runId, scopeId, taskId, sequence: 1, revision: runRevision,
          status: 'RUNNING', endedAt: null, actorKind: 'USER', actorId: root.ownerId,
          task: { revision: taskRevision, status: 'RUNNING', cancelRequestedAt: null },
          steps: { some: { id: approval.proposalId, sequence: 2, status: 'PENDING', effect: 'NONE' } } } });
        if (!run) throw conflict();
        await checkAnalysisOn(tx);
        await retireExpiredLease(tx, run);
        await restoreApprovalWait(tx, root, approval);
        const limits = readAiCollaborationOriginalPolicy(root).resources.total;
        if (await aiTaskHasUnsettledExecution(tx, scopeId, taskId, { kind: 'TENANT', tenantId: caller.scope.tenantId, workspaceId: null })
          || !await isStoppedRunAccountedOn(tx, root, taskId, limits) || root.expiresAt <= clock()) throw conflict();
        const revoked = await tx.aiCollaborationDispatch.updateMany({ where: { scopeId, taskId, collaborationId: taskId,
          nodeId: node.nodeId, fence: dispatch.fence, leaseExpiresAt: dispatch.leaseExpiresAt }, data: { fence: { increment: 1n } } });
        if (revoked.count !== 1) throw conflict();
        await change(tx, root, {});
      });
    },
    async claimDispatch(value: unknown, approved?: z.infer<typeof approvedVersion>,
      approvalCheck?: { status: 'WAITING_CONFIRMATION' | 'RUNNING'; taskRevision: number; verifyApprovedOn(tx: Tx): Promise<void> }) {
      const command = parse(dispatchClaim, value);
      const expected = approved === undefined ? undefined : parse(approvedVersion, approved);
      if (approvalCheck && (!expected || command.reconcile || typeof approvalCheck.verifyApprovedOn !== 'function')) throw denied();
      const status = approvalCheck ? parse(z.enum(['WAITING_CONFIRMATION', 'RUNNING']), approvalCheck.status) : 'RUNNING';
      const taskRevision = approvalCheck && parse(uint, approvalCheck.taskRevision);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'read_metadata');
        const plan = await planOn(tx, row), node = plan?.nodes.find(item => item.nodeId === command.nodeId);
        if (!node) throw conflict();
        const original = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
          scopeId: row.scopeId, collaborationId: row.id, nodeId: command.nodeId
        } } });
        if (!original || original.dispatchKey !== node.dispatchKey) throw conflict();
        await authority.actionOn(tx, original.taskId, 'read_metadata');
        let approvalDeadline: Date | undefined;
        if (expected) {
          if (node.nodeId !== 'coordinator:1' || original.taskId !== row.id) throw denied();
          approvalDeadline = await assertPendingApproval(tx, row, expected, status, taskRevision);
        }
        const purpose = expected ? 'new_work' as const : row.cancelRequestedAt || row.expiresAt <= clock()
          ? 'original_only' as const : await dispatchPurpose(tx, row, original.taskId);
        let pendingCancellation = false;
        if (command.reconcile) {
          // 核对必须命中所见的原运行和最后一步。已请求停止的未启动步骤仅允许核账结束。
          const { participantTaskId, participantRevision, runId, stepId } = command.reconcile;
          if (purpose !== 'original_only' || participantTaskId !== original.taskId) throw conflict();
          // 原账按当前本人核对权办理，失效的旧会话不能授予任何新工作资格。
          const context = await authority.actionOn(tx, participantTaskId, 'claim_recovery_run');
          await verifyDispatchInput(tx, row, node, original, 'reconcile');
          const run = await tx.aiRun.findFirst({ where: { id: runId, scopeId: row.scopeId, taskId: participantTaskId,
            sequence: 1, actorKind: 'USER', actorId: row.ownerId, status: 'RUNNING', endedAt: null,
            task: { revision: participantRevision, ...(row.cancelRequestedAt
              ? { status: 'CANCEL_REQUESTED', cancelRequestedAt: { not: null } }
              : { status: { in: ['RUNNING', 'WAITING_EXTERNAL'] }, cancelRequestedAt: null }) },
            OR: [{ leaseOwnerId: null, leaseExpiresAt: null }, { leaseOwnerId: { not: null }, leaseExpiresAt: { lte: clock() } }] },
            select: { steps: { orderBy: { sequence: 'desc' }, take: 1, select: { id: true, status: true } } } });
          const step = run?.steps[0];
          if (!step || step.id !== stepId) throw conflict();
          if (step.status === 'PENDING') {
            if (!row.cancelRequestedAt || context.scope.kind !== 'tenant'
              || !await canSettlePendingCancellation(tx, row.scopeId, participantTaskId, stepId, context.scope.tenantId)) throw conflict();
            pendingCancellation = true;
          } else if (!['RUNNING', 'UNKNOWN', 'SUCCEEDED', 'FAILED'].includes(step.status)) throw conflict();
        }
        const policy = readAiCollaborationOriginalPolicy(row);
        const now = clock(), until = command.leaseExpiresAt;
        if (until <= now || until.getTime() - now.getTime() > policy.maxLeaseMs) throw denied();
        const queueDeadline = purpose === 'new_work' && !expected && collaborationQueueDeadline(original.createdAt, policy.maxQueueMs);
        if (queueDeadline && now > queueDeadline) throw denied();
        let grantId = original.grantId;
        if (purpose === 'new_work') {
          const grant = await currentGrant(tx, row);
          grantId = grant.id;
          if (until > grant.expiresAt || until > row.expiresAt) throw denied();
          await verifyDispatchInput(tx, row, node, original);
        } else await authority.actionOn(tx, original.taskId, 'read_step_terminal');
        const nextFence = BigInt(command.expectedFence) + 1n;
        const receipt = (replayed: boolean) => {
          const value = Object.freeze({ collaborationId: row.id, nodeId: node.nodeId,
            taskId: original.taskId, dispatchKey: original.dispatchKey, fence: String(nextFence), holderId: command.holderId,
            leaseExpiresAt: new Date(until), purpose, revision: replayed ? row.revision : row.revision + 1, replayed,
            ...(pendingCancellation && { pendingCancellation: true as const }) });
          claims.set(value, parse(dispatchLease, { collaborationId: value.collaborationId, nodeId: value.nodeId,
            taskId: value.taskId, dispatchKey: value.dispatchKey, fence: value.fence, holderId: value.holderId,
            leaseExpiresAt: new Date(until), purpose, reconcile: command.reconcile }));
          return value;
        };
        // Same CAS retry only reads its custody. Purpose is derived anew; it
        // can become original_only, never revive an already started task.
        if (original.fence === nextFence && original.holderId === command.holderId
          && original.leaseExpiresAt.getTime() === until.getTime()) return receipt(true);
        if (row.revision !== command.expectedRevision || row.planRevision !== command.planRevision
          || original.fence !== BigInt(command.expectedFence)
          || original.holderId !== command.holderId && original.leaseExpiresAt > now) throw conflict();
        if (purpose === 'new_work') await assertDispatchCapacity(tx, row, original.taskId, now);
        if (approvalCheck && taskRevision) {
          // 同一原生事务完成复权、恢复和领取。任何一步不成立，任务仍停在原审批等待点。
          const caller = await authority.actionOn(tx, row.id, 'transition_task');
          if (caller.scope.kind !== 'tenant' || status === 'WAITING_CONFIRMATION' && await aiTaskHasUnsettledExecution(tx, row.scopeId, row.id,
            { kind: 'TENANT', tenantId: caller.scope.tenantId, workspaceId: null })) throw conflict();
          await approvalCheck.verifyApprovedOn(tx);
          if (status === 'WAITING_CONFIRMATION') {
            const held = await holdIdleRun(tx, row, until, 'RUNNING');
            const resumed = await transitionOn(tx, held, taskRevision, 'running');
            await releaseIdleRun(tx, row.scopeId, held, resumed.lease.revision);
          }
          if ((await currentGrant(tx, row)).id !== grantId || until <= clock()) throw denied();
        }
        // 等待并发锁或复权期间也可能跨过排队、派发或批准期限。
        const claimedAt = clock();
        if (until <= claimedAt || approvalDeadline && approvalDeadline <= claimedAt || queueDeadline && claimedAt > queueDeadline) throw denied();
        const changed = await tx.aiCollaborationDispatch.updateMany({ where: { scopeId: row.scopeId,
          collaborationId: row.id, nodeId: original.nodeId, fence: original.fence, holderId: original.holderId,
          leaseExpiresAt: original.leaseExpiresAt }, data: { fence: nextFence, holderId: command.holderId, leaseExpiresAt: until, grantId } });
        if (changed.count !== 1) throw conflict();
        await change(tx, row, {});
        return receipt(false);
      });
    },
    /** Original creation holds this root fence BEFORE inserting a child Task.
     * This is an input/association observation, never a dispatch permit. */
    async prepareDispatchOn(tx: Tx, value: unknown) {
      const command = parse(dispatchPreparation, value);
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task_control', taskId: command.collaborationId }, async () => {
        await input.assertDataAvailable(tx);
        const { row, node, source } = await dispatchInputOn(tx, command);
        if (node.role === 'coordinator') throw denied();
        const previous = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
          scopeId: row.scopeId, collaborationId: row.id, nodeId: node.nodeId
        } } });
        if (!previous && (row.revision !== command.expectedRevision || row.planRevision !== command.planRevision)) throw conflict();
        return { taskKey: node.taskKey, inputHash: source.inputHash, inputRevision: source.inputRevision, scopeId: row.scopeId };
      });
    },
    /** Called from original Task creation's registerActions, after its action
     * policies. It shares the first Task/Run transaction and records no dispatch. */
    async registerRootOn(tx: Tx, value: unknown, initial?: InitialPlan) {
      const command = parse(rootCommand, value);
      const proposal = initial && structuredClone(initial.proposal);
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task_control', taskId: command.rootTaskId }, async () => {
        await input.assertDataAvailable(tx);
        const source = await authority.observeCollaborationGrantSourceOn(tx, command);
        const currentPolicy = await policy(tx, source.scopeId, command.policyRevision);
        const creation = identifyAiCollaborationCreation({ tenantId: source.tenantId, ownerId: source.actorId,
          scopeId: source.scopeId, mode: command.mode, inputHash: source.inputHash, operationKey: command.operationKey });
        const previous = await tx.aiCollaboration.findUnique({ where: { scopeId_rootTaskId: {
          scopeId: source.scopeId, rootTaskId: command.rootTaskId
        } } });
        if (previous) {
          if (previous.creationFingerprint !== creation.creationFingerprint || previous.creationKey !== creation.creationKey
            || previous.ownerId !== source.actorId) throw conflict();
          return { collaborationId: previous.id, revision: previous.revision, replayed: true };
        }
        const configuration = parseAiCollaborationPolicy(currentPolicy.configuration);
        const expiresAt = new Date(Math.min(command.policyDeadline.getTime(), currentPolicy.expiresAt.getTime(),
          clock().getTime() + configuration.maxWallMs));
        const grantExpiresAt = new Date(Math.min(Date.parse(source.expiresAt), expiresAt.getTime()));
        // Root Task identity also identifies the collaboration, so a lost
        // response cannot allocate a second root or a new execution grant.
        const collaborationId = command.rootTaskId;
        const grantId = collaborationId;
        const row = await tx.aiCollaboration.create({ data: { id: collaborationId, scopeId: source.scopeId, scopeKind: 'TENANT',
          ownerId: source.actorId, rootTaskId: command.rootTaskId, ...creation, templateId: template.id,
          templateVersion: template.version, mode: command.mode, confirmedInputHash: source.inputHash,
          policyRevision: command.policyRevision, policySnapshot: json(configuration), policyHash: requestFingerprint(configuration),
          activeGrantId: grantId, expiresAt } });
        await tx.aiCollaborationGrant.create({ data: { id: grantId, scopeId: source.scopeId, collaborationId,
          actorId: source.actorId, sourceSessionId: source.sourceSessionId,
          sourceSessionWorkspaceId: source.sourceSessionWorkspaceId, operationKey: command.operationKey,
          fingerprint: requestFingerprint({ ...source, expiresAt: grantExpiresAt.toISOString(), policyRevision: command.policyRevision }),
          confirmedInputHash: source.inputHash, policyRevision: command.policyRevision,
          actionPolicyRevision: source.actionPolicyRevision, purpose: 'crm_customer_renewal', expiresAt: grantExpiresAt } });
        if (initial) {
          const plan = prepareAiCollaborationPlan({ collaborationId, rootCreationKey: creation.creationKey, mode: command.mode,
            currentPlan: null, dispatchedNodes: new Set(), proposal });
          const inputs = new Map([...initial.inputs(plan)].map(([id, source]) => [id, parse(nodeInput, source)]));
          const requestHash = planRequestHash({ collaborationId, expectedRevision: row.revision }, proposal, inputs);
          const saved = await savePlanOn(tx, row, plan, requestHash, inputs);
          return { collaborationId, revision: saved.revision, replayed: false };
        }
        return { collaborationId, revision: 1, replayed: false };
      });
    },

    async replacePlan(value: unknown, proposal: unknown, sources: ReadonlyMap<AiCollaborationNodeId, NodeInput>) {
      const command = parse(mutation, value), copied = structuredClone(proposal);
      const inputs = new Map([...sources].map(([id, source]) => [id, parse(nodeInput, source)]));
      const requestHash = planRequestHash(command, copied, inputs);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        const current = await planOn(tx, row);
        await currentGrant(tx, row);
        const original = await tx.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_mutationRevision: {
          scopeId: row.scopeId, collaborationId: row.id, mutationRevision: command.expectedRevision
        } } });
        if (original) {
          if (original.requestHash !== requestHash) throw conflict();
          if (original.contentHash !== requestFingerprint(original.content)) throw unavailable();
          const plan = original.content as unknown as AiCollaborationPlan;
          for (const node of plan.nodes) {
            const source = inputs.get(node.nodeId);
            if (!source) throw unavailable();
            await input.assertNodeInput(tx, row, node, source);
          }
          // Return the original accepted revision even if a subsequent edit
          // exists. A lost response never creates a second plan mutation.
          return { collaborationId: row.id, revision: original.mutationRevision + 1, plan, replayed: true };
        }
        if (row.revision !== command.expectedRevision) throw conflict();
        const dispatched = await tx.aiCollaborationDispatch.findMany({ where: { scopeId: row.scopeId, collaborationId: row.id } });
        const plan = prepareAiCollaborationPlan({ collaborationId: row.id, rootCreationKey: row.creationKey,
          mode: row.mode as 'single' | 'multi', currentPlan: current,
          dispatchedNodes: new Set(dispatched.map(node => node.nodeId as AiCollaborationNodeId)), proposal: copied });
        for (const original of dispatched) {
          const source = inputs.get(original.nodeId as AiCollaborationNodeId);
          if (!source || original.inputHash !== source.inputHash || original.inputRevision !== source.inputRevision) throw conflict();
        }
        return savePlanOn(tx, row, plan, requestHash, inputs);
      });
    },

    /** Original child Task creation calls this after registerActions. The
     * root-row fence makes a competing plan revision or cancellation win
     * before a stale node can be associated. This only registers Task custody. */
    async registerDispatchOn(tx: Tx, value: unknown) {
      const command = parse(dispatchCommand, value);
      return transactions.withHeldAiTaskTransaction(tx, { kind: 'task_control', taskId: command.collaborationId }, async () => {
        await input.assertDataAvailable(tx);
        const { row, grant, node, source } = await dispatchInputOn(tx, command);
        const child = await locate(tx, command.taskId, 'transition_task');
        assertTaskInput(row, node, source, child.task);
        const previous = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
          scopeId: row.scopeId, collaborationId: row.id, nodeId: node.nodeId
        } } });
        if (previous) {
          if (previous.taskId !== command.taskId || previous.dispatchKey !== node.dispatchKey
            || previous.inputHash !== source.inputHash || previous.inputRevision !== source.inputRevision) throw conflict();
          return { taskId: previous.taskId, dispatchKey: previous.dispatchKey, fence: String(previous.fence), replayed: true };
        }
        if (row.revision !== command.expectedRevision || row.planRevision !== command.planRevision) throw conflict();
        // Dependencies are original Tasks. Unknown, input waits and approval
        // waits cannot be treated as completed by a collaboration row.
        const dependencies = await tx.aiCollaborationDispatch.findMany({ where: {
          scopeId: row.scopeId, collaborationId: row.id, nodeId: { in: [...node.dependsOn] }
        }, include: { task: { select: { status: true } } } });
        if (dependencies.length !== node.dependsOn.length
          || dependencies.some(item => item.task.status !== 'SUCCEEDED')) throw conflict();
        await assertDispatchCapacity(tx, row, child.task.id, clock());
        const until = Math.min(command.leaseExpiresAt.getTime(), grant.expiresAt.getTime(), row.expiresAt.getTime());
        if (!Number.isFinite(until) || until <= clock().getTime()
          || until - clock().getTime() > readAiCollaborationOriginalPolicy(row).maxLeaseMs) throw denied();
        await tx.aiCollaborationDispatch.create({ data: { scopeId: row.scopeId, collaborationId: row.id,
          nodeId: node.nodeId, dispatchKey: node.dispatchKey, taskId: child.task.id,
          planRevision: row.planRevision, inputRevision: source.inputRevision, inputHash: source.inputHash,
          grantId: grant.id, holderId: command.holderId, leaseExpiresAt: new Date(until) } });
        await change(tx, row, {});
        return { taskId: child.task.id, dispatchKey: node.dispatchKey, fence: '1', replayed: false };
      });
    },

    /** 停止可能发生在领取 Run 与首次登记之间，或待办登记后仍未执行时。
     * 过期只允许竞争原租约。原任务、派发、步骤和两类账任一无法核清，整个事务回滚。 */
    async settleInterruptedStop(value: unknown) {
      const { collaborationId, expectedRevision, settle } = parse(interruptedStop, value);
      const { participantTaskId: taskId, participantRevision, runId, runRevision, stepId } = settle;
      return transact(collaborationId, async tx => {
        const root = await locked(tx, collaborationId, 'read_metadata');
        if (!root.cancelRequestedAt || root.revision !== expectedRevision) throw conflict();
        const { scopeId } = root, key = { scopeId, taskId };
        const dispatch = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_taskId: key } });
        const now = clock();
        if (!dispatch || dispatch.collaborationId !== collaborationId || dispatch.leaseExpiresAt > now) throw conflict();
        const plan = await planOn(tx, root);
        const node = plan?.nodes.find(item => item.nodeId === dispatch.nodeId);
        if (!node || dispatch.dispatchKey !== node.dispatchKey) throw conflict();
        const original = await locate(tx, taskId, 'read_metadata');
        assertTaskInput(root, node, dispatch, original.task);
        const caller = await authority.actionOn(tx, taskId, 'claim_recovery_run');
        if (caller.scope.kind !== 'tenant' || caller.scope.tenantId !== original.tenantId) throw denied();
        const run = await tx.aiRun.findFirst({ where: { ...key, id: runId, revision: runRevision, sequence: 1,
          actorKind: 'USER', actorId: root.ownerId, endedAt: null,
          task: { revision: participantRevision, status: 'CANCEL_REQUESTED', cancelRequestedAt: { not: null } },
          OR: [{ leaseOwnerId: null, leaseExpiresAt: null }, { leaseOwnerId: { not: null }, leaseExpiresAt: { lte: now } }],
          preparations: { none: { completedAt: null } }, overheads: { none: { completedAt: null } },
          ...(!stepId && { steps: { none: {} }, gatewayInvocations: { none: {} }, executionPhases: { none: {} },
            executionCharges: { none: { resource: { not: 'ACTIVE_MS' } } } }) },
          include: { steps: { orderBy: { sequence: 'desc' }, take: 3 } } });
        if (!run || (run.status !== 'QUEUED' && run.status !== 'RUNNING') || (run.steps[0]?.id ?? null) !== stepId
          || run.steps.length > (taskId === collaborationId ? 2 : 1)
          || run.steps.some((step, index) => step.sequence !== run.steps.length - index || step.effect !== 'NONE'
            || (index === 0 ? step.status !== 'PENDING' : step.status !== 'SUCCEEDED' || !step.resultRef))) throw conflict();
        if (run.leaseOwnerId) await retireExpiredLease(tx, run);
        if (stepId) {
          if (!await canSettlePendingCancellation(tx, scopeId, taskId, stepId, original.tenantId)) throw conflict();
        } else if (await tx.aiApprovalConsumption.findFirst({ where: key, select: { actionId: true } })
          || await tx.aiTaskResultArtifact.findFirst({ where: key, select: { id: true } })
          || await tx.aiProposal.findFirst({ where: key, select: { id: true } })) throw conflict();
        const policy = readAiCollaborationOriginalPolicy(root);
        await settleStoppedOn(tx, root, taskId, participantRevision, run.status,
          new Date(now.getTime() + policy.maxLeaseMs), 'claim_recovery_run');
        if (!await isStoppedRunAccountedOn(tx, root, taskId, policy.resources.total)) throw conflict();
        await change(tx, root, {});
        return { collaborationId, revision: root.revision + 1 };
      });
    },

    async cancel(value: unknown) {
      const command = parse(mutation, value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        if (row.cancelRequestedAt) return { collaborationId: row.id, revision: row.revision, requestedAt: row.cancelRequestedAt.toISOString() };
        if (row.revision !== command.expectedRevision) throw conflict();
        const at = await stopCoordinatorOn(tx, row);
        return { collaborationId: row.id, revision: row.revision + 1, requestedAt: at.toISOString() };
      });
    },

    /** Explicitly invoked by the original member after signing in again.
     * Preserves total deadline, plans, original dispatches and budget custody. */
    async renewGrant(value: unknown, verifyBasis?: (tx: Tx) => Promise<void>) {
      const command = parse(renewCommand, value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        if (row.cancelRequestedAt || row.expiresAt <= clock()) throw denied();
        const source = await authority.observeCollaborationGrantSourceOn(tx, { rootTaskId: row.rootTaskId,
          operationKey: command.creationOperationKey, mode: row.mode as 'single' | 'multi', policyDeadline: row.expiresAt });
        const prior = await attachedGrant(tx, row);
        if (!prior || prior.actionPolicyRevision !== source.actionPolicyRevision || source.actorId !== row.ownerId
          || source.scopeId !== row.scopeId || source.inputHash !== row.confirmedInputHash) throw denied();
        const currentPolicy = await policy(tx, row.scopeId, row.policyRevision);
        readAiCollaborationOriginalPolicy(row);
        if (currentPolicy.configurationHash !== row.policyHash) throw denied();
        const fingerprint = requestFingerprint({ source, policyRevision: row.policyRevision });
        const original = await tx.aiCollaborationGrant.findUnique({ where: { scopeId_collaborationId_operationKey: {
          scopeId: row.scopeId, collaborationId: row.id, operationKey: command.operationKey
        } } });
        if (original) {
          if (original.fingerprint !== fingerprint) throw conflict();
          if (original.revokedAt || original.expiresAt <= clock() || row.activeGrantId !== original.id) throw denied();
          return { collaborationId: row.id, revision: row.revision, expiresAt: original.expiresAt.toISOString(), replayed: true };
        }
        if (row.revision !== command.expectedRevision) throw conflict();
        if (verifyBasis) {
          await verifyBasis(tx);
          await restoreApprovalWait(tx, row);
        }
        // Renewal cannot restart work whose original Task or accounting is
        // unresolved. The recovery path settles those originals first.
        const dispatches = await tx.aiCollaborationDispatch.findMany({ where: { scopeId: row.scopeId, collaborationId: row.id },
          select: { taskId: true }, take: template.limits.nodes + 1 });
        if (dispatches.length > template.limits.nodes) throw unavailable();
        for (const taskId of new Set([row.rootTaskId, ...dispatches.map(item => item.taskId)])) {
          if (await aiTaskHasUnsettledExecution(tx, row.scopeId, taskId,
            { tenantId: source.tenantId, workspaceId: null, kind: 'TENANT' })) throw conflict();
        }
        const grantId = requestFingerprint([row.scopeId, row.id, command.operationKey]).slice(0, 36);
        await tx.aiCollaborationGrant.updateMany({ where: { scopeId: row.scopeId, collaborationId: row.id, revokedAt: null },
          data: { revokedAt: clock() } });
        await tx.aiCollaborationGrant.create({ data: { id: grantId, scopeId: row.scopeId, collaborationId: row.id,
          actorId: row.ownerId, sourceSessionId: source.sourceSessionId, sourceSessionWorkspaceId: source.sourceSessionWorkspaceId,
          operationKey: command.operationKey, fingerprint, confirmedInputHash: row.confirmedInputHash, policyRevision: row.policyRevision,
          actionPolicyRevision: source.actionPolicyRevision, purpose: 'crm_customer_renewal', expiresAt: new Date(source.expiresAt) } });
        // Renewal is possible only after the above original-ledger check. Retire
        // every previous holder before allowing the member to open a pending proposal.
        await tx.aiCollaborationDispatch.updateMany({ where: { scopeId: row.scopeId, collaborationId: row.id },
          data: { grantId, fence: { increment: 1n }, leaseExpiresAt: clock() } });
        await change(tx, row, { activeGrantId: grantId });
        return { collaborationId: row.id, revision: row.revision + 1, expiresAt: source.expiresAt, replayed: false };
      });
    },

    async read(value: unknown) {
      const collaborationId = parse(id, value);
      return transact(collaborationId, async tx => {
        const row = await locked(tx, collaborationId, 'read_metadata');
        const plan = await planOn(tx, row);
        if (plan) {
          const nodes = await tx.aiCollaborationPlanNode.findMany({ where: { scopeId: row.scopeId,
            collaborationId: row.id, planRevision: row.planRevision } });
          if (nodes.length !== plan.nodes.length) throw unavailable();
          for (const node of plan.nodes) {
            const source = nodes.find(item => item.nodeId === node.nodeId);
            if (!source) throw unavailable();
            await input.assertNodeInput(tx, row, node, source);
          }
        }
        // The current Task read authority determines visibility. Session and
        // grant locators never enter this user projection.
        return { collaborationId: row.id, revision: row.revision, mode: row.mode,
          plan, expiresAt: row.expiresAt.toISOString(), cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null };
      }, false);
    }
  });
}

/** Direct consumer for existing Task/Run/Step Native factories. This wrapper
 * fences every begin/reference/revalidation, while the original principal
 * supplies all identity and action rights. Construct anew after each claim;
 * never retain the request authority or this wrapper in a worker queue. */
export function bindPublicAiCollaborationDispatchAuthority(input: {
  original: Bound;
  collaboration: ReturnType<typeof createPublicAiCollaborationPersistence>;
  claim: Awaited<ReturnType<ReturnType<typeof createPublicAiCollaborationPersistence>['claimDispatch']>>;
}): Bound['transaction'] {
  const original = input.original.transaction;
  if (!original?.binding || typeof original.begin !== 'function' || typeof input.collaboration?.assertDispatchOn !== 'function') throw unavailable();
  const check = input.collaboration.assertDispatchOn;
  const claim = input.claim;
  const transaction = Object.freeze({ binding: `${original.binding}:collaboration:${claim.dispatchKey}:${claim.fence}`,
    async begin(tx: Tx, reference: AiTaskTransactionReference) {
      const lease = await original.begin(tx, reference);
      try {
        await check(tx, claim, reference);
        return { async verifyReference(next: AiTaskTransactionReference) {
          await lease.verifyReference(next);
          await check(tx, claim, next);
        }, async revalidate() {
          await lease.revalidate();
          await check(tx, claim, reference);
        }, close: () => lease.close?.() };
      } catch (error) { lease.close?.(); throw error; }
    }
  });
  // Return only the Native participant. Spreading a Bound authority would
  // retain closures (notably measuredEffects/principalOn) captured before this
  // fence and falsely imply that Gateway/effect entry points were fenced too.
  return transaction;
}

/** Direct consumer of original Task creation. Host selection reads its stored,
 * authorized input; client/model fields cannot select a parent or grant. The
 * same creation transaction registers action policies, then the association. */
export function bindPublicAiCollaborationTaskCreation(input: {
  original: AiTaskCreationAuthority;
  collaboration: ReturnType<typeof createPublicAiCollaborationPersistence>;
  select(tx: Tx, inputRef: string): Promise<
    | { kind: 'root'; command: Omit<z.infer<typeof rootCommand>, 'rootTaskId'>; initialPlan?: InitialPlan }
    | { kind: 'node'; command: z.infer<typeof dispatchPreparation> }
  >;
}): AiTaskCreationAuthority {
  if (typeof input.original?.resolve !== 'function' || typeof input.original.registerActions !== 'function'
    || typeof input.original.assertCreationOpen !== 'function' || typeof input.select !== 'function') throw unavailable();
  return Object.freeze<AiTaskCreationAuthority>({
    resolve: input.original.resolve.bind(input.original),
    async assertCreationOpen(tx, command, grant) {
      await input.original.assertCreationOpen!(tx, command, grant);
      if (command.sceneCode !== template.id || grant.sceneVersion !== String(template.version)
        || grant.context.scope.kind !== 'tenant' || grant.context.actor.kind !== 'user') throw denied();
      const selected = await input.select(tx, command.inputRef);
      if (selected.kind === 'root') {
        const creation = identifyAiCollaborationCreation({ tenantId: grant.context.scope.tenantId,
          ownerId: grant.context.actor.userId, scopeId: grant.scopeId, inputHash: grant.inputHash,
          mode: selected.command.mode, operationKey: selected.command.operationKey });
        if (creation.creationKey !== command.creationKey) throw conflict();
      } else if (selected.kind === 'node') {
        const source = await input.collaboration.prepareDispatchOn(tx, selected.command);
        if (source.scopeId !== grant.scopeId || source.inputHash !== grant.inputHash
          || source.inputRevision !== grant.inputRevision || source.taskKey !== command.creationKey) throw denied();
      } else throw denied();
    },
    async registerActions(tx, created) {
      await input.original.registerActions!(tx, created);
      const selected = await input.select(tx, created.inputRef);
      if (selected.kind === 'root') await input.collaboration.registerRootOn(tx, { ...selected.command, rootTaskId: created.taskId }, selected.initialPlan);
      else if (selected.kind === 'node') await input.collaboration.registerDispatchOn(tx, { ...selected.command, taskId: created.taskId });
      else throw denied();
    }
  });
}
