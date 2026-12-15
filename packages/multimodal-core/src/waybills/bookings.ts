/** 班期人工预订参加原事务和容量账；客户只确认本人明确提议，企业凭外部真实结果确认或解除，unknown不释放。 */
import { createHash } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { add, compare, decimal } from "../billing/decimal";
import { expectPlanRevision } from "../transport-plans/context";
import { planConflict, positive, sumQuantity } from "../transport-plans/rules";
import type { TransportReference } from "../transport-resources/contracts";
import { bookingGaps, BookingAction, BookingPreview, BookingQuery, CustomerBooking, CustomerBookingReceipt, CustomerBookingReceiptLookup, CustomerBookingsPage, OfferBooking, RecordBookingExternal,
  RequestBooking, RespondBooking, type Booking } from "./booking-contracts";
import { WaybillReceiptSchema, type CapacityReservation, type WaybillReceipt } from "./contracts";
import { WaybillsWorkflow, waybillDenied } from "./context";
import type { BookingEvent, WaybillsContext } from "./ports";

export function customerBooking(value: Booking) {
  const { createdBy: _creator, updatedBy: _editor, capacityReservationIds: _reservations, offer, ...fields } = value;
  const { offeredBy: _operator, ...proposal } = offer ?? {}; return CustomerBooking.parse({ ...fields, offer: offer ? proposal : null, unfulfilled: bookingGaps(value) });
}
export class WaybillBookings {
  constructor(readonly workflow: WaybillsWorkflow) {}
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
    if (context.principal.audience === "client") CustomerBookingReceipt.parse(receipt);
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string | null, action: WaybillReceipt["action"], target: string | null,
    input: Input, newBusiness: boolean, work: (context: WaybillsContext) => Promise<WaybillReceipt>) {
    const customer = principal.audience === "client", permission = customer ? "waybills:self" : "waybills:manage";
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.tenantId, principal.subjectId, principal.audience, enterpriseId, action, target, input])).digest("hex");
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
      const value: Booking = { ...this.workflow.stamp(context, schedule.record.enterpriseId!), requesterUserId: context.access.userId, state: "submitted",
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
      if (previous.enterpriseId !== enterpriseId || !["submitted", "offered"].includes(previous.state) || previous.observations.length) planConflict("原申请已接受或已办理外部确认，不能覆盖提议");
      this.quantities(command.capacities); const schedule = await this.schedule(context, command.schedule, enterpriseId, true);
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
      if (previous.state !== "offered" || !previous.offer || previous.offer.version !== command.offerVersion) planConflict("原提议版本已经变化");
      if (command.decision === "accept") {
        if (Date.parse(previous.offer.validUntil) <= this.workflow.clock().getTime()) planConflict("原提议已过期，须由企业提出新版本");
        await this.schedule(context, previous.offer.schedule.reference, previous.enterpriseId, true);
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
      const previous = await this.workflow.get(context, "booking", id); expectPlanRevision(previous, command.expectedRevision);
      if (previous.enterpriseId !== enterpriseId || !previous.offer || previous.acceptedOfferVersion !== previous.offer.version
        || !["accepted", "pending_external", "unknown", "confirmed", "cancel_requested"].includes(previous.state)) planConflict("须有客户已接受的明确提议，才能核对外部原申请");
      if (Date.parse(command.occurredAt) > this.workflow.clock().getTime() || Date.parse(command.occurredAt) < Date.parse(previous.customerDecision!.decidedAt)) planConflict("外部发生时间无效");
      const original = previous.observations[0], latest = previous.observations[previous.observations.length - 1];
      if (original && (original.provider !== command.provider || original.reference !== command.reference)) planConflict("未知或取消核对须沿同一外部原申请，不能换号重订");
      if (latest && Date.parse(command.occurredAt) < Date.parse(latest.occurredAt) || previous.observations.some(value => value.status === command.status && value.occurredAt === command.occurredAt)) planConflict("迟到或重复外部事实须沿原更正流程");
      if (command.status === "cancelled" && previous.state !== "cancel_requested" || previous.state === "confirmed" && command.status !== "confirmed") planConflict("已确认预订不能无原取消申请退回未确认状态");
      const releasing = command.status === "cancelled" || command.status === "rejected";
      if (releasing) await this.releaseIn(context, previous, command.evidence);
      const state = releasing ? command.status as "cancelled" | "rejected" : previous.state === "cancel_requested" ? "cancel_requested"
        : command.status === "pending" ? "pending_external" : command.status as "unknown" | "confirmed";
      const value: Booking = { ...previous, ...this.workflow.stamp(context, enterpriseId, previous), state, observations: [...previous.observations,
        { status: command.status, provider: command.provider, reference: command.reference, occurredAt: command.occurredAt, recordedAt: this.workflow.clock().toISOString(), evidence: command.evidence }], evidence: command.evidence };
      await context.store.waybills.save({ kind: "booking", value }, previous.revision); return this.result(context, value, command.operationId, "record_booking_external", "booking_external_recorded", command.evidence);
    });
  }
  cancel(principal: CorePrincipal, id: string, input: unknown, enterpriseId: string | null = null, reject = false) {
    const command = BookingAction.parse(input), action = reject ? "reject_booking" : "cancel_booking";
    return this.change(principal, enterpriseId, action, id, command, false, async context => {
      const previous = await this.workflow.get(context, "booking", id); expectPlanRevision(previous, command.expectedRevision);
      if (principal.audience === "client") { this.customer(context, previous); if (reject) waybillDenied("客户不能代企业拒绝申请"); }
      else if (previous.enterpriseId !== enterpriseId) waybillDenied("不是本企业原预订");
      if (["cancelled", "rejected", "allocated", "cancel_requested"].includes(previous.state) || reject && !["submitted", "offered"].includes(previous.state)) planConflict("当前预订须沿原处理结果或运单责任核对");
      const external = previous.observations.length > 0;
      if (!external) await this.releaseIn(context, previous, command.evidence);
      const value: Booking = { ...previous, ...this.workflow.stamp(context, previous.enterpriseId, previous), state: external ? "cancel_requested" : reject ? "rejected" : "cancelled", cancellationEvidence: command.evidence, evidence: command.evidence };
      await context.store.waybills.save({ kind: "booking", value }, previous.revision);
      return this.result(context, value, command.operationId, action, external ? "booking_cancel_requested" : reject ? "booking_rejected" : "booking_cancelled", command.evidence);
    });
  }
  page(principal: CorePrincipal, input: unknown) {
    const query = BookingQuery.parse(input);
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business" }, async (store, access) => {
      const context = this.context(principal, { store, access }); this.customer(context); const page = await store.waybills.bookings(access.userId, query);
      return CustomerBookingsPage.parse({ rows: page.rows.map(value => { this.customer(context, value); return customerBooking(value); }), total: page.total });
    });
  }
  preview(principal: CorePrincipal, reference: TransportReference) {
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business" }, async (store, access) => {
      const context = this.context(principal, { store, access }); this.customer(context);
      const { snapshot, record, data } = await this.schedule(context, reference), enterprise = await store.find(record.enterpriseId!);
      return BookingPreview.parse({ schedule: snapshot, enterpriseId: record.enterpriseId, enterpriseName: enterprise!.legalName, capacities: data.capacities,
        source: { provider: record.source.provider, observedAt: record.source.observedAt, confirmation: record.source.confirmation }, externalConnection: "not_connected" });
    });
  }
  get(principal: CorePrincipal, id: string) {
    return this.workflow.execution.run({ principal, permission: "waybills:self", purpose: "business" }, async (store, access) => {
      const context = this.context(principal, { store, access }), value = await this.workflow.get(context, "booking", id); this.customer(context, value); return customerBooking(value);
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
