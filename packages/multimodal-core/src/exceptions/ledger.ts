/** 签收只参加MM06原位置/移动/冻结仓储；任何数量变动后重核合同或唯一项目守恒，不产生新托运量。 */
import { add, compare, decimal, exact, multiply, subtract } from "../billing/decimal";
import type { Order } from "../orders/contracts";
import type { CargoMovement } from "../transport-plans/contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, positionAvailability, quantity, validateMeasurement } from "../transport-plans/rules";
import type { Delivery, DeliveryActualLine, Disposition, Incident } from "./contracts";
import type { ConfirmReverseReturn } from "./reverse-return-contracts";
import type { ConfirmOriginReturn } from "./origin-return-contracts";
import { assertUncollectedUnpackedIn } from "./uncollected-reverse-source";
import { uncollectedCustodian } from "./uncollected-reverse-source";
import type { ExceptionsContext } from "./ports";
import { ExceptionCargoScope, type ExceptionCargoRecord, type ExceptionMovement, type ExceptionPosition } from "./cargo-scope";
import { assertCompleteSealedReceipt, deliveryBoxScopeIn } from "./sealed-delivery";

export class ExceptionCargoTransactions extends ExceptionCargoScope {
  private line(position: ExceptionPosition, amount = position.quantity) {
    return { positionId: position.id, batchId: position.batchId, lineId: position.lineId, unit: position.unit, quantity: amount };
  }
  private occurrence(position: ExceptionPosition, movements: ExceptionMovement[], occurredAt: string) {
    const at = Date.parse(occurredAt);
    if (at > this.workflow.clock().getTime() || movements.some(value => [...value.from, ...value.to].some(line => line.positionId === position.id) && Date.parse(value.occurredAt) > at))
      planConflict("实际数量处置时间不能在未来或早于本位置已有移动");
  }
  private measured(position: ExceptionPosition, actual: DeliveryActualLine, occurredAt: string) {
    if (compare(decimal(actual.delivered), exact(0n)) === 0) { if (actual.measurement) validateMeasurement(actual.measurement, occurredAt, this.workflow.clock()); return; }
    positive(actual.delivered, position.unit);
    if (!actual.measurement) planConflict("实收数量须有真实计量和来源，不能只凭照片计为送达");
    const measurement = actual.measurement!; validateMeasurement(measurement, occurredAt, this.workflow.clock());
    if (Date.parse(measurement.measuredAt) > Date.parse(occurredAt)) planConflict("实收计量不能晚于实际签收");
    if (["kg", "tonne"].includes(position.unit) && (measurement.net === null || compare(multiply(decimal(actual.delivered), exact(position.unit === "tonne" ? 1000n : 1n)),
      multiply(decimal(measurement.net), exact(measurement.weightUnit === "tonne" ? 1000n : 1n))) !== 0)) planConflict("实收重量须与原货物行净重计量一致");
    if (position.unit === "m3" && (measurement.volumeM3 === null || compare(decimal(actual.delivered), decimal(measurement.volumeM3)) !== 0)) planConflict("实收体积须与原货物行计量一致");
  }
  async offerIn(context: ExceptionsContext, order: Order, delivery: Delivery) {
    if (new Set(delivery.lines.map(value => value.positionId)).size !== delivery.lines.length) planConflict("本批签收位置不能重复");
    await this.lock(context, order, delivery.lines.map(value => value.positionId)); const facts = await this.facts(context, order), changes: ExceptionCargoRecord[] = [], ids: string[] = [];
    for (const line of delivery.lines) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position || position.location.kind !== "waybill" || position.location.waybillId !== delivery.waybillId || position.location.phase !== "arrived") planConflict("签收须来自本次已到达原运单保管量");
      if ("projectId" in position && (position.custodianEnterpriseId !== delivery.operatorEnterpriseId || position.projectId !== delivery.projectId
        || position.sourceFlowId !== delivery.projectExecution?.flowId)) planConflict("原项目实物保管方或来源批次与交付依据不符");
      this.occurrence(position, facts.movements, delivery.occurredAt);
      if (compare(positive(line.quantity, position.unit), positionAvailability(position, facts.reservations, facts.holds).free) > 0) planConflict("本批待签量超过可交付保管量");
      const hold = this.freeze(context, order, position, line.quantity, delivery.id, "本批已提出签收，待获权收货人逐行确认"); ids.push(hold.id);
      changes.push({ kind: "hold", value: hold }, { kind: "position", value: this.touch(context, order, position) });
    }
    await this.save(context, order, changes); return ids;
  }
  async cancelIn(context: ExceptionsContext, order: Order, delivery: Delivery, evidence: string) {
    await this.lock(context, order, delivery.lines.map(value => value.positionId)); const facts = await this.facts(context, order), changes: ExceptionCargoRecord[] = [];
    for (const id of delivery.holdIds) {
      const hold = facts.holds.find(value => value.id === id);
      if (!hold || hold.state !== "frozen" || hold.sourceId !== delivery.id) planConflict("原待签收冻结已变化，不能直接撤回");
      changes.push({ kind: "hold", value: this.release(context, order, hold, evidence) });
    }
    for (const line of delivery.lines) {
      const position = facts.positions.find(value => value.id === line.positionId); if (!position) planConflict("原位置缺失");
      changes.push({ kind: "position", value: this.touch(context, order, position!) });
    }
    await this.save(context, order, changes);
  }
  async retainUncollectedIn(context: ExceptionsContext, order: Order, delivery: Delivery, incidentId: string, evidence: string): Promise<Incident["affected"]> {
    const ids = delivery.lines.map(line => line.positionId), holdIds = new Set(delivery.holdIds);
    if (new Set(ids).size !== ids.length || holdIds.size !== delivery.holdIds.length || holdIds.size !== ids.length)
      planConflict("原待签货物与冻结须逐行一一对应");
    await this.lock(context, order, ids);
    const facts = await this.facts(context, order), changes: ExceptionCargoRecord[] = [], affected: Incident["affected"] = [];
    for (const line of delivery.lines) {
      const position = facts.positions.find(value => value.id === line.positionId),
        hold = facts.holds.find(value => holdIds.has(value.id) && value.positionId === line.positionId);
      if (!position || !this.belongs(order, position) || !hold || hold.sourceId !== delivery.id || hold.state !== "frozen"
        || hold.lineId !== position.lineId || hold.unit !== position.unit || compare(decimal(hold.quantity), decimal(line.quantity)) !== 0
        || position.location.kind !== "waybill" || position.location.waybillId !== delivery.waybillId || position.location.phase !== "arrived"
        || ("projectId" in position && (position.projectId !== delivery.projectId || position.sourceFlowId !== delivery.projectExecution?.flowId
          || position.custodianEnterpriseId !== delivery.operatorEnterpriseId || !("projectId" in hold) || hold.responsibleEnterpriseId !== position.custodianEnterpriseId)))
        return planConflict("原待签量、冻结或实际保管位置已变化");
      const retained = this.freeze(context, order, position, line.quantity, incidentId, "末段未提货，保留原实际保管，待确认下一处置");
      changes.push({ kind: "hold", value: this.release(context, order, hold, evidence) }, { kind: "hold", value: retained },
        { kind: "position", value: this.touch(context, order, position) });
      affected.push({ positionId: position.id, lineId: position.lineId, unit: position.unit, quantity: line.quantity, holdId: retained.id });
    }
    await this.save(context, order, changes); return affected;
  }
  /** 读取同一原数量事实供签收核对；不锁量、不保存，不用模型或页面数量取代现有守恒断言。 */
  async confirmationLinesIn(context: ExceptionsContext, order: Order, delivery: Delivery, actuals: DeliveryActualLine[], signedAt: string) {
    if (actuals.length !== delivery.lines.length || new Set(actuals.map(value => value.positionId)).size !== actuals.length) planConflict("须逐项填写本批实收、拒收及短少，不能遗漏或重复");
    if (!delivery.wholeBoxTransfer) {
      const waybill = await context.store.waybills.get("waybill", delivery.waybillId);
      if (!waybill || waybill.orderId !== order.id || waybill.tenantId !== order.tenantId) return planConflict("原实际交付运单已变化");
      const { packed } = await deliveryBoxScopeIn(context, order, waybill);
      if (delivery.lines.some(line => packed.has(line.positionId))) return planConflict("本批仍是在箱货物，请撤回旧待签并按完整原箱重新办理");
    }
    const facts = await this.facts(context, order), rows = [];
    for (const line of delivery.lines) {
      const actual = actuals.find(value => value.positionId === line.positionId), position = facts.positions.find(value => value.id === line.positionId),
        hold = facts.holds.find(value => delivery.holdIds.includes(value.id) && value.positionId === line.positionId);
      if (!actual || !position || !hold || hold.sourceId !== delivery.id || hold.state !== "frozen" || compare(decimal(hold.quantity), decimal(line.quantity)) !== 0
        || position.location.kind !== "waybill" || position.location.waybillId !== delivery.waybillId || position.location.phase !== "arrived"
        || "projectId" in position && (position.custodianEnterpriseId !== delivery.operatorEnterpriseId
          || position.projectId !== delivery.projectId || position.sourceFlowId !== delivery.projectExecution?.flowId
          || !("projectId" in hold) || hold.responsibleEnterpriseId !== position.custodianEnterpriseId)) planConflict("原签收数量位置或冻结关系已变化");
      this.occurrence(position, facts.movements, signedAt);
      for (const amount of [actual.delivered, actual.refused, actual.shortage, actual.damagedDelivered]) if (compare(decimal(amount), exact(0n)) > 0) positive(amount, position.unit);
      if (compare(add(add(decimal(actual.delivered), decimal(actual.refused)), decimal(actual.shortage)), decimal(line.quantity)) !== 0
        || compare(decimal(actual.damagedDelivered), decimal(actual.delivered)) > 0) planConflict("实收、拒收与短少须完整覆盖本批数量；破损已交付量不得超过实收");
      if (delivery.wholeBoxTransfer) assertCompleteSealedReceipt(delivery, position, actual, line.quantity);
      else this.measured(position, actual, signedAt);
      rows.push({ actual, position, hold, quantity: line.quantity });
    }
    return rows;
  }
  async confirmIn(context: ExceptionsContext, order: Order, delivery: Delivery, actuals: DeliveryActualLine[], operationId: string, signedAt: string, evidence: string) {
    await this.lock(context, order, delivery.lines.map(value => value.positionId));
    const rows = await this.confirmationLinesIn(context, order, delivery, actuals, signedAt), changes: ExceptionCargoRecord[] = [], incidents: Incident[] = [],
      from: CargoMovement["from"] = [], to: CargoMovement["to"] = [];
    for (const { actual, position, hold } of rows) {
      let delivered: ExceptionPosition | null = null;
      if (compare(decimal(actual.delivered), exact(0n)) > 0) {
        delivered = this.position(context, order, position, actual.delivered, { kind: "delivered", evidenceId: delivery.id });
        changes.push({ kind: "position", value: delivered }); from.push(this.line(position, actual.delivered)); to.push(this.line(delivered));
      }
      changes.push({ kind: "hold", value: this.release(context, order, hold, evidence) },
        { kind: "position", value: { ...this.touch(context, order, position), quantity: quantity(subtract(decimal(position.quantity), decimal(actual.delivered))) } });
      for (const [category, amount] of [["refusal", actual.refused], ["shortage", actual.shortage], ["damage", actual.damagedDelivered]] as const) {
        if (compare(decimal(amount), exact(0n)) === 0) continue;
        const incident: Incident = { ...this.workflow.stamp(context, order, delivery.operatorEnterpriseId), state: "open", category, deliveryId: delivery.id,
          waybillId: delivery.waybillId, occurredAt: signedAt, description: `本批逐行签收记录：${category}`, evidence: actual.evidence,
          affected: [], resolutionIds: [], resolvedAt: null, resolutionEvidence: null, liability: "undetermined" };
        const target = category === "damage" ? delivered! : position;
        const residual = category === "damage" ? null : this.freeze(context, order, target, amount, incident.id, `原签收${category}待处置：${actual.evidence}`);
        incident.affected.push({ positionId: target.id, lineId: target.lineId, unit: target.unit, quantity: amount, holdId: residual?.id ?? null });
        if (residual) changes.push({ kind: "hold", value: residual }); incidents.push(incident);
      }
    }
    let movementId: string | null = null;
    if (from.length) {
      const movement = this.movement(context, order, { operationId, movementType: "deliver", from, to,
        source: { kind: "exception", id: delivery.id, revision: delivery.revision + 1 }, reversedMovementId: null, occurredAt: signedAt, evidence, measurement: null });
      movementId = movement.id; changes.push({ kind: "movement", value: movement });
    }
    await this.save(context, order, changes); return { movementId, deliveredPositionIds: to.map(value => value.positionId), incidents };
  }
  async confirmOriginReturnIn(context: ExceptionsContext, order: Order, incident: Incident, disposition: Disposition, command: ConfirmOriginReturn) {
    if (disposition.kind !== "origin_return" || new Set(command.lines.map(line => line.positionId)).size !== command.lines.length
      || command.lines.length !== disposition.lines.length) return planConflict("须逐行确认本批准确原退还量与真实计量");
    return this.confirmMeasuredReturnIn(context, order, incident, disposition, command);
  }
  /** 实收计量共用原主辅单位规则；最终退回和起点退还各自由本域先核原来源。 */
  async confirmMeasuredReturnIn(context: ExceptionsContext, order: Order, incident: Incident, disposition: Disposition, command: ConfirmOriginReturn | ConfirmReverseReturn) {
    if (!["origin_return", "confirmed_return"].includes(disposition.kind) || new Set(command.lines.map(line => line.positionId)).size !== command.lines.length
      || command.lines.length !== disposition.lines.length) return planConflict("须逐行确认本批准确原退回量与真实计量");
    const facts = await this.facts(context, order);
    for (const line of disposition.lines) {
      const actual = command.lines.find(value => value.positionId === line.positionId), position = facts.positions.find(value => value.id === line.positionId);
      if (!actual || !position || compare(decimal(actual.quantity), decimal(line.quantity)) !== 0) return planConflict("实收退还量与已确认方案不同，须先重新确认实际处置");
      this.measured(position, { positionId: position.id, delivered: actual.quantity, refused: "0", shortage: "0", damagedDelivered: "0",
        measurement: actual.measurement, evidence: actual.evidence }, command.occurredAt);
    }
    return this.dispositionIn(context, order, incident, disposition, command.operationId, command.occurredAt, command.evidence);
  }
  async dispositionIn(context: ExceptionsContext, order: Order, incident: Incident, disposition: Disposition, operationId: string, occurredAt: string, evidence: string,
    measurements?: Disposition["uncollectedUnloadMeasurements"]) {
    const unloading = disposition.kind === "reverse_uncollected", unloadingCustodian = unloading ? uncollectedCustodian(disposition)?.custodianEnterpriseId : undefined;
    if (unloading && (!unloadingCustodian || !measurements || measurements.length !== disposition.lines.length || new Set(measurements.map(row => row.positionId)).size !== measurements.length))
      return planConflict("现场卸货须逐行提供本批真实计量");
    await this.lock(context, order, disposition.lines.map(value => value.positionId)); const facts = await this.facts(context, order), changes: ExceptionCargoRecord[] = [], from: CargoMovement["from"] = [], to: CargoMovement["to"] = [];
    for (const line of disposition.lines) {
      const position = facts.positions.find(value => value.id === line.positionId); expectPlanRevision(position, line.expectedRevision);
      if (!position) planConflict("原处置数量位置不存在"); this.occurrence(position, facts.movements, occurredAt);
      const hold = line.holdId ? facts.holds.find(value => value.id === line.holdId) : null;
      if (line.holdId && (!hold || hold.state !== "frozen" || hold.sourceId !== incident.id || hold.positionId !== position.id || compare(decimal(hold.quantity), decimal(line.quantity)) !== 0)) planConflict("仅可处置本异常完整原冻结，不得借此释放其他质量或签收冻结");
      if (unloading) {
        const origin = disposition.reverseArrangement?.source.lines.find(source => source.positionId === position.id)?.uncollectedOrigin,
          actual = measurements?.find(value => value.positionId === position.id);
        if (!origin || !hold || hold.id !== origin.holdId || hold.revision !== origin.holdRevision || !actual
          || origin.heldPositionRevision !== position.revision || position.location.kind !== "waybill" || position.location.phase !== "arrived"
          || position.location.waybillId !== origin.waybillId || origin.incidentId !== incident.id || !disposition.node)
          return planConflict("退运卸货须沿原到站保管位置、未提货冻结和准确现场计量");
        const bill = await context.store.waybills.get("waybill", origin.waybillId);
        if (!bill) return planConflict("本批原到站运单缺失");
        await assertUncollectedUnpackedIn(context, order, bill, new Set([position.id]), facts.movements);
        this.measured(position, { positionId: position.id, delivered: line.quantity, refused: "0", shortage: "0", damagedDelivered: "0",
          measurement: actual.measurement, evidence }, occurredAt);
      }
      const free = positionAvailability(position, facts.reservations, facts.holds).free;
      if (compare(positive(line.quantity, position.unit), hold ? add(free, decimal(hold.quantity)) : free) > 0) planConflict("处置量超过原位置可用量");
      if (hold) changes.push({ kind: "hold", value: this.release(context, order, hold, evidence) });
      if (disposition.kind === "release") {
        if (!hold || !["node", "waybill"].includes(position.location.kind)) planConflict("解除异常须有本异常的原在库或保管冻结");
        changes.push({ kind: "position", value: this.touch(context, order, position) }); continue;
      }
      if (disposition.kind === "reverse_delivery" ? position.location.kind !== "delivered"
        : !["node", "waybill"].includes(position.location.kind)) planConflict("原位置状态不能执行本次逆向或损失处置");
      if (position.location.kind === "waybill" && position.location.phase !== "arrived" && disposition.kind !== "confirmed_loss") planConflict("退回须先有实际到达，不可将途中数量提前确认为退回");
      if (disposition.kind === "reverse_delivery" && !disposition.node) planConflict("已交付退回须登记真实重收节点");
      const target = this.position(context, order, position, line.quantity, disposition.kind === "reverse_delivery" || unloading ? { kind: "node", node: disposition.node! }
        : { kind: disposition.kind === "confirmed_loss" ? "lost" : "returned", evidenceId: disposition.id });
      // 平台合同企业登记自己从收货人处实际重收；不得把此前承运企业继续写成重收后的保管方。
      if (disposition.kind === "reverse_delivery") {
        if ("projectId" in target) target.custodianEnterpriseId = order.enterpriseId;
        else target.reverseCustody = { enterpriseId: order.enterpriseId, sourceFlowId: null, receivingFlowId: null, receivingCommissionId: null };
      }
      if (unloading) {
        target.uncollectedReturnId = disposition.id;
        if ("projectId" in target) {
          target.custodianEnterpriseId = unloadingCustodian!;
          target.sourceFlowId = null;
          delete target.receivingFlowId; delete target.receivingCommissionId;
        } else target.reverseCustody = { enterpriseId: unloadingCustodian!, sourceFlowId: null, receivingFlowId: null, receivingCommissionId: null };
      }
      changes.push({ kind: "position", value: target }, { kind: "position", value: { ...this.touch(context, order, position), quantity: quantity(subtract(decimal(position.quantity), decimal(line.quantity))) } });
      from.push(this.line(position, line.quantity)); to.push(this.line(target));
    }
    let movementId: string | null = null;
    if (from.length) {
      const movement = this.movement(context, order, { operationId, movementType: unloading ? "unload" : disposition.kind === "reverse_delivery" ? "reverse_delivery" : disposition.kind === "confirmed_loss" ? "loss" : "return",
        source: { kind: "exception", id: disposition.id, revision: disposition.revision + 1 }, reversedMovementId: null, from, to, occurredAt, evidence, measurement: null });
      if (unloadingCustodian && unloadingCustodian !== order.enterpriseId) {
        if ("projectId" in movement) movement.actorEnterpriseId = unloadingCustodian;
        else movement.reverseActorEnterpriseId = unloadingCustodian;
      }
      movementId = movement.id; changes.push({ kind: "movement", value: movement });
    }
    await this.save(context, order, changes); return { movementId, targetPositionIds: to.map(value => value.positionId) };
  }
}
