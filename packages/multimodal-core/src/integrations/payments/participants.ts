/** 供原INTEGRATION_BUSINESS_PARTICIPANT组合；不得替换其他Core/file依赖核验或配置服务。 */
import type { TenantIntegrationBusinessParticipant, TenantIntegrationTransaction } from "@rental-os/platform-server/integration-store";
import type { PaymentIntegrationContext, PaymentIntegrationSources } from "./ports";
import { fail } from "./rules";
export function paymentConfigurationDependencies<Native>(options: {
  /** 原公共事务映射同一Native；不得新开Core事务，须保留当前tenant/workspace绑定。 */
  contextIn(transaction: TenantIntegrationTransaction, tenantId: string): PaymentIntegrationContext<Native>;
  sources: Pick<PaymentIntegrationSources<Native>, "usageIn">;
}): Pick<TenantIntegrationBusinessParticipant, "assertCanDisableProvider" | "assertProviderIdentityChange"> {
  const check = async (transaction: TenantIntegrationTransaction, tenantId: string, provider: string, identity: boolean) => {
    const context = options.contextIn(transaction, tenantId);
    if (context.tenantId !== tenantId) fail("denied", "原配置事务租户不符");
    const config = await transaction.tenantIntegrationConfig.findUnique({ where: { tenantId_capability_provider: { tenantId, capability: "payment", provider } } });
    if (!config) return;
    for (const binding of await context.store.paymentIntegrations.configurationBindings(config.id)) {
      const usage = await options.sources.usageIn(context, binding);
      if (!usage.complete || usage.unresolved || identity && usage.hasHistory) fail("state_conflict", "该原商户仍有未决或历史支付依赖，不能变更原配置身份");
      if (!identity && binding.state === "active") fail("state_conflict", "先停用企业商户绑定并核清原支付，再停用底座配置");
    }
  };
  return {
    async assertCanDisableProvider(transaction, tenantId, capability, provider) { if (capability === "payment") await check(transaction, tenantId, provider, false); },
    async assertProviderIdentityChange(transaction, tenantId, capability, provider) { if (capability === "payment") await check(transaction, tenantId, provider, true); }
  };
}
