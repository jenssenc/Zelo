/** 工单场景的原输入、发布/权益及对象依据参加者。只使用公共Task/C05出口；
 * 不写Task/Run/Step状态，不创建默认政策，不执行模型或批准后的业务动作。
 */
import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { ChangeTicketStateSchema, type TicketAiRouteState } from "@rental-os/example-tickets-core";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubscriptionService } from "@rental-os/platform-server/subscription";
import type { AiExecutionContext } from "@rental-os/platform-contracts/ai-gateway";
import { requestFingerprint as hash } from "@rental-os/platform-contracts/request-fingerprint";
import { prismaRuntime } from "@rental-os/platform-server/prisma-runtime";
import { aiTaskAccessFromContext } from "@rental-os/ai-native-server/task-observation";
import { aiTaskRunnerLimitsSchema } from "@rental-os/ai-native-server/task-runner-resources";
import type { AiTaskCreationAuthority, AiTaskRepositoryOperation } from "@rental-os/ai-native-server/task-persistence";
import type { AiTaskTransactionReference } from "@rental-os/ai-native-server/task-transactions";
import type { createPublicTenantTaskAuthority } from "@rental-os/ai-native-server/public-tenant-task-authority";
import { TICKETS_START_TOOL, TicketsStartBindingSchema, prepareTicketsStart,
  type TicketsStartBinding, type TicketsTransactionHost } from "./tickets-start.mjs";

type Tx = Prisma.TransactionClient;
export type TicketsBoundAuthority = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>["bind"]>>;
export const TICKETS_AI_WORK_ACTIONS: readonly AiTaskRepositoryOperation[] = ["claim_run", "transition_task"];
export const TICKETS_AI_READ_ACTIONS: readonly AiTaskRepositoryOperation[] = ["read_metadata", "read_step_terminal", "read_events", "claim_recovery_run", "release_run"];
export const ticketsAiEntryPermission = (action: AiTaskRepositoryOperation) => TICKETS_AI_WORK_ACTIONS.includes(action)
  ? "example-tickets:ticket:start" : TICKETS_AI_READ_ACTIONS.includes(action) ? "example-tickets:ticket:read" : undefined;
export const ticketsAiCreationKey = (inputRef: string) => `example-tickets:${inputRef}`;
export const ticketsAiRegistrationRef = (inputRef: string) => `ticket-start:${inputRef}`;
export const TICKETS_AI_TOOLS = Object.freeze([{ code: TICKETS_START_TOOL.code, version: TICKETS_START_TOOL.version }]);
export const TICKETS_AI_RETENTION_MS = 30 * 86400000;
export const TICKETS_AI_TRANSACTION = { isolationLevel: "ReadCommitted", maxWait: 2500, timeout: 15000 } as const;
const feature = "ai.native.use";
const reference = z.string().uuid();
const policyShape = z.object({ revision: z.number().int().min(1).max(4294967294), enabled: z.boolean(),
  expiresAt: z.date(), limits: aiTaskRunnerLimitsSchema }).strict();
export class TicketsAiSceneError extends Error {
  constructor(readonly reason: TicketAiRouteState["reason"], readonly code = "TICKETS_AI_UNAVAILABLE") { super(code); }
}
export class TicketsAiUnknownError extends Error {
  readonly code = "AI_RESULT_UNKNOWN"; readonly retryable = false;
  constructor(readonly phase?: "claim" | "start" | "preparation" | "plan" | "handoff" | "registration" | "proposal" | "release" | "settlement",
    readonly cause?: unknown, readonly timing?: { phaseMs: number; preparationMs?: number }) { super("AI_RESULT_UNKNOWN"); }
}
const unavailable = () => new TicketsAiSceneError("original_evidence_unavailable");
const changed = () => new TicketsAiSceneError("basis_changed", "TICKETS_AI_BASIS_CHANGED");
const deny = () => new TicketsAiSceneError("permission_denied", "AI_ACCESS_DENIED");
const ownerFields = (who: { scopeId: string; actorId: string }) => ({ scopeId: who.scopeId,
  audience: "OPERATOR" as const, ownerKind: "USER" as const, ownerId: who.actorId });
