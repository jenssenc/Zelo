/** MM04发布/撤回消费原news分类订阅；不写另一份订阅或通知账。消息只能在原Portal收据后随原handoff提交。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { Id, PlatformId } from "../../enterprise-contracts";
import { PortalReceipt, type PortalContent } from "../../portal/contracts";
import type { PortalContext, PortalPublicationEvent, PortalRepository, PortalSources } from "../../portal/ports";
import type { NotificationRecipient } from "./contracts";
import type { PublishingRepository } from "./ports";
export interface PortalMessageParticipant {
  repository(context: PortalContext): PublishingRepository;
  /** 按每位接收人的原client/operator身份和当前客户关系核源对象；不能用发布者身份放行。 */
  recipientIn(context: PortalContext, event: PortalPublicationEvent, recipient: NotificationRecipient): Promise<void>;
  /** 原通信队列仅暂存此Native事务，原PortalReceipt保存后flush；接同一automation_events/receive。 */
  stageIn(context: PortalContext, event: PortalPublicationEvent, recipients: readonly NotificationRecipient[]): Promise<void>;
}
function conflict(message: string): never { throw new MultimodalError("state_conflict", message); }

type PortalPublicationVersions = Pick<PortalRepository, "version">;
async function contentVersion(repository: PortalPublicationVersions, tenantId: string, id: string, revision: number): Promise<PortalContent> {
  const value = await repository.version("content", id, revision);
  if (!value || value.kind !== "content" || value.id !== id || value.revision !== revision || value.tenantId !== tenantId)
    return conflict("缺少准确的原内容版本");
  return value;
}

async function originalPublishedVersion(repository: PortalPublicationVersions, previous: PortalContent, revision: number) {
  const value = revision === previous.revision ? previous : await contentVersion(repository, previous.tenantId, previous.id, revision);
  if (value.enterpriseId !== previous.enterpriseId || value.state !== "published" || value.availability !== "live"
    || value.publishedRevision !== revision || !value.publishedAt)
    return conflict("缺少可核对的原发布版");
  return value;
}

function assertPortalEventScope(context: PortalContext, event: PortalPublicationEvent) {
  if (context.access.tenantId !== event.tenantId || context.principal.tenantId !== event.tenantId
    || context.access.userId !== context.principal.subjectId || context.principal.audience !== "operator")
    throw new MultimodalError("denied", "发布事件须使用原运营身份和租户范围");
  if (event.object.kind !== "content" || event.type === "cooperation_updated") return conflict("合作办理通知须使用其原获权业务来源");
}

async function readPortalContentTransition(repository: PortalPublicationVersions, tenantId: string, operationId: string, input: { id: string; revision: number }) {
  const id = Id.parse(input.id), { revision } = input;
  if (!Number.isSafeInteger(revision) || revision < 1) return conflict("缺少可核对的原发布修订");
  const content = await contentVersion(repository, tenantId, id, revision), previous = await contentVersion(repository, tenantId, id, revision - 1);
  const previousPublishedRevision = previous.publishedRevision;
  if (content.enterpriseId !== previous.enterpriseId || (previousPublishedRevision !== null && previousPublishedRevision > previous.revision))
    return conflict("原发布前版本与当前内容范围不符");

  let type: Exclude<PortalPublicationEvent["type"], "cooperation_updated">;
  let action: "publish" | "withdraw" | "archive";
  let basis = content, effectiveAt = content.updatedAt;
  const withdrawn = content.state === "withdrawn" && content.availability === "withdrawn"
    && (previous.availability === "live" || previous.availability === "archived") && content.publishedRevision === previousPublishedRevision;
  const archived = content.state === "archived" && content.availability === "archived" && previous.availability === "live"
    && content.publishedRevision !== null && content.publishedRevision <= previous.revision;
  if (content.state === "published" && content.availability === "live" && content.publishedRevision === revision && content.publishedAt
    && previous.state === "approved") {
    if (previousPublishedRevision !== null) await originalPublishedVersion(repository, previous, previousPublishedRevision);
    type = previousPublishedRevision === null ? "content_published" : "content_corrected";
    action = "publish";
    effectiveAt = content.publishedAt;
  } else if (previousPublishedRevision !== null && (withdrawn || archived)) {
    type = "content_withdrawn";
    action = archived ? "archive" : "withdraw";
    basis = await originalPublishedVersion(repository, previous, previousPublishedRevision);
    // 归档可保留当时已生效的较旧版本，范围沿归档前的原发布上下界；消息受众仍取原发布指针。
    if (archived && content.publishedRevision !== null) {
      const retained = content.publishedRevision;
      if (retained < previous.publicationFloorRevision || retained > previousPublishedRevision)
        return conflict("归档保留版本超出原已发布范围");
      if (retained !== previousPublishedRevision) await originalPublishedVersion(repository, previous, retained);
    }
  } else return conflict("原内容版本不构成发布、撤回或归档");

  const original = { type, operationId, tenantId: content.tenantId, object: { kind: "content", id, revision },
    categoryId: basis.categoryId, audience: structuredClone(basis.audience), previousPublishedRevision,
    effectiveAt, occurredAt: content.updatedAt } satisfies PortalPublicationEvent;
  return { content, action, original };
}

