/** 企业财务核准的原金额依据。一次核准绑定一笔已核收付和一条原正向核销；客户与供应商原主体分开保存。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { EnterpriseSchema, PlatformId, Revision } from "../../enterprise-contracts";
import { BusinessReference, MoneyMovementSchema, SettlementId } from "../contracts";

const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
export const RefundApprovalReference = z.string().trim().min(1).max(160);
export const ConfirmRefundChangeApproval = z.object({ operationId: SettlementId, allocationId: SettlementId, decisionReference: RefundApprovalReference,
  maximumAmount: BillingMoney, sourceFingerprint: Fingerprint, reason: z.string().trim().min(1).max(300), evidence: BillingEvidence,
  creditAdjustmentId: SettlementId.optional() }).strict();
const approval = ConfirmRefundChangeApproval.extend({ id: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId,
  movementId: SettlementId, movementRevision: Revision, account: MoneyMovementSchema.shape.accountSnapshot,
  business: BusinessReference, chargeId: SettlementId, chargeRevision: Revision, approvedBy: PlatformId, approvedAt: z.string().datetime() }).strict();
// 旧客户收据不补默认字段；供应商退回显式记录原付款，不能用供应商编号填客户字段。
export const RefundChangeApproval = z.union([approval.extend({ customerId: SettlementId }).strict(),
  approval.extend({ movementKind: z.literal("payment"), supplierId: SettlementId }).strict()]);
export type RefundChangeApproval = z.infer<typeof RefundChangeApproval>;

export const FeeCreditRefundOption = z.object({ adjustmentId: SettlementId, confirmedGross: BillingMoney,
  occurredAt: z.string().datetime(), reason: z.string().min(1).max(300), maximumAmount: BillingMoney, sourceFingerprint: Fingerprint }).strict();

const approvalView = z.object({ tenantId: PlatformId, enterpriseId: SettlementId, movementId: SettlementId,
  movementRevision: Revision, account: MoneyMovementSchema.shape.accountSnapshot,
  choices: z.array(z.object({ allocationId: SettlementId, chargeId: SettlementId, chargeRevision: Revision, business: BusinessReference,
    chargeName: z.string().min(1).max(160), allocatedAmount: BillingMoney, maximumAmount: BillingMoney, sourceFingerprint: Fingerprint,
    creditOptions: z.array(FeeCreditRefundOption).optional() }).strict()),
  approvals: z.array(RefundChangeApproval) }).strict();
export const RefundChangeApprovalView = z.union([approvalView.extend({ customerId: SettlementId }).strict(),
  approvalView.extend({ movementKind: z.literal("payment"), supplierId: SettlementId }).strict()]);
export type RefundChangeApprovalView = z.infer<typeof RefundChangeApprovalView>;

export const RefundChangeApprovalReceipt = z.object({ operationId: SettlementId, tenantId: PlatformId, enterpriseId: SettlementId, value: RefundChangeApproval }).strict();
export type RefundChangeApprovalReceipt = z.infer<typeof RefundChangeApprovalReceipt>;
export const StoredRefundChangeApprovalReceipt = RefundChangeApprovalReceipt.extend({ actorId: PlatformId, fingerprint: Fingerprint, enterprise: EnterpriseSchema }).strict();
export type StoredRefundChangeApprovalReceipt = z.infer<typeof StoredRefundChangeApprovalReceipt>;
export const RefundChangeApprovalLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: RefundChangeApprovalReceipt }).strict()]);
