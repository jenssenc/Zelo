/** Root and child limits over the ORIGINAL resource rows. The root row serializes
 * every resource mutation; this module stores no usage and grants no identity.
 * Unknown reservations remain counted until the original ledger settles them. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { AI_COLLABORATION_ROLES, type AiCollaborationRole } from '@rental-os/platform-contracts/ai-collaboration';
import { AI_CRM_RENEWAL_TEMPLATE_V1 } from './collaboration-plan';
import type { AiCollaborationPolicyConfiguration } from './collaboration-policy';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from './task-transactions';
import { AiTaskExecutionBudgetError, type AiTaskExecutionCounters, type AiTaskExecutionResource } from './runtime/task-execution-budget.ports';

type Tx = Prisma.TransactionClient;
type Root = Prisma.AiCollaborationGetPayload<{}>;
type Delta = Partial<Record<AiTaskExecutionResource, bigint>>;
export interface AiCollaborationResourceLimits {
  /** Immutable policy read from the root's original authorized input. */
  readonly total: AiTaskExecutionCounters;
  /** Total professional allowance, leaving an exclusive coordinator share. */
  readonly professionals: AiTaskExecutionCounters;
  /** Role allowance covers both original and supplemental analysis nodes. */
  readonly roles?: Readonly<Record<AiCollaborationRole, AiTaskExecutionCounters>>;
}
export interface AiCollaborationResourceParticipant {
  lock(tx: Tx, scopeId: string, taskId: string): Promise<void>;
  permits(tx: Tx, scopeId: string, taskId: string, delta: Delta): Promise<boolean>;
  original(tx: Tx, scopeId: string, taskId: string): { root: Root; taskIds: readonly string[] };
}
const registered = new WeakMap<object, { db: object; boundary: object; participant: AiCollaborationResourceParticipant }>();
const fields = {
  steps: ['reservedSteps', 'consumedSteps'], calls: ['reservedCalls', 'consumedCalls'],
  active_ms: ['reservedActiveMs', 'consumedActiveMs'], output_bytes: ['reservedOutputBytes', 'consumedOutputBytes']
} as const;
const fail = () => new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
const max = 18446744073709551615n;
const amount = (v: unknown): v is bigint => typeof v === 'bigint' && v >= 0n && v <= max;

// 只有从未开始的原 Run 可以缺预算行。只读核账还允许同一 Run 在开工前被明确取消。
async function unstartedWithoutBudget(tx: Tx, root: Root, id: string, allowCancelled = false) {
  const untouched: Prisma.AiTaskWhereInput = { status: 'QUEUED', revision: 1, cancelRequestedAt: null,
    runs: { some: { sequence: 1, status: 'QUEUED', revision: 1, fencingToken: 0, endedAt: null } } };
  const beforeStart: Prisma.AiTaskWhereInput[] = [untouched];
  if (allowCancelled) beforeStart.push({ status: 'CANCELLED', cancelRequestedAt: { not: null },
    runs: { some: { sequence: 1, status: 'CANCELLED', endedAt: { not: null } } } });
  const task = await tx.aiTask.findFirst({ where: { scopeId: root.scopeId, id, ownerId: root.ownerId,
    ownerKind: 'USER', audience: 'OPERATOR', sceneCode: root.templateId, sceneVersion: String(root.templateVersion),
    steps: { none: {} }, executionBudget: null, OR: beforeStart,
    runs: { some: { sequence: 1, actorKind: 'USER', actorId: root.ownerId, startedAt: null, leaseOwnerId: null,
      leaseExpiresAt: null, executionPlan: null, executionCharges: { none: {} }, gatewayInvocations: { none: {} },
      preparations: { none: {} }, overheads: { none: {} } }, none: { sequence: { not: 1 } } } }, select: { id: true } });
  return task?.id === id;
}

/** The caller has authorized the complete plan in this snapshot. Cross-check each
 * original Task counter against its own charges before projecting root totals.
 * Unknown amounts stay held, separate from ordinary reservations and Gateway usage. */
export async function readAiCollaborationResourceUsage(tx: Tx, root: Root, taskIds: readonly string[],
  limits: Readonly<Record<AiTaskExecutionResource, number>>) {
  if (!taskIds.includes(root.rootTaskId) || new Set(taskIds).size !== taskIds.length
    || taskIds.length > AI_CRM_RENEWAL_TEMPLATE_V1.limits.nodes) return null;
  const rows = await readCountersOn(tx, root, taskIds);
  return rows && summarize(rows, limits);
}