const taskFields = { id: true, scopeId: true, scopeKind: true, ownerKind: true, ownerId: true, audience: true,
  archivedAt: true, sceneCode: true, sceneVersion: true, inputRef: true, inputRevision: true, inputHash: true,
  creationKey: true, status: true, revision: true, cancelRequestedAt: true } satisfies Prisma.AiTaskSelect;
type TaskRow = Prisma.AiTaskGetPayload<{ select: typeof taskFields }>;
type NativeTaskRow = Omit<TaskRow, "id" | "revision" | "inputRevision"> & { id: string | null;
  revision: number | bigint; inputRevision: number | bigint | null; canonicalScopeId: string;
  canonicalKind: string; canonicalKey: string; canonicalTenantId: string; canonicalWorkspaceId: string | null };
const taskStatus = z.enum(["QUEUED", "RUNNING", "WAITING_INPUT", "WAITING_CONFIRMATION", "WAITING_EXTERNAL",
  "CANCEL_REQUESTED", "SUCCEEDED", "PARTIALLY_SUCCEEDED", "FAILED", "CANCELLED"]);
function nativeTaskRevision(value: number | bigint): number {
  // MySQL raw UINT32 can be bigint; restore the same bounded number as Prisma
  // without accepting strings, truncating values or weakening revision checks.
  if (typeof value !== "number" && typeof value !== "bigint") throw unavailable();
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > 4294967295
    || typeof value === "bigint" && BigInt(number) !== value) throw unavailable();
  return number;
}

export function ticketsAiPrincipal(context: AiExecutionContext): CorePrincipal {
  if (context.scope.kind !== "tenant" || context.actor.kind !== "user" || context.audience !== "operator") throw deny();
  return { tenantId: context.scope.tenantId, subjectId: context.actor.userId, audience: "operator" };
}

/** 此class核工单自己的场景/业务来源，公共bound继续拥有签名会话、Task政策与同Native复权。 */
export class TicketsAiAuthority {
  constructor(readonly database: PrismaClient, readonly tickets: TicketsTransactionHost,
    private readonly subscriptions: Pick<SubscriptionService, "lockCategoryCommercialContextInMysqlTransaction">,
    readonly signal: AbortSignal, readonly clock: () => Date = () => new Date()) {}

  active() { if (this.signal.aborted) throw unavailable(); }

  async owner(reader: Pick<Tx, "aiScope">, context: AiExecutionContext) {
    this.active();
    const principal = ticketsAiPrincipal(context), access = aiTaskAccessFromContext(context, "tickets-scene", this.clock());
    const row = await reader.aiScope.findFirst({ where: access.scope });
    if (!row || Object.entries(access.scope).some(([key, value]) => row[key as keyof typeof row] !== value)) throw unavailable();
    return { scopeId: row.id, actorId: principal.subjectId, principal, binding: access.bindingKey };
  }

  async policy(reader: Pick<Tx, "aiTaskPlanPolicy">, scopeId: string, requireEnabled = true) {
    this.active();
    const key = { scopeId, sceneCode: TICKETS_START_TOOL.scene, sceneVersion: TICKETS_START_TOOL.version };
    const row = await reader.aiTaskPlanPolicy.findUnique({ where: { scopeId_sceneCode_sceneVersion: key } });
    if (!row) throw new TicketsAiSceneError("tool_not_published");
    if (Object.entries(key).some(([name, value]) => row[name as keyof typeof row] !== value)
      || hash(row.allowedTools) !== hash(TICKETS_AI_TOOLS)) throw unavailable();
    const policy = policyShape.parse({ revision: row.revision, enabled: row.enabled, expiresAt: row.expiresAt, limits: row.limits });
    if (policy.limits.maxStepMs > policy.limits.maxTotalMs) throw unavailable();
    if (requireEnabled && !policy.enabled) throw new TicketsAiSceneError("tool_not_published");
    if (requireEnabled && policy.expiresAt <= this.clock()) throw new TicketsAiSceneError("publication_expired");
    return { ...policy, hash: hash({ ...key, ...policy, expiresAt: policy.expiresAt.toISOString(), tools: TICKETS_AI_TOOLS }) };
  }

