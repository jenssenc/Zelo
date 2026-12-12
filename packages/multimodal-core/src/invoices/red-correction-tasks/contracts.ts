/** 红冲待办保存原费用、有效蓝红分配和依据水位；差额只是核对材料，不是红票、退款或新的债权。 */
import { z } from "zod";
import { BillingMoney, BillingTotals } from "../../billing/contracts";
import { BusinessReference } from "../../settlements/contracts";
import { InvoiceId, InvoiceQuotaSchema } from "../contracts";
const PlatformId = z.string().min(1).max(191), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), Time = z.string().datetime();
const Hash = z.string().regex(/^[0-9a-f]{64}$/);
export const RedTaskBlueReference = z.object({ allocationId: InvoiceId, bookId: InvoiceId, matchId: InvoiceId, documentId: InvoiceId,
  documentLineId: z.string().min(1).max(80), amounts: BillingTotals }).strict();
export const RedTaskRedReference = RedTaskBlueReference.extend({ originalAllocationId: InvoiceId }).strict();
export const RedTaskAssessment = z.object({ tenantId: PlatformId, enterpriseId: InvoiceId, chargeId: InvoiceId, chargeRevision: Revision,
  business: BusinessReference, counterpartyId: InvoiceId, tradeId: InvoiceId, confirmedChargeAmounts: BillingTotals,
  quota: InvoiceQuotaSchema.nullable(), complete: z.boolean(), requiresRedCorrection: z.boolean(), blocked: z.boolean(),
  // 各价税分量的已知超额分别列示；不能把它们直接拼成一行税务红票。
  minimumReduction: z.object({ net: BillingMoney, tax: BillingMoney, gross: BillingMoney }).strict(),
  blueReferences: z.array(RedTaskBlueReference), redReferences: z.array(RedTaskRedReference), requestIds: z.array(InvoiceId), sourceFingerprint: Hash, missing: z.array(z.string()) }).strict();
export type RedTaskAssessment = z.infer<typeof RedTaskAssessment>;
const TaskState = z.enum(["pending", "resolved"]);
export const InvoiceRedCorrectionTask = z.object({ id: InvoiceId, tenantId: PlatformId, enterpriseId: InvoiceId, revision: Revision,
  state: TaskState, originOperationId: InvoiceId, lastOperationId: InvoiceId,
  createdBy: PlatformId, createdAt: Time, updatedBy: PlatformId, updatedAt: Time, resolvedAt: Time.nullable(),
  origin: RedTaskAssessment, current: RedTaskAssessment }).strict().superRefine((value, context) => {
    if (!value.origin.requiresRedCorrection || value.id !== value.origin.chargeId || value.id !== value.current.chargeId
      || [value.origin, value.current].some(source => source.tenantId !== value.tenantId || source.enterpriseId !== value.enterpriseId)
      || (value.state === "resolved") !== (value.resolvedAt !== null) || (value.state === "pending") !== value.current.blocked
      || value.state === "resolved" && !value.current.complete)
      context.addIssue({ code: "custom", message: "红冲待办范围、原差额或当前状态不一致" });
  });
export type InvoiceRedCorrectionTask = z.infer<typeof InvoiceRedCorrectionTask>;
export const InvoiceRedCorrectionTaskEvent = z.object({ taskId: InvoiceId, revision: Revision, operationId: InvoiceId,
  kind: z.enum(["opened", "updated", "resolved", "reopened"]), record: InvoiceRedCorrectionTask }).strict();
export type InvoiceRedCorrectionTaskEvent = z.infer<typeof InvoiceRedCorrectionTaskEvent>;
export const RedTaskQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  state: TaskState.optional(), business: BusinessReference.optional() }).strict();
export type RedTaskQuery = z.infer<typeof RedTaskQuery>;
export const RedTaskPage = z.object({ rows: z.array(InvoiceRedCorrectionTask), total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
export const RedTaskHistory = z.array(InvoiceRedCorrectionTaskEvent);
export const InvoiceFinancialCloseoutAssessment = z.object({ business: BusinessReference, complete: z.boolean(), blocked: z.boolean(),
  charges: z.array(RedTaskAssessment), reasons: z.array(z.string()) }).strict();
