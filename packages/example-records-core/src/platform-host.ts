/** 原平台身份、成员分配、Core准入、绑定及审计接入；没有默认租户或角色授权。 */
import { isCoreVersionSupported, type CoreScopeRequest } from "@rental-os/core-contracts";
import type { CoreDeploymentAvailability } from "@rental-os/core-host";
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { PlatformCoreAccess, type PlatformCoreTransaction, type PlatformCoreUsers, type PlatformCoreTermPolicy,
  type PlatformCoreBusinessAudit } from "@rental-os/platform-core-host";
import { CORE_ID, DATA_READABLE, ItemError } from "./contracts";
import { assessRemoval } from "./postgres";
import { createServer } from "./server";
import { BusinessComponentsService, BusinessTransferService } from "@rental-os/platform-server/business-components";
import { createPlatformBusinessExecution } from "@rental-os/platform-core-host/business-components";
import { createRecordsBusinessPort } from "./business-components";

export function composePlatformHost<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx> & Pick<Tx, "$queryRaw">; users: PlatformCoreUsers<Tx>;
  audit: PlatformCoreBusinessAudit<Tx>; term: PlatformCoreTermPolicy<Tx>; deployment: CoreDeploymentAvailability;
  deploymentForTransaction?: (tx: Tx) => CoreDeploymentAvailability;
}) {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users);
  const access = new PlatformCoreAccess<Tx>(input.term, input.deployment, input.deploymentForTransaction);
  const businessExecution = createPlatformBusinessExecution({ database: input.database, users: input.users, access,
    async assertBinding(tx, object, principal) {
      const binding = await access.binding(tx, { coreId: object.coreId, tenantId: principal.tenantId });
      if (!binding || !isCoreVersionSupported(binding.dataVersion, DATA_READABLE)) throw new ItemError("denied", "记录绑定版本不可读");
    } });
  const business = new BusinessComponentsService(businessExecution, createRecordsBusinessPort<Tx>({
    recipientAllowed: async (tx, tenantId, userId) => {
      const user = await input.users.findUserById(userId, tx);
      if (!user || user.tenantId !== tenantId || user.isSaasAdmin || !user.isActive || user.mustChangePassword || !hasEffectivePermission(user.permissions, `${CORE_ID}:item:read`)) return false;
      try { await access.requireMember(tx, user, CORE_ID); await access.requireBusinessAdmission(tx, CORE_ID); return true; }
      catch (error) { if (error instanceof Error && ["ForbiddenException", "CoreHostError"].includes(error.name)) return false; throw error; }
    },
    newBusiness: (tx, tenantId) => access.requireNewBusiness(tx, tenantId),
    audit: (tx, receipt) => input.audit.recordCoreBusinessReceipt(tx, { tenantId: receipt.item.tenantId,
      userId: receipt.actorId, coreId: CORE_ID, targetType: `${CORE_ID}.item`, targetId: receipt.item.id,
      operationId: receipt.operationId, revision: receipt.item.revision, fingerprint: receipt.fingerprint, state: receipt.item.state })
  }));
  const resolveAuthorizedBinding = (request: CoreScopeRequest) => input.database.$transaction(async tx => {
    if (request.principal.audience !== "operator" || request.principal.tenantId !== request.scope.tenantId)
      throw new ItemError("denied", "条目范围不符");
    const lease = await principals.lockRead(tx, { ...request.principal, audience: request.principal.audience });
    if (lease.user.isSaasAdmin || request.scope.coreId !== CORE_ID || request.scope.container) throw new ItemError("denied", "条目范围不符");
    await access.requireMemberRead(tx, lease.user, CORE_ID); await access.requireBusinessAdmission(tx, CORE_ID);
    const binding = await access.binding(tx, request.scope); await lease.revalidate(); return binding;
  }, { isolationLevel: "ReadCommitted" });
  return { business, transfers: new BusinessTransferService(business), principals, server: createServer({ resolveAuthorizedBinding,
    // resolveAuthorizedBinding已退出原事务；此处复核原迁移账和实际结构后才返回就绪。
    readReadiness: async binding => { await input.deployment.requireAvailable(CORE_ID, binding.tenantId); return { status: "ready" }; },
    assessRemoval: tenantId => assessRemoval(input.database, tenantId) }) };
}
