/** 只读原配置及原CAS行锁；不解密、不调用runtimeConfig的DNS，也不声称该行锁覆盖提交后的发送。 */
import { findTenantIntegrationProvider, paymentProviderSupportsCurrency } from "@rental-os/platform-contracts/tenant-integrations";
import { listTenantIntegrationConfigs, readTenantIntegrationConfig, type StoredTenantIntegration } from "@rental-os/platform-server/integration-store";
import type { TenantIntegrationService, TenantIntegrationRuntimeConfig, TenantIntegrationTestRevision } from "@rental-os/platform-server/tenant-integration";
import { PaymentConfigurationChoice, type MerchantBinding } from "./contracts";
import type { PaymentConfigurationAccess, PaymentIntegrationContext } from "./ports";
import { fail } from "./rules";
export function privateConfigurationRevision(row: StoredTenantIntegration): TenantIntegrationTestRevision {
  return { updatedAt: row.updatedAt, settings: row.settings, credentialsEncrypted: row.credentialsEncrypted, secretFields: row.secretFields, enabled: row.enabled, isDefault: row.isDefault };
}
function settings(value: unknown): Record<string, unknown> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}; }
const text = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
export function assertRuntimeBinding(config: TenantIntegrationRuntimeConfig, binding: MerchantBinding) {
  if (!config.revision || config.capability !== "payment" || config.provider !== binding.provider || config.id !== binding.configurationId
    || config.revision.updatedAt.toISOString() !== binding.configurationVersion || text(config.settings.appId) !== binding.appId
    || binding.provider === "wechat_pay" && text(config.settings.mchid) !== binding.merchantId) fail("state_conflict", "原支付配置、应用或商户已变化；保留原号，不切换配置恢复");
}
export class PaymentConfigurations<Native> {
  constructor(readonly integration: Pick<TenantIntegrationService, "assertEnabledInTransaction">, readonly access: PaymentConfigurationAccess<Native>) {}
  async catalogIn(context: PaymentIntegrationContext<Native>) {
    const rows = this.access.listConfigsIn
      ? await this.access.listConfigsIn(context.native, context.tenantId)
      : await listTenantIntegrationConfigs(this.access.transaction(context.native), { tenantId: context.tenantId, capability: "payment" });
    return rows.filter(row => ["alipay", "wechat_pay", "stripe"].includes(row.provider)).map(row => {
      const definition = findTenantIntegrationProvider("payment", row.provider as MerchantBinding["provider"]), values = settings(row.settings);
      return PaymentConfigurationChoice.parse({ id: row.id, provider: row.provider, version: row.updatedAt.toISOString(), enabled: row.enabled,
        liveTested: row.lastTestStatus === "passed" && row.lastTestMode === "live" && Boolean(row.lastTestAt && row.lastTestAt >= row.updatedAt),
        appId: text(values.appId), merchantId: row.provider === "wechat_pay" ? text(values.mchid) : null,
        supportedCurrency: Boolean(definition && paymentProviderSupportsCurrency(definition, "CNY")) });
    });
  }
  async currentIn(context: PaymentIntegrationContext<Native>, binding: MerchantBinding, requireLiveTest = true) {
    const row = this.access.readConfigIn
      ? await this.access.readConfigIn(context.native, context.tenantId, binding.provider)
      : await readTenantIntegrationConfig(this.access.transaction(context.native), { tenantId: context.tenantId, capability: "payment", provider: binding.provider });
    if (!row || row.tenantId !== binding.tenantId || row.id !== binding.configurationId || row.updatedAt.toISOString() !== binding.configurationVersion) return fail("state_conflict", "当前底座配置与企业商户绑定版本不符");
    const definition = findTenantIntegrationProvider("payment", binding.provider), values = settings(row.settings);
    if (!definition || !paymentProviderSupportsCurrency(definition, "CNY")) fail("state_conflict", "原支付产品不支持本Core的CNY收款");
    if (text(values.appId) !== binding.appId || binding.provider === "wechat_pay" && text(values.mchid) !== binding.merchantId) fail("state_conflict", "配置应用或商户与企业签约身份不符");
    if (requireLiveTest && (!row.lastTestAt || row.lastTestAt < row.updatedAt)) fail("state_conflict", "原配置尚无当前版本的真实连接测试");
    await this.integration.assertEnabledInTransaction(this.access.transaction(context.native), context.tenantId, "payment", binding.provider, { requireLiveTest, requireDefault: false, configRevision: privateConfigurationRevision(row) });
    return values;
  }
  /** 已验回调/查单落库前重核原私有CAS，验签完成与配置变更之间不能出现空隙。 */
  async assertObservationIn(context: PaymentIntegrationContext<Native>, binding: MerchantBinding, config: TenantIntegrationRuntimeConfig) {
    assertRuntimeBinding(config, binding);
    await this.integration.assertEnabledInTransaction(this.access.transaction(context.native), context.tenantId, "payment", binding.provider,
      { requireLiveTest: false, requireDefault: false, configRevision: config.revision });
  }
}
