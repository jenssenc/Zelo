/** 普通办理的原资料投影：合同决定计划范围，只列当前发布且节点版本相符的线路段。 */
import { MultimodalError } from "../contracts";
import { planConflict } from "../transport-plans/rules";
import type { TransportRecord } from "../transport-resources/contracts";
import { PlanEtaPreparation, type EtaPlanSource } from "./eta-contracts";
import type { EtaContext, EtaServices } from "./eta-ports";
import { etaScopeIn } from "./eta-source";
import { forecastPages } from "./forecast-source-utils";
const sameNode = (a: { id: string; version: number }, b: { id: string; version: number }) => a.id === b.id && a.version === b.version;
export async function preparePlanEtaIn(context: EtaContext, enterpriseId: string, orderId: string, original: EtaServices): Promise<PlanEtaPreparation> {
  const order = await context.store.orders.get("order", orderId);
  if (!order || order.tenantId !== context.access.tenantId || order.enterpriseId !== enterpriseId) throw new MultimodalError("denied", "合同不在本企业读取范围");
  await original.orders.assertReadIn(context, { kind: "order", value: order }, "enterprise", enterpriseId);
  await original.plans.workflow.enterprise(context, enterpriseId, "plans:read");
  if (order.kind !== "transport" || order.state !== "customer_confirmed") planConflict("请选择原已确认运输合同");
  if (order.projectScope) await original.plans.projects.workflow.authority(context, enterpriseId, order.projectScope.projectId, false, true);
  const records = order.projectScope ? await context.store.transportPlans.projects.records(order.projectScope.projectId, "plan")
    : await context.store.transportPlans.records(orderId, "plan");
  if (records.length > 10000) planConflict("计划来源超过完整读取范围");
  const issues: string[] = [], routes: TransportRecord[] = [];
  for (const kind of ["reference_route", "service_route"] as const) {
    const page = await forecastPages((offset, limit) => context.store.transportResources.page({ kind, ...(kind === "service_route" ? { enterpriseId } : {}),
      offset, limit, sort: "title_asc" }, "published"), value => value.id);
    if (!page.complete) issues.push("线路目录未完整读取，可选作业依据仅包含已读取范围");
    for (const route of page.rows) {
      const current = await context.store.transportResources.get(route.id);
      if (!current || route.tenantId !== context.access.tenantId || current.tenantId !== context.access.tenantId
        || route.enterpriseId !== current.enterpriseId || route.enterpriseId !== (kind === "service_route" ? enterpriseId : null)) throw new MultimodalError("denied", "线路目录越出当前读取范围");
      if (current.publishedVersion === route.revision && route.state === "published" && !["withdrawn", "deleted"].includes(current.state)) routes.push(route);
    }
  }
  const plans: EtaPlanSource[] = [];
  for (const plan of records.filter(value => value.state === "confirmed")) {
    const scope = await etaScopeIn(context, enterpriseId, { orderId, expectedOrderRevision: order.revision, planId: plan.id, expectedPlanRevision: plan.revision }, original);
    if (!scope.flows.length) continue;
    const visible = new Set(scope.flows.map(flow => flow.id)), segments: EtaPlanSource["segments"] = [];
    for (const segment of scope.plan.segments.filter(value => scope.flows.some(flow => flow.segmentId === value.id))) {
      const names: string[] = [];
      for (const node of [segment.from, segment.to]) {
        const record = await context.store.transportResources.version(node);
        if (!record || record.tenantId !== context.access.tenantId || record.enterpriseId !== null || record.data.kind !== "node" || record.state !== "published") planConflict("原计划节点依据不可读");
        names.push(record.title);
      }
      const choices = routes.flatMap(route => route.data.kind !== "reference_route" && route.data.kind !== "service_route" ? [] : route.data.legs.flatMap((leg, legIndex) =>
        leg.mode === segment.mode && sameNode(leg.from, segment.from) && sameNode(leg.to, segment.to)
          ? [{ route: { id: route.id, version: route.revision }, legIndex, title: route.title, handlingMinutes: leg.handlingMinutes, travelMinutes: leg.travelMinutes }] : []));
      if (choices.length > 500) issues.push(`${segment.title}的作业依据超过500项，仅列目录前500项`);
      segments.push({ ...segment, fromTitle: names[0], toTitle: names[1], timingChoices: choices.slice(0, 500) });
    }
    plans.push({ planId: plan.id, revision: plan.revision, version: plan.version, projectId: scope.projectId, visibility: scope.visibility, segments,
      flows: scope.flows.map(flow => ({ ...flow, sources: flow.sources.filter(source => visible.has(source.flowId)), hasHiddenSources: flow.sources.some(source => !visible.has(source.flowId)) })) });
  }
  return PlanEtaPreparation.parse({ enterpriseId, orderId, orderRevision: order.revision, orderNumber: order.internalNumber, plans, issues: [...new Set(issues)] });
}
