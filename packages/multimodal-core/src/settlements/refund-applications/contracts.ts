/** 退款待审申请引用原退款草稿；申请不是执行占额，办理结果只能来自原退款对象。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { RefundSchema, SettlementId } from "../contracts";
const Id = SettlementId, Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), Hash = z.string().regex(/^[a-f0-9]{64}$/), Time = z.string().datetime();
export const PrepareRefundApplication = z.object({ operationId: Id, enterpriseId: Id, customerId: Id.nullable(), refundId: Id, expectedRevision: Revision, evidence: BillingEvidence }).strict();
export const SubmitRefundApplication = PrepareRefundApplication.extend({ draftHash: Hash }).strict();
export type SubmitRefundApplication = z.infer<typeof SubmitRefundApplication>;
export const RefundApplication = z.object({ id: Id, tenantId: z.string().min(1).max(191), enterpriseId: Id, customerId: Id.nullable(),
  refundId: Id, refundRevision: Revision, draftHash: Hash, draft: RefundSchema, revision: Revision, state: z.enum(["submitted", "returned", "withdrawn", "handled"]),
  submittedBy: z.string().min(1).max(191), submittedAudience: z.enum(["operator", "client"]), submittedAt: Time, updatedBy: z.string().min(1).max(191), updatedAt: Time,
  evidence: BillingEvidence, reviewEvidence: BillingEvidence.nullable(), handling: z.object({ refundRevision: Revision, state: RefundSchema.shape.state,
    sourceUpdatedAt: Time }).strict().nullable() }).strict();
export type RefundApplication = z.infer<typeof RefundApplication>;
export const RefundApplicationView = RefundApplication.pick({ id: true, enterpriseId: true, customerId: true, refundId: true, refundRevision: true, draftHash: true,
  revision: true, state: true, submittedAt: true, updatedAt: true, evidence: true, reviewEvidence: true, handling: true }).extend({ movementId: Id, requestedAmount: BillingMoney, reason: z.string(),
    financialExecution: z.literal(false), meaning: z.literal("申请不占退款执行额度；可退金额及实际结果由企业在原退款流程核实") }).strict();
export type RefundApplicationView = z.infer<typeof RefundApplicationView>;
export const RefundApplicationPreview = z.object({ command: SubmitRefundApplication, application: RefundApplicationView.omit({ id: true, revision: true, state: true, submittedAt: true, updatedAt: true, evidence: true, reviewEvidence: true, handling: true }),
  sourceUpdatedAt: Time, movementRevision: Revision, movementState: z.enum(["pending", "unknown", "confirmed", "rejected"]) }).strict();
export const ReviewRefundApplication = z.object({ operationId: Id, expectedRevision: Revision, decision: z.enum(["return", "handled"]), evidence: BillingEvidence }).strict();
export const WithdrawRefundApplication = z.object({ operationId: Id, expectedRevision: Revision, evidence: BillingEvidence }).strict();
export const RefundApplicationQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(50).default(20),
  state: RefundApplication.shape.state.optional(), refundId: Id.optional() }).strict();
export const RefundApplicationReceipt = z.object({ operationId: Id, enterpriseId: Id, tenantId: z.string().min(1).max(191),
  settlement: z.object({ kind: z.literal("refund_application"), action: z.enum(["submit", "review", "withdraw"]), value: RefundApplication }).strict() }).strict();
export type RefundApplicationReceipt = z.infer<typeof RefundApplicationReceipt>;
export const RefundApplicationReceiptView = z.object({ operationId: Id, tenantId: z.string().min(1).max(191), application: RefundApplicationView, receiptReference: z.string().min(1).max(191) }).strict();
export type RefundApplicationReceiptView = z.infer<typeof RefundApplicationReceiptView>;
export const RefundApplicationLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: RefundApplicationReceiptView }).strict()]);
export const RefundDraftMaterial = z.object({ enterpriseId: Id, customerId: Id.nullable(), refundId: Id, expectedRevision: Revision, draftHash: Hash,
  movementId: Id, requestedAmount: BillingMoney, reason: z.string(), sourceUpdatedAt: Time, movementRevision: Revision, movementState: z.string().min(1) }).strict();
export function refundApplicationView(value: RefundApplication): RefundApplicationView {
  return RefundApplicationView.parse({ id: value.id, enterpriseId: value.enterpriseId, customerId: value.customerId, refundId: value.refundId,
    refundRevision: value.refundRevision, draftHash: value.draftHash, revision: value.revision, state: value.state, submittedAt: value.submittedAt,
    updatedAt: value.updatedAt, evidence: value.evidence, reviewEvidence: value.reviewEvidence, handling: value.handling, movementId: value.draft.movementId, requestedAmount: value.draft.amount, reason: value.draft.reason,
    financialExecution: false, meaning: "申请不占退款执行额度；可退金额及实际结果由企业在原退款流程核实" });
}
/** 原operations的企业快照收据或本入口安全投影，均只读取这一申请分支。 */
export function refundApplicationPublicReceipt(input: unknown): RefundApplicationReceiptView {
  const projected = RefundApplicationReceiptView.safeParse(input); if (projected.success) return projected.data;
  const original = z.object({ operationId: Id, enterprise: z.object({ id: Id, tenantId: z.string().min(1).max(191) }).passthrough(),
    settlement: RefundApplicationReceipt.shape.settlement }).passthrough().parse(input), value = original.settlement.value;
  if (value.tenantId !== original.enterprise.tenantId || value.enterpriseId !== original.enterprise.id) throw new Error("退款申请与原企业收据不一致");
  return RefundApplicationReceiptView.parse({ operationId: original.operationId, tenantId: value.tenantId, application: refundApplicationView(value), receiptReference: `multimodal:operation:${original.operationId}` });
}
