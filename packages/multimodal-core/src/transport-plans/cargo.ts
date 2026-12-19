/** 合同余量、首接、同节点拆合与冻结预留的唯一写入者；每个变更与原操作收据处于同一事务。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import { CargoLedger, EndCargoReservation, FreezeCargo, ReceiveCargo, ReleaseCargoHold, ReserveCargo, RestructureCargo,
  type CargoBatch, type CargoHold, type CargoMovement, type CargoPosition, type CargoReservation, type PlanRecord } from "./contracts";
import type { PlansContext } from "./ports";
import { expectPlanRevision, PlansWorkflow } from "./context";
import { assertCargoLines, cargoBalances, planConflict, positionAvailability, positive, quantity, segmentCargo, sumQuantity, validateMeasurement } from "./rules";

export class PlansCargo {
  constructor(readonly workflow: PlansWorkflow) {}
  async ledgerIn(context: PlansContext, enterpriseId: string, orderId: string) {
    const order = await this.workflow.order(context, enterpriseId, orderId), repository = context.store.transportPlans;
    const positions = await repository.records(orderId, "position"), movements = await repository.records(orderId, "movement"),
      reservations = await repository.records(orderId, "reservation"), holds = await repository.records(orderId, "hold");
    return CargoLedger.parse({ orderId, orderRevision: order.revision, balances: cargoBalances(order, positions, movements, reservations, holds), positions, reservations, holds });
  }
  private async save(context: PlansContext, records: PlanRecord[]) {
    for (const record of records) await context.store.transportPlans.save(record, record.value.revision - 1);
    await this.ledgerIn(context, records[0].value.enterpriseId, records[0].value.orderId);
  }
  receive(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ReceiveCargo.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "receive_cargo", command.orderId, command, false, async context => {
      const order = await workflow.effective(context, enterpriseId, command.orderId); expectPlanRevision(order, command.expectedOrderRevision);
      assertCargoLines(order, [command.cargo]); validateMeasurement(command.measurement, command.receivedAt, workflow.clock());
      if (["tonne", "kg"].includes(command.cargo.unit)) {
        const net = command.measurement.net;
        if (net === null || compare(multiply(decimal(command.cargo.quantity), exact(command.cargo.unit === "tonne" ? 1000n : 1n)),
          multiply(decimal(net), exact(command.measurement.weightUnit === "tonne" ? 1000n : 1n))) !== 0) planConflict("按重量计量的实收量须与原净重一致，不得用申报量覆盖实测量");
      }
      const plan = await workflow.get(context, "plan", command.planId);
      if (plan.enterpriseId !== enterpriseId || plan.orderId !== order.id || plan.state !== "confirmed") planConflict("首接须使用本合同当前已确认计划");
      const firstSegments = plan.flows.filter(flow => !flow.sources.length && flow.cargo.some(line => line.lineId === command.cargo.lineId)).map(flow => plan.segments.find(segment => segment.id === flow.segmentId)!);
      if (!firstSegments.some(segment => segment.from.id === command.node.id && segment.from.version === command.node.version)) planConflict("首接位置不是该货物的原计划起点");
      const current = await this.ledgerIn(context, enterpriseId, order.id), balance = current.balances.find(value => value.lineId === command.cargo.lineId)!;
      if (compare(decimal(command.cargo.quantity), decimal(balance.unreceived)) > 0) planConflict("实收超过原合同尚未首接余量；超收须先变更合同或另行隔离待退");
      const movementId = randomUUID(), batch: CargoBatch = { ...workflow.stamp(context, enterpriseId, order.id), state: "recorded", lineId: command.cargo.lineId,
        unit: command.cargo.unit, title: command.batchTitle, sources: [], originMovementId: movementId };
      const position: CargoPosition = { ...workflow.stamp(context, enterpriseId, order.id), state: "recorded", batchId: batch.id,
        ...command.cargo, location: { kind: "node", node: command.node } };
      const movement: CargoMovement = { ...workflow.stamp(context, enterpriseId, order.id), id: movementId, state: "recorded", operationId: command.operationId,
        movementType: "receive", from: [], to: [{ positionId: position.id, batchId: batch.id, ...command.cargo }], reversedMovementId: null,
        source: { kind: "receipt", id: movementId, revision: 1 }, occurredAt: command.receivedAt, evidence: command.evidence, measurement: command.measurement };
      const records: PlanRecord[] = [{ kind: "batch", value: batch }, { kind: "position", value: position }, { kind: "movement", value: movement }];
      await this.save(context, records); return workflow.result(context, command.operationId, "receive_cargo", enterpriseId, [{ kind: "movement", value: movement }, ...records.slice(0, 2)]);
    });
  }
  restructure(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = RestructureCargo.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "restructure_cargo", command.orderId, command, false, async context => {
      await workflow.order(context, enterpriseId, command.orderId);
      if (new Set(command.sources.map(value => value.positionId)).size !== command.sources.length) planConflict("同一来源货物位置不能重复领用");
      await context.store.transportPlans.lockPositions(command.sources.map(value => value.positionId));
      const ledger = await this.ledgerIn(context, enterpriseId, command.orderId), sources = command.sources.map(value => {
        const position = ledger.positions.find(position => position.id === value.positionId); expectPlanRevision(position, value.expectedRevision);
        if (!position || position.reverseCustody || position.location.kind !== "node" || compare(positive(value.quantity, position.unit), positionAvailability(position, ledger.reservations, ledger.holds).free) > 0) planConflict("拆合只能使用原普通在库货物；逆向货物须保留其原保管与批次分配");
        return { position: position!, quantity: value.quantity };
      }), first = sources[0].position;
      if (first.location.kind !== "node") planConflict("货物不在库");
      for (const source of sources) if (source.position.lineId !== first.lineId || source.position.unit !== first.unit || source.position.location.kind !== "node"
        || first.location.kind !== "node" || source.position.location.node.id !== first.location.node.id
        || source.position.location.node.version !== first.location.node.version) planConflict("仅同一订单、货物行、单位和原节点版本可拆合");
      for (const target of command.targets) positive(target.quantity, first.unit);
      if (compare(sumQuantity(sources, value => value.quantity), sumQuantity(command.targets, value => value.quantity)) !== 0) planConflict("拆合去向须完整守恒，不能丢弃来源余量");
      const movementId = randomUUID(), records: PlanRecord[] = [], destinations: CargoMovement["to"] = [];
      const remaining = sources.map(source => ({ ...source, left: decimal(source.quantity) }));
      for (const target of command.targets) {
        let required = decimal(target.quantity); const provenance: CargoBatch["sources"] = [];
        for (const source of remaining) {
          if (compare(required, exact(0n)) === 0) break;
          const used = compare(source.left, required) <= 0 ? source.left : required;
          if (compare(used, exact(0n)) > 0) provenance.push({ batchId: source.position.batchId, quantity: quantity(used) });
          source.left = subtract(source.left, used); required = subtract(required, used);
        }
        const batch: CargoBatch = { ...workflow.stamp(context, enterpriseId, command.orderId), state: "recorded", title: target.title, lineId: first.lineId, unit: first.unit, sources: provenance, originMovementId: movementId };
        const position: CargoPosition = { ...workflow.stamp(context, enterpriseId, command.orderId), state: "recorded", batchId: batch.id, lineId: first.lineId, unit: first.unit, quantity: target.quantity, location: first.location };
        records.push({ kind: "batch", value: batch }, { kind: "position", value: position }); destinations.push({ positionId: position.id, batchId: batch.id, lineId: first.lineId, unit: first.unit, quantity: target.quantity });
      }
      for (const source of sources) records.push({ kind: "position", value: { ...source.position, ...workflow.stamp(context, enterpriseId, command.orderId, source.position), quantity: quantity(subtract(decimal(source.position.quantity), decimal(source.quantity))) } });
      const movement: CargoMovement = { ...workflow.stamp(context, enterpriseId, command.orderId), id: movementId, state: "recorded", operationId: command.operationId,
        movementType: "restructure", from: sources.map(source => ({ positionId: source.position.id, batchId: source.position.batchId, lineId: first.lineId, unit: first.unit, quantity: source.quantity })),
        to: destinations, reversedMovementId: null, source: { kind: "batch", id: movementId, revision: 1 }, occurredAt: workflow.clock().toISOString(), evidence: command.evidence, measurement: null };
      records.push({ kind: "movement", value: movement }); await this.save(context, records);
      return workflow.result(context, command.operationId, "restructure_cargo", enterpriseId, [{ kind: "movement", value: movement }, ...records.filter(record => record.kind !== "movement")]);
    });
  }
  reserve(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = ReserveCargo.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "reserve_cargo", command.positionId, command, true, async context => {
      await workflow.effective(context, enterpriseId, command.orderId); await context.store.transportPlans.lockPositions([command.positionId]);
      const plan = await workflow.get(context, "plan", command.planId), ledger = await this.ledgerIn(context, enterpriseId, command.orderId), position = ledger.positions.find(value => value.id === command.positionId);
      expectPlanRevision(position, command.expectedRevision); const segment = plan.segments.find(value => value.id === command.segmentId);
      if (plan.orderId !== command.orderId || plan.enterpriseId !== enterpriseId || plan.state !== "confirmed" || !position || position.reverseCustody || position.location.kind !== "node" || !segment
        || segment.from.id !== position.location.node.id || segment.from.version !== position.location.node.version) planConflict("预留须引用当前确认计划、目标段起点原版本及实际在库货物");
      const line = segmentCargo(plan, command.segmentId).find(line => line.lineId === position!.lineId && line.unit === position!.unit);
      const used = sumQuantity(ledger.reservations.filter(value => value.segmentId === segment!.id && value.lineId === position!.lineId && value.state !== "released"), value => value.quantity);
      if (!line || compare(add(used, positive(command.quantity, position!.unit)), decimal(line.quantity)) > 0 || compare(decimal(command.quantity), positionAvailability(position!, ledger.reservations, ledger.holds).free) > 0) planConflict("本次预留超出该段计划量或节点可用量");
      const reservation: CargoReservation = { ...workflow.stamp(context, enterpriseId, command.orderId), state: "reserved", positionId: position!.id, batchId: position!.batchId,
        lineId: position!.lineId, unit: position!.unit, quantity: command.quantity, planId: plan.id, segmentId: segment!.id, waybillId: null, evidence: command.evidence, endedAt: null };
      const changed: CargoPosition = { ...position!, ...workflow.stamp(context, enterpriseId, command.orderId, position!) };
      const records: PlanRecord[] = [{ kind: "reservation", value: reservation }, { kind: "position", value: changed }]; await this.save(context, records);
      return workflow.result(context, command.operationId, "reserve_cargo", enterpriseId, records);
    });
  }
  releaseReservation(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = EndCargoReservation.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "release_reservation", id, command, false, async context => {
      const previous = await workflow.get(context, "reservation", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "reserved" || previous.waybillId !== null || previous.bookingId) planConflict("仅可解除本企业未转交运单或订舱的有效计划预留");
      await context.store.transportPlans.lockPositions([previous.positionId]); const position = await workflow.get(context, "position", previous.positionId);
      const records: PlanRecord[] = [{ kind: "reservation", value: { ...previous, ...workflow.stamp(context, enterpriseId, previous.orderId, previous), state: "released", evidence: command.evidence, endedAt: workflow.clock().toISOString() } },
        { kind: "position", value: { ...position, ...workflow.stamp(context, enterpriseId, previous.orderId, position) } }];
      await this.save(context, records); return workflow.result(context, command.operationId, "release_reservation", enterpriseId, records);
    });
  }
  freeze(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = FreezeCargo.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:manage", "freeze_cargo", command.positionId, command, false, async context => {
      await context.store.transportPlans.lockPositions([command.positionId]); const position = await workflow.get(context, "position", command.positionId); expectPlanRevision(position, command.expectedRevision);
      if (position.enterpriseId !== enterpriseId || position.reverseCustody || position.location.kind !== "node") planConflict("此入口只隔离本企业普通在库货物，逆向及在途处置须沿原异常事实");
      const ledger = await this.ledgerIn(context, enterpriseId, position.orderId), records: PlanRecord[] = [];
      if (new Set(command.releaseReservationIds).size !== command.releaseReservationIds.length) planConflict("待解除预留不能重复");
      for (const id of command.releaseReservationIds) {
        const previous = ledger.reservations.find(value => value.id === id && value.positionId === position.id && value.state === "reserved" && value.waybillId === null && !value.bookingId);
        if (!previous) planConflict("须先通过原运单解除其占用，不能由冻结动作静默取消他人的运单预留");
        const changed: CargoReservation = { ...previous!, ...workflow.stamp(context, enterpriseId, position.orderId, previous), state: "released", endedAt: workflow.clock().toISOString(), evidence: command.reason };
        records.push({ kind: "reservation", value: changed }); ledger.reservations = ledger.reservations.map(value => value.id === id ? changed : value);
      }
      if (compare(positive(command.quantity, position.unit), positionAvailability(position, ledger.reservations, ledger.holds).free) > 0) planConflict("冻结超出解除重叠预留后的可用量");
      const hold: CargoHold = { ...workflow.stamp(context, enterpriseId, position.orderId), state: "frozen", positionId: position.id, lineId: position.lineId, unit: position.unit,
        quantity: command.quantity, reason: command.reason, sourceId: null, releaseEvidence: null, releasedAt: null };
      records.push({ kind: "hold", value: hold }, { kind: "position", value: { ...position, ...workflow.stamp(context, enterpriseId, position.orderId, position) } });
      await this.save(context, records); return workflow.result(context, command.operationId, "freeze_cargo", enterpriseId, [{ kind: "hold", value: hold }, ...records.filter(value => value.kind !== "hold")]);
    });
  }
  releaseHold(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ReleaseCargoHold.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "plans:confirm", "release_hold", id, command, false, async context => {
      const previous = await workflow.get(context, "hold", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || previous.state !== "frozen" || previous.sourceId !== null) planConflict("由检验或异常产生的隔离须先完成其原复核，不能直接解除");
      await context.store.transportPlans.lockPositions([previous.positionId]); const position = await workflow.get(context, "position", previous.positionId);
      const records: PlanRecord[] = [{ kind: "hold", value: { ...previous, ...workflow.stamp(context, enterpriseId, previous.orderId, previous), state: "released", releaseEvidence: command.evidence, releasedAt: workflow.clock().toISOString() } },
        { kind: "position", value: { ...position, ...workflow.stamp(context, enterpriseId, position.orderId, position) } }];
      await this.save(context, records); return workflow.result(context, command.operationId, "release_hold", enterpriseId, records);
    });
  }
}
