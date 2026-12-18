/** 沿原计划DAG逐批计算；合批等最晚前序，拆批分别接班，不把纯运行分钟相加当全程ETA。 */
import { compare, decimal } from "../billing/decimal";
import type { PlanFlow } from "../transport-plans/contracts";
import { planConflict, sumQuantity } from "../transport-plans/rules";
import type { TransportRecord } from "../transport-resources/contracts";
import type { Waybill } from "../waybills/contracts";
import { MultimodalError } from "../contracts";
import { PlanEtaPreview, type EtaFlow, type EtaReference, type PreviewPlanEta } from "./eta-contracts";
import type { EtaContext, EtaServices } from "./eta-ports";
import { etaRef, etaScopeIn } from "./eta-source";
import { forecastPages } from "./forecast-source-utils";
import { optimizationHash } from "./observe";
const sameNode = (a: { id: string; version: number }, b: { id: string; version: number }) => a.id === b.id && a.version === b.version;
const latest = (values: string[]) => new Date(Math.max(...values.map(value => Date.parse(value)))).toISOString();
const unique = (values: EtaReference[]) => [...new Map(values.map(value => [`${value.kind}:${value.id}:${value.revision}`, value])).values()]
  .sort((a, b) => `${a.kind}:${a.id}:${a.revision}`.localeCompare(`${b.kind}:${b.id}:${b.revision}`));
