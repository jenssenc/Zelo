/** 本人合同只读入口；没有按裸箱号查询其他周期的参数。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { z } from "zod";
import { Id } from "../../enterprise-contracts";
import { CustomerContainerUsage } from "./customer-contracts";
import type { CustomerContainerUsageService } from "./customer";

export const CUSTOMER_CONTAINER_USAGE_HTTP = { customerContainerUsage: { method: "GET", audience: "client", permission: "orders:self",
  purpose: "business", startsNewBusiness: false, path: "my/transport/orders/:orderId/container-usage",
  params: z.object({ orderId: Id }).strict(), response: CustomerContainerUsage, summary: "读取本人合同的原用箱与归还事实" } } as const;
export function readCustomerContainerUsageHttp(service: Pick<CustomerContainerUsageService,"read">, principal: CorePrincipal, params: unknown) {
  return service.read(principal, CUSTOMER_CONTAINER_USAGE_HTTP.customerContainerUsage.params.parse(params).orderId);
}
