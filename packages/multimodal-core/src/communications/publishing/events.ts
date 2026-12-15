/** 发布来源进入原 automation_events/handoff；只传定位，不把正文或接收人名录复制到公共事件。 */
import { createHash } from "node:crypto";
import { CORE_EVENT_FORMAT, CoreEventEnvelopeSchema, type CoreEventContribution, type CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { PublishingEvent } from "./contracts";
import type { PublishingRepository } from "./ports";
export const publishingEventDefinitions = {
  notification_published: { title: "通知已发布", topic: "news", kind: "notification" },
  notification_withdrawn: { title: "通知已撤回", topic: "news", kind: "notification" },
  report_ready: { title: "周期报告已生成", topic: "delivery", kind: "report_subscription" }
} as const;
export function publishingEventId(input: PublishingEvent) {
  const event = PublishingEvent.parse(input);
  return `multimodal:${createHash("sha256").update(JSON.stringify([event.tenantId, event.operationId, event.type, event.record.kind, event.record.id, event.record.revision])).digest("hex")}`;
}
export function publishingEnvelope(input: PublishingEvent, version: string): CoreEventEnvelope {
  const event = PublishingEvent.parse(input), id = publishingEventId(event);
  if (publishingEventDefinitions[event.type].kind !== event.record.kind) throw new Error("发布事件与对象类型不符");
  return CoreEventEnvelopeSchema.parse({ format: CORE_EVENT_FORMAT, id, tenantId: event.tenantId, coreId: "multimodal", coreVersion: version,
    type: event.type.replaceAll("_", "."), version: 1, object: { coreId: "multimodal", tenantId: event.tenantId, objectType: event.record.kind.replaceAll("_", "-"),
      objectId: event.record.id, revision: String(event.record.revision), sequence: null }, occurredAt: event.occurredAt,
    rootEventId: id, causeEventId: null, depth: 0, payload: { operationId: event.operationId, recordId: event.record.id,
      revision: event.record.revision, state: event.record.state, enterpriseId: event.enterpriseId } });
}
export function readPublishingEvent(input: CoreEventEnvelope): PublishingEvent | undefined {
  const type = Object.keys(publishingEventDefinitions).find(key => key.replaceAll("_", ".") === input.type);
  if (!type) return;
  // 公共事件标识不接受下划线；按已登记类型还原领域kind，再由完整原信封比对拒绝错配。
  const kind = publishingEventDefinitions[type as keyof typeof publishingEventDefinitions].kind;
  const event = PublishingEvent.parse({ tenantId: input.tenantId, operationId: input.payload.operationId, enterpriseId: input.payload.enterpriseId, type,
    record: { kind, id: input.object.objectId, revision: Number(input.object.revision), state: input.payload.state }, occurredAt: input.occurredAt });
  if (requestFingerprint(publishingEnvelope(event, input.coreVersion)) !== requestFingerprint(input)) throw new Error("原发布事件字段不符");
  return event;
}
export function createPublishingEventContribution(version: string): CoreEventContribution {
  return { coreId: "multimodal", implementationVersion: version, events: Object.entries(publishingEventDefinitions).map(([type, definition]) => ({
    type: type.replaceAll("_", "."), version: 1, objectType: definition.kind.replaceAll("_", "-"), title: definition.title, ordering: "unordered",
    readPermissions: [{ resource: "messages", action: "read" }], fields: [
      { id: "operationId", type: "text", maxLength: 36, required: true, nullable: false },
      { id: "recordId", type: "text", maxLength: 36, required: true, nullable: false },
      { id: "revision", type: "number", required: true, nullable: false },
      { id: "state", type: "text", maxLength: 40, required: true, nullable: false },
      { id: "enterpriseId", type: "text", maxLength: 36, required: true, nullable: true }
    ] })) };
}
/** 原 source.confirm 使用同一 native repository；不能仅凭发送者传来的 envelope 宣称已提交。 */
export async function confirmPublishingEvent(repository: PublishingRepository, envelope: CoreEventEnvelope, receiptReference: string) {
  const event = readPublishingEvent(envelope); if (!event) throw new Error("未登记的发布事件");
  // 原handoff传递业务 operationId；C05展示引用则使用 multimodal:operation:<id>。
  if (receiptReference !== event.operationId) throw new Error("发布事件与原操作引用不符");
  const original = await repository.operation(event.operationId);
  if (original.status !== "recorded" || original.receipt.tenantId !== event.tenantId || original.receipt.enterpriseId !== event.enterpriseId
    || original.receipt.communications.id !== event.record.id || original.receipt.communications.revision !== event.record.revision
    || original.receipt.communications.eventId !== envelope.id || original.receipt.communications.state !== "in_app_recorded")
    throw new MultimodalError("state_conflict", "发布原结果与事件不符");
  if (event.type === "report_ready") {
    if (original.receipt.communications.action !== "report.generated" || !original.receipt.communications.report) throw new Error("缺少原报告生成结果");
  } else {
    const version = await repository.notificationVersion(event.record.id, event.record.revision);
    if (!version?.publication || version.publication.operationId !== event.operationId || version.publication.publishedAt !== event.occurredAt
      || original.receipt.communications.action !== "notification.sent") throw new Error("缺少原通知发布版本");
  }
  return event;
}
