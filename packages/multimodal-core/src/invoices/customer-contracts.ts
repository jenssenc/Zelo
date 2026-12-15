/** 客户票据只投影当前获权销售业务与真实已匹配原票，不开放企业审批、税务事实或供应商资料。 */
import { z } from "zod";
import { BillingEvidence, BillingTotals } from "../billing/contracts";
import { BusinessReference, FinancialProjectSnapshot } from "../settlements/contracts";
import { CustomerFinanceSourceSchema, CustomerFinanceTarget } from "../settlements/customer-contracts";
import { ExternalInvoiceLine, InvoiceAttachment, InvoiceBookSchema, InvoiceColour, InvoiceHeader, InvoiceId, InvoiceQuotaSchema, InvoiceRequestSchema } from "./contracts";
const SourceUpdatedAt = z.string().datetime().nullable();
export const CustomerInvoiceBasisSource = z.object({ chargeRevision: z.number().int().min(1), sourceVersion: z.string().min(1).max(191),
  sourceUpdatedAt: SourceUpdatedAt, project: FinancialProjectSnapshot.nullable().default(null) }).strict();
export const CustomerInvoiceLine = CustomerInvoiceBasisSource.extend({ chargeId: InvoiceId, business: BusinessReference, serviceName: z.string(), amounts: BillingTotals }).strict();
export const CustomerInvoiceHeader = InvoiceHeader.omit({ mergeBasis: true, agencyEvidence: true }).strip();
export const CustomerInvoiceRequestSchema = z.object({ id: InvoiceId, revision: z.number().int().min(1), colour: InvoiceColour, header: CustomerInvoiceHeader,
  sourceUpdatedAt: SourceUpdatedAt,
  state: InvoiceRequestSchema.shape.state, lines: z.array(CustomerInvoiceLine), amounts: BillingTotals, createdAt: z.string().datetime(), documentId: InvoiceId.nullable() }).strict();
export const CustomerInvoiceBookSchema = z.object({ id: InvoiceId, revision: z.number().int().min(1), documentId: InvoiceId, identityNumber: z.string(), colour: InvoiceColour,
  sourceUpdatedAt: SourceUpdatedAt, documentSource: z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/), registeredAt: z.string().datetime(),
    sourceUpdatedAt: SourceUpdatedAt, transcriptionId: InvoiceId.nullable(), transcriptionVersion: z.number().int().min(1).nullable() }).strict(),
  header: CustomerInvoiceHeader, issuedAt: z.string().datetime(), lines: z.array(ExternalInvoiceLine), amounts: BillingTotals, attachments: z.array(InvoiceAttachment),
  state: InvoiceBookSchema.shape.state, legallyVoided: z.boolean(), automaticVerification: z.literal("not_connected") }).strict();
export const CustomerBusinessInvoicesSchema = CustomerFinanceTarget.extend({ business: BusinessReference,
  requests: z.array(CustomerInvoiceRequestSchema), invoices: z.array(CustomerInvoiceBookSchema) }).strict();
export const CustomerInvoiceOptionsSchema = CustomerFinanceTarget.extend({ business: BusinessReference,
  charges: z.array(CustomerInvoiceBasisSource.extend({ chargeId: InvoiceId, serviceName: z.string(), header: CustomerInvoiceHeader,
    quota: InvoiceQuotaSchema, quotaSource: CustomerFinanceSourceSchema }).strict()) }).strict();
export const SubmitCustomerInvoice = z.object({ operationId: InvoiceId,
  lines: z.array(z.object({ chargeId: InvoiceId, amounts: BillingTotals }).strict()).min(1).max(100), evidence: BillingEvidence }).strict();
export const RecordCustomerInvoiceDownload = z.object({ operationId: InvoiceId, attachmentId: z.string().min(1).max(191),
  downloadReference: z.string().min(1).max(191) }).strict();
export const CustomerInvoiceReceiptSchema = CustomerFinanceTarget.extend({ operationId: InvoiceId, kind: z.enum(["request", "download"]),
  recordId: InvoiceId, bookId: InvoiceId.nullable(), revision: z.number().int().min(1), sourceUpdatedAt: SourceUpdatedAt, state: z.string() }).strict();
export const CustomerInvoiceReceiptLookupSchema = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(),
  z.object({ status: z.literal("recorded"), receipt: CustomerInvoiceReceiptSchema }).strict()]);
