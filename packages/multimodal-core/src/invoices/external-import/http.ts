import { z } from "zod";
import { InvoiceReceiptSchema } from "../receipts";
import { InvoiceImportPreview, PreviewInvoiceImport, SaveImportedInvoice } from "./contracts";
const base = { audience: "operator", purpose: "business", permission: "invoices:register", method: "POST",
  startsNewBusiness: false,
  params: z.object({ enterpriseId: z.string().uuid() }).strict() } as const;
const root = "enterprises/:enterpriseId/invoices/external-import";
export const INVOICE_IMPORT_HTTP = {
  previewExternalInvoiceImport: { ...base, path: `${root}/preview`, summary: "逐票预检真实原票、费用及当前文件权限", body: PreviewInvoiceImport, response: InvoiceImportPreview },
  saveImportedExternalInvoice: { ...base, path: root, summary: "沿原票身份登记一张真实外部票", body: SaveImportedInvoice, response: InvoiceReceiptSchema }
} as const;
