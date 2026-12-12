/** 本人运单进度经原控制器和Guard读取；路径不接受租户、企业或委托参数。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CustomerTransportOrderParams, CustomerTransportProgress, CustomerTransportQuery } from "./contracts";
import type { CustomerOrderTransportService } from "./service";

export const CUSTOMER_TRANSPORT_PROGRESS_HTTP = {
  customerOrderTransportProgress: { method: "GET", path: "my/transport/orders/:id/progress", audience: "client", permission: "orders:self",
    purpose: "business", startsNewBusiness: false, summary: "读取本人原运输合同的分段进度、可见运单及可选原项目余额",
    params: CustomerTransportOrderParams, query: CustomerTransportQuery, response: CustomerTransportProgress }
} as const;

export function readCustomerTransportProgressHttp(service: Pick<CustomerOrderTransportService, "read">, principal: CorePrincipal, params: unknown, query: unknown) {
  const value = Object.fromEntries(Object.entries(z.record(z.unknown()).parse(query ?? {}))
    .map(([key, value]) => [key, typeof value === "string" && /^\d{1,16}$/u.test(value) ? Number(value) : value]));
  return service.read(principal, CustomerTransportOrderParams.parse(params).id, CustomerTransportQuery.parse(value));
}
