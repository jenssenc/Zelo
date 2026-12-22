/** 运单沿真实直接合同或原委托办理；旧合同/项目货物在同一事务分流，实际发生与登记时间分别保存。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { add, compare, decimal, exact, multiply } from "../billing/decimal";
import { CargoExecutionTransactions } from "../transport-plans/execution";
import { expectPlanRevision } from "../transport-plans/context";
import { assertCargoAgainst, assertCargoLines, planConflict, positive, sumQuantity, validateMeasurement } from "../transport-plans/rules";
import { AssignWaybill, LoadWaybill, SaveWaybill, TripOccurrence, WaybillAction, WaybillSchema, type DirectLoadTargetQuery,
  type ExecutionOccurrence, type Trip, type Waybill, type WaybillReceipt, type WaybillRecord } from "./contracts";
import type { WaybillsContext } from "./ports";
import { waybillDenied, waybillOperationFingerprint, WaybillsWorkflow, type WaybillBasis } from "./context";
import { WaybillResources } from "./resources";
import { assertBoxLoadIn, placeDirectBoxes, type DirectMeasuredBox } from "./box-capacity";
import { assertRailwayCancellation, assertRailwayTransportIn, railwayRestorationIn } from "./rail-requests/gates";
import { allocateRailwayGoodsIn, restoreRailwayGoodsIn } from "./rail-requests/cargo";
import type { ConfirmProjectDirectTransfer } from "../handovers/direct-transfer-contracts";

interface DirectLoadSources { handovers: { id: string; revision: number }[]; positionIds: string[]; publish(): Promise<void> }
interface DirectBoxTransfer { measured: DirectMeasuredBox[]; apply(): Promise<DirectLoadSources> }

export class WaybillLifecycle {
  readonly cargo: CargoExecutionTransactions;
  constructor(readonly workflow: WaybillsWorkflow, readonly resources: WaybillResources) { this.cargo = new CargoExecutionTransactions(workflow.clock); }
  cargoContext(context: WaybillsContext) { return { tenantId: context.access.tenantId, userId: context.access.userId, repository: context.store.transportPlans }; }
  async scope(context: WaybillsContext, operatorEnterpriseId: string, value: Waybill, dispatch = false) {
    if (value.operatorEnterpriseId !== operatorEnterpriseId) planConflict("只有原受托承运企业可办理该运单");
    return this.workflow.gates(context, value, dispatch);
  }
  private async quantities(context: WaybillsContext, value: WaybillBasis & Pick<Waybill, "cargo">) {
    const { order, commission, plan, reverse } = await this.workflow.basis(context, value);
    if (reverse) assertCargoAgainst(reverse.flow.cargo, value.cargo); else assertCargoLines(order, value.cargo);
    const flow = plan.flows.find(candidate => candidate.id === value.flowId);
    if (!flow || flow.segmentId !== value.segmentId) planConflict("运单批次不属于原计划段");
    const other = (await context.store.waybills.waybills({ orderId: value.orderId })).filter(candidate => candidate.id !== value.id && (reverse ? candidate.reverseExecution?.pickupId === reverse.reference.pickupId
      && candidate.reverseExecution.sourceHash === reverse.reference.sourceHash : !candidate.reverseExecution) && !["draft", "cancelled", "deleted"].includes(candidate.state));
    for (const line of value.cargo) {
      const commissionLine = commission?.cargo.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit), flowLine = flow!.cargo.find(candidate => candidate.lineId === line.lineId && candidate.unit === line.unit);
      const commissioned = sumQuantity(other.filter(candidate => commission && candidate.commissionId === commission.id).flatMap(candidate => candidate.cargo).filter(candidate => candidate.lineId === line.lineId), candidate => candidate.quantity);
      const allocated = sumQuantity(other.filter(candidate => candidate.flowId === flow!.id).flatMap(candidate => candidate.cargo).filter(candidate => candidate.lineId === line.lineId), candidate => candidate.quantity);
      if (commission && (!commissionLine || compare(add(commissioned, decimal(line.quantity)), decimal(commissionLine.quantity)) > 0)
        || !flowLine || compare(add(allocated, decimal(line.quantity)), decimal(flowLine.quantity)) > 0) planConflict("本运单超出原执行依据或批次流剩余承运量");
    }
    return other.filter(candidate => candidate.flowId === flow!.id || commission && candidate.commissionId === commission.id).map(candidate => ({ id: candidate.id, revision: candidate.revision,
      state: candidate.state, flowId: candidate.flowId, commissionId: candidate.commissionId, cargo: candidate.cargo.filter(line => value.cargo.some(selected => selected.lineId === line.lineId && selected.unit === line.unit)) }))
      .sort((a, b) => a.id.localeCompare(b.id));
  }
  private async saveSourceIn(context: WaybillsContext, enterpriseId: string, command: ReturnType<typeof SaveWaybill.parse>, mode: "lock" | "inspect" = "lock") {
    const { workflow } = this;
    const source = await workflow.prepareBasis(context, enterpriseId, command, mode), { order, commission, segment, plan } = source,
      previous = command.id ? await workflow.get(context, "waybill", command.id) : undefined;
    expectPlanRevision(previous, command.expectedRevision);
    if (previous && (previous.operatorEnterpriseId !== enterpriseId || previous.orderId !== order.id || previous.commissionId !== (commission?.id ?? null)
      || previous.planId !== plan.id || previous.projectExecution?.projectId !== command.projectExecution?.projectId
      || JSON.stringify(previous.reverseExecution) !== JSON.stringify(command.reverseExecution) || previous.state !== "draft")) planConflict("只能编辑原执行关系下尚未分派的运单草稿");
    if (command.sender.node?.id !== segment.from.id || command.sender.node.version !== segment.from.version
      || command.receiver.node?.id !== segment.to.id || command.receiver.node.version !== segment.to.version) planConflict("运单装卸联系人须关联原段起讫节点版本");
    if (segment.mode === "air" ? command.airChargeableWeightKg === null || !command.chargeableWeightEvidence : command.airChargeableWeightKg !== null || command.chargeableWeightEvidence !== null) planConflict("航空计费重量单独留依据，其他方式不能伪填航空计费重");
    if (segment.mode !== "rail" && command.railwayService || command.railwayService === "bulk_request" && command.cargo.some(value => value.containerIds.length)
      || previous?.railwayBookingId && command.railwayService !== previous.railwayService) planConflict("铁路业务类型须符合本段及原请车关系，不能借编辑解除原订舱");
    for (const line of command.cargo) {
      positive(line.quantity, line.unit);
      if (line.unit === "tonne" && (line.weightTonnes === null || compare(decimal(line.weightTonnes), decimal(line.quantity)) !== 0)
        || line.unit === "kg" && (line.weightTonnes === null || compare(multiply(decimal(line.weightTonnes), exact(1000n)), decimal(line.quantity)) !== 0)
        || line.unit === "m3" && (line.volumeM3 === null || compare(decimal(line.volumeM3), decimal(line.quantity)) !== 0)) planConflict("运单计量须与本行运输单位一致");
      if (line.containerIds.length && !line.containerType) planConflict("箱货分配须有原箱型和真实箱标识");
    }
    return { ...source, previous };
  }
  /** 原新建的只读准备；仅核正向合同/委托及拟建内容，不生成运单ID、占量或写收据。 */
  async prepareCreationIn(context: WaybillsContext, enterpriseId: string, input: unknown) {
    const command = SaveWaybill.parse(input), { workflow } = this;
    if (command.id !== undefined || command.expectedRevision !== 0 || command.reverseExecution) planConflict("此入口只准备新建正向运单，编辑或逆向须沿各自原办理");
    await workflow.enterprise(context, enterpriseId, "waybills:manage", true, true); await workflow.enterprise(context, enterpriseId, "waybills:read");
    const source = await this.saveSourceIn(context, enterpriseId, command, "inspect"), { order, commission, plan, segment } = source;
    const basis: WaybillBasis & Pick<Waybill, "cargo"> = { tenantId: context.access.tenantId, enterpriseId: order.enterpriseId, operatorEnterpriseId: enterpriseId,
      orderId: order.id, planId: plan.id, segmentId: segment.id, flowId: command.flowId, mode: segment.mode,
      commissionId: commission?.id ?? null, commissionVersion: commission?.version ?? null, cargo: command.cargo,
      ...(command.projectExecution ? { projectExecution: command.projectExecution } : {}) };
    const usedSources = await this.quantities(context, basis), orderBasis = { id: order.id, revision: order.revision, enterpriseId: order.enterpriseId,
      projectId: order.projectScope?.projectId ?? null }, commissionBasis = commission ? { id: commission.id, enterpriseId: commission.enterpriseId,
        supplierEnterpriseId: commission.supplierEnterpriseId, revision: commission.revision, version: commission.version, state: commission.state } : null,
      planBasis = { id: plan.id, revision: plan.revision, version: plan.version, state: plan.state };
    await workflow.enterprise(context, enterpriseId, "waybills:manage", true, true);
    // 完整内部来源只进入摘要，受托方不因此取得整单报价或其他合同的内容。
    return { tenantId: context.access.tenantId, orderBasis, commissionBasis, planBasis, flowId: command.flowId,
      sourceHash: requestFingerprint({ command, order, commission, plan, project: source.project?.project ?? null, usedSources }) };
  }
  prepareCreation(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "waybills:manage", purpose: "business" }, (store, access) =>
      this.prepareCreationIn(this.workflow.context(principal, { store, access }), enterpriseId, input));
  }
  /** 新建结果按原意图定位；不拿新生成的运单ID替换原命令或重发未知结果。 */
  observeCreation(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    return this.workflow.execution.run({ principal, permission: "waybills:read", purpose: "original_receipt", write: false }, (store, access) =>
      this.observeCreationIn(this.workflow.context(principal, { store, access }), enterpriseId, input));
  }
  async observeCreationIn(context: WaybillsContext, enterpriseId: string, input: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: WaybillReceipt }> {
    const command = SaveWaybill.parse(input), { workflow } = this;
    if (command.id !== undefined || command.expectedRevision !== 0 || command.reverseExecution) planConflict("只可观察本次原正向运单创建号");
    workflow.context(context.principal, context);
    if (context.access.supervisionRead) return waybillDenied("原运单创建号仅向当前企业办理人开放");
    await workflow.enterprise(context, enterpriseId, "waybills:read");
    const operation = await context.store.waybills.operation(command.operationId);
    if (operation.status === "absent") return { status: "unknown" };
    const fingerprint = waybillOperationFingerprint(context.principal, enterpriseId, "waybills:manage", "save_waybill", command.commissionId ?? command.orderId, command);
    if (operation.status !== "recorded" || operation.receipt.actorId !== context.access.userId || operation.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "原创建号已用于其他主体、企业或命令");
    const reference = operation.receipt.records[0];
    if (operation.receipt.enterpriseId !== enterpriseId || operation.receipt.action !== "save_waybill"
      || operation.receipt.records.length !== 1 || reference.kind !== "waybill" || reference.revision !== 1 || reference.state !== "draft")
      throw new MultimodalError("operation_conflict", "原创建收据不是本次唯一运单草稿结果");
    const historical = await context.store.waybills.version("waybill", reference.id, reference.revision);
    if (!historical || historical.id !== reference.id || historical.revision !== reference.revision || historical.tenantId !== context.access.tenantId || historical.operatorEnterpriseId !== enterpriseId || historical.createdBy !== operation.receipt.actorId
      || historical.state !== "draft" || historical.tripId !== null || historical.cargoReservationIds.length || historical.custodyPositionIds.length || historical.assignedAt !== null
      || historical.loadedAt !== null || historical.departedAt !== null || historical.arrivedAt !== null)
      throw new MultimodalError("operation_conflict", "原创建缺少相符的未安排历史版本");
    const { operationId: _operation, expectedRevision: _revision, id: _id, ...expected } = command,
      actual = { orderId: historical.orderId, flowId: historical.flowId, commissionId: historical.commissionId, number: historical.number, cargo: historical.cargo,
        sender: historical.sender, receiver: historical.receiver, airChargeableWeightKg: historical.airChargeableWeightKg,
        chargeableWeightEvidence: historical.chargeableWeightEvidence, evidence: historical.evidence,
        ...(historical.projectExecution ? { projectExecution: historical.projectExecution } : {}), ...(historical.railwayService ? { railwayService: historical.railwayService } : {}) };
    if (requestFingerprint(actual) !== requestFingerprint(expected)) throw new MultimodalError("operation_conflict", "原创建历史内容与当次命令不一致");
    await workflow.assertReceipt(context, operation.receipt);
    const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = operation.receipt; return { status: "recorded", receipt };
  }
  save(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = SaveWaybill.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:manage", "save_waybill", command.id ?? command.commissionId ?? command.orderId, command, true, async context => {
      const { order, commission, segment, plan, previous } = await this.saveSourceIn(context, enterpriseId, command);
      const value = WaybillSchema.parse({ ...workflow.stamp(context, order.enterpriseId, previous), operatorEnterpriseId: enterpriseId, orderId: order.id, orderNumber: order.internalNumber,
        planId: plan.id, segmentId: segment.id, flowId: command.flowId, commissionId: commission?.id ?? null, commissionVersion: commission?.version ?? null, number: command.number,
        ...(command.projectExecution ? { projectExecution: command.projectExecution } : {}),
        ...(command.reverseExecution ? { reverseExecution: command.reverseExecution } : {}),
        ...(command.railwayService ? { railwayService: command.railwayService } : {}),
        ...(previous?.railwayBookingId ? { railwayBookingId: previous.railwayBookingId } : {}),
        mode: segment.mode, state: "draft", tripId: null, cargo: command.cargo, sender: command.sender, receiver: command.receiver,
        airChargeableWeightKg: command.airChargeableWeightKg, chargeableWeightEvidence: command.chargeableWeightEvidence,
        cargoReservationIds: [], custodyPositionIds: [], assignedAt: null, acceptedBy: null, acceptedAt: null, loadedAt: null, departedAt: null, arrivedAt: null,
        loadingMeasurements: [], occurrences: previous?.occurrences ?? [], evidence: command.evidence, externalConnection: "not_connected" });
      await this.quantities(context, value); await context.store.waybills.save({ kind: "waybill", value }, command.expectedRevision);
      return workflow.result(context, enterpriseId, command.operationId, "save_waybill", [{ kind: "waybill", value }]);
    });
  }
  private async assignmentScope(context: WaybillsContext, enterpriseId: string, bill: Waybill, trip: Trip, mode: "lock" | "read" = "lock") {
    if (bill.state !== "draft" || trip.enterpriseId !== enterpriseId || trip.state !== "scheduled") planConflict("须选择未分派运单及本企业已预留资源的趟次");
    if (bill.operatorEnterpriseId !== enterpriseId) planConflict("只有原受托承运企业可办理该运单");
    const scope = mode === "read" ? await this.workflow.inspectLoadGatesIn(context, bill) : await this.workflow.gates(context, bill, false), { commission, segment } = scope;
    if (trip.assignment.mode !== bill.mode || trip.from.id !== segment.from.id || trip.from.version !== segment.from.version
      || trip.to.id !== segment.to.id || trip.to.version !== segment.to.version
      || Date.parse(trip.departureAt) < Date.parse(segment.departureFrom) || Date.parse(trip.departureAt) > Date.parse(segment.departureUntil)
      || Date.parse(trip.arrivalAt) > Date.parse(segment.arrivalUntil)) planConflict("趟次方式、区间或时限不符合原执行依据");
    if (commission?.arrangement === "delegated" && commission.supplierEnterpriseId === null && trip.actualCarrierPartyId !== commission.supplier?.id)
      planConflict("外部委托必须沿原直接受托方的真实执行资源安排");
    return scope;
  }

  /** 交接域用原运单范围和容量规则准备直接装载；容量和业务权限在实际办理时仍须重核。 */
  async inspectDirectLoadTargetIn(context: WaybillsContext, enterpriseId: string, command: DirectLoadTargetQuery) {
    const { workflow } = this;
    await workflow.enterprise(context, enterpriseId, "waybills:read");
    const waybill = await workflow.get(context, "waybill", command.waybillId), trip = await workflow.get(context, "trip", command.tripId);
    expectPlanRevision(waybill, command.expectedRevision); expectPlanRevision(trip, command.expectedTripRevision);
    const scope = await this.assignmentScope(context, enterpriseId, waybill, trip, "read");
    if (waybill.railwayService !== "bulk_request" && command.railwayAllocationOperationId) planConflict("铁路分批批复只能用于原大宗请车运单");
    await assertRailwayTransportIn(workflow, context, waybill, trip, "assign", command.capacities, command.bookingId, command.railwayAllocationOperationId, "read");
    await this.quantities(context, waybill);
    await this.resources.inspectCargoCapacityIn(context, waybill, trip, command.capacities, command.bookingId, command.railwayAllocationOperationId);
    return { waybill, trip, scope };
  }

  assign(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = AssignWaybill.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:manage", "assign_waybill", id, command, true, async context => {
      const previous = await workflow.get(context, "waybill", id), trip = await workflow.get(context, "trip", command.tripId);
      expectPlanRevision(previous, command.expectedRevision); expectPlanRevision(trip, command.expectedTripRevision);
      const scope = await this.assignmentScope(context, enterpriseId, previous, trip);
      if (previous.railwayService !== "bulk_request" && command.railwayAllocationOperationId) planConflict("铁路分批批复只能用于原大宗请车运单");
      const railway = await assertRailwayTransportIn(workflow, context, previous, trip, "assign", command.capacities, command.bookingId, command.railwayAllocationOperationId);
      await this.quantities(context, previous);
      for (const line of previous.cargo) if (compare(sumQuantity(command.allocations.filter(value => value.lineId === line.lineId), value => value.quantity), decimal(line.quantity)) !== 0) planConflict("节点领用须完整覆盖本运单货物数量");
      if (command.allocations.some(value => !previous.cargo.some(line => line.lineId === value.lineId))) planConflict("领用包含本运单之外的货物");
      const reservations = railway ? await allocateRailwayGoodsIn(this, context, scope, railway.booking, id, command.allocations, command.evidence)
        : scope.reverse ? await workflow.reverses().reverseExecution.reserveIn(context, enterpriseId, scope.reverse.reference, id, command.allocations, command.evidence)
        : scope.project ? await workflow.projects().execution.reserveIn(context, enterpriseId, scope.project.reference, id, command.allocations, command.evidence)
        : await this.cargo.reserveIn(this.cargoContext(context), scope.order, scope.plan, previous.segmentId, id, command.allocations, command.evidence);
      const capacities = await this.resources.reserveCargoIn(context, previous, trip, command.capacities, command.evidence, command.operationId, command.bookingId, command.railwayAllocationOperationId, command.boxPlacements),
        boxCapacityTargets = command.capacities.filter(value => value.unit === "teu").map(value => value.target), now = workflow.clock().toISOString();
      const value: Waybill = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "planned", tripId: trip.id,
        ...(boxCapacityTargets.length && { boxCapacityTargets }),
        cargoReservationIds: reservations.map(value => value.id), assignedAt: now, acceptedBy: context.access.userId, acceptedAt: now, evidence: command.evidence };
      if (railway) value.railwayBookingId = railway.booking.id;
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision);
      await this.resources.bookingEventsIn(context, capacities, command.operationId, "booking_allocated", command.evidence);
      const receipt = workflow.result(context, enterpriseId, command.operationId, "assign_waybill", [{ kind: "waybill", value }, ...capacities]);
      await workflow.event(context, command.operationId, value, "waybill_assigned", command.evidence); return receipt;
    });
  }
  /** 同号只核原分配指纹及历史结果，不重新预留货物或容量。 */
  observeAssignment(principal: CorePrincipal, enterpriseId: string, id: string, raw: unknown) {
    const input = AssignWaybill.parse(raw);
    return this.workflow.execution.run({ principal, permission: "waybills:read", purpose: "original_receipt", write: false },
      (store, access) => this.observeAssignmentIn({ principal, store, access }, enterpriseId, id, input));
  }
  async observeAssignmentIn(context: WaybillsContext, enterpriseId: string, id: string, raw: unknown): Promise<{ status: "unknown" } | { status: "recorded"; receipt: WaybillReceipt }> {
    const input = AssignWaybill.parse(raw), workflow = this.workflow;
    workflow.context(context.principal, context);
    if (context.principal.audience !== "operator" || context.access.supervisionRead) return waybillDenied("原运单分配号仅向当前企业办理人开放");
    await workflow.enterprise(context, enterpriseId, "waybills:read");
    const result = await context.store.waybills.operation(input.operationId);
    if (result.status === "absent") return { status: "unknown" };
    const fingerprint = waybillOperationFingerprint(context.principal, enterpriseId, "waybills:manage", "assign_waybill", id, input);
    if (result.status !== "recorded" || result.receipt.actorId !== context.access.userId || result.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "原分配号已用于不同主体、企业或命令");
    const reference = result.receipt.records[0];
    if (result.receipt.enterpriseId !== enterpriseId || result.receipt.action !== "assign_waybill" || reference.kind !== "waybill"
      || reference.id !== id || reference.revision !== input.expectedRevision + 1 || reference.state !== "planned")
      throw new MultimodalError("operation_conflict", "原分配收据与准确运单结果不符");
    const assigned = await context.store.waybills.version("waybill", id, reference.revision);
    if (!assigned || assigned.tenantId !== context.access.tenantId || assigned.operatorEnterpriseId !== enterpriseId
      || assigned.state !== "planned" || assigned.tripId !== input.tripId || assigned.acceptedBy !== result.receipt.actorId || !assigned.assignedAt)
      throw new MultimodalError("operation_conflict", "原分配缺少相符的运单历史版本");
    for (const record of result.receipt.records) {
      const value = await context.store.waybills.version(record.kind, record.id, record.revision);
      if (!value || value.tenantId !== result.receipt.tenantId || value.state !== record.state)
        throw new MultimodalError("operation_conflict", "原分配缺少相符的运单、容量或预订历史");
    }
    await workflow.assertReceipt(context, result.receipt);
    const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
    return { status: "recorded", receipt };
  }
  occurrence(value: Waybill, action: "load" | "unload" | "depart" | "arrive", occurrence: ExecutionOccurrence) {
    const now = this.workflow.clock().toISOString(), previous = value.occurrences[value.occurrences.length - 1];
    if (Date.parse(occurrence.occurredAt) > Date.parse(now) || previous && Date.parse(occurrence.occurredAt) < Date.parse(previous.occurredAt)) planConflict("实际运输事件不能在未来或早于原执行事实，迟到更正须沿原异常流程");
    return { ...occurrence, action, recordedAt: now };
  }
  private async inspectLoadingIn(context: WaybillsContext, previous: Waybill, trip: Trip, command: Pick<ConfirmProjectDirectTransfer, "occurrence" | "measurements">, sealed = false) {
    const { workflow } = this;
    if (trip.state !== "scheduled") planConflict("原趟次已经发运或不可装载");
    if (Date.parse(command.occurrence.occurredAt) < Date.parse(trip.loadFrom) || Date.parse(command.occurrence.occurredAt) > Date.parse(trip.departureAt)) planConflict("实际装载不在原趟次安排内，须先办理真实调整");
    await this.resources.checkTripIn(context, trip, true, true);
    if (sealed) {
      if (command.measurements.length) planConflict("未开箱换装使用整箱实测，不能把箱内清单当逐件装载计量");
      return this.occurrence(previous, "load", command.occurrence);
    }
    if (new Set(command.measurements.map(value => value.lineId)).size !== command.measurements.length || command.measurements.length !== previous.cargo.length) planConflict("装载须逐行提供唯一真实计量");
    for (const line of previous.cargo) {
      const measured = command.measurements.find(value => value.lineId === line.lineId)?.measurement;
      if (!measured) planConflict("缺少货物装载计量"); validateMeasurement(measured!, command.occurrence.occurredAt, workflow.clock());
      if (line.weightTonnes === null || measured!.net === null || compare(multiply(decimal(measured!.net), exact(measured!.weightUnit === "tonne" ? 1000n : 1n)), multiply(decimal(line.weightTonnes), exact(1000n))) !== 0
        || line.volumeM3 !== null && (measured!.volumeM3 === null || compare(decimal(measured!.volumeM3), decimal(line.volumeM3)) !== 0)) planConflict("实测装载量与原容量预留不一致，须先重新分配，不能悄悄超装");
    }
    return this.occurrence(previous, "load", command.occurrence);
  }

  /** 交接域在外层原事务核双方实收；本域仅以本次真实保管、原容量和唯一装载收据落账。 */
  async loadDirectIn(context: WaybillsContext, enterpriseId: string, command: ConfirmProjectDirectTransfer, transferIn: (previous: Waybill) => Promise<DirectLoadSources>,
    prepareBoxesIn?: (previous: Waybill, trip: Trip) => Promise<DirectBoxTransfer>) {
    const { workflow } = this, query = command.target;
    await workflow.enterprise(context, enterpriseId, "waybills:manage", true, true);
    return workflow.changeIn(context, enterpriseId, "waybills:execute", "load_waybill", query.waybillId, command, true, async context => {
      const previous = await workflow.get(context, "waybill", query.waybillId), trip = await workflow.get(context, "trip", query.tripId);
      expectPlanRevision(previous, query.expectedRevision); expectPlanRevision(trip, query.expectedTripRevision);
      const scope = await this.assignmentScope(context, enterpriseId, previous, trip);
      const sealed = !scope.project;
      if (scope.reverse || previous.directLoad || sealed && (!prepareBoxesIn || !command.sealedBoxes?.length
        || previous.cargo.some(line => !line.containerType || !line.containerIds.length))
        || !sealed && (!scope.project!.flow.sources.length || command.sealedBoxes || query.boxPlacements
          || previous.cargo.some(line => line.containerIds.length || line.containerType !== null || line.unit === "container")))
        return planConflict("直接装载须沿原项目散货或普通合同完整在箱的真实前序");
      if (previous.railwayService === "bulk_request" || query.railwayAllocationOperationId)
        return planConflict("铁路大宗须沿原请车货物预留、转配和实装依据办理");
      await this.quantities(context, previous);
      const occurrence = await this.inspectLoadingIn(context, previous, trip, command, sealed);
      const transfer = sealed ? await prepareBoxesIn!(previous, trip) : undefined,
        placed = transfer ? placeDirectBoxes(trip, query.capacities, transfer.measured, query.boxPlacements) : undefined,
        boxCapacityTargets = placed ? query.capacities.filter(row => row.unit === "teu").map(row => row.target) : undefined;
      const reserved = await this.resources.reserveCargoIn(context, previous, trip, query.capacities, command.evidence, command.operationId, query.bookingId,
        undefined, query.boxPlacements, placed);
      const sources = transfer ? await transfer.apply() : await transferIn(previous);
      const positions = (scope.project ? await context.store.transportPlans.projects.records(scope.project.project.id, "position")
        : await context.store.transportPlans.records(previous.orderId, "position"))
        .filter(row => row.location.kind === "waybill" && row.location.waybillId === previous.id && row.location.phase === "loaded" && row.quantity !== "0");
      const selected = new Set(sources.positionIds);
      if (!sources.handovers.length || !selected.size || selected.size !== sources.positionIds.length || selected.size !== positions.length
        || positions.some(row => !selected.has(row.id) || row.tenantId !== previous.tenantId
          || ("projectId" in row ? sealed || row.contractId !== previous.orderId || row.sourceFlowId !== previous.flowId || row.custodianEnterpriseId !== enterpriseId
            : !sealed || row.orderId !== previous.orderId || row.enterpriseId !== previous.enterpriseId || row.reverseCustody)
          || !previous.cargo.some(line => line.lineId === row.lineId && line.unit === row.unit))
        || previous.cargo.some(line => compare(sumQuantity(positions.filter(row => line.lineId === row.lineId && line.unit === row.unit), row => row.quantity), decimal(line.quantity)) !== 0))
        planConflict("双方实际移入的保管量须在下段运单逐行完整对平");
      const capacities = await this.resources.setCapacityStateIn(context, { waybillId: previous.id, ...(sealed ? { tripId: trip.id } : {}) }, "occupied", command.evidence,
        undefined, boxCapacityTargets);
      capacities.push(...await this.resources.setCapacityStateIn(context, { tripId: trip.id, physicalOnly: true }, "occupied", command.evidence));
      const now = workflow.clock().toISOString();
      const value = WaybillSchema.parse({ ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: "loaded", tripId: trip.id,
        assignedAt: now, acceptedBy: context.access.userId, acceptedAt: now, loadedAt: occurrence.occurredAt, custodyPositionIds: sources.positionIds,
        ...(boxCapacityTargets ? { boxCapacityTargets } : {}),
        directLoad: { operationId: command.operationId, tripRevision: trip.revision, handovers: sources.handovers,
          ...(placed ? { wholeBoxes: placed.map(({ container, carrier, grossKg, volumeM3 }) => ({ container, carrier, grossKg, volumeM3 })) } : {}) },
        loadingMeasurements: command.measurements, occurrences: [...previous.occurrences, occurrence], evidence: command.evidence });
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision);
      // 趟次关联新增了已实装运单，和并行发运争同一趟次修订，后提交一方重新读取。
      const attached = { ...trip, ...workflow.stamp(context, enterpriseId, trip) };
      await context.store.waybills.save({ kind: "trip", value: attached }, trip.revision);
      await this.resources.bookingEventsIn(context, reserved, command.operationId, "booking_allocated", command.evidence);
      await sources.publish();
      await workflow.event(context, command.operationId, value, "waybill_loaded", command.evidence);
      return workflow.result(context, enterpriseId, command.operationId, "load_waybill", [{ kind: "waybill", value }, { kind: "trip", value: attached }, ...reserved, ...capacities]);
    });
  }

  load(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = LoadWaybill.parse(input), { workflow } = this;
    return workflow.change(principal, enterpriseId, "waybills:execute", "load_waybill", id, command, false, async context => {
      const previous = await workflow.get(context, "waybill", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.state !== "planned" || !previous.tripId) planConflict("运单须先分派货物和资源才能装载");
      const scope = await this.scope(context, enterpriseId, previous), trip = await workflow.get(context, "trip", previous.tripId);
      const occurrence = await this.inspectLoadingIn(context, previous, trip, command);
      await assertRailwayTransportIn(workflow, context, previous, trip, "load");
      if (!workflow.dependencies.handovers) planConflict("原场站交接和作业参加者尚未接通，不能确认装载");
      await workflow.dependencies.handovers.assertLoadIn(context, previous, command.occurrence.occurredAt);
      if (!workflow.dependencies.containers) planConflict("原箱货参加者尚未接入，不能核实本次实装货物");
      await workflow.dependencies.containers!.assertLoadIn(context, previous, command.occurrence.occurredAt);
      await assertBoxLoadIn(context, previous, trip, command.occurrence.occurredAt);
      const custody = scope.reverse ? await workflow.reverses().reverseExecution.loadIn(context, enterpriseId, scope.reverse.reference, id, previous.revision + 1,
        previous.cargoReservationIds, command.operationId, command.occurrence.occurredAt, command.evidence)
        : scope.project ? await workflow.projects().execution.loadIn(context, enterpriseId, scope.project.reference, id, previous.revision + 1,
        previous.cargoReservationIds, command.operationId, command.occurrence.occurredAt, command.evidence)
        : await this.cargo.loadIn(this.cargoContext(context), scope.order, id, previous.revision + 1, previous.cargoReservationIds, command.operationId, command.occurrence.occurredAt, command.evidence);
      const capacities = await this.resources.setCapacityStateIn(context, { waybillId: id, tripId: trip.id }, "occupied", command.evidence, undefined, previous.boxCapacityTargets);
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
      if (previous.directLoad) planConflict("原直接过驳未发生入库，不能按普通场站卸回；须沿实际货物处置办理");
      const scope = await workflow.basis(context, previous, "release"), trip = await workflow.get(context, "trip", previous.tripId);
      if (trip.state !== "scheduled") planConflict("已发运货物须按原异常处置，不能直接卸回起点");
      const occurrence = this.occurrence(previous, "unload", command.occurrence);
      const booking = await railwayRestorationIn(workflow, context, previous);
      if (scope.reverse) await workflow.reverses().reverseExecution.unloadIn(context, enterpriseId, scope.reverse.reference, id, previous.revision + 1, command.operationId, command.occurrence.occurredAt, command.evidence);
      else if (scope.project) await workflow.projects().execution.unloadIn(context, enterpriseId, scope.project.reference, id, previous.revision + 1, command.operationId, command.occurrence.occurredAt, command.evidence);
      else await this.cargo.unloadIn(this.cargoContext(context), scope.order, id, previous.revision + 1, command.operationId, command.occurrence.occurredAt, command.evidence);
      if (booking) await restoreRailwayGoodsIn(this, context, scope, booking, id, previous.cargoReservationIds, command.evidence);
      const capacities = await this.resources.setCapacityStateIn(context, { waybillId: id, tripId: trip.id }, "released", command.evidence, command.operationId, previous.boxCapacityTargets);
      const { boxCapacityTargets: _boxCapacityTargets, ...unloaded } = previous;
      const value: Waybill = { ...unloaded, ...workflow.stamp(context, previous.enterpriseId, previous), state: "draft", tripId: null, loadedAt: null,
        cargoReservationIds: [], custodyPositionIds: [], loadingMeasurements: [], assignedAt: null, acceptedBy: null, acceptedAt: null, occurrences: [...previous.occurrences, occurrence], evidence: command.evidence };
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision);
      await this.resources.bookingEventsIn(context, capacities, command.operationId, "booking_restored", command.evidence);
      return workflow.result(context, enterpriseId, command.operationId, "unload_waybill", [{ kind: "waybill", value }, ...capacities]);
    });
  }
  cancel(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown, remove = false) {
    const command = WaybillAction.parse(input), { workflow } = this, action = remove ? "delete_draft" : "cancel_waybill";
    return workflow.change(principal, enterpriseId, "waybills:manage", action, id, command, false, async context => {
      const previous = await workflow.get(context, "waybill", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.operatorEnterpriseId !== enterpriseId || !["draft", "planned"].includes(previous.state) || remove && (previous.state !== "draft" || previous.occurrences.length || previous.assignedAt)) planConflict("接受或已执行运单不能删除；已装载须先真实卸回，部分执行沿异常取消余量");
      assertRailwayCancellation(previous, remove);
      const records: WaybillRecord[] = [];
      if (previous.state === "planned") {
        const scope = await workflow.basis(context, previous, "release");
        const booking = await railwayRestorationIn(workflow, context, previous);
        if (scope.reverse) await workflow.reverses().reverseExecution.releaseIn(context, enterpriseId, scope.reverse.reference, id, previous.cargoReservationIds, command.evidence);
        else if (scope.project) await workflow.projects().execution.releaseIn(context, enterpriseId, scope.project.reference, id, previous.cargoReservationIds, command.evidence);
        else await this.cargo.releaseIn(this.cargoContext(context), scope.order, id, previous.cargoReservationIds, command.evidence);
        if (booking) await restoreRailwayGoodsIn(this, context, scope, booking, id, previous.cargoReservationIds, command.evidence);
        records.push(...await this.resources.setCapacityStateIn(context, { waybillId: id, ...(previous.tripId && { tripId: previous.tripId }) },
          "released", command.evidence, command.operationId, previous.boxCapacityTargets));
      }
      const value: Waybill = { ...previous, ...workflow.stamp(context, previous.enterpriseId, previous), state: remove ? "deleted" : "cancelled", evidence: command.evidence };
      await context.store.waybills.save({ kind: "waybill", value }, previous.revision);
      await this.resources.bookingEventsIn(context, records, command.operationId, "booking_restored", command.evidence);
      const receipt = workflow.result(context, enterpriseId, command.operationId, action, [{ kind: "waybill", value }, ...records]);
      if (!remove && previous.assignedAt) await workflow.event(context, command.operationId, value, "waybill_cancelled", command.evidence); return receipt;
    });
  }
}
