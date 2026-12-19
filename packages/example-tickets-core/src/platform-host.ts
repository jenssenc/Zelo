/**
 * 非租赁工单示范使用原平台身份、Core授权/成员分配及注册的业务权限。
 * 新工单沿原订阅期限准入，旧工单处理和原收据按当前对象权限读取与执行。
 * 原绑定版本按工单清单的同源可读范围保留，当前物理库与迁移仍须宿主核定。
 */
import { isCoreVersionSupported, type CoreScopeRequest } from "@rental-os/core-contracts";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import { createPostgresCoreDeploymentAdmission } from "@rental-os/core-host/postgres-deployment-admission";
import { TicketsService, type TicketExecutionRequest } from "./service";
import { TicketError, TICKETS_CORE_ID, TICKETS_DATA_READABLE } from "./contracts";
import { createTicketsServer } from "./server";
import { createPostgresTicketsExecution, readTicketsRemoval } from "./postgres";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { PlatformCoreAccess, type PlatformCoreBusinessAudit, type PlatformCoreTransaction, type PlatformCoreUsers, type PlatformCoreTermPolicy } from "@rental-os/platform-core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { SystemUserRow } from "@rental-os/platform-contracts";

const hasPermission = (user: SystemUserRow, action: string) => user.permissions.includes("*")
  || user.permissions.includes(`${TICKETS_CORE_ID}:ticket:${action}`);

/** 只复用本Native已持有的原主体锁句柄。每次获取和交付仍由原租约重新读会话与权限；
 * 不保存user/permission判断，不能跨Native、签名会话或目标成员借用已锁主体。 */
class TicketsPrincipalAuthority<Tx extends PlatformCoreTransaction> extends PlatformPrincipalAuthority<Tx> {
  private readonly held = new WeakMap<Tx, { identity: string;
    leases: Map<string, ReturnType<PlatformPrincipalAuthority<Tx>["lock"]>> }>();

  override async lock(...args: Parameters<PlatformPrincipalAuthority<Tx>["lock"]>) {
    const [transaction, actor, tenantId, memberId, enabling = true] = args;
    if (!transaction || "$transaction" in transaction) throw new TicketError("denied", "主体锁必须属于原Native事务");
    const identity = () => {
      const current = getRequestIdentity();
      return JSON.stringify([current?.tenantId, current?.userId, current?.audience, current?.isSaasAdmin,
        current?.staffApi, current?.workspaceId, current?.accessSession?.sessionId, current?.accessSession?.expiresAt,
        current?.accessSession?.workspaceId]);
    };
    const binding = identity();
    let held = this.held.get(transaction);
    if (!held) { held = { identity: binding, leases: new Map() }; this.held.set(transaction, held); }
    const current = () => {
      if (held.identity !== identity()) throw new TicketError("denied", "原Native主体或签名会话已变化");
    };
    current();
    const key = JSON.stringify([actor.tenantId, actor.subjectId, actor.audience, tenantId, memberId, enabling]);
    let locked = held.leases.get(key);
    if (!locked) {
      // 首次仍按平台原锁序取得租户、账号、会话、角色和权限行锁。
      // 重复使用不缩小这些锁的存续期；事务退出后的revalidate必然访问原失效Native。
      locked = super.lock(transaction, actor, tenantId, memberId, enabling);
      held.leases.set(key, locked);
    }
    const lease = await locked;
    const revalidate = async () => {
      current(); const user = await lease.revalidate(); current(); return user;
    };
    return { principal: structuredClone(lease.principal), user: await revalidate(), revalidate };
  }
}

