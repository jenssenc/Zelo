/** 原铁路Booking的消息Codec；生产只读同Native已存版本，确认只用原收据／历史，不创建消息账、事务或外部结果。 */
import { z } from "zod";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import { multimodalNative } from "./postgres";
import type { MultimodalRepository } from "./service";
import { CommunicationEvent } from "./communications/contracts";
import { communicationEvents } from "./communications/event-declarations";
import { isRailwayCommunicationEventType, RAILWAY_COMMUNICATION_STAGES } from "./communications/railway-events";
import { BookingSchema, type Booking } from "./waybills/booking-contracts";
import { WaybillReceiptSchema, type WaybillReceipt } from "./waybills/contracts";
import type { StoredWaybillReceipt } from "./waybills/ports";
import { RailwayRequestAction, RailwayRequestPhase, type RailwayRequest } from "./waybills/rail-requests/contracts";
import type { RailwayRequestsDependencies } from "./waybills/rail-requests/ports";
import { railwayBookingState, railwayRequestPhase } from "./waybills/rail-requests/facts";

type RailwayStageEvent = Parameters<NonNullable<RailwayRequestsDependencies["events"]>["appendIn"]>[1];
const stageInput = CommunicationEvent.pick({ tenantId: true, operationId: true, occurredAt: true, evidence: true }).extend({
  enterpriseId: CommunicationEvent.shape.enterpriseId.unwrap(), actorEnterpriseId: CommunicationEvent.shape.enterpriseId.unwrap(),
  orderId: CommunicationEvent.shape.enterpriseId.unwrap(), requesterUserId: CommunicationEvent.shape.requesterUserId.unwrap(),
  action: RailwayRequestAction, phase: RailwayRequestPhase,
  record: CommunicationEvent.shape.record.extend({ kind: z.literal("booking") })
}).strict() satisfies z.ZodType<RailwayStageEvent>;
const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);
const refuse = (message: string): never => { throw new MultimodalError("operation_conflict", message); };
const proof = "原铁路操作、订舱版本与完整分配关系";

export function railwayStageCommunicationEvent(input: RailwayStageEvent): CommunicationEvent {
  const event = stageInput.parse(input);
  return CommunicationEvent.parse({ tenantId: event.tenantId, enterpriseId: event.enterpriseId, actorEnterpriseId: event.actorEnterpriseId,
    requesterUserId: event.requesterUserId, orderId: event.orderId, operationId: event.operationId,
    type: RAILWAY_COMMUNICATION_STAGES[event.action].type, railwayPhase: event.phase, record: event.record,
    evidence: proof, occurredAt: event.occurredAt });
}

