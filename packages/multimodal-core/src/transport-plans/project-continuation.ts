/** 已发承诺按准确原计划延续；后继必须逐版保留原段、批次来源及合同版本，不给历史计划新增无依据执行。 */
import type { Order } from "../orders/contracts";
import type { TransportProject } from "../orders/project-contracts";
import type { PlansContext } from "./ports";
import type { ProjectPlan } from "./project-contracts";
import type { ProjectPlansWorkflow } from "./project-context";
import { validateProjectPlan } from "./project-rules";
import { planConflict } from "./rules";

export function assertProjectFlowsPreserved(previous: ProjectPlan, next: ProjectPlan, flowIds: readonly string[]) {
  if (previous.tenantId !== next.tenantId || previous.projectId !== next.projectId || previous.configurationRevision !== next.configurationRevision)
    planConflict("已发承诺不能迁往其他项目或配置版本");
  const seen = new Set<string>(), bindingVersion = (binding: ProjectPlan["bindings"][number]) => ({ orderId: binding.orderId, orderRevision: binding.orderRevision,
    quoteId: binding.quoteId, quoteVersion: binding.quoteVersion, scopeId: binding.scopeId, scopeRevision: binding.scopeRevision });
  const visit = (flowId: string) => {
    if (seen.has(flowId)) return; seen.add(flowId);
    const before = previous.flows.find(value => value.id === flowId), after = next.flows.find(value => value.id === flowId);
    if (!before || !after || JSON.stringify(before) !== JSON.stringify(after)) planConflict("已承诺货物的原批次或前序来源不能更改");
    const originalSegment = previous.segments.find(value => value.id === before.segmentId), nextSegment = next.segments.find(value => value.id === after.segmentId);
    if (!originalSegment || !nextSegment || JSON.stringify(originalSegment) !== JSON.stringify(nextSegment)) planConflict("已执行、已预留或已发委托的原运输段不能覆盖");
    const original = previous.bindings.filter(value => value.flowIds.includes(flowId)), current = next.bindings.filter(value => value.flowIds.includes(flowId));
    if (original.length !== 1 || current.length !== 1 || JSON.stringify(bindingVersion(original[0])) !== JSON.stringify(bindingVersion(current[0])))
      planConflict("已承诺货物须保留原合同、报价及服务范围版本");
    for (const source of before.sources) visit(source.flowId);
  };
  if (!flowIds.length) planConflict("已发承诺没有明确原批次范围");
  for (const flowId of flowIds) visit(flowId);
}

export async function projectPlanHistoricalOrdersIn(context: PlansContext, project: TransportProject, plan: ProjectPlan, current: readonly Order[]) {
  const versions: Order[] = [];
  for (const binding of plan.bindings) {
    const currentOrder = current.find(value => value.id === binding.orderId), version = await context.store.orders.version("order", binding.orderId, binding.orderRevision);
    if (!currentOrder || !version || version.tenantId !== project.tenantId || version.enterpriseId !== currentOrder.enterpriseId
      || version.projectScope?.projectId !== project.id || version.state !== "customer_confirmed") return planConflict("原共同计划缺少准确历史合同版本");
    versions.push(version);
  }
  return versions;
}

export async function projectContinuationIn(workflow: ProjectPlansWorkflow, context: PlansContext, project: TransportProject, source: ProjectPlan,
  flowIds: readonly string[], orders: readonly Order[]): Promise<ProjectPlan> {
  workflow.original.context(context.principal, context);
  const plans = await context.store.transportPlans.projects.records(project.id, "plan"), active = plans.filter(value => value.state === "confirmed");
  if (active.length !== 1) return planConflict("原项目没有唯一当前确认计划，已发承诺暂不能继续新执行");
  const current = active[0]; validateProjectPlan(current, project, orders);
  let child = current; const visited = new Set<string>();
  while (child.id !== source.id) {
    if (visited.has(child.id)) return planConflict("共同计划后继关系循环"); visited.add(child.id);
    const parent = plans.find(value => value.id === child.basePlanId);
    if (!parent || parent.state !== "superseded" || parent.version + 1 !== child.version || parent.tenantId !== project.tenantId || parent.projectId !== project.id)
      return planConflict("已发委托缺少连续且准确的共同计划后继关系");
    assertProjectFlowsPreserved(parent, child, flowIds); child = parent;
  }
  if (child.version !== source.version || child.revision !== source.revision || child.state !== source.state) return planConflict("原计划版本已变化，请读取当前执行依据");
  return current;
}
