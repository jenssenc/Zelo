/** 交接与场站通知消费原收据的准确对象版本；候选收件人仍须当前企业和业务关系复权。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import { HandoverRecordSchema, type HandoverRecord, type HandoversReceipt } from "./handovers/contracts";
import type { HandoversContext } from "./handovers/ports";
import type { MultimodalHandoversService } from "./handovers/service";

const denied = (): never => { throw new MultimodalError("denied", "当前交接或场站关系不能读取此消息"); };
async function currentRecord(store: MultimodalRepository, event: CoreEventEnvelope): Promise<HandoverRecord> {
  const kind = event.object.objectType === "pickup-handover" ? "pickup_handover" : event.object.objectType;
  if (kind !== "handover" && kind !== "pickup_handover" && kind !== "quality" && kind !== "task") return denied();
  const value = await store.handovers.get(kind, event.object.objectId);
  if (!value || value.tenantId !== event.tenantId || value.enterpriseId !== event.payload.enterpriseId
    || value.operatorEnterpriseId !== event.payload.operatorEnterpriseId || value.orderId !== event.payload.orderId) return denied();
  const record = HandoverRecordSchema.parse({ kind, value });
  if ((record.kind === "handover" || record.kind === "pickup_handover" ? record.value.receiverEnterpriseId : null) !== event.payload.receiverEnterpriseId) return denied();
  return record;
}
function enterprises(record: HandoverRecord) {
  // 未入驻接收方只保留人工签署事实，不伪造其平台账号或已收件。
  return new Set([record.value.enterpriseId, record.value.operatorEnterpriseId,
    ...(record.kind === "pickup_handover" ? [record.value.receiverEnterpriseId]
      : record.kind === "handover" && !record.value.receiverPartyId && record.value.receiverEnterpriseId ? [record.value.receiverEnterpriseId] : [])]);
}
export function createHandoverCommunicationSource(service: () => MultimodalHandoversService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    if (context.principal.audience !== "operator") return denied();
    const current: HandoversContext = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const record = await currentRecord(current.store as MultimodalRepository, event);
    for (const enterpriseId of enterprises(record)) {
      try { await service().assertReadIn(current, record, enterpriseId); return; }
      catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
    }
    denied();
  };
}
const eventTypes: Partial<Record<HandoversReceipt["action"], CommunicationEvent["type"]>> = {
  submit_pickup_handover: "pickup_handover_submitted", confirm_pickup_handover: "pickup_handover_confirmed",
  reject_pickup_handover: "pickup_handover_rejected", withdraw_pickup_handover: "pickup_handover_withdrawn",
  request_pickup_handover_reversal: "pickup_handover_correction_requested", reject_pickup_handover_reversal: "pickup_handover_correction_rejected",
  withdraw_pickup_handover_reversal: "pickup_handover_correction_withdrawn", reverse_pickup_handover: "pickup_handover_reversed",
  submit_handover: "handover_submitted", confirm_handover: "handover_confirmed", reject_handover: "handover_rejected",
  withdraw_handover: "handover_withdrawn", request_handover_reversal: "handover_correction_requested",
  reject_handover_reversal: "handover_correction_rejected", withdraw_handover_reversal: "handover_correction_withdrawn",
  reverse_handover: "handover_reversed", record_quality: "cargo_quality_recorded", schedule_station_task: "station_task_scheduled",
  accept_station_task: "station_task_updated", start_station_task: "station_task_updated", pause_station_task: "station_task_updated",
  resume_station_task: "station_task_updated", progress_station_task: "station_task_updated", complete_station_task: "station_task_updated", cancel_station_task: "station_task_updated"
};
export function createHandoverEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId), original = await store.handovers.operation(reference);
      if (original.status !== "recorded") throw new Error("交接通知缺少原操作收据");
      const receipt = original.receipt, matches = receipt.records.filter(record => record.kind.replaceAll("_", "-") === event.object.objectType && record.id === event.object.objectId
        && String(record.revision) === event.object.revision && record.revision === event.payload.revision && record.state === event.payload.state);
      const type = eventTypes[receipt.action];
      if (!type || receipt.tenantId !== event.tenantId || receipt.operationId !== reference || matches.length !== 1) throw new Error("交接通知与原操作对象不符");
      const target = matches[0], value = await store.handovers.version(target.kind, target.id, target.revision);
      if (!value || value.tenantId !== receipt.tenantId || value.orderId !== receipt.orderId || value.state !== target.state) throw new Error("交接通知缺少准确原版本");
      const record = HandoverRecordSchema.parse({ kind: target.kind, value });
      if (![value.enterpriseId, value.operatorEnterpriseId, record.kind === "handover" || record.kind === "pickup_handover" ? record.value.receiverEnterpriseId : null].includes(receipt.enterpriseId))
        throw new Error("交接原操作企业与业务关系不符");
      const originalEvent = CommunicationEvent.parse({ tenantId: value.tenantId, enterpriseId: value.enterpriseId, actorEnterpriseId: receipt.enterpriseId,
        operatorEnterpriseId: value.operatorEnterpriseId, receiverEnterpriseId: record.kind === "handover" || record.kind === "pickup_handover" ? record.value.receiverEnterpriseId : null,
        orderId: value.orderId, requesterUserId: null, operationId: reference, type, record: target, evidence: "原交接操作及准确版本", occurredAt: value.updatedAt });
      if (communicationEventType(event.type) !== type || requestFingerprint(communicationEnvelope(originalEvent, input.version)) !== requestFingerprint(event))
        throw new Error("交接通知与原收据和准确版本不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId), record = await currentRecord(store, event), users = new Set<string>();
      for (const enterpriseId of enterprises(record)) for (const member of await store.members(enterpriseId))
        if (member.active && ["administrator", "dispatch", "operations"].includes(member.role)) users.add(member.userId);
      return [...users].map(userId => ({ userId, audience: "operator" }));
    }
  };
}
