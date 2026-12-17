/** 客户票据只投影当前获权销售业务与真实已匹配原票，不开放企业审批、税务事实或供应商资料。 */
import { z } from "zod";
import type { AttachmentTarget } from "../attachments/client";
import { BillingEvidence, BillingTotals } from "../billing/contracts";
import { BusinessReference, FinancialProjectSnapshot } from "../settlements/contracts";
import { CustomerFinanceSourceSchema, CustomerFinanceTarget } from "../settlements/customer-contracts";
import { ExternalInvoiceLine, InvoiceAttachment, InvoiceBookSchema, InvoiceColour, InvoiceHeader, InvoiceId, InvoiceRequestSchema, InvoiceRequestSelection } from "./contracts";
import { InvoiceQuotaReadSchema } from "./quota-read-contracts";
const SourceUpdatedAt = z.string().datetime().nullable();
export const CustomerInvoiceBasisSource = z.object({ chargeRevision: z.number().int().min(1), sourceVersion: z.string().min(1).max(191),
  sourceUpdatedAt: SourceUpdatedAt, project: FinancialProjectSnapshot.nullable().default(null) }).strict();
export const CustomerInvoiceLine = CustomerInvoiceBasisSource.extend({ chargeId: InvoiceId, originalAllocationId: InvoiceId.nullable().default(null), business: BusinessReference, serviceName: z.string(), amounts: BillingTotals }).strict();
export const CustomerInvoiceHeader = InvoiceHeader.omit({ mergeBasis: true, agencyEvidence: true }).strip();
export const CustomerInvoiceRequestSchema = z.object({ id: InvoiceId, revision: z.number().int().min(1), colour: InvoiceColour, header: CustomerInvoiceHeader,
  sourceUpdatedAt: SourceUpdatedAt, evidence: BillingEvidence, resultEvidence: BillingEvidence.nullable(),
  state: InvoiceRequestSchema.shape.state, lines: z.array(CustomerInvoiceLine), amounts: BillingTotals, createdAt: z.string().datetime(), documentId: InvoiceId.nullable() }).strict();
/** 原获权账簿/申请/费用给出的有限文件来源；具体file的归属和版本仍由原附件权威确认。 */
export const CustomerInvoiceAttachmentTarget = z.object({ scene: z.enum(["invoice_business", "invoice_request", "invoice_book"]), id: InvoiceId, enterpriseId: InvoiceId }).strict() satisfies
  z.ZodType<Extract<AttachmentTarget, { scene: "invoice_business" | "invoice_request" | "invoice_book" }>>;
/** 本企业原账簿活动匹配的最小来源；历史响应缺此字段时不能猜费用关系。 */
export const CustomerInvoiceMatching = z.object({ id: InvoiceId, revision: z.number().int().min(1), sourceUpdatedAt: SourceUpdatedAt,
  allocations: z.array(z.object({ id: InvoiceId, documentLineId: z.string().min(1).max(80), chargeId: InvoiceId, business: BusinessReference,
    originalAllocationId: InvoiceId.nullable() }).strict()).min(1).max(200) }).strict();
/** 红票详情中已复权的原蓝票历史匹配定位；不投影历史票面、金额或附件。 */
export const CustomerInvoiceHistoricalBlueSource = z.object({ redAllocationId: InvoiceId, originalAllocationId: InvoiceId,
  bookId: InvoiceId, bookRevision: z.number().int().min(1), documentId: InvoiceId, documentLineId: z.string().min(1).max(80),
  matchId: InvoiceId, matchRevision: z.number().int().min(1), matchedAt: z.string().datetime(), chargeId: InvoiceId, business: BusinessReference }).strict();
