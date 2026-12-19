/** 查运任务沿普通箱货服务读取实际承载范围；指定运单和箱必须先属于原合同。 */
import { MultimodalError } from "../../contracts";
import { CargoTrackingPage, TrackingQuery } from "../../handovers/containers/contracts";
import type { ContainersContext } from "../../handovers/containers/ports";
import type { Order } from "../contracts";
import { CustomerTransportTaskTracking, type CustomerTransportTrackingFocus } from "./task-contracts";

const unavailable = (): never => { throw new MultimodalError("denied", "原运单或集装箱不属于当前受权运输合同"); };

export async function assertCustomerTrackingFocusIn(context: ContainersContext, order: Order, focus: CustomerTransportTrackingFocus) {
  if (context.principal.audience !== "client" || order.kind !== "transport" || order.tenantId !== context.principal.tenantId
    || context.access.tenantId !== context.principal.tenantId || context.access.userId !== context.principal.subjectId) return unavailable();
  if (focus.kind === "waybill") {
    const bill = await context.store.waybills.get("waybill", focus.id);
    if (!bill || bill.id !== focus.id || bill.tenantId !== order.tenantId || bill.orderId !== order.id || bill.enterpriseId !== order.enterpriseId
      || bill.reverseExecution || bill.state === "draft" || bill.state === "deleted" || bill.state === "cancelled" && bill.assignedAt === null) return unavailable();
  } else if (focus.kind === "container") {
    const bindings = await context.store.containers.bindings({ orderId: order.id, containerId: focus.id });
    if (!bindings.length || bindings.some(value => value.tenantId !== order.tenantId || value.orderId !== order.id || value.containerId !== focus.id))
      return unavailable();
  }
}

export async function readCustomerTaskTrackingIn(context: ContainersContext, order: Order, focus: CustomerTransportTrackingFocus,
  limit: number, read: (context: ContainersContext, query: TrackingQuery) => Promise<unknown>) {
  await assertCustomerTrackingFocusIn(context, order, focus);
  const query = TrackingQuery.parse({ orderId: order.id, offset: 0, limit,
    ...(focus.kind === "waybill" ? { waybillId: focus.id } : {}),
    ...(focus.kind === "container" ? { target: { kind: "container", id: focus.id } } : {}) });
  const result = CargoTrackingPage.parse(await read(context, query));
  if (result.orderId !== order.id) return unavailable();
  return CustomerTransportTaskTracking.parse({ orderId: result.orderId, focus, connectionStatus: result.connectionStatus, offset: 0,
    limit, total: result.total, hasMore: result.total > limit, points: result.points.map(({ authorizedSourceIds: _sources, coordinates: _coordinates, ...point }) => point) });
}
