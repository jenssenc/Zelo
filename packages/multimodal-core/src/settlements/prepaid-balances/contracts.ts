/** 合同余款的双边确认与预收用途；金额沿原业务账，不建立银行流水、平台钱包或支付结果。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { BusinessReference, SettlementId } from "../contracts";

const Id = SettlementId, Actor = z.string().min(1).max(191), Time = z.string().datetime();
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
export const PrepaidFingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const PrepaidSelection = z.object({ enterpriseId: Id, customerId: Id, business: BusinessReference, movementId: Id }).strict();
export type PrepaidSelection = z.infer<typeof PrepaidSelection>;
export const FinalPrepaidBasis = z.object({ tenantId: Actor, enterpriseId: Id, customerId: Id, business: BusinessReference,
  complete: z.boolean(), sourceVersion: z.string().min(1).max(191), finalizedAt: Time.nullable(), finalGross: BillingMoney.nullable(),
  refundSourceId: Id.nullable().default(null),
  chargeIds: z.array(Id).max(500), movementIds: z.array(Id).max(500), evidence: BillingEvidence }).strict().superRefine((value, context) => {
  for (const key of ["chargeIds", "movementIds"] as const) if (new Set(value[key]).size !== value[key].length)
    context.addIssue({ code: "custom", path: [key], message: "原最终结算范围不能重复" });
  if (value.complete && (value.finalGross === null || value.finalizedAt === null))
    context.addIssue({ code: "custom", message: "完整最终结算须有原金额和确认时间" });
});
export type FinalPrepaidBasis = z.infer<typeof FinalPrepaidBasis>;
export const PrepaidCorrection = z.object({ allocationId: Id, chargeId: Id, amount: BillingMoney }).strict();
export const PrepaidAssessment = PrepaidSelection.extend({ accountId: Id, status: z.enum(["ready", "blocked", "incomplete"]),
  maximumAmount: BillingMoney.nullable(), unallocatedAmount: BillingMoney.nullable(), corrections: z.array(PrepaidCorrection).max(100),
  sourceFingerprint: PrepaidFingerprint, sourceUpdatedAt: Time.nullable(), finalBasis: FinalPrepaidBasis.nullable(),
  reasons: z.array(z.string().min(1).max(500)).max(100) }).strict();
export type PrepaidAssessment = z.infer<typeof PrepaidAssessment>;
export const PreparePrepaidCarryover = PrepaidSelection.extend({ operationId: Id, amount: BillingMoney,
  sourceFingerprint: PrepaidFingerprint, evidence: BillingEvidence }).strict();
export type PreparePrepaidCarryover = z.infer<typeof PreparePrepaidCarryover>;
export const PreparePrepaidRefund = PreparePrepaidCarryover.extend({ accountId: Id, reason: z.string().trim().min(1).max(300) }).strict();
export type PreparePrepaidRefund = z.infer<typeof PreparePrepaidRefund>;
export const PrepaidPlan = PrepaidSelection.extend({ amount: BillingMoney, unallocatedAmount: BillingMoney,
  corrections: z.array(PrepaidCorrection).max(100), sourceFingerprint: PrepaidFingerprint,
  sourceUpdatedAt: Time, finalBasis: FinalPrepaidBasis, evidence: BillingEvidence }).strict();
export type PrepaidPlan = z.infer<typeof PrepaidPlan>;
export const PrepaidConfirmation = z.object({ side: z.enum(["customer", "seller"]), actorId: Actor,
  operationId: Id, proposalFingerprint: PrepaidFingerprint, at: Time, evidence: BillingEvidence }).strict();
export const PrepaidUse = z.object({ operationId: Id, allocationId: Id, chargeId: Id, business: BusinessReference,
  amount: BillingMoney, at: Time }).strict();
export const PrepaidCarryover = z.object({ id: Id, tenantId: Actor, enterpriseId: Id, customerId: Id, revision: Revision,
  state: z.enum(["proposed", "ready", "carried", "cancelled"]), plan: PrepaidPlan, proposalFingerprint: PrepaidFingerprint,
  customerConfirmation: PrepaidConfirmation.nullable(), sellerConfirmation: PrepaidConfirmation.nullable(),
  correctionIds: z.array(Id).max(100), uses: z.array(PrepaidUse).max(2000), carriedAt: Time.nullable(),
  originOperationId: Id, lastOperationId: Id, createdBy: Actor, createdAt: Time, updatedBy: Actor, updatedAt: Time }).strict();
export type PrepaidCarryover = z.infer<typeof PrepaidCarryover>;
export const PrepaidPage = z.object({ rows: z.array(PrepaidCarryover), total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
export const PrepaidAction = z.enum(["prepare", "confirm", "cancel", "carry", "use"]);
export type PrepaidAction = z.infer<typeof PrepaidAction>;
export const PrepaidCommand = z.object({ operationId: Id, expectedRevision: Revision,
  proposalFingerprint: PrepaidFingerprint, evidence: BillingEvidence }).strict();
export type PrepaidCommand = z.infer<typeof PrepaidCommand>;
export const UsePrepaidBalance = PrepaidCommand.extend({ lines: z.array(z.object({ chargeId: Id, business: BusinessReference,
  amount: BillingMoney }).strict()).min(1).max(100) }).strict();
export type UsePrepaidBalance = z.infer<typeof UsePrepaidBalance>;
export const PrepaidEvent = z.object({ carryoverId: Id, revision: Revision, operationId: Id, action: PrepaidAction, evidence: BillingEvidence,
  record: PrepaidCarryover }).strict();
export type PrepaidEvent = z.infer<typeof PrepaidEvent>;
export const PrepaidBalance = z.object({ carryoverId: Id, movementId: Id, amount: BillingMoney, allocatedAmount: BillingMoney,
  refundedAmount: BillingMoney, availableAmount: BillingMoney, sourceFingerprint: PrepaidFingerprint,
  sourceUpdatedAt: Time.nullable() }).strict();
export type PrepaidBalance = z.infer<typeof PrepaidBalance>;
export const PrepaidView = z.object({ record: PrepaidCarryover, balance: PrepaidBalance.nullable(),
  sourceChanged: z.boolean().nullable() }).strict();
export const PrepaidQuery = z.object({ customerId: Id, business: BusinessReference,
  state: PrepaidCarryover.shape.state.optional(), offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(50).default(20) }).strict();
export type PrepaidQuery = z.infer<typeof PrepaidQuery>;
export const PrepaidReceipt = z.object({ operationId: Id, tenantId: Actor, enterpriseId: Id,
  prepaid: z.object({ kind: z.literal("prepaid_carryover"), action: PrepaidAction, evidence: BillingEvidence, record: PrepaidCarryover,
    balance: PrepaidBalance.nullable() }).strict() }).strict();
export type PrepaidReceipt = z.infer<typeof PrepaidReceipt>;
export const PrepaidLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: PrepaidReceipt }).strict()]);
