/** 内容与合作只向原消息队列交接定位；原收据、不可变版本、当前受众均在同一 Native 中复核。 */
import type { CoreEventEnvelope } from "@rental-os/core-contracts/events";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository } from "./service";
import type { PortalAudience, PortalContent } from "./portal/contracts";
import type { PortalContext, PortalPublicationEvent } from "./portal/ports";
import type { MultimodalPortalService } from "./portal/service";
import { CommunicationEvent, type CommunicationAudience } from "./communications/contracts";
import { communicationEnvelope, communicationEventType } from "./communications/events";
import type { CommunicationContext } from "./communications/ports";
import { currentPortalCustomers } from "./portal-sources";
function denied(): never { throw new MultimodalError("denied", "当前官网对象或受众关系不可见"); }
const asPortal = (context: CommunicationContext): PortalContext => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess });
async function assertAudience(context: PortalContext, audience: PortalAudience) {
  if (context.principal.audience !== "client" || !context.access.portalPermissions.includes("portal:self")) denied();
  if (audience.kind === "customers" && !(await currentPortalCustomers(context)).some(pair => pair.enterpriseId === audience.enterpriseId && audience.customerIds.includes(pair.customerId))) denied();
}
/** 使用已经持久的 updatedAt；一次动作的多次时钟读取不能形成另一个事件身份。 */
export async function portalCommunicationEvent(store: MultimodalRepository, event: PortalPublicationEvent): Promise<CommunicationEvent> {
  const value = await store.portal.version(event.object.kind, event.object.id, event.object.revision);
  if (!value || value.tenantId !== event.tenantId || event.occurredAt !== value.updatedAt) throw new MultimodalError("state_conflict", "官网事件缺少准确的原版本");
  if (value.kind === "cooperation") {
    if (event.type !== "cooperation_updated" || event.categoryId !== null || event.audience.kind !== "applicant" || event.audience.userId !== value.requesterUserId) denied();
  } else if (value.kind === "content") {
    const basis = event.type === "content_withdrawn" && event.previousPublishedRevision !== null
      ? await store.portal.version("content", value.id, event.previousPublishedRevision) : value;
    if (!basis || basis.categoryId !== event.categoryId || requestFingerprint(basis.audience) !== requestFingerprint(event.audience)
      || event.type === "cooperation_updated" || event.type !== "content_withdrawn" && (value.state !== "published" || value.publishedRevision !== value.revision)
      || event.type === "content_withdrawn" && !["withdrawn", "archived"].includes(value.availability)) denied();
  } else denied();
  return CommunicationEvent.parse({ tenantId: value.tenantId, enterpriseId: value.kind === "content" ? value.enterpriseId : null,
    operationId: event.operationId, type: event.type, requesterUserId: value.kind === "cooperation" ? value.requesterUserId : null,
    record: { kind: value.kind, id: value.id, revision: value.revision, state: value.state }, evidence: "官网原操作及不可变版本", occurredAt: value.updatedAt });
}
export function createPortalCommunicationSource(service: () => MultimodalPortalService) {
  return async (input: CommunicationContext, event: CoreEventEnvelope) => {
    const context = asPortal(input), kind = event.object.objectType;
    if (context.principal.tenantId !== event.tenantId || context.access.tenantId !== event.tenantId || context.access.userId !== context.principal.subjectId) denied();
    if (kind === "cooperation") {
      service().runtime.require(context, context.principal.audience === "client" ? "portal:self" : "portal-cooperation:manage");
      await service().runtime.get(context, "cooperation", event.object.objectId); return;
    }
    if (kind !== "content") denied();
    if (context.principal.audience === "operator") {
      service().runtime.require(context, "portal:read"); await service().runtime.get(context, "content", event.object.objectId); return;
    }
    const current = await context.store.portal.get("content", event.object.objectId);
    const version = await context.store.portal.version("content", event.object.objectId, Number(event.object.revision));
    if (!current || !version || version.tenantId !== event.tenantId || current.availability === "deleted") denied();
    if (version.enterpriseId && (await context.store.find(version.enterpriseId))?.state !== "active") denied();
    if (communicationEventType(event.type) === "content_withdrawn") {
      const previous = await context.store.portal.version("content", current.id, Math.max(0, version.revision - 1));
      const basis = previous?.publishedRevision ? await context.store.portal.version("content", current.id, previous.publishedRevision) : undefined;
      if (!basis) denied(); await assertAudience(context, basis.audience);
      // 新发布缩窄受众后，旧撤回通知也不能继续暴露给已退出的客户。
      if (current.availability === "live") await service().publicContent.currentIn({ tenantId: event.tenantId, store: context.store, actor: context }, current.id);
      return;
    }
    await assertAudience(context, version.audience);
    await service().publicContent.currentIn({ tenantId: event.tenantId, store: context.store, actor: context }, current.id);
  };
}
export function createPortalEventSource<Tx>(input: { version: string; repository(tx: Tx, tenantId: string): MultimodalRepository }) {
  return {
    async confirm(tx: Tx, envelope: CoreEventEnvelope, reference: string) {
      const store = input.repository(tx, envelope.tenantId), original = await store.portal.operation(reference);
      if (original.status !== "recorded") throw new Error("官网消息缺少同事务原收据");
      const receipt = original.receipt, ref = receipt.records.find(value => value.kind === envelope.object.objectType && value.id === envelope.object.objectId && value.revision === Number(envelope.object.revision));
      if (!ref || !["content", "cooperation"].includes(ref.kind)) throw new Error("官网消息与原结果对象不符");
      const value = await store.portal.version(ref.kind as "content" | "cooperation", ref.id, ref.revision);
      if (!value) throw new Error("官网原消息版本缺失");
      let type: PortalPublicationEvent["type"];
      if (value.kind === "cooperation") {
        if (receipt.action !== "submit_cooperation" && !receipt.action.startsWith("cooperation_")) throw new Error("合作原动作不符");
        type = "cooperation_updated";
      } else {
        const previous = await store.portal.version("content", value.id, value.revision - 1);
        if (!previous) throw new Error("官网发布前版本缺失");
        type = receipt.action === "publish" ? previous.publishedRevision === null ? "content_published" : "content_corrected" : "content_withdrawn";
        if (receipt.action !== "publish" && !["withdraw", "archive"].includes(receipt.action)) throw new Error("官网发布原动作不符");
      }
      const expected = communicationEnvelope(CommunicationEvent.parse({ tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId,
        operationId: reference, type, requesterUserId: value.kind === "cooperation" ? value.requesterUserId : null,
        record: { kind: value.kind, id: value.id, revision: value.revision, state: value.state }, evidence: "官网原操作及不可变版本", occurredAt: value.updatedAt }), input.version);
      if (requestFingerprint(envelope) !== requestFingerprint(expected)) throw new Error("官网事件与原收据或准确版本不符");
    },
    async recipients(tx: Tx, event: CoreEventEnvelope): Promise<Array<{ userId: string; audience: CommunicationAudience }>> {
      const store = input.repository(tx, event.tenantId);
      if (event.object.objectType === "cooperation") {
        const value = await store.portal.version("cooperation", event.object.objectId, Number(event.object.revision));
        if (!value) throw new Error("合作消息原版本缺失");
        return [{ userId: value.requesterUserId, audience: "client" },
          ...[...new Set(value.entries.filter(entry => entry.audience === "operator").map(entry => entry.actorId))].map(userId => ({ userId, audience: "operator" as const }))];
      }
      const value = await store.portal.version("content", event.object.objectId, Number(event.object.revision));
      if (!value) throw new Error("官网发布原版本缺失");
      let basis: PortalContent = value;
      if (communicationEventType(event.type) === "content_withdrawn") {
        const previous = await store.portal.version("content", value.id, value.revision - 1), published = previous?.publishedRevision
          ? await store.portal.version("content", value.id, previous.publishedRevision) : undefined;
        if (!published) throw new Error("原撤回发布版本缺失"); basis = published;
      }
      // 同一 Native 的原订阅参加者核对索引及修订；候选仍须通过原队列逐收件人复权。
      return store.publishing.newsSubscribers(basis.categoryId);
    }
  };
}
