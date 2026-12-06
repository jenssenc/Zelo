/** 公共客户会话的Core粗准入；客户组织/对象与提交点仍由Core在原业务事务复核。 */
import type { CoreHostSqlClient } from "@rental-os/core-host/mysql";
import { CoreAccessError, type CoreDeployedCatalogue, type CoreDeploymentAvailability } from "@rental-os/core-host";
import { normalizeRequestPath } from "@rental-os/platform-server/request-path";
import { PlatformClientPrincipalAuthority, type RegisteredClientCoreHttpAccess } from "@rental-os/platform-server/client-auth";
import { PlatformCoreAccess } from "./platform-core-access";
import type { PlatformCoreTransaction, PlatformCoreUsers, PlatformCoreTermPolicy } from "./ports";

export function composePlatformClientCoreHttpAccess<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; users: PlatformCoreUsers<Tx>; term: PlatformCoreTermPolicy<Tx>;
  catalogue: CoreDeployedCatalogue; deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
  externalCustomers?: { requireCore(transaction: Tx, user: import("@rental-os/platform-contracts").SystemUserRow,
    coreId: string, permissions: readonly string[], purpose: "business" | "original_receipt"): Promise<unknown> };
}): RegisteredClientCoreHttpAccess {
  const principals = new PlatformClientPrincipalAuthority<Tx>(input.users);
  const access = new PlatformCoreAccess<Tx>(input.term, input.catalogue.availability, input.deploymentForTransaction);
  return {
    registered: (method, path) => Boolean(input.catalogue.http.resolve(method, normalizeRequestPath(path), "client")),
    async authorize(method, path) {
      const actor = principals.current(), policy = input.catalogue.http.resolve(method, normalizeRequestPath(path), "client");
      if (!policy) throw new CoreAccessError("denied", "该Core操作未向客户分面登记");
      return input.database.$transaction(async transaction => {
        const lease = input.externalCustomers ? await principals.lock(transaction, actor, actor.tenantId) : await principals.lockRead(transaction, actor);
        const requirePermissions = (user: typeof lease.user) => {
          if (policy.permissionCodes.some(code => !user.permissions.includes("*") && !user.permissions.includes(code)))
            throw new CoreAccessError("denied", "当前客户账号缺少登记的Core操作权限");
        };
        const external = lease.user.identityKind === "external";
        if (external) {
          if (!input.externalCustomers) throw new CoreAccessError("denied", "当前宿主未装配外部客户准入");
          await input.externalCustomers.requireCore(transaction, lease.user, policy.coreId, policy.permissionCodes, policy.purpose);
        } else requirePermissions(lease.user);
        if (policy.purpose === "business") {
          if (external) await access.requireTenant(transaction, actor.tenantId, policy.coreId);
          else await access.requireMemberRead(transaction, lease.user, policy.coreId);
          await access.requireBusinessAdmission(transaction, policy.coreId);
          if (policy.startsNewBusiness) await access.requireNewBusiness(transaction, actor.tenantId);
        }
        const current = await lease.revalidate();
        if (external) await input.externalCustomers!.requireCore(transaction, current, policy.coreId, policy.permissionCodes, policy.purpose);
        else requirePermissions(current);
        return policy;
      }, { isolationLevel: "ReadCommitted" });
    },
  };
}
