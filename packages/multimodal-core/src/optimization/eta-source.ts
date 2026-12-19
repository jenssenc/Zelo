/** 原合同/项目权限决定可见货物流；只有当前协调权能读全计划，历史观察不继承旧授权。 */
import { MultimodalError } from "../contracts";
import type { Order } from "../orders/contracts";
import type { TransportPlan } from "../transport-plans/contracts";
import type { ProjectPlan } from "../transport-plans/project-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import type { EtaReference, PlanEtaObservation, PreviewPlanEta } from "./eta-contracts";
import type { EtaContext, EtaServices } from "./eta-ports";
export const etaRef = (kind: EtaReference["kind"], value: { id: string; revision: number }): EtaReference => ({ kind, id: value.id, revision: value.revision });
function denied(): never { throw new MultimodalError("denied", "原ETA依据已不在当前读取范围"); }
export async function etaScopeIn(context: EtaContext, enterpriseId: string, request: Omit<PreviewPlanEta, "timing">, original: EtaServices, checkRevision = true) {
  await original.waybills.workflow.enterprise(context, enterpriseId, "waybills:read");
  const order = await context.store.orders.get("order", request.orderId);
  if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== enterpriseId) denied();
  await original.orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId);
  if (checkRevision) expectPlanRevision(order, request.expectedOrderRevision);
  if (order.kind !== "transport" || order.payload.kind !== "transport") planConflict("独立服务合同没有运输ETA");
  const references: EtaReference[] = [etaRef("order", order)];
  let plan: TransportPlan | ProjectPlan | undefined, visibleFlowIds: string[], visibility: "contract" | "coordination" = "contract", orders: Order[] = [order];
  if (order.projectScope) {
    await original.plans.workflow.enterprise(context, enterpriseId, "plans:read");
    const authority = await original.plans.projects.workflow.authority(context, enterpriseId, order.projectScope.projectId, false, true);
    plan = await context.store.transportPlans.projects.get("plan", request.planId);
    if (!plan || plan.tenantId !== order.tenantId || plan.projectId !== authority.project.id) denied();
    const full = authority.coordinates || context.access.supervisionRead && context.access.dataScope === "all";
    visibility = full ? "coordination" : "contract"; orders = full ? authority.orders : authority.orders.filter(value => value.id === order.id);
    const ids = new Set(orders.map(value => value.id));
    visibleFlowIds = full ? plan.flows.map(value => value.id) : plan.bindings.filter(value => ids.has(value.orderId)).flatMap(value => value.flowIds);
    references.push(etaRef("project", authority.project), etaRef("project_plan", plan));
  } else {
    plan = await context.store.transportPlans.get("plan", request.planId);
    if (!plan || plan.orderId !== order.id || plan.enterpriseId !== enterpriseId || plan.tenantId !== order.tenantId) denied();
    await original.plans.assertReadIn(context, { kind: "plan", value: plan }, enterpriseId, "owner");
    visibleFlowIds = plan.flows.map(value => value.id); references.push(etaRef("plan", plan));
  }
  if (checkRevision) {
    expectPlanRevision(plan, request.expectedPlanRevision);
    if (order.state !== "customer_confirmed" || plan.state !== "confirmed") planConflict("当前ETA须沿原已确认合同与生效计划，后继草稿不代替执行依据");
  }
  return { order, orders, plan, visibility, references, flows: plan.flows.filter(value => visibleFlowIds.includes(value.id)), projectId: order.projectScope?.projectId ?? null };
}
export async function assertEtaReadIn(context: EtaContext, enterpriseId: string, value: PlanEtaObservation, original: EtaServices) {
  if (value.tenantId !== context.access.tenantId || value.enterpriseId !== enterpriseId || value.preview.enterpriseId !== enterpriseId || value.preview.tenantId !== context.access.tenantId) denied();
  const scope = await etaScopeIn(context, enterpriseId, value.preview.request, original, false);
  if (value.preview.visibility === "coordination" && scope.visibility !== "coordination") denied();
  if (scope.visibility === "contract" && value.preview.flows.some(flow => !scope.flows.some(current => current.id === flow.flowId))) denied();
  for (const ref of value.preview.references) {
    if (ref.kind === "transport") {
      const current = await context.store.transportResources.get(ref.id), version = await context.store.transportResources.version({ id: ref.id, version: ref.revision });
      if (!current || !version || current.tenantId !== context.access.tenantId || version.tenantId !== context.access.tenantId || current.enterpriseId !== version.enterpriseId
        || version.enterpriseId !== null && version.enterpriseId !== enterpriseId || version.enterpriseId === null && version.state !== "published") denied();
    } else if (ref.kind === "order") {
      const current = await context.store.orders.get("order", ref.id), version = await context.store.orders.version("order", ref.id, ref.revision);
      if (!current || !version || current.tenantId !== value.tenantId || version.tenantId !== value.tenantId || current.enterpriseId !== enterpriseId || version.enterpriseId !== enterpriseId) denied();
      await original.orders.assertReadIn(context, { kind: "order", value: current }, "enterprise", enterpriseId);
    } else if (ref.kind === "waybill" || ref.kind === "trip") {
      const current = await context.store.waybills.get(ref.kind, ref.id), version = await context.store.waybills.version(ref.kind, ref.id, ref.revision);
      if (!current || !version || current.tenantId !== value.tenantId || version.tenantId !== value.tenantId) denied();
      if (ref.kind === "waybill" && "flowId" in current) await original.waybills.assertReadIn(context, enterpriseId, { kind: "waybill", value: current });
      else if (ref.kind === "trip" && "assignment" in current) await original.waybills.assertReadIn(context, enterpriseId, { kind: "trip", value: current });
      else denied();
    } else if (ref.kind === "plan") {
      const current = await context.store.transportPlans.get("plan", ref.id), version = await context.store.transportPlans.version("plan", ref.id, ref.revision);
      if (!current || !version || version.tenantId !== value.tenantId || version.enterpriseId !== enterpriseId) denied();
      await original.plans.assertReadIn(context, { kind: "plan", value: current }, enterpriseId, "owner");
    } else if (ref.kind === "project_plan") {
      const version = await context.store.transportPlans.projects.version("plan", ref.id, ref.revision);
      if (!version || version.tenantId !== value.tenantId || version.projectId !== scope.projectId) denied();
    } else if (ref.kind === "project") {
      const version = await context.store.orders.projectVersion(ref.id, ref.revision);
      if (!version || version.tenantId !== value.tenantId || version.id !== scope.projectId) denied();
    }
  }
}
