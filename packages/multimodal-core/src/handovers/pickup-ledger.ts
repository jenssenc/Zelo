/** 节点双签只移动原合同/项目数量账；冻结、差异、位置和原收据由调用方同 Native 提交。 */
import { reversePositionCustody } from "../transport-plans/contract-reverse-custody";
import { compare, decimal, exact, subtract } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, positionAvailability, quantity } from "../transport-plans/rules";
import type { ReverseCargoRecord, ReversePosition, ReverseHold } from "../transport-plans/reverse-cargo";
import type { HandoversContext } from "./ports";
import type { PickupHandover } from "./contracts";
import type { HandoverCargoTransactions } from "./ledger";
import { assertPickupHandoverCapacityIn, pickupSourcePositionsIn, pickupSourceScope, type PickupHandoverScope } from "./pickup-context";
const lineAt = (position: ReversePosition, amount = position.quantity) => ({ positionId: position.id, batchId: position.batchId,
  lineId: position.lineId, unit: position.unit, quantity: amount });

export class PickupHandoverCargo {
  constructor(readonly measurements: Pick<HandoverCargoTransactions, "measure">) {}
  async validateIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover) {
    if (new Set(value.lines.map(line => line.positionId)).size !== value.lines.length) planConflict("同次节点交接来源不能重复");
    const facts = await pickupSourcePositionsIn(context, scope);
    for (const line of value.lines) {
      const position = facts.positions.find(row => row.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
        planConflict("节点交出只能使用本次明确范围内未预留冻结的实际保管量");
      this.measurements.measure(position, line.quantity, line.measurement, value.occurredAt);
    }
    await assertPickupHandoverCapacityIn(context, scope, value); return facts;
  }
  async submitIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover) {
    await scope.cargo.lockIn(context, scope.source, value.lines.map(line => line.positionId));
    const facts = await this.validateIn(context, scope, value), changes: ReverseCargoRecord[] = [], holdIds: string[] = [];
    for (const line of value.lines) {
      const position = facts.positions.find(row => row.id === line.positionId)!, hold = scope.cargo.holdIn(context, pickupSourceScope(scope, position.id), position, line.quantity, value.id, "接回节点交出待受托方双签确认");
      holdIds.push(hold.id); changes.push({ kind: "hold", value: hold }, { kind: "position", value: scope.cargo.touchIn(context, scope.source, position) });
    }
    await scope.cargo.saveIn(context, scope.source, changes); return holdIds;
  }
  private async submittedIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover) {
    if (value.state !== "submitted" || !value.submittedBy || !value.submissionOperationId || !value.submittedAt
      || value.holdIds.length !== value.lines.length || new Set(value.holdIds).size !== value.lines.length) planConflict("节点交接缺少原提交与逐行冻结");
    const original = await context.store.handovers.operation(value.submissionOperationId);
    if (original.status !== "recorded" || original.receipt.action !== "submit_pickup_handover" || original.receipt.actorId !== value.submittedBy
      || original.receipt.enterpriseId !== value.operatorEnterpriseId || original.receipt.orderId !== value.orderId || original.receipt.tenantId !== value.tenantId
      || !original.receipt.records.some(ref => ref.kind === "pickup_handover" && ref.id === value.id && ref.revision === value.revision && ref.state === "submitted"))
      planConflict("节点交接缺少同次交出企业原提交收据");
    await scope.cargo.lockIn(context, scope.source, value.lines.map(line => line.positionId));
    const facts = await pickupSourcePositionsIn(context, scope);
    return value.lines.map(line => {
      const position = facts.positions.find(row => row.id === line.positionId), holds = facts.holds.filter(row => value.holdIds.includes(row.id) && row.positionId === line.positionId);
      if (!position || holds.length !== 1 || holds[0].state !== "frozen" || holds[0].sourceId !== value.id || !scope.cargo.belongs(scope.source, holds[0])
        || holds[0].lineId !== position.lineId || holds[0].unit !== position.unit || compare(decimal(holds[0].quantity), decimal(line.quantity)) !== 0
        || compare(decimal(position.quantity), decimal(line.quantity)) < 0) planConflict("原节点待交保管或冻结已变化");
      return { position, line, hold: holds[0] };
    });
  }
  private release(context: HandoversContext, scope: PickupHandoverScope, hold: ReverseHold, evidence: string): ReverseHold {
    return { ...scope.cargo.touchIn(context, scope.source, hold), state: "released", releasedAt: scope.cargo.plans.workflow.clock().toISOString(), releaseEvidence: evidence };
  }
  async releaseIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover, evidence: string) {
    const changes: ReverseCargoRecord[] = [];
    for (const { position, hold } of await this.submittedIn(context, scope, value)) changes.push({ kind: "hold", value: this.release(context, scope, hold, evidence) },
      { kind: "position", value: scope.cargo.touchIn(context, scope.source, position) });
    await scope.cargo.saveIn(context, scope.source, changes);
  }
  async confirmIn(context: HandoversContext, scope: PickupHandoverScope, value: PickupHandover, accepted: PickupHandover["accepted"], operationId: string, occurredAt: string, evidence: string) {
    if (accepted.length !== value.lines.length || new Set(accepted.map(line => line.positionId)).size !== accepted.length) planConflict("节点实收须逐项确认原交出行");
    const submitted = await this.submittedIn(context, scope, value); await assertPickupHandoverCapacityIn(context, scope, value, accepted);
    const changes: ReverseCargoRecord[] = [], from: ReturnType<typeof lineAt>[] = [], to: ReturnType<typeof lineAt>[] = [], holdIds: string[] = [];
    for (const { position, line, hold } of submitted) {
      const actual = accepted.find(row => row.positionId === line.positionId); if (!actual) planConflict("节点实收遗漏原交出行");
      const received = decimal(actual.acceptedQuantity), difference = subtract(decimal(line.quantity), received);
      if (compare(difference, exact(0n)) < 0 || compare(difference, exact(0n)) !== 0 && actual.difference === "none") planConflict("超收须先核来源，短少须保留差异");
      this.measurements.measure(position, actual.acceptedQuantity, actual.measurement, occurredAt);
      if (compare(received, exact(0n)) > 0) {
        const target = scope.cargo.positionIn(context, scope.receiver, position, actual.acceptedQuantity, { kind: "node", node: value.node }, reversePositionCustody(position).sourceFlowId, scope.receiver.flow.id);
        changes.push({ kind: "position", value: target }); from.push(lineAt(position, actual.acceptedQuantity)); to.push(lineAt(target));
        if (line.condition !== "intact" || ["damage", "needs_review"].includes(actual.difference)) {
          const isolated = scope.cargo.holdIn(context, scope.receiver, target, target.quantity, value.id, "节点实收破损或货况待核");
          changes.push({ kind: "hold", value: isolated }); holdIds.push(isolated.id);
        }
      }
      changes.push({ kind: "hold", value: this.release(context, scope, hold, evidence) },
        { kind: "position", value: { ...scope.cargo.touchIn(context, scope.source, position), quantity: quantity(subtract(decimal(position.quantity), received)) } });
      if (compare(difference, exact(0n)) > 0) {
        const shortage = scope.cargo.holdIn(context, pickupSourceScope(scope, position.id), position, quantity(difference), value.id, "节点交接短少待核：" + actual.evidence);
        changes.push({ kind: "hold", value: shortage }); holdIds.push(shortage.id);
      }
    }
    if (!from.length) planConflict("未实收任何货物请拒绝交接，不能生成空保管转移");
    const movement = scope.cargo.movementIn(context, scope.source, { operationId, movementType: "handover", from, to, reversedMovementId: null,
      source: { kind: "handover", id: value.id, revision: value.revision + 1 }, occurredAt, evidence, measurement: null });
    changes.push({ kind: "movement", value: movement }); await scope.cargo.saveIn(context, scope.source, changes);
    return { movementId: movement.id, destinationPositionIds: to.map(line => line.positionId), holdIds };
  }
}
