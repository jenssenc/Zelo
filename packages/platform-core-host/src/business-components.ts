/** 复用原主体锁、Core准入/成员/绑定与唯一数据库；不建立另一套Auth或租户上下文。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { BusinessComponentsError, type BusinessObject } from "@rental-os/core-contracts/business-components";
import type { PlatformCoreTransaction, PlatformCoreUsers } from "./ports";
import { PlatformCoreAccess } from "./platform-core-access";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { PostgresBusinessStateStore, type BusinessSqlTransaction, type BusinessExecution, type BusinessTransaction } from "@rental-os/platform-server/business-components";

export function createPlatformBusinessExecution<Tx extends PlatformCoreTransaction & BusinessSqlTransaction>(input: {
  database: { $transaction<T>(work: (tx: Tx) => Promise<T>, options: { isolationLevel: "ReadCommitted" }): Promise<T> };
  users: PlatformCoreUsers<Tx>; access: PlatformCoreAccess<Tx>;
  /** Core原绑定兼容判定；目录存在不代替其数据版本及当前状态。 */
  assertBinding(tx: Tx, object: BusinessObject, principal: CorePrincipal): Promise<void>;
}): BusinessExecution<Tx> {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users, Date.now, input.users.currentIdentity);
  const join = async <T>(native: Tx, principal: CorePrincipal, object: BusinessObject, purpose: "business" | "original_receipt",
    work: (context: BusinessTransaction<Tx>) => Promise<T>): Promise<T> => {
      const lease = await principals.lock(native, principal, principal.tenantId);
      const check = async () => {
        const user = await lease.revalidate();
        if (user.isSaasAdmin || !hasEffectivePermission(user.permissions, object.permissions.read))
          throw new BusinessComponentsError("denied", "当前成员不能读取此类对象");
        if (purpose === "business") {
          await input.access.requireMember(native, user, object.coreId);
          await input.access.requireBusinessAdmission(native, object.coreId);
        }
        await input.assertBinding(native, object, principal);
        return user;
      };
      const user = await check(), store = new PostgresBusinessStateStore(native, object.coreId, user.tenantId, object.id, user.id);
      // 与Core写入按固定顺序串行；定义/值/视图不在失去主体锁后提交。
      await store.lock();
      const allows = (permission: string) => hasEffectivePermission(user.permissions, permission);
      const result = await work({ native, store, access: { tenantId: user.tenantId, userId: user.id, user, allows,
        require(permission) { if (!allows(permission)) throw new BusinessComponentsError("denied", "当前成员缺少此项权限"); } } });
      await check(); return result;
  };
  return { join, run: (principal, object, purpose, work) => input.database.$transaction(native => join(native, principal, object, purpose, work), { isolationLevel: "ReadCommitted" }) };
}
