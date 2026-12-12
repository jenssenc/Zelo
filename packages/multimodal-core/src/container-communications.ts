/** 箱货通知从唯一原收据及准确版本重建；接收方仍按当前原企业关系核权，不下发客户原始定位证据。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import type { CommunicationContext } from "./communications/ports";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import { ContainerRecordSchema, type ContainerRecord, type ContainerReceipt } from "./handovers/containers/contracts";
import type { ContainerEvent, ContainersContext } from "./handovers/containers/ports";
import type { MultimodalContainersService } from "./handovers/containers/service";

const denied = (): never => { throw new MultimodalError("denied", "当前箱货关系不能读取此消息"); };
function enterprises(record: ContainerRecord): Set<string> {
  return new Set([record.value.enterpriseId,
    ...(record.kind === "grant" ? [record.value.receiverEnterpriseId] : []),
    ...("operatorEnterpriseId" in record.value ? [record.value.operatorEnterpriseId] : []),
    ...(record.kind === "binding" && record.value.unpackingEnterpriseId ? [record.value.unpackingEnterpriseId] : [])]);
}
const state = (record: ContainerRecord) => record.kind === "seal" ? "recorded" : record.value.state;
export async function containerCommunicationEvent(store: MultimodalRepository, input: ContainerEvent): Promise<CommunicationEvent> {
  const value = await store.containers.version(input.record.kind, input.record.id, input.record.revision);
  if (!value || value.tenantId !== input.tenantId || value.enterpriseId !== input.enterpriseId || value.updatedAt !== input.occurredAt)
    throw new Error("箱货事件缺少本次准确持久版本");
  const record = ContainerRecordSchema.parse({ kind: input.record.kind, value });
  if ((record.kind === "binding" ? record.value.orderId : null) !== input.orderId || !enterprises(record).has(input.actorEnterpriseId))
    throw new Error("箱货事件办理方或订单引用不符");
  return CommunicationEvent.parse({ ...input, requesterUserId: null, record: { ...input.record, state: state(record) } });
}
async function currentRecord(store: MultimodalRepository, event: CoreEventEnvelope): Promise<ContainerRecord> {
  const kind = event.object.objectType;
  if (kind !== "grant" && kind !== "binding" && kind !== "seal" && kind !== "tracking") return denied();
  const value = await store.containers.get(kind, event.object.objectId);
  if (!value || value.tenantId !== event.tenantId || value.enterpriseId !== event.payload.enterpriseId) return denied();
  const record = ContainerRecordSchema.parse({ kind, value });
  if ((record.kind === "binding" ? record.value.orderId : null) !== event.payload.orderId) return denied();
  return record;
}
export function createContainerCommunicationSource(service: () => MultimodalContainersService) {
  return async (context: CommunicationContext, event: CoreEventEnvelope) => {
    if (context.principal.audience !== "operator") return denied();
    const current: ContainersContext = { ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess };
    const record = await currentRecord(current.store as MultimodalRepository, event);
    for (const enterpriseId of enterprises(record)) {
      try { await service().assertReadIn(current, record, enterpriseId); return; }
      catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
    }
    denied();
  };
}
const eventTypes: Partial<Record<ContainerReceipt["action"], ContainerEvent["type"]>> = {
  offer_container_grant: "container_grant_offered", accept_container_grant: "container_grant_decided",
  reject_container_grant: "container_grant_decided", revoke_container_grant: "container_grant_decided",
  pack_container: "container_packed", unpack_container: "container_unpacked", change_container_seal: "container_seal_changed", record_tracking_point: "tracking_point_recorded"
};
export function createContainerEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  return {
    async confirm(tx: Tx, event: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, event.tenantId), original = await store.containers.operation(reference);
      if (original.status !== "recorded") throw new Error("箱货通知缺少原操作");
      const receipt = original.receipt, target = receipt.records[0], type = eventTypes[receipt.action];
      if (!type || receipt.tenantId !== event.tenantId || receipt.operationId !== reference || target.kind !== event.object.objectType
        || target.id !== event.object.objectId || String(target.revision) !== event.object.revision) throw new Error("箱货通知与原收据对象不符");
      const value = await store.containers.version(target.kind, target.id, target.revision);
      if (!value) throw new Error("箱货通知缺少准确原版本");
      const record = ContainerRecordSchema.parse({ kind: target.kind, value });
      const originalEvent = await containerCommunicationEvent(store, { tenantId: receipt.tenantId, enterpriseId: value.enterpriseId,
        actorEnterpriseId: receipt.enterpriseId, orderId: record.kind === "binding" ? record.value.orderId : null,
        operationId: reference, type, record: target, occurredAt: value.updatedAt, evidence: "原箱货操作及准确版本" });
      if (communicationEventType(event.type) !== type || requestFingerprint(communicationEnvelope(originalEvent, input.version)) !== requestFingerprint(event))
        throw new Error("箱货通知与原收据及准确版本不一致");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId), record = await currentRecord(store, event), users = new Set<string>();
      for (const enterpriseId of enterprises(record)) for (const member of await store.members(enterpriseId))
        if (member.active && ["administrator", "dispatch", "operations"].includes(member.role)) users.add(member.userId);
      return [...users].map(userId => ({ userId, audience: "operator" }));
    }
  };
}
