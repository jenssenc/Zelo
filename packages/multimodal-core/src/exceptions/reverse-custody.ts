/** 实际保管企业对已确认后继的独立答复；原Native追加申请历史和收据，任何分支均不移动实物或替换采购。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { acceptedReverseCommissionIn } from "../transport-plans/reverse-commissions";
import { planConflict } from "../transport-plans/rules";
import type { TransportChangeRequests } from "./changes";
import type { ExceptionsContext } from "./ports";
import { TransportChangeRequestSchema } from "./change-contracts";
import { RespondReverseCustody, ReverseCustodyChoices } from "./reverse-custody-contracts";
import { confirmedTransportChangeBasisIn, confirmedTransportChangeFactsIn } from "./change-confirmation";
import { reverseCustodyDecisionsIn, reverseCustodyPreparation } from "./reverse-custody-facts";
export class ReversePlanCustodyResponses {
  constructor(readonly changes: TransportChangeRequests) {}
  private async sourceIn(context: ExceptionsContext, enterpriseId: string, requestId: string) {
    const workflow = this.changes.workflow;
    await workflow.enterprise(context, enterpriseId, "exceptions:read");
    if (context.access.supervisionRead) planConflict("监管观察不能进入本企业保管答复办理");
    const value = await workflow.get(context, "change_request", requestId), view = reverseCustodyPreparation(value, enterpriseId);
    // 先确认本企业确为该原位置的接收方，再读取完整内部来源；对外仅投影本方保管量及其后继节点分配。
    for (const id of new Set(view.positions.flatMap(position => position.receivingCommissionId ? [position.receivingCommissionId] : []))) {
      const commission = await context.store.transportPlans.get("commission", id);
      if (!commission || commission.tenantId !== value.tenantId || commission.orderId !== value.orderId || commission.enterpriseId !== value.enterpriseId
        || commission.supplierEnterpriseId !== enterpriseId || !view.decision && !["accepted", "cancel_pending"].includes(commission.state))
        planConflict("保管答复缺少本方原已接受委托及尚未移交的责任");
      await acceptedReverseCommissionIn(context, commission, false);
    }
    if (enterpriseId !== value.enterpriseId && view.positions.some(position => !position.receivingCommissionId))
      planConflict("异企保管缺少真实原接受委托，不能仅凭企业字段取得办理权");
    await reverseCustodyDecisionsIn(context, value);
    // 已答复详情核原不可变决定；后继合法执行不要求旧父计划继续处于当前确认态。
    if (view.decision) return { request: value, order: await workflow.order(context, value.orderId), view };
    const confirmation = await confirmedTransportChangeFactsIn(this.changes, context, requestId),
      current = await confirmedTransportChangeBasisIn(this.changes, context, confirmation);
    if (!current.reversePlan || current.reversePlan.basisHash !== confirmation.agreement.impact.reversePlan?.basisHash)
      planConflict("保管或原后继方案已经变化，须由原双方重新核定");
    return { request: value, order: confirmation.order, view };
  }
  choices(principal: CorePrincipal, enterpriseId: string, commissionId: string) {
    const workflow = this.changes.workflow;
    return workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "exceptions:read");
      const commission = await store.transportPlans.get("commission", commissionId);
      if (access.supervisionRead || !commission || commission.supplierEnterpriseId !== enterpriseId || commission.tenantId !== access.tenantId)
        planConflict("须从本方原逆向接受委托读取保管待办");
      await acceptedReverseCommissionIn(context, commission, false);
      const requests = (await store.exceptions.records(commission.orderId, "change_request")).filter(value => value.state === "agreement_accepted"
        && value.enterpriseId === commission.enterpriseId && value.agreement?.impact.reversePlan?.positions.some(position => position.custodianEnterpriseId === enterpriseId
          && position.receivingCommissionId === commission.id && value.agreement!.impact.reversePlan!.requiredCustodyContinuations.includes(position.id)))
        ;
      const rows = [];
      for (const value of requests) {
        const decisions = await reverseCustodyDecisionsIn(context, value), decision = decisions.find(item => item.enterpriseId === enterpriseId);
        rows.push({ requestId: value.id, revision: value.revision, state: decision?.decision === "accept" ? "accepted" : decision ? "rejected" : "awaiting",
          positions: value.agreement!.impact.reversePlan!.positions.filter(position => position.custodianEnterpriseId === enterpriseId).length });
      }
      return ReverseCustodyChoices.parse({ enterpriseId, commissionId, rows });
    });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, requestId: string) {
    const workflow = this.changes.workflow;
    return workflow.execution.run({ principal, permission: "exceptions:read", purpose: "business", write: false, startsNewBusiness: false }, async (store, access) =>
      (await this.sourceIn(workflow.context(principal, { store, access }), enterpriseId, requestId)).view);
  }
  respond(principal: CorePrincipal, enterpriseId: string, requestId: string, input: unknown) {
    const command = RespondReverseCustody.parse(input), workflow = this.changes.workflow;
    return workflow.change(principal, enterpriseId, "exceptions:confirm", "respond_reverse_custody", requestId, command, async context => {
      const before = await this.sourceIn(context, enterpriseId, requestId), ids = before.view.positions.map(value => value.id).sort();
      if (before.order.projectScope) { await context.store.orders.lockProject(before.order.projectScope.projectId); await context.store.transportPlans.projects.lockPositions(ids); }
      else await context.store.transportPlans.lockPositions(ids);
      const { request, order, view } = await this.sourceIn(context, enterpriseId, requestId);
      expectPlanRevision(request, command.expectedRevision);
      if (view.preparationHash !== command.expectedPreparationHash || view.decision) planConflict("只能对当前准确且尚未答复的保管方案作一次明确决定");
      const stamp = workflow.stamp(context, order, request.operatorEnterpriseId, request), decision = {
        operationId: command.operationId, requestRevision: stamp.revision, enterpriseId, agreementHash: view.agreementHash,
        preparationHash: view.preparationHash, positionIds: view.positions.map(value => value.id),
        decision: command.decision, by: context.access.userId, at: stamp.updatedAt, evidence: command.evidence },
        value = TransportChangeRequestSchema.parse({ ...request, ...stamp, reverseCustodyDecisions: [...request.reverseCustodyDecisions ?? [], decision] });
      await context.store.exceptions.save({ kind: "change_request", value }, request.revision);
      const receipt = workflow.result(context, order, enterpriseId, command.operationId, "respond_reverse_custody", [{ kind: "change_request", value }]);
      await workflow.event(context, receipt, "change_responded", command.evidence); return receipt;
    });
  }
  observe(principal: CorePrincipal, enterpriseId: string, requestId: string, input: unknown) {
    const command = RespondReverseCustody.parse(input), workflow = this.changes.workflow;
    return workflow.execution.run({ principal, permission: "exceptions:read", purpose: "original_receipt", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "exceptions:read");
      if (access.supervisionRead) planConflict("原企业操作须由当前获权成员核对");
      return workflow.observeIn(context, enterpriseId, "exceptions:confirm", "respond_reverse_custody", requestId, command);
    });
  }
}
