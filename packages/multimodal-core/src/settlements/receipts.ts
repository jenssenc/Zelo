/** 实际账务原收据扩展；只使用multimodal_operations，不增加支付执行器或独立操作账。 */
import { MultimodalError } from "../contracts";
import { SettlementResultSchema } from "./contracts";
import type { SettlementStoredReceipt } from "./ports";
import { assertBillingSnapshotScope } from "../billing/receipts";
import { assertPaymentTotal } from "./payment-orders/rules";
import { assertClaimChargeIdentity } from "./claim-finance/authority";
import { isNoReceivableCharge, moneyCents } from "./ledger";
import { chargeDueInstant } from "./charge-due";
import { validRetainedFixedTotals } from "./charge-quantity-changes";
export { SettlementReceiptSchema, type SettlementReceipt } from "./receipt-contracts";
export function decodeSettlementResult(raw: unknown, tenantId: string, enterpriseId: string) {
  if (raw === null || raw === undefined) return;
  const result = SettlementResultSchema.parse(raw), records = result.kind === "allocation" ? result.values : [result.value];
  if (records.some(value => value.tenantId !== tenantId || value.enterpriseId !== enterpriseId)) throw new MultimodalError("denied", "账务原结果不属于当前企业范围");
  const deny = () => { throw new MultimodalError("denied", "账务原收据的关联事实范围不符"); };
  const scoped = (value: { tenantId: string; enterpriseId: string }) => { if (value.tenantId !== tenantId || value.enterpriseId !== enterpriseId) deny(); };
  if (result.kind === "charge_due" && chargeDueInstant(result.value.basis) !== result.value.dueAt) deny();
  if (result.kind === "revenue" && result.value.performanceBasis) {
    const basis = result.value.performanceBasis, record = result.value;
    if (basis.chargeId !== record.chargeId || basis.source.id !== record.performanceId
      || Date.parse(record.recognizedAt) < Date.parse(basis.source.completedAt)
      || moneyCents(record.amountNet) > moneyCents(basis.maximumRecognizableNet)) deny();
  }
  if (result.kind === "charge") {
    assertClaimChargeIdentity(result.value);
    if (!validRetainedFixedTotals(result.value)) deny();
    if (result.value.noReceivable && (!isNoReceivableCharge(result.value) || result.adjustment !== null
      || result.evidence !== result.value.noReceivable.evidence)) deny();
    const { contractPricing, source, business, direction, amountAuthority, amounts, amountEvidence, occurredAt } = result.value;
    const revised = contractPricing?.kind === "fixed_total" ? contractPricing.revisedTotal : undefined;
    if (revised && (business.kind !== "transport" || direction !== "receivable" || source.kind !== "order" || source.id !== business.id
      || revised.quantityChange.orderId !== business.id || contractPricing!.lineId !== source.lineId || amountAuthority !== "verified_external"
      || JSON.stringify(revised.amounts) !== JSON.stringify(amounts) || revised.evidence !== amountEvidence
      || Date.parse(revised.confirmedAt) > Date.parse(occurredAt))) deny();
    if (result.adjustment) {
      scoped(result.adjustment);
      const charge = result.value, basis = result.adjustment.recordedBasis;
      if (result.adjustment.chargeId !== charge.id || basis && (basis.chargeRevision !== charge.revision - 1 || basis.tradeId !== charge.tradeId
        || basis.business.id !== charge.business.id || basis.business.kind !== charge.business.kind
        || basis.direction !== charge.direction || basis.counterpartyId !== charge.counterpartyId)) deny();
      if (basis?.quantityChange && (basis.quantityChange.orderId !== charge.business.id || charge.business.kind !== "transport"
        || charge.source.kind !== "order" || charge.source.id !== charge.business.id || charge.direction !== "receivable"
        || basis.basis.kind !== "counterparty_confirmation" || result.adjustment.kind !== "credit")) deny();
    }
    if (result.value.billing.snapshot) assertBillingSnapshotScope(result.value.billing.snapshot, tenantId, enterpriseId);
    const benefits = result.value.benefits;
    if (benefits) {
      scoped(benefits); scoped(benefits.calculation);
      for (const line of benefits.calculation.lines) if (line.snapshot) assertBillingSnapshotScope(line.snapshot, tenantId, enterpriseId);
      for (const coupon of benefits.couponSnapshots) { scoped(coupon); scoped(coupon.rule); if (coupon.ruleId !== coupon.rule.id || coupon.customerId !== benefits.customerId) deny(); }
    }
  }
  if (result.kind === "refund") for (const reverse of result.reversals) {
    scoped(reverse);
    if (result.value.state !== "succeeded" || reverse.kind !== "refund" || reverse.refundId !== result.value.id || reverse.movementId !== result.value.movementId
      || !result.value.allocations.some(line => line.allocationId === reverse.originalId && line.amount === reverse.amount)) deny();
  }
  if (result.kind === "payment_order") assertPaymentTotal(result.value);
  if (result.kind === "payment_item" && (result.value.item.enterpriseId !== enterpriseId || result.value.item.id !== result.value.id
    || result.value.item.contract.tenantId !== tenantId || result.value.item.contract.enterpriseId !== enterpriseId || result.value.item.merchant.enterpriseId !== enterpriseId)) deny();
  return result;
}
export function settlementAuditProjection(receipt: SettlementStoredReceipt) {
  const result = decodeSettlementResult(receipt.settlement, receipt.enterprise.tenantId, receipt.enterprise.id);
  if (!result) return;
  const record = result.kind === "allocation" ? result.values[0] : result.value;
  return { targetType: `multimodal-settlement-${result.kind}`, targetId: record.id, revision: record.revision,
    state: "state" in record ? record.state : result.kind };
}
