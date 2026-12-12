/** 硬约束判定由原业务提供；排序仅消费合法候选，ETA先处理节点作业和截单，再选可赶上的班次。 */
import { add, compare, decimal, divide, exact, fixed, fromMoney, subtract } from "../billing/decimal";
import type { DispatchCandidate, EtaLegInput } from "./contracts";
import { planConflict } from "../transport-plans/rules";

export function rankDispatch(candidates: DispatchCandidate[], sort: "earliest_arrival" | "lowest_known_cost") {
  for (const value of candidates) value.rank = null;
  const ranked = candidates.filter(value => value.state === "eligible" && (sort !== "lowest_known_cost" || value.cost.status === "known" && value.cost.amount !== null));
  ranked.sort((left, right) => (sort === "lowest_known_cost" ? compare(fromMoney(left.cost.amount!), fromMoney(right.cost.amount!)) : 0)
    || Date.parse(left.arrivalAt) - Date.parse(right.arrivalAt) || left.tripId.localeCompare(right.tripId));
  ranked.forEach((value, index) => { value.rank = index + 1; }); return candidates;
}
export function connectedEta(readyAt: string, legs: readonly EtaLegInput[]) {
  let cursor = Date.parse(readyAt); const steps: Array<{ readyAt: string; departureAt: string; arrivalAt: string; schedule: EtaLegInput["departures"][number]["reference"] | null }> = [];
  if (!Number.isFinite(cursor) || !legs.length) planConflict("预计到达缺少起点时间或运输路径");
  const seen = new Set([legs[0].from.id]);
  for (const [index, leg] of legs.entries()) {
    if (seen.has(leg.to.id) || index > 0 && (legs[index - 1].to.id !== leg.from.id || legs[index - 1].to.version !== leg.from.version)) planConflict("同批路径不能有环或断开的节点版本");
    seen.add(leg.to.id); const ready = cursor + (leg.handlingMinutes + leg.bufferMinutes) * 60000;
    if (!Number.isFinite(ready) || leg.handlingMinutes < 0 || leg.bufferMinutes < 0) planConflict("节点作业与缓冲时间无效");
    const departure = leg.scheduled ? [...leg.departures].filter(item => Date.parse(item.departureAt) >= ready
      && (!item.cutoffAt || Date.parse(item.cutoffAt) >= ready) && Date.parse(item.arrivalAt) > Date.parse(item.departureAt))
      .sort((a, b) => Date.parse(a.departureAt) - Date.parse(b.departureAt) || Date.parse(a.arrivalAt) - Date.parse(b.arrivalAt))[0] : undefined;
    if (leg.scheduled && !departure || !leg.scheduled && leg.travelMinutes === null) return { status: "needs_review" as const, arrivalAt: null, steps, missingLeg: index };
    const start = departure ? Date.parse(departure.departureAt) : ready;
    cursor = departure ? Date.parse(departure.arrivalAt) : start + leg.travelMinutes! * 60000;
    steps.push({ readyAt: new Date(ready).toISOString(), departureAt: new Date(start).toISOString(), arrivalAt: new Date(cursor).toISOString(), schedule: departure?.reference ?? null });
  }
  return { status: "estimated" as const, arrivalAt: new Date(cursor).toISOString(), steps, missingLeg: null };
}
/** 仅消费已由来源参加者验证完整、同单位/同周期的四期。缺期不补零；占用另列，不从总供给再减一次。 */
export function fourPeriodForecast(input: { confirmed: string; supply: string | null; periods: readonly { from: string; until: string; quantity: string | null; complete: boolean }[] }) {
  if (input.periods.length !== 4) planConflict("预测须明确最近四个完整周期位置，缺期也须保留");
  const periods = input.periods, duration = Date.parse(periods[0].until) - Date.parse(periods[0].from);
  if (duration <= 0 || periods.some((value, index) => Date.parse(value.until) - Date.parse(value.from) !== duration
    || index > 0 && value.from !== periods[index - 1].until)) planConflict("预测周期须连续且口径一致");
  const samples = periods.filter(value => value.complete && value.quantity !== null);
  const baseline = samples.length === 4 ? divide(samples.reduce((sum, value) => add(sum, decimal(value.quantity!)), exact(0n)), exact(4n)) : null;
  const confirmed = decimal(input.confirmed), expected = baseline && compare(baseline, confirmed) > 0 ? baseline : confirmed;
  const gap = input.supply === null ? null : subtract(expected, decimal(input.supply));
  return { method: "four-period-mean-v1" as const, sampleCount: samples.length, status: baseline ? "estimated" as const : "insufficient_samples" as const,
    baseline: baseline ? fixed(baseline, 8, "half_up") : null, confirmed: input.confirmed, expected: fixed(expected, 8, "half_up"),
    supply: input.supply, gap: gap ? `${gap.numerator < 0n ? "-" : ""}${fixed(exact(gap.numerator < 0n ? -gap.numerator : gap.numerator, gap.denominator), 8, "half_up")}` : null };
}
