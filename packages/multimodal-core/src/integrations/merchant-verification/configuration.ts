/** 原公共配置只释放公开引用，核验时消费正式同事务版本围栏；不解密、探测或发送支付。 */
import { findTenantIntegrationProvider, paymentProviderSupportsCurrency } from "@rental-os/platform-contracts/tenant-integrations";
import { listTenantIntegrationConfigs, readTenantIntegrationConfig, type TenantIntegrationReadPort, type TenantIntegrationTransaction } from "@rental-os/platform-server/integration-store";
import type { TenantIntegrationService } from "@rental-os/platform-server/tenant-integration";
import { PaymentConfigurationChoice } from "../payments/contracts";
import { privateConfigurationRevision } from "../payments/configuration";
import type { MerchantVerificationContext } from "./ports";
import type { MerchantVerificationFields } from "./contracts";
import { merchantFail } from "./rules";
const valueText = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const publicValues = (raw: unknown) => {
  const values = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return { appId: valueText(values.appId), merchantId: valueText(values.mchid) };
};
export class MerchantVerificationConfigurations<Native> {
  constructor(
    readonly integration: Pick<TenantIntegrationService, "assertEnabledInTransaction">,
    readonly transaction: (native: Native) => TenantIntegrationTransaction,
    /** 可选独立平台集成只读窄端口；L2/L3 分库宿主可注入远端桥接实现。 */
    readonly reader?: TenantIntegrationReadPort<Native>
  ) {}
  async catalogIn(context: Pick<MerchantVerificationContext<Native>, "native" | "tenantId">) {
    const rows = this.reader
      ? await this.reader.listConfigs(context.native, { tenantId: context.tenantId, capability: "payment" })
      : await listTenantIntegrationConfigs(this.transaction(context.native), { tenantId: context.tenantId, capability: "payment" });
    return rows.filter(row => ["alipay", "wechat_pay", "stripe"].includes(row.provider)).map(row => {
      const provider = row.provider as MerchantVerificationFields["provider"], definition = findTenantIntegrationProvider("payment", provider), values = publicValues(row.settings);
      return PaymentConfigurationChoice.parse({ id: row.id, provider, version: row.updatedAt.toISOString(), enabled: row.enabled,
        liveTested: row.lastTestStatus === "passed" && row.lastTestMode === "live" && Boolean(row.lastTestAt && row.lastTestAt >= row.updatedAt),
        appId: values.appId, merchantId: provider === "wechat_pay" ? values.merchantId : null,
        supportedCurrency: Boolean(definition && paymentProviderSupportsCurrency(definition, "CNY")) });
    });
  }
  async assertCurrentIn(context: Pick<MerchantVerificationContext<Native>, "native" | "tenantId">, value: MerchantVerificationFields) {
    const row = this.reader
      ? await this.reader.findConfig(context.native, { tenantId: context.tenantId, capability: "payment", provider: value.provider })
      : await readTenantIntegrationConfig(this.transaction(context.native), { tenantId: context.tenantId, capability: "payment", provider: value.provider });
    if (!row || row.tenantId !== context.tenantId || row.id !== value.configurationId || row.updatedAt.toISOString() !== value.configurationVersion)
      return merchantFail("revision_conflict", "原支付配置版本已变化，请登记当前公开引用");
    const definition = findTenantIntegrationProvider("payment", value.provider), values = publicValues(row.settings);
    if (!definition || !paymentProviderSupportsCurrency(definition, "CNY") || values.appId !== value.appId
      || value.provider === "wechat_pay" && values.merchantId !== value.merchantId) return merchantFail("state_conflict", "原支付产品、应用或商户与核验对象不符");
    // 人工核验不冒充真实渠道测试；原支付激活/发送仍各自检查 live test 和发送围栏。
    await this.integration.assertEnabledInTransaction(this.transaction(context.native), context.tenantId, "payment", value.provider,
      { requireDefault: false, requireLiveTest: false, configRevision: privateConfigurationRevision(row) });
  }
}