  async entitlement(tx: Tx, tenantId: string) {
    this.active();
    // 新宿主尚未发布功能目录时是明确缺权益；原订阅锁要求目录已存在，不能把此观察变成驱动不可用。
    // 只有确认无行才归类拒绝；读取异常仍抛出。已存在项继续沿原锁/期限/授权复核。
    if (!await tx.subscriptionFeatureCatalog.findUnique({ where: { code: feature } }))
      throw new TicketsAiSceneError("entitlement_denied", "AI_ACCESS_DENIED");
    // 原锁方法已经读取完整权益。直接采用本次取得锁后按场景当前时钟读取的结果；
    // 不保留到下一次复权，也不以锁句柄代替当前订阅/目录/授权读取。
    const current = await this.subscriptions.lockCategoryCommercialContextInMysqlTransaction(tenantId, tx, [feature], this.clock);
    const rows = current.entitlements.filter(row => row.code === feature);
    if (!["active", "expiring"].includes(current.serviceStatus) || !current.newBusinessAllowed
      || !Number.isSafeInteger(current.revision) || current.revision < 1 || rows.length !== 1 || !rows[0].available
      || rows[0].categories.length !== 0) throw new TicketsAiSceneError("entitlement_denied", "AI_ACCESS_DENIED");
    this.active(); return current.revision;
  }

  async source(reader: Pick<Tx, "aiTaskOriginalRequest">, who: Awaited<ReturnType<TicketsAiAuthority["owner"]>>, inputRef: string) {
    const row = await reader.aiTaskOriginalRequest.findFirst({ where: { ...ownerFields(who), id: reference.parse(inputRef),
      sceneCode: TICKETS_START_TOOL.scene, sceneVersion: TICKETS_START_TOOL.version } });
    if (!row || row.id !== inputRef || row.scopeId !== who.scopeId || row.ownerId !== who.actorId || row.ownerKind !== "USER"
      || row.audience !== "OPERATOR" || row.sceneCode !== TICKETS_START_TOOL.scene || row.sceneVersion !== TICKETS_START_TOOL.version
      || row.contractVersion !== "example-tickets-start-1" || row.status !== "STORED" || row.erasedAt !== null
      || row.revision !== 1 || row.previousRequestId !== null) throw unavailable();
    const binding = TicketsStartBindingSchema.parse({ source: { recordId: row.id, revision: row.revision, contentHash: row.contentHash }, original: row.payload });
    if (hash(binding.original.principal) !== hash(who.principal)) throw deny();
    return { row, binding };
  }

  async live(tx: Tx, context: AiExecutionContext, inputRef: string) {
    const who = await this.owner(tx, context), source = await this.source(tx, who, inputRef);
    return this.liveSource(tx, who, source);
  }

  /** 只消费本次调用刚读到的原scope/受保护输入；不保存到下一次授权检查。
   * Task入口已经读取这两份事实，无需在未经过任何外部回调或写入时再次读取正文。
   * 每次前后action检查仍重新进入task/source并核当前业务、权益和发布。
   */
  private async liveSource(tx: Tx, who: Awaited<ReturnType<TicketsAiAuthority["owner"]>>,
    source: Awaited<ReturnType<TicketsAiAuthority["source"]>>) {
    const { row, binding } = source;
    if (row.authorizationBindingHash !== who.binding || row.creationClosedAt || row.creationCloseKey || row.expiresAt <= this.clock()) throw changed();
    return this.tickets.withTransaction(tx, async service => {
      // 单次正式业务观察同时核start权、当前事实和原键；避免同Native重复锁/物理观察。
      // 提交前复权仍执行本方法，只有精确原收据能解释本事务造成的状态前进。
      const basis = await service.readStartBasis(who.principal, binding.original.command);
      if (basis.state === "prepared" && hash(basis.ticket) !== hash(binding.original.fact)) throw changed();
      const entitlementRevision = await this.entitlement(tx, who.principal.tenantId), policy = await this.policy(tx, who.scopeId);
      if (row.policyHash !== policy.hash || row.policyRevision !== policy.revision) throw changed();
      this.active(); return { who, ...source, policy, entitlementRevision, basisState: basis.state };
    });
  }

