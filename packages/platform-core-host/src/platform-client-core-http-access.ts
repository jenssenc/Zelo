/** 公共客户会话的Core粗准入；客户组织/对象与提交点仍由Core在原业务事务复核。 */
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import { CoreAccessError, type CoreDeployedCatalogue, type CoreDeploymentAvailability } from "@rental-os/core-host";
import { normalizeRequestPath } from "@rental-os/platform-server/request-path";
import { PlatformClientPrincipalAuthority, type RegisteredClientCoreHttpAccess } from "@rental-os/platform-server/client-auth";
import { PlatformCoreAccess } from "./platform-core-access";
import type { PlatformCoreTransaction, PlatformCoreUsers, PlatformCoreTermPolicy } from "./ports";

export function composePlatformClientCoreHttpAccess<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; users: PlatformCoreUsers<Tx>; term: PlatformCoreTermPolicy<Tx>;
  catalogue: CoreDeployedCatalogue; deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
}): RegisteredClientCoreHttpAccess {
  const principals = new PlatformClientPrincipalAuthority<Tx>(input.users, Date.now, input.users.currentClientIdentity);
  const access = new PlatformCoreAccess<Tx>(input.term, input.catalogue.availability, input.deploymentForTransaction);
  return {
    registered: (method, path) => Boolean(input.catalogue.http.resolve(method, normalizeRequestPath(path), "client")),
    async authorize(method, path) {
      const actor = principals.current(), policy = input.catalogue.http.resolve(method, normalizeRequestPath(path), "client");
      if (!policy) throw new CoreAccessError("denied", "该Core操作未向客户分面登记");
      return input.database.$transaction(async transaction => {
        const lease = await principals.lockRead(transaction, actor);
        const requirePermissions = (user: typeof lease.user) => {
          if (policy.permissionCodes.some(code => !user.permissions.includes("*") && !user.permissions.includes(code)))
            throw new CoreAccessError("denied", "当前客户账号缺少登记的Core操作权限");
        };
        requirePermissions(lease.user);
        if (policy.purpose === "business") {
          await access.requireMemberRead(transaction, lease.user, policy.coreId);
          await access.requireBusinessAdmission(transaction, policy.coreId);
          if (policy.startsNewBusiness) await access.requireNewBusiness(transaction, actor.tenantId);
        }
        requirePermissions(await lease.revalidate());
        return policy;
      }, { isolationLevel: "ReadCommitted" });
    },
  };
}
