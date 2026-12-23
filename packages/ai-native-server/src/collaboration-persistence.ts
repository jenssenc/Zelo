/** Collaboration metadata participates in the original Task Native. It stores
 * plans, session-bound grants and dispatch identity, while Task/Run/Step retain
 * execution facts. A dispatch row never proves a model or business result. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AiCollaborationNodeId, AiCollaborationPlan, AiCollaborationPlanNode } from '@rental-os/platform-contracts/ai-collaboration';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { z } from 'zod';
import type { createPublicTenantTaskAuthority } from './public-tenant-task-authority';
import { AI_CRM_RENEWAL_TEMPLATE_V1, identifyAiCollaborationCreation, prepareAiCollaborationPlan } from './collaboration-plan';
import { AiTaskRepositoryError } from './task-errors';
import type { AiTaskCreationAuthority } from './task-persistence';
import { aiTaskHasUnsettledExecution } from './runtime/task-unresolved-effects';
import { parseAiCollaborationPolicy, readAiCollaborationOriginalPolicy, assertAiCollaborationPolicyPlan } from './collaboration-policy';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary, type AiTaskTransactionReference } from './task-transactions';

type Tx = Prisma.TransactionClient;
type Bound = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>['bind']>>;
type Collaboration = Prisma.AiCollaborationGetPayload<{}>;
type NodeInput = { inputRevision: number; inputHash: string };
const template = AI_CRM_RENEWAL_TEMPLATE_V1;
const id = z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const key = z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const uint = z.number().int().min(1).max(2147483647);
const nodeInput = z.object({ inputRevision: uint, inputHash: z.string().regex(/^[a-f0-9]{64}$/u) }).strict();
const rootCommand = z.object({ rootTaskId: id, operationKey: key, policyRevision: uint,
  mode: z.enum(['single', 'multi']), policyDeadline: z.date() }).strict();
const mutation = z.object({ collaborationId: id, expectedRevision: uint }).strict();
const dispatchCommand = mutation.extend({ nodeId: z.string().min(1).max(64), taskId: id,
  planRevision: uint, holderId: key, leaseExpiresAt: z.date() }).strict();
const dispatchPreparation = dispatchCommand.omit({ taskId: true });
const fence = z.string().regex(/^[1-9][0-9]{0,18}$/u).refine(value => BigInt(value) <= 9223372036854775807n);
const dispatchClaim = mutation.extend({ nodeId: z.string().min(1).max(64), planRevision: uint,
  expectedFence: fence.refine(value => BigInt(value) < 9223372036854775807n), holderId: key, leaseExpiresAt: z.date() }).strict();
const dispatchLease = z.object({ collaborationId: id, nodeId: z.string().min(1).max(64), taskId: id,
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

  async function currentGrant(tx: Tx, row: Collaboration) {
    if (!row.activeGrantId || row.cancelRequestedAt || row.expiresAt <= clock()) throw denied();
    const grant = await tx.aiCollaborationGrant.findUnique({ where: { id: row.activeGrantId } });
    if (!grant || grant.id !== row.activeGrantId || grant.scopeId !== row.scopeId || grant.collaborationId !== row.id || grant.actorId !== row.ownerId
      || grant.confirmedInputHash !== row.confirmedInputHash || grant.policyRevision !== row.policyRevision
      || grant.purpose !== 'crm_customer_renewal' || grant.revokedAt || grant.expiresAt <= clock()) throw denied();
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
    dispatch: NodeInput & { taskId: string; dispatchKey: string }) {
    const source = await nodeInputOn(tx, row, node);
    if (dispatch.inputHash !== source.inputHash || dispatch.inputRevision !== source.inputRevision
      || dispatch.dispatchKey !== node.dispatchKey) throw conflict();
    const child = await locate(tx, dispatch.taskId, 'transition_task');
    assertTaskInput(row, node, source, child.task);
  }

  async function dispatchInputOn(tx: Tx, command: z.infer<typeof dispatchPreparation>) {
    const row = await locked(tx, command.collaborationId, 'transition_task');
    const plan = await planOn(tx, row), grant = await currentGrant(tx, row);
    const node = plan?.nodes.find(item => item.nodeId === command.nodeId);
    if (!node) throw conflict();
    return { row, grant, node, source: await nodeInputOn(tx, row, node) };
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
      || original.holderId !== lease.holderId || String(original.fence) !== lease.fence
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

  return Object.freeze({
    /** Used by the original Native participant before/after every child write;
     * the returned lease alone is neither business permission nor a Run lease. */
    assertDispatchOn,
    async claimDispatch(value: unknown) {
      const command = parse(dispatchClaim, value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'read_metadata');
        const plan = await planOn(tx, row), node = plan?.nodes.find(item => item.nodeId === command.nodeId);
        if (!node) throw conflict();
        const original = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_collaborationId_nodeId: {
          scopeId: row.scopeId, collaborationId: row.id, nodeId: command.nodeId
        } } });
        if (!original || original.dispatchKey !== node.dispatchKey) throw conflict();
        await authority.actionOn(tx, original.taskId, 'read_metadata');
        const purpose = row.cancelRequestedAt || row.expiresAt <= clock()
          ? 'original_only' as const : await dispatchPurpose(tx, row, original.taskId);
        const policy = readAiCollaborationOriginalPolicy(row);
        const now = clock(), until = command.leaseExpiresAt;
        if (until <= now || until.getTime() - now.getTime() > policy.maxLeaseMs) throw denied();
        let grantId = original.grantId;
        if (purpose === 'new_work') {
          const grant = await currentGrant(tx, row);
          grantId = grant.id;
          if (until > grant.expiresAt || until > row.expiresAt) throw denied();
          await verifyDispatchInput(tx, row, node, original);
          if (now.getTime() - original.createdAt.getTime() > policy.maxQueueMs) throw denied();
        } else await authority.actionOn(tx, original.taskId, 'read_step_terminal');
        const nextFence = BigInt(command.expectedFence) + 1n;
        const receipt = (replayed: boolean) => {
          const value = Object.freeze({ collaborationId: row.id, nodeId: node.nodeId,
            taskId: original.taskId, dispatchKey: original.dispatchKey, fence: String(nextFence), holderId: command.holderId,
            leaseExpiresAt: new Date(until), purpose, revision: replayed ? row.revision : row.revision + 1, replayed });
          claims.set(value, parse(dispatchLease, { collaborationId: value.collaborationId, nodeId: value.nodeId,
            taskId: value.taskId, dispatchKey: value.dispatchKey, fence: value.fence, holderId: value.holderId,
            leaseExpiresAt: new Date(until), purpose }));
          return value;
        };
        // Same CAS retry only reads its custody. Purpose is derived anew; it
        // can become original_only, never revive an already started task.
        if (original.fence === nextFence && original.holderId === command.holderId
          && original.leaseExpiresAt.getTime() === until.getTime()) return receipt(true);
        if (row.revision !== command.expectedRevision || row.planRevision !== command.planRevision
          || original.fence !== BigInt(command.expectedFence)
          || original.holderId !== command.holderId && original.leaseExpiresAt > now) throw conflict();
        if (purpose === 'new_work') {
          // Scope lock serializes custody admission across every root in this
          // tenant. Expired leases do not erase a RUNNING/unknown original.
          // Input/approval waits free their slot once their Run is released.
          const active: Prisma.AiTaskWhereInput = { scopeId: row.scopeId, id: { not: original.taskId },
            sceneCode: template.id, sceneVersion: String(template.version), OR: [
              { status: { in: ['RUNNING', 'WAITING_EXTERNAL'] } },
              { runs: { some: { leaseOwnerId: { not: null }, leaseExpiresAt: { gt: now } } } },
              { steps: { some: { status: 'UNKNOWN' } } },
              { collaborationDispatches: { some: { leaseExpiresAt: { gt: now }, task: { status: 'QUEUED' } } } }
            ] };
          const tenantActive = await tx.aiTask.count({ where: active });
          const rootActive = await tx.aiTask.count({ where: { AND: [active, { OR: [
            { id: row.rootTaskId }, { collaborationDispatches: { some: { scopeId: row.scopeId, collaborationId: row.id } } }
          ] }] } });
          if (tenantActive >= policy.maxTenantConcurrent || rootActive >= policy.maxConcurrent) throw unavailable();
        }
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
    async registerRootOn(tx: Tx, value: unknown) {
      const command = parse(rootCommand, value);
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
        await tx.aiCollaboration.create({ data: { id: collaborationId, scopeId: source.scopeId, scopeKind: 'TENANT',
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
        return { collaborationId, revision: 1, replayed: false };
      });
    },

    async replacePlan(value: unknown, proposal: unknown, sources: ReadonlyMap<AiCollaborationNodeId, NodeInput>) {
      const command = parse(mutation, value), copied = structuredClone(proposal);
      const inputs = new Map([...sources].map(([id, source]) => [id, parse(nodeInput, source)]));
      const requestHash = requestFingerprint({ command, proposal: copied,
        inputs: [...inputs].sort(([a], [b]) => a < b ? -1 : a === b ? 0 : 1) });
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
        assertAiCollaborationPolicyPlan(readAiCollaborationOriginalPolicy(row), plan);
        if (inputs.size !== plan.nodes.length) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
        for (const node of plan.nodes) {
          const source = inputs.get(node.nodeId);
          if (!source) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
          const original = dispatched.find(item => item.nodeId === node.nodeId);
          if (original && (original.inputHash !== source.inputHash || original.inputRevision !== source.inputRevision)) throw conflict();
          await input.assertNodeInput(tx, row, node, source);
        }
        await tx.aiCollaborationPlan.create({ data: { scopeId: row.scopeId, collaborationId: row.id,
          revision: plan.revision, mutationRevision: command.expectedRevision, requestHash,
          contentHash: requestFingerprint(plan), content: json(plan) } });
        await tx.aiCollaborationPlanNode.createMany({ data: plan.nodes.map(node => ({ scopeId: row.scopeId,
          collaborationId: row.id, planRevision: plan.revision, nodeId: node.nodeId, taskKey: node.taskKey,
          dispatchKey: node.dispatchKey, ...inputs.get(node.nodeId)! })) });
        await change(tx, row, { planRevision: plan.revision });
        return { collaborationId: row.id, revision: row.revision + 1, plan, replayed: false };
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

    async cancel(value: unknown) {
      const command = parse(mutation, value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        if (row.cancelRequestedAt) return { collaborationId: row.id, revision: row.revision, requestedAt: row.cancelRequestedAt.toISOString() };
        if (row.revision !== command.expectedRevision) throw conflict();
        const at = clock();
        await change(tx, row, { cancelRequestedAt: at });
        await tx.aiCollaborationGrant.updateMany({ where: { scopeId: row.scopeId, collaborationId: row.id, revokedAt: null },
          data: { revokedAt: at } });
        return { collaborationId: row.id, revision: row.revision + 1, requestedAt: at.toISOString() };
      });
    },

    /** Explicitly invoked by the original member after signing in again.
     * Preserves total deadline, plans, original dispatches and budget custody. */
    async renewGrant(value: unknown) {
      const command = parse(renewCommand, value);
      return transact(command.collaborationId, async tx => {
        const row = await locked(tx, command.collaborationId, 'transition_task');
        if (row.cancelRequestedAt || row.expiresAt <= clock()) throw denied();
        const source = await authority.observeCollaborationGrantSourceOn(tx, { rootTaskId: row.rootTaskId,
          operationKey: command.creationOperationKey, mode: row.mode as 'single' | 'multi', policyDeadline: row.expiresAt });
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
    | { kind: 'root'; command: Omit<z.infer<typeof rootCommand>, 'rootTaskId'> }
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
      if (selected.kind === 'root') await input.collaboration.registerRootOn(tx, { ...selected.command, rootTaskId: created.taskId });
      else if (selected.kind === 'node') await input.collaboration.registerDispatchOn(tx, { ...selected.command, taskId: created.taskId });
      else throw denied();
    }
  });
}
