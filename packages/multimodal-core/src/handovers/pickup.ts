/** 接回节点的普通双边交接：草稿不转移，原受托方另一办理人实签后才接管；恢复只读原号。 */
import { isReverseHandoverExecution } from "./execution-contracts";
import { ProjectPickupHandovers } from "./project-pickup";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id } from "../enterprise-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict } from "../transport-plans/rules";
import { reverseCommissionExecutionReference } from "../transport-plans/reverse-execution-scope";
import { ConfirmPickupHandover, HandoverAction, PickupHandoverPreparation, PickupHandoverSuccessors, PickupHandoverSchema, SavePickupHandover, type PickupHandover } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import type { HandoverCargoTransactions } from "./ledger";
import { assertPickupHandoverReadIn, pickupHandoverAvailabilityIn, pickupHandoverScopeIn, pickupSourcePositionsIn } from "./pickup-context";
import { PickupHandoverCargo } from "./pickup-ledger";
import { PickupHandoverCorrections } from "./pickup-corrections";
export class PickupHandovers {
  readonly cargo: PickupHandoverCargo;
  readonly project: ProjectPickupHandovers;
  readonly corrections: PickupHandoverCorrections;
  constructor(readonly workflow: HandoversWorkflow, measurements: HandoverCargoTransactions) { this.cargo = new PickupHandoverCargo(measurements); this.project = new ProjectPickupHandovers(workflow, measurements); this.corrections = new PickupHandoverCorrections(workflow); }
  private sender(value: PickupHandover, enterpriseId: string) {
    if (value.operatorEnterpriseId !== enterpriseId) handoverDenied("只有原接回保管企业可交出或撤回");
  }
  private time(occurredAt: string, after: string) {
    if (Date.parse(occurredAt) < Date.parse(after) || Date.parse(occurredAt) > this.workflow.clock().getTime()) planConflict("节点交接时间须在原实际接回之后且不能在未来");
  }
  successors(principal: CorePrincipal, enterpriseId: string, sourceCommissionId: string) {
    Id.parse(sourceCommissionId); const workflow = this.workflow;
    return workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = workflow.context(principal, { store, access }); await workflow.enterprise(context, enterpriseId, "handovers:read");
      const original = await store.transportPlans.get("commission", sourceCommissionId);
      if (!original || original.tenantId !== access.tenantId || original.supplierEnterpriseId !== enterpriseId || !original.reverseExecution)
        handoverDenied("只能从本方原逆向保管委托选择后继交出范围");
      await workflow.reverses().reverseExecution.readIn(context, enterpriseId, reverseCommissionExecutionReference(original));
      const rows = [];
      for (const commission of await store.transportPlans.records(original.orderId, "commission")) {
        const pending = commission.reverseCustodyHandover;
        if (commission.state !== "accepted" || pending?.enterpriseId !== enterpriseId
          || !pending.positions.some(row => row.originalCommission.id === sourceCommissionId)) continue;
        const scope = await pickupHandoverScopeIn(workflow, context, reverseCommissionExecutionReference(commission));
        if (scope.receiver.plan.state !== "confirmed") continue;
        rows.push({ commissionId: commission.id, version: commission.version, planId: scope.receiver.plan.id, planVersion: scope.receiver.plan.version,
          receiverEnterpriseId: scope.receiver.executorEnterpriseId, receiverLegalName: scope.receiverLegalName, node: scope.node, cargo: commission.cargo });
      }
      return PickupHandoverSuccessors.parse({ sourceCommissionId, rows });
    });
  }
  preparation(principal: CorePrincipal, enterpriseId: string, commissionId: string, flowId?: string) {
    Id.parse(commissionId);
    return this.workflow.execution.run({ principal, permission: "handovers:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "handovers:read");
      const commission = await store.transportPlans.get("commission", commissionId);
      if (commission?.projectScope && !commission.reverseExecution) return this.project.preparationIn(context, enterpriseId, commissionId, flowId);
      if (!commission || commission.tenantId !== access.tenantId || commission.state !== "accepted" || !commission.reverseExecution)
        handoverDenied("只能由原实际保管企业沿已接受运输委托准备交出");
      const plan = await store.transportPlans.get("reverse_plan", commission.planId), retained = plan?.source.origins[0]?.uncollectedOrigin?.custodianEnterpriseId;
      if ((commission.reverseCustodyHandover?.enterpriseId ?? retained ?? commission.enterpriseId) !== enterpriseId)
        handoverDenied("仅原实际保管方可读取待交货物");
      const scope = await pickupHandoverScopeIn(this.workflow, context, reverseCommissionExecutionReference(commission));
      if (scope.source.executorEnterpriseId !== enterpriseId) handoverDenied("原实际保管方已变化");
      const facts = await pickupSourcePositionsIn(context, scope);
      if (scope.receiver.plan.state !== "confirmed") planConflict("原计划已不支持新增节点交接");
      const available = await pickupHandoverAvailabilityIn(context, scope);
      return PickupHandoverPreparation.parse({ orderId: scope.source.order.id, node: scope.node, receiverEnterpriseId: scope.receiver.executorEnterpriseId,
        receiverLegalName: scope.receiverLegalName, receiverExecution: scope.receiver.reference,
        positions: facts.positions.map(position => ({ id: position.id, revision: position.revision, lineId: position.lineId, unit: position.unit,
          title: (scope.source.order.payload.kind === "transport" ? scope.source.order.payload.cargo.find(line => line.lineId === position.lineId)?.title : undefined) ?? position.lineId,
          quantity: position.quantity, available: available.get(position.id) ?? "0" })) });
    });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SavePickupHandover.parse(input), { workflow } = this;
    if (!isReverseHandoverExecution(command.receiverExecution)) return this.project.save(principal, enterpriseId, command);
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_pickup_handover", command.id ?? command.receiverExecution.pickupId, command, async context => {
      const scope = await pickupHandoverScopeIn(workflow, context, command.receiverExecution, "reserve");
      if (scope.source.executorEnterpriseId !== enterpriseId) handoverDenied("只有原实际保管企业可准备节点交出");
      const previous = command.id ? await workflow.get(context, "pickup_handover", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId
        || JSON.stringify(previous.receiverExecution) !== JSON.stringify(command.receiverExecution))) planConflict("只能编辑同份接受依据的原节点交接草稿");
      this.time(command.occurredAt, new Date(Math.max(Date.parse(scope.receiver.plan.source.occurredAt),
        Date.parse(scope.receiver.confirmedPlan.confirmedAt!), Date.parse(scope.receiver.commission!.respondedAt!))).toISOString());
      const value = PickupHandoverSchema.parse({ ...workflow.stamp(context, previous), enterpriseId: scope.source.order.enterpriseId, operatorEnterpriseId: enterpriseId, orderId: scope.source.order.id,
        state: "draft", receiverEnterpriseId: scope.receiver.executorEnterpriseId, receiverLegalName: scope.receiverLegalName, receiverExecution: scope.receiver.reference,
        node: scope.node, lines: command.lines, occurredAt: command.occurredAt, evidence: command.evidence,
        submittedBy: null, submittedAt: null, submissionOperationId: null, decidedBy: null, decidedAt: null, decisionOperationId: null,
        decisionEvidence: null, receivedAt: null, accepted: [], holdIds: [], movementId: null, destinationPositionIds: [] });
      await this.cargo.validateIn(context, scope, value); await context.store.handovers.save({ kind: "pickup_handover", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_pickup_handover", { kind: "pickup_handover", value });
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "submit_pickup_handover", id, command, async context => {
      const previous = await workflow.get(context, "pickup_handover", id); this.sender(previous, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft") planConflict("只能提交原节点交接草稿");
      if (!isReverseHandoverExecution(previous.receiverExecution)) return this.project.submitIn(context, enterpriseId, previous, command);
      const scope = await assertPickupHandoverReadIn(workflow, context, previous, "reserve"), holdIds = await this.cargo.submitIn(context, scope, previous),
        value: PickupHandover = { ...previous, ...workflow.stamp(context, previous), state: "submitted", holdIds, submittedBy: context.access.userId,
          submittedAt: workflow.clock().toISOString(), submissionOperationId: command.operationId, evidence: command.evidence };
      await context.store.handovers.save({ kind: "pickup_handover", value }, previous.revision);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "submit_pickup_handover", { kind: "pickup_handover", value });
      await workflow.event(context, receipt, "pickup_handover_submitted", { kind: "pickup_handover", value }, command.evidence); return receipt;
    });
  }
  confirm(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ConfirmPickupHandover.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:confirm", "confirm_pickup_handover", id, command, async context => {
      const previous = await workflow.get(context, "pickup_handover", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "submitted") planConflict("只有原待确认节点交接可办理实收");
      if (previous.receiverEnterpriseId !== enterpriseId || previous.submittedBy === context.access.userId) handoverDenied("须由原受托企业另一实际办理人确认实收");
      if (!isReverseHandoverExecution(previous.receiverExecution)) return this.project.confirmIn(context, enterpriseId, previous, command);
      const scope = await assertPickupHandoverReadIn(workflow, context, previous, "load"); this.time(command.receivedAt, previous.occurredAt);
      const transfer = await this.cargo.confirmIn(context, scope, previous, command.lines, command.operationId, command.receivedAt, command.evidence),
        value: PickupHandover = { ...previous, ...workflow.stamp(context, previous), ...transfer, state: "confirmed", accepted: command.lines,
          receivedAt: command.receivedAt, decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionOperationId: command.operationId, decisionEvidence: command.evidence };
      await context.store.handovers.save({ kind: "pickup_handover", value }, previous.revision);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "confirm_pickup_handover", { kind: "pickup_handover", value });
      await workflow.event(context, receipt, "pickup_handover_confirmed", { kind: "pickup_handover", value }, command.evidence); return receipt;
    });
  }
  end(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, reject: boolean) {
    const command = HandoverAction.parse(input), { workflow } = this, action = reject ? "reject_pickup_handover" : "withdraw_pickup_handover";
    return workflow.change(principal, enterpriseId, reject ? "handovers:confirm" : "handovers:manage", action, id, command, async context => {
      const previous = await workflow.get(context, "pickup_handover", id); expectPlanRevision(previous, command.expectedRevision);
      if (reject ? previous.receiverEnterpriseId !== enterpriseId || previous.submittedBy === context.access.userId : previous.operatorEnterpriseId !== enterpriseId)
        handoverDenied("节点交接拒收须由受托方另一办理人操作，撤回由原交出方办理");
      if (reject ? previous.state !== "submitted" : !["draft", "submitted"].includes(previous.state)) planConflict("只有尚未实收的节点交接可撤回或拒绝");
      if (!isReverseHandoverExecution(previous.receiverExecution)) await this.project.releaseIn(context, previous, command.evidence);
      else {
        const scope = await assertPickupHandoverReadIn(workflow, context, previous);
        if (previous.state === "submitted") await this.cargo.releaseIn(context, scope, previous, command.evidence);
      }
      const value: PickupHandover = { ...previous, ...workflow.stamp(context, previous), state: reject ? "rejected" : "withdrawn",
        decidedBy: context.access.userId, decidedAt: workflow.clock().toISOString(), decisionOperationId: command.operationId, decisionEvidence: command.evidence };
      await context.store.handovers.save({ kind: "pickup_handover", value }, previous.revision);
      const receipt = workflow.result(context, enterpriseId, command.operationId, action, { kind: "pickup_handover", value });
      await workflow.event(context, receipt, reject ? "pickup_handover_rejected" : "pickup_handover_withdrawn", { kind: "pickup_handover", value }, command.evidence); return receipt;
    });
  }
}
