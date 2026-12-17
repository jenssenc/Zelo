/** 过窗后沿原完成/取消与占用解除核对；不倒推过去安全资格，不把超时或人工说明当业务结果。 */
import { compare, decimal, fixed } from "../billing/decimal";
import { planConflict, sumQuantity } from "../transport-plans/rules";
import type { Booking } from "../waybills/booking-contracts";
import type { Trip, Waybill } from "../waybills/contracts";
import { ForecastOutcome, type CapacityForecast, type ForecastReference } from "./forecast-contracts";
import { forecastQuantity, observeForecastDemand } from "./forecast-demand-source";
import { forecastPages } from "./forecast-source-utils";
import { assertForecastReferences, forecastRef, type ForecastOriginalServices } from "./forecast-source-access";
import type { ForecastContext } from "./forecast-ports";
import { optimizationHash } from "./observe";
import { forecastBookingPending, forecastBookingSource, unscheduledForecastBookingInScope } from "./forecast-bookings";
import { forecastRailwayMappingIn } from "./forecast-railway";
import { forecastRouteMatches } from "./forecast-scope";
import { forecastNode } from "./forecast-demand-source";
export async function observeForecastOutcome(context: ForecastContext, forecast: CapacityForecast, now: Date, original: ForecastOriginalServices): Promise<ForecastOutcome> {
  const { enterpriseId, preview } = forecast, references: ForecastReference[] = [...preview.references], missing: string[] = [], tasks: ForecastOutcome["tasks"] = [], capacities: ForecastOutcome["capacities"] = [];
  await assertForecastReferences(context, enterpriseId, references, original);
  if (preview.status === "incomplete_source") missing.push("原预测来源不完整，不能只凭已知部分结案");
  if (Date.parse(preview.scope.window.until) > now.getTime()) missing.push("窗口尚未结束，请沿同窗口后续观察核对供需变化");
  if (!preview.demandDetails.length && !preview.capacityDetails.length) missing.push("原观察没有可核对的任务或能力事实");
  const currentDemand = await observeForecastDemand(context, enterpriseId, preview.scope, now, original);
  if (currentDemand.coverage !== "complete" || currentDemand.demand.some(value => value.quantity === null)) missing.push("本窗口当前任务来源仍不完整，不能只结清旧观察中的部分责任");
  // 同窗后补合同也必须核清；旧任务保留，以便验证原取消，不从当前列表消失就视为完成。
  const taskFacts = new Map(preview.demandDetails.map(value => [value.key, value]));
  for (const value of currentDemand.demand) taskFacts.set(value.key, value);
  const billCache = new Map<string, Waybill[]>();
  async function bills(orderId: string) {
    if (!billCache.has(orderId)) billCache.set(orderId, (await context.store.waybills.waybills({ orderId })).filter(value => value.operatorEnterpriseId === enterpriseId));
    return billCache.get(orderId)!;
  }
  for (const fact of taskFacts.values()) {
    references.push(fact.reference, ...fact.references);
    const order = fact.task === "commission" ? undefined : await context.store.orders.get("order", fact.orderId),
      commission = fact.task === "commission" ? await context.store.transportPlans.get("commission", fact.reference.id) : undefined;
    if (order) references.push(forecastRef("order", order));
    if (commission) references.push(forecastRef("commission", commission));
    const relevant = (await bills(fact.orderId)).filter(value => value.segmentId === fact.segmentId && value.cargo.some(line => line.lineId === fact.lineId)
      && (fact.task !== "commission" || value.commissionId === fact.reference.id));
    let occupied = false;
    for (const value of relevant) {
      await original.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value }); references.push(forecastRef("waybill", value));
      const usages = await context.store.waybills.capacities({ waybillId: value.id });
      occupied ||= usages.some(usage => usage.state !== "released"); references.push(...usages.map(usage => forecastRef("capacity", usage)));
    }
    const amounts = relevant.filter(value => value.state === "completed").flatMap(value => value.cargo.filter(line => line.lineId === fact.lineId)
      .map(line => forecastQuantity(line.quantity, line.unit, preview.scope.unit))),
      total = amounts.some(value => value === null) ? null : sumQuantity(amounts as string[], value => value),
      cancelled = order?.state === "cancelled" || commission?.state === "cancelled",
      active = relevant.some(value => !["completed", "cancelled", "deleted"].includes(value.state));
    const state = cancelled && !active && !occupied ? "cancelled" : !active && !occupied && total !== null && fact.quantity !== null && compare(total, decimal(fact.quantity)) === 0 ? "completed" : "unresolved";
    if (state === "unresolved") missing.push(`${fact.title}：原任务尚未全部完成或取消，不能因窗口结束解除`);
    const completed = total === null ? null : fixed(total, 6, "half_up");
    tasks.push({ key: fact.key, title: fact.title, reference: fact.reference, expected: fact.quantity, completed, state });
  }
  let trips: Trip[] = [], bookings: Booking[] = [];
  if (preview.capacityDetails.some(value => value.reference.kind === "transport")) {
    for (const kind of ["trip", "booking"] as const) {
      const page = await forecastPages((offset, limit) => context.store.waybills.page(enterpriseId, { kind, offset, limit }), row => row.value.id);
      if (!page.complete) missing.push("关联班期任务或预订超过完整核对范围");
      for (const row of page.rows) {
        if (row.kind !== kind) planConflict("原履约来源类别不符");
        if (row.kind === "trip") trips.push(row.value); else if (row.kind === "booking") bookings.push(row.value);
      }
    }
  }
  for (const booking of bookings.filter(value => forecastBookingPending(value) || ["confirmed", "allocated"].includes(value.state))) {
    if (!forecastBookingSource(booking).schedule && await unscheduledForecastBookingInScope(context, booking, preview.scope)) {
      if (booking.railwayRequest?.allocations.length) {
        const mapping = await forecastRailwayMappingIn(context, booking, now, original);
        references.push(...mapping.references);
        if (mapping.complete) {
          for (const schedule of mapping.schedules) {
            const data = schedule.data;
            if (data.kind !== "schedule" || Date.parse(data.departureAt) < Date.parse(preview.scope.window.from)
              || Date.parse(data.departureAt) >= Date.parse(preview.scope.window.until)
              || !forecastRouteMatches(preview.scope.route, { from: data.from, to: data.to })) continue;
            const node = await forecastNode(context, data.from);
            if (preview.scope.region !== null && preview.scope.region !== node.data.region) continue;
            if (!preview.capacityDetails.some(value => value.reference.kind === "transport" && value.reference.id === schedule.id
              && value.reference.revision === schedule.revision)) missing.push("本窗口后补配车批复不在原观察的班期版本中，须重新核对原履约");
          }
          continue;
        }
        missing.push(...mapping.issues);
      }
      references.push(forecastRef("booking", booking));
      missing.push("本窗口仍有未映射完整班期来源的原预订，须核对铁路请车或缺失来源，不能仅凭已有班期结案");
    }
  }
  for (const fact of preview.capacityDetails) {
    let state: ForecastOutcome["capacities"][number]["state"] = "unresolved";
    const usages = await context.store.waybills.capacities(fact.reference.kind === "trip" ? { tripId: fact.reference.id } : { targetIds: [fact.reference.id] });
    references.push(...usages.map(value => forecastRef("capacity", value)));
    if (fact.reference.kind === "trip") {
      const trip = await context.store.waybills.get("trip", fact.reference.id);
      if (trip) {
        references.push(forecastRef("trip", trip));
        if (trip.state === "completed" && trip.actualArrivalAt && Date.parse(trip.actualArrivalAt) <= now.getTime()) state = "completed";
        else if (trip.state === "cancelled") state = "cancelled";
      }
    } else if (fact.reference.kind === "transport") {
      const schedule = await context.store.transportResources.get(fact.reference.id), related = trips.filter(value => "schedule" in value.assignment && value.assignment.schedule.id === fact.reference.id);
      if (schedule) {
        references.push(forecastRef("transport", schedule), ...related.map(value => forecastRef("trip", value)));
        const originalTrips = related.filter(value => "schedule" in value.assignment && value.assignment.schedule.version === fact.reference.revision),
          finished = related.every(value => ["completed", "cancelled"].includes(value.state));
        if (finished && (schedule.state === "withdrawn" || schedule.data.kind === "schedule" && schedule.data.movementState === "cancelled")) state = "cancelled";
        else if (finished && originalTrips.some(value => value.state === "completed" && value.actualArrivalAt && Date.parse(value.actualArrivalAt) <= now.getTime())) state = "completed";
      }
      const associated = bookings.filter(value => value.requestedSchedule?.reference.id === fact.reference.id || value.offer?.schedule.reference.id === fact.reference.id
        || value.railwayRequest?.allocations.some(allocation => allocation.schedule.id === fact.reference.id
          && allocation.schedule.version === fact.reference.revision));
      references.push(...associated.map(value => forecastRef("booking", value)));
      if (associated.some(value => !["allocated", "cancelled", "rejected"].includes(value.state))) state = "unresolved";
    }
    if (usages.some(value => value.state !== "released")) state = "unresolved";
    if (state === "unresolved") missing.push(`${fact.title}：原能力尚有未完任务、未决预订或未释放占用`);
    capacities.push({ title: fact.title, reference: fact.reference, state });
  }
  const uniqueReferences = [...new Map(references.map(value => [`${value.kind}:${value.id}:${value.revision}`, value])).values()]
    .sort((a, b) => `${a.kind}:${a.id}:${a.revision}`.localeCompare(`${b.kind}:${b.id}:${b.revision}`));
  await assertForecastReferences(context, enterpriseId, uniqueReferences, original);
  const basis = { forecastId: forecast.id, forecastRevision: forecast.revision, status: missing.length ? "unresolved" : "ready",
    tasks, capacities, references: uniqueReferences, missing: [...new Set(missing)].slice(0, 100) };
  return ForecastOutcome.parse({ ...basis, basisHash: optimizationHash(basis), evaluatedAt: now.toISOString() });
}