function railwayBinding(booking: Booking): RailwayRequest {
  const request = booking.railwayRequest;
  if (!request || booking.requestedSchedule !== null || booking.linkedWaybillId !== null || request.source.tenantId !== booking.tenantId
    || request.source.operatorEnterpriseId !== booking.enterpriseId) return refuse("铁路消息缺少原订舱或准确办理企业");
  const execution = request.origin.execution, origin = execution.kind === "commission" ? execution : execution.reference;
  if (origin.orderId !== request.source.orderId || execution.orderRevision !== request.source.orderRevision
    || origin.planId !== request.source.planId || origin.planVersion !== request.source.planVersion || origin.flowId !== request.source.flowId
    || !same(request.goods.node, request.source.from)) return refuse("铁路消息的原合同、计划或到场来源不一致");
  return request;
}
function historyFor(booking: Booking, operationId: string) {
  const request = railwayBinding(booking), rows = request.history.filter(value => value.operationId === operationId);
  if (rows.length !== 1 || rows[0].bookingRevision !== booking.revision || rows[0].userId !== booking.updatedBy
    || rows[0].recordedAt !== booking.updatedAt) return refuse("铁路消息缺少同号准确订舱历史");
  const computed = railwayBookingState(request), restored = ["unload_waybill", "cancel_waybill"].includes(rows[0].action);
  if (booking.state !== (restored && ["rejected", "cancelled"].includes(computed) ? "unknown" : computed))
    return refuse("铁路消息的原阶段与订舱状态不符");
  return rows[0];
}
function assignmentFacts(booking: Booking) {
  const request = railwayBinding(booking), operations = new Set<string>();
  for (const assignment of request.assignments) {
    const recorded = request.history.filter(value => value.operationId === assignment.operationId && value.action === "assign_waybill");
    const allocations = request.allocations.filter(value => value.operationId === assignment.allocationOperationId);
    if (operations.has(assignment.operationId) || recorded.length !== 1 || recorded[0].bookingRevision > booking.revision || allocations.length !== 1
      || new Set(assignment.cargoReservationIds).size !== assignment.cargoReservationIds.length
      || new Set(assignment.wagons.map(value => value.id + ":" + value.version)).size !== assignment.wagons.length
      || assignment.cargo.some(value => !request.source.cargo.some(line => line.lineId === value.lineId && line.unit === value.unit))
      || (assignment.state === "allocated" ? assignment.restoredOperationId !== null || assignment.restoredAt !== null
        : !assignment.restoredOperationId || !assignment.restoredAt || request.history.filter(value => value.operationId === assignment.restoredOperationId
          && ["unload_waybill", "cancel_waybill"].includes(value.action)).length !== 1)) return refuse("铁路原分配关系缺失、重复或错域");
    operations.add(assignment.operationId);
  }
  return request.assignments;
}
function typeFor(booking: Booking, action: WaybillReceipt["action"], operationId: string): CommunicationEvent["type"] {
  if (RailwayRequestAction.safeParse(action).success) {
    const stage = RailwayRequestAction.parse(action); return RAILWAY_COMMUNICATION_STAGES[stage].type;
  }
  const assignments = assignmentFacts(booking);
  if (action === "assign_waybill" && assignments.filter(value => value.operationId === operationId && value.state === "allocated").length === 1)
    return "booking_allocated";
  if (["unload_waybill", "cancel_waybill"].includes(action)
    && assignments.filter(value => value.restoredOperationId === operationId && value.state === "restored").length === 1) return "booking_restored";
  return refuse("铁路订舱原操作未形成对应阶段或分批转配／恢复");
}
function canonical(booking: Booking, operationId: string, type: CommunicationEvent["type"]): CommunicationEvent {
  const request = railwayBinding(booking);
  return CommunicationEvent.parse({ tenantId: booking.tenantId, enterpriseId: request.source.enterpriseId, actorEnterpriseId: booking.enterpriseId,
    orderId: request.source.orderId, requesterUserId: booking.requesterUserId, operationId, type,
    record: { kind: "booking", id: booking.id, revision: booking.revision, state: booking.state },
    ...(isRailwayCommunicationEventType(type) ? { railwayPhase: railwayRequestPhase(request) } : {}), evidence: proof, occurredAt: booking.updatedAt });
}

/** 原生产回调可早于收据保存；这里只核已存Booking与来源，原收据确认由下方Codec及根source.confirm完成。 */
export async function bookingCommunicationEventIn(store: MultimodalRepository, input: CommunicationEvent): Promise<CommunicationEvent> {
  const native = multimodalNative(store), check = () => { if (multimodalNative(store) !== native) refuse("预订消息已离开原Native"); };
  try {
    const event = CommunicationEvent.parse(input);
    if (event.record.kind !== "booking" || communicationEvents[event.type].kind !== "booking") return refuse("预订消息不能使用其他业务对象或事件类型");
    const stored = await store.waybills.version("booking", event.record.id, event.record.revision); check();
    const booking = BookingSchema.parse(stored);
    if (booking.tenantId !== event.tenantId || booking.id !== event.record.id || booking.revision !== event.record.revision
      || booking.state !== event.record.state || booking.requesterUserId !== event.requesterUserId || booking.updatedAt !== event.occurredAt)
      return refuse("预订消息缺少准确已存版本、客户或时间");
    if (!booking.railwayRequest) {
      if (isRailwayCommunicationEventType(event.type) || event.enterpriseId !== booking.enterpriseId || event.actorEnterpriseId !== undefined
        || event.orderId !== undefined || event.railwayPhase !== undefined || event.operatorEnterpriseId !== undefined
        || event.supplierEnterpriseId !== undefined || event.projectId !== undefined || event.receiverEnterpriseId !== undefined)
        return refuse("普通预订不能冒充铁路阶段或带入其他主体");
      return event;
    }
    const request = railwayBinding(booking), history = historyFor(booking, event.operationId), type = typeFor(booking, history.action, event.operationId);
    if (type !== event.type) return refuse("铁路消息与原历史动作不一致");
    const expected = canonical(booking, event.operationId, type), rawBooking = !isRailwayCommunicationEventType(type)
      && event.enterpriseId === booking.enterpriseId && event.actorEnterpriseId === undefined && event.orderId === undefined && event.railwayPhase === undefined;
    if (!rawBooking && (event.enterpriseId !== expected.enterpriseId || event.actorEnterpriseId !== expected.actorEnterpriseId
      || event.orderId !== expected.orderId || event.railwayPhase !== expected.railwayPhase)
      || event.operatorEnterpriseId !== undefined || event.supplierEnterpriseId !== undefined || event.projectId !== undefined
      || event.receiverEnterpriseId !== undefined) return refuse("铁路消息的卖方、办理企业或原阶段不一致");
    const order = await store.orders.version("order", request.source.orderId, request.source.orderRevision); check();
    if (!order || order.id !== request.source.orderId || order.revision !== request.source.orderRevision || order.tenantId !== booking.tenantId
      || order.enterpriseId !== request.source.enterpriseId || order.customerUserId !== booking.requesterUserId) return refuse("铁路消息缺少原合同及客户来源");
    for (const assignment of assignmentFacts(booking)) {
      const bill = await store.waybills.version("waybill", assignment.waybillId, assignment.waybillRevision); check();
      const trip = await store.waybills.version("trip", assignment.tripId, assignment.tripRevision); check();
      const allocation = request.allocations.find(value => value.operationId === assignment.allocationOperationId);
      const tripAssignment = trip?.assignment;
      if (!bill || !trip || !allocation || bill.id !== assignment.waybillId || bill.revision !== assignment.waybillRevision
        || bill.tenantId !== booking.tenantId || bill.enterpriseId !== request.source.enterpriseId || bill.operatorEnterpriseId !== booking.enterpriseId
        || bill.orderId !== request.source.orderId || bill.planId !== request.source.planId || bill.segmentId !== request.source.segmentId
        || bill.flowId !== request.source.flowId || bill.tripId !== assignment.tripId || bill.railwayBookingId !== booking.id || bill.mode !== "rail"
        || !same(bill.cargo.map(({ lineId, unit, quantity }) => ({ lineId, unit, quantity })), assignment.cargo)
        || !same([...bill.cargoReservationIds].sort(), [...assignment.cargoReservationIds].sort())
        || trip.tenantId !== booking.tenantId || trip.enterpriseId !== booking.enterpriseId || trip.revision !== assignment.tripRevision
        || !tripAssignment || tripAssignment.mode !== "rail" || !same(tripAssignment.schedule, allocation.schedule)
        || assignment.wagons.some(wagon => !tripAssignment.wagons.some(value => same(value, wagon)))) return refuse("铁路消息缺少完整原运单、趟次及分配关系");
    }
    return expected;
  } finally { check(); }
}

