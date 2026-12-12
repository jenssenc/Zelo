/** 已有开票草稿提交合同；原完整草稿摘要固定命令，客户预览仅给销项抬头与申请行。 */
import { z } from "zod";
import { BillingEvidence } from "../billing/contracts";
import { InvoiceId, InvoiceRequestSchema } from "./contracts";
import { CustomerInvoiceHeader } from "./customer-contracts";
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1), Hash = z.string().regex(/^[0-9a-f]{64}$/);
export const SubmitExistingInvoiceDraft = z.object({ operationId: InvoiceId, enterpriseId: InvoiceId, customerId: InvoiceId.nullable(), requestId: InvoiceId,
  expectedRevision: Revision, draftHash: Hash, evidence: BillingEvidence }).strict();
export type SubmitExistingInvoiceDraft = z.infer<typeof SubmitExistingInvoiceDraft>;
export const PrepareInvoiceDraftSubmission = SubmitExistingInvoiceDraft.omit({ draftHash: true });
export const InvoiceSubmissionPreview = InvoiceRequestSchema.pick({ id: true, revision: true, enterpriseId: true, counterpartyId: true, colour: true, purpose: true,
  amounts: true, updatedAt: true }).extend({ header: CustomerInvoiceHeader, lines: z.array(InvoiceRequestSchema.shape.lines.element.pick({ chargeId: true, amounts: true })),
    state: z.literal("draft"), draftHash: Hash }).strict();
export const InvoiceSubmissionMaterial = z.object({ enterpriseId: InvoiceId, customerId: InvoiceId.nullable(), preview: InvoiceSubmissionPreview }).strict();
export const InvoiceSubmissionResult = z.object({ operationId: InvoiceId, enterpriseId: InvoiceId, customerId: InvoiceId.nullable(), requestId: InvoiceId, revision: Revision,
  state: z.literal("submitted"), sourceUpdatedAt: z.string().datetime(), draftHash: Hash, amounts: InvoiceRequestSchema.shape.amounts,
  receiptReference: z.string().min(1).max(191), financialExecution: z.literal(false) }).strict();
export type InvoiceSubmissionResult = z.infer<typeof InvoiceSubmissionResult>;
