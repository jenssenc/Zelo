/** 浏览器只消费已登记的本人订单进度及当前页面版本；不加载服务端或改变运单。 */
import { ClientError, type ClientLifetime, type ClientScope } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../client";
import { CustomerTransportOrderParams, CustomerTransportProgress, CustomerTransportQuery } from "./contracts";
export type { CustomerTransportProgress } from "./contracts";

export function createCustomerOrderTransportClient(http: OrdersClientRequest) {
  return async (order: { id: string; revision: number }, offset: number, scope: ClientScope, lifetime: ClientLifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const { id } = CustomerTransportOrderParams.parse({ id: order.id });
    const query = CustomerTransportQuery.parse({ expectedOrderRevision: order.revision, offset });
    const raw = await http.request(`/my/transport/orders/${id}/progress`, { method: "get", query }, lifetime);
    lifetime.assertCurrent();
    const value = CustomerTransportProgress.parse(raw);
    if (value.orderId !== id || value.orderRevision !== order.revision || value.waybills.length > query.limit
      || value.waybills.length !== Math.min(query.limit, Math.max(0, value.totalWaybills - query.offset))
      || new Set(value.waybills.map(row => row.id)).size !== value.waybills.length) throw new ClientError("unavailable");
    return { ...value, previous: query.offset ? Math.max(0, query.offset - query.limit) : null,
      next: query.offset + query.limit < value.totalWaybills ? query.offset + query.limit : null };
  };
}
