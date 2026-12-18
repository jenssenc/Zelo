/** 自动化管理沿原会话主体围栏；后台委托只复用原账号/角色事实，不制造登录会话或管理员身份。
 * Core参加者仍须在自己的原执行/读结果事务内核同一委托、Core/对象/字段和批准。 */
import { ForbiddenException } from "@nestjs/common";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import type { AutomationActor } from "@rental-os/core-contracts/automation";
import { hasEffectivePermission } from "../../permission-match";
import type { PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { lockAutomationTenant, type AutomationTransaction } from "./store";

export type AutomationIdentityTransaction = AutomationTransaction & PlatformAuthTransaction;
export interface AutomationIdentityReader<Tx extends AutomationIdentityTransaction> {
  findUserById(id: string, transaction?: Tx): Promise<SystemUserRow | undefined>;
  findUserByIdInPostgresTransaction(id: string, transaction: Tx): Promise<SystemUserRow | undefined>;
}
export interface AutomationManagementAuthority<Tx extends AutomationTransaction> {
  current(): AutomationActor;
  withCurrent<T>(transaction: Tx, work: (user: SystemUserRow) => Promise<T>): Promise<T>;
}
export function assertAutomationUser(user: SystemUserRow | undefined, actor: AutomationActor): asserts user is SystemUserRow {
  if (!user || user.id !== actor.userId || user.tenantId !== actor.tenantId || !user.isActive || user.mustChangePassword
    || user.isSaasAdmin || !hasEffectivePermission(user.permissions, PLATFORM_AUTOMATION_PERMISSION))
    throw new ForbiddenException("自动化委托主体或当前权限已失效");
}
export class PlatformAutomationManagementAuthority<Tx extends AutomationIdentityTransaction> implements AutomationManagementAuthority<Tx> {
  constructor(private readonly principals: PlatformPrincipalAuthority<Tx>) {}
  current(): AutomationActor {
    const actor = this.principals.current();
    return { tenantId: actor.tenantId, userId: actor.subjectId, audience: "operator" };
  }
  async withCurrent<T>(transaction: Tx, work: (user: SystemUserRow) => Promise<T>): Promise<T> {
    const principal = this.principals.current(), actor = this.current();
    const lease = await this.principals.lock(transaction, principal, principal.tenantId);
    assertAutomationUser(lease.user, actor);
    const result = await work(lease.user);
    assertAutomationUser(await lease.revalidate(), actor);
    return result;
  }
}

/** 唯一允许脱离HTTP会话的路径是已发布规则固定的委托账号；原规则由该账号本人在原会话发布。 */
export async function withAutomationDelegate<Tx extends AutomationIdentityTransaction, T>(transaction: Tx,
  users: AutomationIdentityReader<Tx>, actor: AutomationActor, work: (user: SystemUserRow) => Promise<T>): Promise<T> {
  if (actor.audience !== "operator") throw new ForbiddenException("自动化仅使用已登记的运营委托");
  await lockAutomationTenant(transaction, actor.tenantId);
  const rows = await transaction.$queryRaw<Array<{ roleId: string | null }>>`
    SELECT "roleId" FROM "User" WHERE "tenantId" = ${actor.tenantId} AND "id" = ${actor.userId} FOR UPDATE`;
  if (rows.length !== 1) throw new ForbiddenException("自动化委托账号不可用");
  const assignments = await transaction.$queryRaw<Array<{ roleId: string }>>`
    SELECT "roleId" FROM "UserRole" WHERE "userId" = ${actor.userId} ORDER BY "roleId" FOR UPDATE`;
  const roles = new Set(assignments.map(row => row.roleId));
  if (rows[0].roleId) roles.add(rows[0].roleId);
  const permissions = new Set<string>();
  for (const roleId of [...roles].sort()) {
    const role = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Role" WHERE "tenantId" = ${actor.tenantId} AND "id" = ${roleId} FOR UPDATE`;
    if (role.length !== 1) throw new ForbiddenException("自动化委托角色已变化");
    const allowed = await transaction.$queryRaw<Array<{ permissionId: string }>>`
      SELECT "permissionId" FROM "RolePermission" WHERE "roleId" = ${roleId} ORDER BY "permissionId" FOR UPDATE`;
    allowed.forEach(row => permissions.add(row.permissionId));
  }
  for (const id of [...permissions].sort()) await transaction.$queryRaw`SELECT "id" FROM "Permission" WHERE "id" = ${id} FOR UPDATE`;
  const user = await users.findUserByIdInPostgresTransaction(actor.userId, transaction);
  assertAutomationUser(user, actor);
  const result = await work(user);
  assertAutomationUser(await users.findUserByIdInPostgresTransaction(actor.userId, transaction), actor);
  return result;
}
