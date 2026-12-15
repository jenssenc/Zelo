/** 运单沿真实直接合同或原委托办理；旧合同/项目货物在同一事务分流，实际发生与登记时间分别保存。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { add, compare, decimal, exact, multiply } from "../billing/decimal";
import { CargoExecutionTransactions } from "../transport-plans/execution";
import { expectPlanRevision } from "../transport-plans/context";
import { assertCargoLines, planConflict, positive, sumQuantity, validateMeasurement } from "../transport-plans/rules";
import { AssignWaybill, LoadWaybill, SaveWaybill, TripOccurrence, WaybillAction, WaybillSchema, type ExecutionOccurrence, type Waybill, type WaybillRecord } from "./contracts";
import type { WaybillsContext } from "./ports";
import { WaybillsWorkflow } from "./context";
import { WaybillResources } from "./resources";

export class WaybillLifecycle {
  readonly cargo: CargoExecutionTransactions;
  constructor(readonly workflow: WaybillsWorkflow, readonly resources: WaybillResources) { this.cargo = new CargoExecutionTransactions(workflow.clock); }
  cargoContext(context: WaybillsContext) { return { tenantId: context.access.tenantId, userId: context.access.userId, repository: context.store.transportPlans }; }
  async scope(context: WaybillsContext, operatorEnterpriseId: string, value: Waybill, dispatch = false) {
    if (value.operatorEnterpriseId !== operatorEnterpriseId) planConflict("只有原受托承运企业可办理该运单");
    return this.workflow.gates(context, value, dispatch);
  }
  private async quantities(context: WaybillsContext, value: Waybill) {
    const { order, commission, plan } = await this.workflow.basis(context, value);
    assertCargoLines(order, value.cargo); const flow = plan.flows.find(candidate => candidate.id === value.flowId);
    if (!flow || flow.segmentId !== value.segmentId) planConflict("运单批次不属于原计划段");
    const other = (await context.store.waybills.waybills({ orderId: value.orderId })).filter(candidate => candidate.id !== value.id && !["draft", "cancelled", "deleted"].includes(candidate.state));
    for (const line of value.cargo) {
      const commissionLine = commission?.cargo.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit), flowLine = flow!.cargo.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit);
      const commissioned = sumQuantity(other.filter(candidate => commission && candidate.commissionId === commission.id).flatMap(candidate => candidate.cargo).filter(candidate => candidate.lineId === line.lineId), candidate => candidate.quantity);
      const allocated = sumQuantity(other.filter(candidate => candidate.flowId === flow!.id).flatMap(candidate => candidate.cargo).filter(candidate => candidate.lineId === line.lineId), candidate => candidate.quantity);
      if (commission && (!commissionLine || compare(add(commissioned, decimal(line.quantity)), decimal(commissionLine.quantity)) > 0)
        || !flowLine || compare(add(allocated, decimal(line.quantity)), decimal(flowLine.quantity)) > 0) planConflict("本运单超出原执行依据或批次流剩余承运量");
    }
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveWaybill.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:manage", "save_waybill", command.id ?? command.commissionId ?? command.orderId, command, true, async context => {
      const source = await workflow.prepareBasis(context, enterpriseId, command), { order, commission, segment, plan } = source,
        previous = command.id ? await workflow.get(context, "waybill", command.id) : undefined;
      expectPlanRevision(previous, command.expectedRevision);
      if (previous && (previous.operatorEnterpriseId !== enterpriseId || previous.orderId !== order.id || previous.commissionId !== (commission?.id ?? null)
        || previous.planId !== plan.id || previous.projectExecution?.projectId !== command.projectExecution?.projectId || previous.state !== "draft")) planConflict("只能编辑原执行关系下尚未分派的运单草稿");
      if (command.sender.node?.id !== segment.from.id || command.sender.node.version !== segment.from.version
        || command.receiver.node?.id !== segment.to.id || command.receiver.node.version !== segment.to.version) planConflict("运单装卸联系人须关联原段起讫节点版本");
      if (segment.mode === "air" ? command.airChargeableWeightKg === null || !command.chargeableWeightEvidence : command.airChargeableWeightKg !== null || command.chargeableWeightEvidence !== null) planConflict("航空计费重量单独留依据，其他方式不能伪填航空计费重");
      for (const line of command.cargo) {
        positive(line.quantity, line.unit);
        if (line.unit === "tonne" && (line.weightTonnes === null || compare(decimal(line.weightTonnes), decimal(line.quantity)) !== 0)
          || line.unit === "kg" && (line.weightTonnes === null || compare(multiply(decimal(line.weightTonnes), exact(1000n)), decimal(line.quantity)) !== 0)
          || line.unit === "m3" && (line.volumeM3 === null || compare(decimal(line.volumeM3), decimal(line.quantity)) !== 0)) planConflict("运单计量须与本行运输单位一致");
        if (line.containerIds.length && !line.containerType) planConflict("箱货分配须有原箱型和真实箱标识");
      }
      const value = WaybillSchema.parse({ ...workflow.stamp(context, order.enterpriseId, previous), operatorEnterpriseId: enterpriseId, orderId: order.id, orderNumber: order.internalNumber,
        planId: plan.id, segmentId: segment.id, flowId: command.flowId, commissionId: commission?.id ?? null, commissionVersion: commission?.version ?? null, number: command.number,
        ...(command.projectExecution ? { projectExecution: command.projectExecution } : {}),
        mode: segment.mode, state: "draft", tripId: null, cargo: command.cargo, sender: command.sender, receiver: command.receiver,
        airChargeableWeightKg: command.airChargeableWeightKg, chargeableWeightEvidence: command.chargeableWeightEvidence,
        cargoReservationIds: [], custodyPositionIds: [], assignedAt: null, acceptedBy: null, acceptedAt: null, loadedAt: null, departedAt: null, arrivedAt: null,
        loadingMeasurements: [], occurrences: previous?.occurrences ?? [], evidence: command.evidence, externalConnection: "not_connected" });
      await this.quantities(context, value); await context.store.waybills.save({ kind: "waybill", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_waybill", [{ kind: "waybill", value }]);
    });
  }
  assign(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = AssignWaybill.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:manage", "assign_waybill", id, command, true, async context => {
      const previous = await workflow.get(context, "waybill", id), trip = await workflow.get(context, "trip", command.tripId);
      expectPlanRevision(previous, command.expectedRevision); expectPlanRevision(trip, command.expectedTripRevision);
      if (previous.state !== "draft" || trip.enterpriseId !== enterpriseId || trip.state !== "scheduled") planConflict("须选择未分派运单及本企业已预留资源的趟次");
      const scope = await this.scope(context, enterpriseId, previous), { commission, segment } = scope;
      if (trip.assignment.mode !== previous.mode || trip.from.id !== segment.from.id || trip.from.version !== segment.from.version || trip.to.id !== segment.to.id || trip.to.version !== segment.to.version
        || Date.parse(trip.departureAt) < Date.parse(segment.departureFrom) || Date.parse(trip.departureAt) > Date.parse(segment.departureUntil)
        || Date.parse(trip.arrivalAt) > Date.parse(segment.arrivalUntil)) planConflict("趟次方式、区间或时限不符合原执行依据");
      if (commission?.arrangement === "delegated" && commission.supplierEnterpriseId === null && trip.actualCarrierPartyId !== commission.supplier?.id) planConflict("外部委托必须沿原直接受托方的真实执行资源安排");
      await this.quantities(context, previous);
      for (const line of previous.cargo) if (compare(sumQuantity(command.allocations.filter(value => value.lineId === line.lineId), value => value.quantity), decimal(line.quantity)) !== 0) planConflict("节点领用须完整覆盖本运单货物数量");
      if (command.allocations.some(value => !previous.cargo.some(line => line.lineId === value.lineId))) planConflict("领用包含本运单之外的货物");
      const reservations = scope.project ? await workflow.projects().execution.reserveIn(context, enterpriseId, scope.project.reference, id, command.allocations, command.evidence)
        : await this.cargo.reserveIn(this.cargoContext(context), scope.order, scope.plan, previous.segmentId, id, command.allocations, command.evidence);
      const capacities = await this.resources.reserveCargoIn(context, previous, trip, command.capacities, command.evidence, command.operationId, command.bookingId), now = workflow.clock().toISOString();
      const value: Waybill = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "planned", tripId: trip.id,
        cargoReservationIds: reservations.map(value => value.id), assignedAt: now, acceptedBy: context.access.userId, acceptedAt: now, evidence: command.evidence };
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "assign_waybill", [{ kind: "waybill", value }, ...capacities]);
      await workflow.event(context, command.operationId, value, "waybill_assigned", command.evidence); return receipt;
    });
  }
  occurrence(value: Waybill, action: "load" | "unload" | "depart" | "arrive", occurrence: ExecutionOccurrence) {
    const now = this.workflow.clock().toISOString(), previous = value.occurrences[value.occurrences.length - 1];
    if (Date.parse(occurrence.occurredAt) > Date.parse(now) || previous && Date.parse(occurrence.occurredAt) < Date.parse(previous.occurredAt)) planConflict("实际运输事件不能在未来或早于原执行事实，迟到更正须沿原异常流程");
    return { ...occurrence, action, recordedAt: now };
  }
  load(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = LoadWaybill.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:execute", "load_waybill", id, command, false, async context => {
      const previous = await workflow.get(context, "waybill", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "planned" || !previous.tripId) planConflict("运单须先分派货物和资源才能装载");
      const scope = await this.scope(context, enterpriseId, previous), trip = await workflow.get(context, "trip", previous.tripId);
      if (trip.state !== "scheduled") planConflict("原趟次已经发运或不可装载");
      if (Date.parse(command.occurrence.occurredAt) < Date.parse(trip.loadFrom) || Date.parse(command.occurrence.occurredAt) > Date.parse(trip.departureAt)) planConflict("实际装载不在原趟次安排内，须先办理真实调整");
      await this.resources.checkTripIn(context, trip, true, true);
      if (new Set(command.measurements.map(value => value.lineId)).size !== command.measurements.length || command.measurements.length !== previous.cargo.length) planConflict("装载须逐行提供唯一真实计量");
      for (const line of previous.cargo) {
        const measured = command.measurements.find(value => value.lineId === line.lineId)?.measurement;
        if (!measured) planConflict("缺少货物装载计量"); validateMeasurement(measured!, command.occurrence.occurredAt, workflow.clock());
        if (line.weightTonnes === null || measured!.net === null || compare(multiply(decimal(measured!.net), exact(measured!.weightUnit === "tonne" ? 1000n : 1n)), multiply(decimal(line.weightTonnes), exact(1000n))) !== 0
          || line.volumeM3 !== null && (measured!.volumeM3 === null || compare(decimal(measured!.volumeM3), decimal(line.volumeM3)) !== 0)) planConflict("实测装载量与原容量预留不一致，须先重新分配，不能悄悄超装");
      }
      const occurrence = this.occurrence(previous, "load", command.occurrence);
      if (!workflow.dependencies.handovers) planConflict("原场站交接和作业参加者尚未接通，不能确认装载");
      await workflow.dependencies.handovers.assertLoadIn(context, previous, command.occurrence.occurredAt);
      if (!workflow.dependencies.containers) planConflict("原箱货参加者尚未接入，不能核实本次实装货物");
      await workflow.dependencies.containers!.assertLoadIn(context, previous, command.occurrence.occurredAt);
      const custody = scope.project ? await workflow.projects().execution.loadIn(context, enterpriseId, scope.project.reference, id, previous.revision + 1,
        previous.cargoReservationIds, command.operationId, command.occurrence.occurredAt, command.evidence)
        : await this.cargo.loadIn(this.cargoContext(context), scope.order, id, previous.revision + 1, previous.cargoReservationIds, command.operationId, command.occurrence.occurredAt, command.evidence);
      const capacities = await this.resources.setCapacityStateIn(context, { waybillId: id }, "occupied", command.evidence);
      capacities.push(...await this.resources.setCapacityStateIn(context, { tripId: trip.id, physicalOnly: true }, "occupied", command.evidence));
      const value: Waybill = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "loaded", loadedAt: command.occurrence.occurredAt,
        custodyPositionIds: custody.map(value => value.id), loadingMeasurements: command.measurements, occurrences: [...previous.occurrences, occurrence], evidence: command.evidence };
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, "load_waybill", [{ kind: "waybill", value }, ...capacities]);
      await workflow.event(context, command.operationId, value, "waybill_loaded", command.evidence); return receipt;
    });
  }
  unload(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = TripOccurrence.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:execute", "unload_waybill", id, command, false, async context => {
      const previous = await workflow.get(context, "waybill", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.operatorEnterpriseId !== enterpriseId || previous.state !== "loaded" || !previous.tripId) planConflict("只可将本企业未发运已装货物真实卸回原节点");
      const scope = await workflow.basis(context, previous, "release"), trip = await workflow.get(context, "trip", previous.tripId);
      if (trip.state !== "scheduled") planConflict("已发运货物须按原异常处置，不能直接卸回起点");
      const occurrence = this.occurrence(previous, "unload", command.occurrence);
      if (scope.project) await workflow.projects().execution.unloadIn(context, enterpriseId, scope.project.reference, id, previous.revision + 1, command.operationId, command.occurrence.occurredAt, command.evidence);
      else await this.cargo.unloadIn(this.cargoContext(context), scope.order, id, previous.revision + 1, command.operationId, command.occurrence.occurredAt, command.evidence);
      const capacities = await this.resources.setCapacityStateIn(context, { waybillId: id }, "released", command.evidence, command.operationId);
      const value: Waybill = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "draft", tripId: null, loadedAt: null,
        cargoReservationIds: [], custodyPositionIds: [], loadingMeasurements: [], assignedAt: null, acceptedBy: null, acceptedAt: null, occurrences: [...previous.occurrences, occurrence], evidence: command.evidence };
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision); return workflow.result(context, enterpriseId, command.operationId, "unload_waybill", [{ kind: "waybill", value }, ...capacities]);
    });
  }
  cancel(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, remove = false) {
    const command = WaybillAction.parse(input), { workflow } = this, action = remove ? "delete_draft" : "cancel_waybill";
    return workflow.change(principal, enterpriseId, "waybills:manage", action, id, command, false, async context => {
      const previous = await workflow.get(context, "waybill", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.operatorEnterpriseId !== enterpriseId || !["draft", "planned"].includes(previous.state) || remove && (previous.state !== "draft" || previous.occurrences.length || previous.assignedAt)) planConflict("接受或已执行运单不能删除；已装载须先真实卸回，部分执行沿异常取消余量");
      const records: WaybillRecord[] = [];
      if (previous.state === "planned") {
        const scope = await workflow.basis(context, previous, "release");
        if (scope.project) await workflow.projects().execution.releaseIn(context, enterpriseId, scope.project.reference, id, previous.cargoReservationIds, command.evidence);
        else await this.cargo.releaseIn(this.cargoContext(context), scope.order, id, previous.cargoReservationIds, command.evidence);
        records.push(...await this.resources.setCapacityStateIn(context, { waybillId: id }, "released", command.evidence, command.operationId));
      }
      const value: Waybill = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: remove ? "deleted" : "cancelled", evidence: command.evidence };
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision); const receipt = workflow.result(context, enterpriseId, command.operationId, action, [{ kind: "waybill", value }, ...records]);
      if (!remove && previous.assignedAt) await workflow.event(context, command.operationId, value, "waybill_cancelled", command.evidence); return receipt;
    });
  }
}
