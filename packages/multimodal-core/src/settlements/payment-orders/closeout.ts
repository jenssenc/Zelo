/** 结单只汇集本合同的原付款子项、受益分配与回退；明细投影保持逐卖方，资金结论仍取原账。 */
import type { SettlementContext } from "../context";
import { MoneyMovementSchema, RefundSchema, type BusinessReference, type Charge, type MoneyMovement } from "../contracts";
import { settlementConflict } from "../ledger";
import type { PaymentAllocationPlan, PaymentOrder } from "./contracts";

export async function paymentCloseoutFacts(context: SettlementContext, business: BusinessReference, charges: Charge[], movements: MoneyMovement[]) {
  const { store, access, enterprise } = context, repository = store.settlements.paymentOrders;
  const orders = new Map<string, PaymentOrder>(), plans = new Map<string, PaymentAllocationPlan>();
  const financialBlockers: string[] = [], facts: unknown[] = [], chargeIds = new Set(charges.map(value => value.id));
  const matches = (value: BusinessReference | null) => value?.kind === business.kind && value.id === business.id;
  // 原预收子单没有费用行；逐费用查询之外仍须核本合同的advance占用。
  for (const chargeId of [null, ...charges.filter(value => value.direction === "receivable").map(value => value.id)])
    for (const order of await repository.debtOrders(enterprise.id, business.id, chargeId)) orders.set(order.id, order);
  for (const order of [...orders.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (order.tenantId !== access.tenantId) settlementConflict("结单付款来源越出租户范围");
    const items = order.items.filter(value => value.enterpriseId === enterprise.id && matches(value.contract.business));
    if (!items.length) continue;
    const itemIds = new Set(items.map(value => value.id));
    const observations = (await repository.observations(order.enterpriseId, order.id)).filter(value => itemIds.has(value.itemId))
      .sort((a, b) => a.id.localeCompare(b.id));
    for (const item of items) {
      if (item.contract.tenantId !== access.tenantId || item.contract.enterpriseId !== enterprise.id) settlementConflict("结单付款子项与原合同主体不符");
      if (!["succeeded", "failed", "closed"].includes(item.state)) financialBlockers.push(`付款子单${item.id}尚未取得确定终态`);
      if (item.state === "succeeded") {
        const movement = item.receiptMovementId ? await store.settlements.movement(enterprise.id, item.receiptMovementId) : undefined;
        if (!item.debtApplied || !item.paymentConfirmedAt || !item.settlementRecordedAt || !movement || movement.tenantId !== access.tenantId
          || movement.enterpriseId !== enterprise.id || movement.kind !== "receipt" || movement.state !== "confirmed"
          || movement.counterpartyId !== item.customerId || movement.currency !== order.currency || movement.amount !== item.amount || !matches(movement.business))
          financialBlockers.push(`付款子单${item.id}已付结果尚未完整关联本方真实收款及债务`);
      }
      if (observations.some(value => value.itemId === item.id && value.outcome === "discrepancy")) financialBlockers.push(`付款子单${item.id}存在待处理的原渠道差异`);
    }
    // 总单修订会随其他合同子项变化；只把本合同的原项和结果纳入指纹。
    facts.push({ orderId: order.id, dispatchOperationId: order.dispatchOperationId, currency: order.currency, items, observations });
  }
  for (const charge of charges.filter(value => value.direction === "payable"))
    for (const plan of await repository.debtPlans(enterprise.id, charge.id)) plans.set(plan.id, plan);
  for (const movement of movements) {
    for (const plan of await repository.movementPlans(enterprise.id, movement.id)) plans.set(plan.id, plan);
    const payout = await repository.payoutPlan(enterprise.id, movement.id); if (payout) plans.set(payout.id, payout);
  }
  for (const plan of [...plans.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    if (plan.tenantId !== access.tenantId || plan.enterpriseId !== enterprise.id) settlementConflict("结单分配来源越出本企业范围");
    const source = await store.settlements.movement(enterprise.id, plan.sourceMovementId);
    const items = plan.items.filter(value => matches(source?.business ?? null) || value.debts.some(debt => chargeIds.has(debt.chargeId)));
    if (!items.length) continue;
    const itemIds = new Set(items.map(value => value.id));
    const reversals = (await repository.planReversals(enterprise.id, plan.id)).filter(value => itemIds.has(value.allocationItemId))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (!source || source.tenantId !== access.tenantId || source.enterpriseId !== enterprise.id || !matches(source.business)
      || source.state !== "confirmed" || source.kind !== "receipt") financialBlockers.push(`受益分配${plan.id}缺少本合同原确认收款依据`);
    for (const item of items) {
      if (!["succeeded", "failed", "cancelled"].includes(item.state)) financialBlockers.push(`受益分配项${item.id}尚未取得确定终态`);
      if (item.state === "succeeded" && (!item.paymentMovementId || !item.externalReference || !item.resultAt || !item.resultEvidence))
        financialBlockers.push(`受益分配项${item.id}缺少原成功资金依据`);
      if (item.state === "succeeded" && item.paymentMovementId) {
        const raw = await store.settlements.movement(enterprise.id, item.paymentMovementId);
        const payout = raw ? MoneyMovementSchema.parse(raw) : undefined;
        if (payout && (payout.id !== item.paymentMovementId || payout.tenantId !== access.tenantId || payout.enterpriseId !== enterprise.id))
          settlementConflict("结单分配原付款越出准确企业或款项");
        // 原成功编号不代替银行账；只核原结果，不按当前余额重算历史分配金额。
        if (!payout || payout.kind !== "payment" || payout.state !== "confirmed" || payout.counterpartyId !== item.counterpartyId
          || payout.currency !== plan.currency || payout.amount !== item.amount || payout.actualPayee !== item.beneficiary.accountName
          || payout.bankReference !== item.externalReference || payout.occurredAt !== item.resultAt
          || !payout.verifiedBy || !payout.verifiedAt || !payout.verificationEvidence)
          financialBlockers.push(`受益分配项${item.id}尚未取得准确原银行付款`);
      }
    }
    for (const reversal of reversals) {
      const item = items.find(value => value.id === reversal.allocationItemId);
      if (!item || reversal.tenantId !== access.tenantId || reversal.enterpriseId !== enterprise.id || reversal.planId !== plan.id
        || reversal.sourceMovementId !== plan.sourceMovementId || reversal.originalPaymentMovementId !== item.paymentMovementId)
        settlementConflict("结单回退与原受益计划归属不符");
      if (!["succeeded", "failed", "cancelled"].includes(reversal.state)) financialBlockers.push(`分配回退${reversal.id}尚未取得确定终态`);
      if (reversal.state === "succeeded") {
        const raw = reversal.refundId ? await store.settlements.refund(enterprise.id, reversal.refundId) : undefined;
        const refund = raw ? RefundSchema.parse(raw) : undefined;
        if (refund && (refund.id !== reversal.refundId || refund.tenantId !== access.tenantId || refund.enterpriseId !== enterprise.id))
          settlementConflict("结单回退原退款越出准确企业或原号");
        if (!refund || refund.state !== "succeeded" || refund.movementId !== reversal.originalPaymentMovementId || refund.amount !== reversal.amount
          || !refund.resultReference || refund.resultReference !== reversal.externalReference || !refund.resultAt || refund.resultAt !== reversal.resultAt
          || !refund.resultEvidence || !refund.resultBy)
          financialBlockers.push(`分配回退${reversal.id}尚未关联准确原成功退款`);
      }
    }
    facts.push({ planId: plan.id, sourceMovementId: plan.sourceMovementId, sourceRevision: plan.sourceRevision, items, reversals });
  }
  return { financialBlockers, facts };
}