/** 按原计划岗位汇总，同一岗位的补充节点共享额度。这里的可用量还受总账和专业池约束。 */
export async function readAiCollaborationResourceBreakdown(tx: Tx, root: Root,
  members: readonly { role: AiCollaborationRole; taskId?: string }[], policy: AiCollaborationPolicyConfiguration) {
  const lead = members.filter(member => member.role === 'coordinator');
  const taskIds = members.flatMap(member => member.taskId ? [member.taskId] : []);
  if (lead.length !== 1 || lead[0].taskId !== root.rootTaskId || members.length > AI_CRM_RENEWAL_TEMPLATE_V1.limits.nodes
    || new Set(taskIds).size !== taskIds.length || members.some(member => !policy.roles[member.role]?.enabled)) return null;
  const rows = await readCountersOn(tx, root, taskIds);
  if (!rows) return null;
  const total = summarize(rows, policy.resources.total);
  const professional = summarize(rows.filter(row => row.taskId !== root.rootTaskId), policy.resources.professionals);
  if (!total || !professional) return null;
  const roles = [];
  for (const role of new Set(members.map(member => member.role))) {
    const ids = members.filter(member => member.role === role).map(member => member.taskId);
    const resources = summarize(rows.filter(row => ids.includes(row.taskId)), policy.roles[role].resources);
    if (!resources) return null;
    // 三组都按同一份 fields 顺序生成。
    for (const [index, row] of resources.entries()) {
      row.remaining = Math.min(row.remaining, total[index].remaining);
      if (role !== 'coordinator') row.remaining = Math.min(row.remaining, professional[index].remaining);
    }
    roles.push({ role, resources });
  }
  return { total, roles, professional };
}

/** 停止结算或恢复等待点时只验证该任务自身的账。其他岗位可能仍在等待原结果。 */
export async function isStoppedRunAccountedOn(tx: Tx, root: Root, taskId: string,
  limits: Readonly<Record<AiTaskExecutionResource, number>>) {
  const rows = await readCountersOn(tx, root, [taskId]);
  const usage = rows && summarize(rows, limits);
  return !!usage && usage.every(row => !row.pending && !row.reserved);
}

type Counter = { taskId: string; resource: AiTaskExecutionResource; consumed: bigint; reserved: bigint; pending: bigint };

async function readCountersOn(tx: Tx, root: Root, taskIds: readonly string[]) {
  const where = { scopeId: root.scopeId, taskId: { in: [...taskIds] } };
  const budgets = await tx.aiTaskExecutionBudget.findMany({ where });
  const initialized = new Set(budgets.map(row => row.taskId));
  if (initialized.size !== budgets.length || budgets.some(row => row.scopeId !== root.scopeId || !taskIds.includes(row.taskId))) return null;
  for (const id of taskIds) {
    if (!initialized.has(id) && !await unstartedWithoutBudget(tx, root, id, true)) return null;
  }
  // At most 7 tasks × 4 resources × 3 statuses, regardless of the number of lease rotations.
  const charges = await tx.aiTaskExecutionCharge.groupBy({ by: ['taskId', 'resource', 'status'], where,
    _count: { _all: true, actualAmount: true, outcomeFingerprint: true },
    _min: { amount: true, actualAmount: true }, _sum: { amount: true, actualAmount: true } });
  for (const group of charges) {
    const recorded = group.status === 'RECORDED', expected = recorded ? group._count._all : 0;
    if (!initialized.has(group.taskId) || !amount(group._min.amount) || group._count.actualAmount !== expected
      || group._count.outcomeFingerprint !== expected || (recorded && !amount(group._min.actualAmount))) return null;
  }
  const result: Counter[] = [];
  for (const resource of Object.keys(fields) as AiTaskExecutionResource[]) {
    const [held, used] = fields[resource];
    for (const row of budgets) {
      const groups = charges.filter(group => group.taskId === row.taskId && group.resource === resource.toUpperCase());
      const recorded = groups.find(group => group.status === 'RECORDED')?._sum.actualAmount ?? 0n;
      const open = groups.find(group => group.status === 'RESERVED')?._sum.amount ?? 0n;
      const unknown = groups.find(group => group.status === 'UNKNOWN')?._sum.amount ?? 0n;
      if (recorded !== row[used] || open + unknown !== row[held]) return null;
      result.push({ taskId: row.taskId, resource, consumed: recorded, reserved: open, pending: unknown });
    }
  }
  return result;
}