export async function observePlanEta(context: EtaContext, enterpriseId: string, request: PreviewPlanEta, original: EtaServices, now: Date): Promise<PlanEtaPreview> {
  const scope = await etaScopeIn(context, enterpriseId, request, original), { plan, order, flows } = scope;
  if (!flows.length) planConflict("本企业没有当前可读的计划批次");
  const timing = new Map(request.timing.map(value => [value.segmentId, value])), segments = plan.segments.filter(value => flows.some(flow => flow.segmentId === value.id));
  if (timing.size !== request.timing.length || timing.size !== segments.length || segments.some(segment => !timing.has(segment.id))) planConflict("须逐一选择本次可读运输段的原线路作业与缓冲依据");
  const sourceData: unknown[] = [order, plan, request, scope.references, [...scope.orders].sort((a, b) => a.id.localeCompare(b.id))], references: EtaReference[] = [...scope.references], issues: string[] = [], bills: Waybill[] = [];
  for (const contract of scope.orders.filter(value => value.enterpriseId === enterpriseId)) {
    const rows = await context.store.waybills.waybills({ orderId: contract.id });
    for (const bill of rows.filter(value => value.planId === plan.id && flows.some(flow => flow.id === value.flowId) && !["draft", "cancelled", "deleted"].includes(value.state))) {
      await original.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill }); bills.push(bill);
    }
  }
  if (bills.length > 10000) planConflict("原执行明细超出本次完整读取范围");
  sourceData.push([...bills].sort((a, b) => a.id.localeCompare(b.id)));
  const schedules = await forecastPages((offset, limit) => context.store.transportResources.page({ enterpriseId, kind: "schedule", offset, limit, sort: "updated_desc" }, "published"), value => value.id);
  if (!schedules.complete) issues.push("本企业班期超过完整读取上限，本次不是全量下一班期核对");
  const scheduleRows: TransportRecord[] = [];
  for (const schedule of [...schedules.rows].sort((a, b) => a.id.localeCompare(b.id))) {
    const current = await context.store.transportResources.get(schedule.id);
    if (!current || current.tenantId !== context.access.tenantId || schedule.tenantId !== context.access.tenantId || current.enterpriseId !== enterpriseId || schedule.enterpriseId !== enterpriseId) planConflict("原班期目录范围不符");
    if (current.publishedVersion !== schedule.revision || ["withdrawn", "deleted"].includes(current.state)) continue;
    scheduleRows.push(schedule); sourceData.push([current, schedule]);
  }
  const visibleIds = new Set(flows.map(value => value.id)), resolved = new Map<string, EtaFlow>(), visiting = new Set<string>();
  async function visit(flow: PlanFlow): Promise<EtaFlow> {
    if (resolved.has(flow.id)) return resolved.get(flow.id)!;
    if (visiting.has(flow.id)) planConflict("原货物流存在循环，不能生成ETA"); visiting.add(flow.id);
    const segment = segments.find(value => value.id === flow.segmentId); if (!segment) planConflict("原批次缺少运输段");
    const basis = timing.get(segment.id)!, parentIds = flow.sources.map(value => value.flowId).filter(id => visibleIds.has(id)), flowIssues: string[] = [], flowRefs: EtaReference[] = [];
    const parents: EtaFlow[] = [];
    for (const id of parentIds) parents.push(await visit(flows.find(value => value.id === id)!));
    const route = await context.store.transportResources.version(basis.route), currentRoute = await context.store.transportResources.get(basis.route.id);
    if (!route || !currentRoute || route.tenantId !== context.access.tenantId || currentRoute.tenantId !== context.access.tenantId
      || route.enterpriseId !== currentRoute.enterpriseId || route.enterpriseId !== null && route.enterpriseId !== enterpriseId
      || route.data.kind !== "reference_route" && route.data.kind !== "service_route") throw new MultimodalError("denied", "原线路版本不属于当前企业可读范围");
    const leg = route.data.legs[basis.legIndex];
    if (!leg || !sameNode(leg.from, segment.from) || !sameNode(leg.to, segment.to) || leg.mode !== segment.mode) planConflict("作业时长须来自该原段相同方式和节点版本的线路段");
    sourceData.push([currentRoute, route]); flowRefs.push(etaRef("transport", route));
    if (currentRoute.publishedVersion !== route.revision || route.state !== "published" || ["withdrawn", "deleted"].includes(currentRoute.state)) flowIssues.push("原线路版本已撤回或被替换，须重新核定作业依据");
    const nodeTitles: string[] = [];
    for (const node of [segment.from, segment.to]) {
      const version = await context.store.transportResources.version(node), current = await context.store.transportResources.get(node.id);
      if (!version || !current || version.tenantId !== context.access.tenantId || current.tenantId !== context.access.tenantId || version.enterpriseId !== null || current.enterpriseId !== null || version.data.kind !== "node") planConflict("ETA缺少原公共节点");
      sourceData.push([current, version]); flowRefs.push(etaRef("transport", version));
      nodeTitles.push(version.title);
      if (!version.data.modes.includes(segment.mode) || current.publishedVersion !== node.version || ["withdrawn", "deleted"].includes(current.state)) flowIssues.push("节点支持方式或当前发布版本已变化");
    }
    const flowBills = bills.filter(value => value.flowId === flow.id).sort((a, b) => a.id.localeCompare(b.id)), exactCargo = flow.cargo.every(line => compare(decimal(line.quantity),
      sumQuantity(flowBills.flatMap(value => value.cargo).filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity)) === 0)
      && flowBills.every(bill => bill.cargo.every(line => flow.cargo.some(value => value.lineId === line.lineId && value.unit === line.unit)));
    flowRefs.push(...flowBills.map(value => etaRef("waybill", value)));
    const flowOrders = "bindings" in plan ? scope.orders.filter(contract => plan.bindings.some(binding => binding.orderId === contract.id && binding.flowIds.includes(flow.id))) : [order],
      owned = flowOrders.length > 0 && flowOrders.every(contract => contract.enterpriseId === enterpriseId),
      starts = flowOrders.flatMap(contract => contract.payload.kind === "transport" ? [contract.payload.readyFrom] : []);
    if (!owned) flowIssues.push("该段由其他合同承运方负责，未取得其当前运输预计时间，不能用本企业班期代替");
    const fromOriginal = !flow.sources.length ? starts.length === flowOrders.length && starts.length ? latest(starts) : null
      : parents.length === flow.sources.length && parents.every(value => value.arrivalAt !== null) ? latest(parents.map(value => value.arrivalAt!)) : null;
    const flowResult: EtaFlow = { flowId: flow.id, segmentId: segment.id, title: flow.title, mode: segment.mode, from: segment.from, to: segment.to,
      segmentTitle: segment.title, fromTitle: nodeTitles[0], toTitle: nodeTitles[1], cargo: flow.cargo,
      sources: flow.sources.filter(value => visibleIds.has(value.flowId)), hasHiddenSources: parentIds.length !== flow.sources.length,
      sourceFlowIds: parentIds, readyAt: fromOriginal, handlingMinutes: leg.handlingMinutes, bufferMinutes: basis.bufferMinutes,
      departureAt: null, arrivalAt: null, waitingMinutes: null, travelMinutes: null, status: "needs_review", basis: "unavailable",
      plannedArrivalAt: segment.arrivalUntil, late: null, schedule: null, tripIds: [], issues: flowIssues, references: [] };
    if (exactCargo && flowBills.length && flowBills.every(value => value.arrivedAt && Date.parse(value.arrivedAt) <= now.getTime())) {
      flowResult.status = "actual"; flowResult.basis = "actual_arrival"; flowResult.arrivalAt = latest(flowBills.map(value => value.arrivedAt!));
      flowResult.departureAt = flowBills.every(value => value.departedAt) ? latest(flowBills.map(value => value.departedAt!)) : null;
    } else {
      const ready = fromOriginal && leg.handlingMinutes !== null
        ? Date.parse(fromOriginal) + (leg.handlingMinutes + basis.bufferMinutes) * 60000 : null;
      flowResult.readyAt = ready === null ? null : new Date(ready).toISOString();
      let needsConnection = true;
      if (exactCargo && flowBills.length) {
        const arrivals: string[] = [], departures: string[] = [];
        let progressed = 0;
        for (const bill of flowBills) {
          if (bill.arrivedAt && Date.parse(bill.arrivedAt) <= now.getTime()) { progressed++; arrivals.push(bill.arrivedAt); if (bill.departedAt) departures.push(bill.departedAt); continue; }
          if (!bill.tripId || bill.operatorEnterpriseId !== enterpriseId) { flowIssues.push("未取得该受托运单当前可读的原趟次预计到达"); continue; }
          const trip = await context.store.waybills.get("trip", bill.tripId);
          if (!trip) { flowIssues.push("原分派趟次缺失"); continue; }
          await original.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: trip }); sourceData.push(trip); flowRefs.push(etaRef("trip", trip)); flowResult.tripIds.push(trip.id);
          if (["draft", "cancelled"].includes(trip.state) || !sameNode(trip.from, segment.from) || !sameNode(trip.to, segment.to) || trip.assignment.mode !== segment.mode) { flowIssues.push("原分派趟次已取消或与该段不符"); continue; }
          const departed = bill.departedAt ?? trip.actualDepartureAt;
          if (departed && Date.parse(departed) <= now.getTime()) progressed++;
          if (departed && Date.parse(departed) > now.getTime() || trip.actualArrivalAt && Date.parse(trip.actualArrivalAt) > now.getTime()) { flowIssues.push("原实际发到时间晚于观察时点，须核实记录"); continue; }
          // 已发运事实先于未来班期配置；当前班期替换不能抹掉已经在途的原趟次。
          if ("schedule" in trip.assignment && !departed) {
            const assignedSchedule = trip.assignment.schedule, schedule = scheduleRows.find(value => value.id === assignedSchedule.id && value.revision === assignedSchedule.version);
            if (!schedule || schedule.data.kind !== "schedule" || schedule.data.movementState === "cancelled") { flowIssues.push("原分派班期已变更或取消，不能继续旧时刻"); continue; }
            flowRefs.push(etaRef("transport", schedule)); flowResult.schedule = trip.assignment.schedule;
            if (ready !== null && schedule.data.cutoffAt && Date.parse(schedule.data.cutoffAt) < Math.max(ready, now.getTime())) { flowIssues.push("已赶不上分派班期截单，须原业务改派"); continue; }
          }
          const departure = departed ?? trip.departureAt, arrival = trip.actualArrivalAt ?? trip.arrivalAt;
          if (!departed && (ready === null || Date.parse(departure) < Math.max(ready, now.getTime())) || !trip.actualArrivalAt && Date.parse(arrival) < now.getTime()
            || Date.parse(arrival) < Date.parse(departure)) { flowIssues.push("原分派时刻已错过或不能衔接，缺少新的可信预计时间"); continue; }
          departures.push(departure); arrivals.push(arrival);
        }
        needsConnection = progressed !== flowBills.length;
        if (arrivals.length === flowBills.length) {
          flowResult.departureAt = departures.length ? latest(departures) : null; flowResult.arrivalAt = latest(arrivals); flowResult.basis = "assigned_trip";
        }
      } else if (flowBills.length) flowIssues.push("该批只完成部分分派，尚不能用部分运单代表全批到达");
      else if (ready !== null && owned && segment.mode === "road") {
        if (leg.travelMinutes === null) flowIssues.push("原公路段缺少可信运行时长");
        else {
          const departure = Math.max(ready, now.getTime(), Date.parse(segment.departureFrom)); flowResult.departureAt = new Date(departure).toISOString();
          flowResult.arrivalAt = new Date(departure + leg.travelMinutes * 60000).toISOString(); flowResult.basis = "registered_road_time";
          flowIssues.push("按登记路程时长估计，尚未取得本批真实派车和资源可用确认");
        }
      } else if (ready !== null && owned) {
        const candidates = scheduleRows.filter(value => value.data.kind === "schedule" && value.data.mode === segment.mode && sameNode(value.data.from, segment.from) && sameNode(value.data.to, segment.to)
          && value.data.movementState !== "cancelled" && value.source.confirmation === "confirmed" && value.source.confirmedAt && Date.parse(value.source.confirmedAt) <= now.getTime()
          && value.data.capacityBasis !== "reported" && Date.parse(value.data.departureAt) >= Math.max(ready, now.getTime(), Date.parse(segment.departureFrom))
          && (!value.data.cutoffAt || Date.parse(value.data.cutoffAt) >= Math.max(ready, now.getTime())))
          .sort((a, b) => a.data.kind === "schedule" && b.data.kind === "schedule" ? Date.parse(a.data.departureAt) - Date.parse(b.data.departureAt) || a.id.localeCompare(b.id) : 0);
        const next = candidates[0];
        if (next?.data.kind === "schedule") {
          flowResult.departureAt = next.data.departureAt; flowResult.arrivalAt = next.data.arrivalAt; flowResult.schedule = { id: next.id, version: next.revision };
          flowResult.basis = "next_schedule"; flowRefs.push(etaRef("transport", next)); flowIssues.push("下一可赶班期仅为时刻建议，仍须原订舱、容量及资格核定");
        } else flowIssues.push("没有可赶上截单的下一已确认班期");
      }
      if (needsConnection) {
        if (leg.handlingMinutes === null) flowIssues.push("原线路未核定节点作业时长");
        if (!fromOriginal) flowIssues.push("前序到达未知，不能自动跳过未完成的衔接");
        if (parentIds.length !== flow.sources.length) flowIssues.push("上游批次不在本次读取范围，须取得原交接到达依据");
        if (parents.some(value => value.status === "needs_review")) flowIssues.push("前序ETA尚有待核条件");
      }
      if (flowResult.arrivalAt && !flowIssues.length) flowResult.status = "estimated";
      if (flowResult.departureAt && Date.parse(flowResult.departureAt) > Date.parse(segment.departureUntil)) flowIssues.push("新时刻超出原计划发运窗，须按原变更办理");
      if (route.data.kind === "service_route" && flowResult.departureAt && flowResult.arrivalAt
        && (Date.parse(route.data.validFrom) > Date.parse(flowResult.departureAt) || Date.parse(route.data.validUntil) < Date.parse(flowResult.arrivalAt))) flowIssues.push("服务线路有效期未覆盖本次预计运输");
      if (flowIssues.length) flowResult.status = "needs_review";
    }
    if (flowResult.departureAt && flowResult.arrivalAt) flowResult.travelMinutes = Math.max(0, (Date.parse(flowResult.arrivalAt) - Date.parse(flowResult.departureAt)) / 60000);
    if (flowResult.departureAt && flowResult.readyAt) flowResult.waitingMinutes = Math.max(0, (Date.parse(flowResult.departureAt) - Date.parse(flowResult.readyAt)) / 60000);
    flowResult.late = flowResult.arrivalAt === null ? null : Date.parse(flowResult.arrivalAt) > Date.parse(segment.arrivalUntil);
    flowResult.references = unique(flowRefs); flowResult.issues = [...new Set(flowIssues)]; references.push(...flowResult.references);
    resolved.set(flow.id, flowResult); visiting.delete(flow.id); return flowResult;
  }
  for (const flow of flows) await visit(flow);
  const leaves = flows.filter(flow => !flows.some(other => other.sources.some(source => source.flowId === flow.id))), terminal = leaves.map(flow => resolved.get(flow.id)!);
  const arrival = terminal.every(flow => flow.arrivalAt !== null) ? latest(terminal.map(flow => flow.arrivalAt!)) : null,
    promised = scope.visibility === "coordination" ? null : order.acceptedQuote?.promisedArrivalAt ?? null, results = [...resolved.values()];
  if (scope.visibility === "coordination") issues.push("本次展示项目全程；客户承诺分属各合同，不用单份合同承诺代表全项目");
  const value = { tenantId: context.access.tenantId, enterpriseId, orderId: order.id, projectId: scope.projectId, planId: plan.id, request,
    orderNumber: order.internalNumber, planVersion: plan.version,
    method: "original-plan-eta-v1" as const, visibility: scope.visibility, coverage: schedules.complete ? "complete" as const : "limited" as const,
    promisedArrivalAt: promised, plannedArrivalAt: latest(terminal.map(flow => flow.plannedArrivalAt)), latestEstimatedArrivalAt: arrival,
    late: arrival && promised ? Date.parse(arrival) > Date.parse(promised) : null,
    status: results.every(flow => flow.status === "actual") ? "actual" as const : arrival && results.every(flow => flow.status !== "needs_review") && schedules.complete ? "estimated" as const : "needs_review" as const,
    flows: results, issues, references: unique(references) };
  // 保存重新计算当前ETA；摘要锁住原事实和时刻选择。公路从现在出发产生的秒数变化不是来源变化，
  // 错过截单、换班期、进度或待核条件改变仍必须重新观察。
  const decisions = results.map(flow => ({ flowId: flow.flowId, basis: flow.basis, schedule: flow.schedule, tripIds: flow.tripIds, status: flow.status, issues: flow.issues }));
  return PlanEtaPreview.parse({ ...value, evaluatedAt: now.toISOString(), basisHash: optimizationHash([sourceData, scope.visibility, value.coverage, decisions, issues]) });
}
