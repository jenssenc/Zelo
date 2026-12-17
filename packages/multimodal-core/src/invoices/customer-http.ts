/** client票据入口复用原身份与收据；只提交待审申请、读取获权票据及核实已完成下载。 */
import { z } from "zod";
import { BusinessReference } from "../settlements/contracts";
import { CustomerFinanceTarget } from "../settlements/customer-contracts";
import { InvoiceAttachment, InvoiceId } from "./contracts";
import { CustomerBusinessInvoicesSchema, CustomerInvoiceBookSchema, CustomerInvoiceOptionsQuery, CustomerInvoiceOptionsSchema, CustomerInvoiceReceiptLookupSchema, CustomerInvoiceReceiptSchema,
  CustomerInvoiceRequestSchema, RecordCustomerInvoiceDownload, SubmitCustomerInvoice } from "./customer-contracts";
const scope = CustomerFinanceTarget, record = scope.extend({ recordId: InvoiceId });
const business = { purpose: "business", audience: "client", permission: "invoices:self", startsNewBusiness: false } as const;
type Route = { purpose: "business" | "original_receipt"; audience: "client"; permission: "invoices:self"; startsNewBusiness: false;
  method: "GET" | "POST"; path: string; summary: string; params: z.AnyZodObject; response: z.ZodTypeAny; query?: z.AnyZodObject; body?: z.ZodTypeAny };
export type InvoiceClientRouteId = "customerBusinessInvoices" | "customerInvoiceOptions" | "customerInvoiceRequest" | "customerInvoiceBook" | "submitCustomerInvoice"
  | "customerInvoiceDownloadAccess" | "recordCustomerInvoiceDownload" | "customerInvoiceReceipt";
export const MULTIMODAL_INVOICE_CLIENT_HTTP: Readonly<Record<InvoiceClientRouteId, Route>> = {
  customerBusinessInvoices: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices", summary: "逐业务复权读取本客户票据及申请", params: scope, query: BusinessReference, response: CustomerBusinessInvoicesSchema },
  customerInvoiceOptions: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices/options", summary: "读取原费用开票额度与可合并的本人费用", params: scope, query: CustomerInvoiceOptionsQuery, response: CustomerInvoiceOptionsSchema },
  customerInvoiceRequest: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices/requests/:recordId", summary: "读取本客户获权业务开票申请", params: record, response: CustomerInvoiceRequestSchema },
  customerInvoiceBook: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices/books/:recordId", summary: "读取本客户真实已匹配原票", params: record, response: CustomerInvoiceBookSchema },
  submitCustomerInvoice: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/invoices/requests", summary: "提交待企业审核的客户蓝票申请", params: scope, body: SubmitCustomerInvoice, response: CustomerInvoiceReceiptSchema },
  customerInvoiceDownloadAccess: { ...business, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices/books/:recordId/files/:attachmentId", summary: "按当前业务与公共文件ACL核实原文件读取范围",
    params: record.extend({ attachmentId: z.string().min(1).max(191) }), response: InvoiceAttachment },
  recordCustomerInvoiceDownload: { ...business, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/invoices/books/:recordId/downloads", summary: "核实原公共文件真实下载完成收据", params: record, body: RecordCustomerInvoiceDownload, response: CustomerInvoiceReceiptSchema },
  customerInvoiceReceipt: { ...business, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices/operations/:operationId", summary: "按当前客户关系读取原申请与下载结果",
    params: scope.extend({ operationId: InvoiceId }), response: CustomerInvoiceReceiptLookupSchema }
};
