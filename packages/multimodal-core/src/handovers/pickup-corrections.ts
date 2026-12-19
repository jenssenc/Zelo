/** 节点交接有据更正：原交出方申请、接收方异人确认；同账反向且后继领用后拒绝直改。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, quantity } from "../transport-plans/rules";
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import type { ReverseCargoRecord } from "../transport-plans/reverse-cargo";
import { HandoverAction, type PickupHandover, type HandoversReceipt } from "./contracts";
import { handoverDenied, type HandoversWorkflow } from "./context";
import type { HandoversContext, HandoverEvent } from "./ports";
import { assertPickupHandoverReadIn, pickupSourceScope, type PickupHandoverScope } from "./pickup-context";
import { assertPickupHandoverConfirmationIn, assertPickupHandoverCorrectionRequestIn } from "./pickup-history";
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
export class PickupHandoverCorrections {
  constructor(readonly workflow: HandoversWorkflow) {}
  private async current(context: HandoversContext, enterpriseId: string, id: string, revision: number, sender: boolean) {
    const value = await this.workflow.get(context, "pickup_handover", id); expectPlanRevision(value, revision);
    if (sender ? value.operatorEnterpriseId !== enterpriseId : value.receiverEnterpriseId !== enterpriseId)
      handoverDenied("节点更正须由原交出方申请、原接收方确认或拒绝");
    const scope = await assertPickupHandoverReadIn(this.workflow, context, value);
    return { value, scope };
  }
  private async publish(context: HandoversContext, enterpriseId: string, operationId: string, previous: PickupHandover, value: PickupHandover,
    action: HandoversReceipt["action"], type: HandoverEvent["type"], evidence: string) {
    await context.store.handovers.save({ kind: "pickup_handover", value }, previous.revision);
    const receipt = this.workflow.result(context, enterpriseId, operationId, action, { kind: "pickup_handover", value });
    await this.workflow.event(context, receipt, type, { kind: "pickup_handover", value }, evidence); return receipt;
  }
  request(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "handovers:manage", "request_pickup_handover_reversal", id, command, async context => {
      const { value: previous, scope } = await this.current(context, enterpriseId, id, command.expectedRevision, true);
      if (previous.state !== "confirmed") planConflict("只能对原已确认节点交接申请更正");
      const facts = await scope.cargo.factsIn(context, scope.source); await assertPickupHandoverConfirmationIn(context, previous, facts.movements);
      const now = workflow.clock().toISOString(), value: PickupHandover = { ...previous, ...workflow.stamp(context, previous), state: "correction_requested",
        correction: { requestedRevision: previous.revision + 1, requestedBy: context.access.userId, requestedAt: now, requestOperationId: command.operationId,
          requestEvidence: command.evidence, decision: "requested", decidedBy: null, decidedAt: null, decisionOperationId: null, decisionEvidence: null, movementId: null } };
      if (Date.parse(now) < Date.parse(previous.receivedAt!)) planConflict("更正申请不能早于原实际接收");
      return this.publish(context, enterpriseId, command.operationId, previous, value, "request_pickup_handover_reversal", "pickup_handover_correction_requested", command.evidence);
    });
  }
  end(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, reject: boolean) {
    const command = HandoverAction.parse(input), workflow = this.workflow, action = reject ? "reject_pickup_handover_reversal" : "withdraw_pickup_handover_reversal";
    return workflow.change(principal, enterpriseId, reject ? "handovers:confirm" : "handovers:manage", action, id, command, async context => {
      const { value: previous } = await this.current(context, enterpriseId, id, command.expectedRevision, !reject);
      if (previous.state !== "correction_requested") planConflict("原节点交接没有待确认更正");
      const correction = await assertPickupHandoverCorrectionRequestIn(context, previous);
      if (reject && correction.requestedBy === context.access.userId) handoverDenied("节点更正须由接收方另一实际办理人答复");
      const value: PickupHandover = { ...previous, ...workflow.stamp(context, previous), state: "confirmed",
        correction: { ...correction, decision: reject ? "rejected" : "withdrawn", decidedBy: context.access.userId,
          decidedAt: workflow.clock().toISOString(), decisionOperationId: command.operationId, decisionEvidence: command.evidence } };
      return this.publish(context, enterpriseId, command.operationId, previous, value, action,
        reject ? "pickup_handover_correction_rejected" : "pickup_handover_correction_withdrawn", command.evidence);
    });
  }
  reverse(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = HandoverAction.parse(input), workflow = this.workflow;
    return workflow.change(principal, enterpriseId, "handovers:confirm", "reverse_pickup_handover", id, command, async context => {
      const { value: previous, scope } = await this.current(context, enterpriseId, id, command.expectedRevision, false);
      if (previous.state !== "correction_requested") planConflict("须先由原交出方提出节点更正");
      const correction = await assertPickupHandoverCorrectionRequestIn(context, previous);
      if (correction.requestedBy === context.access.userId) handoverDenied("节点更正须由接收方另一实际办理人确认");
      const now = workflow.clock().toISOString(); if (Date.parse(now) < Date.parse(correction.requestedAt)) planConflict("更正确认不能早于原申请");
      const movementId = await this.reverseIn(context, scope, previous, command.operationId, now, command.evidence),
        value: PickupHandover = { ...previous, ...workflow.stamp(context, previous), state: "reversed",
          correction: { ...correction, decision: "reversed", decidedBy: context.access.userId, decidedAt: now,
            decisionOperationId: command.operationId, decisionEvidence: command.evidence, movementId } };
      return this.publish(context, enterpriseId, command.operationId, previous, value, "reverse_pickup_handover", "pickup_handover_reversed", command.evidence);
    });
  }
  private async reverseIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover, operationId: string, occurredAt: string, evidence: string) {
    const before = await scope.cargo.factsIn(context, scope.source), original = await assertPickupHandoverConfirmationIn(context, value, before.movements);
    await scope.cargo.lockIn(context, scope.source, [...value.lines, ...original.to].map(line => line.positionId));
    const facts = await scope.cargo.factsIn(context, scope.source), movement = facts.movements.find(row => row.id === original.id);
    if (!movement || !same(movement, original) || facts.movements.some(row => row.reversedMovementId === original.id)) planConflict("节点原实收移动已变化或已更正");
    await scope.cargo.lineageIn(context, "retainedPickupId" in scope.source ? scope.receiver : scope.source, facts);
    const changes: ReverseCargoRecord[] = [];
    for (const line of movement.to) {
      const position = facts.positions.find(row => row.id === line.positionId), custody = position && reversePositionCustody(position);
      if (!position || position.location.kind !== "node" || !same(position.location.node, value.node)
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit || compare(decimal(position.quantity), decimal(line.quantity)) !== 0
        || custody?.receivingFlowId !== scope.receiver.flow.id || custody.receivingCommissionId !== scope.receiver.commission?.id
        || facts.reservations.some(row => row.positionId === position.id && row.state !== "released")
        || facts.movements.some(row => row.id !== movement.id && row.from.some(part => part.positionId === position.id))
        || facts.holds.some(row => row.positionId === position.id && row.state === "frozen" && row.sourceId !== value.id))
        planConflict("节点实收已有下游领用、数量移动或其他隔离，不能直接更正");
      scope.cargo.owns(scope.receiver, position);
      changes.push({ kind: "position", value: { ...scope.cargo.touchIn(context, scope.receiver, position), quantity: "0" } });
    }
    for (const line of movement.from) {
      const position = facts.positions.find(row => row.id === line.positionId), custody = position && reversePositionCustody(position);
      if (!position || position.location.kind !== "node" || !same(position.location.node, value.node)
        || position.batchId !== line.batchId || position.lineId !== line.lineId || position.unit !== line.unit
        || !custody || (!scope.pending && (custody.sourceFlowId !== null || custody.receivingFlowId !== null || custody.receivingCommissionId !== null)))
        planConflict("原节点交出位置或保管依据不符");
      scope.cargo.owns(pickupSourceScope(scope, position.id), position);
      changes.push({ kind: "position", value: { ...scope.cargo.touchIn(context, scope.source, position), quantity: quantity(add(decimal(position.quantity), decimal(line.quantity))) } });
    }
    for (const hold of facts.holds.filter(row => row.sourceId === value.id && row.state === "frozen")) {
      const position = facts.positions.find(row => row.id === hold.positionId);
      if (!value.holdIds.includes(hold.id) || !position || !scope.cargo.belongs(scope.source, hold)
        || hold.lineId !== position.lineId || hold.unit !== position.unit || ![...value.lines, ...movement.to].some(row => row.positionId === hold.positionId))
        planConflict("节点更正不能释放其他来源的冻结");
      changes.push({ kind: "hold", value: { ...scope.cargo.touchIn(context, scope.source, hold), state: "released", releasedAt: occurredAt, releaseEvidence: evidence } });
    }
    const reversed = scope.cargo.movementIn(context, scope.source, { operationId, movementType: "handover", from: movement.to, to: movement.from,
      reversedMovementId: movement.id, source: { kind: "handover", id: value.id, revision: value.revision + 1 }, occurredAt, evidence, measurement: null });
    changes.push({ kind: "movement", value: reversed }); await scope.cargo.saveIn(context, scope.source, changes); return reversed.id;
  }
}
