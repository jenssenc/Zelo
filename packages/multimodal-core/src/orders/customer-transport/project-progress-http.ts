import type { CorePrincipal } from "@rental-os/core-contracts";
import { CustomerTransportOrderParams } from "./contracts";
import { CUSTOMER_PROJECT_TRANSPORT_PATH, CustomerProjectTransportProgress, CustomerProjectTransportQuery } from "./project-progress-contracts";
import type { CustomerProjectTransportService } from "./project-progress";

export const CUSTOMER_PROJECT_TRANSPORT_HTTP = {
  customerProjectTransportProgress: { method: "GET", path: CUSTOMER_PROJECT_TRANSPORT_PATH, audience: "client", permission: "orders:self",
    purpose: "business", startsNewBusiness: false, summary: "按原共同项目读取货主有权查看的各合同运段、运单和原运踪",
    params: CustomerTransportOrderParams, query: CustomerProjectTransportQuery, response: CustomerProjectTransportProgress }
} as const;

export function readCustomerProjectTransportProgressHttp(service: Pick<CustomerProjectTransportService, "read">, principal: CorePrincipal, params: unknown, query: unknown) {
  const fields = query && typeof query === "object" && !Array.isArray(query)
    ? Object.fromEntries(Object.entries(query).map(([key, value]) => [key, typeof value === "string" && /^\d{1,16}$/u.test(value) ? Number(value) : value])) : query;
  return service.read(principal, CustomerTransportOrderParams.parse(params).id, CustomerProjectTransportQuery.parse(fields ?? {}));
}
