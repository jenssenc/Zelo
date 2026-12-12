/** 班期人工预订参加原事务和容量账；客户只确认本人明确提议，企业凭外部真实结果确认或解除，unknown不释放。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { add, compare, decimal, exact } from "../billing/decimal";
import { activeOrderAllocations } from "../orders/contract-obligations";
import { TrunkFailureBasis, TrunkFailureChoices } from "../orders/trunk-failure-contracts";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, sumQuantity } from "../transport-plans/rules";
import type { TransportReference } from "../transport-resources/contracts";
import { bookingGaps, BookingAction, BookingPreview, BookingPreviewQuery, BookingQuery, CustomerBooking, CustomerBookingReceipt, CustomerBookingReceiptLookup, CustomerBookingsPage, OfferBooking, RecordBookingExternal,
  RequestBooking, RespondBooking, BookingFailureReference, OriginalBookingFailure, type Booking } from "./booking-contracts";
import { WaybillReceiptSchema, type CapacityReservation, type WaybillReceipt } from "./contracts";
import { WaybillsWorkflow, waybillDenied } from "./context";
import type { BookingEvent, WaybillsContext } from "./ports";
import { BookingContracts, bookingOperationFingerprint } from "./booking-contract-source";
import { railwayCustomerProgress } from "./rail-requests/facts";
import { originalRailwayFailureIn } from "./rail-requests/failures";

export function customerBooking(value: Booking) {
  const { createdBy: _creator, updatedBy: _editor, capacityReservationIds: _reservations, failureOperation: _failure, railwayRequest, offer, ...fields } = value;
  const { offeredBy: _operator, ...proposal } = offer ?? {}; return CustomerBooking.parse({ ...fields,
    ...(railwayRequest ? { railwayRequest: railwayCustomerProgress(value) } : {}), offer: offer ? proposal : null, unfulfilled: bookingGaps(value) });
}
export class WaybillBookings {
  readonly contracts: BookingContracts;
  constructor(readonly workflow: WaybillsWorkflow) { this.contracts = new BookingContracts(workflow); }
  context(principal: CorePrincipal, scope: Omit<WaybillsContext, "principal">): WaybillsContext {
    if (principal.tenantId !== scope.access.tenantId || principal.subjectId !== scope.access.userId || !["client", "operator"].includes(principal.audience)) waybillDenied("预订身份与原受众不符");
    return { ...scope, principal };
  }
  customer(context: WaybillsContext, value?: Booking) {
    if (context.principal.audience !== "client" || !context.access.waybillPermissions.includes("waybills:self") || value && (value.tenantId !== context.access.tenantId || value.requesterUserId !== context.access.userId)) waybillDenied("仅可读取或确认本人的原预订申请");
  }
  async assertReadIn(context: WaybillsContext, value: Booking) {
    if (value.tenantId !== context.access.tenantId) waybillDenied("原预订范围不符");
    if (context.principal.audience === "client") this.customer(context, value); else await this.workflow.enterprise(context, value.enterpriseId, "waybills:read");
    if (context.principal.audience === "client" && value.railwayRequest) {
      const authority = this.workflow.dependencies.railwayRequests?.customer, order = await context.store.orders.get("order", value.railwayRequest.source.orderId);
      if (!authority || !order || order.tenantId !== context.access.tenantId || order.customerUserId !== value.requesterUserId) waybillDenied("原铁路本人合同读取来源不可用");
      const scope = authority!.context(context.principal, context); authority!.customer(scope, order!.customerUserId);
      await authority!.customerParty(scope, order!.enterpriseId, order!.customerId, context.access.userId);
    }
  }
  private async schedule(context: WaybillsContext, reference: TransportReference, enterpriseId?: string, requireCapacity = false) {
    const current = await context.store.transportResources.get(reference.id), record = await context.store.transportResources.version(reference);
    if (!current || !record || record.tenantId !== context.access.tenantId || current.tenantId !== record.tenantId || !record.enterpriseId || current.enterpriseId !== record.enterpriseId
      || enterpriseId && record.enterpriseId !== enterpriseId || current.publishedVersion !== reference.version || ["withdrawn", "deleted"].includes(current.state)
      || record.state !== "published" || record.data.kind !== "schedule" || record.data.visibility !== "public") planConflict("当前公开班期版本不可申请");
    if (record.data.kind !== "schedule") planConflict("原对象不是班期");
    const data = record.data, enterprise = await context.store.find(record.enterpriseId!);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId || enterprise.state !== "active" || data.movementState === "cancelled"
      || Date.parse(data.cutoffAt ?? data.departureAt) <= this.workflow.clock().getTime()) planConflict("班期已停止受理或超过原截单时间");
    if (requireCapacity && (data.capacityBasis === "reported" || record.source.confirmation !== "confirmed" || !record.source.confirmedAt
      || Date.parse(record.source.confirmedAt) > this.workflow.clock().getTime())) planConflict("尚无本企业已核确认份额，不能预留申报容量");
    return { record, data, snapshot: { reference, title: record.title, code: data.code, mode: data.mode, from: data.from, to: data.to,
      departureAt: data.departureAt, arrivalAt: data.arrivalAt, cutoffAt: data.cutoffAt } };
  }
  private quantities(values: Booking["requested"]) {
    if (new Set(values.map(value => value.unit)).size !== values.length) planConflict("预订数量维度不能重复");
    for (const value of values) {
      const amount = positive(value.quantity, value.unit);
      if (value.unit === "wagon" && amount.numerator % amount.denominator !== 0n) planConflict("申请车皮数量须为整数");
    }
  }
  private async releaseIn(context: WaybillsContext, previous: Booking, evidence: string) {
    const capacities = await context.store.waybills.capacities({ bookingId: previous.id });
    for (const original of capacities.filter(value => value.state !== "released")) {
      if (original.tripId || original.waybillId || original.state !== "reserved") planConflict("预订已转实际运输责任，须沿原运单处置");
      await context.store.waybills.save({ kind: "capacity", value: { ...original, ...this.workflow.stamp(context, original.enterpriseId, original), state: "released",
        releasedAt: this.workflow.clock().toISOString(), evidence } }, original.revision);
    }
  }
  private async result(context: WaybillsContext, value: Booking, operationId: string, action: WaybillReceipt["action"], type: BookingEvent["type"], evidence: string) {
    const receipt = WaybillReceiptSchema.parse({ ...this.workflow.result(context, value.enterpriseId, operationId, action, [{ kind: "booking", value }]), requesterUserId: value.requesterUserId });
    const saved = await context.store.waybills.version("booking", value.id, value.revision);
    if (!saved || saved.state !== value.state) planConflict("预订事件缺少准确已存版本");
    if (!this.workflow.dependencies.bookingEvents) planConflict("原预订消息参加者尚未接入，本次动作未提交");
    await this.workflow.dependencies.bookingEvents!.appendIn(context, { tenantId: value.tenantId, enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId,
      operationId, type, record: { kind: "booking", id: value.id, revision: value.revision, state: value.state }, evidence, occurredAt: saved.updatedAt });
    return receipt;
  }
  async assertReceipt(context: WaybillsContext, receipt: WaybillReceipt) {
    if (receipt.tenantId !== context.access.tenantId || receipt.records.length !== 1 || receipt.records[0].kind !== "booking") waybillDenied("不是本预订原办理结果");
    const value = await this.workflow.get(context, "booking", receipt.records[0].id);
    if (value.enterpriseId !== receipt.enterpriseId || value.requesterUserId !== receipt.requesterUserId) waybillDenied("预订收据与原申请关系不符");
    await this.assertReadIn(context, value);
    const original = await context.store.waybills.version("booking", value.id, receipt.records[0].revision);
    if (!original || original.tenantId !== value.tenantId || original.enterpriseId !== value.enterpriseId || original.requesterUserId !== value.requesterUserId
      || original.state !== receipt.records[0].state) planConflict("预订收据缺少准确历史结果");
    await this.contracts.originalIn(context, value);
    if (context.principal.audience === "client") CustomerBookingReceipt.parse(receipt);
  }
  /** 同Native只读已绑定合同的原拒绝；结果未知、取消和旧独立申请不形成自动解除依据。 */
  async failureIn(context: WaybillsContext, input: unknown): Promise<OriginalBookingFailure | null> {
    this.context(context.principal, context); const reference = BookingFailureReference.parse(input);
    const value = await this.workflow.get(context, "booking", reference.bookingId); await this.assertReadIn(context, value);
    return this.originalFailureIn(context, reference, value);
  }
  /** 只读列原失败定位，不锁库或预先承诺解除；旧记录缺原号时不反推操作或补造历史。 */
  async failureChoicesForConditionIn(context: WaybillsContext, orderId: string) {
    this.context(context.principal, context);
    const order = await context.store.orders.get("order", Id.parse(orderId)), condition = order?.acceptedQuote?.terms.trunkFormation;
    if (!order || order.tenantId !== context.access.tenantId || order.state !== "customer_confirmed" || !condition || !order.projectScope)
      return planConflict("须读取原已接受的关联成团合同");
    await this.workflow.enterprise(context, order.enterpriseId, "waybills:read");
    const scope = await this.workflow.projects().workflow.dependencies().orders.contractScopeIn(context, order);
    if (scope.source !== "customer_confirmed" || scope.project.id !== condition.trunk.projectId) return planConflict("原项目条件不符");
    const rows: TrunkFailureChoices["rows"] = [], seen = new Set<string>();
    let offset = 0, total: number | null = null, missingOriginal = false;
    do {
      const page = await context.store.waybills.bookings(order.customerUserId, { state: "rejected", offset, limit: 100 });
      if (!Number.isSafeInteger(page.total) || page.total < 0 || page.total > 10000 || total !== null && page.total !== total
        || page.rows.length !== Math.min(100, page.total - offset)) return planConflict("原失败集合不完整或已变化，请重新读取");
      total = page.total;
      for (const booking of page.rows) {
        if (booking.tenantId !== order.tenantId || booking.requesterUserId !== order.customerUserId || booking.state !== "rejected" || seen.has(booking.id))
          return planConflict("原失败集合包含范围外或重复对象");
        seen.add(booking.id);
        const source = booking.contractSource;
        if (!source || source.projectId !== condition.trunk.projectId || source.scopeId !== condition.trunk.scopeId
          || source.scopeRevision !== condition.trunk.scopeRevision || source.configurationRevision !== condition.trunk.configurationRevision) continue;
        if (!booking.failureOperation) { missingOriginal = true; continue; }
        if (booking.failureOperation.bookingId !== booking.id || booking.failureOperation.bookingRevision !== booking.revision)
          return planConflict("原失败定位与订舱结果版本不符");
        const failure = await this.originalFailureIn(context, booking.failureOperation, booking);
        if (failure && Date.parse(failure.occurredAt) >= Date.parse(order.acceptedAt!) && Date.parse(failure.occurredAt) <= Date.parse(condition.deadline)
          && Date.parse(failure.occurredAt) <= this.workflow.clock().getTime()) rows.push({ failure: booking.failureOperation, reason: failure.reason, occurredAt: failure.occurredAt });
      }
      offset += page.rows.length;
    } while (offset < total);
    rows.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.failure.operationId.localeCompare(b.failure.operationId));
    return TrunkFailureChoices.parse({ orderId: order.id, orderRevision: order.revision, rows,
      reasons: [...(!rows.length ? ["尚无可选择的原干线失败依据"] : []), ...(missingOriginal ? ["部分历史拒绝缺少原操作定位，须核原收据，不补造或重发"] : []),
        "选择原失败只提供办理依据，提交时仍核全部货量、未决订舱、实物及外委责任"] });
  }
  /** 关联短驳只消费最小失败投影；按本合同已接受条件复权，不开放干线联系人、外部原件或价格。 */
  async failureForConditionIn(context: WaybillsContext, orderId: string, input: unknown) {
    this.context(context.principal, context);
    const reference = BookingFailureReference.parse(input), order = await context.store.orders.get("order", Id.parse(orderId)), condition = order?.acceptedQuote?.terms.trunkFormation;
    if (!order || order.tenantId !== context.access.tenantId || order.state !== "customer_confirmed" || !condition || !order.projectScope)
      return planConflict("须消费本合同货主原先接受的成团条件");
    await this.workflow.enterprise(context, order.enterpriseId, "waybills:manage", true);
    await context.store.orders.lockProject(order.projectScope.projectId);
    const projectSource = await this.workflow.projects().workflow.dependencies().orders.contractScopeIn(context, order),
      value = await this.workflow.get(context, "booking", reference.bookingId), source = value.contractSource;
    if (projectSource.source !== "customer_confirmed" || !source || source.projectId !== order.projectScope.projectId
      || source.projectId !== condition.trunk.projectId || source.scopeId !== condition.trunk.scopeId || source.scopeRevision !== condition.trunk.scopeRevision
      || source.configurationRevision !== condition.trunk.configurationRevision || value.requesterUserId !== order.customerUserId)
      return planConflict("失败订舱不属于本合同原关联干线范围");
    const failure = await this.originalFailureIn(context, reference, value);
    if (!failure || Date.parse(failure.occurredAt) > Date.parse(condition.deadline) || Date.parse(failure.occurredAt) < Date.parse(order.acceptedAt!)
      || Date.parse(failure.occurredAt) > this.workflow.clock().getTime()) return planConflict("尚无原条件期限内明确发生的订舱失败");
    const orders = await context.store.orders.projectOrders(source.projectId), trunks = orders.filter(candidate => candidate.projectScope?.scopeId === source.scopeId
      && candidate.state === "customer_confirmed" && activeOrderAllocations(candidate).length > 0);
    if (trunks.length !== 1 || trunks[0].id !== source.orderId) return planConflict("干线仍有其他有效合同或原失败合同已变化，不能由一次拒绝解除整段短驳");
    const trunk = trunks[0], cargo = activeOrderAllocations(order), trunkCargo = activeOrderAllocations(trunk);
    if (trunk.tenantId !== order.tenantId || trunk.customerUserId !== order.customerUserId || trunk.quoteId !== source.quoteId || trunk.quoteVersion !== source.quoteVersion
      || JSON.stringify(trunkCargo) !== JSON.stringify(source.cargo) || !cargo.length || cargo.some(line => !trunkCargo.some(original => original.lineId === line.lineId
        && original.unit === line.unit && compare(decimal(original.quantity), decimal(line.quantity)) >= 0)))
      return planConflict("失败订舱没有覆盖本合同全部原货物范围");
    // 单次申请必须覆盖其所引整个干线货量；不累加重试，不把车皮/TEU容量换算成箱、吨或具体货物行。
    for (const unit of new Set(trunkCargo.map(line => line.unit))) {
      const request = value.requested.find(dimension => dimension.unit === unit), total = trunkCargo.filter(line => line.unit === unit).reduce((sum, line) => add(sum, decimal(line.quantity)), exact(0n));
      if (!request || compare(decimal(request.quantity), total) !== 0) return planConflict("部分或异单位订舱失败不能证明原干线整份货物无法落实");
    }
    let offset = 0, total: number | null = null, seen = new Set<string>();
    do {
      const page = await context.store.waybills.bookings(order.customerUserId, { offset, limit: 100 });
      if (!Number.isSafeInteger(page.total) || page.total > 10000 || page.total < 0 || total !== null && page.total !== total
        || page.rows.length !== Math.min(100, page.total - offset)) return planConflict("原订舱集合不完整或已变化，须先核全部未决承诺");
      total = page.total;
      for (const candidate of page.rows) {
        if (candidate.tenantId !== order.tenantId || candidate.requesterUserId !== order.customerUserId || seen.has(candidate.id)) return planConflict("原订舱集合包含范围外或重复对象");
        seen.add(candidate.id);
        if (candidate.id === value.id || ["rejected", "cancelled"].includes(candidate.state)) continue;
        const linked = candidate.contractSource, schedule = candidate.offer?.schedule ?? candidate.requestedSchedule,
          sameScope = linked?.projectId === source.projectId && linked.scopeId === source.scopeId,
          unresolved = !linked && (schedule ? schedule.mode === source.mode
            && JSON.stringify(schedule.from) === JSON.stringify(source.from) && JSON.stringify(schedule.to) === JSON.stringify(source.to)
            : candidate.railwayRequest ? JSON.stringify(candidate.railwayRequest.source.from) === JSON.stringify(source.from)
              && JSON.stringify(candidate.railwayRequest.source.to) === JSON.stringify(source.to) : true);
        if (sameScope || unresolved) return planConflict("原干线仍有未决、已确认或无法归属的订舱承诺，不能按本次失败自动解除");
      }
      offset += page.rows.length;
    } while (offset < total);
    if (!seen.has(value.id)) return planConflict("原失败订舱未包含在当前完整集合中");
    return TrunkFailureBasis.parse({ tenantId: order.tenantId, enterpriseId: order.enterpriseId, orderId: order.id, orderRevision: order.revision,
      projectId: source.projectId, projectRevision: projectSource.project.revision, condition, cargo, failure: reference,
      trunkOrderId: trunk.id, trunkOrderRevision: trunk.revision, reason: failure.reason, occurredAt: failure.occurredAt });
  }
  private async originalFailureIn(context: WaybillsContext, reference: { operationId: string; bookingId: string; bookingRevision: number }, value: Booking): Promise<OriginalBookingFailure | null> {
    const source = await this.contracts.originalIn(context, value), operation = await context.store.waybills.operation(reference.operationId);
    if (!source || operation.status === "absent") return null;
    if (value.railwayRequest) return originalRailwayFailureIn(this.workflow, context, reference, value, source);
    if (operation.status !== "recorded") planConflict("订舱失败原号被其他动作占用");
    const receipt = operation.receipt, original = await context.store.waybills.version("booking", value.id, reference.bookingRevision),
      before = reference.bookingRevision > 1 ? await context.store.waybills.version("booking", value.id, reference.bookingRevision - 1) : undefined;
    if (!original || !before || value.state !== "rejected" || original.state !== "rejected" || value.revision !== reference.bookingRevision
      || value.failureOperation && JSON.stringify(value.failureOperation) !== JSON.stringify(reference)
      || original.tenantId !== value.tenantId || original.enterpriseId !== value.enterpriseId || original.requesterUserId !== value.requesterUserId
      || before.tenantId !== value.tenantId || before.enterpriseId !== value.enterpriseId || before.requesterUserId !== value.requesterUserId
      || JSON.stringify(original.contractSource) !== JSON.stringify(source) || JSON.stringify(before.contractSource) !== JSON.stringify(source)
      || receipt.operationId !== reference.operationId || receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId
      || receipt.requesterUserId !== value.requesterUserId || receipt.actorId !== original.updatedBy || receipt.records.length !== 1
      || receipt.records[0].kind !== "booking" || receipt.records[0].id !== value.id || receipt.records[0].revision !== reference.bookingRevision
      || receipt.records[0].state !== "rejected" || !["reject_booking", "record_booking_external"].includes(receipt.action))
      return planConflict("所选原号不是该合同订舱的明确拒绝结果");
    const external = receipt.action === "record_booking_external" ? original.observations.at(-1) : null;
    if (external ? external.status !== "rejected" || original.observations.length !== before.observations.length + 1
      || JSON.stringify(original.observations.slice(0, -1)) !== JSON.stringify(before.observations)
      || !before.offer || before.acceptedOfferVersion !== before.offer.version || before.customerDecision?.decision !== "accept"
      : receipt.action !== "reject_booking" || !["submitted", "offered"].includes(before.state) || before.observations.length > 0)
      return planConflict("订舱拒绝缺少原提议／接受／外部发生依据");
    const command = external ? RecordBookingExternal.parse({ operationId: reference.operationId, expectedRevision: before.revision,
      status: external.status, provider: external.provider, reference: external.reference, occurredAt: external.occurredAt, evidence: external.evidence })
      : BookingAction.parse({ operationId: reference.operationId, expectedRevision: before.revision, evidence: original.evidence });
    if (receipt.fingerprint !== bookingOperationFingerprint({ ...context.principal, subjectId: original.updatedBy, audience: "operator" }, value.enterpriseId, receipt.action, value.id, command)
      || (await context.store.waybills.capacities({ bookingId: value.id })).some(capacity => capacity.state !== "released" || capacity.tripId || capacity.waybillId)
      || original.linkedWaybillId || value.linkedWaybillId) return planConflict("原拒绝命令不符或仍有未核明的预订占用");
    return OriginalBookingFailure.parse({ ...reference, tenantId: value.tenantId, enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId,
      contractSource: source, reason: external ? "external_rejected" : "carrier_rejected", occurredAt: external?.occurredAt ?? original.updatedAt,
      evidence: external?.evidence ?? original.evidence, external: external ?? null });
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string | null, action: WaybillReceipt["action"], target: string | null,
    input: Input, newBusiness: boolean, work: (context: WaybillsContext) => Promise<WaybillReceipt>) {
    const customer = principal.audience === "client", permission = customer ? "waybills:self" : "waybills:manage";
    const fingerprint = bookingOperationFingerprint(principal, enterpriseId, action, target, input);
    return this.workflow.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness: newBusiness }, async (store, access) => {
      const context = this.context(principal, { store, access });
      if (customer) { if (enterpriseId !== null) waybillDenied("客户不能使用企业办理入口"); this.customer(context); }
      else { if (!enterpriseId) waybillDenied("须选择当前受权预订企业"); await this.workflow.enterprise(context, enterpriseId!, permission, true, newBusiness); }
      const previous = await store.waybills.operation(input.operationId);
      if (previous.status !== "absent") {
        if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint) throw new MultimodalError("operation_conflict", "原操作号已被其他办理占用");
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt;
        await this.assertReceipt(context, receipt); return WaybillReceiptSchema.parse(receipt);
      }
      const receipt = await work(context); await store.waybills.saveReceipt({ ...receipt, actorId: access.userId, fingerprint }); return receipt;
    });
  }
  request(principal: CorePrincipal, input: unknown) {
    const command = RequestBooking.parse(input);
    return this.change(principal, null, "request_booking", command.schedule.id, command, true, async context => {
      this.customer(context); this.quantities(command.requested); const schedule = await this.schedule(context, command.schedule);
      if (command.requested.some(value => !schedule.data.capacities.some(dimension => dimension.unit === value.unit))) planConflict("申请维度不是原班期支持的容量单位");
      let contractSource: Booking["contractSource"];
      if (command.contract) {
        const selected = await this.contracts.readIn(context, schedule.record.enterpriseId!, context.access.userId, command.contract, schedule.snapshot);
        await context.store.orders.lockProject(selected.projectId);
        const source = await this.contracts.readIn(context, schedule.record.enterpriseId!, context.access.userId, command.contract, schedule.snapshot);
        this.contracts.assertQuantities(source, command.requested); contractSource = { ...source, requestOperationId: command.operationId };
      }
      const value: Booking = { ...this.workflow.stamp(context, schedule.record.enterpriseId!), requesterUserId: context.access.userId, state: "submitted",
        ...(contractSource ? { contractSource } : {}),
        requestedSchedule: schedule.snapshot, requested: command.requested, cargoDescription: command.cargoDescription, customerRequirements: command.customerRequirements,
        contactName: command.contactName, contactPhone: command.contactPhone, offer: null, acceptedOfferVersion: null, customerDecision: null, capacityReservationIds: [], observations: [],
        cancellationEvidence: null, linkedWaybillId: null, evidence: command.evidence, externalConnection: "not_connected" };
      await context.store.waybills.save({ kind: "booking", value }, 0); return this.result(context, value, command.operationId, "request_booking", "booking_requested", command.evidence);
    });
  }
  offer(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = OfferBooking.parse(input);
    return this.change(principal, enterpriseId, "offer_booking", id, command, true, async context => {
      const previous = await this.workflow.get(context, "booking", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.railwayRequest || !previous.requestedSchedule) planConflict("大宗铁路请车沿原分批批复入口办理，不能改成客户班期提议");
      if (previous.enterpriseId !== enterpriseId || !["submitted", "offered"].includes(previous.state) || previous.observations.length) planConflict("原申请已接受或已办理外部确认，不能覆盖提议");
      this.quantities(command.capacities); const schedule = await this.schedule(context, command.schedule, enterpriseId, true);
      await this.contracts.currentIn(context, previous, schedule.snapshot);
      if (schedule.data.mode !== previous.requestedSchedule.mode || previous.requested.some(value => !command.capacities.some(candidate => candidate.unit === value.unit)) || command.capacities.some(value => {
        const requested = previous.requested.find(candidate => candidate.unit === value.unit); return requested && compare(decimal(value.quantity), decimal(requested.quantity)) > 0;
      })) planConflict("提议方式或数量超出原客户申请");
      if (Date.parse(command.validUntil) <= this.workflow.clock().getTime() || Date.parse(command.validUntil) > Date.parse(schedule.data.cutoffAt ?? schedule.data.departureAt)) planConflict("提议有效期须在当前与截单时间之间");
      if (schedule.data.capacities.length !== command.capacities.length || schedule.data.capacities.some(value => !command.capacities.some(candidate => candidate.unit === value.unit))) planConflict("须提供全部原容量维度，不能只确认箱位而遗漏重量");
      await context.store.waybills.lockResources([command.schedule.id, ...(previous.offer ? [previous.offer.schedule.reference.id] : [])]);
      await this.releaseIn(context, previous, command.evidence);
      const existing = (await context.store.waybills.capacities({ targetIds: [command.schedule.id] })).filter(value => value.state !== "released"), ids: string[] = [];
      for (const requested of command.capacities) {
        const capacity = schedule.data.capacities.find(value => value.unit === requested.unit);
        if (!capacity || capacity.confirmed === null || compare(add(sumQuantity(existing.filter(value => value.unit === requested.unit), value => value.quantity), decimal(requested.quantity)), decimal(capacity.confirmed)) > 0) planConflict("本班确认份额不足，须提出客户可确认的真实余量");
        const value: CapacityReservation = { ...this.workflow.stamp(context, enterpriseId), state: "reserved", tripId: null, waybillId: null, bookingId: previous.id,
          target: command.schedule, unit: requested.unit, quantity: requested.quantity, from: schedule.data.departureAt, until: schedule.data.arrivalAt, releasedAt: null, evidence: command.evidence };
        await context.store.waybills.save({ kind: "capacity", value }, 0); ids.push(value.id);
      }
      const value: Booking = { ...previous, ...this.workflow.stamp(context, enterpriseId, previous), state: "offered", capacityReservationIds: ids,
        offer: { version: (previous.offer?.version ?? 0) + 1, schedule: schedule.snapshot, capacities: command.capacities, terms: command.terms, validUntil: command.validUntil,
          offeredAt: this.workflow.clock().toISOString(), offeredBy: context.access.userId, evidence: command.evidence }, evidence: command.evidence };
      await context.store.waybills.save({ kind: "booking", value }, previous.revision); return this.result(context, value, command.operationId, "offer_booking", "booking_offered", command.evidence);
    });
  }
  respond(principal: CorePrincipal, id: string, input: unknown) {
    const command = RespondBooking.parse(input);
    return this.change(principal, null, "respond_booking", id, command, command.decision === "accept", async context => {
      const previous = await this.workflow.get(context, "booking", id); this.customer(context, previous); expectPlanRevision(previous, command.expectedRevision);
      if (previous.railwayRequest) planConflict("铁路请车不能用班期接受动作代替真实批复");
      if (previous.state !== "offered" || !previous.offer || previous.offer.version !== command.offerVersion) planConflict("原提议版本已经变化");
      if (command.decision === "accept") {
        if (Date.parse(previous.offer.validUntil) <= this.workflow.clock().getTime()) planConflict("原提议已过期，须由企业提出新版本");
        await this.schedule(context, previous.offer.schedule.reference, previous.enterpriseId, true);
        await this.contracts.currentIn(context, previous, previous.offer.schedule);
        const capacities = await context.store.waybills.capacities({ bookingId: id });
        if (previous.capacityReservationIds.some(id => !capacities.some(value => value.id === id && value.state === "reserved" && value.tripId === null))) planConflict("原提议份额已变化，不能确认");
      } else await this.releaseIn(context, previous, command.evidence);
      const value: Booking = { ...previous, ...this.workflow.stamp(context, previous.enterpriseId, previous), state: command.decision === "accept" ? "accepted" : "cancelled",
        acceptedOfferVersion: command.decision === "accept" ? command.offerVersion : null, customerDecision: { decision: command.decision, decidedAt: this.workflow.clock().toISOString(), evidence: command.evidence }, evidence: command.evidence };
      await context.store.waybills.save({ kind: "booking", value }, previous.revision); return this.result(context, value, command.operationId, "respond_booking", "booking_responded", command.evidence);
    });
  }
  external(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    const command = RecordBookingExternal.parse(input);
    return this.change(principal, enterpriseId, "record_booking_external", id, command, false, async context => {
      const observed = await this.workflow.get(context, "booking", id);
      if (observed.contractSource) await context.store.orders.lockProject(observed.contractSource.projectId);
      const previous = await this.workflow.get(context, "booking", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.railwayRequest) planConflict("大宗铁路外部观察须沿同一请车原号及分批责任入口");
      if (previous.enterpriseId !== enterpriseId || !previous.offer || previous.acceptedOfferVersion !== previous.offer.version
        || !["accepted", "pending_external", "unknown", "confirmed", "cancel_requested"].includes(previous.state)) planConflict("须有客户已接受的明确提议，才能核对外部原申请");
      await this.contracts.originalIn(context, previous);
      if (Date.parse(command.occurredAt) > this.workflow.clock().getTime() || Date.parse(command.occurredAt) < Date.parse(previous.customerDecision!.decidedAt)) planConflict("外部发生时间无效");
      const original = previous.observations[0], latest = previous.observations[previous.observations.length - 1];
      if (original && (original.provider !== command.provider || original.reference !== command.reference)) planConflict("未知或取消核对须沿同一外部原申请，不能换号重订");
      if (latest && Date.parse(command.occurredAt) < Date.parse(latest.occurredAt) || previous.observations.some(value => value.status === command.status && value.occurredAt === command.occurredAt)) planConflict("迟到或重复外部事实须沿原更正流程");
      if ((command.status === "cancelled" || command.status === "cancel_rejected") && previous.state !== "cancel_requested"
        || previous.state === "confirmed" && command.status !== "confirmed") planConflict("已确认预订须先提交取消申请，才能登记取消或取消未获准结果");
      if (previous.state === "cancel_requested" && command.status === "rejected" && previous.observations.some(row => row.status === "confirmed"))
        planConflict("已确认预订取消未获准须记为取消未获准，不能按原申请拒绝释放份额");
      const releasing = command.status === "cancelled" || command.status === "rejected";
      if (releasing) await this.releaseIn(context, previous, command.evidence);
      const restoreBeforeCancel = (): Booking["state"] => {
        if (previous.observations.some(row => row.status === "confirmed")) return "confirmed";
        for (let i = previous.observations.length - 1; i >= 0; i--) {
          if (previous.observations[i].status === "pending") return "pending_external";
          if (previous.observations[i].status === "unknown") return "unknown";
        }
        return "accepted";
      };
      const state: Booking["state"] = releasing ? command.status as "cancelled" | "rejected"
        : command.status === "cancel_rejected" ? restoreBeforeCancel()
        : previous.state === "cancel_requested" ? "cancel_requested"
        : command.status === "pending" ? "pending_external" : command.status as "unknown" | "confirmed";
      const value: Booking = { ...previous, ...this.workflow.stamp(context, enterpriseId, previous), state,
        ...(state === "rejected" ? { failureOperation: { operationId: command.operationId, bookingId: id, bookingRevision: previous.revision + 1 } } : {}), observations: [...previous.observations,
        { status: command.status, provider: command.provider, reference: command.reference, occurredAt: command.occurredAt, recordedAt: this.workflow.clock().toISOString(), evidence: command.evidence }], evidence: command.evidence };
      await context.store.waybills.save({ kind: "booking", value }, previous.revision); return this.result(context, value, command.operationId, "record_booking_external", "booking_external_recorded", command.evidence);
    });
  }
  cancel(principal: CorePrincipal, id: string, input: unknown, enterpriseId: string | null = null, reject = false) {
    const command = BookingAction.parse(input), action = reject ? "reject_booking" : "cancel_booking";
    return this.change(principal, enterpriseId, action, id, command, false, async context => {
      const observed = await this.workflow.get(context, "booking", id);
      if (observed.contractSource) await context.store.orders.lockProject(observed.contractSource.projectId);
      const previous = await this.workflow.get(context, "booking", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.railwayRequest) planConflict("铁路申请取消须沿原请车入口，不能借普通班期取消直接释放货物");
      if (principal.audience === "client") { this.customer(context, previous); if (reject) waybillDenied("客户不能代企业拒绝申请"); }
      else if (previous.enterpriseId !== enterpriseId) waybillDenied("不是本企业原预订");
      await this.contracts.originalIn(context, previous);
      if (["cancelled", "rejected", "allocated", "cancel_requested"].includes(previous.state) || reject && !["submitted", "offered"].includes(previous.state)) planConflict("当前预订须沿原处理结果或运单责任核对");
      const external = previous.observations.length > 0;
      if (!external) await this.releaseIn(context, previous, command.evidence);
      const value: Booking = { ...previous, ...this.workflow.stamp(context, previous.enterpriseId, previous), state: external ? "cancel_requested" : reject ? "rejected" : "cancelled",
        ...(!external && reject ? { failureOperation: { operationId: command.operationId, bookingId: id, bookingRevision: previous.revision + 1 } } : {}),
        cancellationEvidence: command.evidence, evidence: command.evidence };
      await context.store.waybills.save({ kind: "booking", value }, previous.revision);
      return this.result(context, value, command.operationId, action, external ? "booking_cancel_requested" : reject ? "booking_rejected" : "booking_cancelled", command.evidence);
    });
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = BookingQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business" }, async (store, access) => {
      const context = this.context(principal, { store, access }); this.customer(context); const page = await store.waybills.bookings(access.userId, query);
      const rows = []; for (const value of page.rows) { await this.assertReadIn(context, value); rows.push(customerBooking(value)); }
      return CustomerBookingsPage.parse({ rows, total: page.total });
    });
  }
  preview(principal: CorePrincipal, reference: TransportReference, input: unknown = { version: reference.version }) {
    const query = BookingPreviewQuery.parse(input);
    if (query.version !== reference.version) planConflict("原班期预览版本不符");
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business" }, async (store, access) => {
      const context = this.context(principal, { store, access }); this.customer(context);
      const { snapshot, record, data } = await this.schedule(context, reference), enterprise = await store.find(record.enterpriseId!);
      return BookingPreview.parse({ schedule: snapshot, enterpriseId: record.enterpriseId, enterpriseName: enterprise!.legalName, capacities: data.capacities,
        contract: query.orderId ? await this.contracts.readIn(context, record.enterpriseId!, access.userId, { orderId: query.orderId, orderRevision: query.orderRevision! }, snapshot) : null,
        contractChoices: await this.contracts.choicesIn(context, record.enterpriseId!, snapshot, query.offset),
        source: { provider: record.source.provider, observedAt: record.source.observedAt, confirmation: record.source.confirmation }, externalConnection: "not_connected" });
    });
  }
  get(principal: CorePrincipal, id: string) {
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business" }, async (store, access) => {
      const context = this.context(principal, { store, access }), value = await this.workflow.get(context, "booking", id); await this.assertReadIn(context, value); return customerBooking(value);
    });
  }
  receipt(principal: CorePrincipal, operationId: string) {
    Id.parse(operationId);
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "original_receipt" }, async (store, access) => {
      const context = this.context(principal, { store, access }); this.customer(context); const original = await store.waybills.operation(operationId);
      if (original.status !== "recorded" || original.receipt.actorId !== access.userId || !["request_booking", "respond_booking", "cancel_booking"].includes(original.receipt.action)) return CustomerBookingReceiptLookup.parse({ status: "unavailable" });
      const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = original.receipt;
      await this.assertReceipt(context, receipt); return CustomerBookingReceiptLookup.parse({ status: "recorded", receipt: CustomerBookingReceipt.parse(receipt) });
    });
  }
}
