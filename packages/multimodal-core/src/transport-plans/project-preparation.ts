/** 从已成交范围准备可编辑共同计划；按每段合同分份并保留前段来源，只生成草稿输入，不承诺运力。 */
import { randomUUID } from "node:crypto";
import { compare, decimal, exact, subtract } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { TransportProject } from "../orders/project-contracts";
import type { PlanFlow } from "./contracts";
import { ProjectPlanPreparation, type ProjectPlan } from "./project-contracts";
import { quantity, planConflict } from "./rules";
import { validateProjectPlan } from "./project-rules";
export function prepareProjectPlan(project: TransportProject, orders: readonly Order[]) {
  const flows: PlanFlow[] = [], bindings: ProjectPlan["bindings"] = [], priorFlows: PlanFlow[][] = [];
  const segments = project.segments.map(value => ({ id: value.id, title: value.title, from: value.from, to: value.to, mode: value.mode,
    departureFrom: value.fromAt, departureUntil: value.fromAt, arrivalUntil: value.untilAt, handlingEvidence: value.boundaryEvidence }));
  for (const [index, segment] of segments.entries()) {
    const contracts = orders.filter(value => value.projectScope?.service.category === "full_transport" || value.projectScope?.service.segmentId === segment.id).sort((a, b) => a.id.localeCompare(b.id));
    const available = (priorFlows[index - 1] ?? []).flatMap(flow => flow.cargo.map(line => ({ flowId: flow.id, ...line, left: decimal(line.quantity) }))), current: PlanFlow[] = [];
    for (const order of contracts) {
      const flow: PlanFlow = { id: randomUUID(), title: `${segment.title} · ${order.internalNumber}`.slice(0, 160), segmentId: segment.id, cargo: order.projectScope!.cargo, sources: [] };
      if (index) for (const line of flow.cargo) {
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
    if (available.some(value => compare(value.left, exact(0n)) !== 0)) planConflict("下段合同未覆盖原上段全部货物；请先落实承接或客户暂存安排");
    priorFlows.push(current);
  }
  const candidate: ProjectPlan = { id: randomUUID(), tenantId: project.tenantId, projectId: project.id, revision: 1, createdBy: project.requesterUserId, createdAt: project.updatedAt,
    updatedBy: project.requesterUserId, updatedAt: project.updatedAt, state: "draft", version: 1, configurationRevision: project.configurationRevision,
    basePlanId: null, segments, flows, bindings, approvals: [], confirmedAt: null, evidence: project.evidence };
  validateProjectPlan(candidate, project, orders);
  return ProjectPlanPreparation.parse({ projectId: project.id, expectedProjectRevision: project.revision, expectedRevision: 0, basePlanId: null, segments, flows, bindings,
    title: project.number, contractLabels: orders.map(value => ({ orderId: value.id, label: `${value.acceptedQuote!.seller.legalName} · ${value.internalNumber}` })) });
}
