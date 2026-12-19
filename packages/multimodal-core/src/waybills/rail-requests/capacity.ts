/** 分批铁路批复预留原班期确认份额；实际运单仅承接本批，整批车数按共享趟次核一次。 */
import { add, compare, decimal, exact } from "../../billing/decimal";
import { planConflict, positive, quantity, sumQuantity } from "../../transport-plans/rules";
import type { Booking } from "../booking-contracts";
import type { CapacityReservation, Trip, Waybill, WaybillRecord } from "../contracts";
import type { WaybillsWorkflow } from "../context";
import type { WaybillsContext } from "../ports";
import type { WaybillResources } from "../resources";
import type { z } from "zod";
import type { RecordRailAllocation } from "./contracts";

export async function reserveRailwayAllocationIn(resources: WaybillResources, context: WaybillsContext, booking: Booking,
  command: z.infer<typeof RecordRailAllocation>) {
  const request = booking.railwayRequest, plan = request?.internalPlan;
  if (!request || !plan || request.allocations.some(value => value.allocationReference === command.allocationReference))
    planConflict("铁路批复须有原内部计划，重复批复须沿同一原号核对");
  if (request!.allocations.reduce((sum, value) => sum + value.confirmedWagons, command.confirmedWagons) > plan!.requestedWagons)
    planConflict("分批累计确认车数超过本次原请车计划，须另取得真实变更依据");
  await context.store.waybills.lockResources([command.schedule.id]);
  const schedule = await resources.published(context, command.schedule, booking.enterpriseId), data = schedule.data;
  if (data.kind !== "schedule" || data.mode !== "rail" || data.movementState === "cancelled" || data.capacityBasis === "reported"
    || schedule.source.confirmation !== "confirmed" || !schedule.source.confirmedAt || Date.parse(schedule.source.confirmedAt) > resources.workflow.clock().getTime()
    || JSON.stringify(data.from) !== JSON.stringify(request!.source.from) || JSON.stringify(data.to) !== JSON.stringify(request!.source.to)
    || Date.parse(data.departureAt) < Date.parse(request!.source.departureFrom) || Date.parse(data.departureAt) > Date.parse(request!.source.departureUntil)
    || Date.parse(data.arrivalAt) > Date.parse(request!.source.arrivalUntil)) planConflict("批复须关联本企业已核确认份额、原铁路区间及合同时间窗口");
  if (data.kind !== "schedule") planConflict("铁路批复来源不是原班期");
  const dimensions = data.capacities.filter(value => value.unit !== "wagon"), wagon = data.capacities.find(value => value.unit === "wagon");
  if (!wagon || wagon.confirmed === null || !dimensions.length || new Set(command.capacities.map(value => value.unit)).size !== command.capacities.length
    || command.capacities.length !== dimensions.length || dimensions.some(value => !command.capacities.some(item => item.unit === value.unit))
    || command.capacities.some(value => value.unit === "wagon")) planConflict("须同时保存原班期已核车数和全部货物容量维度，不能以吨数代替车数");
  for (const dimension of command.capacities) {
    positive(dimension.quantity, dimension.unit);
    const requested = booking.requested.find(value => value.unit === dimension.unit), prior = request!.allocations.flatMap(value => value.capacities).filter(value => value.unit === dimension.unit);
    if (requested && compare(add(sumQuantity(prior, value => value.quantity), decimal(dimension.quantity)), decimal(requested.quantity)) > 0)
      planConflict("累计批复容量超过本次原到场申请量");
  }
  const existing = await context.store.waybills.capacities({ targetIds: [command.schedule.id] }), uses = [...command.capacities,
    { unit: "wagon" as const, quantity: String(command.confirmedWagons) }], records: WaybillRecord[] = [];
  for (const use of uses) {
    const dimension = data.capacities.find(value => value.unit === use.unit), occupied = sumQuantity(existing.filter(value => value.state !== "released" && value.unit === use.unit), value => value.quantity);
    if (!dimension || dimension.confirmed === null || compare(add(occupied, decimal(use.quantity)), decimal(dimension.confirmed)) > 0)
      planConflict("本班期已核确认份额不足，不能以配车说明扩大可售容量");
    const value: CapacityReservation = { ...resources.workflow.stamp(context, booking.enterpriseId), state: "reserved", tripId: null, waybillId: null,
      bookingId: booking.id, railwayAllocationOperationId: command.operationId, target: command.schedule, unit: use.unit, quantity: use.quantity,
      from: data.departureAt, until: data.arrivalAt, releasedAt: null, evidence: command.evidence };
    await context.store.waybills.save({ kind: "capacity", value }, 0); records.push({ kind: "capacity", value });
  }
  return records;
}

