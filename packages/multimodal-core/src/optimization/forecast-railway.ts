/** 铁路供给只定位原请车、批复与容量版本；不创建班期、配车或另一份占用账。 */
import { compare, decimal } from "../billing/decimal";
import { planConflict, sumQuantity } from "../transport-plans/rules";
import type { Booking } from "../waybills/booking-contracts";
import { railwayBookingOriginalIn } from "../waybills/rail-requests/source";
import type { TransportRecord } from "../transport-resources/contracts";
import type { ForecastContext } from "./forecast-ports";
import type { ForecastReference } from "./forecast-contracts";
import type { ForecastOriginalServices } from "./forecast-source-access";
import { forecastRef } from "./forecast-source-access";
import { optimizationHash } from "./observe";

export interface ForecastRailwayMapping {
  complete: boolean;
  schedules: TransportRecord[];
  references: ForecastReference[];
  issues: string[];
}
export async function forecastRailwayMappingIn(context: ForecastContext, booking: Booking, now: Date,
  original: ForecastOriginalServices): Promise<ForecastRailwayMapping> {
  await original.waybills.assertReadIn(context, booking.enterpriseId, { kind: "booking", value: booking });
  const request = booking.railwayRequest;
  if (!request || booking.requestedSchedule !== null) planConflict("原铁路预测缺少独立请车来源");
  await railwayBookingOriginalIn(original.waybills.workflow, context, booking);
  if (new Set(request.allocations.map(value => value.operationId)).size !== request.allocations.length)
    planConflict("原请车批复操作引用重复");
  const schedules: TransportRecord[] = [], references: ForecastReference[] = [forecastRef("booking", booking)], issues: string[] = [];
  let complete = ["confirmed", "allocated"].includes(booking.state) && request.allocations.length > 0;
  const currentCapacities = await context.store.waybills.capacities({ bookingId: booking.id });
  if (new Set(currentCapacities.map(value => value.id)).size !== currentCapacities.length
    || currentCapacities.some(value => value.tenantId !== booking.tenantId || value.enterpriseId !== booking.enterpriseId || value.bookingId !== booking.id))
    planConflict("原铁路批复占用范围或唯一记录不符");
  if (!["confirmed", "allocated"].includes(booking.state)) issues.push("原请车仍未确认、结果未知或取消待核");
  for (const allocation of request.allocations) {
    const operation = await context.store.waybills.operation(allocation.operationId);
    if (operation.status !== "recorded" || operation.receipt.action !== "record_rail_allocation"
      || operation.receipt.tenantId !== booking.tenantId || operation.receipt.enterpriseId !== booking.enterpriseId
      || operation.receipt.actorId !== allocation.userId) planConflict("铁路预测缺少原配车批复收据");
    const receipt = operation.receipt, bookRef = receipt.records.find(value => value.kind === "booking" && value.id === booking.id);
    if (!bookRef) planConflict("原配车收据缺少本次请车引用");
    const version = await context.store.waybills.version("booking", booking.id, bookRef.revision);
    const saved = version?.railwayRequest?.allocations.find(value => value.operationId === allocation.operationId);
    if (!version || version.tenantId !== booking.tenantId || version.enterpriseId !== booking.enterpriseId || version.state !== bookRef.state
      || !saved || optimizationHash(saved) !== optimizationHash(allocation)) planConflict("原配车批复与准确请车版本不一致");
    const schedule = await context.store.transportResources.version(allocation.schedule), current = await context.store.transportResources.get(allocation.schedule.id);
    if (!schedule || !current || schedule.tenantId !== booking.tenantId || current.tenantId !== booking.tenantId
      || schedule.enterpriseId !== booking.enterpriseId || current.enterpriseId !== booking.enterpriseId
      || schedule.data.kind !== "schedule" || schedule.data.mode !== "rail"
      || optimizationHash(schedule.data.from) !== optimizationHash(request.source.from)
      || optimizationHash(schedule.data.to) !== optimizationHash(request.source.to)) planConflict("原配车班期或铁路节点版本缺失");
    if (current.publishedVersion !== allocation.schedule.version) {
      complete = false; issues.push("配车批复仍绑定旧班期版本，须核原改期与占用");
    }
    if (Date.parse(allocation.confirmedAt) > now.getTime() || Date.parse(allocation.recordedAt) > now.getTime()) {
      complete = false; issues.push("配车批复超出本次观察截止时间");
    }
    const units = new Set<string>();
    for (const id of allocation.capacityReservationIds) {
      const ref = receipt.records.find(value => value.kind === "capacity" && value.id === id);
      if (!ref) planConflict("原配车收据缺少本批容量引用");
      const value = await context.store.waybills.version("capacity", id, ref.revision);
      const expected = value?.unit === "wagon" ? String(allocation.confirmedWagons) : allocation.capacities.find(row => row.unit === value?.unit)?.quantity;
      if (!value || value.tenantId !== booking.tenantId || value.enterpriseId !== booking.enterpriseId || value.bookingId !== booking.id
        || value.railwayAllocationOperationId !== allocation.operationId || value.tripId !== null || value.waybillId !== null
        || value.state !== "reserved" || ref.state !== value.state || optimizationHash(value.target) !== optimizationHash(allocation.schedule)
        || value.from !== schedule.data.departureAt || value.until !== schedule.data.arrivalAt || expected === undefined
        || compare(decimal(value.quantity), decimal(expected)) !== 0 || units.has(value.unit)) planConflict("原铁路批次容量与批复版本不一致");
      units.add(value.unit);
      const active = currentCapacities.filter(row => row.state !== "released" && row.railwayAllocationOperationId === allocation.operationId
        && row.unit === value.unit && optimizationHash(row.target) === optimizationHash(value.target));
      if (compare(sumQuantity(active, row => row.quantity), decimal(expected)) > 0) planConflict("原铁路本批有效占用超过已确认批复");
    }
    if (units.size !== allocation.capacities.length + 1 || !units.has("wagon")) planConflict("原铁路批复容量维度未完整保存");
    schedules.push(schedule); references.push(forecastRef("transport", schedule), forecastRef("transport", current));
  }
  for (const requested of booking.requested) {
    const approved = sumQuantity(request.allocations.flatMap(value => value.capacities).filter(value => value.unit === requested.unit), value => value.quantity);
    if (compare(approved, decimal(requested.quantity)) > 0) planConflict("累计铁路批复超过原请车量");
    if (compare(approved, decimal(requested.quantity)) !== 0) complete = false;
  }
  if (!complete && !issues.length) issues.push("原请车仍有未明确批复的容量，不能将剩余量分派给某一班期");
  return { complete, schedules, references, issues: [...new Set(issues)] };
}
