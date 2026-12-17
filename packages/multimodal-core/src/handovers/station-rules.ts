/** 容量按准确小数和时间交集检查；预留到期不证明已离库，存储容量不得充抵每小时作业能力。 */
import { add, compare, decimal, divide, exact } from "../billing/decimal";
import { planConflict, positive } from "../transport-plans/rules";
import type { Station, StationCapacity, StationStay, StationTask } from "./station-contracts";
import { sameSharedBoxArrival } from "./whole-box-contracts";

export const stationOverlap = (a: { from: string; until: string }, b: { from: string; until: string }) => Date.parse(a.from) < Date.parse(b.until) && Date.parse(b.from) < Date.parse(a.until);
export function stationWindow(station: Station, from: string, until: string) {
  if (Date.parse(from) >= Date.parse(until) || !station.windows.some(value => Date.parse(value.from) <= Date.parse(from) && Date.parse(value.until) >= Date.parse(until))) planConflict("作业或存储时段未被原场站营业窗口完整覆盖");
}
export function stationCapacity(station: Station, capacity: StationCapacity[]) {
  if (new Set(capacity.map(value => value.unit)).size !== capacity.length || capacity.length !== station.storage.length) planConflict("须逐项填写场站原存储维度，不能遗漏或重复");
  for (const limit of station.storage) {
    const value = capacity.find(row => row.unit === limit.unit);
    if (!value || compare(decimal(value.quantity), positive(limit.quantity)) > 0) planConflict("存储预留超出原容量或缺少相同计量单位");
  }
}
export function validateStation(station: Station) {
  if (new Set(station.storage.map(value => value.unit)).size !== station.storage.length
    || new Set(station.handling.map(value => `${value.process}:${value.unit}`)).size !== station.handling.length) planConflict("场站容量和工序单位不能重复");
  station.storage.forEach(value => positive(value.quantity)); station.handling.forEach(value => positive(value.perHour));
  const windows = [...station.windows].sort((a, b) => Date.parse(a.from) - Date.parse(b.from));
  windows.forEach((value, index) => { if (Date.parse(value.from) >= Date.parse(value.until) || index > 0 && stationOverlap(windows[index - 1], value)) planConflict("场站营业窗口无效或重叠"); });
}
export function checkStationStorage(station: Station, stays: StationStay[], candidate: StationStay, now: Date) {
  stationCapacity(station, candidate.reservedCapacity);
  const records = [...stays.filter(value => value.id !== candidate.id && ["reserved", "received"].includes(value.state)), candidate];
  const boxGroups = new Map<string, StationStay>();
  for (const stay of records) if (stay.sharedBox) {
    const key = sharedBoxStorageKey(stay.sharedBox), first = boxGroups.get(key);
    if (first && (!sameSharedBoxArrival(first.sharedBox, stay.sharedBox) || first.from !== stay.from || first.until !== stay.until
      || first.locationCode !== stay.locationCode || first.stationRevision !== stay.stationRevision || first.operatorEnterpriseId !== stay.operatorEnterpriseId
      || first.reservedCapacity.length !== stay.reservedCapacity.length || first.reservedCapacity.some(row => {
        const same = stay.reservedCapacity.find(item => item.unit === row.unit);
        return !same || compare(decimal(same.quantity), decimal(row.quantity)) !== 0;
      }))) planConflict("同一趟次原箱的预留须共用准确场站、货位、窗口和容量");
    if (!first) boxGroups.set(key, stay);
  }
  const intervals = records.map(value => ({ value, from: Date.parse(value.receivedAt ?? value.from),
    // 实收占用持续到原离库事实核清；过期未办理预留亦不能凭时钟当作已取消。
    until: value.state === "received" || Date.parse(value.until) < now.getTime() ? Infinity : Date.parse(value.until) }));
  for (const at of new Set(intervals.map(value => value.from))) for (const limit of station.storage) {
    const countedBoxes = new Set<string>();
    const used = intervals.filter(value => value.from <= at && value.until > at).reduce((sum, value) => {
      const item = value.value.reservedCapacity.find(row => row.unit === limit.unit); if (!item) planConflict("原存储预留缺少当前容量维度，须先核清");
      if (value.value.sharedBox) {
        const key = sharedBoxStorageKey(value.value.sharedBox);
        if (countedBoxes.has(key)) return sum;
        countedBoxes.add(key);
      }
      return add(sum, decimal(item.quantity));
    }, exact(0n));
    if (compare(used, decimal(limit.quantity)) > 0) planConflict(`场站${limit.unit}存储容量不足，不能以处理速度替代仓位`);
  }
}
const sharedBoxStorageKey = (box: NonNullable<StationStay["sharedBox"]>) => `${box.tripId}:${box.container.id}`;
export function checkStationTasks(station: Station, tasks: StationTask[], candidate: StationTask, now: Date) {
  stationWindow(station, candidate.from, candidate.until);
  if (new Set(candidate.lines.map(value => value.positionId)).size !== candidate.lines.length || new Set(candidate.assignedUserIds).size !== candidate.assignedUserIds.length
    || new Set(candidate.equipment.map(value => value.id)).size !== candidate.equipment.length || new Set(candidate.predecessorIds).size !== candidate.predecessorIds.length) planConflict("作业货物、人员、设备及前序不能重复");
  const active = [...tasks.filter(value => value.id !== candidate.id && !["draft", "cancelled"].includes(value.state)), candidate];
  const end = (value: StationTask) => value.state === "completed" ? Date.parse(value.occurrences.find(row => row.action === "complete")!.occurredAt)
    : Date.parse(value.until) < now.getTime() ? Infinity : Date.parse(value.until);
  const starts = (value: StationTask) => Date.parse(value.occurrences.find(row => row.action === "start")?.occurredAt ?? value.from);
  for (const other of active) if (other.id !== candidate.id && starts(other) < end(candidate) && starts(candidate) < end(other)) {
    if (other.assignedUserIds.some(id => candidate.assignedUserIds.includes(id)) || other.equipment.some(ref => candidate.equipment.some(value => value.id === ref.id))) planConflict("人员或设备存在另一项交叉作业占用");
  }
  const same = active.filter(value => value.stationId === candidate.stationId && value.process === candidate.process && value.unit === candidate.unit);
  const capacity = station.handling.find(value => value.process === candidate.process && value.unit === candidate.unit);
  if (!capacity) planConflict("场站缺少该工序和计量单位的每小时处理能力");
  const rate = (value: StationTask) => divide(value.lines.reduce((sum, row) => add(sum, positive(row.quantity, value.unit)), exact(0n)), exact(BigInt(Date.parse(value.until) - Date.parse(value.from)), 3600000n));
  for (const at of new Set(same.map(starts))) {
    const total = same.filter(value => starts(value) <= at && end(value) > at).reduce((sum, value) => add(sum, rate(value)), exact(0n));
    if (compare(total, decimal(capacity.perHour)) > 0) planConflict("同时间窗工序处理量超出每小时能力，须延长窗口或调整排程");
  }
}
