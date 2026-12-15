/** 原计划和安全模块只读实际运单、占用与货物位置；宿主未装配仓储时保持not_connected，不推定没有执行。 */
import { MultimodalError } from "../contracts";
import type { PlansContext, PlansDependencies } from "../transport-plans/ports";
import { SafetyImpactLookup } from "../resource-safety/contracts";
import type { ResourceSafetyAccess } from "../resource-safety/ports";
import { planConflict } from "../transport-plans/rules";
import type { WaybillPermission } from "./contracts";
import type { WaybillsStore } from "./ports";
import type { ProjectPlansDependencies } from "../transport-plans/project-ports";

export function createWaybillExecutionFacts(resolve: (context: PlansContext) => Pick<WaybillsStore, "waybills"> | undefined): NonNullable<PlansDependencies["executionFacts"]> {
  return {
    async planIn(context, plan) {
      if (context.access.tenantId !== plan.tenantId) planConflict("原计划执行观察范围不符");
      const repository = resolve(context)?.waybills, basis = { tenantId: plan.tenantId, orderId: plan.orderId, planId: plan.id };
      if (!repository) return { ...basis, status: "not_connected", executedSegmentIds: [] };
      const bills = await repository.waybills({ orderId: plan.orderId });
      if (bills.some(value => value.tenantId !== plan.tenantId || value.enterpriseId !== plan.enterpriseId || value.orderId !== plan.orderId)) planConflict("运单观察与原计划关系不符");
      return { ...basis, status: "known", executedSegmentIds: [...new Set(bills.filter(value => value.occurrences.length > 0 && plan.segments.some(segment => segment.id === value.segmentId)).map(value => value.segmentId))] };
    },
    async commissionIn(context, commission) {
      if (context.access.tenantId !== commission.tenantId) planConflict("原委托执行观察范围不符");
      const repository = resolve(context)?.waybills, basis = { tenantId: commission.tenantId, commissionId: commission.id };
      if (!repository) return { ...basis, status: "not_connected", hasExecution: false, hasReservations: false };
      const bills = await repository.waybills({ commissionId: commission.id });
      if (bills.some(value => value.tenantId !== commission.tenantId || value.enterpriseId !== commission.enterpriseId || value.commissionId !== commission.id || value.orderId !== commission.orderId)) planConflict("运单观察与原委托不符");
      const cargo = commission.projectScope ? await context.store.transportPlans.projects.records(commission.projectScope.projectId, "reservation")
        : await context.store.transportPlans.records(commission.orderId, "reservation");
      const capacities = (await Promise.all(bills.map(value => repository.capacities({ waybillId: value.id })))).flat();
      return { ...basis, status: "known", hasExecution: bills.some(value => value.occurrences.length > 0),
        hasReservations: capacities.some(value => value.state !== "released") || cargo.some(value => value.state === "reserved" && bills.some(bill => bill.id === value.waybillId)) };
    }
  };
}
export function createProjectWaybillExecutionFacts(resolve: (context: PlansContext) => Pick<WaybillsStore, "waybills"> | undefined): NonNullable<ProjectPlansDependencies["executionFacts"]> {
  return { async planIn(context, plan) {
    if (context.access.tenantId !== plan.tenantId) planConflict("原项目计划执行观察范围不符");
    const repository = resolve(context)?.waybills, basis = { tenantId: plan.tenantId, projectId: plan.projectId, planId: plan.id };
    if (!repository) return { ...basis, status: "not_connected", executedSegmentIds: [] };
    const bills = await repository.waybills({ projectId: plan.projectId });
    if (bills.some(value => value.tenantId !== plan.tenantId || value.projectExecution?.projectId !== plan.projectId)) planConflict("项目运单观察范围不符");
    return { ...basis, status: "known", executedSegmentIds: [...new Set(bills.filter(value => value.occurrences.length > 0
      && plan.segments.some(segment => segment.id === value.segmentId)).map(value => value.segmentId))] };
  } };
}
export function createWaybillSafetyImpacts(store: WaybillsStore) {
  return { async forResource(resourceId: string, access: ResourceSafetyAccess & { waybillPermissions?: readonly WaybillPermission[] }) {
    if (!access.waybillPermissions?.includes("waybills:read")) throw new MultimodalError("denied", "查看受影响运输任务须有当前运单读取权");
    const resource = await store.transportResources.get(resourceId);
    if (!resource || resource.tenantId !== access.tenantId) throw new MultimodalError("not_found", "原资源不可见");
    if (resource.kind !== "resource" || !resource.enterpriseId) return SafetyImpactLookup.parse({ status: "not_connected" });
    const enterprise = await store.find(resource.enterpriseId), member = (await store.members(resource.enterpriseId)).find(value => value.userId === access.userId && value.active);
    const scope = enterprise && (access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId);
    if (!enterprise || enterprise.tenantId !== access.tenantId || !(access.supervisionRead && access.dataScope === "all") && (!scope || !member)) throw new MultimodalError("denied", "原资源企业当前范围不可见");
    const reservations = (await store.waybills.capacities({ targetIds: [resourceId] })).filter(value => value.state !== "released"), rows = [];
    for (const tripId of new Set(reservations.flatMap(value => value.tripId ? [value.tripId] : []))) {
      const trip = await store.waybills.get("trip", tripId);
      if (!trip || trip.tenantId !== access.tenantId || trip.enterpriseId !== resource.enterpriseId) planConflict("原资源趟次关系不符");
      for (const bill of await store.waybills.waybills({ tripId })) {
        if (bill.tenantId !== access.tenantId || bill.operatorEnterpriseId !== trip.enterpriseId) planConflict("受影响运单关系不符");
        if (!["draft", "completed", "cancelled", "deleted"].includes(bill.state)) rows.push({ waybillId: bill.id, reference: bill.number, state: bill.state,
          startsAt: bill.departedAt ?? trip.departureAt, endsAt: bill.arrivedAt });
      }
    }
    return SafetyImpactLookup.parse({ status: "connected", rows });
  } };
}
