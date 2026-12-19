/** 原付款绑定纯业务校验；仅消费公共产品合同，不引入服务端运输或密钥实现。 */
import { findTenantIntegrationProvider, paymentProviderSupportsCurrency } from "@rental-os/platform-contracts/tenant-integrations";
import { moneyCents, settlementConflict } from "../ledger";
import { PaymentIntegrationBindingSchema, type PaymentIntegrationBinding, type PaymentItem, type PaymentOrder } from "./contracts";
// 公共运输amount目前是Number；2^46元起二进制相邻值间隔超过一分，不能再可靠区分原金额。
export const MAX_EXACT_PROVIDER_CENTS = (2n ** 46n) * 100n - 1n;
export function assertPaymentIntegrationBinding(order: PaymentOrder, item: PaymentItem, dispatchOperationId: string, raw: unknown): PaymentIntegrationBinding {
  const value = PaymentIntegrationBindingSchema.parse(raw);
  const provider = findTenantIntegrationProvider("payment", value.provider);
  if (!provider || !paymentProviderSupportsCurrency(provider, value.currency)) settlementConflict("底座原支付产品未支持该结算币种");
  if (!order.channel || value.tenantId !== order.tenantId || value.enterpriseId !== item.enterpriseId || value.orderId !== order.id || value.itemId !== item.id
    || value.dispatchOperationId !== dispatchOperationId || value.channelId !== order.channel.id || value.merchantId !== item.merchant.merchantId
    || value.merchantOrderNo !== item.id.replace(/-/g, "") || value.amount !== item.amount || value.currency !== order.currency) settlementConflict("底座支付配置与原企业商户、子单或金额不符");
  // 公共运输以安全整数分或十进制金额出站；超出精度边界不能用Number近似。
  if (moneyCents(value.amount) > MAX_EXACT_PROVIDER_CENTS) settlementConflict("原付款金额超过底座支付可精确区分一分的范围");
  return value;
}
