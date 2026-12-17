/** 从固定候选生成原计划草稿输入；项目只调整原已定段，不能替客户改合同边界。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../contracts";
import { CargoLine, SaveTransportPlan, TransportPlanSchema, type PlanFlow, type PlanSegment, type TransportPlan } from "../transport-plans/contracts";
import { ProjectPlanSchema, SaveProjectPlan, type ProjectPlan } from "../transport-plans/project-contracts";
import { prepareProjectPlan } from "../transport-plans/project-preparation";
import { validateProjectPlan } from "../transport-plans/project-rules";
import { planConflict, validatePlan } from "../transport-plans/rules";
import type { RouteSearchObservation, RouteCandidate } from "./route-contracts";
import { RoutePlanPreparation } from "./route-plan-contracts";
import type { RoutePlanContext, RoutePlanServices } from "./route-plan-ports";
import { observeRoutesIn } from "./route-observe";
import { optimizationHash } from "./observe";
import { activeOrderAllocations } from "../orders/contract-obligations";
import type { MultimodalRouteSearchService } from "./route-service";
const stableId = (key: string) => { const hash = createHash("sha256").update(key).digest("hex"); return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`; };
const sameNode = (a: PlanSegment["from"], b: PlanSegment["from"]) => a.id === b.id && a.version === b.version;
const sameLeg = (segment: PlanSegment, leg: RouteCandidate["legs"][number]) => sameNode(segment.from, leg.from) && sameNode(segment.to, leg.to) && segment.mode === leg.mode;
export function routePlanContent(value: TransportPlan | ProjectPlan) {
  return { basePlanId: value.basePlanId, segments: value.segments, flows: value.flows,
    ...("projectId" in value ? { projectId: value.projectId, configurationRevision: value.configurationRevision, bindings: value.bindings }
      : { orderId: value.orderId, orderRevision: value.orderRevision, quoteId: value.quoteId, quoteVersion: value.quoteVersion }) };
}
/** 业务变化忽略新ID/标题，刷新或复制相同组织不产生第二次优化采用。 */
export function routePlanArrangement(value: Pick<TransportPlan, "segments" | "flows">) {
  return optimizationHash(value.flows.map(flow => {
    const segment = value.segments.find(item => item.id === flow.segmentId)!;
    return { segment: [segment.from, segment.to, segment.mode, segment.departureFrom, segment.departureUntil, segment.arrivalUntil], cargo: flow.cargo,
      sources: flow.sources.map(source => [value.flows.findIndex(item => item.id === source.flowId), source.cargo]) };
  }));
}
export async function prepareRoutePlanIn(context: RoutePlanContext, enterpriseId: string, observation: RouteSearchObservation, key: string,
  search: MultimodalRouteSearchService, original: RoutePlanServices, now: Date, allowedDraftId?: string) {
  const { plans } = original;
  await plans.workflow.enterprise(context, enterpriseId, "plans:manage", true, true);
  const fresh = await observeRoutesIn(context, enterpriseId, observation.preview.request, search.original, now);
  if (fresh.basisHash !== observation.preview.basisHash) throw new MultimodalError("revision_conflict", "原线路观察依据已变化，须重新搜索后准备计划");
  const candidate = observation.preview.candidates.find(value => value.key === key), current = fresh.candidates.find(value => value.key === key);
  if (!candidate || candidate.state !== "eligible" || current?.state !== "eligible" || candidate.legs.some(leg => !leg.departureAt || !leg.arrivalAt || Date.parse(leg.departureAt) <= now.getTime()))
    planConflict("只有当前完整可核且尚未发运的原候选可准备计划");
  const order = await context.store.orders.get("order", observation.preview.orderId);
  if (!order || order.revision !== observation.preview.orderRevision) planConflict("原合同修订已变化");
  const seed = `${observation.id}:${key}`, note = `线路观察 ${observation.id} 的已核候选`, legs = candidate!.legs;
  let plan: RoutePlanPreparation["plan"], base: TransportPlan | ProjectPlan | undefined, existingDraft: TransportPlan | ProjectPlan | undefined;
  if (!order.projectScope) {
    await plans.workflow.order(context, enterpriseId, order.id);
    const all = await context.store.transportPlans.records(order.id, "plan"); base = all.find(value => value.state === "confirmed");
    const drafts = all.filter(value => value.state === "draft");
    if (drafts.length > 1) planConflict("存在多份原计划草稿，须先核对原结果"); existingDraft = drafts[0];
    const linear = base && base.segments.length === legs.length && base.flows.length === legs.length
      && base.segments.every((segment, index) => sameLeg(segment, legs[index]))
      && base.flows.every((flow, index) => flow.segmentId === base!.segments[index].id && optimizationHash(flow.cargo) === optimizationHash(activeOrderAllocations(order))
        && (index === 0 ? !flow.sources.length : flow.sources.length === 1 && flow.sources[0].flowId === base!.flows[index - 1].id));
    const segments = legs.map((leg, index) => ({ id: linear ? base!.segments[index].id : stableId(`${seed}:segment:${index}`),
      title: linear ? base!.segments[index].title : `${leg.fromTitle} → ${leg.toTitle}`.slice(0, 160), from: leg.from, to: leg.to, mode: leg.mode,
      departureFrom: leg.departureAt!, departureUntil: leg.departureAt!, arrivalUntil: leg.arrivalAt!,
      handlingEvidence: linear ? base!.segments[index].handlingEvidence : note }));
    const cargo = activeOrderAllocations(order).map(line => CargoLine.parse(line));
    const flows: PlanFlow[] = segments.map((segment, index) => ({ id: linear ? base!.flows[index].id : stableId(`${seed}:flow:${index}`),
      title: linear ? base!.flows[index].title : `合同货物 · 第${index + 1}段`, segmentId: segment.id, cargo,
      sources: index ? [{ flowId: linear ? base!.flows[index - 1].id : stableId(`${seed}:flow:${index - 1}`), cargo }] : [] }));
    const command = SaveTransportPlan.omit({ operationId: true }).parse({ expectedRevision: 0, orderId: order.id, basePlanId: base?.id ?? null, segments, flows, evidence: note });
    const { expectedRevision: _revision, ...fields } = command;
    const value = TransportPlanSchema.parse({ ...plans.workflow.stamp(context, enterpriseId, order.id), ...fields, state: "draft", version: (base?.version ?? 0) + 1,
      orderRevision: order.revision, quoteId: order.quoteId, quoteVersion: order.quoteVersion, confirmedBy: null, confirmedAt: null, confirmationEvidence: null,
    });
    validatePlan(value, order); await plans.workflow.nodes(context, value); plan = { kind: "contract", command };
  } else {
    const { project, orders } = await plans.projects.workflow.authority(context, enterpriseId, order.projectScope.projectId, true);
    const all = await context.store.transportPlans.projects.records(project.id, "plan"); base = all.find(value => value.state === "confirmed");
    const drafts = all.filter(value => value.state === "draft");
    if (drafts.length > 1) planConflict("存在多份项目计划草稿，须先核对原结果"); existingDraft = drafts[0];
    const prepared = base ?? prepareProjectPlan(project, orders);
    const remap = new Map(prepared.flows.map((flow, index) => [flow.id, base ? flow.id : stableId(`${seed}:project-flow:${index}`)]));
    const flows = prepared.flows.map(flow => ({ ...flow, id: remap.get(flow.id)!, sources: flow.sources.map(source => ({ ...source, flowId: remap.get(source.flowId)! })) }));
    const bindings = prepared.bindings.map(binding => ({ ...binding, flowIds: binding.flowIds.map(id => remap.get(id)!) }));
    const ownFlows = new Set(bindings.find(binding => binding.orderId === order.id)?.flowIds ?? []), ownSegments = new Set(flows.filter(flow => ownFlows.has(flow.id)).map(flow => flow.segmentId));
    const selected = prepared.segments.filter(segment => ownSegments.has(segment.id));
    if (selected.length !== legs.length || selected.some((segment, index) => !sameLeg(segment, legs[index])))
      planConflict("候选改变了客户已确认项目段、节点或方式，须先完成原项目和合同变更");
    const segments = prepared.segments.map(segment => { const index = selected.findIndex(value => value.id === segment.id);
      return index < 0 ? segment : { ...segment, departureFrom: legs[index].departureAt!, departureUntil: legs[index].departureAt!, arrivalUntil: legs[index].arrivalAt! }; });
    const command = SaveProjectPlan.omit({ operationId: true }).parse({ projectId: project.id, expectedProjectRevision: project.revision, expectedRevision: 0,
      basePlanId: base?.id ?? null, segments, flows, bindings, evidence: note });
    const value = ProjectPlanSchema.parse({ ...plans.projects.workflow.stamp(context, project.id), state: "draft", version: (base?.version ?? 0) + 1,
      configurationRevision: project.configurationRevision, basePlanId: command.basePlanId, segments, flows, bindings, approvals: [], evidence: note, confirmedAt: null });
    validateProjectPlan(value, project, orders); await plans.projects.workflow.nodes(context, value); plan = { kind: "project", command };
  }
  if (base && routePlanArrangement(base) === routePlanArrangement(plan.command)) planConflict("候选未改变原计划运输安排，无需新增优化采用");
  let savedDraft: RoutePlanPreparation["savedDraft"] = null;
  if (existingDraft) {
    const expected = plan.command;
    if (existingDraft.revision !== 1 || allowedDraftId && existingDraft.id !== allowedDraftId
      || optimizationHash([existingDraft.basePlanId, existingDraft.segments, existingDraft.flows, "bindings" in existingDraft ? existingDraft.bindings : null])
      !== optimizationHash([expected.basePlanId, expected.segments, expected.flows, "bindings" in expected ? expected.bindings : null])) planConflict("已有不同的原计划草稿，请先在原入口处理，不能覆盖");
    const operationId = await context.store.routePlans.findDraftOperation(enterpriseId, context.access.userId, plan.kind, existingDraft.id);
    if (!operationId) planConflict("已有草稿缺少本人的准确原保存收据，须从原入口核对");
    savedDraft = { operationId, planId: existingDraft.id };
  }
  const value = { routeSearchId: observation.id, candidateKey: key, orderId: order.id, plan };
  return RoutePlanPreparation.parse({ ...value, savedDraft, basisHash: optimizationHash([value, fresh.basisHash, base?.revision ?? null]) });
}
