/** 项目运踪使用普通货主页面及已登记的原合同链接。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import { Id } from "../../enterprise-contracts";
import type { OrdersClientRequest } from "../client";
import { CUSTOMER_PROJECT_TRACKING_ROUTE, CUSTOMER_PROJECT_TRANSPORT_PATH, CustomerProjectTransportOverview, CustomerProjectTransportQuery,
  type CustomerProjectContractUsage } from "./project-progress-contracts";

const modes = { road: "公路", rail: "铁路", water: "水路", air: "航空" };
const pointKinds = { position: "原定位", station_event: "站点事件", manual: "人工记录" };
const deliveries = { not_confirmed: "未确认货物交付", partially_delivered: "部分货物已交付", delivered: "合同货物已交付" };
const boxStates = { in_use: "用箱中，尚未归还", awaiting_receipt: "已呈交，待场站实收", return_rejected: "场站拒收，尚未归还", returned: "实际归还已确认" };

function contractUsageItems(orderId: string, usage: CustomerProjectContractUsage): ClientItem[] {
  const items: ClientItem[] = [], id = (key: string) => `${orderId}:equipment:${key}`;
  if (usage.status === "unavailable") return [{ id: id("evidence"), title: "交付与用箱", detail: "原履约或用箱凭据暂无法核对，请回原合同查看。" }];
  items.push({ id: id("delivery"), title: "货物交付", status: deliveries[usage.delivery] });
  if (usage.status === "not_agreed") {
    items.push({ id: id("return"), title: "用箱与归还", detail: "原成交报价未约定本客户可核对的还箱责任或用箱费用。" });
    return items;
  }
  if (usage.status === "awaiting_original_records")
    items.push({ id: id("return"), title: "用箱与归还", status: "原装箱和用箱周期待核" });
  else {
    const { in_use, awaiting_receipt, return_rejected, returned } = usage.observed;
    const groups = [[in_use, "用箱中"], [awaiting_receipt, "待场站实收"], [return_rejected, "拒收待处理"], [returned, "实际已归还"]] as const;
    const total = in_use + awaiting_receipt + return_rejected + returned;
    items.push({ id: id("return"), title: "用箱与归还", detail: `本合同已核 ${total} 箱：${groups.filter(([n]) => n > 0)
      .map(([n, label]) => `${label} ${n} 箱`).join("；")}${usage.boxes.length < total ? "。其余记录可回本合同查看。" : "。"}` });
    for (const row of usage.boxes) items.push({ id: id(row.id), title: `${row.box.registry} ${row.box.identifier} · ${row.box.containerType}`,
      status: boxStates[row.state], detail: `归还场站：${row.returnStation}；约定期限：${new Date(row.dueAt).toLocaleString("zh-CN")}` });
  }
  if (usage.agreedUseCharges) items.push({ id: id("charge"), title: "用箱费用", detail: "本合同有用箱费用约定；实际费用及结清情况以原账单为准。" });
  return items;
}

export function createCustomerProjectTrackingLoad(http: OrdersClientRequest): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const id = Id.parse(request.params.id), query = CustomerProjectTransportQuery.parse({ offset: Number(request.params.offset ?? 0),
      expectedProjectRevision: request.params.revision === undefined ? undefined : Number(request.params.revision) });
    const page = CustomerProjectTransportOverview.parse(await http.request(`/${CUSTOMER_PROJECT_TRANSPORT_PATH.replace(":id", id)}`, { method: "get", query }, lifetime));
    lifetime.assertCurrent();
    if (page.projectId !== id || page.offset !== query.offset || query.expectedProjectRevision !== undefined && page.projectRevision !== query.expectedProjectRevision)
      throw new ClientError("unavailable");
    const items: ClientItem[] = [];
    for (const { number, state, progress, tracking, containerUsage } of page.rows) {
      const segments = progress.currentPlan?.segments ?? [], planModes = [...new Set(segments.map(value => modes[value.mode]))].join("、");
      const planUntil = segments.map(segment => segment.arrivalUntil).sort((a, b) => Date.parse(b) - Date.parse(a))[0];
      items.push({ id: progress.orderId, title: number, status: state === "cancelled" ? "合同已取消" : undefined,
        detail: `${planModes ? `已确认计划：${planModes}；计划最晚到达 ${planUntil}。` : "暂无当前已确认计划。"}本合同 ${progress.totalWaybills} 份运单，${tracking.total} 条运踪记录。`,
        destination: { routeId: "transport-order", params: { id: progress.orderId } } });
      if (containerUsage) items.push(...contractUsageItems(progress.orderId, containerUsage));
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
    return { title: `项目运踪 · ${page.number}`, description: `${page.mode === "MULTI_DIRECT" ? "多直接合同" : "单主承运"}。按合同分组展示近期实际运单和位置记录。${page.rows.some(row => row.containerUsage) ? "交付、还箱与费用约定分开列出。" : ""}外部定位未接入，运踪不代表预计到达或签收。`,
      actionBasis: JSON.stringify({ kind: "customer_project_tracking", id: page.projectId, revision: page.projectRevision, offset: page.offset }),
      items, emptyText: "暂无可查看的合同运踪。" };
  };
}
