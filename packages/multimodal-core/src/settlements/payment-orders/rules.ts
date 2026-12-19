/** 原款项与真实债务共同占额；成功分配仅在真实回退成功后释放，不由超时或页面状态释放。 */
import { createHash } from "node:crypto";
import { moneyCents, positiveMoney, requirePositiveAmount, settlementConflict } from "../ledger";
import type { AllocationReversal, PaymentAllocationPlan, PaymentOrder } from "./contracts";
export const paymentFingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function paymentConfirmationFingerprint(order: PaymentOrder) {
  return paymentFingerprint({ id: order.id, projectId: order.projectId, transactionMode: order.transactionMode, payerKey: order.payerKey,
    actualPayer: order.actualPayer, currency: order.currency, amount: order.amount, expiresAt: order.expiresAt, channel: order.channel,
    items: order.items.map(({ state: _state, externalReference: _ref, paymentConfirmedAt: _paid, receiptMovementId: _movement, settlementRecordedAt: _time, debtApplied: _applied, integrationBinding: _binding, manualOutcome: _manual, ...fixed }) => fixed) });
}
export function assertPaymentTotal(order: PaymentOrder) {
  if (new Set(order.items.map(item => item.id)).size !== order.items.length) settlementConflict("商户子单不能重复");
  if (order.transactionMode === "SINGLE_LEAD" && new Set(order.items.map(item => item.enterpriseId)).size !== 1) settlementConflict("单主承运付款只能清偿该真实卖方，供应商走原应付分配");
  if (order.transactionMode === "MULTI_DIRECT" && order.projectId === null) settlementConflict("多直接合同付款须有当前共同项目依据");
  let total = 0n; const debts = new Set<string>();
  for (const item of order.items) {
    requirePositiveAmount(item.amount);
    const sum = item.debts.reduce((amount, line) => { requirePositiveAmount(line.amount); return amount + moneyCents(line.amount); }, 0n);
    if (sum !== moneyCents(item.amount) || item.contract.enterpriseId !== item.enterpriseId || item.contract.customerId !== item.customerId
      || item.merchant.enterpriseId !== item.enterpriseId || item.contract.tenantId !== order.tenantId || item.contract.payerKey !== order.payerKey
      || item.contract.projectId !== order.projectId || item.contract.transactionMode !== order.transactionMode) settlementConflict("子单金额、客户、商户或合同模式不符");
    if (new Set(item.debts.map(line => line.chargeId ?? "advance")).size !== item.debts.length) settlementConflict("同一子单债务不能重复");
    if (item.debts.some(line => line.chargeId === null) && item.debts.length !== 1) settlementConflict("合同预收与实际费用须分开子单");
    for (const line of item.debts) {
      const key = `${item.enterpriseId}:${item.contract.business.kind}:${item.contract.business.id}:${line.chargeId ?? "advance"}`;
      if (debts.has(key)) settlementConflict("同一次付款不能在不同子单重复占用同一债务"); debts.add(key);
    }
    total += sum;
  }
  if (total !== moneyCents(order.amount)) settlementConflict("付款总额必须等于原商户子额之和");
}
export function paymentOrderState(order: PaymentOrder): PaymentOrder["state"] {
  const states = order.items.map(item => item.state);
  if (states.every(state => state === "succeeded")) return "succeeded";
  if (states.every(state => state === "failed")) return "failed";
  if (states.every(state => state === "closed" || state === "failed")) return "closed";
  if (states.includes("unknown")) return "unknown";
  if (states.some(state => state === "succeeded" || state === "processing")) return "processing";
  return order.state;
}
export function paymentDebtHeld(orders: PaymentOrder[], enterpriseId: string, businessId: string, chargeId: string | null, excludingId?: string) {
  return orders.filter(order => order.id !== excludingId).flatMap(order => order.items)
    .filter(item => item.enterpriseId === enterpriseId && item.contract.business.id === businessId && !item.debtApplied && ["pending", "processing", "succeeded", "unknown"].includes(item.state))
    .flatMap(item => item.debts).filter(line => line.chargeId === chargeId).reduce((sum, line) => sum + moneyCents(line.amount), 0n);
}
export function allocationDebtHeld(plans: PaymentAllocationPlan[], chargeId: string, excludingPlanId?: string) {
  return plans.filter(plan => plan.id !== excludingPlanId).flatMap(plan => plan.items)
    .filter(item => !["succeeded", "failed", "cancelled"].includes(item.state)).flatMap(item => item.debts).filter(debt => debt.chargeId === chargeId)
    .reduce((sum, debt) => sum + moneyCents(debt.amount), 0n);
}
export function allocationHeld(plans: PaymentAllocationPlan[], reversals: AllocationReversal[]) {
  let used = 0n;
  for (const plan of plans) for (const item of plan.items) {
    const returned = reversals.filter(value => value.planId === plan.id && value.allocationItemId === item.id && value.state === "succeeded")
      .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
    if (returned && item.state !== "succeeded" || returned > moneyCents(item.amount)) settlementConflict("回退不能超过原真实成功分配");
    if (!["failed", "cancelled"].includes(item.state)) used += moneyCents(item.amount) - returned;
  }
  return used;
}
export function allocationReversible(item: PaymentAllocationPlan["items"][number], reversals: AllocationReversal[]) {
  const used = reversals.filter(value => value.allocationItemId === item.id && !["failed", "cancelled"].includes(value.state)).reduce((sum, value) => sum + moneyCents(value.amount), 0n);
  return positiveMoney(moneyCents(item.amount) - used);
}
