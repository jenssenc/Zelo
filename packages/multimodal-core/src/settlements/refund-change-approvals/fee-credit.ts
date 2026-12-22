/** 多笔真实收付共用原费用调减余额。只读核销和退款，不产生批准、退款或红票。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { z } from "zod";
import { ChargeAdjustmentSchema, MoneyMovementSchema, RefundSchema, SettlementAllocationSchema, type Charge, type Refund } from "../contracts";
import type { SettlementContext } from "../context";
import { allocationRefundHeld, allocationRemaining, chargeAmounts, moneyCents, netAllocated, positiveMoney, settlementConflict } from "../ledger";
import { changeRefundRemaining } from "../refund-applications/change-basis";
import type { FeeCreditRefundOption, RefundChangeApproval } from "./contracts";

type Approvals = (movementId: string) => Promise<RefundChangeApproval[]>;

export async function originalFeeCreditsIn(context: SettlementContext, charge: Charge) {
  const adjustments = (await context.store.settlements.adjustments(context.enterprise.id, charge.id)).map(value => ChargeAdjustmentSchema.parse(value));
  if (new Set(adjustments.map(row => row.id)).size !== adjustments.length || adjustments.some(row => row.tenantId !== charge.tenantId
    || row.enterpriseId !== charge.enterpriseId || row.chargeId !== charge.id || row.recordedBasis && (row.recordedBasis.tradeId !== charge.tradeId
      || row.recordedBasis.direction !== charge.direction || row.recordedBasis.counterpartyId !== charge.counterpartyId
      || row.recordedBasis.business.kind !== charge.business.kind || row.recordedBasis.business.id !== charge.business.id)))
    return settlementConflict("原费用调减来源不完整或归属不符");
  const credits = adjustments.filter(row => row.kind === "credit" && moneyCents(row.amounts.gross) > 0n);
  return { adjustments, credits };
}

export async function feeCreditLedgerIn(context: SettlementContext, charge: Charge, approvalsIn?: Approvals) {
  if (charge.state !== "confirmed" || charge.source.kind === "claim" || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id)
    return settlementConflict("只核本企业已确认普通费用的调减及多收付款项");
  const { adjustments, credits } = await originalFeeCreditsIn(context, charge);
  if (!credits.length) return null;
  const repository = context.store.settlements, enterpriseId = context.enterprise.id;
  const allocations = (await repository.allocations(enterpriseId, { chargeId: charge.id })).map(value => SettlementAllocationSchema.parse(value));
  if (allocations.some(row => row.tenantId !== charge.tenantId || row.enterpriseId !== enterpriseId || row.chargeId !== charge.id))
    return settlementConflict("原费用不能消费其他费用或企业的核销");
  const net = netAllocated(allocations), original = new Map(allocations.filter(row => row.kind === "allocate").map(row => [row.id, row]));
  const refundIds = new Set<string>(), approvalIds = new Set<string>(), matchedReversals = new Set<string>(), facts = [], refunds: Refund[] = [];
  const reversalsByRefund = new Map<string, typeof allocations>();
  for (const row of allocations) if (row.kind === "refund" && row.refundId) {
    const saved = reversalsByRefund.get(row.refundId) ?? [];
    saved.push(row); reversalsByRefund.set(row.refundId, saved);
  }
  const booked = new Map<string, bigint>(); let promises = 0n, held = 0n;
  for (const id of [...new Set([...original.values()].map(row => row.movementId))].sort()) {
    const raw = await repository.movement(enterpriseId, id);
    if (!raw) return settlementConflict("原核销缺少实际收付款");
    const movement = MoneyMovementSchema.parse(raw);
    if (movement.id !== id || movement.tenantId !== charge.tenantId || movement.enterpriseId !== enterpriseId || movement.state !== "confirmed"
      || movement.kind !== (charge.direction === "receivable" ? "receipt" : "payment") || movement.counterpartyId !== charge.counterpartyId
      || movement.currency !== charge.currency || movement.claim || movement.business &&
        (movement.business.id !== charge.business.id || movement.business.kind !== charge.business.kind))
      return settlementConflict("多收付款项与原费用及往来主体不一致");
    const entries = (await repository.movementRefunds(enterpriseId, id)).map(value => RefundSchema.parse(value));
    for (const value of entries) {
      const lines = value.allocations.filter(line => original.has(line.allocationId));
      if (refundIds.has(value.id) || value.tenantId !== charge.tenantId || value.enterpriseId !== enterpriseId || value.movementId !== id
        || new Set(lines.map(line => line.allocationId)).size !== lines.length || lines.some(line => original.get(line.allocationId)?.movementId !== id))
        return settlementConflict("原费用退款占用重复或偏离原核销");
      const reversals = reversalsByRefund.get(value.id) ?? [];
      if (value.state === "succeeded") {
        if (lines.length !== reversals.length || lines.some(line => reversals.filter(row => row.originalId === line.allocationId && row.amount === line.amount).length !== 1))
          return settlementConflict("原费用成功退款缺少唯一准确的反向核销");
        for (const row of reversals) matchedReversals.add(row.id);
      } else if (reversals.length) return settlementConflict("尚未成功的原退款不能冲减费用净核销");
      refundIds.add(value.id); refunds.push(value);
    }
    const approvals = (await approvalsIn?.(id) ?? []).filter(value => value.chargeId === charge.id);
    for (const value of approvals) {
      const owner = "customerId" in value ? value.customerId : value.supplierId;
      if (approvalIds.has(value.id) || value.tenantId !== charge.tenantId || value.enterpriseId !== enterpriseId || value.movementId !== id
        || ("customerId" in value) !== (charge.direction === "receivable") || owner !== charge.counterpartyId || value.account.id !== movement.accountId
        || original.get(value.allocationId)?.movementId !== id
        || !(value.business.kind === charge.business.kind && value.business.id === charge.business.id))
        return settlementConflict("原费用退款核准重复或偏离原主体及核销");
      approvalIds.add(value.id);
      promises += moneyCents(changeRefundRemaining({ sourceId: value.id, maximumRefundAmountForMovement: value.maximumAmount }, entries));
      if (value.creditAdjustmentId) {
        const credit = credits.find(item => item.id === value.creditAdjustmentId);
        if (!credit) return settlementConflict("原退款核准缺少其关联的费用调减");
        const total = (booked.get(credit.id) ?? 0n) + moneyCents(value.maximumAmount);
        if (total > moneyCents(credit.amounts.gross)) return settlementConflict("同一原调减的退款核准已超过原调减额");
        booked.set(credit.id, total);
      }
    }
    if (approvalsIn) facts.push({ movement, refunds: entries, approvals });
  }
  if (allocations.some(row => row.kind === "refund" && !matchedReversals.has(row.id))) return settlementConflict("原反向核销缺少实际成功退款");
  for (const value of original.values()) {
    const current = allocationRefundHeld(value.id, refunds);
    if (current > allocationRemaining(value, allocations)) return settlementConflict("原在途退款超过该费用的实际核销余量");
    held += current;
  }
  // 成功退款已在原反向核销中冲减；此处只单扣未终结的占额。
  const available = net - moneyCents(chargeAmounts(charge, adjustments).gross) - held;
  return { credits, available: available > 0n ? available : 0n, promises, booked,
    source: approvalsIn ? requestFingerprint({ charge, adjustments, allocations, facts }) : null };
}

export function feeCreditRefundOptions(ledger: Awaited<ReturnType<typeof feeCreditLedgerIn>>, maximum: bigint, localFingerprint: string) {
  const options: z.infer<typeof FeeCreditRefundOption>[] = [];
  if (!ledger) return options;
  const fromCharge = ledger.available - ledger.promises, available = fromCharge < maximum ? fromCharge : maximum;
  if (available <= 0n) return options;
  for (const credit of ledger.credits) {
    const remainder = moneyCents(credit.amounts.gross) - (ledger.booked.get(credit.id) ?? 0n), allowed = available < remainder ? available : remainder;
    if (allowed <= 0n) continue;
    const maximumAmount = positiveMoney(allowed);
    options.push({ adjustmentId: credit.id, confirmedGross: credit.amounts.gross, occurredAt: credit.occurredAt, reason: credit.reason, maximumAmount,
      sourceFingerprint: requestFingerprint({ localFingerprint, credit, maximumAmount, ledger: ledger.source }) });
  }
  return options;
}
