/** MM04发布/撤回消费原news分类订阅；不写另一份订阅或通知账。消息只能在原Portal收据后随原handoff提交。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { PortalContext, PortalPublicationEvent, PortalSources } from "../../portal/ports";
import type { NotificationRecipient } from "./contracts";
import type { PublishingRepository } from "./ports";
export interface PortalMessageParticipant {
  repository(context: PortalContext): PublishingRepository;
  /** 按每位接收人的原client/operator身份和当前客户关系核源对象；不能用发布者身份放行。 */
  recipientIn(context: PortalContext, event: PortalPublicationEvent, recipient: NotificationRecipient): Promise<void>;
  /** 原通信队列仅暂存此Native事务，原PortalReceipt保存后flush；接同一automation_events/receive。 */
  stageIn(context: PortalContext, event: PortalPublicationEvent, recipients: readonly NotificationRecipient[]): Promise<void>;
}
async function validate(context: PortalContext, event: PortalPublicationEvent) {
  if (context.access.tenantId !== event.tenantId || context.principal.tenantId !== event.tenantId) throw new MultimodalError("denied", "发布事件租户不符");
  if (event.object.kind !== "content" || event.type === "cooperation_updated") throw new MultimodalError("state_conflict", "合作办理通知须使用其原获权业务来源");
  const content = await context.store.portal.version("content", event.object.id, event.object.revision);
  if (!content || content.tenantId !== event.tenantId) throw new MultimodalError("state_conflict", "缺少原内容版本");
  const basis = event.type === "content_withdrawn" && event.previousPublishedRevision !== null
    ? await context.store.portal.version("content", content.id, event.previousPublishedRevision) : content;
  if (!basis || basis.categoryId !== event.categoryId || requestFingerprint(basis.audience) !== requestFingerprint(event.audience)
    || event.type !== "content_withdrawn" && (content.state !== "published" || content.publishedRevision !== content.revision)
    || event.type === "content_withdrawn" && !["withdrawn", "archived"].includes(content.availability))
    throw new MultimodalError("state_conflict", "原发布、分类或撤回范围不符");
  return content;
}
/** 可直接作为 PortalSources.events；尚未装配原stage或当前接收人权威时不创建恒真回退。 */
export function createPortalPublishingConsumer(participant: PortalMessageParticipant): NonNullable<PortalSources["events"]> {
  return { async appendIn(context, event) {
    await validate(context, event);
    const candidates = await participant.repository(context).newsSubscribers(event.categoryId!);
    const recipients: NotificationRecipient[] = [];
    for (const recipient of candidates) {
      try { await participant.recipientIn(context, event, recipient); }
      catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      recipients.push(recipient);
    }
    // 零订阅仍是已发布内容事件，不能声称已发送。未来生效只交原作业，stage不得提前receive。
    await participant.stageIn(context, event, recipients);
  } };
}
/** 原handoff source.confirm调用；同时确认原业务操作，不能把一次请求当已发布事实。 */
export async function confirmPortalPublicationIn(context: PortalContext, event: PortalPublicationEvent) {
  await validate(context, event);
  const operation = await context.store.portal.operation(event.operationId);
  if (operation.status !== "recorded" || operation.receipt.tenantId !== event.tenantId
    || !operation.receipt.records.some(ref => ref.kind === "content" && ref.id === event.object.id && ref.revision === event.object.revision)
    || !(event.type === "content_withdrawn" ? ["withdraw", "archive"] : ["publish"]).includes(operation.receipt.action))
    throw new MultimodalError("state_conflict", "内容原操作与发布事件不一致");
}