  async task(reader: Pick<Tx, "aiTask" | "aiScope"> & Partial<Pick<Tx, "$queryRaw">>, context: AiExecutionContext, taskId: string) {
    this.active();
    const principal = ticketsAiPrincipal(context), access = aiTaskAccessFromContext(context, reference.parse(taskId), this.clock());
    let who: Awaited<ReturnType<TicketsAiAuthority["owner"]>>, row: TaskRow | null;
    if (typeof reader.$queryRaw === "function" && !("$transaction" in reader)) {
      // 本场景只接受已经由公共权威核定的tenant/user/operator。每次重新读原scope和Task，
      // 同一条语句保留完整归属谓词；不读正文、不缓存授权、不改变前后actionOn复权。
      // LEFT JOIN保留缺scope与不可见Task的原拒绝，不因JOIN缺行把查询失败当空成功。
      const rows = await reader.$queryRaw<NativeTaskRow[]>`
        SELECT s.id AS canonicalScopeId, UPPER(s.kind) AS canonicalKind, s.scopeKey AS canonicalKey,
          s.tenantId AS canonicalTenantId, s.workspaceId AS canonicalWorkspaceId,
          t.id, t.scopeId, UPPER(t.scopeKind) AS scopeKind, UPPER(t.ownerKind) AS ownerKind,
          t.ownerId, UPPER(t.audience) AS audience, t.archivedAt, t.sceneCode, t.sceneVersion,
          t.inputRef, t.inputRevision, t.inputHash, t.creationKey, UPPER(t.status) AS status,
          t.revision, t.cancelRequestedAt
        FROM ai_scopes s LEFT JOIN ai_tasks t ON t.scopeId = s.id AND t.id = ${taskId}
          AND t.scopeKind = 'tenant' AND t.ownerKind = 'user' AND t.ownerId = ${principal.subjectId}
          AND t.audience = 'operator' AND t.archivedAt IS NULL
        WHERE s.kind = 'tenant' AND s.scopeKey = ${access.scope.scopeKey}
          AND s.tenantId = ${principal.tenantId} AND s.workspaceId IS NULL`;
      if (!Array.isArray(rows) || rows.length !== 1) throw unavailable();
      const { canonicalScopeId, canonicalKind, canonicalKey, canonicalTenantId, canonicalWorkspaceId, ...task } = rows[0];
      if (!canonicalScopeId || canonicalKind !== access.scope.kind || canonicalKey !== access.scope.scopeKey
        || canonicalTenantId !== access.scope.tenantId || canonicalWorkspaceId !== access.scope.workspaceId) throw unavailable();
      who = { scopeId: canonicalScopeId, actorId: principal.subjectId, principal, binding: access.bindingKey };
      if (typeof task.id !== "string") throw deny();
      row = { ...task, id: task.id, status: taskStatus.parse(task.status), revision: nativeTaskRevision(task.revision),
        inputRevision: task.inputRevision === null ? null : nativeTaskRevision(task.inputRevision) };
    } else {
      // 根读取与旧窄reader继续使用原ORM。已进入Native后的异常绝不回退到根。
      who = await this.owner(reader, context);
      row = await reader.aiTask.findFirst({ where: { ...access.where, scopeId: who.scopeId }, select: taskFields });
    }
    if (!row || row.id !== taskId || row.scopeId !== who.scopeId || row.scopeKind !== "TENANT" || row.ownerId !== who.actorId
      || row.ownerKind !== "USER" || row.audience !== "OPERATOR" || row.archivedAt || row.sceneCode !== TICKETS_START_TOOL.scene
      || row.sceneVersion !== TICKETS_START_TOOL.version || !row.inputRef || row.inputRevision !== 1
      || row.creationKey !== ticketsAiCreationKey(row.inputRef)) throw deny();
    return { who, row };
  }

