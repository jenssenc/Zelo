/** 原运单/交接先核当前权限，本模块在同一事务核逆向来源、真实确认及原合同；历史观察不重做或要求历史确认人重新授权。 */
import { createHash } from "node:crypto";
import type { Order } from "../orders/contracts";
import type { TransportProject } from "../orders/project-contracts";
import { ReversePlanSourceSchema, type Commission, type PlanFlow, type PlanSegment, type ReverseTransportPlan } from "./contracts";
import { planDenied } from "./context";
import type { PlansContext } from "./ports";
import type { ProjectExecutionStage } from "./project-execution-scope";
import { ReverseExecutionReference } from "./reverse-execution-contracts";
import type { ReverseTransportPlans } from "./reverse-plans";
import { planConflict } from "./rules";
import { confirmedReversePlanIn, retainedReverseWaybillIn, reversePlanLineageHistoryIn } from "./reverse-plan-basis";
import { acceptedReverseCommissionIn } from "./reverse-commissions";
import { assertReverseCommissionCustodyIn } from "./reverse-commission-custody";
import type { ReverseCommissionCustody } from "./reverse-commission-custody-contracts";

export interface ReverseExecutionScope {
  order: Order; project: TransportProject | null; plan: ReverseTransportPlan; confirmedPlan: ReverseTransportPlan;
  flow: PlanFlow; segment: PlanSegment; commission: Commission | null; executorEnterpriseId: string; reference: ReverseExecutionReference;
  custodyContinuation?: ReverseCommissionCustody;
}
export function reverseExecutionReference(plan: ReverseTransportPlan, flowId: string): ReverseExecutionReference {
  if (plan.state !== "confirmed" || !plan.confirmedOperationId) planConflict("逆向运单须引用原已确认计划及其唯一操作号");
  return ReverseExecutionReference.parse({ kind: "reverse", orderId: plan.orderId, projectId: plan.source.projectId, planId: plan.id,
    planVersion: plan.version, confirmedRevision: plan.revision, confirmationOperationId: plan.confirmedOperationId,
    flowId, pickupId: plan.source.pickupId, sourceHash: plan.source.sourceHash });
}
export function reverseCommissionExecutionReference(commission: Commission): ReverseExecutionReference {
  if (!commission.reverseExecution || !commission.reverseAcceptance) planConflict("原逆向委托缺少明确接受引用");
  return ReverseExecutionReference.parse({ ...commission.reverseExecution, commission: { id: commission.id, version: commission.version,
    acceptedRevision: commission.reverseAcceptance.revision, acceptanceOperationId: commission.reverseAcceptance.operationId } });
}
export async function reverseExecutionScopeIn(plans: ReverseTransportPlans, context: PlansContext, executorEnterpriseId: string,
  input: ReverseExecutionReference, stage: ProjectExecutionStage, waybillId?: string): Promise<ReverseExecutionScope> {
  const reference = ReverseExecutionReference.parse(input);
  let historical = ["read", "progress", "release"].includes(stage);
  if (context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId
    || stage !== "read" && (context.principal.audience !== "operator" || context.access.supervisionRead))
    planDenied("逆向执行须沿当前原身份，监管或客户读取不授运输执行权");
  if (stage !== "read" && reference.projectId) await context.store.orders.lockProject(reference.projectId);
  const { plan, confirmedPlan: confirmed, flow, segment } = await confirmedReversePlanIn(context, reference, !historical && stage !== "depart");
  if (!historical && plan.state !== "confirmed") {
    if (stage !== "depart" || !waybillId) planConflict("原已替代逆向计划不能新增运输或领用");
    const retained = await retainedReverseWaybillIn(context, confirmed, waybillId);
    if (retained.operatorEnterpriseId !== executorEnterpriseId || JSON.stringify(retained.reverseExecution) !== JSON.stringify(reference))
      planConflict("本次发运不属于后继保留的准确原运单");
    historical = true;
  }
  let commission: Commission | null = null;
  if (reference.commission) {
    const original = await context.store.transportPlans.get("commission", reference.commission.id);
    if (!original || original.supplierEnterpriseId !== executorEnterpriseId
      || JSON.stringify(reverseCommissionExecutionReference(original)) !== JSON.stringify(reference))
      planConflict("逆向执行与本方原委托版本、接受修订或唯一操作号不符");
    await acceptedReverseCommissionIn(context, original, !historical); commission = original;
    // 接受只提供本方运输依据；领用还须原位置的独立保管及同份双签接收，缺旧字段仍只归合同企业。
  } else if (plan.enterpriseId !== executorEnterpriseId) planConflict("逆向执行缺少原责任企业的真实承接关系");
  const sourceReader = plans.workflow.dependencies.reverseTransport;
  if (!sourceReader) planConflict("原实际接回来源参加者尚未接通");
  const source = ReversePlanSourceSchema.parse(plan.source), { sourceHash, ...facts } = source;
  if (sourceReader.assertExecutionSourceIn) await sourceReader.assertExecutionSourceIn(context, source);
  else {
    if (commission) planConflict("原逆向同事务实物来源核对尚未接通");
    if (JSON.stringify(await sourceReader.sourceIn(context, reference.pickupId)) !== JSON.stringify(source)) planConflict("原逆向接回来源已经变化");
  }
  if (createHash("sha256").update(JSON.stringify(ReversePlanSourceSchema.omit({ sourceHash: true }).parse(facts))).digest("hex") !== sourceHash
    || JSON.stringify(source) !== JSON.stringify(plan.source)) planConflict("原实际接回、客户决定或历史分配与本次逆向执行不符");
  for (const original of (await reversePlanLineageHistoryIn(context, confirmed)).values()) if (original.continuation) {
    if (!sourceReader.assertContinuationIn) planConflict("原后继双方确认历史参加者尚未接通");
    await sourceReader.assertContinuationIn(context, original);
  }
  const order = await plans.originalContractIn(context, source), project = reference.projectId ? await context.store.orders.project(reference.projectId) : null;
  if (reference.projectId && (!project || project.tenantId !== plan.tenantId || project.requesterUserId !== order.customerUserId
    || !project.contractIds.includes(order.id))) planConflict("逆向货物缺少原项目及本合同责任范围");
  if (!historical) {
    const carrier = await context.store.find(executorEnterpriseId);
    if (!carrier || carrier.tenantId !== plan.tenantId || carrier.state !== "active") planConflict("原逆向承运企业当前不能新增运输");
    await plans.assertRouteIn(context, source, plan);
    if (commission) await plans.workflow.qualifications(context, executorEnterpriseId, [segment.mode]);
  }
  const custodyContinuation = commission ? await assertReverseCommissionCustodyIn(plans.workflow, context, commission, false) : undefined;
  return { order, project: project ?? null, plan, confirmedPlan: confirmed, flow, segment, commission, executorEnterpriseId, reference, custodyContinuation };
}
