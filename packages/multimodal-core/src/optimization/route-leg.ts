/** 原节点、班期、趟次和占用的只读候选检查；不预留，最终装载/派单仍由MM07原动作核定。 */
import { MultimodalError } from "../contracts";
import { compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import { sumQuantity } from "../transport-plans/rules";
import { assessResourceSafetyIn } from "../resource-safety/readiness";
import { assignmentResources, overlaps, tripTargets } from "../waybills/rules";
import { qualificationValidity } from "../directory";
import type { TransportRecord } from "../transport-resources/contracts";
import type { Trip } from "../waybills/contracts";
import type { OptimizationContext } from "./ports";
import type { PreviewRouteSearch, RouteLegObservation } from "./route-contracts";
import type { RouteSearchServices } from "./route-ports";
import { routeNodeKey, routeRef, type RouteEdge, type RouteSources } from "./route-sources";
type Limits = TransportRecord["data"]["limits"];
export function createRouteLegReader(context: OptimizationContext, source: RouteSources, request: PreviewRouteSearch, original: RouteSearchServices, now: Date) {
  const cache = new Map<string, Promise<unknown>>();
  function once<T>(key: string, read: () => Promise<T>): Promise<T> { if (!cache.has(key)) cache.set(key, read()); return cache.get(key) as Promise<T>; }
  const amounts = { tonne: source.cargo.every(row => row.weightTonnes !== null) ? sumQuantity(source.cargo, row => row.weightTonnes!) : null,
    m3: source.cargo.every(row => row.volumeM3 !== null) ? sumQuantity(source.cargo, row => row.volumeM3!) : null,
    piece: source.cargo.every(row => row.pieces !== null) ? sumQuantity(source.cargo, row => row.pieces!) : null,
    vehicle: source.cargo.every(row => row.unit === "vehicle") ? sumQuantity(source.cargo, row => row.quantity) : null };
  let limited = false;
  async function read(edge: RouteEdge, cursor: string | null): Promise<RouteLegObservation[]> {
    const leg = edge.leg, ready = cursor && leg.handlingMinutes !== null ? Date.parse(cursor) + (leg.handlingMinutes + request.bufferMinutes) * 60000 : null;
    const matches = (trip: Trip) => trip.assignment.mode === leg.mode && routeNodeKey(trip.from) === routeNodeKey(leg.from) && routeNodeKey(trip.to) === routeNodeKey(leg.to);
    const trips = ready === null ? [] : source.trips.filter(trip => matches(trip) && trip.state === "scheduled" && Date.parse(trip.departureAt) >= ready && Date.parse(trip.loadFrom) >= Date.parse(cursor!));
    const schedules = ready === null || leg.mode === "road" ? [] : source.schedules.filter(row => row.data.kind === "schedule" && row.data.mode === leg.mode
      && routeNodeKey(row.data.from) === routeNodeKey(leg.from) && routeNodeKey(row.data.to) === routeNodeKey(leg.to)
      && Date.parse(row.data.departureAt) >= ready && (!row.data.cutoffAt || Date.parse(row.data.cutoffAt) >= Math.max(ready, now.getTime()))
      && !trips.some(trip => "schedule" in trip.assignment && trip.assignment.schedule.id === row.id && trip.assignment.schedule.version === row.revision));
    const options: Array<{ trip?: Trip; schedule?: TransportRecord }> = [...trips.map(trip => ({ trip })), ...schedules.map(schedule => ({ schedule }))];
    options.sort((a, b) => Date.parse(a.trip?.departureAt ?? (a.schedule?.data.kind === "schedule" ? a.schedule.data.departureAt : ""))
      - Date.parse(b.trip?.departureAt ?? (b.schedule?.data.kind === "schedule" ? b.schedule.data.departureAt : "")) || (a.trip?.id ?? a.schedule!.id).localeCompare(b.trip?.id ?? b.schedule!.id));
    if (options.length > 10) limited = true;
    const result: RouteLegObservation[] = [];
    for (const option of options.length ? options.slice(0, 10) : [{}]) {
      const trip = option.trip, schedule = option.schedule, data = schedule?.data.kind === "schedule" ? schedule.data : null;
      const departure = trip?.departureAt ?? data?.departureAt ?? (ready !== null && leg.mode === "road" ? new Date(ready).toISOString() : null),
        arrival = trip?.arrivalAt ?? data?.arrivalAt ?? (departure && leg.travelMinutes !== null && leg.mode === "road" ? new Date(Date.parse(departure) + leg.travelMinutes * 60000).toISOString() : null);
      const value: RouteLegObservation = { route: { id: edge.route.id, version: edge.route.revision }, legIndex: edge.legIndex, routeTitle: edge.route.title,
        mode: leg.mode, from: leg.from, to: leg.to, fromTitle: "原节点", toTitle: "原节点", readyAt: ready === null ? null : new Date(ready).toISOString(),
        departureAt: departure, arrivalAt: arrival, handlingMinutes: leg.handlingMinutes, bufferMinutes: request.bufferMinutes,
        waitingMinutes: departure && ready !== null ? Math.max(0, (Date.parse(departure) - ready) / 60000) : null,
        travelMinutes: departure && arrival ? Math.max(0, (Date.parse(arrival) - Date.parse(departure)) / 60000) : null,
        schedule: schedule ? { id: schedule.id, version: schedule.revision } : trip && "schedule" in trip.assignment ? trip.assignment.schedule : null,
        trip: trip ? { id: trip.id, revision: trip.revision } : null, state: "eligible", issues: [], references: [routeRef("transport", edge.route)] };
      const pending = (reason: string) => { if (value.state !== "rejected") value.state = "needs_review"; value.issues.push(reason); },
        reject = (reason: string) => { value.state = "rejected"; value.issues.push(reason); };
      function limits(limits: Limits) {
        if (source.cargo.some(row => [row.dangerousGoods, row.coldChain, row.oversize].includes("unknown"))) pending("原货物特殊条件尚未核实");
        if (source.cargo.some(row => row.dangerousGoods === "yes")) {
          if (limits.dangerousGoods === "not_supported") reject("节点或运输服务不支持原危险货物");
          else if (limits.dangerousGoods !== "supported") pending("危险货物专项能力待核");
        }
        if (source.cargo.some(row => row.coldChain === "yes")) pending("温控须按原货物条件与实配设备核定");
        if (source.cargo.some(row => row.oversize === "yes")) pending("超限须核原许可及装载方案");
        if (source.cargo.some(row => row.unit === "container")) pending("箱型与实箱装载尚须沿原箱货参加者核定");
        for (const [kind, maximum] of [["tonne", limits.maximumWeightTonnes], ["m3", limits.maximumVolumeM3]] as const) if (maximum !== null) {
          const amount = amounts[kind]; if (amount === null) pending(kind === "tonne" ? "缺少原重量计量" : "缺少原体积计量");
          else if (compare(amount, decimal(maximum)) > 0) reject(kind === "tonne" ? "本合同货量超过原重量限制" : "本合同货量超过原体积限制");
        }
      }
      limits(edge.route.data.limits);
      if (source.order.payload.kind === "transport" && source.order.payload.preferredModes.length && !source.order.payload.preferredModes.includes(leg.mode)) reject("运输方式不在原合同选择范围");
      if (ready === null) pending("前序到达或原节点作业时长未知");
      if (!arrival) pending("没有可衔接的已确认时刻或公路运行时长");
      if (arrival && departure && Date.parse(arrival) <= Date.parse(departure)) reject("原运输时刻先后不合法");
      if (arrival && Date.parse(arrival) > Date.parse(source.until)) reject("不能满足原合同运输期限，须走原合同变更");
      if (arrival && source.order.acceptedQuote?.promisedArrivalAt && Date.parse(arrival) > Date.parse(source.order.acceptedQuote.promisedArrivalAt)) reject("预计到达超出原客户承诺，须取得相应变更确认");
      if (edge.route.data.kind === "service_route" && departure && arrival
        && (Date.parse(edge.route.data.validFrom) > Date.parse(departure) || Date.parse(edge.route.data.validUntil) < Date.parse(arrival))) reject("企业服务有效期未覆盖该段运输");
      for (const [index, ref] of [leg.from, leg.to].entries()) {
        const [current, node] = await once(`node:${routeNodeKey(ref)}`, async () => {
          const rows = await Promise.all([context.store.transportResources.get(ref.id), context.store.transportResources.version(ref)]); source.sources.push(rows); return rows;
        });
        if (!current || !node || current.tenantId !== context.access.tenantId || node.tenantId !== context.access.tenantId || current.enterpriseId !== null || node.enterpriseId !== null || node.data.kind !== "node") throw new MultimodalError("denied", "路径节点不在原公共读取范围");
        if (index === 0) value.fromTitle = node.title; else value.toTitle = node.title;
        value.references.push(routeRef("transport", node)); limits(node.data.limits);
        if (!node.data.modes.includes(leg.mode) || current.publishedVersion !== ref.version || ["withdrawn", "deleted"].includes(current.state)) reject("节点版本已替换、停用或不支持运输方式");
        if (departure && arrival && Date.parse(arrival) > Date.parse(departure)) {
          const gate = await once(`safety:${routeNodeKey(ref)}:${departure}:${arrival}`, async () => {
            const gate = await assessResourceSafetyIn(context.store, { tenantId: context.access.tenantId, enterpriseId: null }, ref, { from: departure, until: arrival }, () => now);
            source.sources.push({ ...gate, evaluatedAt: undefined }); return gate;
          });
          value.references.push(...gate.evidence.map(fact => ({ kind: "safety" as const, id: fact.id, revision: fact.version })));
          if (gate.state === "blocked") reject(gate.reasons.join("；")); else if (gate.state === "needs_review") pending(gate.reasons.join("；"));
        }
      }
      if (schedule && data) {
        value.references.push(routeRef("transport", schedule)); limits(data.limits);
        if (data.movementState === "cancelled") reject("原班期已取消");
        if (schedule.source.confirmation !== "confirmed" || !schedule.source.confirmedAt || Date.parse(schedule.source.confirmedAt) > now.getTime() || data.capacityBasis === "reported") pending("班期仅申报或未取得确认份额");
      }
      if (!trip) pending(leg.mode === "road" ? "尚无本企业原实配趟次，公路仅按登记时长估计" : "尚无本企业原实配趟次，须原订舱及资源核定");
      else {
        value.references.push(routeRef("trip", trip));
        const facts = await once(`trip:${trip.id}`, async () => {
          const targets = tripTargets(trip), reservations = await context.store.waybills.capacities({ targetIds: targets.map(target => target.id) }),
            qualifications = await context.store.directory.qualifications(trip.enterpriseId, trip.actualCarrierPartyId);
          const resources: TransportRecord[] = [];
          for (const target of targets) {
            const current = await context.store.transportResources.get(target.id), version = await context.store.transportResources.version(target);
            source.sources.push([current, version]); if (version) resources.push(version);
          }
          for (const target of assignmentResources(trip.assignment)) {
            const safety = await context.store.resourceSafety.targetRecords(target.reference.id, trip.enterpriseId); source.sources.push(safety);
            for (const fact of safety.rows) if (fact.state === "active" && fact.data.kind === "plan") source.sources.push([
              await context.store.resourceSafety.get(fact.data.standard.id), await context.store.resourceSafety.version(fact.data.standard)]);
          }
          if (trip.assignment.mode === "road") for (const driver of trip.assignment.drivers) source.sources.push([
            await context.store.resourceSafety.get(driver.policy.id), await context.store.resourceSafety.version(driver.policy)]);
          source.sources.push(reservations, qualifications); let failure: string | null = null;
          try { await original.waybills.resources.checkTripIn(context, trip, true); }
          catch (error) { if (!(error instanceof MultimodalError) || !["state_conflict", "revision_conflict"].includes(error.code)) throw error; failure = error.message; }
          return { reservations, qualifications, resources, failure };
        });
        if (facts.failure) pending(facts.failure);
        value.references.push(...facts.resources.map(row => routeRef("transport", row)), ...facts.reservations.map(row => routeRef("capacity", row)), ...facts.qualifications.map(row => routeRef("qualification", row)));
        const valid = facts.qualifications.filter(q => qualificationValidity(q, new Date(trip.loadFrom)) === "valid" && qualificationValidity(q, new Date(trip.releaseUntil)) === "valid");
        if (!valid.some(q => q.category === "business-license") || !valid.some(q => q.scopes.includes(leg.mode))) pending("承运资质未确认覆盖完整装卸运输窗口");
        if (source.cargo.some(row => row.dangerousGoods === "yes")) {
          try { await original.waybills.workflow.qualification(context, trip.enterpriseId, leg.mode, trip.actualCarrierPartyId, true); }
          catch (error) { if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error; pending(error.message); }
        }
        const physical = assignmentResources(trip.assignment).filter(target => target.type !== "road_driver" && !(trip.assignment.mode === "road" && trip.assignment.trailer && target.type === "road_vehicle"));
        if (physical.length !== 1) pending("多实体容量须先明确逐车或车皮装载分配，不能自动均摊");
        const targets = new Set([...physical.map(target => target.reference.id), ...("schedule" in trip.assignment ? [trip.assignment.schedule.id] : [])]);
        if (facts.reservations.some(row => row.unit === "exclusive" && row.tripId !== trip.id && overlaps(row, trip.loadFrom, trip.releaseUntil))) reject("实体资源存在其他趟次有效占用");
        for (const record of facts.resources) {
          limits(record.data.limits);
          const current = await once(`current:${record.id}`, async () => context.store.transportResources.get(record.id));
          if (!current || current.publishedVersion !== record.revision || ["withdrawn", "deleted"].includes(current.state)) reject("原实配资源版本已替换或停用");
          if (record.source.confirmation !== "confirmed" || !record.source.confirmedAt || Date.parse(record.source.confirmedAt) > now.getTime()) pending("实配资源缺少当前真实确认");
          if (record.data.kind === "resource") {
            if (record.data.controlBasis === "reported") reject("申报资源尚无真实可支配依据");
            const driver = trip.assignment.mode === "road" ? trip.assignment.drivers.find(driver => driver.resource.id === record.id) : undefined;
            const gate = await once(`resource-safety:${record.id}:${trip.id}`, async () => {
              const gate = await assessResourceSafetyIn(context.store, { tenantId: context.access.tenantId, enterpriseId: trip.enterpriseId }, { id: record.id, version: record.revision },
                { from: trip.loadFrom, until: trip.releaseUntil, ...(driver ? { driverPolicy: driver.policy, activity: "driving" } : {}) }, () => now);
              source.sources.push({ ...gate, evaluatedAt: undefined }); return gate;
            });
            value.references.push(...gate.evidence.map(fact => ({ kind: "safety" as const, id: fact.id, revision: fact.version })));
            if (gate.state === "blocked") reject(gate.reasons.join("；")); else if (gate.state === "needs_review") pending(gate.reasons.join("；"));
          } else if (record.data.kind === "schedule") {
            if (record.data.movementState === "cancelled") reject("原实配班期已经取消");
            if (record.data.cutoffAt && ready !== null && Date.parse(record.data.cutoffAt) < Math.max(ready, now.getTime())) reject("原实配班期截单无法衔接");
          }
          if (!targets.has(record.id) || record.data.kind !== "resource" && record.data.kind !== "schedule") continue;
          const dimensions = record.data.capacities.filter(row => row.unit !== "wagon");
          if (!dimensions.length) pending("原实配资源没有可核容量维度");
          for (const dimension of dimensions) {
            const amount = dimension.unit === "kg" ? amounts.tonne && multiply(amounts.tonne, exact(1000n)) : dimension.unit in amounts ? amounts[dimension.unit as keyof typeof amounts] : null;
            if (!amount || dimension.confirmed === null) { pending("容量维度缺少本批准确计量或确认份额"); continue; }
            const occupied = sumQuantity(facts.reservations.filter(row => row.target.id === record.id && row.unit === dimension.unit && overlaps(row, trip.loadFrom, trip.releaseUntil)), row => row.quantity);
            if (compare(amount, subtract(decimal(dimension.confirmed), occupied)) > 0) reject("确认容量扣除原有效占用后不足");
          }
        }
      }
      value.issues = [...new Set(value.issues)]; result.push(value);
    }
    return result;
  }
  return { read, limited: () => limited };
}
