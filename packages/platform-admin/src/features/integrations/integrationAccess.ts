/** 公共集成配置消费原租户成员投影；URL只定位当前目录，不产生授权或外部请求。 */
import type { AuthUser } from "@rental-os/platform-contracts";
import type { TenantIntegrationProviderDefinition } from "@rental-os/platform-contracts/tenant-integrations";

export const TENANT_INTEGRATIONS_ROUTE = { path: "/tenant/integrations", permission: "system:integration:manage" } as const;

export function hasTenantIntegrationPermission(user: AuthUser | undefined): boolean {
  const member = user?.tenantMembership;
  return Boolean(member && !user?.isSaasAdmin
    && (member.isTenantAdmin || member.permissions.includes("*") || member.permissions.includes(TENANT_INTEGRATIONS_ROUTE.permission)));
}

export function tenantIntegrationLocation(selection: { capability: string; provider: string }): string {
  return `${TENANT_INTEGRATIONS_ROUTE.path}?${new URLSearchParams(selection)}`;
}

export function resolveTenantIntegrationSelection(search: URLSearchParams, providers: readonly TenantIntegrationProviderDefinition[]) {
  const requested = search.has("capability") || search.has("provider");
  const provider = search.getAll("capability").length === 1 && search.getAll("provider").length === 1
    ? providers.find(item => item.capability === search.get("capability") && item.provider === search.get("provider")) : undefined;
  return { requested, provider };
}
