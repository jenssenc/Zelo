/** 原运单办理方先核当前执行权限；本参加者在同一context重读真实合同/委托、计划及发运门槛，不启动事务。 */
import { ProjectShareReference, type TransportProject } from "../orders/project-contracts";
import type { Order } from "../orders/contracts";
import { planDenied } from "./context";
import type { Commission } from "./contracts";
import type { PlansContext } from "./ports";
import type { ProjectPlansWorkflow } from "./project-context";
import { ProjectExecutionReference } from "./project-execution-contracts";
import type { ProjectPlan } from "./project-contracts";
import { contractFlowIds, validateProjectPlan } from "./project-rules";
import { projectContinuationIn, projectPlanHistoricalOrdersIn } from "./project-continuation";
import { planConflict } from "./rules";

export type ProjectExecutionStage = "read" | "reserve" | "load" | "depart" | "progress" | "release";
export interface ProjectExecutionScope {
  project: TransportProject; order: Order; plan: ProjectPlan; currentPlan: ProjectPlan; flow: ProjectPlan["flows"][number]; segment: ProjectPlan["segments"][number];
  commission: Commission | null; executorEnterpriseId: string; reference: ProjectExecutionReference;
}
export async function projectExecutionScopeIn(workflow: ProjectPlansWorkflow, context: PlansContext, executorEnterpriseId: string,
  input: ProjectExecutionReference, stage: ProjectExecutionStage): Promise<ProjectExecutionScope> {
  workflow.original.context(context.principal, context);
  return resolveProjectExecutionIn(workflow, context, executorEnterpriseId, input, stage);
}
/** 仅观察原执行依据；客户签收由调用域先核本人合同与收货授权，不借此取得operator身份或执行权限。 */
export async function projectExecutionObservationIn(workflow: ProjectPlansWorkflow, context: PlansContext, executorEnterpriseId: string,
  input: ProjectExecutionReference): Promise<ProjectExecutionScope> {
  if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId)
    planDenied("原身份与项目执行观察范围不符");
  return resolveProjectExecutionIn(workflow, context, executorEnterpriseId, input, "read");
}
async function resolveProjectExecutionIn(workflow: ProjectPlansWorkflow, context: PlansContext, executorEnterpriseId: string,
  input: ProjectExecutionReference, stage: ProjectExecutionStage): Promise<ProjectExecutionScope> {
  const reference = ProjectExecutionReference.parse(input);
  if (stage !== "read" && context.access.supervisionRead) planDenied("监管读权不能代企业执行项目运输");
  const historical = ["read", "progress", "release"].includes(stage), project = await workflow.project(context, reference.projectId), orders = await workflow.orders(context, project, historical),
    order = orders.find(value => value.id === reference.orderId), plan = await workflow.get(context, "plan", reference.planId),
    flow = plan.flows.find(value => value.id === reference.flowId), segment = plan.segments.find(value => value.id === flow?.segmentId);
  if (!order || !flow || !segment || plan.projectId !== project.id || plan.version !== reference.planVersion
    || !["confirmed", "superseded"].includes(plan.state) || !contractFlowIds(plan, order.id).includes(flow.id)) planConflict("执行范围缺少原项目合同、共同确认计划或准确批次来源");
  const planOrders = historical || plan.state === "superseded" ? await projectPlanHistoricalOrdersIn(context, project, plan, orders) : orders;
  validateProjectPlan(plan, project, planOrders);
  let commission: Commission | null = null;
  if (reference.basis.kind === "direct_contract") {
    if (order.enterpriseId !== executorEnterpriseId) planDenied("直接合同仅由真实卖方执行，协调授权不能代承运");
  } else {
    const { projectId, configurationRevision, scopeId, scopeRevision } = order.projectScope!;
    const original = await context.store.transportPlans.get("commission", reference.basis.id);
    if (!original || original.reverseExecution || original.tenantId !== project.tenantId || original.enterpriseId !== order.enterpriseId || original.orderId !== order.id
      || original.planId !== plan.id || original.segmentId !== segment.id || original.version !== reference.basis.version || !original.issuedAt
      || (original.supplierEnterpriseId ?? original.enterpriseId) !== executorEnterpriseId
      || JSON.stringify(original.projectScope) !== JSON.stringify(ProjectShareReference.parse({ projectId, configurationRevision, scopeId, scopeRevision }))) planDenied("本次执行没有该企业真实获发的项目委托版本");
    commission = original!;
    if (!historical && (commission.state !== "accepted" || !commission.respondedAt || !commission.responseMethod)) planConflict("原委托尚未接受、已申请取消或版本已变化");
  }
  let currentPlan = plan;
  if (!historical && plan.state === "superseded") {
    if (stage === "reserve" && !commission) planConflict("直接合同新分派须使用当前共同计划；历史计划仅延续原已发委托或已有装载");
    currentPlan = await projectContinuationIn(workflow, context, project, plan, [flow.id], orders);
  }
  if (!historical) {
    const gate = await workflow.effective(context, order, order.enterpriseId);
    if (stage === "depart" && gate.dispatch !== "ready_for_transport_checks") planConflict(`本合同尚未满足发运付款门槛：${gate.reasons.join("；")}`);
    await workflow.original.qualifications(context, executorEnterpriseId, [segment.mode], commission?.arrangement === "delegated" && !commission.supplierEnterpriseId ? commission.supplier?.id ?? null : null);
    if (stage === "depart") {
      // 后继合同失效不能把货物继续发往无人承接点；这里只观察各自已确认的原承接关系。
      const needed = new Set([flow.id]);
      let changed = true;
      while (changed) { changed = false; for (const next of currentPlan.flows) if (!needed.has(next.id) && next.sources.some(source => needed.has(source.flowId))) { needed.add(next.id); changed = true; } }
      for (const binding of currentPlan.bindings.filter(value => value.flowIds.some(id => needed.has(id)))) {
        const downstream = orders.find(value => value.id === binding.orderId)!;
        await workflow.effective(context, downstream, downstream.enterpriseId);
        await workflow.original.qualifications(context, downstream.enterpriseId, currentPlan.flows.filter(value => binding.flowIds.includes(value.id) && needed.has(value.id))
          .map(value => currentPlan.segments.find(segment => segment.id === value.segmentId)!.mode));
      }
    }
  }
  return { project, order, plan, currentPlan, flow, segment, commission, executorEnterpriseId, reference };
}
