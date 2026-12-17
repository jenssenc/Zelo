/** 普通货主从原订单可见运单收窄轨迹；复用原进度、轨迹合同和当前读权，不创建任务或推断运输结果。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientRoute } from "@rental-os/platform-client-contracts";
import { createCustomerOrderTransportClient, type CustomerTransportProgress } from "@rental-os/multimodal-core/client-transport-progress";
import { createTransportTrackingClientPort } from "@rental-os/multimodal-core/client-tracking";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

const Id = z.string().uuid(), Revision = z.number().int().positive(), Offset = z.number().int().min(0).max(1000000);
const trackingRoute = "transport-tracking";
type Order = { id: string; revision: number };
type Waybill = CustomerTransportProgress["waybills"][number];

/** 只生成原已登记目的地；URL中的订单版本和页码是读取依据，不是权限。 */
export function customerWaybillTrackingDestination(order: Order, waybill: Waybill, progressOffset: number): ClientDestination {
  return { routeId: trackingRoute, params: { orderId: Id.parse(order.id), waybillId: Id.parse(waybill.id),
    orderRevision: String(Revision.parse(order.revision)), progressOffset: String(Offset.parse(progressOffset)) } };
}

export function createCustomerWaybillTrackingPort(http: OrdersClientRequest): ReturnType<typeof createTransportTrackingClientPort> {
  const original = createTransportTrackingClientPort(http), progress = createCustomerOrderTransportClient(http);
  const tracking: ClientRoute["load"] = async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    if (request.params.waybillId === undefined) {
      if (request.params.orderRevision !== undefined || request.params.progressOffset !== undefined) throw new ClientError("unavailable");
      return original.tracking(request, scope, lifetime);
    }
    const order = { id: Id.parse(request.params.orderId), revision: Revision.parse(Number(request.params.orderRevision)) };
    const waybillId = Id.parse(request.params.waybillId), progressOffset = Offset.parse(Number(request.params.progressOffset));
    const current = async () => {
      const page = await progress(order, progressOffset, scope, lifetime);
      lifetime.assertCurrent();
      const row = page.waybills.find(value => value.id === waybillId);
      if (!row) throw new ClientError("stale");
      return row;
    };
    const selected = await current();
    let reads = 0;
    const page = await createTransportTrackingClientPort({ async request(path, input, life) {
      if (life !== lifetime || path !== "/my/transport/tracking" || input.method !== "get" || input.query?.orderId !== order.id || ++reads !== 1)
        throw new ClientError("denied");
      // 原普通HTTP已有waybillId收窄合同。客户端仍解码同一原轨迹投影，不在浏览器按时间/号码猜分段。
      return http.request(path, { ...input, query: { ...input.query, waybillId: selected.id } }, life);
    } }).tracking(request, scope, lifetime);
    lifetime.assertCurrent();
    if (reads !== 1) throw new ClientError("unavailable");
    const after = await current();
    if (JSON.stringify(after) !== JSON.stringify(selected)) throw new ClientError("stale");
    const focus = customerWaybillTrackingDestination(order, after, progressOffset).params!;
    const items = page.items.map(item => {
      if (item.id !== "previous" && item.id !== "next") return item;
      if (item.destination?.routeId !== trackingRoute || item.destination.params?.orderId !== order.id) throw new ClientError("unavailable");
      return { ...item, destination: { ...item.destination, params: { ...item.destination.params, ...focus } } };
    });
    return { ...page, title: `运单货物轨迹 · ${after.number}`,
      description: "仅显示本运单实际承载期间的原定位或站点记录。外部定位未接入，到达不代表签收。",
      emptyText: "尚无本运单承载期间可见的原定位或站点记录。", items };
  };
  return { ...original, tracking };
}
