/** 企业提案和货主实际收回分开；只改原项目位置与异常，合同义务、退款和重新托运另按原结果办理。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { DispositionSchema } from "./contracts";
import type { ExceptionsWorkflow } from "./context";
import type { ExceptionCargoTransactions } from "./ledger";
import { ConfirmOriginReturn } from "./origin-return-contracts";
import { assertOriginReturnIn } from "./origin-return-source";
import { assertOriginReturnDecisionIn } from "./origin-return-receipts";

export class OriginCargoReturns {
  constructor(readonly workflow: ExceptionsWorkflow, readonly cargo: ExceptionCargoTransactions) {}
  confirm(principal: CorePrincipal, id: string, input: unknown) {
    const command = ConfirmOriginReturn.parse(input), workflow = this.workflow;
    return workflow.change(principal, null, "orders:self", "confirm_origin_return", id, command, async context => {
      const observed = await workflow.get(context, "disposition", id), order = await workflow.order(context, observed.orderId);
      await workflow.customer(context, order, true);
      if (!order.projectScope) return planConflict("须沿原项目唯一货物来源办理起点退还");
      await context.store.orders.lockProject(order.projectScope.projectId);
      const previous = await workflow.get(context, "disposition", id); expectPlanRevision(previous, command.expectedRevision);
      const incident = await workflow.get(context, "incident", previous.incidentId);
      if (previous.kind !== "origin_return" || previous.state !== "accepted" || previous.customerDecision?.decision !== "accept"
        || previous.customerDecision.userId !== context.access.userId || previous.originReturnConfirmation || previous.movementId
        || incident.state !== "open" || incident.category !== "return" || incident.orderId !== order.id
        || previous.createdBy === context.access.userId || (await context.store.members(order.enterpriseId)).some(member => member.active && member.userId === context.access.userId))
        return planConflict("须由原货主本人对已接受的退还方案确认实际收回，承运企业不能自录自审");
      await assertOriginReturnDecisionIn(context, previous);
      if (Date.parse(command.occurredAt) < Date.parse(previous.customerDecision.decidedAt) || Date.parse(command.occurredAt) < Date.parse(incident.occurredAt)
        || Date.parse(command.occurredAt) > workflow.clock().getTime()) return planConflict("实际收回时间须在方案确认后且不在未来");
      await context.store.transportPlans.projects.lockPositions(previous.lines.map(line => line.positionId));
      await assertOriginReturnIn(workflow, this.cargo, context, order, previous);
      const result = await this.cargo.confirmOriginReturnIn(context, order, incident, previous, command), stamp = workflow.stamp(context, order, previous.operatorEnterpriseId, previous),
        value = DispositionSchema.parse({ ...previous, ...stamp, state: "executed", occurredAt: command.occurredAt,
          executionEvidence: command.evidence, counterpartyReceipt: { signedBy: command.receivedBy, signedAt: command.occurredAt,
            identityEvidence: command.identityEvidence, evidence: command.evidence }, ...result,
          originReturnConfirmation: { operationId: command.operationId, userId: context.access.userId, method: "customer_platform", confirmedAt: stamp.updatedAt, actual: command } });
      await context.store.exceptions.save({ kind: "disposition", value }, previous.revision);
      const receipt = workflow.result(context, order, null, command.operationId, "confirm_origin_return", [{ kind: "disposition", value }]);
      await workflow.event(context, receipt, "disposition_executed", command.evidence); return receipt;
    });
  }
}