function assertOriginalEvent(original: PortalPublicationEvent, event: PortalPublicationEvent) {
  if (requestFingerprint(original) !== requestFingerprint(event)) return conflict("原发布事件的动作、版本、时间或受众不符");
}
/** 可直接作为 PortalSources.events；尚未装配原stage或当前接收人权威时不创建恒真回退。 */
export function createPortalPublishingConsumer(participant: PortalMessageParticipant): NonNullable<PortalSources["events"]> {
  return { async appendIn(context, event) {
    assertPortalEventScope(context, event);
    const { content, original } = await readPortalContentTransition(context.store.portal, context.access.tenantId, Id.parse(event.operationId), event.object);
    assertOriginalEvent(original, event);
    if (content.updatedBy !== context.access.userId) throw new MultimodalError("denied", "发布暂存须沿原办理身份");
    const candidates = await participant.repository(context).newsSubscribers(original.categoryId);
    const recipients: NotificationRecipient[] = [];
    for (const recipient of candidates) {
      try { await participant.recipientIn(context, original, recipient); }
      catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      recipients.push(recipient);
    }
    // 零订阅仍是已发布内容事件，不能声称已发送。未来生效只交原作业，stage不得提前receive。
    await participant.stageIn(context, original, recipients);
  } };
}
/** 同一 Native 的内容收据证明。只返回事件定位，不建立身份、接收权或正文投影。 */
export async function readRecordedPortalPublicationIn(repository: PortalPublicationVersions & Pick<PortalRepository, "operation">,
  tenantId: string, operationId: string) {
  const tenant = PlatformId.parse(tenantId), originalId = Id.parse(operationId), operation = await repository.operation(originalId);
  if (operation.status !== "recorded") return conflict("缺少内容发布的原操作收据");
  const { actorId, fingerprint, ...body } = operation.receipt, receipt = PortalReceipt.parse(body);
  const [reference] = receipt.records;
  if (!/^[a-f0-9]{64}$/u.test(fingerprint) || receipt.actorAudience !== "operator" || receipt.operationId !== originalId || receipt.tenantId !== tenant
    || !["publish", "withdraw", "archive"].includes(receipt.action) || receipt.readCounted !== undefined
    || receipt.records.length !== 1 || reference?.kind !== "content")
    return conflict("内容原操作与发布事件不一致");
  const { content, action, original } = await readPortalContentTransition(repository, tenant, originalId, reference);
  if (actorId !== content.updatedBy || receipt.enterpriseId !== content.enterpriseId || receipt.action !== action)
    return conflict("内容原操作与发布事件不一致");
  return { event: original, enterpriseId: content.enterpriseId, state: content.state };
}

/** 原handoff source.confirm调用；同时确认原业务操作，不能把一次请求当已发布事实。 */
export async function confirmPortalPublicationIn(context: PortalContext, event: PortalPublicationEvent) {
  assertPortalEventScope(context, event);
  const recorded = await readRecordedPortalPublicationIn(context.store.portal, context.access.tenantId, event.operationId);
  assertOriginalEvent(recorded.event, event);
}
