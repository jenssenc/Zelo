/** 静态客户权限目录来自同一固定部署的client HTTP；配置不能自创权限或借员工角色。 */
import { CoreAccessError, type CoreDeployedCatalogue, type CoreDeploymentAvailability } from "@rental-os/core-host";
import type { ExternalClientPolicy } from "@rental-os/platform-contracts/external-client";
import type { PlatformCoreTermPolicy, PlatformCoreTransaction } from "./ports";
import { PlatformCoreAccess } from "./platform-core-access";

export function createExternalClientAdmission<Tx extends PlatformCoreTransaction>(input: {
  catalogue: CoreDeployedCatalogue; term: PlatformCoreTermPolicy<Tx>;
  deploymentForTransaction?: (transaction: Tx) => CoreDeploymentAvailability;
}) {
  const access = new PlatformCoreAccess(input.term, input.catalogue.availability, input.deploymentForTransaction);
  return {
    async validateCorePolicy(transaction: Tx, policy: ExternalClientPolicy): Promise<void> {
      for (const core of policy.cores) {
        const routes = input.catalogue.http.entries.filter(route => route.coreId === core.coreId && route.audiences.includes("client"));
        if (!routes.length) throw new CoreAccessError("denied", "该Core没有已登记的客户分面");
        const business = new Set(routes.filter(route => route.purpose === "business").flatMap(route => route.permissionCodes));
        const receipts = new Set(routes.filter(route => route.purpose === "original_receipt").flatMap(route => route.permissionCodes));
        if (core.permissions.some(code => !business.has(code)) || core.receiptPermissions.some(code => !receipts.has(code)))
          throw new CoreAccessError("denied", "客户政策引用未登记的对应目的权限");
      }
    },
    async requirePublicCore(transaction: Tx, tenantId: string, coreId: string, purpose: "business" | "original_receipt", startsNewBusiness: boolean) {
      if (purpose === "business") {
        await access.requireTenant(transaction, tenantId, coreId);
        await access.requireBusinessAdmission(transaction, coreId);
        if (startsNewBusiness) await access.requireNewBusiness(transaction, tenantId);
      }
    },
  };
}
