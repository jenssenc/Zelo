/** 同Native核原逆向计划及确认收据；只提供历史事实，不授企业读取权、委托权或货物执行权。 */
import { createHash } from "node:crypto";
import { ConfirmTransportPlan, ReversePlanSourceSchema, ReverseTransportPlanSchema } from "./contracts";
import { ReverseExecutionReference } from "./reverse-execution-contracts";
import type { PlansContext } from "./ports";
import type { PlanFlow, PlanSegment, ReversePlanSource, ReverseTransportPlan } from "./contracts";
import type { WaybillsRepository } from "../waybills/ports";
import type { Waybill } from "../waybills/contracts";
import { planConflict } from "./rules";

export interface ConfirmedReversePlanBasis {
  reference: ReverseExecutionReference; plan: ReverseTransportPlan; confirmedPlan: ReverseTransportPlan; flow: PlanFlow; segment: PlanSegment;
}
export async function confirmedReversePlanIn(context: PlansContext, input: ReverseExecutionReference, currentRequired: boolean): Promise<ConfirmedReversePlanBasis> {
  const reference = ReverseExecutionReference.parse(input);
  if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId)
    planConflict("逆向原计划依据须沿调用者同一身份及租户");
  const repository = context.store.transportPlans, current = await repository.get("reverse_plan", reference.planId),
    saved = await repository.version("reverse_plan", reference.planId, reference.confirmedRevision);
  if (!current || !saved) planConflict("逆向运单缺少原计划及准确确认历史");
  const plan = ReverseTransportPlanSchema.parse(current), confirmed = ReverseTransportPlanSchema.parse(saved);
  if (plan.tenantId !== context.access.tenantId || plan.orderId !== reference.orderId
    || !["confirmed", "superseded"].includes(plan.state) || currentRequired && plan.state !== "confirmed"
    || plan.version !== reference.planVersion || plan.confirmedOperationId !== reference.confirmationOperationId
    || confirmed.state !== "confirmed" || confirmed.id !== plan.id || confirmed.tenantId !== plan.tenantId || confirmed.enterpriseId !== plan.enterpriseId
    || confirmed.orderId !== plan.orderId || confirmed.version !== plan.version || confirmed.revision !== reference.confirmedRevision
    || confirmed.confirmedOperationId !== reference.confirmationOperationId || !confirmed.confirmedAt || !confirmed.confirmedBy || !confirmed.confirmationEvidence
    || JSON.stringify(confirmed.source) !== JSON.stringify(plan.source) || JSON.stringify(confirmed.segments) !== JSON.stringify(plan.segments)
    || JSON.stringify(confirmed.flows) !== JSON.stringify(plan.flows) || JSON.stringify(confirmed.continuation) !== JSON.stringify(plan.continuation)
    || plan.source.projectId !== reference.projectId
    || plan.source.pickupId !== reference.pickupId || plan.source.sourceHash !== reference.sourceHash)
    planConflict("逆向执行引用与原责任企业、接回来源或确认版本不符");
  const original = await repository.operation(reference.confirmationOperationId), command = ConfirmTransportPlan.parse({ operationId: reference.confirmationOperationId,
    expectedRevision: reference.confirmedRevision - 1, evidence: confirmed.confirmationEvidence });
  const fingerprint = createHash("sha256").update(JSON.stringify([plan.tenantId, confirmed.confirmedBy, "operator", plan.enterpriseId,
    "plans:confirm", "confirm_reverse_plan", plan.id, command])).digest("hex");
  if (original.status !== "recorded" || original.receipt.action !== "confirm_reverse_plan" || original.receipt.operationId !== reference.confirmationOperationId
    || original.receipt.tenantId !== plan.tenantId || original.receipt.enterpriseId !== plan.enterpriseId || original.receipt.orderId !== plan.orderId
    || original.receipt.actorId !== confirmed.confirmedBy || original.receipt.fingerprint !== fingerprint
    || original.receipt.records[0]?.kind !== "reverse_plan" || original.receipt.records[0].id !== plan.id
    || original.receipt.records[0].revision !== confirmed.revision || original.receipt.records[0].state !== "confirmed")
    planConflict("逆向运单缺少同次计划确认唯一收据，草稿不能代替承运依据");
  const { sourceHash, ...source } = plan.source;
  if (createHash("sha256").update(JSON.stringify(ReversePlanSourceSchema.omit({ sourceHash: true }).parse(source))).digest("hex") !== sourceHash)
    planConflict("原逆向计划接回来源摘要不符");
  const flow = plan.flows.find(flow => flow.id === reference.flowId), segment = plan.segments.find(segment => segment.id === flow?.segmentId);
  if (!flow || !segment) planConflict("逆向执行批次不属于原确认路径");
  return { reference, plan, confirmedPlan: confirmed, flow, segment };
}

