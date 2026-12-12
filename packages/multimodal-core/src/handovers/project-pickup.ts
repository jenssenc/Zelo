/** 正向项目节点双边交出；复用原交接单及唯一收据，接受委托本身不移动实物。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { contractFlowIds } from "../transport-plans/project-rules";
import { planConflict } from "../transport-plans/rules";
import { ConfirmPickupHandover, HandoverAction, PickupHandoverPreparation, PickupHandoverSchema, SavePickupHandover, type PickupHandover } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import type { HandoversContext } from "./ports";
import type { HandoverCargoTransactions } from "./ledger";
import { assertProjectPickupReadIn, projectPickupAvailableIn, projectPickupScopeIn } from "./project-pickup-context";
import { ProjectPickupCargo } from "./project-pickup-ledger";
export class ProjectPickupHandovers {
  readonly cargo: ProjectPickupCargo;
  constructor(readonly workflow: HandoversWorkflow, measurements: HandoverCargoTransactions) { this.cargo = new ProjectPickupCargo(measurements); }
  private time(value: string, after: string) {
    if (Date.parse(value) < Date.parse(after) || Date.parse(value) > this.workflow.clock().getTime()) planConflict("实际节点交接须在接受委托之后且不能是未来时间");
  }
  async preparationIn(context: HandoversContext, enterpriseId: string, commissionId: string, flowId?: string) {
    const commission = await context.store.transportPlans.get("commission", commissionId);
    if (!commission || commission.enterpriseId !== enterpriseId || !commission.projectScope || commission.reverseExecution || commission.state !== "accepted")
      handoverDenied("只能从本企业已接受的项目外委准备实际节点交出");
    const plan = await context.store.transportPlans.projects.get("plan", commission.planId);
    if (!plan || plan.projectId !== commission.projectScope.projectId) planConflict("原共同计划缺失");
    const flows = plan.flows.filter(row => row.segmentId === commission.segmentId && contractFlowIds(plan, commission.orderId).includes(row.id));
    const selected = flowId ? flows.find(row => row.id === flowId) : flows[0];
    if (!selected) planConflict("请选择本份委托的原共同计划批次");
    const scope = await projectPickupScopeIn(this.workflow, context, { projectId: plan.projectId, orderId: commission.orderId, planId: plan.id,
      planVersion: plan.version, flowId: selected.id, basis: { kind: "commission", id: commission.id, version: commission.version } });
    const positions = await projectPickupAvailableIn(context, scope);
    return PickupHandoverPreparation.parse({ orderId: commission.orderId, node: scope.node, receiverEnterpriseId: scope.receiver.executorEnterpriseId,
      receiverLegalName: scope.receiverLegalName, receiverExecution: scope.receiver.reference, flows: flows.map(row => ({ id: row.id, title: row.title })),
      positions: positions.map(({ position, available }) => ({ id: position.id, revision: position.revision, lineId: position.lineId,
        title: (scope.receiver.order.payload.kind === "transport" ? scope.receiver.order.payload.cargo.find(row => row.lineId === position.lineId)?.title : undefined) ?? position.lineId,
        quantity: position.quantity, unit: position.unit, available })) });
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SavePickupHandover.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_pickup_handover", command.id ?? command.receiverExecution.orderId, command, async context => {
      const scope = await projectPickupScopeIn(workflow, context, command.receiverExecution, "reserve");
      if (scope.senderEnterpriseId !== enterpriseId) handoverDenied("只能交出本合同企业实际保管的节点货物");
      const previous = command.id ? await workflow.get(context, "pickup_handover", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.operatorEnterpriseId !== enterpriseId || JSON.stringify(previous.receiverExecution) !== JSON.stringify(command.receiverExecution)))
        planConflict("只能编辑原准确接受委托的节点交接草稿");
      this.time(command.occurredAt, scope.receiver.commission!.respondedAt!);
      const value = PickupHandoverSchema.parse({ ...workflow.stamp(context, previous), enterpriseId, operatorEnterpriseId: enterpriseId, orderId: scope.receiver.order.id,
        state: "draft", receiverEnterpriseId: scope.receiver.executorEnterpriseId, receiverLegalName: scope.receiverLegalName, receiverExecution: scope.receiver.reference,
        node: scope.node, lines: command.lines, occurredAt: command.occurredAt, evidence: command.evidence, submittedBy: null, submittedAt: null, submissionOperationId: null,
        decidedBy: null, decidedAt: null, decisionOperationId: null, decisionEvidence: null, receivedAt: null, accepted: [], holdIds: [], movementId: null, destinationPositionIds: [] });
      await this.cargo.validateIn(context, scope, value); await context.store.handovers.save({ kind: "pickup_handover", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_pickup_handover", { kind: "pickup_handover", value });
    });
  }
  submitIn(context: HandoversContext, enterpriseId: string, previous: PickupHandover, command: ReturnType<typeof HandoverAction.parse>) {
    return this.submit(context, enterpriseId, previous, command);
  }
  private async submit(context: HandoversContext, enterpriseId: string, previous: PickupHandover, command: ReturnType<typeof HandoverAction.parse>) {
    const scope = await assertProjectPickupReadIn(this.workflow, context, previous, "reserve"), holdIds = await this.cargo.submitIn(context, scope, previous),
      value: PickupHandover = { ...previous, ...this.workflow.stamp(context, previous), state: "submitted", holdIds, submittedBy: context.access.userId,
        submittedAt: this.workflow.clock().toISOString(), submissionOperationId: command.operationId, evidence: command.evidence };
    await context.store.handovers.save({ kind: "pickup_handover", value }, previous.revision);
    const receipt = this.workflow.result(context, enterpriseId, command.operationId, "submit_pickup_handover", { kind: "pickup_handover", value });
    await this.workflow.event(context, receipt, "pickup_handover_submitted", { kind: "pickup_handover", value }, command.evidence); return receipt;
  }
  async confirmIn(context: HandoversContext, enterpriseId: string, previous: PickupHandover, command: ReturnType<typeof ConfirmPickupHandover.parse>) {
    const scope = await assertProjectPickupReadIn(this.workflow, context, previous, "load"); this.time(command.receivedAt, previous.occurredAt);
    const transfer = await this.cargo.confirmIn(context, scope, previous, command.lines, command.operationId, command.receivedAt, command.evidence),
      value: PickupHandover = { ...previous, ...this.workflow.stamp(context, previous), ...transfer, state: "confirmed", accepted: command.lines,
        receivedAt: command.receivedAt, decidedBy: context.access.userId, decidedAt: this.workflow.clock().toISOString(), decisionOperationId: command.operationId, decisionEvidence: command.evidence };
    await context.store.handovers.save({ kind: "pickup_handover", value }, previous.revision);
    const receipt = this.workflow.result(context, enterpriseId, command.operationId, "confirm_pickup_handover", { kind: "pickup_handover", value });
    await this.workflow.event(context, receipt, "pickup_handover_confirmed", { kind: "pickup_handover", value }, command.evidence); return receipt;
  }
  async releaseIn(context: HandoversContext, previous: PickupHandover, evidence: string) {
    const scope = await assertProjectPickupReadIn(this.workflow, context, previous, "release");
    if (previous.state === "submitted") await this.cargo.releaseIn(context, scope, previous, evidence);
  }
}
