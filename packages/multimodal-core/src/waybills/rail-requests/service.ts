/** 原订舱上的铁路大宗请车；数量与容量仍由原参加者处理，阶段记录不执行95306或替代实际运单。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../../contracts";
import { compare, decimal } from "../../billing/decimal";
import { expectPlanRevision } from "../../transport-plans/context";
import { planConflict, quantity, sumQuantity } from "../../transport-plans/rules";
import { TransportCapacity } from "../../transport-resources/contracts";
import { BookingSchema, type Booking } from "../booking-contracts";
import { BookingContracts } from "../booking-contract-source";
import { WaybillReceiptLookup, WaybillReceiptSchema, WaybillsQuery, type WaybillRecord } from "../contracts";
import { waybillDenied, type WaybillsWorkflow } from "../context";
import type { WaybillLifecycle } from "../lifecycle";
import type { WaybillsContext } from "../ports";
import { assertRailwayGoodsIn, railwayAvailable, railwayCargoSubject, railwayNodeOptionsIn, releaseRailwayGoodsIn, reserveRailwayGoodsIn } from "./cargo";
import { reserveRailwayAllocationIn } from "./capacity";
import { CreateRailRequest, CustomerRailwayRequestsPage, ObserveRailRequest, ObserveRailwayOperation, RecordRailAllocation, RecordRailArrival,
  RecordRailLoading, RecordRailPlan, ReleaseRailRequest, RequestRailCancellation, RailwayExecution, RailwayPreparationView, RailwayRequest,
  RailwayRequestsQuery, RailwayRequestView, SubmitRailRequest, type RailwayRequestAction } from "./contracts";
import { isRailwayRequestAction, railwayCustomerProgress, railwayObservation, railwayRequestPhase } from "./facts";
import { recordRailwayLoadingIn } from "./loading";
import { saveRailwayBookingIn, railwayStageEventIn } from "./persistence";
import { assertRailwayReceiptIn } from "./receipts";
import { railwayBookingBasis, railwayBookingOriginalIn, railwayBookingScopeIn, railwayExecutionInput, railwayOperationFingerprint, railwayPreparationIn } from "./source";

export class RailwayBookingRequests {
  readonly contracts: BookingContracts;
  constructor(readonly workflow: WaybillsWorkflow, readonly lifecycle: WaybillLifecycle) { this.contracts = new BookingContracts(workflow); }
  private occurred(at: string) {
    if (!Number.isFinite(Date.parse(at)) || Date.parse(at) > this.workflow.clock().getTime()) planConflict("铁路实际阶段时间须有原依据且不能在未来");
  }
  private proof(context: WaybillsContext, operationId: string, evidence: string) {
    return { operationId, userId: context.access.userId, recordedAt: this.workflow.clock().toISOString(), evidence };
  }
  private read<Result>(principal: CorePrincipal, enterpriseId: string, work: (context: WaybillsContext) => Promise<Result>) {
    return this.workflow.execution.run({ principal, permission: "waybills:read", purpose: "business", write: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "waybills:read"); return work(context);
    });
  }
  private async original(context: WaybillsContext, enterpriseId: string, id: string, stage: "read" | "reserve" | "release" = "read") {
    const booking = await this.workflow.get(context, "booking", Id.parse(id));
    if (booking.enterpriseId !== enterpriseId || !booking.railwayRequest) waybillDenied("只能办理本企业原铁路请车订舱");
    const scope = await railwayBookingScopeIn(this.workflow, context, booking, stage); return { booking, request: booking.railwayRequest!, scope };
  }
  private async result(context: WaybillsContext, booking: Booking, operationId: string, action: RailwayRequestAction, evidence: string, extra: WaybillRecord[] = []) {
    await railwayStageEventIn(this.workflow, context, booking, operationId, action, evidence);
    return WaybillReceiptSchema.parse({ ...this.workflow.result(context, booking.enterpriseId, operationId, action, [{ kind: "booking", value: booking }, ...extra]),
      requesterUserId: booking.requesterUserId });
  }
  private async viewIn(context: WaybillsContext, enterpriseId: string, id: string) {
    const { booking, request, scope } = await this.original(context, enterpriseId, id), facts = await railwayNodeOptionsIn(this.workflow, context, scope, railwayCargoSubject(booking)), reasons: string[] = [];
    const observed = railwayObservation(request), phase = railwayRequestPhase(request);
    if (observed.conflict || phase === "unknown") reasons.push("原95306结果未知或冲突，保留原预留并沿同一申请核对");
    if (request.submission && !request.allocations.length) reasons.push("尚无准确配车批复，不能承诺已分配车皮");
    if (phase === "loading_needs_review") reasons.push("实际装车数与原分配不符，须核原装载及货票");
    if (["rejected", "cancelled"].includes(phase) && booking.state === "unknown") reasons.push("原外部失败已记录，实际责任及原预留须分别处置后释放");
    return RailwayRequestView.parse({ bookingId: booking.id, revision: booking.revision, number: request.number, orderId: request.source.orderId, bookingState: booking.state, phase, request, reasons,
      goodsOptions: facts.positions.map(value => ({ positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
        title: request.source.cargo.find(line => line.lineId === value.lineId)?.title ?? value.lineId, unit: value.unit,
        quantity: value.quantity, available: railwayAvailable(value, facts, booking.id) })) });
  }
  prepare(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const execution = RailwayExecution.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const { scope, source } = await railwayPreparationIn(this.workflow, context, enterpriseId, execution, true), basis = { ...railwayExecutionInput(execution),
        ...source, commissionVersion: scope.commission?.version ?? null, mode: "rail" as const },
        facts = await railwayNodeOptionsIn(this.workflow, context, scope, { ...basis, cargo: source.cargo });
      return RailwayPreparationView.parse({ source, reasons: facts.positions.length ? [] : ["本方尚未在原铁路起点真实接收可用货物"],
        goodsOptions: facts.positions.map(value => ({ positionId: value.id, revision: value.revision, batchId: value.batchId, lineId: value.lineId,
          title: source.cargo.find(line => line.lineId === value.lineId)?.title ?? value.lineId,
          unit: value.unit, quantity: value.quantity, available: railwayAvailable(value, facts) })) });
    });
  }
  create(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const command = CreateRailRequest.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "create_rail_request", null, command, true, async context => {
      this.occurred(command.occurredAt);
      const { scope, source } = await railwayPreparationIn(this.workflow, context, enterpriseId, command.execution), basis = { ...railwayExecutionInput(command.execution),
        ...source, commissionVersion: scope.commission?.version ?? null, mode: "rail" as const },
        lines = await assertRailwayGoodsIn(this.workflow, context, { ...basis, cargo: source.cargo }, scope, command);
      if (lines.some(line => !TransportCapacity.shape.unit.options.includes(line.unit as "tonne"))) planConflict("大宗请车只使用原货物容量单位，箱／TEU须沿原班列与箱货链办理");
      const stamp = this.workflow.stamp(context, enterpriseId), contract = this.contracts.railwaySnapshot(scope), proof = this.proof(context, command.operationId, command.evidence);
      const request = RailwayRequest.parse({ number: command.number, origin: command, source, goods: { ...proof, occurredAt: command.occurredAt, node: scope.segment.from, lines },
        internalPlan: null, submission: null, observations: [], allocations: [], assignments: [], loadings: [], reservationIds: [],
        history: [{ operationId: command.operationId, action: "create_rail_request", userId: context.access.userId, recordedAt: stamp.updatedAt, bookingRevision: 1 }] });
      const requested = [...new Set(lines.map(line => line.unit))].map(unit => ({ unit, quantity: quantity(sumQuantity(lines.filter(line => line.unit === unit), line => line.quantity)) }));
      const value = BookingSchema.parse({ ...stamp, requesterUserId: scope.order.customerUserId, state: "submitted", requestedSchedule: null, railwayRequest: request,
        ...(contract ? { contractSource: { ...contract, requestOperationId: command.operationId } } : {}), requested,
        cargoDescription: source.cargo.filter(value => lines.some(line => line.lineId === value.lineId)).slice(0, 8).map(value => value.title).join("、")
          + (lines.length > 8 ? "等；完整原货物明细见合同" : ""),
        customerRequirements: scope.commission?.evidenceRequirements ?? scope.order.projectScope?.service.boundaryEvidence ?? scope.reverse?.plan.source.receiver.authorityEvidence,
        contactName: command.contactName, contactPhone: command.contactPhone, offer: null, acceptedOfferVersion: null, customerDecision: null, capacityReservationIds: [], observations: [],
        cancellationEvidence: null, linkedWaybillId: null, evidence: command.evidence, externalConnection: "not_connected" });
      await context.store.waybills.save({ kind: "booking", value }, 0); return this.result(context, value, command.operationId, "create_rail_request", command.evidence);
    });
  }
  get(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, context => this.viewIn(context, enterpriseId, id)); }
  page(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = RailwayRequestsQuery.parse(input);
    return this.read(principal, enterpriseId, async context => {
      const page = await context.store.waybills.page(enterpriseId, WaybillsQuery.parse({ ...query, kind: "booking", bookingType: "railway_bulk" }));
      const rows = [];
      for (const record of page.rows) {
        if (record.kind !== "booking") return waybillDenied("铁路列表含其他种类的运输对象");
        if (!record.value.railwayRequest || record.value.enterpriseId !== enterpriseId) waybillDenied("铁路列表含范围外订舱");
        await railwayBookingOriginalIn(this.workflow, context, record.value);
        rows.push({ bookingId: record.value.id, revision: record.value.revision, number: record.value.railwayRequest!.number,
          orderId: record.value.railwayRequest!.source.orderId, bookingState: record.value.state, phase: railwayRequestPhase(record.value.railwayRequest), reasons: [] });
      }
      return { rows, total: page.total };
    });
  }
  arrival(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordRailArrival.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "record_rail_arrival", id, command, false, async context => {
      const { booking, request, scope } = await this.original(context, enterpriseId, id); expectPlanRevision(booking, command.expectedRevision); this.occurred(command.occurredAt);
      if (request.submission || request.reservationIds.length || request.assignments.length) planConflict("已有真实请车申请或预留，不能换货物重报");
      const lines = await assertRailwayGoodsIn(this.workflow, context, railwayCargoSubject(booking), scope, command);
      for (const original of booking.requested) if (compare(sumQuantity(lines.filter(line => line.unit === original.unit), line => line.quantity), decimal(original.quantity)) !== 0)
        planConflict("到场更正不能扩大或减少原申请量，数量变更须另沿原处置依据");
      const value = await saveRailwayBookingIn(this.workflow, context, booking, { ...request, goods: { ...this.proof(context, command.operationId, command.evidence),
        occurredAt: command.occurredAt, node: scope.segment.from, lines } }, command.operationId, "record_rail_arrival", command.evidence);
      return this.result(context, value, command.operationId, "record_rail_arrival", command.evidence);
    });
  }
  internalPlan(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordRailPlan.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "record_rail_plan", id, command, false, async context => {
      const { booking, request, scope } = await this.original(context, enterpriseId, id); expectPlanRevision(booking, command.expectedRevision); this.occurred(command.plannedAt);
      if (request.submission || Date.parse(command.plannedAt) < Date.parse(request.goods.occurredAt) || Date.parse(command.loadingFrom) < Date.parse(request.goods.occurredAt)
        || Date.parse(command.loadingUntil) <= Date.parse(command.loadingFrom) || Date.parse(command.loadingUntil) > Date.parse(scope.segment.departureUntil))
        planConflict("内部计划须沿原到场及合同装车窗口，提报后不能覆盖原计划");
      const { operationId, expectedRevision: _revision, evidence, ...fields } = command, value = await saveRailwayBookingIn(this.workflow, context, booking,
        { ...request, internalPlan: { ...fields, ...this.proof(context, operationId, evidence) } }, operationId, "record_rail_plan", evidence);
      return this.result(context, value, operationId, "record_rail_plan", evidence);
    });
  }
  submit(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = SubmitRailRequest.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "submit_rail_request", id, command, true, async context => {
      const { booking, request, scope } = await this.original(context, enterpriseId, id, "reserve"); expectPlanRevision(booking, command.expectedRevision); this.occurred(command.submittedAt);
      if (!request.internalPlan || request.submission || Date.parse(command.submittedAt) < Date.parse(request.internalPlan.plannedAt)) planConflict("须按原到场与内部计划登记真实95306申请，不执行外部提报或换号重试");
      await this.workflow.gates(context, railwayBookingBasis(booking), false);
      const reservations = await reserveRailwayGoodsIn(this.lifecycle, context, scope, booking, command.evidence), submission = { ...this.proof(context, command.operationId, command.evidence),
        provider: command.provider, reference: command.reference, submittedAt: command.submittedAt }, value = await saveRailwayBookingIn(this.workflow, context, booking,
        { ...request, submission, reservationIds: reservations.map(value => value.id) }, command.operationId, "submit_rail_request", command.evidence);
      return this.result(context, value, command.operationId, "submit_rail_request", command.evidence);
    });
  }
  private sameSubmission(request: RailwayRequest, provider: string, reference: string, occurredAt: string) {
    if (!request.submission || request.submission.provider !== provider || request.submission.reference !== reference || Date.parse(occurredAt) < Date.parse(request.submission.submittedAt))
      planConflict("结果须来自原95306申请及实际提报之后，不能改号或把录入时间当原发生时间");
    this.occurred(occurredAt);
  }
  private async releaseIn(context: WaybillsContext, booking: Booking, evidence: string) {
    if (booking.railwayRequest!.assignments.some(value => value.state === "allocated")) planConflict("仍有实际运单责任，外部失败不能直接释放本批");
    const scope = await railwayBookingScopeIn(this.workflow, context, booking, "release"); await releaseRailwayGoodsIn(this.lifecycle, context, scope, booking, evidence);
    const records: WaybillRecord[] = [];
    for (const previous of (await context.store.waybills.capacities({ bookingId: booking.id })).filter(value => value.state !== "released")) {
      if (previous.waybillId || previous.tripId || previous.state !== "reserved") planConflict("原铁路份额仍有实际运输占用，不能释放");
      const value = { ...previous, ...this.workflow.stamp(context, previous.enterpriseId, previous), state: "released" as const, releasedAt: this.workflow.clock().toISOString(), evidence };
      await context.store.waybills.save({ kind: "capacity", value }, previous.revision); records.push({ kind: "capacity", value });
    }
    return records;
  }
  observe(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ObserveRailRequest.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "observe_rail_request", id, command, false, async context => {
      const { booking, request } = await this.original(context, enterpriseId, id); expectPlanRevision(booking, command.expectedRevision); this.sameSubmission(request, command.provider, command.reference, command.occurredAt);
      if (request.observations.length >= 1000 || request.observations.some(value => value.status === command.status && value.occurredAt === command.occurredAt))
        planConflict("原观察已存在或到上限，请读取原号，不反复追加同一事实");
      const next = { ...request, observations: [...request.observations, { ...this.proof(context, command.operationId, command.evidence), provider: command.provider,
        reference: command.reference, occurredAt: command.occurredAt, status: command.status }] }, observed = railwayObservation(next), releasing = !observed.conflict
        && ["rejected", "cancelled"].includes(observed.value?.status ?? "") && !request.assignments.some(value => value.state === "allocated");
      const extras = releasing ? await this.releaseIn(context, booking, command.evidence) : [], value = await saveRailwayBookingIn(this.workflow, context, booking, next,
        command.operationId, "observe_rail_request", command.evidence);
      return this.result(context, value, command.operationId, "observe_rail_request", command.evidence, extras);
    });
  }
  allocation(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordRailAllocation.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "record_rail_allocation", id, command, true, async context => {
      const { booking, request } = await this.original(context, enterpriseId, id, "reserve"); expectPlanRevision(booking, command.expectedRevision); this.sameSubmission(request, command.provider, command.reference, command.confirmedAt);
      if (request.allocations.length >= 100 || request.observations.length >= 1000 || ["cancelled", "rejected", "cancel_requested"].includes(booking.state)) planConflict("原申请已取消／失败或批复已到上限");
      const extras = await reserveRailwayAllocationIn(this.lifecycle.resources, context, booking, command), proof = this.proof(context, command.operationId, command.evidence),
        allocation = { ...proof, allocationReference: command.allocationReference, confirmedAt: command.confirmedAt, wagonType: command.wagonType, confirmedWagons: command.confirmedWagons,
          loadingTrack: command.loadingTrack, loadingLocation: command.loadingLocation, schedule: command.schedule, capacities: command.capacities, capacityReservationIds: extras.map(value => value.value.id) },
        value = await saveRailwayBookingIn(this.workflow, context, booking, { ...request, allocations: [...request.allocations, allocation], observations: [...request.observations,
          { ...proof, provider: command.provider, reference: command.reference, occurredAt: command.confirmedAt, status: "approved" as const }] }, command.operationId, "record_rail_allocation", command.evidence,
          { capacityReservationIds: [...booking.capacityReservationIds, ...extras.map(value => value.value.id)] });
      return this.result(context, value, command.operationId, "record_rail_allocation", command.evidence, extras);
    });
  }
  loading(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordRailLoading.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:execute", "record_rail_loading", id, command, false, async context => {
      const { booking, request, scope } = await this.original(context, enterpriseId, id); expectPlanRevision(booking, command.expectedRevision); this.occurred(command.occurredAt);
      if (request.loadings.length >= 1000) planConflict("原装车资料已到上限");
      const loading = await recordRailwayLoadingIn(this.workflow, context, booking, scope, command), value = await saveRailwayBookingIn(this.workflow, context, booking,
        { ...request, loadings: [...request.loadings, loading] }, command.operationId, "record_rail_loading", command.evidence);
      return this.result(context, value, command.operationId, "record_rail_loading", command.evidence);
    });
  }
  cancelRequest(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RequestRailCancellation.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "request_rail_cancellation", id, command, false, async context => {
      const { booking, request } = await this.original(context, enterpriseId, id); expectPlanRevision(booking, command.expectedRevision);
      const submission = request.submission;
      if (!submission || ["cancelled", "rejected", "cancel_requested"].includes(booking.state)) planConflict("须沿原已提报且尚未终止的95306申请办理，不反复请求取消");
      this.sameSubmission(request, submission!.provider, submission!.reference, command.occurredAt);
      const value = await saveRailwayBookingIn(this.workflow, context, booking, { ...request, observations: [...request.observations,
        { ...this.proof(context, command.operationId, command.evidence), provider: submission!.provider, reference: submission!.reference, occurredAt: command.occurredAt, status: "cancel_requested" as const }] },
        command.operationId, "request_rail_cancellation", command.evidence, { cancellationEvidence: command.evidence });
      return this.result(context, value, command.operationId, "request_rail_cancellation", command.evidence);
    });
  }
  release(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = ReleaseRailRequest.parse(input);
    return this.workflow.change(principal, enterpriseId, "waybills:manage", "release_rail_request", id, command, false, async context => {
      const { booking, request } = await this.original(context, enterpriseId, id, "release"); expectPlanRevision(booking, command.expectedRevision);
      const observed = railwayObservation(request);
      if (observed.conflict || !["rejected", "cancelled"].includes(observed.value?.status ?? "") || ["rejected", "cancelled"].includes(booking.state))
        planConflict("仅在原明确失败及实际责任已处理后释放保留预留，未知、TTL或请求取消不证明可释放");
      const extras = await this.releaseIn(context, booking, command.evidence), value = await saveRailwayBookingIn(this.workflow, context, booking, request,
        command.operationId, "release_rail_request", command.evidence);
      return this.result(context, value, command.operationId, "release_rail_request", command.evidence, extras);
    });
  }
  observeOperation(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const value = ObserveRailwayOperation.parse(input), target = value.action === "create_rail_request" ? null : value.bookingId;
    return this.workflow.execution.run({ principal, permission: "waybills:read", purpose: "original_receipt", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "waybills:read");
      const original = await store.waybills.operation(value.command.operationId);
      if (original.status === "absent") return WaybillReceiptLookup.parse({ status: "unavailable" });
      if (original.status !== "recorded" || original.receipt.actorId !== access.userId || original.receipt.fingerprint !== railwayOperationFingerprint(principal, enterpriseId, value.action, target, value.command)
        || original.receipt.action !== value.action || value.bookingId && original.receipt.records[0].id !== value.bookingId)
        throw new MultimodalError("operation_conflict", "原铁路操作号已用于不同命令、订舱或其他办理");
      await this.workflow.assertReceipt(context, original.receipt); await assertRailwayReceiptIn(context, original.receipt);
      const booking = await this.workflow.get(context, "booking", original.receipt.records[0].id); await railwayBookingOriginalIn(this.workflow, context, booking);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt; return WaybillReceiptLookup.parse({ status: "recorded", receipt });
    });
  }
  receipt(principal: CorePrincipal, enterpriseId: string, operationId: string) {
    Id.parse(operationId);
    return this.workflow.execution.run({ principal, permission: "waybills:read", purpose: "original_receipt", write: false, startsNewBusiness: false }, async (store, access) => {
      const context = this.workflow.context(principal, { store, access }); await this.workflow.enterprise(context, enterpriseId, "waybills:read");
      const original = await store.waybills.operation(operationId);
      if (original.status !== "recorded" || original.receipt.actorId !== access.userId || original.receipt.enterpriseId !== enterpriseId
        || !isRailwayRequestAction(original.receipt.action)) return WaybillReceiptLookup.parse({ status: "unavailable" });
      await this.workflow.assertReceipt(context, original.receipt); await assertRailwayReceiptIn(context, original.receipt);
      const booking = await this.workflow.get(context, "booking", original.receipt.records[0].id); await railwayBookingOriginalIn(this.workflow, context, booking);
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt; return WaybillReceiptLookup.parse({ status: "recorded", receipt });
    });
  }
  private async customerOrder(context: WaybillsContext, orderId: string) {
    if (context.principal.audience !== "client" || context.principal.tenantId !== context.access.tenantId || context.principal.subjectId !== context.access.userId
      || !context.access.waybillPermissions.includes("waybills:self")) waybillDenied("铁路进度只向原本人客户开放");
    const authority = this.workflow.dependencies.railwayRequests?.customer;
    if (!authority) planConflict("原客户订单读取权威尚未装配");
    const order = await context.store.orders.get("order", Id.parse(orderId));
    if (!order || order.tenantId !== context.access.tenantId || order.kind !== "transport") waybillDenied("原本人运输合同不存在");
    const scope = authority!.context(context.principal, context); authority!.customer(scope, order!.customerUserId);
    await authority!.customerParty(scope, order!.enterpriseId, order!.customerId, context.access.userId); return order!;
  }
  customerGet(principal: CorePrincipal, id: string) {
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business", write: false }, async (store, access) => {
      const context = { principal, store, access }, booking = await this.workflow.get(context, "booking", Id.parse(id));
      if (!booking.railwayRequest || booking.requesterUserId !== access.userId) waybillDenied("不是本人合同的铁路请车");
      await this.customerOrder(context, booking.railwayRequest!.source.orderId); await railwayBookingOriginalIn(this.workflow, context, booking); return railwayCustomerProgress(booking);
    });
  }
  customerPage(principal: CorePrincipal, orderId: string, input: unknown) {
    const query = RailwayRequestsQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business", write: false }, async (store, access) => {
      const context = { principal, store, access }; await this.customerOrder(context, orderId);
      const page = await store.waybills.bookings(access.userId, { ...query, orderId, bookingType: "railway_bulk" });
      for (const booking of page.rows) {
        if (booking.tenantId !== access.tenantId || booking.requesterUserId !== access.userId || booking.railwayRequest?.source.orderId !== orderId) waybillDenied("铁路本人查询包含其他合同或租户");
        await railwayBookingOriginalIn(this.workflow, context, booking);
      }
      return CustomerRailwayRequestsPage.parse({ orderId, rows: page.rows.map(railwayCustomerProgress), total: page.total, offset: query.offset });
    });
  }
}