/** 只认逐代确认与同次归档收据的父链；相同接回号不使另一计划成为可消费的历史。 */
export async function reversePlanAncestryIn(context: PlansContext, input: ReverseTransportPlan): Promise<Map<string, ReverseTransportPlan>> {
  const plans = new Map<string, ReverseTransportPlan>([[input.id, input]]);
  let child = input;
  while (child.continuation) {
    const reference = child.continuation.sourcePlan, raw = await context.store.transportPlans.get("reverse_plan", reference.planId);
    if (!raw || plans.has(reference.planId) || plans.size >= 64 || !raw.flows.length || child.basePlanId !== reference.planId
      || child.version !== reference.planVersion + 1 || child.source.pickupId !== reference.pickupId || child.source.sourceHash !== reference.sourceHash)
      planConflict("逆向后继父链缺失、重复或未按准确版本接续");
    const original = await confirmedReversePlanIn(context, { kind: "reverse", ...reference, orderId: child.orderId,
      projectId: child.source.projectId, flowId: raw.flows[0].id }, false), parent = original.confirmedPlan,
      receipt = child.confirmedOperationId ? await context.store.transportPlans.operation(child.confirmedOperationId) : null;
    if (parent.tenantId !== child.tenantId || parent.enterpriseId !== child.enterpriseId || parent.orderId !== child.orderId
      || JSON.stringify(parent.source) !== JSON.stringify(child.source) || original.plan.state !== "superseded"
      || receipt?.status !== "recorded" || receipt.receipt.action !== "confirm_reverse_plan"
      || receipt.receipt.records.length !== 2 || !receipt.receipt.records.some(record => record.kind === "reverse_plan"
        && record.id === parent.id && record.revision === parent.revision + 1 && record.state === "superseded"))
      planConflict("逆向后继缺少同事务原父归档及确认收据");
    plans.set(parent.id, parent); child = parent;
  }
  return plans;
}

export function reversePlanReceiver(plan: ReverseTransportPlan): ReversePlanSource["receiver"] { return plan.continuation?.receiver ?? plan.source.receiver; }

/** 原账已发生的后继移动也属于历史观察；只沿当前确认的真实父链扩大范围。 */
export async function reversePlanLineageHistoryIn(context: PlansContext, plan: ReverseTransportPlan): Promise<Map<string, ReverseTransportPlan>> {
  const values = (await context.store.transportPlans.records(plan.orderId, "reverse_plan")).filter(value => value.source.pickupId === plan.source.pickupId),
    active = values.filter(value => value.state === "confirmed");
  if (active.length > 1 || values.some(value => value.tenantId !== plan.tenantId || value.enterpriseId !== plan.enterpriseId
    || value.orderId !== plan.orderId || value.source.sourceHash !== plan.source.sourceHash)) planConflict("原接回存在冲突的确认计划或来源");
  if (!active.length || active[0].id === plan.id) return reversePlanAncestryIn(context, plan);
  const history = await reversePlanAncestryIn(context, active[0]);
  return history.has(plan.id) ? history : reversePlanAncestryIn(context, plan);
}

/** 原已装运单只沿每一代明确保留的目标继续发运；不会授权在旧计划新建运单或预留。 */
export async function retainedReverseWaybillIn(context: PlansContext, source: ReverseTransportPlan, waybillId: string): Promise<Waybill> {
  const repository = (context.store as typeof context.store & { waybills?: Pick<WaybillsRepository, "get" | "version"> }).waybills;
  if (!repository) planConflict("原保留运单历史参加者尚未接通");
  const bill = await repository.get("waybill", waybillId), current = (await context.store.transportPlans.records(source.orderId, "reverse_plan"))
    .filter(plan => plan.state === "confirmed" && plan.source.pickupId === source.source.pickupId);
  if (!bill || bill.state !== "loaded" || bill.tenantId !== source.tenantId || bill.orderId !== source.orderId
    || bill.planId !== source.id || bill.reverseExecution?.sourceHash !== source.source.sourceHash || current.length !== 1)
    planConflict("旧计划只能继续当前后继明确保留的原已装运单");
  const chain = await reversePlanAncestryIn(context, current[0]);
  if (!chain.has(source.id) || current[0].id === source.id) planConflict("原运单没有相符的已确认后继父链");
  let child = current[0];
  while (child.id !== source.id) {
    const continuation = child.continuation, bindings = continuation?.pending.filter(value => value.waybillId === bill.id);
    if (!continuation || !continuation.retainedWaybillIds.includes(bill.id) || !bindings?.length
      || new Set(bindings.map(value => value.positionId)).size !== bindings.length)
      planConflict("原运单未被每一代后继明确保留，不能沿旧版本发运");
    for (const binding of bindings) {
      const historical = await repository.version("waybill", bill.id, binding.expectedWaybillRevision);
      if (!historical || historical.state !== "loaded" || historical.revision !== bill.revision
        || historical.operatorEnterpriseId !== bill.operatorEnterpriseId || JSON.stringify(historical.reverseExecution) !== JSON.stringify(bill.reverseExecution)
        || !historical.custodyPositionIds.includes(binding.positionId)) planConflict("保留依据与原已装运单历史或保管位置不符");
    }
    child = chain.get(continuation.sourcePlan.planId)!;
  }
  return bill;
}
