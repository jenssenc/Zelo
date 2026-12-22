/** 供给以原班期份额和公路趟次计；班期对应趟次不再贡献第二份容量，占用只沿原预留账。 */
import { compare, decimal } from "../billing/decimal";
import { assessResourceSafetyIn } from "../resource-safety/readiness";
import type { TransportRecord, TransportReference } from "../transport-resources/contracts";
import { quantity, sumQuantity, planConflict } from "../transport-plans/rules";
import type { Booking } from "../waybills/booking-contracts";
import type { CapacityReservation, Trip } from "../waybills/contracts";
import { assignmentResources, overlaps } from "../waybills/rules";
import { ForecastCapacityFact, type ForecastReference, type ForecastScope } from "./forecast-contracts";
import type { ForecastContext } from "./forecast-ports";
import { assertForecastReferences, forecastRef, type ForecastOriginalServices } from "./forecast-source-access";
import { forecastNode, forecastQuantity } from "./forecast-demand-source";
import { forecastCompatibleUnit, forecastDimension, forecastPages } from "./forecast-source-utils";
import { optimizationHash } from "./observe";
import { forecastRouteMatches } from "./forecast-scope";
import { forecastBookingPending as pending, forecastBookingSource as bookingSource, unscheduledForecastBookingInScope } from "./forecast-bookings";
import { forecastRailwayMappingIn, type ForecastRailwayMapping } from "./forecast-railway";
const physicalKey = (value: TransportRecord) => value.data.kind === "resource"
  ? optimizationHash([value.data.resourceType, value.data.registry.normalize("NFKC").trim().toUpperCase(), value.data.identifier.normalize("NFKC").trim().toUpperCase()]) : value.id;
