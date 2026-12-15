/** 运单与预订消息只消费原事务收据及精确版本；一趟多单分别匹配，当前读权仍由原运输服务决定。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import type { Booking } from "./waybills/booking-contracts";
import type { WaybillReceipt } from "./waybills/contracts";
import type { WaybillsContext } from "./waybills/ports";
import type { MultimodalWaybillsService } from "./waybills/service";

const denied = (): never => { throw new MultimodalError("denied", "当前原运输关系不能读取此业务消息"); };
async function currentRecord(store: MultimodalRepository, event: CoreEventEnvelope) {
  if (event.object.objectType === "booking") {
    const value = await store.waybills.get("booking", event.object.objectId);
    if (!value || value.tenantId !== event.tenantId || value.enterpriseId !== event.payload.enterpriseId || value.requesterUserId !== event.payload.requesterUserId) return denied();
    return { kind: "booking", value } as const;
  }
  if (event.object.objectType !== "waybill") return denied();
  const value = await store.waybills.get("waybill", event.object.objectId);
  if (!value || value.tenantId !== event.tenantId || value.enterpriseId !== event.payload.enterpriseId
    || value.operatorEnterpriseId !== event.payload.operatorEnterpriseId || value.orderId !== event.payload.orderId) return denied();
  return { kind: "waybill", value } as const;
}
export function createWaybillCommunicationSource(service: () => MultimodalWaybillsService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    const current: WaybillsContext = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const record = await currentRecord(current.store as MultimodalRepository, event);
    if (record.kind === "booking") return service().bookings.assertReadIn(current, record.value);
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
        const value = await store.waybills.version("booking", record.id, record.revision), type = value && bookingType(receipt.action, value);
        if (!value || !type || value.tenantId !== receipt.tenantId || value.enterpriseId !== receipt.enterpriseId || value.state !== record.state
          || receipt.requesterUserId !== null && receipt.requesterUserId !== value.requesterUserId) throw new Error("预订消息缺少准确原版本或主体");
        originalEvent = CommunicationEvent.parse({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, requesterUserId: value.requesterUserId,
          operationId: reference, type, record, evidence: "原预订操作及准确版本", occurredAt: value.updatedAt });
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
      const enterprises = new Set([record.value.enterpriseId, ...(record.kind === "waybill" ? [record.value.operatorEnterpriseId] : [])]);
      for (const enterpriseId of enterprises) for (const member of await store.members(enterpriseId))
        if (member.active && ["administrator", "business", "dispatch", "operations"].includes(member.role)) candidates.push({ userId: member.userId, audience: "operator" });
      return [...new Map(candidates.map(value => [JSON.stringify([value.userId, value.audience]), value])).values()];
    }
  };
}
