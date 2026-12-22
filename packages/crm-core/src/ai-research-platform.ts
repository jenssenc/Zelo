/** Agent 入口权与客户/线索的原权限取交集；管理权或通配权不替代明确的执行权。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { CrmError } from "./contracts";
import type { createCrmCustomerAuthority } from "./customer-platform";
import type { createCrmLeadAuthority } from "./lead-platform";
import type { CrmCustomerExecutionRequest } from "./customer-ports";

export async function authorizeCrmAgent<Tx extends PlatformCoreTransaction>(
  principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">, tx: Tx, principal: CorePrincipal
) {
  const lease = await principals.lock(tx, principal, principal.tenantId);
  const revalidate = async () => {
    const user = await lease.revalidate();
    if (user.isSaasAdmin || !hasEffectivePermission(user.permissions, "crm:agent:read")
      || !user.permissions.includes("crm:agent:run"))
      throw new CrmError("denied", "研究工具须具当前 Agent 读取权与明确执行权");
  };
  await revalidate();
  return { revalidate };
}

export function createCrmAiResearchAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">;
  customer: ReturnType<typeof createCrmCustomerAuthority<Tx>>;
  lead: ReturnType<typeof createCrmLeadAuthority<Tx>>;
}) {
  return {
    authorizeAgent: (tx: Tx, principal: CorePrincipal) => authorizeCrmAgent(input.principals, tx, principal),
    authorizeCustomer: (tx: Tx, request: CrmCustomerExecutionRequest, resource: "customer" | "contact" | "activity" | "task") =>
      input.customer.authorize(tx, request, resource),
    authorizeLead: input.lead.authorize
  };
}
