/** 财务核准已提供阶段的净额；不确认收入、到账、税票或完整合同义务。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { EnterpriseSchema, PlatformId, Revision } from "../../enterprise-contracts";
import { BusinessReference, SettlementId } from "../contracts";
import { RevenuePerformanceContractReference, RevenuePerformanceReference } from "../revenue-performance/contracts";

const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const ConfirmRevenueStageApproval = z.object({ operationId: SettlementId, performanceId: SettlementId,
  sourceFingerprint: Fingerprint, decisionReference: z.string().trim().min(1).max(160),
  maximumRecognizableNet: BillingMoney, reason: z.string().trim().min(1).max(300), evidence: BillingEvidence,
  previousApprovalId: SettlementId.optional(), withdrawn: z.literal(true).optional() }).strict();
export const RevenueStageApproval = ConfirmRevenueStageApproval.extend({ id: SettlementId, revision: Revision,
  tenantId: PlatformId, enterpriseId: SettlementId, chargeId: SettlementId, chargeRevision: Revision,
  business: BusinessReference, counterpartyId: SettlementId, contract: RevenuePerformanceContractReference,
  source: RevenuePerformanceReference, originalEvidence: BillingEvidence,
  approvedBy: PlatformId, approvedAt: z.string().datetime() }).strict();
export type RevenueStageApproval = z.infer<typeof RevenueStageApproval>;
/** 旧首版保持原正文；零净额仅表示有原前版的明确撤回，不是零金额收入批准。 */
export function hasValidRevenueStageRevision(value: RevenueStageApproval) {
  return (value.revision === 1 ? !value.previousApprovalId && !value.withdrawn : Boolean(value.previousApprovalId) && value.previousApprovalId !== value.id)
    && (value.withdrawn ? value.maximumRecognizableNet === "0.00" : value.maximumRecognizableNet !== "0.00");
}
export const RevenueStageApprovalView = z.object({ tenantId: PlatformId, enterpriseId: SettlementId, chargeId: SettlementId,
  chargeRevision: Revision, chargeName: z.string().min(1).max(160), business: BusinessReference, counterpartyId: SettlementId,
  net: BillingMoney, availableForApprovalNet: BillingMoney.nullable(), reasons: z.array(z.string().min(1).max(1000)).max(20),
  choices: z.array(z.object({ source: RevenuePerformanceReference, contract: RevenuePerformanceContractReference,
    evidence: BillingEvidence, recognizedNet: BillingMoney, maximumRecognizableNet: BillingMoney.nullable(), sourceFingerprint: Fingerprint }).strict()).max(1000),
  approvals: z.array(z.object({ value: RevenueStageApproval, availableNet: BillingMoney.nullable(),
    usable: z.boolean(), superseded: z.boolean().optional(),
    correction: z.object({ sourceFingerprint: Fingerprint, recognizedNet: BillingMoney,
      maximumRecognizableNet: BillingMoney.nullable(), canReplace: z.boolean(), canWithdraw: z.boolean(),
      currentNode: z.object({ source: RevenuePerformanceReference, evidence: BillingEvidence }).strict().optional() }).strict().optional()
  }).strict()).max(1000) }).strict();
export type RevenueStageApprovalView = z.infer<typeof RevenueStageApprovalView>;
export const RevenueStageApprovalReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId,
  enterpriseId: SettlementId, value: RevenueStageApproval }).strict();
export type RevenueStageApprovalReceipt = z.infer<typeof RevenueStageApprovalReceipt>;
export const StoredRevenueStageApprovalReceipt = RevenueStageApprovalReceipt.extend({ actorId: PlatformId,
  fingerprint: Fingerprint, enterprise: EnterpriseSchema }).strict();
export type StoredRevenueStageApprovalReceipt = z.infer<typeof StoredRevenueStageApprovalReceipt>;
export const RevenueStageApprovalLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: RevenueStageApprovalReceipt }).strict()
]);
