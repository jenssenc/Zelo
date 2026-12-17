/** 原款项与真实债务共同占额；成功分配仅在真实回退成功后释放，不由超时或页面状态释放。 */
import { createHash } from "node:crypto";
import { moneyCents, positiveMoney, requirePositiveAmount, settlementConflict } from "../ledger";
import type { AdjustedReceiptCapacity, AllocationReversal, PaymentAllocationPlan, PaymentOrder } from "./contracts";
export const paymentFingerprint = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function paymentConfirmationFingerprint(order: PaymentOrder) {
  return paymentFingerprint({ id: order.id, projectId: order.projectId, transactionMode: order.transactionMode, payerKey: order.payerKey,
    actualPayer: order.actualPayer, currency: order.currency, amount: order.amount, expiresAt: order.expiresAt, channel: order.channel,
    items: order.items.map(({ state: _state, externalReference: _ref, paymentConfirmedAt: _paid, receiptMovementId: _movement, settlementRecordedAt: _time, debtApplied: _applied, integrationBinding: _binding, manualOutcome: _manual, adjustedReceipt: _adjusted, ...fixed }) => fixed) });
}
/** 新观察按实际核销、其他付款占用及认可范围取上限；无观察字段的旧原收据仍按原口径。 */
export function adjustedReceiptAmount(frozen: bigint, gross: bigint, capacity?: AdjustedReceiptCapacity) {
  let available = capacity ? gross - moneyCents(capacity.allocatedNet) - moneyCents(capacity.otherPaymentHeld) : gross;
  for (const value of [capacity?.statementAvailable, capacity?.uncontestedAvailable])
    if (value != null && moneyCents(value) < available) available = moneyCents(value);
  return available <= 0n ? 0n : available < frozen ? available : frozen;
}
export function receiptLimitedByDispute(frozen: bigint, gross: bigint, capacity?: AdjustedReceiptCapacity) {
  return !!capacity?.disputeFingerprint && capacity.uncontestedAvailable !== null
    && moneyCents(capacity.uncontestedAvailable) < adjustedReceiptAmount(frozen, gross, { ...capacity, uncontestedAvailable: null });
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
    const adjusted = item.adjustedReceipt;
    if (adjusted) {
      const byCharge = new Map(adjusted.lines.map(line => [line.chargeId, line]));
      if (item.state !== "succeeded" || !item.receiptMovementId || !item.settlementRecordedAt || !item.debtApplied
        || adjusted.lines.length !== item.debts.length || byCharge.size !== adjusted.lines.length) settlementConflict("按当前额度核销须关联本方完整原到账及逐项债务");
      const byDispute = adjusted.basis === "uncontested";
      const currentBasis = adjusted.lines.some(line => line.capacity !== undefined);
      if ((currentBasis || byDispute) && adjusted.lines.some(line => line.capacity === undefined)) settlementConflict("按当前额度核销缺少逐笔余额依据");
      let allocated = 0n, hasCredit = false, hasDisputeLimit = false;
      const allocationIds = new Set<string>();
      for (const debt of item.debts) {
        const line = debt.chargeId ? byCharge.get(debt.chargeId) : undefined;
        if (!line) return settlementConflict("按当前额度核销缺少准确原费用");
        const gross = moneyCents(line.confirmedGross), frozen = moneyCents(debt.amount), applied = moneyCents(line.appliedAmount);
        const credited = Boolean(line.creditAdjustmentIds.length);
        if (applied !== adjustedReceiptAmount(frozen, gross, line.capacity) || Boolean(line.allocationId) !== (applied > 0n)
          || line.allocationId && allocationIds.has(line.allocationId)
          || line.capacity && (Boolean(line.capacity.statement) !== (line.capacity.statementAvailable !== null)
            || line.capacity.statement && !debt.statementId
            || byDispute && (Boolean(line.capacity.disputeFingerprint) !== (line.capacity.uncontestedAvailable !== null))
            || !byDispute && line.capacity.disputeFingerprint)
          || (currentBasis ? credited && applied >= frozen || gross < frozen && !credited : credited !== (applied < frozen))
          || new Set(line.creditAdjustmentIds).size !== line.creditAdjustmentIds.length) settlementConflict("本次核销与原债务、调减或认可金额不一致");
        if (line.allocationId) allocationIds.add(line.allocationId);
        hasCredit ||= credited;
        hasDisputeLimit ||= receiptLimitedByDispute(frozen, gross, line.capacity);
        allocated += applied;
      }
      if ((byDispute ? !hasDisputeLimit : !hasCredit) || allocated !== moneyCents(adjusted.allocatedAmount)
        || allocated >= sum || allocated + moneyCents(adjusted.unallocatedAtLink) !== sum)
        settlementConflict("当前核销依据不足或与原到账余款不守恒");
    }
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
export function paymentDebtHeld(orders: PaymentOrder[], enterpriseId: string, businessId: string, chargeId: string | null,
  excludingId?: string, appliesToStatement?: (id: string | null) => boolean) {
  return orders.filter(order => order.id !== excludingId).flatMap(order => order.items)
    .filter(item => item.enterpriseId === enterpriseId && item.contract.business.id === businessId && !item.debtApplied && ["pending", "processing", "succeeded", "unknown"].includes(item.state))
    .flatMap(item => item.debts).filter(line => line.chargeId === chargeId && (!appliesToStatement || appliesToStatement(line.statementId)))
    .reduce((sum, line) => sum + moneyCents(line.amount), 0n);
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
