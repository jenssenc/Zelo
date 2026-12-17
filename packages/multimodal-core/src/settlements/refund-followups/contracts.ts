/** 失败退款与准确后继的不可变关联；金额和实际结果仍只取原退款账。 */
import { z } from "zod";
import { BillingEvidence } from "../../billing/contracts";
import { EnterpriseSchema } from "../../enterprise-contracts";
import { RefundSchema, SettlementId } from "../contracts";

export const REFUND_FOLLOWUP_STORAGE = "refund_followup" as const;
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
export const PrepareRefundFollowup = z.object({ successorId: SettlementId }).strict();
export const ConfirmRefundFollowup = PrepareRefundFollowup.extend({ operationId: SettlementId,
  originalRevision: revision, successorRevision: revision, sourceFingerprint: fingerprint, evidence: BillingEvidence }).strict();
export type ConfirmRefundFollowup = z.infer<typeof ConfirmRefundFollowup>;
export const RefundFollowupRecord = z.object({ id: SettlementId, tenantId: z.string().min(1).max(191), enterpriseId: SettlementId,
  operationId: SettlementId, original: RefundSchema, successor: RefundSchema, sourceFingerprint: fingerprint,
  evidence: BillingEvidence, confirmedBy: z.string().min(1).max(191), confirmedAt: z.string().datetime() }).strict();
export type RefundFollowupRecord = z.infer<typeof RefundFollowupRecord>;
export const RefundFollowupPublicRecord = RefundFollowupRecord.omit({ tenantId: true });
export const RefundFollowupReceipt = z.object({ operationId: SettlementId, enterpriseId: SettlementId,
  value: RefundFollowupPublicRecord }).strict();
export type RefundFollowupReceipt = z.infer<typeof RefundFollowupReceipt>;
export const StoredRefundFollowupReceipt = RefundFollowupReceipt.extend({ value: RefundFollowupRecord,
  tenantId: z.string().min(1).max(191), actorId: z.string().min(1).max(191), audience: z.literal("operator"),
  fingerprint, enterprise: EnterpriseSchema }).strict();
export type StoredRefundFollowupReceipt = z.infer<typeof StoredRefundFollowupReceipt>;
export const RefundFollowupPreparation = z.object({ enterpriseId: SettlementId, original: RefundSchema, successor: RefundSchema,
  sourceFingerprint: fingerprint }).strict();
export type RefundFollowupPreparation = z.infer<typeof RefundFollowupPreparation>;
export const RefundFollowupView = z.object({ enterpriseId: SettlementId, refundId: SettlementId, original: RefundSchema,
  links: z.array(RefundFollowupPublicRecord), terminal: RefundSchema, fulfilled: z.boolean(),
  candidates: z.array(RefundSchema) }).strict();
export type RefundFollowupView = z.infer<typeof RefundFollowupView>;
export const RefundFollowupLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: RefundFollowupReceipt }).strict()]);
