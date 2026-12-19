/** 合同逐行约定与财务留存依据。价格性质由原合同明示，不能从费率算式推断。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { BillingCalculationLine, BillingDecimal, BillingEvidence, BillingTotals } from "./contracts";
import { MeasuredBenefitAllocation } from "../benefits/measured-allocation-contracts";
import { ContractAdjustmentResultReference, type OrderContractAdjustment } from "../orders/contract-adjustment-contracts";
import { compare, decimal } from "./decimal";

const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const datedTerms = { dueAt: z.string().datetime(), evidence: BillingEvidence };
export const ContractLinePricing = z.discriminatedUnion("kind", [
  z.object({ ...datedTerms, kind: z.literal("fixed_total"), quantityReduction: z.enum(["keep_original_total", "review_price"]) }).strict(),
  z.object({ ...datedTerms, kind: z.literal("measured"), basis: z.literal("first_receipt_net_weight") }).strict(),
  z.object({ kind: z.literal("reference_estimate"), evidence: BillingEvidence, unresolved: BillingEvidence,
    responsibleParty: z.string().trim().min(1).max(160), formalQuoteDueAt: z.string().datetime() }).strict()
]);
export type ContractLinePricing = z.infer<typeof ContractLinePricing>;

export const FixedTotalQuantityChange = ContractAdjustmentResultReference.extend({ operationId: Id }).strict();
const approvalText = z.string().trim().min(1).max(160);
/** 财务登记双方确认的最终价税总额，含已适用优惠；数量变更只提供关联来源。 */
export const RevisedFixedTotal = z.object({ quantityChange: FixedTotalQuantityChange, amounts: BillingTotals, reference: approvalText,
  sellerConfirmedBy: approvalText, buyerConfirmedBy: approvalText, confirmedAt: z.string().datetime(), evidence: BillingEvidence }).strict();
export type RevisedFixedTotal = z.infer<typeof RevisedFixedTotal>;

export function isZeroFixedTotal(value: RevisedFixedTotal | undefined) {
  const amounts = value?.amounts;
  return amounts?.net === "0.00" && amounts.tax === "0.00" && amounts.gross === "0.00";
}

/** 已核定无应收的旧结果只能由另一次实际双方核价重开，原确认时间和引用不能复用。 */
export function isNewFixedTotalApproval(previous: RevisedFixedTotal, next: RevisedFixedTotal) {
  const before = previous.quantityChange, after = next.quantityChange;
  return before.orderId === after.orderId && (after.orderRevision > before.orderRevision
    || after.orderRevision === before.orderRevision && after.adjustmentId === before.adjustmentId)
    && next.reference !== previous.reference && Date.parse(next.confirmedAt) > Date.parse(previous.confirmedAt);
}

export function contractFeeReductions(adjustments: readonly OrderContractAdjustment[], demandLineIds: Iterable<string>) {
  const scope = new Set(demandLineIds);
  return adjustments.filter(change => change.lines.some(line => scope.has(line.lineId) && compare(decimal(line.quantity), decimal(line.previousQuantity)) < 0));
}
export function fixedTotalQuantityChange(change: OrderContractAdjustment): z.infer<typeof FixedTotalQuantityChange> {
  return FixedTotalQuantityChange.parse({ orderId: change.orderId, orderRevision: change.resultOrderRevision,
    adjustmentId: change.id, requestId: change.requestId, requestRevision: change.requestRevision, agreementHash: change.agreementHash,
    operationId: change.operationId, ...(change.releasedShare ? { releasedShare: change.releasedShare } : {}) });
}

const quoteLine = { quoteId: Id, quoteVersion: Revision, quoteRevision: Revision, lineId: BillingCalculationLine.shape.lineId };
const basis = { ...quoteLine, termsEvidence: BillingEvidence, originalAmounts: BillingTotals };
export const ContractChargePricing = z.discriminatedUnion("kind", [
  z.object({ ...basis, kind: z.literal("fixed_total"), revisedTotal: RevisedFixedTotal.optional() }).strict(),
  z.object({ ...basis, kind: z.literal("measured"), basis: z.literal("first_receipt_net_weight"), projectId: Id.nullable(),
    declaredTonnes: BillingDecimal, effectiveTonnes: BillingDecimal, actualTonnes: BillingDecimal,
    receipts: z.array(z.object({ movementId: Id, revision: Revision, cargoLineId: Id,
      net: BillingDecimal, unit: z.enum(["kg", "tonne"]), measuredAt: z.string().datetime(),
      reference: z.string().trim().min(1).max(160) }).strict()).min(1).max(1000),
    adjustments: z.array(z.object({ adjustmentId: Id, orderRevision: Revision }).strict()).max(200),
    benefits: MeasuredBenefitAllocation.optional() }).strict()
]);
export type ContractChargePricing = z.infer<typeof ContractChargePricing>;
