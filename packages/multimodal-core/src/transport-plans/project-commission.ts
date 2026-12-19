/** 项目采购仍是原双边Commission；只替换计划/货量权威，不另建采购、权限、事件或操作收据。 */
import { add, compare, decimal } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import { ProjectShareReference } from "../orders/project-contracts";
import type { Commission } from "./contracts";
import type { PlansContext } from "./ports";
import { ProjectPlansWorkflow } from "./project-context";
import { contractFlowIds, contractSegmentCargo, validateProjectPlan } from "./project-rules";
import { projectContinuationIn, projectPlanHistoricalOrdersIn } from "./project-continuation";
import { assertCargoAgainst, planConflict, sumQuantity } from "./rules";

export async function projectCommissionPlanIn(workflow: ProjectPlansWorkflow, context: PlansContext, order: Order, planId: string, segmentId: string, commitment?: Commission) {
  const reference = order.projectScope;
  if (!reference) planConflict("该合同不是原项目合同");
  const project = await workflow.project(context, reference.projectId), orders = await workflow.orders(context, project), plan = await workflow.get(context, "plan", planId),
    segment = plan.segments.find(value => value.id === segmentId);
  if (plan.projectId !== project.id || !["confirmed", "superseded"].includes(plan.state) || !segment) planConflict("项目委托须引用共同确认计划的原运输段");
  if (plan.state === "superseded") {
    const original = commitment ? await context.store.transportPlans.get("commission", commitment.id) : undefined;
    if (!commitment || !original || !original.issuedAt || !["pending", "accepted", "cancel_pending"].includes(original.state)
      || original.planId !== planId || original.orderId !== order.id || original.segmentId !== segmentId || JSON.stringify(original) !== JSON.stringify(commitment))
      planConflict("历史共同计划只能延续原已发委托，不能新建或补造承诺");
    const ids = contractFlowIds(plan, order.id).filter(id => plan.flows.some(flow => flow.id === id && flow.segmentId === segmentId));
    validateProjectPlan(plan, project, await projectPlanHistoricalOrdersIn(context, project, plan, orders));
    await projectContinuationIn(workflow, context, project, plan, ids, orders);
  } else validateProjectPlan(plan, project, orders);
  const cargo = contractSegmentCargo(plan, order.id, segmentId);
  if (!cargo.length) planConflict("本合同没有该共同计划段的承接范围");
  const { projectId, configurationRevision, scopeId, scopeRevision } = reference;
  return { plan, segment, cargo, projectScope: ProjectShareReference.parse({ projectId, configurationRevision, scopeId, scopeRevision }) };
}

export async function projectCommissionCapacityIn(workflow: ProjectPlansWorkflow, context: PlansContext, order: Order, value: Commission) {
  const source = await projectCommissionPlanIn(workflow, context, order, value.planId, value.segmentId, value);
  if (JSON.stringify(source.projectScope) !== JSON.stringify(value.projectScope) || JSON.stringify(source.segment) !== JSON.stringify(value.segment))
    planConflict("项目委托须保留原合同范围及准确计划段");
  assertCargoAgainst(order.projectScope!.cargo, value.cargo);
  const commissions = (await context.store.transportPlans.records(order.id, "commission")).filter(candidate => candidate.id !== value.id && !candidate.reverseExecution
    && candidate.segmentId === value.segmentId && ["pending", "accepted", "cancel_pending"].includes(candidate.state));
  const direct = (await context.store.transportPlans.projects.records(source.plan.projectId, "reservation")).filter(candidate => candidate.contractId === order.id
    && candidate.segmentId === value.segmentId && candidate.waybillId !== null && candidate.commissionId === null && candidate.state !== "released");
  for (const line of value.cargo) {
    const limit = source.cargo.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit),
      assigned = sumQuantity([...commissions.flatMap(candidate => candidate.cargo), ...direct].filter(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit), candidate => candidate.quantity);
    if (!limit || compare(add(assigned, decimal(line.quantity)), decimal(limit.quantity)) > 0) planConflict("本合同本段直接执行及真实委托的累计承接量超过原项目计划");
  }
}
