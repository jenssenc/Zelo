/** 项目运踪使用普通货主页面及已登记的原合同链接。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import { Id } from "../../enterprise-contracts";
import type { OrdersClientRequest } from "../client";
import { CUSTOMER_PROJECT_TRACKING_ROUTE, CUSTOMER_PROJECT_TRANSPORT_PATH, CustomerProjectTransportProgress, CustomerProjectTransportQuery } from "./project-progress-contracts";

const modes = { road: "公路", rail: "铁路", water: "水路", air: "航空" };
const pointKinds = { position: "原定位", station_event: "站点事件", manual: "人工记录" };

export function createCustomerProjectTrackingLoad(http: OrdersClientRequest): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const id = Id.parse(request.params.id), query = CustomerProjectTransportQuery.parse({ offset: Number(request.params.offset ?? 0),
      expectedProjectRevision: request.params.revision === undefined ? undefined : Number(request.params.revision) });
    const page = CustomerProjectTransportProgress.parse(await http.request(`/${CUSTOMER_PROJECT_TRANSPORT_PATH.replace(":id", id)}`, { method: "get", query }, lifetime));
    lifetime.assertCurrent();
    if (page.projectId !== id || page.offset !== query.offset || query.expectedProjectRevision !== undefined && page.projectRevision !== query.expectedProjectRevision)
      throw new ClientError("unavailable");
    const items: ClientItem[] = [];
    for (const { number, state, progress, tracking } of page.rows) {
      const segments = progress.currentPlan?.segments ?? [], planModes = [...new Set(segments.map(value => modes[value.mode]))].join("、");
      const planUntil = segments.map(segment => segment.arrivalUntil).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
      items.push({ id: progress.orderId, title: number, status: state === "cancelled" ? "合同已取消" : undefined,
        detail: `${planModes ? `已确认计划：${planModes}；计划最晚到达 ${planUntil}。` : "暂无当前已确认计划。"}本合同 ${progress.totalWaybills} 份运单，${tracking.total} 条运踪记录。`,
        destination: { routeId: "transport-order", params: { id: progress.orderId } } });
      for (const bill of progress.waybills) {
        const times = [bill.loadedAt && `实际装载 ${bill.loadedAt}`, bill.departedAt && `实际发运 ${bill.departedAt}`, bill.arrivedAt && `实际到达 ${bill.arrivedAt}`].filter(Boolean);
        items.push({ id: bill.id, title: `${bill.number} · ${bill.segmentTitle}`, detail: `${modes[bill.mode]}；${times.length ? times.join("；") : "尚无装、发、到记录"}` });
      }
      for (const point of tracking.points) items.push({ id: `${progress.orderId}:${point.id}`, title: `${pointKinds[point.kind]} · ${point.occurredAt}`,
        detail: `来源 ${point.provider}；${point.displayCoordinates ? `${point.displayCoordinates.latitude}, ${point.displayCoordinates.longitude} (${point.displayCoordinates.system})` : point.node ? "原站点记录，无坐标" : "无可用坐标"}` });
      if (tracking.total) items.push({ id: `tracking-${progress.orderId}`, title: "查看本合同全部运踪",
        destination: { routeId: "transport-tracking", params: { orderId: progress.orderId } } });
    }
    for (const [offset, key, title] of [[page.previousOffset, "prev", "上一页合同"], [page.nextOffset, "next", "下一页合同"]] as const)
      if (offset !== null) items.push({ id: key, title, destination: { routeId: CUSTOMER_PROJECT_TRACKING_ROUTE,
        params: { id, offset: String(offset), revision: String(page.projectRevision) } } });
    if (!page.rows.length && items.length) items.unshift({ id: "no-visible-contracts", title: "本页没有可查看的合同运踪" });
    return { title: `项目运踪 · ${page.number}`, description: `${page.mode === "MULTI_DIRECT" ? "多直接合同" : "单主承运"}。按合同分组展示近期实际运单和位置记录。外部定位未接入，运踪不代表预计到达或签收。`,
      actionBasis: JSON.stringify({ kind: "customer_project_tracking", id: page.projectId, revision: page.projectRevision, offset: page.offset }),
      items, emptyText: "暂无可查看的合同运踪。" };
  };
}
