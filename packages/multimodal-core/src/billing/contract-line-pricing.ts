/** 合同逐行约定与财务留存依据。价格性质由原合同明示，不能从费率算式推断。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import { BillingCalculationLine, BillingDecimal, BillingEvidence, BillingTotals } from "./contracts";
import { MeasuredBenefitAllocation } from "../benefits/measured-allocation-contracts";

const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const datedTerms = { dueAt: z.string().datetime(), evidence: BillingEvidence };
export const ContractLinePricing = z.discriminatedUnion("kind", [
  z.object({ ...datedTerms, kind: z.literal("fixed_total"), quantityReduction: z.enum(["keep_original_total", "review_price"]) }).strict(),
  z.object({ ...datedTerms, kind: z.literal("measured"), basis: z.literal("first_receipt_net_weight") }).strict(),
  z.object({ kind: z.literal("reference_estimate"), evidence: BillingEvidence, unresolved: BillingEvidence,
    responsibleParty: z.string().trim().min(1).max(160), formalQuoteDueAt: z.string().datetime() }).strict()
]);
export type ContractLinePricing = z.infer<typeof ContractLinePricing>;

const quoteLine = { quoteId: Id, quoteVersion: Revision, quoteRevision: Revision, lineId: BillingCalculationLine.shape.lineId };
const basis = { ...quoteLine, termsEvidence: BillingEvidence, originalAmounts: BillingTotals };
export const ContractChargePricing = z.discriminatedUnion("kind", [
  z.object({ ...basis, kind: z.literal("fixed_total") }).strict(),
  z.object({ ...basis, kind: z.literal("measured"), basis: z.literal("first_receipt_net_weight"), projectId: Id.nullable(),
    declaredTonnes: BillingDecimal, effectiveTonnes: BillingDecimal, actualTonnes: BillingDecimal,
    receipts: z.array(z.object({ movementId: Id, revision: Revision, cargoLineId: Id,
      net: BillingDecimal, unit: z.enum(["kg", "tonne"]), measuredAt: z.string().datetime(),
      reference: z.string().trim().min(1).max(160) }).strict()).min(1).max(1000),
    adjustments: z.array(z.object({ adjustmentId: Id, orderRevision: Revision }).strict()).max(200),
    benefits: MeasuredBenefitAllocation.optional() }).strict()
]);
export type ContractChargePricing = z.infer<typeof ContractChargePricing>;
