/** 交接只写原MM06数量位置/移动/冻结记录；提交冻结、确认转移、反向更正在调用方同一原事务中完成。 */
import { randomUUID } from "node:crypto";
import { add, compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { CargoHold, CargoMovement, CargoPosition, PlanRecord } from "../transport-plans/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { cargoBalances, planConflict, positive, positionAvailability, quantity, validateMeasurement } from "../transport-plans/rules";
import type { Handover, HandoverAcceptedLine, Quality } from "./contracts";
import type { HandoversContext } from "./ports";
import type { HandoversWorkflow } from "./context";
import { ProjectTransferHandoverSchema } from "../transport-plans/project-handover-contracts";
import { ReverseHandoverCargoTransactions } from "./reverse-ledger";
import { inspectProjectCargoIn } from "./project-quality/ledger";
import { assertManifestLine, isWholeBoxLine } from "./whole-box-transfer";

export class HandoverCargoTransactions {
  private readonly reverse: ReverseHandoverCargoTransactions;
  constructor(readonly workflow: HandoversWorkflow) { this.reverse = new ReverseHandoverCargoTransactions(workflow, this.measure.bind(this)); }
  private stamp(context: HandoversContext, order: Order, previous?: CargoPosition | CargoHold) {
    return { ...this.workflow.stamp(context, previous), enterpriseId: order.enterpriseId, orderId: order.id };
  }
  async facts(context: HandoversContext, order: Order) {
    const repository = context.store.transportPlans, positions = await repository.records(order.id, "position"), holds = await repository.records(order.id, "hold"),
      reservations = await repository.records(order.id, "reservation"), movements = await repository.records(order.id, "movement");
    cargoBalances(order, positions, movements, reservations, holds); return { positions, holds, reservations, movements };
  }
  private async save(context: HandoversContext, order: Order, changes: PlanRecord[]) {
    for (const change of changes) await context.store.transportPlans.save(change, change.value.revision - 1);
    await this.facts(context, order);
  }
  private hold(context: HandoversContext, order: Order, position: CargoPosition, amount: string, sourceId: string, reason: string): CargoHold {
    positive(amount, position.unit);
    return { ...this.stamp(context, order), state: "frozen", positionId: position.id, lineId: position.lineId, unit: position.unit,
      quantity: amount, sourceId, reason, releasedAt: null, releaseEvidence: null };
  }
  private released(context: HandoversContext, order: Order, hold: CargoHold, evidence: string): CargoHold {
    return { ...hold, ...this.stamp(context, order, hold), state: "released", releasedAt: this.workflow.clock().toISOString(), releaseEvidence: evidence };
  }
  measure(position: Pick<CargoPosition, "unit">, amount: string, measurement: HandoverAcceptedLine["measurement"], occurredAt: string) {
    validateMeasurement(measurement, occurredAt, this.workflow.clock());
    if (Date.parse(measurement.measuredAt) > Date.parse(occurredAt)) planConflict("交接计量时间不能晚于所确认实际交接时间");
    if (["tonne", "kg"].includes(position.unit) && (measurement.net === null || compare(multiply(decimal(amount), exact(position.unit === "tonne" ? 1000n : 1n)),
      multiply(decimal(measurement.net), exact(measurement.weightUnit === "tonne" ? 1000n : 1n))) !== 0)) planConflict("实收重量须与本行原净重一致");
    if (position.unit === "m3" && (measurement.volumeM3 === null || compare(decimal(amount), decimal(measurement.volumeM3)) !== 0)) planConflict("实收体积须与本行实际体积一致");
  }
  async submitIn(context: HandoversContext, order: Order, handover: Handover) {
    if (handover.reverseTransfer) return this.reverse.submitIn(context, handover);
    if (order.projectScope) return this.workflow.projects().handovers.submitIn(context, ProjectTransferHandoverSchema.parse(handover));
    if (new Set(handover.lines.map(value => value.positionId)).size !== handover.lines.length) planConflict("交接来源位置不能重复");
    await context.store.transportPlans.lockPositions(handover.lines.map(value => value.positionId)); const facts = await this.facts(context, order), changes: PlanRecord[] = [], holdIds: string[] = [];
    for (const line of handover.lines) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || position.reverseCustody || position.location.kind !== "waybill" || position.location.waybillId !== handover.waybillId || position.location.phase !== "arrived") planConflict("交出数量须来自原普通到达保管，逆向交接须给出原上下段依据");
      if (isWholeBoxLine(handover, line.positionId)) assertManifestLine(line.measurement, handover.occurredAt, this.workflow.clock());
      else this.measure(position, line.quantity, line.measurement, handover.occurredAt);
      if (compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0) planConflict("本次交出量超过尚未交接且未冻结的保管量");
      const hold = this.hold(context, order, position, line.quantity, handover.id, "原交接已提交，待对方确认"); holdIds.push(hold.id);
      changes.push({ kind: "hold", value: hold }, { kind: "position", value: { ...position, ...this.stamp(context, order, position) } });
    }
    await this.save(context, order, changes); return holdIds;
  }
  async releaseSubmittedIn(context: HandoversContext, order: Order, handover: Handover, evidence: string) {
    if (handover.reverseTransfer) return this.reverse.releaseSubmittedIn(context, handover, evidence);
    if (order.projectScope) return this.workflow.projects().handovers.releaseSubmittedIn(context, ProjectTransferHandoverSchema.parse(handover), evidence);
    await context.store.transportPlans.lockPositions(handover.lines.map(value => value.positionId)); const facts = await this.facts(context, order), changes: PlanRecord[] = [];
    for (const id of handover.holdIds) {
      const hold = facts.holds.find(value => value.id === id);
      if (!hold || hold.sourceId !== handover.id || hold.state !== "frozen") planConflict("原待确认交接冻结已变化");
      changes.push({ kind: "hold", value: this.released(context, order, hold, evidence) });
    }
    for (const id of new Set(handover.lines.map(value => value.positionId))) {
      const position = facts.positions.find(value => value.id === id)!; changes.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position) } });
    }
    await this.save(context, order, changes);
  }
  async confirmIn(context: HandoversContext, order: Order, handover: Handover, accepted: HandoverAcceptedLine[], operationId: string, occurredAt: string, evidence: string) {
    if (handover.reverseTransfer) return this.reverse.confirmIn(context, handover, accepted, operationId, occurredAt, evidence);
    if (order.projectScope) return this.workflow.projects().handovers.confirmIn(context, handover.receiverEnterpriseId, ProjectTransferHandoverSchema.parse(handover), accepted, operationId, occurredAt, evidence);
    const direct = handover.directTarget;
    if (direct && (handover.stationStayId || !handover.wholeBoxTransfer || handover.wholeBoxTransfer.sharedArrival
      || handover.wholeBoxTransfer.boxes.some(box => !box.received))) planConflict("普通合同直转须有完整双签原箱及实装依据");
    if (accepted.length !== handover.lines.length || new Set(accepted.map(value => value.positionId)).size !== accepted.length) planConflict("须逐项确认本次交出位置，不能遗漏或重复");
    await context.store.transportPlans.lockPositions(handover.lines.map(value => value.positionId)); const facts = await this.facts(context, order), changes: PlanRecord[] = [], from: CargoMovement["from"] = [], to: CargoMovement["to"] = [], holdIds: string[] = [];
    for (const line of handover.lines) {
      const actual = accepted.find(value => value.positionId === line.positionId), position = facts.positions.find(value => value.id === line.positionId), hold = facts.holds.find(value => handover.holdIds.includes(value.id) && value.positionId === line.positionId);
      if (!actual || !position || position.reverseCustody || position.location.kind !== "waybill" || position.location.waybillId !== handover.waybillId || position.location.phase !== "arrived"
        || !hold || hold.state !== "frozen" || hold.sourceId !== handover.id || compare(decimal(hold.quantity), decimal(line.quantity)) !== 0) planConflict("原交接保管量或冻结依据不符");
      const received = decimal(actual.acceptedQuantity), difference = subtract(decimal(line.quantity), received);
      if (compare(difference, exact(0n)) < 0) planConflict("超收不能凭交接扩大合同，须先沿异常核实来源");
      if (compare(difference, exact(0n)) !== 0 && actual.difference === "none") planConflict("实收短少须保留差异类别和依据");
      if (isWholeBoxLine(handover, line.positionId)) assertManifestLine(actual.measurement, occurredAt, this.workflow.clock());
      else this.measure(position, actual.acceptedQuantity, actual.measurement, occurredAt);
      if (compare(received, exact(0n)) > 0) {
        positive(actual.acceptedQuantity, position.unit);
        const target: CargoPosition = { ...this.stamp(context, order), state: "recorded", batchId: position.batchId, lineId: position.lineId,
          unit: position.unit, quantity: actual.acceptedQuantity,
          location: direct ? { kind: "waybill", waybillId: direct.waybillId, phase: "loaded" } : { kind: "node", node: handover.node } };
        changes.push({ kind: "position", value: target });
        from.push({ positionId: position.id, batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: actual.acceptedQuantity });
        to.push({ positionId: target.id, batchId: target.batchId, lineId: target.lineId, unit: target.unit, quantity: target.quantity });
        if (line.condition !== "intact" || ["damage", "needs_review"].includes(actual.difference)) {
          const qualityHold = this.hold(context, order, target, target.quantity, handover.id, "交接货况不明或破损，待检验/处置");
          changes.push({ kind: "hold", value: qualityHold }); holdIds.push(qualityHold.id);
        }
      }
      changes.push({ kind: "hold", value: this.released(context, order, hold, evidence) }, { kind: "position", value: { ...position, ...this.stamp(context, order, position), quantity: quantity(subtract(decimal(position.quantity), received)) } });
      if (compare(difference, exact(0n)) > 0) {
        const shortage = this.hold(context, order, position, quantity(difference), handover.id, `原交接差异待处置：${actual.difference}；${actual.evidence}`);
        changes.push({ kind: "hold", value: shortage }); holdIds.push(shortage.id);
      }
    }
    const movement: CargoMovement = { ...this.stamp(context, order), id: randomUUID(), state: "recorded", operationId, movementType: "handover", from, to,
      reversedMovementId: null, source: { kind: "handover", id: handover.id, revision: handover.revision + 1 }, occurredAt, evidence, measurement: null };
    changes.push({ kind: "movement", value: movement }); await this.save(context, order, changes);
    return { movementId: movement.id, destinationPositionIds: to.map(value => value.positionId), holdIds };
  }
  async reverseIn(context: HandoversContext, order: Order, handover: Handover, operationId: string, evidence: string) {
    if (handover.reverseTransfer) return this.reverse.reverseIn(context, handover, operationId, evidence);
    if (order.projectScope) return this.workflow.projects().handovers.reverseIn(context, handover.receiverEnterpriseId, ProjectTransferHandoverSchema.parse(handover), operationId, evidence);
    const facts = await this.facts(context, order), movement = facts.movements.find(value => value.id === handover.movementId);
    if (!movement || movement.source.id !== handover.id || facts.movements.some(value => value.reversedMovementId === movement.id)) planConflict("原交接移动已更正或缺失");
    await context.store.transportPlans.lockPositions([...movement.from, ...movement.to].map(value => value.positionId)); const changes: PlanRecord[] = [];
    for (const destination of movement.to) {
      const position = facts.positions.find(value => value.id === destination.positionId);
      if (!position || position.reverseCustody || position.location.kind !== "node" || compare(decimal(position.quantity), decimal(destination.quantity)) !== 0
        || facts.reservations.some(value => value.positionId === position.id && value.state !== "released")
        || facts.movements.some(value => value.id !== movement.id && value.from.some(line => line.positionId === position.id))
        || facts.holds.some(value => value.positionId === position.id && value.state === "frozen" && value.sourceId !== handover.id)) planConflict("实收已有下游领用、预留或其他隔离，不能直接改小原交接");
      changes.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position), quantity: "0" } });
    }
    for (const source of movement.from) {
      const position = facts.positions.find(value => value.id === source.positionId);
      if (!position || position.reverseCustody || position.location.kind !== "waybill" || position.location.waybillId !== handover.waybillId || position.location.phase !== "arrived") planConflict("原交出保管位置已变化，逆向更正须沿原双签依据");
      changes.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position), quantity: quantity(add(decimal(position.quantity), decimal(source.quantity))) } });
    }
    for (const hold of facts.holds.filter(value => value.sourceId === handover.id && value.state === "frozen")) changes.push({ kind: "hold", value: this.released(context, order, hold, evidence) });
    const reverse: CargoMovement = { ...this.stamp(context, order), state: "recorded", operationId, movementType: "handover", from: movement.to, to: movement.from,
      reversedMovementId: movement.id, source: { kind: "handover", id: handover.id, revision: handover.revision + 1 }, occurredAt: this.workflow.clock().toISOString(), evidence, measurement: null };
    changes.push({ kind: "movement", value: reverse }); await this.save(context, order, changes); return reverse.id;
  }
  async inspectIn(context: HandoversContext, order: Order, quality: Quality, passed: boolean) {
    if (order.projectScope) return inspectProjectCargoIn(this.workflow, context, order, quality, passed);
    await context.store.transportPlans.lockPositions([quality.positionId]); const facts = await this.facts(context, order), position = facts.positions.find(value => value.id === quality.positionId);
    expectPlanRevision(position, quality.positionRevision);
    if (!position || position.location.kind !== "node") planConflict("检验对象须为当前节点实存数量");
    const source = quality.sourceHoldId ? facts.holds.find(value => value.id === quality.sourceHoldId) : undefined, changes: PlanRecord[] = [];
    if (source) {
      if (source.positionId !== position.id || source.sourceId !== quality.isolationSourceId || source.state !== "frozen" || compare(decimal(source.quantity), decimal(quality.quantity)) !== 0) planConflict("复检须沿同份原隔离量，不能释放其他冻结");
    } else if (quality.sourceHoldId || compare(positive(quality.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0) planConflict("检验量超出可用量，先通过原动作解除重叠出库预留");
    let holdId = source?.id ?? null;
    if (passed && source) changes.push({ kind: "hold", value: this.released(context, order, source, quality.evidence) });
    else if (!passed && !source) {
      const hold = this.hold(context, order, position, quality.quantity, quality.isolationSourceId, "实际货物检验未通过或待核；仅逻辑隔离");
      changes.push({ kind: "hold", value: hold }); holdId = hold.id;
    }
    changes.push({ kind: "position", value: { ...position, ...this.stamp(context, order, position) } }); await this.save(context, order, changes); return holdId;
  }
}
