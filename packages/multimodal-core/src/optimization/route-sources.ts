/** 只读取当前企业已发布线路、原确认班期和已排趟次；完整性和原版本进入建议依据。 */
import { MultimodalError } from "../contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, quantity } from "../transport-plans/rules";
import { compare, decimal, divide, multiply } from "../billing/decimal";
import type { Order, DemandCargo } from "../orders/contracts";
import { activeOrderAllocations } from "../orders/contract-obligations";
import type { RouteLeg, TransportRecord } from "../transport-resources/contracts";
import type { Trip } from "../waybills/contracts";
import type { OptimizationContext } from "./ports";
import type { OptimizationReference } from "./contracts";
import type { PreviewRouteSearch } from "./route-contracts";
import type { RouteSearchServices } from "./route-ports";
import { forecastPages } from "./forecast-source-utils";
import { forecastQuantity } from "./forecast-demand-source";
import { optimizationHash } from "./observe";
export const routeRef = (kind: OptimizationReference["kind"], value: { id: string; revision: number }): OptimizationReference => ({ kind, id: value.id, revision: value.revision });
export const routeNodeKey = (value: { id: string; version: number }) => `${value.id}:${value.version}`;
export type RouteEdge = { route: TransportRecord; leg: RouteLeg; legIndex: number };
export type RouteCargo = DemandCargo & { pieces: string | null };
export function routeCargo(order: Order): RouteCargo[] {
  if (order.payload.kind !== "transport") planConflict("非运输合同没有线路候选");
  const payload = order.payload;
  return activeOrderAllocations(order).map(allocation => {
    const line = payload.cargo.find(value => value.lineId === allocation.lineId && value.unit === allocation.unit);
    if (!line || compare(decimal(allocation.quantity), decimal(line.quantity)) > 0 || compare(decimal(line.quantity), decimal("0")) <= 0) planConflict("合同份额与原货物数量不符");
    const scale = (value: string | null) => {
      if (value === null) return null;
      try { return quantity(multiply(decimal(value), divide(decimal(allocation.quantity), decimal(line.quantity)))); }
      catch (error) { if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error; return null; }
    };
    return { ...line, quantity: allocation.quantity, weightTonnes: ["tonne", "kg"].includes(line.unit) ? forecastQuantity(allocation.quantity, line.unit, "tonne") : scale(line.weightTonnes),
      volumeM3: line.unit === "m3" ? allocation.quantity : scale(line.volumeM3), pieces: line.unit === "piece" ? allocation.quantity : null };
  });
}
export async function readRouteSources(context: OptimizationContext, enterpriseId: string, request: PreviewRouteSearch, original: RouteSearchServices) {
  const preference = request.preference ? await context.store.routePreferences?.get(enterpriseId) : undefined;
  if (request.preference && (!preference || preference.tenantId !== context.access.tenantId || preference.enterpriseId !== enterpriseId || preference.id !== request.preference.id
    || preference.revision !== request.preference.revision)) throw new MultimodalError("revision_conflict", "企业排序配置已变化或尚未接入，请重新读取");
  if (preference && optimizationHash(preference.definition) !== optimizationHash({ sort: request.sort, weights: request.weights, maxLegs: request.maxLegs, bufferMinutes: request.bufferMinutes }))
    planConflict("查询条件与所引用企业配置不符；自定义排序须明确使用本次设置");
  const order = await context.store.orders.get("order", request.orderId);
  if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "合同不在当前企业读取范围");
  await original.orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId); expectPlanRevision(order, request.expectedOrderRevision);
  if (order.kind !== "transport" || order.payload.kind !== "transport" || order.state !== "customer_confirmed") planConflict("线路观察须沿原已确认运输合同");
  const contract = order.projectScope ? await original.orders.projects.contractScopeIn(context, order) : null, service = order.projectScope?.service;
  if (service && !["full_transport", "transport_segment"].includes(service.category)) planConflict("独立作业服务不生成运输线路");
  const from = service?.from ?? order.payload.origin.node, to = service?.to ?? order.payload.destination.node;
  if (!from || !to || from.id === to.id) planConflict("原合同尚无明确的运输起讫节点，须在原业务核定");
  const readyFrom = service?.fromAt ?? order.payload.readyFrom, until = service?.untilAt ?? order.payload.requestedArrivalAt;
  const sources: unknown[] = [order, contract?.project ?? null, ...(preference ? [preference] : [])], references: OptimizationReference[] = [routeRef("order", order)], edges: RouteEdge[] = [], schedules: TransportRecord[] = [];
  let complete = true;
  for (const kind of ["reference_route", "service_route", "schedule"] as const) {
    const page = await forecastPages((offset, limit) => context.store.transportResources.page({ kind, ...(kind !== "reference_route" ? { enterpriseId } : {}), offset, limit, sort: "title_asc" }, "published"), row => row.id);
    complete &&= page.complete;
    for (const row of [...page.rows].sort((a, b) => a.id.localeCompare(b.id))) {
      const current = await context.store.transportResources.get(row.id), owner = kind === "reference_route" ? null : enterpriseId;
      if (!current || current.tenantId !== context.access.tenantId || row.tenantId !== context.access.tenantId || current.enterpriseId !== owner || row.enterpriseId !== owner) throw new MultimodalError("denied", "线路来源越出当前企业");
      sources.push([current, row]);
      if (current.publishedVersion !== row.revision || ["withdrawn", "deleted"].includes(current.state) || row.state !== "published") continue;
      references.push(routeRef("transport", row));
      if (row.data.kind === "schedule") schedules.push(row);
      else if (row.data.kind === "reference_route" || row.data.kind === "service_route") row.data.legs.forEach((leg, legIndex) => edges.push({ route: row, leg, legIndex }));
    }
  }
  const page = await forecastPages((offset, limit) => context.store.waybills.page(enterpriseId, { kind: "trip", state: "scheduled", offset, limit }), row => row.value.id);
  complete &&= page.complete; const trips: Trip[] = [];
  for (const row of page.rows) if (row.kind === "trip") { await original.waybills.assertReadIn(context, enterpriseId, row); trips.push(row.value); }
  trips.sort((a, b) => a.id.localeCompare(b.id)); sources.push(trips); references.push(...trips.map(trip => routeRef("trip", trip)));
  return { order, from, to, readyFrom, until, cargo: routeCargo(order), edges, schedules, trips, complete, sources, references };
}
export type RouteSources = Awaited<ReturnType<typeof readRouteSources>>;
