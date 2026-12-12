/** 原申请下的分票动作与关系读取；准备只读，人工确认占用整体转换，客户仅看本人关系。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { InvoiceId } from "../contracts";
import { CommitInvoiceRequestSplit, PrepareInvoiceRequestSplit, InvoiceRequestSplitPreparation, InvoiceRequestSplitReceipt,
  InvoiceRequestSplitLookup, InvoiceRequestSplitFamilyLookup, CustomerInvoiceRequestSplitLookup } from "./contracts";
import type { InvoiceRequestSplitService } from "./service";

const enterprise = z.object({ enterpriseId: InvoiceId }).strict(), parent = enterprise.extend({ requestId: InvoiceId }).strict(),
  customer = parent.extend({ customerId: InvoiceId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
export const INVOICE_REQUEST_SPLIT_HTTP = {
  prepareInvoiceRequestSplit: { ...base, method: "POST", path: "enterprises/:enterpriseId/invoices/requests/:requestId/split/prepare",
    permission: "invoices:read", summary: "只读核对已审核原申请、分票价税守恒和可转换占用", params: parent,
    body: PrepareInvoiceRequestSplit, response: InvoiceRequestSplitPreparation },
  commitInvoiceRequestSplit: { ...base, method: "POST", path: "enterprises/:enterpriseId/invoices/requests/:requestId/split",
    permission: "invoices:review", summary: "人工整体拆分未外发审批并原子转换到子申请占用", params: parent,
    body: CommitInvoiceRequestSplit, response: InvoiceRequestSplitReceipt },
  invoiceRequestSplitFamily: { ...base, method: "GET", path: "enterprises/:enterpriseId/invoices/requests/:requestId/split",
    permission: "invoices:read", summary: "读取原分票关系、不可变审批与当前子申请", params: parent, response: InvoiceRequestSplitFamilyLookup },
  invoiceRequestSplitReceipt: { ...base, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/invoices/request-splits/operations/:operationId",
    permission: "invoices:read", summary: "仅回读本人原分票收据，不再生成子申请", params: enterprise.extend({ operationId: InvoiceId }).strict(), response: InvoiceRequestSplitLookup },
  customerInvoiceRequestSplitFamily: { ...base, audience: "client", method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/invoices/requests/:requestId/split",
    permission: "invoices:self", summary: "客户只读本人原申请与分票子申请关系，不含内部依据", params: customer, response: CustomerInvoiceRequestSplitLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createInvoiceRequestSplitHttpHandlers(service: InvoiceRequestSplitService) {
  return {
    prepareInvoiceRequestSplit(principal: CorePrincipal, params: unknown, body: unknown) { const value = parent.parse(params);
      return service.prepare(principal, value.enterpriseId, value.requestId, PrepareInvoiceRequestSplit.parse(body)); },
    commitInvoiceRequestSplit(principal: CorePrincipal, params: unknown, body: unknown) { const value = parent.parse(params);
      return service.split(principal, value.enterpriseId, value.requestId, CommitInvoiceRequestSplit.parse(body)); },
    invoiceRequestSplitFamily(principal: CorePrincipal, params: unknown) { const value = parent.parse(params);
      return service.family(principal, value.enterpriseId, value.requestId); },
    invoiceRequestSplitReceipt(principal: CorePrincipal, params: unknown) { const value = INVOICE_REQUEST_SPLIT_HTTP.invoiceRequestSplitReceipt.params.parse(params);
      return service.originalReceipt(principal, value.enterpriseId, value.operationId); },
    customerInvoiceRequestSplitFamily(principal: CorePrincipal, params: unknown) { const value = customer.parse(params);
      return service.customerFamily(principal, value.enterpriseId, value.customerId, value.requestId); }
  };
}