  async assertTaskAction(_reader: Pick<Tx, "aiTask" | "aiScope">, context: AiExecutionContext, taskId: string,
    operation: AiTaskRepositoryOperation, native?: Tx) {
    if (!ticketsAiEntryPermission(operation)) throw deny();
    const check = async (tx: Tx) => {
      const task = await this.task(tx, context, taskId), source = await this.source(tx, task.who, task.row.inputRef!);
      if (task.row.inputHash !== source.row.contentHash) throw changed();
      if (TICKETS_AI_WORK_ACTIONS.includes(operation)) await this.liveSource(tx, task.who, source);
      else if (source.row.createdAt.getTime() + TICKETS_AI_RETENTION_MS <= this.clock().getTime()) throw unavailable();
      // 历史状态不重新要求新工作权益；精确业务收据另走Core自己的善后授权。
      this.active();
    };
    return native ? check(native) : this.database.$transaction(check, TICKETS_AI_TRANSACTION);
  }

  async assertReference(tx: Tx, context: AiExecutionContext, ref: AiTaskTransactionReference) {
    this.active();
    if (ref.kind === "creation") {
      if (ref.sceneCode !== TICKETS_START_TOOL.scene) throw deny();
      await this.live(tx, context, ref.inputRef); return;
    }
    if (ref.kind === "task" || ref.kind === "task_control") {
      await this.task(tx, context, ref.taskId); return;
    }
    // 本场景没有Invocation或任意step入口，不能借本权威委托另一条模型路线。
    throw deny();
  }

  creation(bound: TicketsBoundAuthority): AiTaskCreationAuthority {
    return { resolve: async (sceneCode, inputRef, native) => {
      if (sceneCode !== TICKETS_START_TOOL.scene) throw deny();
      const check = async (tx: Tx) => {
        const context = await bound.principalOn(tx), source = await this.live(tx, context, inputRef);
        return { context, creationAllowed: true as const, sceneCode, sceneVersion: TICKETS_START_TOOL.version,
          inputRef: source.row.id, inputRevision: source.row.revision, inputHash: source.row.contentHash };
      };
      return native ? check(native) : this.database.$transaction(check, TICKETS_AI_TRANSACTION);
    }, assertCreationOpen: async (tx, command, grant) => {
      if (command.creationKey !== ticketsAiCreationKey(command.inputRef)) throw deny();
      await tx.$queryRaw(prismaRuntime.sql`SELECT id FROM ai_task_original_requests WHERE id = ${command.inputRef} AND scopeId = ${grant.scopeId} FOR UPDATE`);
      const source = await this.live(tx, grant.context, command.inputRef);
      if (source.row.contentHash !== grant.inputHash || source.who.scopeId !== grant.scopeId) throw changed();
    }, registerActions: async (tx, created) => {
      const context = await bound.principalOn(tx), source = await this.live(tx, context, created.inputRef);
      if (source.who.scopeId !== created.scopeId) throw deny();
      const operations = [...TICKETS_AI_WORK_ACTIONS, ...TICKETS_AI_READ_ACTIONS];
      const inserted = await tx.aiTaskActionPolicy.createMany({ data: operations.map(operation => ({ scopeId: created.scopeId,
        taskId: created.taskId, operation, revision: 1, requiredPermissions: [ticketsAiEntryPermission(operation)!],
        expiresAt: TICKETS_AI_WORK_ACTIONS.includes(operation) ? source.row.expiresAt
          : new Date(source.row.createdAt.getTime() + TICKETS_AI_RETENTION_MS) })) });
      if (inserted.count !== operations.length) throw unavailable();
    } };
  }

