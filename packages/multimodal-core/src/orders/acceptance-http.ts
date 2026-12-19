/** 原受理/成交凭据的纯HTTP声明与只读handler；根沿子域贡献挂载，不在根平铺业务实现。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { OrderAcceptanceParams, OrderAcceptanceQuery, OrderAcceptanceView } from "./acceptance-contracts";
import type { OrderAcceptancePort } from "./acceptance-services";
export const ORDER_ACCEPTANCE_HTTP = {
  orderAcceptance: { method: "GET", path: "enterprises/:enterpriseId/orders/order/:id/acceptance", audience: "operator", permission: "orders:read",
    purpose: "original_receipt", startsNewBusiness: false, summary: "读取本企业运输合同的原受理和客户成交凭据",
    params: OrderAcceptanceParams, query: OrderAcceptanceQuery, response: OrderAcceptanceView }
} as const;
export function createOrderAcceptanceHttpHandlers(service: OrderAcceptancePort) {
  return { orderAcceptance(principal: CorePrincipal, params: unknown, raw: unknown) {
    const scope = OrderAcceptanceParams.parse(params), query = Object.fromEntries(Object.entries(z.record(z.unknown()).parse(raw ?? {}))
      .map(([key, value]) => [key, typeof value === "string" && /^\d{1,16}$/u.test(value) ? Number(value) : value]));
    return service.read(principal, scope.enterpriseId, scope.id, OrderAcceptanceQuery.parse(query));
  } };
}
