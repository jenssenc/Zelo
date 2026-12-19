/** 底座integration-payment的业务绑定与结果投影；不持密钥、不复制HTTP/SDK，不把支付成功当银行到账。 */
import type { ProviderPaymentResult } from "@rental-os/platform-server/integration-payment";
import { assertPaymentIntegrationBinding, MAX_EXACT_PROVIDER_CENTS } from "./binding";
export { assertPaymentIntegrationBinding } from "./binding";
import { moneyCents, positiveMoney, settlementConflict } from "../ledger";
import { PaymentIntegrationBindingSchema, PaymentResultFact, type PaymentIntegrationBinding, type PaymentItem, type PaymentOrder } from "./contracts";
/** 宿主只有在原入站验签/查单验证、配置复核及持久入站完成后，才能传入此证据。 */
export interface VerifiedIntegrationPaymentObservation {
  binding: PaymentIntegrationBinding;
  eventId: string;
  occurredAt: string | null;
  evidence: string;
  result: ProviderPaymentResult;
}
export function normalizeIntegrationPaymentResult(order: PaymentOrder, item: PaymentItem, observation: VerifiedIntegrationPaymentObservation):
  { status: "known"; fact: PaymentResultFact } | { status: "unknown"; reason: string } {
  if (!order.dispatchOperationId || !item.integrationBinding) settlementConflict("原子单尚未保存底座支付绑定");
  const binding = assertPaymentIntegrationBinding(order, item, order.dispatchOperationId!, observation.binding);
  if (JSON.stringify(binding) !== JSON.stringify(PaymentIntegrationBindingSchema.parse(item.integrationBinding))) settlementConflict("支付结果不能换配置、原号或商户恢复");
  const result = observation.result, raw = String(result.amount);
  if (!Number.isFinite(result.amount) || !/^(0|[1-9]\d*)(?:\.\d{1,2})?$/.test(raw)) return { status: "unknown", reason: "底座结果金额缺失或精度不受支持，保留原号及占额" };
  const [whole, fraction = ""] = raw.split("."), cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  if (cents > MAX_EXACT_PROVIDER_CENTS || cents !== moneyCents(item.amount)) return { status: "unknown", reason: "原商户子交易金额不符，不能认定付款或释放占额" };
  if (result.paid && result.closed || !result.externalTransactionId || !observation.occurredAt) return { status: "unknown", reason: "原交易终态、外部号或发生时间待核" };
  if (binding.provider === "stripe" && result.paid && result.stripeReceipt?.livemode !== true) return { status: "unknown", reason: "Stripe结果未证明原真实资金模式" };
  return { status: "known", fact: PaymentResultFact.parse({ tenantId: binding.tenantId, orderId: order.id, itemId: item.id,
    dispatchOperationId: binding.dispatchOperationId, channelId: binding.channelId, eventId: observation.eventId, merchantId: binding.merchantId,
    externalReference: result.externalTransactionId, amount: positiveMoney(cents), currency: binding.currency,
    state: result.paid ? "succeeded" : result.closed ? "closed" : "processing", rawState: result.state,
    occurredAt: observation.occurredAt, evidence: observation.evidence, integrationBinding: binding }) };
}
/** 公开运输本身不提供多商户合单、受益分配/回退；MM14不能根据供应商名称提升这组能力。 */
export const INTEGRATION_PAYMENT_TRANSACTION_CAPABILITIES = { combined: false, atomicPayment: true, supportsRefund: true, supportsAllocation: false, supportsReversal: false } as const;
