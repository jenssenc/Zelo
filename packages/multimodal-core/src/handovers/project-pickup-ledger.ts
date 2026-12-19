/** 节点双签只移动原合同/项目数量账；冻结、差异、位置和原收据由调用方同 Native 提交。 */
import { compare, decimal, exact, subtract } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, positionAvailability, quantity } from "../transport-plans/rules";
import type { ProjectPlanRecord, ProjectPosition, ProjectHold } from "../transport-plans/project-contracts";
import type { HandoversContext } from "./ports";
import type { PickupHandover } from "./contracts";
import type { HandoverCargoTransactions } from "./ledger";
import { assertProjectPickupCapacityIn, projectPickupFactsIn, projectPickupPosition, type ProjectPickupScope } from "./project-pickup-context";
const lineAt = (position: ProjectPosition, amount = position.quantity) => ({ positionId: position.id, batchId: position.batchId,
  lineId: position.lineId, unit: position.unit, quantity: amount });

export class ProjectPickupCargo {
  constructor(readonly measurements: Pick<HandoverCargoTransactions, "measure">) {}
  private async facts(context: HandoversContext, scope: ProjectPickupScope) {
    const facts = await projectPickupFactsIn(context, scope);
    for (const position of facts.positions.filter(row => projectPickupPosition(scope, row))) if (facts.reservations.some(row => row.positionId === position.id && row.reverseExecution)
      || facts.movements.some(row => ["reverse_delivery", "return"].includes(row.movementType) && row.to.some(line => line.positionId === position.id)))
      planConflict("原逆向接回货物须沿原接回节点交接，不得转成正向首段交出");
    return { ...facts, positions: facts.positions.filter(row => projectPickupPosition(scope, row)) };
  }
  private touch<T extends ProjectPosition | ProjectHold>(context: HandoversContext, scope: ProjectPickupScope, value: T): T {
    return { ...value, ...scope.projects.workflow.stamp(context, scope.receiver.project.id, value) };
  }
  private hold(context: HandoversContext, scope: ProjectPickupScope, position: ProjectPosition, amount: string, sourceId: string, reason: string): ProjectHold {
    return { ...scope.projects.workflow.stamp(context, scope.receiver.project.id), state: "frozen", contractId: position.contractId,
      responsibleEnterpriseId: position.custodianEnterpriseId, positionId: position.id, lineId: position.lineId, unit: position.unit,
      quantity: amount, sourceId, reason, releasedAt: null, releaseEvidence: null };
  }
  private async save(context: HandoversContext, scope: ProjectPickupScope, changes: ProjectPlanRecord[]) {
    for (const change of changes) await context.store.transportPlans.projects.save(change, change.value.revision - 1);
    await projectPickupFactsIn(context, scope);
  }
  async validateIn(context: HandoversContext, scope: ProjectPickupScope, value: PickupHandover) {
    if (new Set(value.lines.map(line => line.positionId)).size !== value.lines.length) planConflict("同次节点交接来源不能重复");
    const facts = await this.facts(context, scope);
    for (const line of value.lines) {
      const position = facts.positions.find(row => row.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0)
        planConflict("节点交出只能使用本次明确范围内未预留冻结的实际保管量");
      this.measurements.measure(position, line.quantity, line.measurement, value.occurredAt);
    }
    await assertProjectPickupCapacityIn(context, scope, value); return facts;
  }
  async submitIn(context: HandoversContext, scope: ProjectPickupScope, value: PickupHandover) {
    await context.store.transportPlans.projects.lockPositions( value.lines.map(line => line.positionId));
    const facts = await this.validateIn(context, scope, value), changes: ProjectPlanRecord[] = [], holdIds: string[] = [];
    for (const line of value.lines) {
      const position = facts.positions.find(row => row.id === line.positionId)!, hold = this.hold(context, scope, position, line.quantity, value.id, "项目节点交出待受托方双签确认");
      holdIds.push(hold.id); changes.push({ kind: "hold", value: hold }, { kind: "position", value: this.touch(context, scope, position) });
    }
    await this.save(context, scope, changes); return holdIds;
  }
  private async submittedIn(context: HandoversContext, scope: ProjectPickupScope, value: PickupHandover) {
    if (value.state !== "submitted" || !value.submittedBy || !value.submissionOperationId || !value.submittedAt
      || value.holdIds.length !== value.lines.length || new Set(value.holdIds).size !== value.lines.length) planConflict("节点交接缺少原提交与逐行冻结");
    const original = await context.store.handovers.operation(value.submissionOperationId);
    if (original.status !== "recorded" || original.receipt.action !== "submit_pickup_handover" || original.receipt.actorId !== value.submittedBy
      || original.receipt.enterpriseId !== value.operatorEnterpriseId || original.receipt.orderId !== value.orderId || original.receipt.tenantId !== value.tenantId
      || !original.receipt.records.some(ref => ref.kind === "pickup_handover" && ref.id === value.id && ref.revision === value.revision && ref.state === "submitted"))
      planConflict("节点交接缺少同次交出企业原提交收据");
    await context.store.transportPlans.projects.lockPositions( value.lines.map(line => line.positionId));
    const facts = await this.facts(context, scope);
    return value.lines.map(line => {
      const position = facts.positions.find(row => row.id === line.positionId), holds = facts.holds.filter(row => value.holdIds.includes(row.id) && row.positionId === line.positionId);
      if (!position || holds.length !== 1 || holds[0].state !== "frozen" || holds[0].sourceId !== value.id || (holds[0].projectId !== scope.receiver.project.id || holds[0].contractId !== scope.receiver.order.id || holds[0].responsibleEnterpriseId !== scope.senderEnterpriseId)
        || holds[0].lineId !== position.lineId || holds[0].unit !== position.unit || compare(decimal(holds[0].quantity), decimal(line.quantity)) !== 0
        || compare(decimal(position.quantity), decimal(line.quantity)) < 0) planConflict("原节点待交保管或冻结已变化");
      return { position, line, hold: holds[0] };
    });
  }
  private release(context: HandoversContext, scope: ProjectPickupScope, hold: ProjectHold, evidence: string): ProjectHold {
    return { ...this.touch(context, scope, hold), state: "released", releasedAt: scope.projects.workflow.clock().toISOString(), releaseEvidence: evidence };
  }
  async releaseIn(context: HandoversContext, scope: ProjectPickupScope, value: PickupHandover, evidence: string) {
    const changes: ProjectPlanRecord[] = [];
    for (const { position, hold } of await this.submittedIn(context, scope, value)) changes.push({ kind: "hold", value: this.release(context, scope, hold, evidence) },
      { kind: "position", value: this.touch(context, scope, position) });
    await this.save(context, scope, changes);
  }
  async confirmIn(context: HandoversContext, scope: ProjectPickupScope, value: PickupHandover, accepted: PickupHandover["accepted"], operationId: string, occurredAt: string, evidence: string) {
    if (accepted.length !== value.lines.length || new Set(accepted.map(line => line.positionId)).size !== accepted.length) planConflict("节点实收须逐项确认原交出行");
    const submitted = await this.submittedIn(context, scope, value); await assertProjectPickupCapacityIn(context, scope, value, accepted);
    const changes: ProjectPlanRecord[] = [], from: ReturnType<typeof lineAt>[] = [], to: ReturnType<typeof lineAt>[] = [], holdIds: string[] = [];
    for (const { position, line, hold } of submitted) {
      const actual = accepted.find(row => row.positionId === line.positionId); if (!actual) planConflict("节点实收遗漏原交出行");
      const received = decimal(actual.acceptedQuantity), difference = subtract(decimal(line.quantity), received);
      if (compare(difference, exact(0n)) < 0 || compare(difference, exact(0n)) !== 0 && actual.difference === "none") planConflict("超收须先核来源，短少须保留差异");
      this.measurements.measure(position, actual.acceptedQuantity, actual.measurement, occurredAt);
      if (compare(received, exact(0n)) > 0) {
        const target: ProjectPosition = { ...scope.projects.workflow.stamp(context, scope.receiver.project.id), state: "recorded",
          batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: actual.acceptedQuantity, contractId: position.contractId,
          custodianEnterpriseId: scope.receiver.executorEnterpriseId, location: { kind: "node", node: value.node }, sourceFlowId: position.sourceFlowId,
          receivingFlowId: scope.receiver.flow.id, receivingCommissionId: scope.receiver.commission!.id };
        changes.push({ kind: "position", value: target }); from.push(lineAt(position, actual.acceptedQuantity)); to.push(lineAt(target));
        if (line.condition !== "intact" || ["damage", "needs_review"].includes(actual.difference)) {
          const isolated = this.hold(context, scope, target, target.quantity, value.id, "节点实收破损或货况待核");
          changes.push({ kind: "hold", value: isolated }); holdIds.push(isolated.id);
        }
      }
      changes.push({ kind: "hold", value: this.release(context, scope, hold, evidence) },
        { kind: "position", value: { ...this.touch(context, scope, position), quantity: quantity(subtract(decimal(position.quantity), received)) } });
      if (compare(difference, exact(0n)) > 0) {
        const shortage = this.hold(context, scope, position, quantity(difference), value.id, "节点交接短少待核：" + actual.evidence);
        changes.push({ kind: "hold", value: shortage }); holdIds.push(shortage.id);
      }
    }
    if (!from.length) planConflict("未实收任何货物请拒绝交接，不能生成空保管转移");
    const movement: import("../transport-plans/project-contracts").ProjectMovement = { ...scope.projects.workflow.stamp(context, scope.receiver.project.id),
      state: "recorded", contractId: scope.receiver.order.id, actorEnterpriseId: scope.receiver.executorEnterpriseId, operationId, movementType: "handover", from, to, reversedMovementId: null,
      source: { kind: "handover", id: value.id, revision: value.revision + 1 }, occurredAt, evidence, measurement: null };
    changes.push({ kind: "movement", value: movement }); await this.save(context, scope, changes);
    return { movementId: movement.id, destinationPositionIds: to.map(line => line.positionId), holdIds };
  }
}
