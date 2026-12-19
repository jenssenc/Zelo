/** 本人运输轨迹消费公共客户HTTP和会话寿命；不导入服务端授权、数量服务或Node模块。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "../../orders/client";
import { createCustomerProjectTrackingLoad } from "../../orders/customer-transport/project-progress-client";
import { CargoTrackingPage } from "./contracts";
export { CUSTOMER_PROJECT_TRACKING_ROUTE } from "../../orders/customer-transport/project-progress-contracts";
export function createTransportTrackingClientPort(http: OrdersClientRequest) {
  const tracking: ClientRoute["load"] = async (request, scope, lifetime) => {
    lifetime.assertCurrent(); if (scope.principal.audience !== "client") throw new ClientError("denied");
    const orderId = z.string().uuid().parse(request.params.orderId), offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0)),
      from = request.params.from ? z.string().datetime().parse(request.params.from) : undefined, until = request.params.until ? z.string().datetime().parse(request.params.until) : undefined;
    const result = CargoTrackingPage.parse(await http.request("/my/transport/tracking", { method: "get", query: { orderId, offset, limit: 50, from, until } }, lifetime));
    lifetime.assertCurrent(); if (result.orderId !== orderId) throw new ClientError("unavailable");
    const labels = { position: "原定位点", station_event: "站点事件", manual: "人工记录" }, quality = { reported: "来源报告", verified: "已核实", suspect: "待核疑点", invalid: "原数据无效" };
    const items: ClientItem[] = result.points.map(value => ({ id: value.id, title: `${labels[value.kind]} · ${value.occurredAt}`, status: quality[value.quality],
      detail: `来源 ${value.provider}；接收 ${value.receivedAt}；${value.displayCoordinates ? `${value.displayCoordinates.latitude}, ${value.displayCoordinates.longitude} (${value.displayCoordinates.system})` : value.node ? "原节点事件，无坐标" : "无可用坐标"}` }));
    const params = { orderId, ...(from ? { from } : {}), ...(until ? { until } : {}) };
    if (offset) items.push({ id: "previous", title: "上一页", destination: { routeId: "transport-tracking", params: { ...params, offset: String(Math.max(0, offset - 50)) } } });
    if (offset + 50 < result.total) items.push({ id: "next", title: "下一页", destination: { routeId: "transport-tracking", params: { ...params, offset: String(offset + 50) } } });
    return { title: "本单货物轨迹", description: "外部定位未接入。仅展示本单真实装拆或承载期间的来源记录；站点事件不连成连续GPS轨迹，到达不代表签收。", items, emptyText: "尚无本单可见的原定位或站点记录。" };
  };
  return { tracking, projectTracking: createCustomerProjectTrackingLoad(http) };
}
