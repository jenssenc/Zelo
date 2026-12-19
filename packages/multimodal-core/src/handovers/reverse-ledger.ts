/** 逆向上下段参加原双签交接事务；仅写原合同或项目的位置、冻结和移动，不创建交接或操作账。 */
import { add, compare, decimal, exact, subtract } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, positionAvailability, quantity } from "../transport-plans/rules";
import { ReverseTransferSnapshot } from "../transport-plans/reverse-execution-contracts";
import type { ReverseCargoLedger, ReverseCargoRecord, ReverseHold, ReversePosition } from "../transport-plans/reverse-cargo";
import type { ReverseExecutionScope } from "../transport-plans/reverse-execution-scope";
import { HandoverSchema, type Handover, type HandoverAcceptedLine } from "./contracts";
import type { HandoversWorkflow } from "./context";
import type { HandoversContext } from "./ports";
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";

const ReverseHandoverSchema = HandoverSchema.extend({ reverseTransfer: ReverseTransferSnapshot }).strict();
type ReverseHandover = ReturnType<typeof ReverseHandoverSchema.parse>;
interface TransferScopes { handover: ReverseHandover; source: ReverseExecutionScope; receiver: ReverseExecutionScope }
const lineAt = (position: ReversePosition, amount = position.quantity) => ({ positionId: position.id, batchId: position.batchId,
  lineId: position.lineId, unit: position.unit, quantity: amount });
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const sameNode = (left: { id: string; version: number }, right: { id: string; version: number }) => left.id === right.id && left.version === right.version;

