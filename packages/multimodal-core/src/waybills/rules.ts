/** 共享趟次只占一次实体资源，容量按已确认维度逐项核算；没有真实容量或计量时不猜可用。 */
import { add, compare, decimal, divide, exact, multiply } from "../billing/decimal";
import { planConflict, positive, sumQuantity } from "../transport-plans/rules";
import type { TransportRecord, TransportReference } from "../transport-resources/contracts";
import type { CapacityReservation, CapacityUse, Trip, Waybill, WaybillAssignment } from "./contracts";
import type { DirectPlacedBox } from "./box-capacity";

export function assignmentResources(assignment: WaybillAssignment): Array<{ reference: TransportReference; type: string }> {
  if (assignment.mode === "road") return [{ reference: assignment.vehicle, type: "road_vehicle" }, ...(assignment.trailer ? [{ reference: assignment.trailer, type: "road_trailer" }] : []), ...assignment.drivers.map(value => ({ reference: value.resource, type: "road_driver" }))];
  if (assignment.mode === "rail") return assignment.wagons.map(reference => ({ reference, type: "rail_wagon" }));
  if (assignment.mode === "water") return [{ reference: assignment.vessel, type: "water_vessel" }];
  return [{ reference: assignment.quota, type: "air_quota" }];
}
export const tripTargets = (trip: Trip) => [...assignmentResources(trip.assignment).map(value => value.reference), ...("schedule" in trip.assignment ? [trip.assignment.schedule] : [])];
export const cargoCapacityTargets = (trip: Trip, uses?: readonly CapacityUse[]) => assignmentResources(trip.assignment)
  .filter(value => value.type !== "road_driver" && !(trip.assignment.mode === "road" && trip.assignment.trailer && value.type === "road_vehicle")
    && (trip.assignment.mode !== "rail" || !uses || uses.some(use => use.target.id === value.reference.id))).map(value => value.reference);
export const overlaps = (usage: CapacityReservation, from: string, until: string) => usage.state !== "released"
  && (usage.state === "occupied" || usage.bookingId !== null || Date.parse(usage.from) < Date.parse(until) && Date.parse(usage.until) > Date.parse(from));
