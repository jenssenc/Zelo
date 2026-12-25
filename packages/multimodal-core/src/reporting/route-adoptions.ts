/** 采用事件与原计划确认在各自发生时留痕，统计按确认归期、按采用登记时间判断当时是否已知。 */
import type { financeContext } from "../finance-sources";
import { MultimodalError } from "../contracts";
import { assertOperationsObject } from "../operations-sources";
import { optimizationHash } from "../optimization/observe";
import { AdoptRoutePlan } from "../optimization/route-plan-contracts";
import { routePlanContent } from "../optimization/route-plan-prepare";
import { ReportingId, type ReportReference } from "./contracts";
import { knownBy, reportReference, reportingConflict } from "./rules";
import { assertStatisticalObject, usesStatisticalScope } from "./statistics-scope";
import type { ReportServices } from "./transport-facts";

type Context = ReturnType<typeof financeContext>;
export const adoptionPrefix = "route-adoption-";

async function readAdoption(context: Context, enterpriseId: string, operationId: string, revision: number) {
  const { routePlans, transportPlans } = context.store;
  const operation = await routePlans.operation(operationId);
  if (operation.status !== "recorded") return;
  const receipt = operation.receipt;
  if (receipt.tenantId !== context.access.tenantId || receipt.enterpriseId !== enterpriseId || receipt.operationId !== operationId
    || receipt.action !== "adopt_route_plan" || receipt.state !== "adopted" || receipt.revision !== revision) return;
  const link = await routePlans.version(receipt.routePlanId, revision);
  if (!link?.result || link.id !== receipt.routePlanId || link.tenantId !== receipt.tenantId || link.enterpriseId !== enterpriseId
    || link.revision !== revision || link.state !== "adopted" || link.result.recordedBy !== receipt.actorId
    || !knownBy(link.selectedAt, link.result.confirmedAt) || !knownBy(link.result.confirmedAt, link.result.recordedAt))
    return reportingConflict("采用收据与线路关联版本不一致");
  const result = link.result;
  const command = AdoptRoutePlan.parse({ operationId, expectedRevision: revision - 1, evidence: result.evidence });
  if (optimizationHash([link.tenantId, receipt.actorId, "operator", enterpriseId, link.id, receipt.action, command]) !== receipt.fingerprint)
    return reportingConflict("采用原号与计划确认依据不一致");
  const planAt = (version: number) => link.planKind === "project"
    ? transportPlans.projects.version("plan", link.planId, version) : transportPlans.version("plan", link.planId, version);
  const draft = await planAt(link.draftRevision), plan = await planAt(result.revision);
  if (!draft || !plan || draft.tenantId !== link.tenantId || draft.id !== link.planId || draft.state !== "draft"
    || plan.tenantId !== link.tenantId || plan.id !== link.planId || plan.state !== "confirmed" || plan.confirmedAt !== result.confirmedAt
    || plan.revision !== result.revision || draft.revision !== link.draftRevision
    || ("projectId" in plan ? plan.projectId !== link.projectId || !plan.bindings.some(binding => binding.orderId === link.orderId)
      : plan.enterpriseId !== enterpriseId || plan.orderId !== link.orderId)
    || optimizationHash(routePlanContent(draft)) !== optimizationHash(routePlanContent(plan)))
    return reportingConflict("优化采用与原计划草稿或确认版本不一致");
  return { link, result };
}

export async function adoptionFactIn(context: Context, service: ReportServices, enterpriseId: string,
  row: { id: string; revision: number; operationId: string }, cutoff: string) {
  const original = await readAdoption(context, enterpriseId, row.operationId, row.revision);
  if (!original || original.link.id !== row.id) return reportingConflict("线路采用分页与原收据不一致");
  const { link, result } = original;
  if (!knownBy(result.recordedAt, cutoff)) return;
  if (usesStatisticalScope(context)) assertStatisticalObject(context, enterpriseId, link);
  else await service.routePlans.assertReadIn(context, enterpriseId, link.id);
  return { reference: reportReference(enterpriseId, "freight", adoptionPrefix + row.operationId, link.revision),
    business: { kind: "transport" as const, id: link.orderId }, at: result.confirmedAt,
    kind: "route_adopted" as const, eventKey: link.planKind + ":" + link.planId, quantityTonnes: null, region: null };
}

export async function adoptionReferenceIn(context: Context, service: ReportServices, reference: ReportReference) {
  if (!context.access.operationsRead && !context.access.optimizationPermissions?.includes("optimization:read"))
    throw new MultimodalError("denied", "当前岗位没有线路优化明细读取权");
  const operation = ReportingId.safeParse(reference.id.slice(adoptionPrefix.length));
  if (!operation.success) return;
  const original = await readAdoption(context, reference.enterpriseId, operation.data, Number(reference.version));
  if (!original) return;
  const { link, result } = original;
  if (context.access.operationsRead) assertOperationsObject(context.access, reference.enterpriseId, link);
  else await service.routePlans.assertReadIn(context, reference.enterpriseId, link.id);
  return { tenantId: link.tenantId, enterpriseId: link.enterpriseId, reference, sourceVersion: reference.version, attachments: [],
    fields: [{ label: "原合同", value: link.orderId }, { label: "原计划", value: link.planId },
      { label: "计划类型", value: link.planKind === "project" ? "项目共同计划" : "合同计划" },
      { label: "确认修订", value: String(result.revision) }, { label: "原计划确认时间", value: result.confirmedAt },
      { label: "采用登记时间", value: result.recordedAt }, { label: "采用依据", value: result.evidence }] };
}
