/** 后台自动化与原付款发起人共用的角色锁。调用方已锁当前租户和账号，
 * 仍须在原事务读取当前身份并按各自用途复权。 */
import type { PlatformAuthTransaction } from "./platform-auth-data-store";

export async function lockOperatorRoles(transaction: Pick<PlatformAuthTransaction, "$queryRaw">,
  tenantId: string, userId: string, primaryRoleId: string | null): Promise<boolean> {
  const assignments = await transaction.$queryRaw<Array<{ roleId: string }>>
    `SELECT "roleId" FROM "UserRole" WHERE "userId" = ${userId} ORDER BY "roleId" FOR UPDATE`;
  const roles = new Set(assignments.map(row => row.roleId));
  if (primaryRoleId) roles.add(primaryRoleId);
  if (!roles.size) return true;

  // 分层加锁。等待角色写入结束后，下一条语句才读取它的当前权限关系。
  const roleIds = [...roles];
  const locked = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Role" WHERE "tenantId" = ${tenantId} AND "id" = ANY(${roleIds}::text[])
    ORDER BY "id" FOR UPDATE`;
  if (locked.length !== roles.size || locked.some(row => !roles.has(row.id))) return false;
  const grants = await transaction.$queryRaw<Array<{ permissionId: string }>>`
    SELECT "permissionId" FROM "RolePermission" WHERE "roleId" = ANY(${roleIds}::text[])
    ORDER BY "roleId", "permissionId" FOR UPDATE`;
  // 权限跨租户共享，沿公共主体锁的同一排序和批次边界取得排他锁。
  const ids = [...new Set(grants.map(row => row.permissionId))].sort();
  const batchSize = 128;
  for (let start = 0; start < ids.length; start += batchSize) {
    const batch = ids.slice(start, start + batchSize);
    const permissions = await transaction.$queryRaw<Array<{ id: string }>>
      `SELECT "id" FROM "Permission" WHERE "id" = ANY(${batch}::text[]) ORDER BY "id" FOR UPDATE`;
    if (permissions.length !== batch.length) return false;
  }
  return true;
}
