/** 原Auth/主体锁的经营授权参加者。受限期限不阻断原账单读取，身份/权限仍逐次现场复核。 */
import { ConflictException, ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PlatformIdentityRepository } from "../platform/platform-identity.repository";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { hasEffectivePermission } from "../../permission-match";
import { managesPlatformTenants } from "../platform/platform-permissions";
import type { CommerceDatabase, CommerceTransaction } from "./commerce-store";
import { CommercePolicyError } from "./commerce-policy";

export class CommerceAccess {
  private readonly principals: PlatformPrincipalAuthority<CommerceTransaction>;
  private readonly identities: PlatformIdentityRepository;
  constructor(readonly database: CommerceDatabase) {
    const identities = this.identities = new PlatformIdentityRepository(database);
    this.principals = new PlatformPrincipalAuthority<CommerceTransaction>(identities, Date.now,
      { read: (tx, input) => identities.readCurrentIdentityInPostgresTransaction(tx, input) });
  }

  async run<T>(scope: "operator" | "tenant_read" | "tenant_manage", tenantId: string | undefined,
    work: (tx: CommerceTransaction, actor: SystemUserRow, revalidate: () => Promise<void>) => Promise<T>): Promise<T> {
    const principal = this.principals.current(), target = tenantId ?? principal.tenantId;
    if (scope !== "operator" && target !== principal.tenantId) throw new ForbiddenException("经营查询不能跨租户");
    const allowed = (user: SystemUserRow) => scope === "operator"
      ? managesPlatformTenants(user)
      : user.isSaasAdmin !== true && (user.isPlatformAdmin || hasEffectivePermission(user.permissions,
        scope === "tenant_read" ? "rental-os:subscription:view" : "rental-os:subscription:manage"));
    try {
      return await this.database.$transaction(async tx => {
        // 冻结/停用目标不阻止获权经营者核账；租户自己的身份继续沿原active规则。
        const lease = await this.principals.lock(tx, principal, target, undefined, scope !== "operator");
        if (!allowed(lease.user)) throw new ForbiddenException("缺少当前经营权限");
        const revalidate = async () => { if (!allowed(await lease.revalidate())) throw new ForbiddenException("经营权限已变化"); };
        const result = await work(tx, lease.user, revalidate);
        await revalidate();
        return result;
      }, { isolationLevel: "Serializable" });
    } catch (error) {
      if (error instanceof CommercePolicyError) throw new ConflictException({ code: error.code, field: error.field, message: error.message });
      if (error && typeof error === "object" && "code" in error && ["P2002", "P2034"].includes(String(error.code)))
        throw new ConflictException("经营记录已存在或发生并发变更；请查询原操作，不自动重做");
      throw error;
    }
  }

  /** 出站前/返回敏感原结果前再次使用当前会话；不能持有已结束Native或缓存授权。 */
  check(scope: "operator" | "tenant_read" | "tenant_manage", tenantId?: string) {
    return this.run(scope, tenantId, async () => undefined);
  }

  /** 渠道原结果可以在用户离线后到达；仅复核原发起租户成员，不制造HTTP会话。
   * 原Tenant锁先于User/Role/Permission锁；失权只保留到账待核，不自动应用权益。 */
  async originalInitiator(tx: CommerceTransaction, tenantId: string, userId: string): Promise<boolean> {
    const tenants = await tx.$queryRaw<Array<{ status: string }>>`SELECT "status"::text AS "status" FROM "Tenant" WHERE "id" = ${tenantId} FOR UPDATE`;
    if (tenants.length !== 1 || tenants[0].status.toLowerCase() !== "active") return false;
    const users = await tx.$queryRaw<Array<{ roleId: string | null }>>`SELECT "roleId" FROM "User" WHERE "tenantId" = ${tenantId} AND "id" = ${userId} FOR UPDATE`;
    if (users.length !== 1) return false;
    const memberships = await tx.$queryRaw<Array<{ roleId: string }>>`SELECT "roleId" FROM "UserRole" WHERE "userId" = ${userId} ORDER BY "roleId" FOR UPDATE`;
    const roleIds = new Set(memberships.map(row => row.roleId));
    if (users[0].roleId) roleIds.add(users[0].roleId);
    const permissions = new Set<string>();
    for (const id of [...roleIds].sort()) {
      const roles = await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "Role" WHERE "tenantId" = ${tenantId} AND "id" = ${id} FOR UPDATE`;
      if (roles.length !== 1) return false;
      const rows = await tx.$queryRaw<Array<{ permissionId: string }>>`SELECT "permissionId" FROM "RolePermission" WHERE "roleId" = ${id} ORDER BY "permissionId" FOR UPDATE`;
      rows.forEach(row => permissions.add(row.permissionId));
    }
    for (const id of [...permissions].sort()) await tx.$queryRaw`SELECT "id" FROM "Permission" WHERE "id" = ${id} FOR UPDATE`;
    const user = await this.identities.findUserByIdInPostgresTransaction(userId, tx);
    return !!user && user.tenantId === tenantId && user.isActive && !user.mustChangePassword && !user.isSaasAdmin
      && (user.isPlatformAdmin || hasEffectivePermission(user.permissions, "rental-os:subscription:manage"));
  }
}

export function commerceUnknown(): ServiceUnavailableException {
  return new ServiceUnavailableException({ code: "commerce_result_unknown", message: "原操作提交或结果交付未确认，请保留原操作键查询，不要另建操作", retryable: false });
}