function summarize(rows: Counter[], limits: Readonly<Record<AiTaskExecutionResource, number>>) {
  const result = [];
  for (const resource of Object.keys(fields) as AiTaskExecutionResource[]) {
    let consumed = 0n, reserved = 0n, pending = 0n;
    for (const row of rows) {
      if (row.resource !== resource) continue;
      consumed += row.consumed;
      reserved += row.reserved;
      pending += row.pending;
    }
    const limit = limits[resource], total = consumed + reserved + pending;
    if (!Number.isSafeInteger(limit) || limit <= 0 || total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    result.push({ resource, limit, consumed: Number(consumed), reserved: Number(reserved), pending: Number(pending),
      remaining: Math.max(0, limit - Number(total)) });
  }
  return result;
}

export function consumeAiCollaborationResourceBudget(token: object, db: object, boundary: object) {
  const selected = registered.get(token);
  if (!selected || selected.db !== db || selected.boundary !== boundary) throw fail();
  return selected.participant;
}

export function createPublicAiCollaborationResourceBudget(input: {
  db: PrismaClient;
  transactions: AiTaskTransactionBoundary<Tx>;
  /** Reads the server-confirmed immutable root input and its finite policy.
   * This read must work for original settlement after work admission expires. */
  readOriginalLimits(tx: Tx, root: Readonly<Root>): Promise<AiCollaborationResourceLimits>;
}) {
  if (!isStrictAiTaskTransactionBoundary(input.transactions) || typeof input.readOriginalLimits !== 'function') throw fail();
  const held = new WeakMap<Tx, Map<string, { root: Root; taskIds: string[]; limits: AiCollaborationResourceLimits;
    taskRoles: Map<string, AiCollaborationRole> }>>();
  const participant: AiCollaborationResourceParticipant = {
    async lock(tx, scopeId, taskId) {
      if (!tx || '$transaction' in tx) throw fail();
      const existing = held.get(tx)?.get(taskId);
      if (existing) {
        if (existing.root.scopeId !== scopeId) throw fail();
        return;
      }
      // Task creation and the Gateway capacity gate both hold this canonical
      // scope before the collaboration root. Keep the same order here.
      await tx.$queryRaw`SELECT "id" FROM "ai_scopes" WHERE "id" = ${scopeId} FOR UPDATE`;
      const task = await tx.aiTask.findUnique({ where: { scopeId_id: { scopeId, id: taskId } } });
      if (!task || task.id !== taskId || task.scopeId !== scopeId || task.scopeKind !== 'TENANT'
        || task.ownerKind !== 'USER' || task.audience !== 'OPERATOR' || task.sceneCode !== AI_CRM_RENEWAL_TEMPLATE_V1.id
        || task.sceneVersion !== String(AI_CRM_RENEWAL_TEMPLATE_V1.version)) throw fail();
      const dispatch = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_taskId: { scopeId, taskId } } });
      if (dispatch && (dispatch.scopeId !== scopeId || dispatch.taskId !== taskId)) throw fail();
      const rootId = dispatch?.collaborationId ?? taskId;
      // Authority precedes this lock. Root precedes Task/Run/budget locks on
      // every reserve, rotation, unknown and original-settlement path.
      await tx.$queryRaw`SELECT "id" FROM "ai_collaborations" WHERE "scopeId" = ${scopeId} AND "id" = ${rootId} FOR UPDATE`;
      const root = await tx.aiCollaboration.findUnique({ where: { scopeId_id: { scopeId, id: rootId } } });
      if (!root || root.id !== rootId || root.scopeId !== scopeId || root.scopeKind !== 'TENANT'
        || root.rootTaskId !== rootId || root.ownerId !== task.ownerId || root.templateId !== task.sceneCode
        || root.templateVersion !== AI_CRM_RENEWAL_TEMPLATE_V1.version) throw fail();
      const rootTask = taskId === rootId ? task : await tx.aiTask.findUnique({ where: { scopeId_id: { scopeId, id: rootId } } });
      if (!rootTask || rootTask.id !== rootId || rootTask.scopeId !== scopeId || rootTask.scopeKind !== 'TENANT'
        || rootTask.ownerId !== root.ownerId || rootTask.ownerKind !== 'USER' || rootTask.audience !== 'OPERATOR'
        || rootTask.sceneCode !== root.templateId || rootTask.sceneVersion !== String(root.templateVersion)) throw fail();
      const dispatches = await tx.aiCollaborationDispatch.findMany({ where: { scopeId, collaborationId: root.id },
        include: { task: { select: { scopeId: true, scopeKind: true, ownerId: true, ownerKind: true,
          sceneCode: true, sceneVersion: true, audience: true } } }, take: AI_CRM_RENEWAL_TEMPLATE_V1.limits.nodes + 1 });
      if (dispatches.length > AI_CRM_RENEWAL_TEMPLATE_V1.limits.nodes || dispatches.some(row =>
        row.scopeId !== scopeId || row.collaborationId !== root.id || row.task.scopeId !== scopeId
        || row.task.scopeKind !== 'TENANT' || row.task.ownerId !== root.ownerId || row.task.ownerKind !== 'USER'
        || row.task.audience !== 'OPERATOR' || row.task.sceneCode !== root.templateId
        || row.task.sceneVersion !== String(root.templateVersion))) throw fail();
      const taskIds = [...new Set([root.rootTaskId, ...dispatches.map(row => row.taskId)])].sort();
      if (!taskIds.includes(taskId) || taskIds.length > AI_CRM_RENEWAL_TEMPLATE_V1.limits.nodes) throw fail();
      const limits = structuredClone(await input.readOriginalLimits(tx, root));
      const taskRoles = new Map<string, AiCollaborationRole>([[root.rootTaskId, 'coordinator']]);
      for (const row of dispatches) {
        const [role, generation] = row.nodeId.split(':');
        if (!AI_COLLABORATION_ROLES.includes(role as AiCollaborationRole) || !['1', '2'].includes(generation)
          || row.nodeId !== `${role}:${generation}` || (role === 'coordinator') !== (row.taskId === root.rootTaskId)) throw fail();
        taskRoles.set(row.taskId, role as AiCollaborationRole);
      }
      for (const resource of Object.keys(fields) as AiTaskExecutionResource[]) {
        if (!amount(limits?.total?.[resource]) || limits.total[resource] === 0n
          || !amount(limits.professionals?.[resource]) || limits.professionals[resource] >= limits.total[resource]) throw fail();
        if (limits.roles && AI_COLLABORATION_ROLES.some(role => !amount(limits.roles?.[role]?.[resource])
          || limits.roles[role][resource] > (role === 'coordinator'
            ? limits.total[resource] - limits.professionals[resource] : limits.professionals[resource]))) throw fail();
      }
      const map = held.get(tx) ?? new Map();
      map.set(taskId, { root, taskIds, limits, taskRoles });
      held.set(tx, map);
    },
    original(tx, scopeId, taskId) {
      const state = held.get(tx)?.get(taskId);
      if (!state || state.root.scopeId !== scopeId) throw fail();
      return { root: structuredClone(state.root), taskIds: [...state.taskIds] };
    },
    async permits(tx, scopeId, taskId, delta) {
      const state = held.get(tx)?.get(taskId);
      if (!state || state.root.scopeId !== scopeId || Object.keys(delta).some(key => !(key in fields))) throw fail();
      const rows = await tx.aiTaskExecutionBudget.findMany({ where: { scopeId, taskId: { in: state.taskIds } },
        orderBy: { taskId: 'asc' } });
      const initialized = new Set(rows.map(row => row.taskId));
      if (!initialized.has(taskId) || initialized.size !== rows.length || rows.length > state.taskIds.length) throw fail();
      // Specialists run before the coordinator. Its budget is initialized by
      // the first leased Run, never by a child. Only a provably untouched Run
      // can lack a ledger. A missing ledger after use must block admission.
      for (const id of state.taskIds) {
        if (initialized.has(id)) continue;
        // A cancelled, never-started coordinator has no ledger. Its specialist
        // may still need to measure recovery time against the original ceiling.
        const recoveryTime = !!state.root.cancelRequestedAt && Object.keys(delta).length === 1 && delta.active_ms !== undefined;
        if (!await unstartedWithoutBudget(tx, state.root, id, recoveryTime)) throw fail();
      }
      for (const [resource, pair] of Object.entries(fields) as [AiTaskExecutionResource, typeof fields[AiTaskExecutionResource]][]) {
        const change = delta[resource] ?? 0n;
        if (typeof change !== 'bigint' || change < -max || change > max) throw fail();
        let total = 0n, professional = 0n, roleUsage = 0n;
        const role = state.taskRoles.get(taskId);
        if (!role) throw fail();
        for (const row of rows) {
          if (row.scopeId !== scopeId || !state.taskIds.includes(row.taskId) || !amount(row[pair[0]]) || !amount(row[pair[1]])) throw fail();
          const used = row[pair[0]] + row[pair[1]];
          total += used;
          if (row.taskId !== state.root.rootTaskId) professional += used;
          if (state.taskRoles.get(row.taskId) === role) roleUsage += used;
        }
        total += change;
        if (taskId !== state.root.rootTaskId) professional += change;
        roleUsage += change;
        if (total < 0n || professional < 0n) throw fail();
        if (total > state.limits.total[resource] || professional > state.limits.professionals[resource]) return false;
        if (state.limits.roles && roleUsage > state.limits.roles[role][resource]) return false;
      }
      return true;
    }
  };
  const token = Object.freeze({});
  registered.set(token, { db: input.db, boundary: input.transactions, participant });
  return token;
}
