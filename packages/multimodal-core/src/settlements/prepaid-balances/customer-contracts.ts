/** 客户只看本方余款、双边确认与可用用途；不投影内部义务范围、原财务人员或银行核实全文。 */
import { z } from "zod";
import { BillingMoney } from "../../billing/contracts";
import { PrepaidAction, PrepaidAssessment, PrepaidBalance, PrepaidCarryover, PrepaidConfirmation, PrepaidReceipt, PrepaidUse,
  type PrepaidAssessment as Assessment, type PrepaidCarryover as Carryover, type PrepaidReceipt as Receipt } from "./contracts";

const confirmation = PrepaidConfirmation.pick({ at: true, evidence: true }).nullable();
export const CustomerPrepaidRecord = PrepaidCarryover.pick({ id: true, enterpriseId: true, customerId: true, revision: true,
  state: true, proposalFingerprint: true, carriedAt: true, createdAt: true, updatedAt: true }).extend({
  business: PrepaidAssessment.shape.business, movementId: PrepaidAssessment.shape.movementId,
  amount: BillingMoney, unallocatedAmount: BillingMoney, finalGross: BillingMoney, sourceFingerprint: PrepaidAssessment.shape.sourceFingerprint,
  sourceUpdatedAt: z.string().datetime(), customerConfirmation: confirmation, sellerConfirmation: confirmation,
  uses: z.array(PrepaidUse.pick({ allocationId: true, chargeId: true, business: true, amount: true, at: true }))
}).strict();
export type CustomerPrepaidRecord = z.infer<typeof CustomerPrepaidRecord>;
export const CustomerPrepaidView = z.object({ record: CustomerPrepaidRecord, balance: PrepaidBalance.nullable(), sourceChanged: z.boolean().nullable() }).strict();
export const CustomerPrepaidAssessment = PrepaidAssessment.omit({ finalBasis: true }).extend({ finalGross: BillingMoney.nullable(), refundReady: z.boolean() }).strict();
export type CustomerPrepaidAssessment = z.infer<typeof CustomerPrepaidAssessment>;
export const CustomerPrepaidReceipt = PrepaidReceipt.extend({ prepaid: PrepaidReceipt.shape.prepaid.extend({ record: CustomerPrepaidRecord }) }).strict();
export type CustomerPrepaidReceipt = z.infer<typeof CustomerPrepaidReceipt>;
export const CustomerPrepaidLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CustomerPrepaidReceipt }).strict()]);
export const CustomerPrepaidPage = z.object({ rows: z.array(CustomerPrepaidRecord), total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
export const CustomerPrepaidHistory = z.array(z.object({ revision: CustomerPrepaidRecord.shape.revision, action: PrepaidAction,
  evidence: z.string().min(1).max(2000), at: z.string().datetime(), record: CustomerPrepaidRecord }).strict());
export function customerPrepaidRecord(input: Carryover): CustomerPrepaidRecord {
  const value = PrepaidCarryover.parse(input), shared = (source: Carryover["customerConfirmation"]) => source ? { at: source.at, evidence: source.evidence } : null;
  return CustomerPrepaidRecord.parse({ id: value.id, enterpriseId: value.enterpriseId, customerId: value.customerId, revision: value.revision,
    state: value.state, proposalFingerprint: value.proposalFingerprint, carriedAt: value.carriedAt, createdAt: value.createdAt, updatedAt: value.updatedAt,
    business: value.plan.business, movementId: value.plan.movementId, amount: value.plan.amount, unallocatedAmount: value.plan.unallocatedAmount,
    finalGross: value.plan.finalBasis.finalGross, sourceFingerprint: value.plan.sourceFingerprint, sourceUpdatedAt: value.plan.sourceUpdatedAt,
    customerConfirmation: shared(value.customerConfirmation), sellerConfirmation: shared(value.sellerConfirmation),
    uses: value.uses.map(use => ({ allocationId: use.allocationId, chargeId: use.chargeId, business: use.business, amount: use.amount, at: use.at })) });
}
export function customerPrepaidAssessment(input: Assessment): CustomerPrepaidAssessment {
  const { finalBasis, ...value } = PrepaidAssessment.parse(input);
  return CustomerPrepaidAssessment.parse({ ...value, finalGross: finalBasis?.complete ? finalBasis.finalGross : null,
    refundReady: value.status === "ready" && !!finalBasis?.complete && Boolean(finalBasis.refundSourceId) });
}
export function customerPrepaidReceipt(input: Receipt): CustomerPrepaidReceipt {
  const value = PrepaidReceipt.parse(input);
  return CustomerPrepaidReceipt.parse({ ...value, prepaid: { ...value.prepaid, record: customerPrepaidRecord(value.prepaid.record) } });
}
