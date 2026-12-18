/** 运单与预订消息只消费原事务收据及精确版本；一趟多单分别匹配，当前读权仍由原运输服务决定。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext, WaybillMessageProjection } from "./communications/ports";
import type { OrdersContext } from "./orders/ports";
import type { MultimodalOrdersService } from "./orders/service";
import type { Waybill } from "./waybills/contracts";
import type { Booking } from "./waybills/booking-contracts";
import type { WaybillReceipt } from "./waybills/contracts";
import type { WaybillsContext } from "./waybills/ports";
import type { MultimodalWaybillsService } from "./waybills/service";
import { bookingCommunicationEventIn, railwayCommunicationEventFromReceipt } from "./railway-communications";

const denied = (): never => { throw new MultimodalError("denied", "当前原运输关系不能读取此业务消息"); };
async function currentRecord(store: MultimodalRepository, event: CoreEventEnvelope) {
  if (event.object.objectType === "booking") {
    const value = await store.waybills.get("booking", event.object.objectId);
    if (!value || value.tenantId !== event.tenantId || value.requesterUserId !== event.payload.requesterUserId) return denied();
    const source = value.railwayRequest?.source;
    if (source ? source.enterpriseId !== event.payload.enterpriseId || value.enterpriseId !== event.payload.actorEnterpriseId
      || source.orderId !== event.payload.orderId : value.enterpriseId !== event.payload.enterpriseId) return denied();
    return { kind: "booking", value } as const;
  }
  if (event.object.objectType !== "waybill") return denied();
  const value = await store.waybills.get("waybill", event.object.objectId);
  if (!value || value.tenantId !== event.tenantId || value.enterpriseId !== event.payload.enterpriseId
    || value.operatorEnterpriseId !== event.payload.operatorEnterpriseId || value.orderId !== event.payload.orderId) return denied();
  return { kind: "waybill", value } as const;
}
/** 客户只接收已发生的发运/到达；预计时间和内部配载不冒充此类通知。 */
function customerWaybillEvent(event: CoreEventEnvelope) {
  const type = communicationEventType(event.type);
  return event.object.objectType === "waybill" && (type === "waybill_departed" || type === "waybill_arrived");
}
async function waybillOrder(store: MultimodalRepository, event: CoreEventEnvelope, value: Waybill) {
  const order = await store.orders.get("order", value.orderId);
  if (!order || !customerWaybillEvent(event) || value.id !== event.object.objectId || order.kind !== "transport"
    || order.id !== value.orderId || order.tenantId !== event.tenantId || order.enterpriseId !== value.enterpriseId) return denied();
  return order;
}
async function customerWaybillIn(context: CommunicationContext, event: CoreEventEnvelope, value: Waybill, orders: () => MultimodalOrdersService) {
  if (context.principal.audience !== "client") return denied();
  const current: OrdersContext = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
  const order = await waybillOrder(current.store as MultimodalRepository, event, value);
  await orders().assertReadIn(current, { kind: "order", value: order }, "customer");
  return order;
}
/** 只给同一消息详情补本人的原合同号，不输出整运单、同趟订单或企业内部字段。 */
export function createWaybillMessageSource(orders: () => MultimodalOrdersService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope): Promise<WaybillMessageProjection> => {
    const record = await currentRecord(context.store as MultimodalRepository, event);
    if (record.kind !== "waybill") return denied();
    const order = await customerWaybillIn(context, event, record.value, orders);
    return { enterpriseId: order.enterpriseId,
      source: { kind: "waybill", id: record.value.id, revision: Number(event.object.revision), orderId: order.id } };
  };
}
export function createWaybillCommunicationSource(service: () => MultimodalWaybillsService, orders: () => MultimodalOrdersService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    const current: WaybillsContext = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const record = await currentRecord(current.store as MultimodalRepository, event);
    if (record.kind === "booking") return service().bookings.assertReadIn(current, record.value);
    if (current.principal.audience === "client") { await customerWaybillIn(context, event, record.value, orders); return; }
    if (current.principal.audience !== "operator") return denied();
    for (const enterpriseId of new Set([record.value.enterpriseId, record.value.operatorEnterpriseId])) {
      try { await service().assertReadIn(current, enterpriseId, record); return; }
      catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
    }
    denied();
  };
}
function bookingType(action: WaybillReceipt["action"], value: Booking): CommunicationEvent["type"] | undefined {
  switch (action) {
    case "request_booking": return "booking_requested";
    case "offer_booking": return "booking_offered";
    case "respond_booking": return "booking_responded";
    case "record_booking_external": return "booking_external_recorded";
    case "reject_booking": return value.state === "rejected" ? "booking_rejected" : undefined;
    case "cancel_booking": return value.state === "cancel_requested" ? "booking_cancel_requested" : value.state === "cancelled" ? "booking_cancelled" : undefined;
    case "assign_waybill": return value.state === "allocated" && value.linkedWaybillId ? "booking_allocated" : undefined;
    case "unload_waybill": case "cancel_waybill": return value.state === "confirmed" && value.linkedWaybillId === null ? "booking_restored" : undefined;
    default: return undefined;
  }
}
export function createWaybillEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  const types: Partial<Record<WaybillReceipt["action"], CommunicationEvent["type"]>> = {
    assign_waybill: "waybill_assigned", load_waybill: "waybill_loaded", depart_trip: "waybill_departed", arrive_trip: "waybill_arrived", cancel_waybill: "waybill_cancelled"
  };
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId), original = await store.waybills.operation(reference);
      if (original.status !== "recorded") throw new Error("运输消息缺少原操作收据");
      const receipt = original.receipt, records = receipt.records.filter(record => record.kind === event.object.objectType && record.id === event.object.objectId
        && String(record.revision) === event.object.revision && record.revision === event.payload.revision && record.state === event.payload.state);
      if (receipt.tenantId !== event.tenantId || receipt.operationId !== reference || records.length !== 1) throw new Error("运输消息对象与原收据不一致");
      const record = records[0]; let originalEvent: CommunicationEvent;
      if (record.kind === "booking") {
        const value = await store.waybills.version("booking", record.id, record.revision);
        if (!value || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId || value.state !== record.state
          || receipt.requesterUserId !== null && receipt.requesterUserId !== value.requesterUserId) throw new Error("预订消息缺少准确原版本或主体");
        const railway = railwayCommunicationEventFromReceipt(receipt, value);
        if (railway) originalEvent = await bookingCommunicationEventIn(store, railway);
        else {
          const type = bookingType(receipt.action, value);
          if (!type) throw new Error("预订消息缺少对应原操作类型");
          originalEvent = CommunicationEvent.parse({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId,
            operationId: reference, type, record, evidence: "原预订操作及准确版本", occurredAt: value.updatedAt });
        }
      } else {
        if (record.kind !== "waybill") throw new Error("运输消息未登记此对象类型");
        const value = await store.waybills.version("waybill", record.id, record.revision), type = types[receipt.action];
        if (!value || !type || value.tenantId !== receipt.tenantId || value.operatorEnterpriseId !== receipt.enterpriseId || value.state !== record.state
          || receipt.requesterUserId !== null) throw new Error("运单消息缺少准确原版本或承运主体");
        originalEvent = CommunicationEvent.parse({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, actorEnterpriseId: receipt.enterpriseId,
          operatorEnterpriseId: value.operatorEnterpriseId, orderId: value.orderId, requesterUserId: null, operationId: reference,
          type, record, evidence: "原运输操作及准确版本", occurredAt: value.updatedAt });
      }
      if (communicationEventType(event.type) !== originalEvent.type || requestFingerprint(communicationEnvelope(originalEvent, input.version)) !== requestFingerprint(event))
        throw new Error("运输消息与原收据和准确版本不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId), record = await currentRecord(store, event);
      const candidates: Array<{ userId: string; audience: CommunicationAudience }> = record.kind === "booking" ? [{ userId: record.value.requesterUserId, audience: "client" }] : [];
      if (record.kind === "waybill" && customerWaybillEvent(event)) {
        const order = await waybillOrder(store, event, record.value);
        candidates.push({ userId: order.customerUserId, audience: "client" });
      }
      const enterprises = new Set([record.value.enterpriseId, ...(record.kind === "waybill" ? [record.value.operatorEnterpriseId] : [])]);
      for (const enterpriseId of enterprises) for (const member of await store.members(enterpriseId))
        if (member.active && ["administrator", "business", "dispatch", "operations"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      return [...new Map(candidates.map(value => [JSON.stringify([value.userId, value.audience]), value])).values()];
    }
  };
}