export function validateTrip(value: Trip, now: Date) {
  if (value.from.id === value.to.id || Date.parse(value.loadFrom) > Date.parse(value.departureAt) || Date.parse(value.departureAt) >= Date.parse(value.arrivalAt)
    || Date.parse(value.arrivalAt) > Date.parse(value.releaseUntil) || Date.parse(value.observedAt) > now.getTime()) planConflict("趟次节点、装卸时段或来源时间不合法");
  const resources = assignmentResources(value.assignment);
  if (new Set(resources.map(value => value.reference.id)).size !== resources.length) planConflict("同一趟次不能重复指定实体资源");
}
function amount(waybill: Waybill, unit: CapacityUse["unit"]) {
  if (unit === "tonne" || unit === "kg") {
    if (waybill.cargo.some(line => line.weightTonnes === null)) planConflict("容量核对缺少货物实际／计划重量，未知不能视为零");
    return multiply(sumQuantity(waybill.cargo, line => line.weightTonnes!), exact(unit === "kg" ? 1000n : 1n));
  }
  if (unit === "m3") {
    if (waybill.cargo.some(line => line.volumeM3 === null)) planConflict("容量核对缺少货物体积，未知不能视为零");
    return sumQuantity(waybill.cargo, line => line.volumeM3!);
  }
  if (unit === "piece") {
    if (waybill.cargo.some(line => line.pieces === null)) planConflict("容量核对缺少件数");
    return exact(waybill.cargo.reduce((sum, line) => sum + BigInt(line.pieces!), 0n));
  }
  if (unit === "vehicle") return sumQuantity(waybill.cargo.filter(line => line.unit === "vehicle"), line => line.quantity);
  planConflict("车皮数量须沿实体车皮分配核对，不能用货物吨数替代");
}
function measuredBoxAmount(boxes: readonly DirectPlacedBox[], unit: CapacityUse["unit"]) {
  if (unit === "tonne" || unit === "kg") {
    const kg = sumQuantity(boxes, box => box.grossKg);
    return unit === "kg" ? kg : divide(kg, exact(1000n));
  }
  if (unit === "m3") {
    if (boxes.some(box => box.volumeM3 === null)) planConflict("原资源要求体积时，须采集整箱实际外部体积");
    return sumQuantity(boxes, box => box.volumeM3!);
  }
}
export function validateCapacityUses(waybill: Waybill, trip: Trip, resources: TransportRecord[], uses: CapacityUse[], existing: CapacityReservation[],
  boxes?: ReadonlyMap<string, { quantity: string; increment: string }>, directBoxes?: readonly DirectPlacedBox[]) {
  const cargoTargets = cargoCapacityTargets(trip, uses).map(value => value.id);
  if (!cargoTargets.length) planConflict("须明确本运单实际使用的承载资源，不能只填整趟容量");
  const schedule = "schedule" in trip.assignment ? trip.assignment.schedule.id : null;
  const allowedTargets = [...cargoTargets, ...(schedule ? [schedule] : [])];
  if (new Set(uses.map(value => `${value.target.id}:${value.unit}`)).size !== uses.length || uses.some(value => !allowedTargets.includes(value.target.id))) planConflict("运单容量分配重复或引用未安排的资源");
  for (const targetId of allowedTargets) {
    const resource = resources.find(value => value.id === targetId), data = resource?.data;
    if (!resource || !data || data.kind !== "resource" && data.kind !== "schedule") planConflict("原容量资源缺失");
    const dimensions = data.capacities.filter(value => !["wagon"].includes(value.unit));
    if (!dimensions.length) planConflict("尚无原可核容量维度");
    for (const dimension of dimensions) {
      const use = uses.find(value => value.target.id === targetId && value.unit === dimension.unit);
      if (!use || use.target.version !== resource.revision || dimension.confirmed === null) planConflict("须逐维分配原版本已确认容量，不能用申报总量或未知代替");
      positive(use.quantity, use.unit);
      const proof = use.unit === "teu" ? boxes?.get(targetId) : undefined;
      if (use.unit === "teu" && (!proof || compare(decimal(proof.quantity), decimal(use.quantity)) !== 0)) planConflict("箱位数量须等于原箱型对应的实际TEU，不能使用申报数量或吨数替代");
      const actual = directBoxes && measuredBoxAmount(targetId === schedule ? directBoxes : directBoxes.filter(box => box.carrier.id === targetId), use.unit);
      if (actual && compare(decimal(use.quantity), actual) !== 0) planConflict("承载资源须按实际分箱的含箱总重及外部体积核占用");
      const reserved = sumQuantity(existing.filter(value => value.target.id === targetId && value.unit === use.unit && overlaps(value, trip.loadFrom, trip.releaseUntil)), value => value.quantity);
      if (compare(add(reserved, decimal(proof?.increment ?? use.quantity)), decimal(dimension.confirmed)) > 0) planConflict("该维度确认容量已被原预留或实际装载占用");
    }
    if (uses.filter(value => value.target.id === targetId).some(use => !dimensions.some(value => value.unit === use.unit))) planConflict("不能自行新增原资源没有的容量维度");
  }
  for (const group of [cargoTargets, ...(schedule ? [[schedule]] : [])]) {
    const units = [...new Set(uses.filter(value => group.includes(value.target.id) && value.unit !== "teu").map(value => value.unit))];
    for (const unit of units) {
      const assigned = sumQuantity(uses.filter(value => group.includes(value.target.id) && value.unit === unit), value => value.quantity);
      if (compare(assigned, (directBoxes && measuredBoxAmount(directBoxes, unit)) ?? amount(waybill, unit)) !== 0) planConflict("资源／班期分配总量须分别等于本运单对应计量，不得重复或少占");
    }
  }
}
