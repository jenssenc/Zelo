/** 真实票据导入纯合同：每项是一张含全部原行的票，票面金额与附件来源必须明确。 */
import { z } from "zod";
import { BillingTotals } from "../../billing/contracts";
import { InvoiceId, RegisterExternalInvoice } from "../contracts";
export const InvoiceImportRow = RegisterExternalInvoice.omit({ operationId: true }).strict();
export type InvoiceImportRow = z.infer<typeof InvoiceImportRow>;
export const PreviewInvoiceImport = z.object({ rows: z.array(z.unknown()).min(1).max(200) }).strict();
export const InvoiceImportPreview = z.object({ enterpriseId: InvoiceId, rows: z.array(z.object({ row: z.number().int().min(1),
  state: z.enum(["ready", "existing", "invalid", "conflict"]), identityNumber: z.string().nullable(), operationId: InvoiceId.nullable(),
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable(), recordId: InvoiceId.nullable(),
  amounts: BillingTotals.nullable(), messages: z.array(z.string().max(300)).max(30)
}).strict()).min(1).max(200) }).strict();
export type InvoiceImportPreview = z.infer<typeof InvoiceImportPreview>;
export const SaveImportedInvoice = z.object({ operationId: InvoiceId, sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/), row: InvoiceImportRow }).strict();