export class ReverseHandoverCargoTransactions {
  constructor(readonly workflow: HandoversWorkflow,
    readonly measure: (position: Pick<ReversePosition, "unit">, amount: string, measurement: HandoverAcceptedLine["measurement"], occurredAt: string) => void) {}
  private execution() { return this.workflow.reverses().reverseExecution; }
  private async scopes(context: HandoversContext, input: Handover, stage: "submit" | "confirm" | "restore"): Promise<TransferScopes> {
    this.workflow.context(context.principal, context);
    const handover = ReverseHandoverSchema.parse(input), route = handover.reverseTransfer;
    if (context.access.supervisionRead || handover.projectTransfer || handover.tenantId !== context.access.tenantId || handover.receiverCommissionId !== (route.receiver.commission?.id ?? null)
      || route.sourceEnterpriseId !== handover.operatorEnterpriseId || route.receiverEnterpriseId !== handover.receiverEnterpriseId
      || route.source.orderId !== route.receiver.orderId || route.source.projectId !== route.receiver.projectId
      || route.source.pickupId !== route.receiver.pickupId || route.source.sourceHash !== route.receiver.sourceHash)
      planConflict("逆向交接须沿同次原接回、同合同、同确认计划及真实办理企业");
    const source = await this.execution().scopeIn(context, handover.operatorEnterpriseId, route.source, "progress"),
      receiver = await this.execution().scopeIn(context, handover.receiverEnterpriseId, route.receiver, stage === "submit" ? "reserve" : stage === "confirm" ? "load" : "progress"),
      bill = await context.store.waybills.get("waybill", handover.waybillId);
    if (handover.orderId !== source.order.id || handover.enterpriseId !== source.order.enterpriseId || source.order.id !== receiver.order.id
      || source.flow.id === receiver.flow.id || !receiver.flow.sources.some(value => value.flowId === source.flow.id)
      || !sameNode(handover.node, source.segment.to) || !sameNode(handover.node, receiver.segment.from)
      || !bill || bill.tenantId !== handover.tenantId || bill.orderId !== handover.orderId || bill.operatorEnterpriseId !== handover.operatorEnterpriseId
      || !same(bill.reverseExecution, route.source) || (stage === "restore" ? !["arrived", "completed"].includes(bill.state) : bill.state !== "arrived"))
      planConflict("逆向交接原运单、上下段来源或真实节点不符");
    await this.execution().assertTransferIn(context, source, receiver, handover.waybillId, handover.lines);
    return { handover, source, receiver };
  }
  private position(scope: TransferScopes, positions: readonly ReversePosition[], id: string) {
    const value = positions.find(position => position.id === id);
    if (!value || value.location.kind !== "waybill" || value.location.waybillId !== scope.handover.waybillId || value.location.phase !== "arrived")
      planConflict("逆向交出量须来自本次原运单实际到达保管");
    this.execution().owns(scope.source, value);
    if (("projectId" in value || value.reverseCustody) && reversePositionCustody(value).sourceFlowId !== scope.source.flow.id)
      planConflict("逆向交出批次不属于该原运输段");
    return value;
  }
  private released(context: HandoversContext, scope: TransferScopes, hold: ReverseHold, evidence: string): ReverseHold {
    return { ...this.execution().touchIn(context, scope.source, hold), state: "released", releasedAt: this.workflow.clock().toISOString(), releaseEvidence: evidence };
  }
  private async receiverCargo(context: HandoversContext, scope: TransferScopes, accepted?: readonly HandoverAcceptedLine[]) {
    const facts = await this.execution().factsIn(context, scope.source), totals = new Map<string, ReturnType<typeof decimal>>(),
      sourceTotals = new Map<string, ReturnType<typeof decimal>>(), commissionTotals = new Map<string, ReturnType<typeof decimal>>();
    const count = (value: Handover, lines: readonly { positionId: string; quantity: string }[]) => {
      for (const line of lines) {
        const position = facts.positions.find(position => position.id === line.positionId);
        if (!position || !this.execution().belongs(scope.source, position)) planConflict("逆向累计交接缺少本合同原货物行");
        const key = `${position.lineId}:${position.unit}`;
        totals.set(key, add(totals.get(key) ?? exact(0n), decimal(line.quantity)));
        if (value.receiverCommissionId === scope.receiver.commission?.id) commissionTotals.set(key, add(commissionTotals.get(key) ?? exact(0n), decimal(line.quantity)));
        if (value.reverseTransfer?.source.flowId === scope.source.flow.id) sourceTotals.set(key, add(sourceTotals.get(key) ?? exact(0n), decimal(line.quantity)));
      }
    };
    for (const other of await context.store.handovers.records(scope.handover.orderId, "handover")) {
      const target = other.reverseTransfer?.receiver;
      if (other.id === scope.handover.id || !target || target.planId !== scope.receiver.plan.id || target.planVersion !== scope.receiver.plan.version
        || target.pickupId !== scope.receiver.reference.pickupId || target.sourceHash !== scope.receiver.reference.sourceHash || target.flowId !== scope.receiver.flow.id) continue;
      if (other.state === "submitted") count(other, other.lines);
      else if (["confirmed", "correction_requested"].includes(other.state)) count(other, other.accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })));
    }
    count(scope.handover, accepted ? accepted.map(line => ({ positionId: line.positionId, quantity: line.acceptedQuantity })) : scope.handover.lines);
    if (scope.receiver.commission) for (const [key, amount] of commissionTotals) {
      const line = scope.receiver.commission.cargo.find(line => `${line.lineId}:${line.unit}` === key);
      if (!line || compare(amount, decimal(line.quantity)) > 0) planConflict("逆向本方累计接收超过原委托明确接受量");
    }
    const original = scope.receiver.flow.sources.find(source => source.flowId === scope.source.flow.id)!;
    for (const [key, amount] of totals) {
      const line = scope.receiver.flow.cargo.find(line => `${line.lineId}:${line.unit}` === key);
      if (!line || compare(amount, decimal(line.quantity)) > 0) planConflict("逆向下段累计实收和待收超过原确认批次量");
    }
    for (const [key, amount] of sourceTotals) {
      const line = original.cargo.find(line => `${line.lineId}:${line.unit}` === key);
      if (!line || compare(amount, decimal(line.quantity)) > 0) planConflict("逆向从该上段累计交接超过原拆分或合并分配");
    }
  }
  private submitted(scope: TransferScopes, facts: Awaited<ReturnType<ReverseCargoLedger["factsIn"]>>) {
    const handover = scope.handover;
    if (handover.state !== "submitted" || !handover.submittedBy || !handover.submittedAt || handover.holdIds.length !== handover.lines.length
      || new Set(handover.holdIds).size !== handover.holdIds.length || new Set(handover.lines.map(line => line.positionId)).size !== handover.lines.length)
      planConflict("原逆向交接尚未提交或冻结关系不完整");
    return handover.lines.map(line => {
      const position = this.position(scope, facts.positions, line.positionId), holds = facts.holds.filter(hold => handover.holdIds.includes(hold.id) && hold.positionId === position.id);
      if (holds.length !== 1 || holds[0].state !== "frozen" || holds[0].sourceId !== handover.id || holds[0].lineId !== position.lineId || holds[0].unit !== position.unit
        || !this.execution().belongs(scope.source, holds[0]) || compare(decimal(holds[0].quantity), decimal(line.quantity)) !== 0)
        planConflict("逆向原待确认冻结与本次货物不符");
      return { line, position, hold: holds[0] };
    });
  }
  async submitIn(context: HandoversContext, input: Handover) {
    const scope = await this.scopes(context, input, "submit"), handover = scope.handover;
    if (handover.state !== "draft" || new Set(handover.lines.map(line => line.positionId)).size !== handover.lines.length) planConflict("只能提交原互不重复的逆向交接草稿");
    await this.execution().lockIn(context, scope.source, handover.lines.map(line => line.positionId));
    const facts = await this.execution().factsIn(context, scope.source), related = await this.execution().lineageIn(context, scope.source, facts),
      changes: ReverseCargoRecord[] = [], holdIds: string[] = [];
    await this.receiverCargo(context, scope);
    for (const line of handover.lines) {
      const position = this.position(scope, facts.positions, line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!related.has(position.id) || compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
        planConflict("逆向交出量缺少本次原装载后继或超过尚可交接量");
      this.measure(position, line.quantity, line.measurement, handover.occurredAt);
      const hold = this.execution().holdIn(context, scope.source, position, line.quantity, handover.id, "原逆向交接已提交，待实际接收方确认");
      holdIds.push(hold.id); changes.push({ kind: "hold", value: hold }, { kind: "position", value: this.execution().touchIn(context, scope.source, position) });
    }
    await this.execution().saveIn(context, scope.source, changes); return holdIds;
  }
  async releaseSubmittedIn(context: HandoversContext, input: Handover, evidence: string) {
    const scope = await this.scopes(context, input, "restore");
    await this.execution().lockIn(context, scope.source, input.lines.map(line => line.positionId));
    const facts = await this.execution().factsIn(context, scope.source), changes: ReverseCargoRecord[] = [];
    for (const { position, hold } of this.submitted(scope, facts)) changes.push({ kind: "hold", value: this.released(context, scope, hold, evidence) },
      { kind: "position", value: this.execution().touchIn(context, scope.source, position) });
    await this.execution().saveIn(context, scope.source, changes);
  }
  async confirmIn(context: HandoversContext, input: Handover, accepted: HandoverAcceptedLine[], operationId: string, occurredAt: string, evidence: string) {
    const scope = await this.scopes(context, input, "confirm"), handover = scope.handover;
    if (accepted.length !== handover.lines.length || new Set(accepted.map(line => line.positionId)).size !== accepted.length
      || !Number.isFinite(Date.parse(occurredAt)) || Date.parse(occurredAt) > this.workflow.clock().getTime()) planConflict("逆向实收须逐项确认原交出量及真实发生时间");
    await this.execution().lockIn(context, scope.source, handover.lines.map(line => line.positionId));
    const facts = await this.execution().factsIn(context, scope.source), changes: ReverseCargoRecord[] = [], from: ReturnType<typeof lineAt>[] = [], to: ReturnType<typeof lineAt>[] = [], holdIds: string[] = [];
    await this.receiverCargo(context, scope, accepted);
    for (const { line, position, hold } of this.submitted(scope, facts)) {
      const actual = accepted.find(value => value.positionId === line.positionId);
      if (!actual) planConflict("逆向实收不能遗漏原交出行");
      const received = decimal(actual.acceptedQuantity), difference = subtract(decimal(line.quantity), received);
      if (compare(difference, exact(0n)) < 0 || compare(difference, exact(0n)) !== 0 && actual.difference === "none") planConflict("逆向超收须核实来源，短少须保留差异依据");
      this.measure(position, actual.acceptedQuantity, actual.measurement, occurredAt);
      if (compare(received, exact(0n)) > 0) {
        const target = this.execution().positionIn(context, scope.receiver, position, actual.acceptedQuantity, { kind: "node", node: handover.node }, scope.source.flow.id, scope.receiver.flow.id);
        changes.push({ kind: "position", value: target }); from.push(lineAt(position, actual.acceptedQuantity)); to.push(lineAt(target));
        if (line.condition !== "intact" || ["damage", "needs_review"].includes(actual.difference)) {
          const quality = this.execution().holdIn(context, scope.receiver, target, target.quantity, handover.id, "原逆向实收破损或货况待核，仅逻辑隔离");
          changes.push({ kind: "hold", value: quality }); holdIds.push(quality.id);
        }
      }
      changes.push({ kind: "hold", value: this.released(context, scope, hold, evidence) },
        { kind: "position", value: { ...this.execution().touchIn(context, scope.source, position), quantity: quantity(subtract(decimal(position.quantity), received)) } });
      if (compare(difference, exact(0n)) > 0) {
        const shortage = this.execution().holdIn(context, scope.source, position, quantity(difference), handover.id, `原逆向交接差异待处置：${actual.difference}；${actual.evidence}`);
        changes.push({ kind: "hold", value: shortage }); holdIds.push(shortage.id);
      }
    }
    const movement = this.execution().movementIn(context, scope.source, { operationId, movementType: "handover", from, to, reversedMovementId: null,
      source: { kind: "handover", id: handover.id, revision: handover.revision + 1 }, occurredAt, evidence, measurement: null });
    changes.push({ kind: "movement", value: movement }); await this.execution().saveIn(context, scope.source, changes);
    return { movementId: movement.id, destinationPositionIds: to.map(line => line.positionId), holdIds };
  }
  async reverseIn(context: HandoversContext, input: Handover, operationId: string, evidence: string) {
    const scope = await this.scopes(context, input, "restore"), handover = scope.handover, before = await this.execution().factsIn(context, scope.source),
      original = before.movements.find(movement => movement.id === handover.movementId);
    if (handover.state !== "correction_requested" || !original) planConflict("逆向更正须沿原已申请交接及实际移动");
    await this.execution().lockIn(context, scope.source, [...original.from, ...original.to].map(line => line.positionId));
    const facts = await this.execution().factsIn(context, scope.source), movement = facts.movements.find(value => value.id === original.id),
      receipt = await context.store.handovers.operation(original.operationId), saved = await context.store.handovers.version("handover", handover.id, original.source.revision);
    if (!movement || !same(movement, original) || movement.movementType !== "handover" || movement.reversedMovementId || movement.source.kind !== "handover"
      || movement.source.id !== handover.id || facts.movements.some(value => value.reversedMovementId === movement.id)
      || receipt.status !== "recorded" || receipt.receipt.tenantId !== handover.tenantId || receipt.receipt.orderId !== handover.orderId
      || receipt.receipt.action !== "confirm_handover" || !receipt.receipt.records.some(value => value.kind === "handover" && value.id === handover.id && value.revision === movement.source.revision && value.state === "confirmed")
      || !saved || saved.state !== "confirmed" || saved.movementId !== movement.id || !same(saved.reverseTransfer, handover.reverseTransfer) || !same(saved.accepted, handover.accepted)
      || !same(saved.destinationPositionIds, handover.destinationPositionIds) || movement.to.length !== handover.destinationPositionIds.length
      || movement.to.some(line => !handover.destinationPositionIds.includes(line.positionId))) planConflict("原逆向交接缺少同次确认收据、准确历史或已被更正");
    const changes: ReverseCargoRecord[] = [];
    for (const destination of movement.to) {
      const position = facts.positions.find(value => value.id === destination.positionId);
      if (!position || position.location.kind !== "node" || !sameNode(position.location.node, handover.node) || compare(decimal(position.quantity), decimal(destination.quantity)) !== 0
        || ("projectId" in position || position.reverseCustody) && reversePositionCustody(position).receivingFlowId !== scope.receiver.flow.id
        || facts.reservations.some(value => value.positionId === position.id && value.state !== "released")
        || facts.movements.some(value => value.id !== movement.id && value.from.some(line => line.positionId === position.id))
        || facts.holds.some(value => value.positionId === position.id && value.state === "frozen" && value.sourceId !== handover.id)) planConflict("逆向实收已有下游领用、作业来源或其他隔离，不能直接更正原交接");
      this.execution().owns(scope.receiver, position);
      changes.push({ kind: "position", value: { ...this.execution().touchIn(context, scope.receiver, position), quantity: "0" } });
    }
    for (const source of movement.from) {
      const position = this.position(scope, facts.positions, source.positionId);
      changes.push({ kind: "position", value: { ...this.execution().touchIn(context, scope.source, position), quantity: quantity(add(decimal(position.quantity), decimal(source.quantity))) } });
    }
    for (const hold of facts.holds.filter(value => value.sourceId === handover.id && value.state === "frozen")) changes.push({ kind: "hold", value: this.released(context, scope, hold, evidence) });
    const reverse = this.execution().movementIn(context, scope.source, { operationId, movementType: "handover", from: movement.to, to: movement.from,
      reversedMovementId: movement.id, source: { kind: "handover", id: handover.id, revision: handover.revision + 1 }, occurredAt: this.workflow.clock().toISOString(), evidence, measurement: null });
    changes.push({ kind: "movement", value: reverse }); await this.execution().saveIn(context, scope.source, changes); return reverse.id;
  }
}
