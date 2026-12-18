/** 从已获权运单观察可安排趟次；所有数量/容量/安全取原仓储，原子占用仍归MM07。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../contracts";
import { compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import type { CargoPosition, CargoReservation, CargoHold } from "../transport-plans/contracts";
import type { ProjectPosition, ProjectReservation, ProjectHold } from "../transport-plans/project-contracts";
import { cargoBalances, planConflict, positionAvailability, quantity, sumQuantity } from "../transport-plans/rules";
import { projectCargoBalances } from "../transport-plans/project-rules";
import { assignmentResources, overlaps, tripTargets, validateCapacityUses } from "../waybills/rules";
import { assessResourceSafetyIn } from "../resource-safety/readiness";
import { evaluateContractGates } from "../orders/rules";
import { qualificationValidity } from "../directory";
import type { WaybillExecutionScope } from "../waybills/context";
import type { CapacityUse, Trip, Waybill } from "../waybills/contracts";
import type { TransportRecord } from "../transport-resources/contracts";
import { DispatchCandidate, DispatchPreview, type PreviewDispatch, type OptimizationReference } from "./contracts";
import type { OptimizationContext, OptimizationDependencies } from "./ports";
import { rankDispatch } from "./rules";

export const optimizationHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const ref = (kind: OptimizationReference["kind"], value: { id: string; revision: number }): OptimizationReference => ({ kind, id: value.id, revision: value.revision });
const uniqueRefs = (values: OptimizationReference[]) => [...new Map(values.map(value => [`${value.kind}:${value.id}:${value.revision}`, value])).values()]
  .sort((a, b) => `${a.kind}:${a.id}:${a.revision}`.localeCompare(`${b.kind}:${b.id}:${b.revision}`));
const sorted = <T extends { id: string }>(values: T[]) => [...values].sort((a, b) => a.id.localeCompare(b.id));
function knownConflict(error: unknown): string {
  if (!(error instanceof MultimodalError) || !["state_conflict", "revision_conflict"].includes(error.code)) throw error; return error.message;
}
function capacityUses(waybill: Waybill, trip: Trip, resources: TransportRecord[]): CapacityUse[] {
  const physical = assignmentResources(trip.assignment).filter(value => value.type !== "road_driver"
    && !(trip.assignment.mode === "road" && trip.assignment.trailer && value.type === "road_vehicle"));
  if (physical.length !== 1) planConflict("多车皮或多实体分配需要明确装载方案，不能均摊猜测");
  const targets = [...physical.map(value => value.reference), ...("schedule" in trip.assignment ? [trip.assignment.schedule] : [])];
  return targets.flatMap(target => {
    const source = resources.find(value => value.id === target.id);
    if (!source || source.data.kind !== "resource" && source.data.kind !== "schedule") planConflict("缺少原资源容量");
    return source.data.capacities.filter(value => value.unit !== "wagon").map(dimension => {
      const unit = dimension.unit;
      const value = unit === "tonne" || unit === "kg" ? (waybill.cargo.every(line => line.weightTonnes !== null)
        ? quantity(multiply(sumQuantity(waybill.cargo, line => line.weightTonnes!), exact(unit === "kg" ? 1000n : 1n))) : null)
        : unit === "m3" ? (waybill.cargo.every(line => line.volumeM3 !== null) ? quantity(sumQuantity(waybill.cargo, line => line.volumeM3!)) : null)
          : unit === "piece" ? (waybill.cargo.every(line => line.pieces !== null) ? String(waybill.cargo.reduce((sum, line) => sum + BigInt(line.pieces!), 0n)) : null)
            : unit === "vehicle" && waybill.cargo.every(line => line.unit === "vehicle") ? quantity(sumQuantity(waybill.cargo, line => line.quantity)) : null;
      if (value === null) planConflict("本运单缺少原容量维度的准确计量或箱货分配，不能估算");
      return { target, unit, quantity: value };
    });
  });
}
async function observeCargo(context: OptimizationContext, bill: Waybill, scope: WaybillExecutionScope) {
  const store = context.store.transportPlans, order = scope.order, segment = scope.segment;
  const source = await (async () => {
    if (scope.project) {
      const id = scope.project.project.id, positions = await store.projects.records(id, "position"), reservations = await store.projects.records(id, "reservation"),
        holds = await store.projects.records(id, "hold"), movements = await store.projects.records(id, "movement");
      projectCargoBalances(scope.project.project, positions, movements, reservations, holds); return { positions, reservations, holds };
    }
    const positions = await store.records(order.id, "position"), reservations = await store.records(order.id, "reservation"),
      holds = await store.records(order.id, "hold"), movements = await store.records(order.id, "movement");
    cargoBalances(order, positions, movements, reservations, holds); return { positions, reservations, holds };
  })();
  const positions: Array<CargoPosition | ProjectPosition> = source.positions,
    reservations: Array<CargoReservation | ProjectReservation> = source.reservations, holds: Array<CargoHold | ProjectHold> = source.holds;
  const allocations: DispatchPreview["allocations"] = [], issues: DispatchPreview["issues"] = [];
  for (const line of bill.cargo) {
    let needed = decimal(line.quantity);
    for (const position of sorted(positions)) {
      if (position.lineId !== line.lineId || position.unit !== line.unit || position.location.kind !== "node"
        || position.location.node.id !== segment.from.id || position.location.node.version !== segment.from.version) continue;
      if (scope.project && (!("contractId" in position) || position.contractId !== order.id || position.custodianEnterpriseId !== bill.operatorEnterpriseId
        || position.receivingFlowId && position.receivingFlowId !== scope.project.flow.id
        || (scope.project.flow.sources.length ? !scope.project.flow.sources.some(source => source.flowId === position.sourceFlowId) : position.sourceFlowId !== null))) continue;
      const free = positionAvailability(position, reservations, holds).free;
      if (compare(free, exact(0n)) <= 0 || compare(needed, exact(0n)) <= 0) continue;
      const take = compare(free, needed) < 0 ? free : needed;
      allocations.push({ positionId: position.id, expectedRevision: position.revision, lineId: line.lineId, quantity: quantity(take) }); needed = subtract(needed, take);
    }
    if (compare(needed, exact(0n)) > 0) issues.push({ code: "cargo_unavailable", message: `${line.title}尚缺${quantity(needed)} ${line.unit}本节点可领用货物` });
  }
  if (allocations.length > 100) planConflict("货物位置超过原单次分配上限，须先办理原合批或拆分运单");
  const visiblePositions = positions.filter(value => !scope.project || "contractId" in value && value.contractId === order.id && value.custodianEnterpriseId === bill.operatorEnterpriseId),
    visibleIds = new Set(visiblePositions.map(value => value.id));
  return { allocations, issues, sources: [sorted(positions), sorted(reservations), sorted(holds)],
    references: [...visiblePositions.map(value => ref("position", value)), ...reservations.filter(value => visibleIds.has(value.positionId)).map(value => ref("reservation", value)),
      ...holds.filter(value => visibleIds.has(value.positionId)).map(value => ref("hold", value))] };
}
export async function observeDispatchIn(context: OptimizationContext, enterpriseId: string, request: PreviewDispatch, dependencies: OptimizationDependencies, clock: () => Date): Promise<DispatchPreview> {
  const waybills = dependencies.waybills, bill = await waybills.workflow.get(context, "waybill", request.waybillId);
  await waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: bill });
  if (bill.operatorEnterpriseId !== enterpriseId) throw new MultimodalError("denied", "仅本运单实际承运企业可准备调度方案");
  if (bill.revision !== request.expectedWaybillRevision) throw new MultimodalError("revision_conflict", "原运单已变化");
  if (bill.state !== "draft") planConflict("调度优化仅准备本方未分派的原运单，改派须先走正式变更");
  const scope = await waybills.workflow.basis(context, bill, "read"), { order, plan, segment, commission } = scope, now = clock();
  const ready = new Date(Date.parse(request.readyAt) + (request.handlingMinutes + request.bufferMinutes) * 60000).toISOString();
  const cargo = await observeCargo(context, bill, scope), issues = [...cargo.issues];
  const payment = waybills.workflow.dependencies.payments ? await waybills.workflow.dependencies.payments.observeIn(context, order) : null,
    gates = evaluateContractGates(order, payment, now), enterprise = await context.store.find(enterpriseId);
  if (gates.contract !== "effective") issues.push({ code: "contract_gate", message: gates.reasons.join("；") || "原合同尚不可执行" });
  if (!enterprise || enterprise.state !== "active") issues.push({ code: "enterprise_inactive", message: "当前企业不能承接新调度" });
  if (commission && commission.state !== "accepted") issues.push({ code: "commission_inactive", message: "原委托当前并非已接受执行状态" });
  try { await waybills.workflow.basis(context, bill, "reserve"); }
  catch (error) { issues.push({ code: "execution_basis", message: knownConflict(error) }); }
  const other = (await context.store.waybills.waybills({ orderId: order.id })).filter(value => value.id !== bill.id && !["draft", "cancelled", "deleted"].includes(value.state));
  const flow = plan.flows.find(value => value.id === bill.flowId);
  for (const line of bill.cargo) {
    const planned = flow?.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit),
      allocated = sumQuantity(other.filter(value => value.flowId === bill.flowId).flatMap(value => value.cargo).filter(value => value.lineId === line.lineId), value => value.quantity),
      commissioned = commission?.cargo.find(value => value.lineId === line.lineId && value.unit === line.unit),
      committed = sumQuantity(other.filter(value => commission && value.commissionId === commission.id).flatMap(value => value.cargo).filter(value => value.lineId === line.lineId), value => value.quantity);
    if (!planned || compare(decimal(line.quantity), subtract(decimal(planned.quantity), allocated)) > 0 || commission
      && (!commissioned || compare(decimal(line.quantity), subtract(decimal(commissioned.quantity), committed)) > 0)) issues.push({ code: "scope_quantity", message: `${line.title}超出原计划批次或委托剩余量` });
  }
  const first = await context.store.waybills.page(enterpriseId, { kind: "trip", mode: bill.mode, state: "scheduled", offset: 0, limit: 100 }),
    second = first.total > 100 ? await context.store.waybills.page(enterpriseId, { kind: "trip", mode: bill.mode, state: "scheduled", offset: 100, limit: 100 }) : { rows: [], total: first.total };
  const trips = [...first.rows, ...second.rows].flatMap(value => value.kind === "trip" ? [value.value] : []).sort((a, b) => a.id.localeCompare(b.id));
  const allReferences: OptimizationReference[] = [ref("order", order), ref(scope.project ? "project_plan" : "plan", plan), ref("waybill", bill), ...cargo.references,
    ...other.filter(value => value.operatorEnterpriseId === enterpriseId).map(value => ref("waybill", value)), ...(commission ? [ref("commission", commission)] : [])];
  const sourceData: unknown[] = [order, plan, commission, scope.project?.project ?? null, bill, sorted(other), cargo.sources, payment, enterprise];
  const candidates: DispatchCandidate[] = [];
  for (const trip of trips) {
    await waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: trip });
    const candidate: DispatchCandidate = { tripId: trip.id, tripRevision: trip.revision, number: trip.number, state: "eligible", issues: [...issues],
      departureAt: trip.departureAt, arrivalAt: trip.arrivalAt, waitingMinutes: Math.max(0, (Date.parse(trip.departureAt) - Date.parse(ready)) / 60000),
      travelMinutes: Math.max(0, (Date.parse(trip.arrivalAt) - Date.parse(trip.departureAt)) / 60000), capacities: [],
      cost: { status: "not_connected", currency: "CNY", amount: null, evidence: null, sourceRevision: null }, references: [ref("trip", trip)], rank: null };
    const reject = (code: string, message: string) => { candidate.state = "rejected"; candidate.issues.push({ code, message }); };
    const pending = (code: string, message: string) => { if (candidate.state !== "rejected") candidate.state = "needs_review"; candidate.issues.push({ code, message }); };
    if (issues.length) candidate.state = "needs_review";
    if (trip.enterpriseId !== enterpriseId || trip.assignment.mode !== bill.mode || trip.from.id !== segment.from.id || trip.from.version !== segment.from.version
      || trip.to.id !== segment.to.id || trip.to.version !== segment.to.version) reject("route_mismatch", "趟次方式或起讫节点版本不属于原合同段");
    if (Date.parse(trip.loadFrom) < Date.parse(request.readyAt) || Date.parse(trip.departureAt) < Date.parse(ready) || Date.parse(trip.departureAt) < now.getTime()
      || Date.parse(trip.departureAt) < Date.parse(segment.departureFrom) || Date.parse(trip.departureAt) > Date.parse(segment.departureUntil)
      || Date.parse(trip.arrivalAt) > Date.parse(segment.arrivalUntil)) reject("time_window", "到站作业、缓冲或发到时间不能满足原安排");
    if (commission?.arrangement === "delegated" && commission.supplierEnterpriseId === null && trip.actualCarrierPartyId !== commission.supplier?.id) reject("carrier_mismatch", "趟次实际承运方不是原委托的直接受托方");
    sourceData.push(trip);
    const targets = tripTargets(trip), capacities = sorted(await context.store.waybills.capacities({ targetIds: targets.map(value => value.id) }));
    sourceData.push(capacities); candidate.references.push(...capacities.map(value => ref("capacity", value)));
    const rawResources: TransportRecord[] = [];
    for (const reference of [...targets, trip.from, trip.to]) {
      const current = await context.store.transportResources.get(reference.id), version = await context.store.transportResources.version(reference);
      sourceData.push([current, version]); if (version) { rawResources.push(version); candidate.references.push(ref("transport", version)); }
    }
    const qualifications = sorted(await context.store.directory.qualifications(enterpriseId, trip.actualCarrierPartyId));
    sourceData.push(qualifications); candidate.references.push(...qualifications.map(value => ref("qualification", value)));
    const covering = qualifications.filter(value => qualificationValidity(value, new Date(trip.loadFrom)) === "valid" && qualificationValidity(value, new Date(trip.releaseUntil)) === "valid");
    if (!covering.some(value => value.category === "business-license") || !covering.some(value => value.scopes.includes(bill.mode))) reject("qualification_window", "承运资质未覆盖完整装卸运输时段");
    for (const target of assignmentResources(trip.assignment)) {
      const facts = await context.store.resourceSafety.targetRecords(target.reference.id, enterpriseId); sourceData.push({ ...facts, rows: sorted(facts.rows) });
      candidate.references.push(...facts.rows.map(value => ref("safety", value)));
      for (const fact of sorted(facts.rows)) if (fact.state === "active" && fact.data.kind === "plan") {
        const current = await context.store.resourceSafety.get(fact.data.standard.id), version = await context.store.resourceSafety.version(fact.data.standard);
        sourceData.push([current, version]); if (version) candidate.references.push(ref("safety", version));
      }
      const driver = trip.assignment.mode === "road" ? trip.assignment.drivers.find(value => value.resource.id === target.reference.id) : undefined;
      if (driver) { const current = await context.store.resourceSafety.get(driver.policy.id), version = await context.store.resourceSafety.version(driver.policy); sourceData.push([current, version]); if (version) candidate.references.push(ref("safety", version)); }
    }
    if (candidate.state !== "rejected") {
      try {
        const resources = await waybills.resources.checkTripIn(context, trip, true);
        candidate.capacities = capacityUses(bill, trip, resources); validateCapacityUses(bill, trip, resources, candidate.capacities, capacities);
        if (capacities.some(value => value.unit === "exclusive" && value.tripId !== trip.id && overlaps(value, trip.loadFrom, trip.releaseUntil))) reject("resource_overlap", "实体资源存在另一原趟次占用");
        for (const node of [trip.from, trip.to]) {
          const gate = await assessResourceSafetyIn(context.store, { tenantId: context.access.tenantId, enterpriseId: null }, node,
            { from: trip.loadFrom, until: trip.releaseUntil }, () => now);
          candidate.references.push(...gate.evidence.map(value => ({ kind: "safety" as const, id: value.id, revision: value.version })));
          sourceData.push({ ...gate, evaluatedAt: undefined });
          if (gate.state === "blocked") reject("node_safety", gate.reasons.join("；"));
          if (gate.state === "needs_review") pending("node_safety_unknown", gate.reasons.join("；"));
        }
        const cargoLines = order.payload.kind === "transport" ? order.payload.cargo.filter(value => bill.cargo.some(line => line.lineId === value.lineId)) : [];
        if (cargoLines.length !== bill.cargo.length || cargoLines.some(value => [value.dangerousGoods, value.coldChain, value.oversize].includes("unknown"))) pending("cargo_unknown", "特殊货物条件尚未核实");
        if (cargoLines.some(value => value.dangerousGoods === "yes")) await waybills.workflow.qualification(context, enterpriseId, bill.mode, trip.actualCarrierPartyId, true);
        for (const record of rawResources) {
          if (!(record.data.kind === "resource" || record.data.kind === "schedule" || record.data.kind === "node")) continue;
          const limits = record.data.limits;
          if (cargoLines.some(value => value.dangerousGoods === "yes") && limits.dangerousGoods !== "supported") reject("dangerous_goods", "原节点或资源没有危险货物支持依据");
          if (cargoLines.some(value => value.coldChain === "yes")) pending("temperature_review", "温控文字条件须按本批货物核实，不凭非空说明自动放行");
          if (cargoLines.some(value => value.oversize === "yes")) pending("oversize_review", "超限货物须核原许可及装载方案");
          const weight = sumQuantity(bill.cargo.filter(value => value.weightTonnes !== null), value => value.weightTonnes!);
          if (limits.maximumWeightTonnes !== null && (bill.cargo.some(value => value.weightTonnes === null) || compare(weight, decimal(limits.maximumWeightTonnes)) > 0)) reject("weight_limit", "缺原重量或超过节点/资源重量限制");
          if (limits.maximumVolumeM3 !== null && (bill.cargo.some(value => value.volumeM3 === null) || compare(sumQuantity(bill.cargo, value => value.volumeM3!), decimal(limits.maximumVolumeM3)) > 0)) reject("volume_limit", "缺原体积或超过节点/资源体积限制");
        }
      } catch (error) { pending("original_gate", knownConflict(error)); }
    }
    // 只有本方采购的完整外部委托才是本方成本；受托企业的销售收入不能冒作其资源成本。
    if (candidate.state !== "rejected" && commission?.arrangement === "delegated" && commission.enterpriseId === enterpriseId && commission.supplierEnterpriseId === null
      && commission.supplier?.id === trip.actualCarrierPartyId && commission.calculation?.status === "ready" && commission.calculation.direction === "purchase"
      && commission.calculation.tenantId === context.access.tenantId && commission.calculation.enterpriseId === enterpriseId && commission.calculation.totals
      && commission.cargo.length === bill.cargo.length && commission.cargo.every(value => bill.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit
        && compare(decimal(line.quantity), decimal(value.quantity)) === 0))) {
      candidate.cost = { status: "known", currency: "CNY", amount: commission.calculation.totals.gross, evidence: commission.responseEvidence ?? commission.evidence,
        sourceRevision: `commission:${commission.id}:${commission.revision}:${commission.version}` };
    }
    if (dependencies.costs && candidate.state !== "rejected") {
      candidate.cost = DispatchCandidate.shape.cost.parse(await dependencies.costs.readIn(context, bill, trip));
      if (candidate.cost.status === "known" && (!candidate.cost.amount || !candidate.cost.evidence || !candidate.cost.sourceRevision)
        || candidate.cost.status !== "known" && candidate.cost.amount !== null) throw new Error("原成本来源状态与金额或版本不符");
    }
    if (candidate.cost.status !== "known") pending("cost_unknown", "原成本尚未核实，不参加最低成本或保证时效排名");
    candidate.references = uniqueRefs(candidate.references); allReferences.push(...candidate.references); candidates.push(candidate);
  }
  rankDispatch(candidates, request.sort);
  const known = candidates.filter(value => value.state === "eligible").sort((a, b) => Date.parse(a.arrivalAt) - Date.parse(b.arrivalAt));
  const snapshot = { method: "dispatch-candidates-v1" as const, tenantId: context.access.tenantId, enterpriseId, waybillId: bill.id,
    waybillRevision: bill.revision, orderId: order.id, planId: plan.id, projectId: scope.project?.project.id ?? null,
    request, readyForDepartureAt: ready, promisedArrivalAt: order.acceptedQuote?.promisedArrivalAt ?? null,
    planArrivalAt: segment.arrivalUntil, latestEstimatedArrivalAt: known[0]?.arrivalAt ?? null, references: uniqueRefs(allReferences), issues,
    candidates, coverage: first.total > 200 ? "limited" as const : "complete" as const, allocations: cargo.allocations, currentAssignment: { tripId: bill.tripId, state: bill.state } };
  return DispatchPreview.parse({ ...snapshot, evaluatedAt: now.toISOString(), basisHash: optimizationHash([snapshot, sourceData]) });
}