/** 只接受根原操作读取所得的StoredWaybillReceipt；actor／指纹不进入消息，不据当前状态猜历史。 */
export function railwayCommunicationEventFromReceipt(input: StoredWaybillReceipt, value: Booking): CommunicationEvent | undefined {
  const booking = BookingSchema.parse(value);
  if (!booking.railwayRequest) return undefined;
  const { actorId, fingerprint, ...raw } = input, receipt = WaybillReceiptSchema.parse(raw), history = historyFor(booking, receipt.operationId);
  if (!BookingSchema.shape.updatedBy.safeParse(actorId).success || !/^[a-f0-9]{64}$/.test(fingerprint)
    || receipt.tenantId !== booking.tenantId || receipt.enterpriseId !== booking.enterpriseId || actorId !== history.userId
    || receipt.action !== history.action || receipt.requesterUserId !== null && receipt.requesterUserId !== booking.requesterUserId)
    return refuse("铁路消息原收据的租户、办理企业、动作或主体不一致");
  const matches = receipt.records.filter(record => record.kind === "booking" && record.id === booking.id);
  if (matches.length !== 1 || matches[0].revision !== booking.revision || matches[0].state !== booking.state)
    return refuse("铁路消息缺少准确原订舱收据定位");
  const type = typeFor(booking, receipt.action, receipt.operationId), assignments = assignmentFacts(booking);
  if (isRailwayCommunicationEventType(type)) {
    if (receipt.requesterUserId !== booking.requesterUserId || receipt.records[0] !== matches[0]
      || receipt.records.filter(record => record.kind === "booking").length !== 1) return refuse("铁路阶段原收据缺少唯一原客户订舱");
  } else {
    const changed = assignments.filter(assignment => type === "booking_allocated" ? assignment.operationId === receipt.operationId
      : assignment.restoredOperationId === receipt.operationId);
    const assignment = changed[0], bills = receipt.records.filter(record => record.kind === "waybill" && record.id === assignment.waybillId);
    if (changed.length !== 1 || bills.length !== 1 || (type === "booking_allocated" ? bills[0].revision !== assignment.waybillRevision
      : bills[0].revision <= assignment.waybillRevision)) return refuse("铁路转配或恢复缺少本批准确原运单收据");
  }
  return canonical(booking, receipt.operationId, type);
}
