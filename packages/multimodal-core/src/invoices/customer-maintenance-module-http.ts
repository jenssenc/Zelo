/** 客户原申请维护的静态路由贡献；复用原合同和服务，不建立第二份申请或权限。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../subdomains/contracts";
import { INVOICE_CUSTOMER_MAINTENANCE_HTTP } from "./customer-maintenance-http";
import type { InvoiceCustomerService } from "./customer";

export const INVOICE_MAINTENANCE_HTTP = {
  reviseCustomerInvoiceRequest: { ...INVOICE_CUSTOMER_MAINTENANCE_HTTP.reviseCustomerInvoiceRequest, summary: "客户修订本人原开票申请并保存草稿" },
  decideCustomerInvoiceRequest: { ...INVOICE_CUSTOMER_MAINTENANCE_HTTP.decideCustomerInvoiceRequest, summary: "客户重提或撤回本人原开票申请" }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export function createInvoiceMaintenanceHttpHandlers(service: InvoiceCustomerService) {
  return {
    reviseCustomerInvoiceRequest(principal: CorePrincipal, params: unknown, input: unknown) {
      const route = INVOICE_MAINTENANCE_HTTP.reviseCustomerInvoiceRequest, value = route.params.parse(params);
      return service.reviseRequest(principal, value.enterpriseId, value.customerId, value.recordId, route.body.parse(input));
    },
    decideCustomerInvoiceRequest(principal: CorePrincipal, params: unknown, input: unknown) {
      const route = INVOICE_MAINTENANCE_HTTP.decideCustomerInvoiceRequest, value = route.params.parse(params);
      return service.decideRequest(principal, value.enterpriseId, value.customerId, value.recordId, route.body.parse(input));
    }
  };
}
