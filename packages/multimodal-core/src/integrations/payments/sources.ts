/** PaymentOrderSources四个真实来源；金额/占额/付款状态仍归原付款服务，事务内绝不发送HTTP。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { PaymentChannel, PaymentMerchant, type PaymentOrder } from "../../settlements/payment-orders/contracts";
import type { PaymentOrderSources } from "../../settlements/payment-orders/ports";
import { assertPaymentIntegrationBinding, MAX_EXACT_PROVIDER_CENTS } from "../../settlements/payment-orders/binding";
import { moneyCents, positiveMoney } from "../../settlements/ledger";
import { PaymentDispatchReference, type MerchantBinding } from "./contracts";
import type { OriginalPayment, PaymentIntegrationContext, SettlementPaymentContext } from "./ports";
import type { MultimodalPaymentIntegrationService } from "./service";
import { bindingIdFromChannel, channelId, fail } from "./rules";
export function assertOriginalPayment<Native>(context: PaymentIntegrationContext<Native>, original: OriginalPayment) {
  const { order, item } = original, reference = PaymentDispatchReference.parse(original.reference);
  if (order.tenantId !== context.tenantId || reference.tenantId !== context.tenantId || reference.ownerEnterpriseId !== order.enterpriseId || reference.orderId !== order.id
    || reference.itemId !== item.id || reference.enterpriseId !== item.enterpriseId || reference.dispatchOperationId !== order.dispatchOperationId
    || !order.items.some(candidate => candidate.id === item.id && requestFingerprint(candidate) === requestFingerprint(item)) || !item.integrationBinding) fail("denied", "原付款单、子单、操作和商户绑定不符");
  const binding = assertPaymentIntegrationBinding(order, item, reference.dispatchOperationId, reference.binding);
  if (requestFingerprint(binding) !== requestFingerprint(item.integrationBinding)) fail("state_conflict", "原子单绑定不可替换");
  return reference;
}
export async function paymentOriginalFromOrderIn<Native>(context: PaymentIntegrationContext<Native>, order: PaymentOrder, itemId: string): Promise<OriginalPayment> {
  const item = order.items.find(item => item.id === itemId);
  if (!item?.integrationBinding) return fail("not_found", "原子单没有持久支付绑定");
  const source = /^binding:([0-9a-f-]{36}):(\d+)$/.exec(item.merchant.sourceVersion);
  if (!source) return fail("state_conflict", "原商户版本来源缺失");
  const historical = await context.store.paymentIntegrations.version(source[1], Number(source[2]));
  if (!historical || historical.tenantId !== context.tenantId || historical.enterpriseId !== item.enterpriseId || channelId(historical) !== item.integrationBinding.channelId
    || historical.configurationId !== item.integrationBinding.configurationId || historical.configurationVersion !== item.integrationBinding.configurationVersion
    || historical.merchantId !== item.integrationBinding.merchantId) return fail("state_conflict", "原商户历史绑定不符");
  const reference = PaymentDispatchReference.parse({ tenantId: context.tenantId, enterpriseId: item.enterpriseId, ownerEnterpriseId: order.enterpriseId,
    orderId: order.id, itemId, dispatchOperationId: order.dispatchOperationId, bindingId: historical.id, bindingRevision: historical.revision, binding: item.integrationBinding });
  const original = { order, item, reference }; assertOriginalPayment(context, original); return original;
}
/** 已验配置所属tenant内按真实商户原号查原财务索引；无跨租户搜索、名称猜测或新支付账。 */
export async function findPaymentOriginalForProviderIn<Native>(context: PaymentIntegrationContext<Native>, configurationId: string, merchantOrderNo: string) {
  if (!/^[a-f0-9]{32}$/.test(merchantOrderNo)) return undefined;
  const itemId = `${merchantOrderNo.slice(0, 8)}-${merchantOrderNo.slice(8, 12)}-${merchantOrderNo.slice(12, 16)}-${merchantOrderNo.slice(16, 20)}-${merchantOrderNo.slice(20)}`;
  let found: OriginalPayment | undefined;
  for (const binding of await context.store.paymentIntegrations.configurationBindings(configurationId)) {
    const order = await context.store.settlements.paymentOrders.itemOrder(binding.enterpriseId, itemId); if (!order) continue;
    const original = await paymentOriginalFromOrderIn(context, order, itemId);
    if (original.reference.bindingId !== binding.id || original.reference.binding.configurationId !== configurationId || original.reference.binding.merchantOrderNo !== merchantOrderNo) continue;
    if (found) fail("state_conflict", "原配置和商户号存在多个付款映射"); found = original;
  }
  return found;
}
export function createPaymentOrderIntegrationSources<Native>(service: MultimodalPaymentIntegrationService<Native>, bridge: SettlementPaymentContext<Native>):
  Pick<PaymentOrderSources, "integrationBinding" | "merchant" | "channel" | "result"> {
  const current = async (context: PaymentIntegrationContext<Native>, enterpriseId: string, accountId: string, selectedChannel: string) => {
    const id = bindingIdFromChannel(selectedChannel); if (!id) return undefined;
    const binding = await context.store.paymentIntegrations.binding(id);
    if (!binding || binding.state !== "active" || binding.tenantId !== context.tenantId || binding.enterpriseId !== enterpriseId || binding.accountId !== accountId) return undefined;
    const verified = await service.verifiedIn(context, binding); await service.configurations.currentIn(context, binding);
    if (requestFingerprint(binding.verification) !== requestFingerprint(verified.verification)) return undefined;
    return { binding, ...verified };
  };
  const merchant = (value: NonNullable<Awaited<ReturnType<typeof current>>>) => PaymentMerchant.parse({ enterpriseId: value.binding.enterpriseId,
    legalName: value.enterprise.legalName, account: { id: value.account.id, revision: value.account.revision, accountName: value.account.accountName, bankName: value.account.bankName, accountNumber: value.account.accountNumber },
    merchantId: value.binding.merchantId, channelId: channelId(value.binding), sourceVersion: `binding:${value.binding.id}:${value.binding.revision}`, authorization: value.binding.verification!.reference });
  const channel = (binding: MerchantBinding) => {
    const allowed = moneyCents(binding.verification!.maximumAmount), maximum = allowed < MAX_EXACT_PROVIDER_CENTS ? allowed : MAX_EXACT_PROVIDER_CENTS;
    if (maximum <= 0n) return undefined;
    return PaymentChannel.parse({ id: channelId(binding), version: `${binding.revision}:${binding.configurationVersion}`, combined: false, atomicPayment: true,
      supportsRefund: false, supportsAllocation: false, supportsReversal: false, maximumItems: 1, maximumAmount: positiveMoney(maximum), authorization: binding.verification!.reference });
  };
  return {
    async merchant(store, access, enterpriseId, accountId, selectedChannel) {
      const context = bridge.contextIn(store, access); if (context.tenantId !== access.tenantId) fail("denied", "原财务事务租户不符");
      const value = await current(context, enterpriseId, accountId, selectedChannel); return value && merchant(value);
    },
    async channel(store, access, selectedChannel, merchants) {
      if (merchants.length !== 1) return undefined;
      const context = bridge.contextIn(store, access), item = merchants[0], value = await current(context, item.enterpriseId, item.account.id, selectedChannel);
      if (!value || requestFingerprint(item) !== requestFingerprint(merchant(value)) || (await service.readiness(context, value.binding)).state !== "ready") return undefined;
      return channel(value.binding);
    },
    async integrationBinding(store, access, order, item, dispatchOperationId) {
      const context = bridge.contextIn(store, access);
      if (context.tenantId !== access.tenantId || order.tenantId !== context.tenantId || order.items.length !== 1 || !order.channel || order.state !== "pending" || !order.confirmation) return undefined;
      const value = await current(context, item.enterpriseId, item.merchant.account.id, order.channel.id);
      if (!value || (await service.readiness(context, value.binding)).state !== "ready" || requestFingerprint(item.merchant) !== requestFingerprint(merchant(value))
        || requestFingerprint(order.channel) !== requestFingerprint(channel(value.binding))) return undefined;
      return assertPaymentIntegrationBinding(order, item, dispatchOperationId, { tenantId: context.tenantId, enterpriseId: item.enterpriseId, orderId: order.id, itemId: item.id,
        dispatchOperationId, provider: value.binding.provider, configurationId: value.binding.configurationId, configurationVersion: value.binding.configurationVersion,
        channelId: order.channel.id, merchantId: value.binding.merchantId, merchantOrderNo: item.id.replace(/-/g, ""), amount: item.amount, currency: order.currency });
    },
    async result(store, access, order, resultReference) {
      const context = bridge.contextIn(store, access), saved = await context.store.paymentIntegrations.evidence(resultReference);
      if (!saved?.fact || saved.tenantId !== access.tenantId || saved.tenantId !== context.tenantId || saved.ownerEnterpriseId !== order.enterpriseId
        || saved.binding.orderId !== order.id || saved.binding.dispatchOperationId !== order.dispatchOperationId) return undefined;
      const original = await paymentOriginalFromOrderIn(context, order, saved.binding.itemId);
      if (requestFingerprint(original.reference.binding) !== requestFingerprint(saved.binding) || original.reference.bindingId !== saved.bindingId || original.reference.bindingRevision !== saved.bindingRevision) return undefined;
      return saved.fact;
    }
  };
}