function reservedQuantity(rows: CapacityReservation[], unit: string) {
  const grouped = new Map<string, string>(), expected = new Set<string>();
  for (const row of rows) {
    if (row.unit === "exclusive") continue;
    const key = `${row.waybillId ?? row.bookingId ?? row.id}:${row.railwayAllocationOperationId ?? "original"}:${row.target.id}`, previous = grouped.get(key);
    expected.add(key);
    if (!forecastCompatibleUnit(row.unit, unit)) continue;
    const value = forecastQuantity(row.quantity, row.unit, unit); if (value === null) return null;
    // 同一货物占用的吨/千克是同一维度，不重复相加；不一致须查原账。
    if (previous !== undefined && compare(decimal(previous), decimal(value)) !== 0) planConflict("原占用的同源重量换算不一致");
    grouped.set(key, value);
  }
  return grouped.size !== expected.size ? null : quantity(sumQuantity([...grouped.values()], value => value));
}
export async function observeForecastCapacity(context: ForecastContext, enterpriseId: string, scope: ForecastScope, now: Date, original: ForecastOriginalServices) {
  await original.waybills.workflow.enterprise(context, enterpriseId, "waybills:read");
  // 当前草稿可能已改方式；须先取本企业完整目录，再按原发布版本归桶。
  const schedules = await forecastPages((offset, limit) => context.store.transportResources.page({ enterpriseId, kind: "schedule", sort: "updated_desc", offset, limit }, "current"), row => row.id);
  const tripPage = await forecastPages((offset, limit) => context.store.waybills.page(enterpriseId, { kind: "trip", mode: scope.mode, offset, limit }), row => row.value.id);
  const bookingPage = await forecastPages((offset, limit) => context.store.waybills.page(enterpriseId, { kind: "booking", offset, limit }), row => row.value.id);
  const trips: Trip[] = [], bookings: Booking[] = [];
  for (const record of [...tripPage.rows, ...bookingPage.rows]) {
    if (record.kind !== "trip" && record.kind !== "booking") planConflict("原运力来源类别不符");
    await original.waybills.assertReadIn(context, enterpriseId, record);
    if (record.kind === "trip") trips.push(record.value); else bookings.push(record.value);
  }
  let complete = schedules.complete && tripPage.complete && bookingPage.complete;
  const missing: string[] = complete ? [] : ["原班期、趟次或预订超过完整读取上限，请缩小原业务数据范围"], facts: ForecastCapacityFact[] = [], references: ForecastReference[] = [];
  const during = (at: string) => Date.parse(at) >= Date.parse(scope.window.from) && Date.parse(at) < Date.parse(scope.window.until);
  async function location(from: TransportReference, to: TransportReference) {
    const start = await forecastNode(context, from), end = await forecastNode(context, to), route = { from, to };
    return { route, region: start.data.region, references: [forecastRef("transport", start), forecastRef("transport", end)],
      matches: (scope.region === null || scope.region === start.data.region) && forecastRouteMatches(scope.route, route) };
  }
  const railwayMappings = new Map<string, ForecastRailwayMapping>();
  for (const booking of bookings) {
    if (!booking.railwayRequest?.allocations.length || !(pending(booking) || booking.state === "confirmed")) continue;
    if (await unscheduledForecastBookingInScope(context, booking, scope))
      railwayMappings.set(booking.id, await forecastRailwayMappingIn(context, booking, now, original));
  }
  async function resource(reference: TransportReference) {
    const current = await context.store.transportResources.get(reference.id), value = await context.store.transportResources.version(reference);
    if (!current || !value || current.tenantId !== context.access.tenantId || value.tenantId !== context.access.tenantId
      || current.enterpriseId !== enterpriseId || value.enterpriseId !== enterpriseId || value.data.kind !== "resource") planConflict("原运力实体或准确版本缺失");
    return { current, value };
  }
  async function safety(targets: { reference: TransportReference; policy?: TransportReference }[], window: ForecastCapacityFact["window"], relatedTrips: string[]) {
    const references: ForecastReference[] = [], keys: string[] = [], reasons: string[] = []; let blocked = false, unknown = false;
    const unique = new Map<string, (typeof targets)[number]>();
    for (const target of targets) {
      const prior = unique.get(target.reference.id);
      if (prior && prior.reference.version !== target.reference.version) planConflict("原班期与趟次对同一实体引用不同版本，须核清后预测");
      unique.set(target.reference.id, target);
    }
    for (const target of unique.values()) {
      const { current, value } = await resource(target.reference); keys.push(physicalKey(value));
      references.push(forecastRef("transport", current), forecastRef("transport", value));
      const gate = await assessResourceSafetyIn(context.store, { tenantId: context.access.tenantId, enterpriseId }, target.reference,
        { ...window, ...(target.policy ? { driverPolicy: target.policy, activity: "driving" } : {}) }, () => now);
      references.push(...gate.evidence.map(value => ({ kind: "safety" as const, id: value.id, revision: value.version })));
      // 当前目标版本也参加摘要，恢复/新增限制不会因旧检查依据没变而沿用旧预测。
      const evidence = await context.store.resourceSafety.targetRecords(target.reference.id, enterpriseId);
      references.push(...evidence.rows.map(row => forecastRef("safety", row)));
      blocked ||= gate.state === "blocked"; unknown ||= gate.state === "needs_review"; reasons.push(...gate.reasons);
      const reservations = await context.store.waybills.capacities({ targetIds: [target.reference.id] });
      const conflicts = reservations.filter(row => row.unit === "exclusive" && !relatedTrips.includes(row.tripId ?? "") && overlaps(row, window.from, window.until));
      if (conflicts.length) { blocked = true; reasons.push("原实体仍被另一趟次占用，未按预计结束时间释放"); references.push(...conflicts.map(row => forecastRef("capacity", row))); }
    }
    return { references, keys, blocked, unknown, reasons };
  }
  const represented = new Set<string>();
  for (const current of schedules.rows) {
    if (current.enterpriseId !== enterpriseId || current.tenantId !== context.access.tenantId || current.data.kind !== "schedule") planConflict("原班期来源范围不符");
    const published = current.publishedVersion ? await context.store.transportResources.version({ id: current.id, version: current.publishedVersion }) : undefined;
    if (current.publishedVersion && (!published || published.enterpriseId !== enterpriseId || published.tenantId !== context.access.tenantId || published.data.kind !== "schedule")) planConflict("原班期发布版本缺失");
    const schedule = published ?? current, data = schedule.data;
    if (data.kind !== "schedule" || data.mode !== scope.mode || !during(data.departureAt) || current.state === "deleted" && !published) continue;
    const place = await location(data.from, data.to); if (!place.matches) continue;
    represented.add(schedule.id);
    const linked = trips.filter(trip => "schedule" in trip.assignment && trip.assignment.schedule.id === schedule.id && !["draft", "cancelled"].includes(trip.state));
    const window = { from: new Date(Math.min(Date.parse(data.departureAt), ...linked.map(trip => Date.parse(trip.loadFrom)))).toISOString(),
      until: new Date(Math.max(Date.parse(data.arrivalAt), ...linked.map(trip => Date.parse(trip.releaseUntil)))).toISOString() };
    const changedTrips = linked.filter(trip => "schedule" in trip.assignment && trip.assignment.schedule.version !== schedule.revision
      || trip.from.id !== data.from.id || trip.to.id !== data.to.id || trip.departureAt !== data.departureAt);
    if (changedTrips.length) { complete = false; missing.push(`${schedule.title}：关联趟次仍引用旧班期、线路或发运时间，须核对原变更`); }
    const targets = [...data.resourceRefs.map(reference => ({ reference })), ...linked.flatMap(trip => assignmentResources(trip.assignment))];
    const gate = await safety(targets, window, linked.map(trip => trip.id)), dimension = forecastDimension(data.capacities, scope.unit);
    const usage = (await context.store.waybills.capacities({ targetIds: [schedule.id] })).filter(row => row.state !== "released");
    if (usage.some(value => value.target.version !== schedule.revision)) {
      complete = false; missing.push(`${schedule.title}：原占用仍绑定旧班期版本，不能按新版本补零或直接换算`);
    }
    const waiting = bookings.filter(value => pending(value) && bookingSource(value).schedule?.reference.id === schedule.id);
    const waitingAmounts = waiting.map(value => forecastDimension(bookingSource(value).capacities.map(row => ({ ...row, declared: row.quantity, confirmed: row.quantity })), scope.unit).confirmed);
    const confirmed = (published || current.state === "withdrawn") && schedule.source.confirmation === "confirmed" && schedule.source.confirmedAt && Date.parse(schedule.source.confirmedAt) <= now.getTime()
      && data.capacityBasis !== "reported" ? dimension.confirmed : null;
    const blocked = gate.blocked || ["withdrawn", "deleted"].includes(current.state) || data.movementState === "cancelled";
    const mapped = [...railwayMappings.values()].filter(value => value.schedules.some(row => row.id === schedule.id && row.revision === schedule.revision));
    const references = [forecastRef("transport", current), ...mapped.flatMap(value => value.references), ...place.references, ...gate.references, ...linked.map(value => forecastRef("trip", value)),
      ...usage.map(value => forecastRef("capacity", value)), ...waiting.map(value => forecastRef("booking", value))];
    await assertForecastReferences(context, enterpriseId, references, original);
    if (gate.reasons.length) missing.push(...gate.reasons.map(reason => `${schedule.title}：${reason}`));
    if (dimension.confirmed === null) missing.push(`${schedule.title}：缺少所选单位的确认份额`);
    const resourceKey = data.capacityBasis === "confirmed_share" ? optimizationHash([schedule.source.provider, data.shareReference]) : schedule.id;
    facts.push(ForecastCapacityFact.parse({ key: `schedule:${schedule.id}`, title: schedule.title, reference: forecastRef("transport", schedule), mode: scope.mode, unit: scope.unit,
      resourceKey, resourceKeys: [resourceKey, ...gate.keys], at: data.departureAt, window, region: place.region, route: place.route,
      declared: dimension.declared, confirmed, unavailable: blocked ? confirmed : gate.unknown ? null : "0", occupied: reservedQuantity(usage, scope.unit),
      awaitingConfirmation: waitingAmounts.some(value => value === null) ? null : quantity(sumQuantity(waitingAmounts as string[], value => value)), references,
      evidence: "原发布班期确认份额；关联趟次不再叠加供给；预订未知与取消待确认继续保留原占用" }));
  }
  for (const trip of trips.filter(value => value.assignment.mode === "road" && !["draft", "cancelled"].includes(value.state) && during(value.departureAt))) {
    const place = await location(trip.from, trip.to); if (!place.matches || trip.assignment.mode !== "road") continue;
    const primary = trip.assignment.trailer ?? trip.assignment.vehicle, target = await resource(primary), window = { from: trip.loadFrom, until: trip.releaseUntil };
    if (target.value.data.kind !== "resource") planConflict("公路趟次缺少原装载实体");
    const targets = assignmentResources(trip.assignment).map(target => ({ ...target, policy: trip.assignment.mode === "road" ? trip.assignment.drivers.find(row => row.resource.id === target.reference.id)?.policy : undefined }));
    const gate = await safety(targets, window, [trip.id]), dimension = forecastDimension(target.value.data.capacities, scope.unit);
    const usage = (await context.store.waybills.capacities({ tripId: trip.id })).filter(row => row.target.id === primary.id && row.state !== "released");
    const references = [...place.references, ...gate.references, ...usage.map(row => forecastRef("capacity", row))];
    await assertForecastReferences(context, enterpriseId, [forecastRef("trip", trip), ...references], original);
    if (gate.reasons.length) missing.push(...gate.reasons.map(reason => `${trip.number}：${reason}`));
    facts.push(ForecastCapacityFact.parse({ key: `trip:${trip.id}`, title: trip.number, reference: forecastRef("trip", trip), mode: scope.mode, unit: scope.unit,
      resourceKey: physicalKey(target.value), resourceKeys: gate.keys, at: trip.departureAt, window, region: place.region, route: place.route,
      declared: dimension.declared, confirmed: dimension.confirmed, unavailable: gate.blocked ? dimension.confirmed : gate.unknown ? null : "0",
      occupied: reservedQuantity(usage, scope.unit), awaitingConfirmation: "0", references, evidence: "原已排公路趟次的一次装载能力；牵引车与挂车不相加，两张运单共用趟次只计一次" }));
  }
  for (const trip of trips.filter(value => "schedule" in value.assignment && !["draft", "cancelled"].includes(value.state) && during(value.departureAt))) {
    if (!("schedule" in trip.assignment) || represented.has(trip.assignment.schedule.id)) continue;
    const place = await location(trip.from, trip.to); if (!place.matches) continue;
    complete = false; missing.push("本窗口仍有原趟次引用未列入的班期，须核对原撤回、改期与占用，不能忽略该任务");
  }
  // 已接受订舱的原班期撤回、改期或缺失时，不能通过来源枚举漏掉仍占额的未知结果。
  for (const booking of bookings.filter(value => pending(value) || value.state === "confirmed")) {
    const source = bookingSource(booking);
    if (!source.schedule) {
      const mapping = railwayMappings.get(booking.id);
      if (mapping?.complete) {
        let representedInScope = true;
        for (const schedule of mapping.schedules) {
          if (schedule.data.kind !== "schedule" || !during(schedule.data.departureAt)) continue;
          const place = await location(schedule.data.from, schedule.data.to);
          if (place.matches && !represented.has(schedule.id)) representedInScope = false;
        }
        if (representedInScope) continue;
      }
      if (await unscheduledForecastBookingInScope(context, booking, scope)) {
        complete = false; references.push(forecastRef("booking", booking));
        if (mapping) missing.push(...mapping.issues);
        missing.push(`原预订修订${booking.revision}尚未映射到完整班期来源，须核对原铁路批复及剩余量或缺失来源，不能当作零占用`);
      }
      continue;
    }
    if (!during(source.schedule.departureAt) || represented.has(source.schedule.reference.id)) continue;
    const place = await location(source.schedule.from, source.schedule.to); if (!place.matches) continue;
    complete = false; missing.push("本窗口仍有预订依赖未列入当前窗口的原班期，须核对原变更和占用，不能当作零");
  }
  return { capacities: facts.sort((a, b) => a.key.localeCompare(b.key)), references,
    coverage: complete ? "complete" as const : "incomplete" as const, missing: [...new Set(missing)] };
}