export type CustomerInvoiceHistoricalBlueSource = z.infer<typeof CustomerInvoiceHistoricalBlueSource>;
export const CustomerInvoiceBookSchema = z.object({ id: InvoiceId, revision: z.number().int().min(1), documentId: InvoiceId, identityNumber: z.string(), colour: InvoiceColour,
  sourceUpdatedAt: SourceUpdatedAt, documentSource: z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), registeredAt: z.string().datetime(),
    sourceUpdatedAt: SourceUpdatedAt, transcriptionId: InvoiceId.nullable(), transcriptionVersion: z.number().int().min(1).nullable() }).strict(),
  header: CustomerInvoiceHeader, issuedAt: z.string().datetime(), lines: z.array(ExternalInvoiceLine), amounts: BillingTotals, attachments: z.array(InvoiceAttachment),
  attachmentTargets: z.array(CustomerInvoiceAttachmentTarget).min(1).max(102).optional(), matching: CustomerInvoiceMatching.optional(),
  historicalBlueSources: z.array(CustomerInvoiceHistoricalBlueSource).max(200).optional(),
  state: InvoiceBookSchema.shape.state, legallyVoided: z.boolean(), automaticVerification: z.literal("not_connected") }).strict();
export type CustomerInvoiceBook = z.infer<typeof CustomerInvoiceBookSchema>;
export const CustomerBusinessInvoicesSchema = CustomerFinanceTarget.extend({ business: BusinessReference,
  requests: z.array(CustomerInvoiceRequestSchema), invoices: z.array(CustomerInvoiceBookSchema) }).strict();
const SelectionFingerprint = z.string().regex(/^[0-9a-f]{64}$/);
export const CustomerInvoiceSelectionIds = z.array(InvoiceId).min(1).max(100);
export const CustomerInvoiceOptionsQuery = BusinessReference.extend({ mergeAnchorId: InvoiceId.optional(), after: InvoiceId.optional(),
  selected: z.string().min(1).max(3699).optional() }).strict();
export const CustomerInvoiceOption = CustomerInvoiceBasisSource.extend({ chargeId: InvoiceId, serviceName: z.string(), header: CustomerInvoiceHeader,
  quota: InvoiceQuotaReadSchema, quotaSource: CustomerFinanceSourceSchema }).strict();
export const CustomerInvoiceMergeOption = CustomerInvoiceOption.extend({ business: BusinessReference, selectionFingerprint: SelectionFingerprint,
  chargeName: z.string().min(1) }).strict();
export const CustomerInvoiceOptionsSchema = CustomerFinanceTarget.extend({ business: BusinessReference, charges: z.array(CustomerInvoiceOption),
  merge: z.object({ anchorId: InvoiceId, selected: z.array(CustomerInvoiceMergeOption).min(1).max(100),
    candidates: z.array(CustomerInvoiceMergeOption).max(20), nextAfter: InvoiceId.nullable() }).strict().optional() }).strict();
export function customerInvoiceOptionEligible({ quota }: z.infer<typeof CustomerInvoiceOption>) {
  return Boolean(quota.dispute && !quota.dispute.availableGross.startsWith("-") && quota.dispute.availableGross !== "0.00"
    && !quota.frozen && !Object.values(quota.available).some(amount => amount.startsWith("-")) && quota.available.gross !== "0.00");
}
export const SubmitCustomerInvoice = z.object({ operationId: InvoiceId,
  lines: z.array(z.object({ chargeId: InvoiceId, amounts: BillingTotals, selectionFingerprint: SelectionFingerprint.optional() }).strict()).min(1).max(100), evidence: BillingEvidence }).strict();
export const ReviseCustomerInvoiceRequest = z.object({ operationId: InvoiceId, expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
  lines: z.array(InvoiceRequestSelection).min(1).max(100), evidence: BillingEvidence }).strict();
export const DecideCustomerInvoiceRequest = z.object({ operationId: InvoiceId, expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
  decision: z.enum(["submit", "withdraw"]), evidence: BillingEvidence }).strict();
export const RecordCustomerInvoiceDownload = z.object({ operationId: InvoiceId, attachmentId: z.string().min(1).max(191),
  downloadReference: z.string().min(1).max(191) }).strict();
export const CustomerInvoiceReceiptSchema = CustomerFinanceTarget.extend({ operationId: InvoiceId, kind: z.enum(["request", "download"]),
  recordId: InvoiceId, bookId: InvoiceId.nullable(), revision: z.number().int().min(1), sourceUpdatedAt: SourceUpdatedAt, state: z.string(), chargeIds: z.array(InvoiceId).default([]) }).strict();
export const CustomerInvoiceReceiptLookupSchema = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CustomerInvoiceReceiptSchema }).strict()]);