export async function restoreRailwayCapacityIn(workflow: WaybillsWorkflow, context: WaybillsContext, previous: CapacityReservation, evidence: string) {
  if (!previous.bookingId || !previous.waybillId || !previous.railwayAllocationOperationId || previous.unit === "wagon")
    planConflict("铁路本批恢复缺少原订舱、批复和实际运单关系");
  const related = await context.store.waybills.capacities({ bookingId: previous.bookingId! }), originals = related.filter(value => value.id !== previous.id
    && value.state === "reserved" && value.waybillId === null && value.tripId === null && value.railwayAllocationOperationId === previous.railwayAllocationOperationId
    && value.unit === previous.unit && JSON.stringify(value.target) === JSON.stringify(previous.target));
  if (originals.length > 1) planConflict("原铁路批次存在重复余量定位，须先核同一占用");
  const original = originals[0], records: WaybillRecord[] = [];
  if (original) {
    const released: CapacityReservation = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "released", releasedAt: workflow.clock().toISOString(), evidence },
      restored: CapacityReservation = { ...original, ...workflow.stamp(context, original.enterpriseId, original), quantity: quantity(add(decimal(original.quantity), decimal(previous.quantity))), evidence };
    await context.store.waybills.save({ kind: "capacity", value: released }, previous.revision); records.push({ kind: "capacity", value: released });
    await context.store.waybills.save({ kind: "capacity", value: restored }, original.revision); records.push({ kind: "capacity", value: restored });
  } else {
    const restored: CapacityReservation = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "reserved", tripId: null,
      waybillId: null, releasedAt: null, evidence };
    await context.store.waybills.save({ kind: "capacity", value: restored }, previous.revision); records.push({ kind: "capacity", value: restored });
  }
  return records;
}

export async function finishRailwayCapacityIn(workflow: WaybillsWorkflow, context: WaybillsContext, trip: Trip, bills: readonly Waybill[], evidence: string) {
  const records: WaybillRecord[] = [];
  for (const id of new Set(bills.flatMap(value => value.railwayBookingId ? [value.railwayBookingId] : []))) {
    const booking = await workflow.get(context, "booking", id), request = booking.railwayRequest;
    if (!request || booking.enterpriseId !== trip.enterpriseId) planConflict("铁路完成缺少原订舱关系");
    const capacities = await context.store.waybills.capacities({ bookingId: id });
    for (const allocation of request!.allocations) {
      const active = request!.assignments.filter(value => value.state === "allocated" && value.allocationOperationId === allocation.operationId);
      if (!active.length || !active.some(value => value.tripId === trip.id)) continue;
      const wagons = new Set(active.flatMap(value => value.wagons.map(wagon => value.tripId + ":" + wagon.id + ":" + wagon.version)));
      if (wagons.size !== allocation.confirmedWagons || capacities.some(value => value.railwayAllocationOperationId === allocation.operationId
        && value.unit !== "wagon" && value.waybillId === null && value.state !== "released" && compare(decimal(value.quantity), exact(0n)) > 0)) continue;
      const trips = await Promise.all([...new Set(active.map(value => value.tripId))].map(id => workflow.get(context, "trip", id)));
      if (trips.some(value => value.state !== "completed")) continue;
      for (const previous of capacities.filter(value => value.railwayAllocationOperationId === allocation.operationId && value.unit === "wagon" && value.state !== "released")) {
        if (previous.waybillId || previous.tripId) planConflict("原批复车数占用不应冒充某张实际运单");
        const value: CapacityReservation = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "released", releasedAt: workflow.clock().toISOString(), evidence };
        await context.store.waybills.save({ kind: "capacity", value }, previous.revision); records.push({ kind: "capacity", value });
      }
    }
  }
  return records;
}
