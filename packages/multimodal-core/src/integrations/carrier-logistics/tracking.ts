/** 复用原保管窗口及轨迹投影纯规则；箱被复用、卸回或跨合同交接后不能继续释放其位置。 */
import { compare, decimal } from "../../billing/decimal";
import { CargoMovementSchema } from "../../transport-plans/contracts";
import { custodyWindows } from "../../handovers/containers/custody";
import { containerTrackingIntervals, projectCargoTracking } from "../../handovers/container-rules";
import { assignmentResources } from "../../waybills/rules";
import type { Trip } from "../../waybills/contracts";
import type { CargoTrackingInterval } from "../../handovers/container-contracts";
import type { StoredContainerBinding } from "../../handovers/containers/contracts";
import type { CarrierContext } from "../carriers/ports";
import type { CarrierSourceNative } from "../carrier-sources/ports";
import { fail } from "../carriers/rules";
import type { LogisticsAuthority, LogisticsFacts } from "./authority";
import { scanLogisticsIn } from "./postgres";
import type { LogisticsQuery } from "./contracts";
import type { SourceRecord } from "./records";
import { serviceClock } from "@rental-os/platform-server/service-identities";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";

export async function trackingSourcesIn<Native extends CarrierSourceNative>(context: CarrierContext<Native>, facts: LogisticsFacts<Native>, authority: LogisticsAuthority<Native>,
  query: LogisticsQuery & { cutoffAt: string }) {
  // 当前已经证实的拆箱/卸回会收窄历史位置权；不能借早期截止绕过后来核实的真实保管终点。
  const basisQuery = { mode: "current" as const, cutoffAt: (await serviceClock(context.native)).toISOString() };
  const [movementPage, positionPage, bindingPage] = await Promise.all([
    scanLogisticsIn(context, facts, { ...basisQuery, kind: "movement" }), scanLogisticsIn(context, facts, { ...basisQuery, kind: "position" }),
    scanLogisticsIn(context, facts, { ...basisQuery, kind: "binding" })]);
  if (![movementPage, positionPage, bindingPage].every(page => page.complete)) return { records: [] as SourceRecord[], complete: false };
  const movements = movementPage.records.map(row => {
    if (row.record.kind !== "movement") return fail("state_conflict", "原保管移动来源类型不符");
    const { projectId: _project, actorEnterpriseId: _actor, contractId: _contract, projectTransfer: _transfer, ...value } = row.record.value as typeof row.record.value & {
      projectId?: string; actorEnterpriseId?: string | null; contractId?: string; projectTransfer?: unknown };
    // 纯数量窗口规则只需原from/to；加原合同归属用于其既有schema，不构造身份/写入上下文。
    return CargoMovementSchema.parse({ ...value, enterpriseId: facts.order.enterpriseId, orderId: facts.order.id });
  });
  const bindings: StoredContainerBinding[] = bindingPage.records.flatMap(row => row.family === "containers" && row.record.kind === "binding" ? [row.record.value] : []);
  const intervals: CargoTrackingInterval[] = [], custody: Array<{ interval: CargoTrackingInterval; billId: string; containers: string[]; lines: string[] }> = [];
  let complete = true; const tripVersions: Array<{ id: string; revision: number }> = [];
  for (const load of movements.filter(value => value.movementType === "load" && value.source.kind === "waybill")) {
    const bill = await facts.source.waybills.version("waybill", load.source.id, load.source.revision);
    if (!bill || !await authority.billAllowed(facts, bill)) continue;
    if (!bill.tripId || bill.state !== "loaded" || bill.loadedAt !== load.occurredAt || load.to.some(line => !bill.custodyPositionIds.includes(line.positionId))) return fail("state_conflict", "原轨迹没有准确实装运单版本");
    const currentTrip = await facts.source.waybills.get("trip", bill.tripId);
    if (!currentTrip || currentTrip.tenantId !== context.tenantId || currentTrip.enterpriseId !== bill.operatorEnterpriseId) return fail("state_conflict", "原承运趟次范围不符");
    if (currentTrip.revision > 128) { complete = false; continue; }
    let scheduled: Trip | undefined;
    for (let revision = currentTrip.revision; revision >= 1; revision--) {
      const trip = await facts.source.waybills.version("trip", currentTrip.id, revision);
      if (!trip || trip.tenantId !== context.tenantId || trip.enterpriseId !== currentTrip.enterpriseId) return fail("state_conflict", "原趟次版本链缺失");
      if (trip.state === "scheduled") scheduled = trip;
      else if (scheduled && trip.state === "draft") break;
    }
    if (!scheduled) return fail("state_conflict", "原趟次安排版本缺失");
    tripVersions.push({ id: scheduled.id, revision: scheduled.revision });
    const { windows, balances } = custodyWindows(load, movements);
    for (const [id, balance] of balances) {
      const record = positionPage.records.find(row => row.record.value.id === id);
      if (!record || record.record.kind !== "position" || record.record.value.location.kind !== "waybill" || record.record.value.location.waybillId !== bill.id
        || compare(decimal(record.record.value.quantity), balance) !== 0) return fail("state_conflict", "原移动与截止时货物位置量不符");
    }
    const targets = [{ kind: "trip" as const, id: scheduled.id }, ...assignmentResources(scheduled.assignment).filter(value => !["road_driver", "air_quota"].includes(value.type))
      .map(value => ({ kind: "resource" as const, id: value.reference.id }))];
    for (const target of targets) for (const window of windows) {
      const interval: CargoTrackingInterval = { tenantId: context.tenantId, orderId: facts.order.id, target, source: "waybill_custody", sourceId: load.id, sourceRevision: load.revision, ...window };
      intervals.push(interval);
      if (target.kind === "trip") custody.push({ interval, billId: bill.id, containers: bill.cargo.flatMap(line => line.containerIds), lines: bill.cargo.map(line => line.lineId) });
    }
  }
  const containerWindows = containerTrackingIntervals(bindings, context.tenantId, facts.order.id);
  if (!facts.commission) intervals.push(...containerWindows);
  else for (const bindingWindow of containerWindows) for (const trip of custody) {
    const binding = bindings.find(row => row.id === bindingWindow.sourceId)!;
    if (!trip.containers.includes(binding.containerId) || !binding.cargo.some(line => trip.lines.includes(line.lineId))) continue;
    const start = Math.max(Date.parse(bindingWindow.from), Date.parse(trip.interval.from)), end = Math.min(bindingWindow.until ? Date.parse(bindingWindow.until) : Infinity, trip.interval.until ? Date.parse(trip.interval.until) : Infinity);
    if (start < end) intervals.push({ ...bindingWindow, from: new Date(start).toISOString(), until: Number.isFinite(end) ? new Date(end).toISOString() : null });
  }
  const trace = { bindings: [...new Set(intervals.filter(row => row.source === "container_binding").map(row => row.sourceId))], movements: [...new Set(intervals.filter(row => row.source === "waybill_custody").map(row => row.sourceId))] };
  const page = await scanLogisticsIn(context, facts, query, trace), visible: SourceRecord[] = [];
  for (const record of page.records) {
    if (record.family !== "containers" || record.record.kind !== "tracking") return fail("state_conflict", "轨迹版本类型不符");
    const point = record.record.value, backed = intervals.filter(interval => interval.target.kind === point.target.kind && interval.target.id === point.target.id
      && (interval.source === "container_binding" ? point.bindingReferences : point.custodyReferences).some(ref => ref.id === interval.sourceId && ref.version <= interval.sourceRevision));
    // 已更正事件也要按原坐标/区间验证可见，再以真实corrected状态输出撤回标记。
    if (projectCargoTracking(context.tenantId, facts.order.id, backed, [{ ...point, state: "recorded" }]).points.length) visible.push(record);
  }
  return { records: visible, complete: complete && page.complete, proof: requestFingerprint({ movements: movementPage.records, positions: positionPage.records, bindings, intervals, tripVersions }) };
}