export function composeTicketsPlatformHost<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">;
  users: PlatformCoreUsers<Tx>;
  audit: PlatformCoreBusinessAudit<Tx>;
  term: PlatformCoreTermPolicy<Tx>;
  deployment: CoreDeploymentAvailability;
  /** 复用当前授权事务观察部署，避免持成员锁时另等根连接。 */
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  /** 宿主显式选择原session＋当前账号联合读取；不改变主体锁或复权次数。 */
  principalObservation?: ConstructorParameters<typeof PlatformPrincipalAuthority<Tx>>[2];
  /** 静态PostgreSQL宿主选择；本组合在每次requireMember之前由principals.lock持原Tenant父锁。 */
  memberRead?: "postgres_with_tenant_lock";
}) {
  const principals = new TicketsPrincipalAuthority<Tx>(input.users, undefined, input.principalObservation);
  const access = new PlatformCoreAccess<Tx>(input.term, input.deployment, input.deploymentForTransaction, input.memberRead);
  const execution = createPostgresTicketsExecution<Tx>(input.database, {
    async authorize(transaction, request) {
      const lease = await principals.lock(transaction, request.principal, request.principal.tenantId, request.assigneeId);
      const scope = { coreId: TICKETS_CORE_ID, tenantId: lease.principal.tenantId };
      const authorize = async () => {
        const user = await lease.revalidate();
        if (user.isSaasAdmin || !hasPermission(user, request.permission)
          || request.requiresRead && !hasPermission(user, "read")) throw new TicketError("denied", "当前账号缺少该工单操作权限");
        if (request.purpose === "business") {
          await access.requireMember(transaction, user, TICKETS_CORE_ID);
          await access.requireBusinessAdmission(transaction, TICKETS_CORE_ID);
          if (request.permission === "create") await access.requireNewBusiness(transaction, user.tenantId);
        } else if (request.purpose === "original_task_read") {
          if (request.permission !== "read" || request.readOnly !== true || request.assigneeId)
            throw new TicketError("denied", "原任务只允许核对当前工单读权");
          await access.requireMemberRead(transaction, user, TICKETS_CORE_ID);
          const admission = await createPostgresCoreDeploymentAdmission(transaction).readCurrent(TICKETS_CORE_ID);
          if (admission.state !== "accepting" && admission.state !== "stopped") throw new Error("无法确认工单原任务读取准入");
        } else if (request.purpose !== "original_receipt" || request.permission !== "read") {
          throw new TicketError("denied", "原操作查询只允许工单读取权限");
        }
        const binding = await access.binding(transaction, scope);
        if (!binding || !isCoreVersionSupported(binding.dataVersion, TICKETS_DATA_READABLE))
          throw new TicketError("denied", "工单Core原绑定数据版本不在当前实现可读范围");
        await lease.revalidate();
        return user;
      };
      const user = await authorize();
      if (request.assigneeId) {
        const assignee = await input.users.findUserById(request.assigneeId, transaction);
        if (!assignee || assignee.tenantId !== user.tenantId || assignee.isSaasAdmin)
          throw new TicketError("denied", "受派成员不是当前租户的有效工单成员");
        await access.requireMember(transaction, assignee, TICKETS_CORE_ID);
      }
      return { tenantId: user.tenantId, userId: user.id, readAll: hasPermission(user, "read.all"),
        canRead: hasPermission(user, "read"), canAssign: hasPermission(user, "assign"), authorizedAssigneeId: request.assigneeId,
        revalidate: async () => { await authorize(); } };
    },
    audit: (transaction, receipt) => input.audit.recordCoreBusinessReceipt(transaction, {
      tenantId: receipt.ticket.tenantId,
      userId: receipt.actorId,
      coreId: TICKETS_CORE_ID,
      targetType: "example-ticket",
      targetId: receipt.ticket.id,
      operationId: receipt.operationId,
      revision: receipt.ticket.revision,
      fingerprint: receipt.fingerprint,
      state: receipt.ticket.state
    })
  });
  const resolveAuthorizedBinding = (request: CoreScopeRequest) => input.database.$transaction(async transaction => {
    const lease = await principals.lock(transaction, request.principal, request.scope.tenantId);
    if (lease.user.isSaasAdmin || request.scope.coreId !== TICKETS_CORE_ID || request.scope.container)
      throw new TicketError("denied", "工单Core范围不符合当前主体");
    await access.requireMember(transaction, lease.user, TICKETS_CORE_ID);
    await access.requireBusinessAdmission(transaction, TICKETS_CORE_ID);
    const binding = await access.binding(transaction, request.scope);
    await lease.revalidate();
    return binding;
  }, { isolationLevel: "ReadCommitted" });
  return { service: new TicketsService(execution), principals,
    /** 显式AI/其他原事务参加者复用同一业务规则和当前授权；service不能逃出消费回调。 */
    withTransaction: <T>(transaction: Tx, consume: (service: TicketsService) => Promise<T>, before?: Omit<TicketExecutionRequest, "purpose">) =>
      execution.withTransaction(transaction, scoped => consume(new TicketsService(scoped)), before && { ...before, purpose: "business" }),
    server: createTicketsServer({ resolveAuthorizedBinding,
    assessRemoval: tenantId => readTicketsRemoval(input.database, tenantId) }) };
}
