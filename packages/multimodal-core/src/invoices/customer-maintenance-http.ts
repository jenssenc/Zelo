/** 原客户申请的修订、重提与撤回；中心以同一invoices:self Guard接customer.reviseRequest/decideRequest。 */
import { CustomerFinanceTarget } from "../settlements/customer-contracts";
import { InvoiceId } from "./contracts";
import { CustomerInvoiceReceiptSchema, DecideCustomerInvoiceRequest, ReviseCustomerInvoiceRequest } from "./customer-contracts";
const scope = CustomerFinanceTarget.extend({ recordId: InvoiceId });
const base = { purpose: "business", audience: "client", permission: "invoices:self", startsNewBusiness: false, method: "POST", params: scope, response: CustomerInvoiceReceiptSchema } as const;
export const INVOICE_CUSTOMER_MAINTENANCE_HTTP = {
  reviseCustomerInvoiceRequest: { ...base, path: "enterprises/:enterpriseId/customers/:customerId/invoices/requests/:recordId/revision", body: ReviseCustomerInvoiceRequest },
  decideCustomerInvoiceRequest: { ...base, path: "enterprises/:enterpriseId/customers/:customerId/invoices/requests/:recordId/decision", body: DecideCustomerInvoiceRequest }
} as const;