  /** 显式保存一份受权事实；requestKey就是普通业务operationId，同键异参不可覆盖。 */
  async prepare(bound: TicketsBoundAuthority, command: unknown): Promise<TicketsStartBinding> {
    const parsed = ChangeTicketStateSchema.parse(command);
    let callbackCompleted = false;
    try {
      const saved = await this.database.$transaction(async tx => {
        const context = await bound.principalOn(tx), who = await this.owner(tx, context);
        const value = await this.tickets.withTransaction(tx, async service => {
          const existing = await tx.aiTaskOriginalRequest.findUnique({ where: { scopeId_audience_ownerKind_ownerId_requestKey: {
            ...ownerFields(who), requestKey: parsed.operationId } } });
          if (existing) {
            const original = await this.source(tx, who, existing.id);
            if (hash(original.binding.original.command) !== hash(parsed)) throw changed();
            return original.binding;
          }
          if ((await service.receiptFor(who.principal, "start", parsed)).status === "recorded") throw changed();
          await this.entitlement(tx, who.principal.tenantId);
          const policy = await this.policy(tx, who.scopeId), original = await prepareTicketsStart(service, who.principal, parsed);
          const now = this.clock(), expiresAt = new Date(Math.min(policy.expiresAt.getTime(), now.getTime() + 30 * 60000));
          const id = randomUUID(), contentHash = hash(original);
          await tx.aiTaskOriginalRequest.create({ data: { ...ownerFields(who), id, contractVersion: original.version,
            sceneCode: TICKETS_START_TOOL.scene, sceneVersion: TICKETS_START_TOOL.version, requestKey: parsed.operationId,
            revision: 1, payload: original, contentHash, authorizationBindingHash: who.binding,
            policyRevision: policy.revision, policyHash: policy.hash, expiresAt, createdAt: now } });
          return TicketsStartBindingSchema.parse({ source: { recordId: id, revision: 1, contentHash }, original });
        }, { principal: who.principal, permission: "start" });
        if ((await this.owner(tx, await bound.principalOn(tx))).binding !== who.binding) throw deny();
        this.active(); callbackCompleted = true; return value;
      }, TICKETS_AI_TRANSACTION);
      const read = await this.readPreparation(bound, parsed.operationId);
      if (!read.binding || hash(read.binding) !== hash(saved)) throw changed();
      bound.assertCurrent(); this.active(); return saved;
    } catch (error) { if (callbackCompleted) throw new TicketsAiUnknownError(); throw error; }
  }

  /** 原输入回读不产生新Task或操作键；缺记录不代表原prepare未提交。 */
  async readPreparation(bound: TicketsBoundAuthority, operationId: string) {
    const command = ChangeTicketStateSchema.shape.operationId.parse(operationId);
    return this.database.$transaction(async tx => {
      const context = await bound.principalOn(tx), who = await this.owner(tx, context);
      const row = await tx.aiTaskOriginalRequest.findUnique({ where: { scopeId_audience_ownerKind_ownerId_requestKey: {
        ...ownerFields(who), requestKey: command } } });
      const source = row ? await this.source(tx, who, row.id) : null;
      // An empty lookup still needs current Core admission. When an original
      // input exists, the same narrow port also checks its exact ticket ACL.
      await this.tickets.withTransaction(tx, service => service.assertOriginalTaskRead(who.principal, source?.binding.original.command.ticketId));
      if ((await this.owner(tx, await bound.principalOn(tx))).binding !== who.binding) throw deny();
      return { binding: source?.binding ?? null, retryable: false as const, absence: "not_proof_of_no_commit" as const };
    }, TICKETS_AI_TRANSACTION);
  }
}
