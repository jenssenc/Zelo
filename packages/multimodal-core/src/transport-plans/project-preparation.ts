/** 按有效合同量准备首版或原计划后继；未变批次及其可用来源延续，保存仍核实际承诺，不承诺运力。 */
import { randomUUID } from "node:crypto";
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { activeOrderAllocations } from "../orders/contract-obligations";
import type { TransportProject } from "../orders/project-contracts";
import { CargoLine, type PlanFlow } from "./contracts";
import { ProjectPlanPreparation, type ProjectPlan } from "./project-contracts";
import { quantity, planConflict, sumQuantity } from "./rules";
import { validateProjectPlan } from "./project-rules";
export function prepareProjectPlan(project: TransportProject, orders: readonly Order[], previous?: ProjectPlan) {
  if (previous && (previous.projectId !== project.id || previous.tenantId !== project.tenantId || previous.configurationRevision !== project.configurationRevision
    || previous.state !== "confirmed")) planConflict("后继准备须沿本项目唯一已确认计划");
  const active = orders.filter(value => activeOrderAllocations(value).length > 0);
  const flows: PlanFlow[] = [], bindings: ProjectPlan["bindings"] = [], priorFlows: PlanFlow[][] = [];
  const segments = project.segments.map(value => previous?.segments.find(segment => segment.id === value.id) ?? ({ id: value.id, title: value.title, from: value.from, to: value.to, mode: value.mode,
    departureFrom: value.fromAt, departureUntil: value.fromAt, arrivalUntil: value.untilAt, handlingEvidence: value.boundaryEvidence }));
  for (const [index, segment] of segments.entries()) {
    const retained = (order: Order) => previous?.bindings.some(binding => binding.orderId === order.id && binding.orderRevision === order.revision
      && binding.quoteId === order.quoteId && binding.quoteVersion === order.quoteVersion
      && previous.flows.some(flow => flow.segmentId === segment.id && binding.flowIds.includes(flow.id)));
    // 先延续未变合同的原来源，避免新承接合同抢先分配其既有上段批次。
    const contracts = active.filter(value => value.projectScope?.service.category === "full_transport" || value.projectScope?.service.segmentId === segment.id)
      .sort((a, b) => Number(Boolean(retained(b))) - Number(Boolean(retained(a))) || a.id.localeCompare(b.id));
    const available = (priorFlows[index - 1] ?? []).flatMap(flow => flow.cargo.map(line => ({ flowId: flow.id, ...line, left: decimal(line.quantity) }))), current: PlanFlow[] = [];
    for (const order of contracts) {
      const cargo = activeOrderAllocations(order).map(line => CargoLine.parse(line)), before = previous?.bindings.find(value => value.orderId === order.id
        && value.orderRevision === order.revision && value.quoteId === order.quoteId && value.quoteVersion === order.quoteVersion),
        originals = previous?.flows.filter(value => value.segmentId === segment.id && before?.flowIds.includes(value.id)) ?? [],
        unchanged = originals.length > 0 && originals.flatMap(value => value.cargo).every(line => cargo.some(value => value.lineId === line.lineId && value.unit === line.unit))
          && cargo.every(line => compare(sumQuantity(originals.flatMap(value => value.cargo).filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) === 0),
        candidates: PlanFlow[] = unchanged ? originals.map(value => ({ ...value, cargo: value.cargo.map(line => ({ ...line })),
          sources: value.sources.map(source => ({ ...source, cargo: source.cargo.map(line => ({ ...line })) })) }))
          : [{ id: randomUUID(), title: `${segment.title} · ${order.internalNumber}`.slice(0, 160), segmentId: segment.id, cargo, sources: [] }];
      for (const flow of candidates) {
      // 原来源仍能按同一批次供给时完整延续；替换合同造成来源缺口时只生成新建议，实际承诺由save/confirm拒绝覆盖。
      const usages = new Map<typeof available[number], ReturnType<typeof decimal>>();
      const keepsSources = index > 0 && flow.sources.length > 0 && flow.sources.every(source => source.cargo.every(line => {
        const origin = available.find(value => value.flowId === source.flowId && value.lineId === line.lineId && value.unit === line.unit);
        if (!origin || !flow.cargo.some(value => value.lineId === line.lineId && value.unit === line.unit)) return false;
        const used = add(usages.get(origin) ?? exact(0n), decimal(line.quantity)); usages.set(origin, used); return compare(used, origin.left) <= 0;
      })) && flow.cargo.every(line => compare(sumQuantity(flow.sources.flatMap(value => value.cargo).filter(value => value.lineId === line.lineId && value.unit === line.unit), value => value.quantity), decimal(line.quantity)) === 0);
      if (keepsSources) for (const [origin, used] of usages) origin.left = subtract(origin.left, used);
      else flow.sources = [];
      if (index && !keepsSources) for (const line of flow.cargo) {
        let required = decimal(line.quantity);
        for (const source of available.filter(value => value.lineId === line.lineId && value.unit === line.unit)) {
          if (compare(required, exact(0n)) === 0) break;
          const used = compare(source.left, required) <= 0 ? source.left : required; if (compare(used, exact(0n)) === 0) continue;
          let link = flow.sources.find(value => value.flowId === source.flowId); if (!link) { link = { flowId: source.flowId, cargo: [] }; flow.sources.push(link); }
          link.cargo.push({ lineId: line.lineId, unit: line.unit, quantity: quantity(used) }); source.left = subtract(source.left, used); required = subtract(required, used);
        }
        if (compare(required, exact(0n)) !== 0) planConflict("该段合同量超过前段可衔接量，须补齐或更正真实范围");
      }
      current.push(flow); flows.push(flow);
      let binding = bindings.find(value => value.orderId === order.id);
      if (!binding) {
        binding = { orderId: order.id, orderRevision: order.revision, quoteId: order.quoteId!, quoteVersion: order.quoteVersion!, scopeId: order.projectScope!.scopeId, scopeRevision: order.projectScope!.scopeRevision, flowIds: [] };
        bindings.push(binding);
      }
      binding.flowIds.push(flow.id);
      }
    }
    if (available.some(value => compare(value.left, exact(0n)) !== 0)) planConflict("下段合同未覆盖原上段全部货物；请先落实承接或客户暂存安排");
    priorFlows.push(current);
  }
  const candidate: ProjectPlan = { id: randomUUID(), tenantId: project.tenantId, projectId: project.id, revision: 1, createdBy: project.requesterUserId, createdAt: project.updatedAt,
    updatedBy: project.requesterUserId, updatedAt: project.updatedAt, state: "draft", version: (previous?.version ?? 0) + 1, configurationRevision: project.configurationRevision,
    basePlanId: previous?.id ?? null, segments, flows, bindings, approvals: [], confirmedAt: null, evidence: project.evidence };
  validateProjectPlan(candidate, project, orders);
  return ProjectPlanPreparation.parse({ projectId: project.id, expectedProjectRevision: project.revision, expectedRevision: 0, basePlanId: candidate.basePlanId, segments, flows, bindings,
    title: project.number, contractLabels: active.map(value => ({ orderId: value.id, label: `${value.acceptedQuote!.seller.legalName} · ${value.internalNumber}` })) });
}
