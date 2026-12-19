/** 分票只替换未外发申请及其占用；原票据、价税依据和各子申请的真实开具结果仍属原票据域。 */
import { z } from "zod";
import { EnterpriseSchema, PlatformId } from "../../enterprise-contracts";
import { BillingTotals } from "../../billing/contracts";
import { InvoiceDisputeQuotaSchema } from "../quota-read-contracts";
import { InvoiceId, InvoiceQuotaSchema, InvoiceRequestSchema, InvoiceRequestSelection } from "../contracts";

export const INVOICE_REQUEST_SPLIT_STORAGE = "invoice_request_split" as const;
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
const Fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
export const InvoiceSplitPart = z.object({ lines: z.array(InvoiceRequestSelection).min(1).max(100) }).strict();
export const InvoiceSplitParts = z.array(InvoiceSplitPart).min(2).max(100).superRefine((parts, context) => {
  if (parts.reduce((count, part) => count + part.lines.length, 0) > 200)
    context.addIssue({ code: "custom", message: "本次分票的费用分摊行合计不能超过200行" });
});
export const PrepareInvoiceRequestSplit = z.object({ parts: InvoiceSplitParts }).strict();
export const CommitInvoiceRequestSplit = PrepareInvoiceRequestSplit.extend({ operationId: InvoiceId,
  expectedRevision: Revision, sourceFingerprint: Fingerprint, evidence: z.string().trim().min(1).max(2000) }).strict();
export type CommitInvoiceRequestSplit = z.infer<typeof CommitInvoiceRequestSplit>;
export const InvoiceRequestSplitPreparation = z.object({ enterpriseId: InvoiceId, parentRequestId: InvoiceId,
  expectedRevision: Revision, original: InvoiceRequestSchema, parts: InvoiceSplitParts,
  quotas: z.array(z.object({ quota: InvoiceQuotaSchema, transferQuota: InvoiceQuotaSchema, dispute: InvoiceDisputeQuotaSchema }).strict()).min(1).max(100),
  sourceFingerprint: Fingerprint }).strict();
export type InvoiceRequestSplitPreparation = z.infer<typeof InvoiceRequestSplitPreparation>;
export const InvoiceRequestSplitReceipt = z.object({ operationId: InvoiceId, enterpriseId: InvoiceId,
  parentRequestId: InvoiceId, original: InvoiceRequestSchema, parent: InvoiceRequestSchema,
  children: z.array(InvoiceRequestSchema).min(2).max(100), recordedAt: z.string().datetime() }).strict();
export type InvoiceRequestSplitReceipt = z.infer<typeof InvoiceRequestSplitReceipt>;
export const StoredInvoiceRequestSplitReceipt = InvoiceRequestSplitReceipt.extend({ tenantId: PlatformId,
  actorId: PlatformId, audience: z.literal("operator"), fingerprint: Fingerprint, enterprise: EnterpriseSchema }).strict();
export type StoredInvoiceRequestSplitReceipt = z.infer<typeof StoredInvoiceRequestSplitReceipt>;
export const InvoiceRequestSplitLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: InvoiceRequestSplitReceipt }).strict()
]);
export type InvoiceRequestSplitLookup = z.infer<typeof InvoiceRequestSplitLookup>;
export const InvoiceRequestSplitFamily = z.object({ receipt: InvoiceRequestSplitReceipt,
  current: z.array(InvoiceRequestSchema).min(3).max(101) }).strict();
export type InvoiceRequestSplitFamily = z.infer<typeof InvoiceRequestSplitFamily>;
export const InvoiceRequestSplitFamilyLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), family: InvoiceRequestSplitFamily }).strict()
]);
export type InvoiceRequestSplitFamilyLookup = z.infer<typeof InvoiceRequestSplitFamilyLookup>;
const CustomerRequest = z.object({ id: InvoiceId, revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), state: InvoiceRequestSchema.shape.state,
  approvedAmounts: BillingTotals, currentAmounts: BillingTotals, documentId: InvoiceId.nullable(), sourceUpdatedAt: z.string().datetime() }).strict();
export const CustomerInvoiceRequestSplitFamily = z.object({ enterpriseId: InvoiceId, customerId: InvoiceId,
  parentRequestId: InvoiceId, recordedAt: z.string().datetime(), parent: CustomerRequest,
  children: z.array(CustomerRequest).min(2).max(100) }).strict();
export const CustomerInvoiceRequestSplitLookup = z.discriminatedUnion("status", [
  z.object({ status: z.literal("absent") }).strict(),
  z.object({ status: z.literal("recorded"), family: CustomerInvoiceRequestSplitFamily }).strict()
]);
export type CustomerInvoiceRequestSplitLookup = z.infer<typeof CustomerInvoiceRequestSplitLookup>;
