/** 轨迹区间只由原实装数量移动构造；到达不结束保管，卸回/交接/交付后不继续跟踪复用资源。 */
import { add, compare, decimal, exact, subtract } from "../../billing/decimal";
import type { CargoMovement } from "../../transport-plans/contracts";
import { planConflict } from "../../transport-plans/rules";
import { assignmentResources } from "../../waybills/rules";
import type { Trip } from "../../waybills/contracts";
import type { CargoTrackingInterval } from "../container-contracts";
import type { ContainersContext } from "./ports";

export type CustodyInterval = CargoTrackingInterval & { waybillId: string; targetRevision: number };
/** 趟次安排从首次scheduled版本读取；其后实际发到不能改写已承运资源。 */
export async function originalTrip(context: ContainersContext, id: string): Promise<Trip> {
  const current = await context.store.waybills.get("trip", id);
  if (!current || current.tenantId !== context.access.tenantId) planConflict("缺少原承运趟次");
  let scheduled: Trip | undefined;
  for (let revision = current.revision; revision >= 1; revision--) {
    const version = await context.store.waybills.version("trip", id, revision);
    if (!version || version.tenantId !== current.tenantId || version.enterpriseId !== current.enterpriseId) planConflict("原趟次缺少准确历史版本");
    if (version.state === "scheduled") scheduled = version;
    else if (scheduled && version.state === "draft") break;
  }
  if (!scheduled) planConflict("缺少原已安排趟次版本"); return scheduled;
}
export function custodyWindows(load: CargoMovement, movements: readonly CargoMovement[]) {
  const ids = new Set(load.to.map(value => value.positionId)), balances = new Map([...ids].map(id => [id, exact(0n)]));
  const related = movements.filter(value => value.from.some(line => ids.has(line.positionId)) || value.to.some(line => ids.has(line.positionId)))
    .sort((a, b) => Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || (a.id === load.id ? -1 : b.id === load.id ? 1 : Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id)));
  let start: string | null = null; const windows: Array<{ from: string; until: string | null }> = [];
  for (const movement of related) {
    if (Date.parse(movement.occurredAt) < Date.parse(load.occurredAt)) planConflict("保管移动早于原实装，须核清原实际时间");
    for (const line of movement.from) if (ids.has(line.positionId)) balances.set(line.positionId, subtract(balances.get(line.positionId)!, decimal(line.quantity)));
    for (const line of movement.to) if (ids.has(line.positionId)) balances.set(line.positionId, add(balances.get(line.positionId)!, decimal(line.quantity)));
    if ([...balances.values()].some(value => compare(value, exact(0n)) < 0)) planConflict("原保管移动出现负量，不能生成可见区间");
    const occupied = [...balances.values()].some(value => compare(value, exact(0n)) > 0);
    if (occupied && start === null) start = movement.occurredAt;
    if (!occupied && start !== null) { if (Date.parse(start) < Date.parse(movement.occurredAt)) windows.push({ from: start, until: movement.occurredAt }); start = null; }
  }
  if (start !== null) windows.push({ from: start, until: null }); return { windows, balances };
}
export async function custodyIntervals(context: ContainersContext, orderId: string, waybillId?: string): Promise<CustodyInterval[]> {
  const order = await context.store.orders.get("order", orderId), movements = await context.store.transportPlans.records(orderId, "movement"),
    positions = await context.store.transportPlans.records(orderId, "position");
  if (!order || order.tenantId !== context.access.tenantId || [...movements, ...positions].some(value => value.tenantId !== order.tenantId || value.orderId !== orderId || value.enterpriseId !== order.enterpriseId)) planConflict("轨迹缺少原订单或准确货物账范围");
  const result: CustodyInterval[] = [], trips = new Map<string, Trip>();
  for (const load of movements.filter(value => value.movementType === "load" && value.source.kind === "waybill" && (!waybillId || value.source.id === waybillId))) {
    const waybill = await context.store.waybills.version("waybill", load.source.id, load.source.revision);
    if (!waybill || waybill.tenantId !== order.tenantId || waybill.orderId !== order.id || waybill.enterpriseId !== order.enterpriseId || !waybill.tripId
      || waybill.state !== "loaded" || waybill.loadedAt !== load.occurredAt || load.to.some(value => !waybill.custodyPositionIds.includes(value.positionId))) planConflict("轨迹须沿原实装运单准确版本");
    let trip = trips.get(waybill.tripId); if (!trip) { trip = await originalTrip(context, waybill.tripId); trips.set(trip.id, trip); }
    if (trip.enterpriseId !== waybill.operatorEnterpriseId) planConflict("原运单与趟次执行企业不符");
    const { windows, balances } = custodyWindows(load, movements);
    for (const [id, balance] of balances) {
      const position = positions.find(value => value.id === id);
      if (!position || position.location.kind !== "waybill" || position.location.waybillId !== waybill.id || compare(decimal(position.quantity), balance) !== 0) planConflict("原保管移动与当前位置量不符");
    }
    const targets = [{ kind: "trip" as const, id: trip.id, revision: trip.revision }, ...assignmentResources(trip.assignment)
      .filter(value => !["road_driver", "air_quota"].includes(value.type)).map(value => ({ kind: "resource" as const, id: value.reference.id, revision: value.reference.version }))];
    for (const target of targets) for (const window of windows) result.push({ tenantId: order.tenantId, orderId, target: { kind: target.kind, id: target.id },
      source: "waybill_custody", sourceId: load.id, sourceRevision: load.revision, waybillId: waybill.id, targetRevision: target.revision, ...window });
  }
  return result;
}
