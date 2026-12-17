/** 场站存储参加原交接事务；预留独立于库存，实收依原位置账，释放须有实际离库事实。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, divide, exact } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, quantity } from "../transport-plans/rules";
import { handoverDenied, type HandoversWorkflow } from "./context";
import type { Handover } from "./contracts";
import type { HandoversContext } from "./ports";
import { SaveStation, SaveStationStay, StationAction, StationSchema, StationStaySchema, type Station, type StationStay } from "./station-contracts";
import { checkStationStorage, stationCapacity, stationWindow, validateStation } from "./station-rules";
import { assertStationQualifications } from "./station-safety";
import { sameSharedBoxArrival } from "./whole-box-contracts";
import { sharedBoxArrivalIn } from "./whole-box-transfer";

export class HandoverStations {
  constructor(readonly workflow: HandoversWorkflow) {}
  async station(context: HandoversContext, id: string, enterpriseId: string, active = true) {
    const station = await this.workflow.get(context, "station", id);
    if (station.operatorEnterpriseId !== enterpriseId || station.enterpriseId !== enterpriseId) handoverDenied("场站经营能力不属于当前办理企业");
    if (active && station.state !== "active") planConflict("原场站经营能力未启用或已停用");
    const node = await context.store.transportResources.version(station.node), current = await context.store.transportResources.get(station.node.id);
    if (!node || !current || node.tenantId !== station.tenantId || node.enterpriseId !== null || node.data.kind !== "node"
      || active && (current.publishedVersion !== station.node.version || ["withdrawn", "deleted"].includes(current.state))) planConflict("场站须沿真实原公共节点版本，不能虚构企业节点归属");
    return station;
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveStation.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_station", command.id ?? command.node.id, command, async context => {
      const enterprise = await workflow.enterprise(context, enterpriseId, "handovers:manage", true);
      if (enterprise.state !== "active") planConflict("停用企业不能新增或变更经营能力");
      const previous = command.id ? await workflow.get(context, "station", command.id) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous) {
        if (previous.operatorEnterpriseId !== enterpriseId || previous.node.id !== command.node.id) handoverDenied("场站只能在本企业原节点上修订");
        const stays = await context.store.handovers.stationRecords(previous.id, "stay"), tasks = await context.store.handovers.stationRecords(previous.id, "task");
        if (stays.some(value => ["reserved", "received"].includes(value.state)) || tasks.some(value => !["draft", "cancelled", "completed"].includes(value.state))) planConflict("场站仍有存储或作业承诺，先按原动作处理后再修订能力");
      }
      const node = await context.store.transportResources.version(command.node), current = await context.store.transportResources.get(command.node.id);
      if (!node || !current || node.tenantId !== context.access.tenantId || node.enterpriseId !== null || node.data.kind !== "node" || current.publishedVersion !== command.node.version
        || ["withdrawn", "deleted"].includes(current.state)) planConflict("场站经营档案须关联当前已发布公共节点");
      const { operationId: _operation, id: _id, expectedRevision: _expected, ...fields } = command;
      const value = StationSchema.parse({ ...fields, ...workflow.stamp(context, previous), orderId: null, enterpriseId, operatorEnterpriseId: enterpriseId, state: "draft", connectionStatus: "not_connected" });
      validateStation(value); await context.store.handovers.save({ kind: "station", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_station", { kind: "station", value });
    });
  }
  setActive(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, active: boolean) {
    const command = StationAction.parse(input), { workflow } = this, action = active ? "activate_station" : "suspend_station";
    return workflow.change(principal, enterpriseId, "handovers:manage", action, id, command, async context => {
      const previous = await this.station(context, id, enterpriseId, false); expectPlanRevision(previous, command.expectedRevision);
      if (active && previous.state !== "draft" || !active && previous.state !== "active") planConflict("场站须按草稿启用、启用后停用的原顺序办理");
      if (active && (await context.store.find(enterpriseId))?.state !== "active") planConflict("企业当前不能启用新的场站经营能力");
      if (active) await assertStationQualifications(context, enterpriseId, workflow.clock().toISOString(), workflow.clock());
      const value: Station = { ...previous, ...workflow.stamp(context, previous), state: active ? "active" : "suspended", evidence: command.evidence };
      validateStation(value); await context.store.handovers.save({ kind: "station", value }, previous.revision);
      return workflow.result(context, enterpriseId, command.operationId, action, { kind: "station", value });
    });
  }
  async stay(context: HandoversContext, id: string, enterpriseId: string) {
    const stay = await this.workflow.get(context, "stay", id);
    if (stay.operatorEnterpriseId !== enterpriseId) handoverDenied("原存储任务不属于当前接收经营企业");
    const source = await this.workflow.waybill(context, stay.waybillId);
    if (stay.projectTransfer && stay.reverseTransfer || JSON.stringify(source.waybill.reverseExecution) !== JSON.stringify(stay.reverseTransfer?.source)
      || stay.reverseTransfer && stay.reverseTransfer.receiverEnterpriseId !== enterpriseId) handoverDenied("原逆向存储来源与接收企业不符");
    await this.workflow.receiver(context, stay.orderId, stay.node, enterpriseId, stay.receiverCommissionId, false, stay.reverseTransfer?.receiver ?? stay.projectTransfer?.receiver); return stay;
  }
  saveStay(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveStationStay.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "save_station_stay", command.id ?? command.stationId, command, async context => {
      const station = await this.station(context, command.stationId, enterpriseId); expectPlanRevision(station, command.expectedStationRevision);
      const { order, waybill, segment } = await workflow.waybill(context, command.waybillId);
      if (segment.to.id !== station.node.id || segment.to.version !== station.node.version || ["cancelled", "deleted", "completed"].includes(waybill.state)) planConflict("存储预告须关联到达本节点的原有效运单");
      await workflow.receiver(context, order.id, station.node, enterpriseId, command.receiverCommissionId, true, command.receiverExecution);
      const projectTransfer = await workflow.transfer(context, waybill, enterpriseId, command.receiverCommissionId, command.receiverExecution),
        reverseTransfer = await workflow.reverseTransfer(context, waybill, enterpriseId, command.receiverCommissionId, command.receiverExecution);
      const previous = command.id ? await this.stay(context, command.id, enterpriseId) : undefined; expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.stationId !== station.id || previous.waybillId !== waybill.id
        || JSON.stringify(previous.projectTransfer) !== JSON.stringify(projectTransfer)
        || JSON.stringify(previous.reverseTransfer) !== JSON.stringify(reverseTransfer))) planConflict("只能编辑原同场站同运单同执行关系的存储草稿");
      stationWindow(station, command.from, command.until); stationCapacity(station, command.reservedCapacity);
      if (!command.reservedCapacity.some(value => compare(decimal(value.quantity), exact(0n)) > 0)) planConflict("存储预留须有真实占用维度");
      const box = command.sharedBoxId ? await sharedBoxArrivalIn(context, waybill, command.sharedBoxId) : undefined;
      if (box && (projectTransfer || reverseTransfer || order.projectScope)) planConflict("当前共同储位只接受原单合同运单的真实箱货关系");
      if (previous && (Boolean(previous.sharedBox) !== Boolean(box) || box && !sameSharedBoxArrival(previous.sharedBox, box.arrival)))
        planConflict("原储位草稿不能更换共同整箱关联");
      const teu = command.reservedCapacity.find(row => row.unit === "teu");
      if (box && teu && compare(decimal(teu.quantity), decimal(box.teu)) < 0) planConflict("共同储位不得少于原箱实际TEU");
      const value = StationStaySchema.parse({ ...workflow.stamp(context, previous), enterpriseId: order.enterpriseId, operatorEnterpriseId: enterpriseId, orderId: order.id,
        stationId: station.id, stationRevision: station.revision, node: station.node, state: "draft", waybillId: waybill.id, receiverCommissionId: command.receiverCommissionId,
        ...(box ? { sharedBox: box.arrival } : {}),
        ...(projectTransfer ? { projectTransfer } : {}), ...(reverseTransfer ? { reverseTransfer } : {}),
        from: command.from, until: command.until, locationCode: command.locationCode, reservedCapacity: command.reservedCapacity, occupiedCapacity: [], handoverId: null, positionIds: [],
        receivedAt: null, releasedAt: null, qualificationEvidence: [], evidence: command.evidence });
      await context.store.handovers.save({ kind: "stay", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_station_stay", { kind: "stay", value });
    });
  }
  reserve(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = StationAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "reserve_station_stay", id, command, async context => {
      const previous = await this.stay(context, id, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "draft") planConflict("只能提交原存储草稿");
      const station = await this.station(context, previous.stationId, enterpriseId); expectPlanRevision(station, previous.stationRevision);
      await workflow.receiver(context, previous.orderId, station.node, enterpriseId, previous.receiverCommissionId, true, previous.reverseTransfer?.receiver ?? previous.projectTransfer?.receiver);
      const { order, waybill } = await workflow.waybill(context, previous.waybillId);
      const stays = await context.store.handovers.stationRecords(station.id, "stay");
      if (previous.sharedBox) {
        const { arrival } = await sharedBoxArrivalIn(context, waybill, previous.sharedBox.container.id);
        if (!sameSharedBoxArrival(previous.sharedBox, arrival) || stays.some(row => row.id !== previous.id && row.waybillId === waybill.id
          && sameSharedBoxArrival(row.sharedBox, arrival) && ["reserved", "received"].includes(row.state))) planConflict("原运单已有同箱有效预留或共同储位来源已变化");
      }
      if (order.payload.kind !== "transport") planConflict("原运单缺少运输货物");
      const lines = order.payload.cargo.filter(value => waybill.cargo.some(row => row.lineId === value.lineId));
      if (!lines.length || lines.some(value => value.dangerousGoods === "unknown")) planConflict("存储货物危险性尚未核清");
      const qualificationEvidence = await assertStationQualifications(context, enterpriseId, previous.until, workflow.clock(), lines.some(value => value.dangerousGoods === "yes"));
      if (Date.parse(previous.until) <= workflow.clock().getTime()) planConflict("存储预留不能提交已经结束的计划窗口");
      const value: StationStay = { ...previous, ...workflow.stamp(context, previous), state: "reserved", qualificationEvidence, evidence: command.evidence };
      checkStationStorage(station, stays, value, workflow.clock());
      await context.store.handovers.save({ kind: "stay", value }, previous.revision); return workflow.result(context, enterpriseId, command.operationId, "reserve_station_stay", { kind: "stay", value });
    });
  }
  async receiveIn(context: HandoversContext, handover: Handover, accepted: Handover["accepted"], receivedAt: string, positionIds: string[], sharedOccupancy?: "primary" | "member") {
    if (!handover.stationStayId || handover.directTarget) return planConflict("场站实收须沿原存储预留");
    const previous = await this.stay(context, handover.stationStayId, handover.receiverEnterpriseId), station = await this.station(context, previous.stationId, previous.operatorEnterpriseId);
    if (previous.state !== "reserved" || previous.waybillId !== handover.waybillId || previous.receiverCommissionId !== handover.receiverCommissionId
      || previous.node.id !== handover.node.id || previous.node.version !== handover.node.version || previous.orderId !== handover.orderId
      || JSON.stringify(previous.projectTransfer) !== JSON.stringify(handover.projectTransfer)
      || JSON.stringify(previous.reverseTransfer) !== JSON.stringify(handover.reverseTransfer)) planConflict("实收须沿本次接收方同运单、节点和执行依据的原存储预留");
    if (Boolean(previous.sharedBox) !== Boolean(sharedOccupancy) || sharedOccupancy && !sameSharedBoxArrival(previous.sharedBox, handover.wholeBoxTransfer?.sharedArrival))
      planConflict("共同储位只允许沿同一原箱的全部双边交接一次实收");
    expectPlanRevision(station, previous.stationRevision); stationWindow(station, receivedAt, previous.until);
    const tasks = await context.store.handovers.stationRecords(station.id, "task");
    for (const line of accepted) {
      const processed = tasks.filter(value => value.stayId === previous.id && value.process === "unload" && value.state === "completed"
        && Date.parse(value.occurrences.find(row => row.action === "complete")!.occurredAt) <= Date.parse(receivedAt))
        .flatMap(value => value.completed).filter(value => value.positionId === line.positionId).reduce((sum, value) => add(sum, decimal(value.quantity)), exact(0n));
      if (compare(processed, decimal(line.acceptedQuantity)) < 0) planConflict("实收前须有该份货物实际卸货完成记录，运单到达不能代替卸货");
    }
    const boxes = handover.wholeBoxTransfer?.boxes;
    const occupiedCapacity = station.storage.map(limit => ({ unit: limit.unit, quantity: quantity(boxes ? boxes.reduce((sum, box) => {
      if (!box.received) return planConflict("场站整箱占用须有本次独立实收依据");
      if (limit.unit === "teu") return add(sum, decimal(box.teu));
      const measurement = box.received.measurement, amount = limit.unit === "tonne" ? measurement?.gross : measurement?.volumeM3;
      if (amount == null) return planConflict("场站需要本箱实测含箱总重或体积；箱内货物未逐件核验不能替代该容量");
      const measured = positive(amount, limit.unit);
      return add(sum, limit.unit === "tonne" && measurement?.weightUnit === "kg" ? divide(measured, exact(1000n)) : measured);
    }, exact(0n)) : accepted.reduce((sum, line) => {
      if (compare(decimal(line.acceptedQuantity), exact(0n)) === 0) return sum;
      const measurement = line.measurement;
      if (limit.unit === "teu") planConflict("箱位占用须由真实箱货区间提供，不能从手填箱数推定");
      const value = limit.unit === "tonne" ? measurement.net : measurement.volumeM3;
      if (value === null) planConflict("实收缺少场站要求的实际重量或体积，不能按零占用");
      return add(sum, limit.unit === "tonne" && measurement.weightUnit === "kg" ? divide(decimal(value), exact(1000n)) : decimal(value));
    }, exact(0n))) }));
    for (const value of occupiedCapacity) if (compare(decimal(value.quantity), decimal(previous.reservedCapacity.find(row => row.unit === value.unit)!.quantity)) > 0) planConflict("实际实收超过已确认存储预留，须先重新安排容量");
    const empty = positionIds.length === 0;
    const value: StationStay = { ...previous, ...this.workflow.stamp(context, previous), state: empty ? "released" : "received", handoverId: handover.id,
      occupiedCapacity: sharedOccupancy === "member" ? [] : occupiedCapacity, positionIds, receivedAt, releasedAt: empty ? this.workflow.clock().toISOString() : null };
    if (!empty) checkStationStorage(station, await context.store.handovers.stationRecords(station.id, "stay"), value, this.workflow.clock());
    await context.store.handovers.save({ kind: "stay", value }, previous.revision); return value;
  }
  async reverseIn(context: HandoversContext, handover: Handover) {
    if (!handover.stationStayId || handover.directTarget) return planConflict("场站更正须沿原存储预留");
    const previous = await this.stay(context, handover.stationStayId, handover.receiverEnterpriseId);
    if (previous.handoverId !== handover.id || !["received", "released"].includes(previous.state)) planConflict("原实收存储占用不符");
    const tasks = await context.store.handovers.stationRecords(previous.stationId, "task");
    if (tasks.some(value => value.stayId === previous.id && value.process !== "unload" && !["draft", "cancelled"].includes(value.state))) planConflict("实收已进入下游场站作业，须先核清原作业后更正");
    const value: StationStay = { ...previous, ...this.workflow.stamp(context, previous), state: "released", releasedAt: this.workflow.clock().toISOString() };
    await context.store.handovers.save({ kind: "stay", value }, previous.revision); return value;
  }
  release(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = StationAction.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "handovers:manage", "release_station_stay", id, command, async context => {
      const previous = await this.stay(context, id, enterpriseId); expectPlanRevision(previous, command.expectedRevision);
      if (!["reserved", "received"].includes(previous.state)) planConflict("存储预留未生效或已释放");
      const tasks = await context.store.handovers.stationRecords(previous.stationId, "task");
      if (tasks.some(value => value.stayId === id && !["draft", "completed", "cancelled"].includes(value.state))) planConflict("仍有原场站作业占用，先处理作业再释放存储");
      if (previous.state === "reserved" && (await context.store.handovers.records(previous.orderId, "handover")).some(value => value.stationStayId === id && value.state === "submitted")) planConflict("仍有待接收的原双边交接，不能单方释放对应容量");
      if (previous.state === "received") {
        const { positions, movements } = await workflow.cargoFacts(context, previous.orderId), related = new Set(previous.positionIds);
        // 拆合后的保管关系继续沿原移动图核实，不能只看原库位变零就认定货已离站。
        let changed = true;
        while (changed) { changed = false; for (const movement of movements) if (movement.from.some(row => related.has(row.positionId))) for (const row of movement.to) if (!related.has(row.positionId)) { related.add(row.positionId); changed = true; } }
        if (positions.some(value => related.has(value.id) && value.location.kind === "node" && value.location.node.id === previous.node.id && compare(decimal(value.quantity), exact(0n)) > 0)) planConflict("本批或拆合后的货物仍在节点，不能提前释放原存储承诺");
      }
      const value: StationStay = { ...previous, ...workflow.stamp(context, previous), state: "released", releasedAt: workflow.clock().toISOString(), evidence: command.evidence };
      await context.store.handovers.save({ kind: "stay", value }, previous.revision); return workflow.result(context, enterpriseId, command.operationId, "release_station_stay", { kind: "stay", value });
    });
  }
}
