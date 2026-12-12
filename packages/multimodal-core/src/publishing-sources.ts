/** 通知只投影原领域对象及当前接收人关系；候选ID不授权，正文与模型意图、采购/财务字段分开。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "./contracts";
import type { MultimodalAccess, MultimodalRepository, MultimodalService } from "./service";
import { NotificationSourceSnapshot, type NotificationSource, type NotificationRecipient, type PublishingCatalog } from "./communications/publishing/contracts";
import type { PublishingContext, PublishingSources } from "./communications/publishing/ports";
import { PortalPageQuery } from "./portal/contracts";
import { OrdersQuery } from "./orders/contracts";
import { currentPortalCustomers } from "./portal-sources";
import { createNoticeRecipientAuthority } from "./communications/publishing/notice-recipients";

export type PublishingRecipientAuthority = (context: PublishingContext, recipient: NotificationRecipient) => Promise<PublishingContext | undefined>;
function denied(): never { throw new MultimodalError("denied", "原通知来源或接收范围已不可见"); }
const contextOf = (context: PublishingContext) => ({ ...context, store: context.store as MultimodalRepository, access: context.access as MultimodalAccess });
const templates: PublishingCatalog["templates"] = [
  { id: "multimodal.business-update", label: "业务更新", revision: 1 }, { id: "multimodal.news", label: "已发布内容", revision: 1 },
  { id: "multimodal.notice", label: "人工公告", revision: 1 }, { id: "multimodal.report-ready", label: "原经营报告", revision: 1 }
];
export function createMultimodalPublishingSources(service: () => MultimodalService, recipientAuthority?: PublishingRecipientAuthority): PublishingSources {
  const noticeRecipient = recipientAuthority ? createNoticeRecipientAuthority(recipientAuthority) : undefined;
  async function enterpriseMember(input: PublishingContext, id: string) {
    const { access, store, principal } = contextOf(input), enterprise = await store.find(id);
    if (!enterprise || enterprise.tenantId !== access.tenantId || principal.audience !== "operator") return denied();
    const scoped = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && enterprise.organizationId === access.organizationId;
    if (!scoped || !access.supervisionRead && !(await store.members(id)).some(value => value.active && value.userId === access.userId)) denied();
    return enterprise;
  }
  async function source(input: PublishingContext, enterpriseId: string | null, reference: NotificationSource): Promise<NotificationSourceSnapshot> {
    const context = contextOf(input), { access, principal, store } = context;
    if (reference.kind === "content") {
      const current = await store.portal.get("content", reference.id), version = await store.portal.version("content", reference.id, reference.revision);
      if (!current || !version || current.tenantId !== access.tenantId || version.tenantId !== access.tenantId || version.enterpriseId !== enterpriseId || version.state !== "published") return denied();
      if (principal.audience === "operator") { service().portal.runtime.require(context, "portal:read"); await service().portal.runtime.get(context, "content", reference.id); }
      else {
        service().portal.runtime.require(context, "portal:self");
        for (const audience of [version.audience, (await store.portal.effectiveContent(current.id, new Date().toISOString()))?.audience ?? current.audience])
          if (audience.kind === "customers" && !(await currentPortalCustomers(context)).some(pair => pair.enterpriseId === audience.enterpriseId && audience.customerIds.includes(pair.customerId))) denied();
      }
      const category = await store.portal.get("category", version.categoryId), enterprise = enterpriseId ? await store.find(enterpriseId) : undefined;
      const unavailable = current.availability !== "live" || current.publishedRevision !== reference.revision || !category?.active || enterpriseId !== null && enterprise?.state !== "active";
      return NotificationSourceSnapshot.parse({ source: reference, sourceVersion: requestFingerprint(version), status: unavailable ? "withdrawn" : "available",
        topic: "news", category: version.categoryId, title: version.title, text: version.summary, importance: version.priority > 0 ? "important" : "normal",
        validFrom: version.publishedAt, validUntil: version.expiresAt });
    }
    if (reference.kind === "order" || reference.kind === "service") {
      const value = await store.orders.get("order", reference.id);
      if (!value || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.revision !== reference.revision || (reference.kind === "service") !== (value.kind === "service")) return denied();
      await service().orders.assertReadIn(context, { kind: "order", value }, principal.audience === "client" ? "customer" : "enterprise", value.enterpriseId);
      return NotificationSourceSnapshot.parse({ source: reference, sourceVersion: requestFingerprint({ id: value.id, revision: value.revision, state: value.state, updatedAt: value.updatedAt }), status: "available",
        topic: "orders", category: value.kind, title: value.kind === "service" ? "服务订单办理更新" : "运输合同办理更新", text: `原订单 ${value.id} 当前状态：${value.state}。请进入原订单查看获权详情。`, importance: "normal", validFrom: value.updatedAt, validUntil: null });
    }
    if (reference.kind === "support") {
      const value = await store.communications.support(reference.id);
      if (!value || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.revision !== reference.revision) return denied();
      await service().communications.assertSupport(context, value);
      return NotificationSourceSnapshot.parse({ source: reference, sourceVersion: requestFingerprint(value), status: "available", topic: "support", category: value.category,
        title: value.title, text: `原客服事项当前状态：${value.state}。请在原工单查看办理记录。`, importance: value.severity === "serious" ? "important" : "normal", validFrom: value.updatedAt, validUntil: null });
    }
    if (reference.kind === "enterprise" && enterpriseId === reference.id) {
      const value = await enterpriseMember(context, enterpriseId);
      if (!access.enterpriseRead || value.revision !== reference.revision) return denied();
      return NotificationSourceSnapshot.parse({ source: reference, sourceVersion: requestFingerprint(value), status: "available", topic: "support", category: "enterprise",
        title: `${value.legalName}资料更新`, text: `原企业当前状态：${value.state}。`, importance: "normal", validFrom: value.updatedAt, validUntil: null });
    }
    if (reference.kind === "report" && enterpriseId !== null) {
      const value = await service().reporting.readReportIn(store, access, principal, enterpriseId, reference.id);
      if (value.revision !== reference.revision) return denied();
      return NotificationSourceSnapshot.parse({ source: reference, sourceVersion: requestFingerprint(value), status: "available", topic: "delivery", category: "report",
        title: value.title, text: `原报告期间 ${value.query.from} 至 ${value.query.until}；数据截止 ${value.query.cutoff}。请在原报告查看口径、指标和待核项。`, importance: "normal", validFrom: value.createdAt, validUntil: null });
    }
    return denied();
  }
  async function candidates(input: PublishingContext, enterpriseId: string | null, value: NotificationSourceSnapshot) {
    const { store } = contextOf(input); const recipients: NotificationRecipient[] = [];
    if (value.topic === "news") recipients.push(...await store.communications.newsRecipients(value.category));
    else {
      if (enterpriseId) recipients.push(...(await store.members(enterpriseId)).filter(member => member.active).map(member => ({ userId: member.userId, audience: "operator" as const })));
      if (["order", "service"].includes(value.source.kind)) { const order = await store.orders.get("order", value.source.id); if (order) recipients.push({ userId: order.customerUserId, audience: "client" }); }
      if (value.source.kind === "support") { const item = await store.communications.support(value.source.id); if (item) recipients.push({ userId: item.requesterUserId, audience: item.requesterAudience }); }
    }
    return [...new Map(recipients.map(row => [JSON.stringify(row), row])).values()];
  }
  async function recipient(context: PublishingContext, selected: NotificationRecipient, enterpriseId: string | null, snapshot: NotificationSourceSnapshot) {
    if (!recipientAuthority) throw new MultimodalError("state_conflict", "原接收人当前身份权威未装配");
    const current = await recipientAuthority(context, selected);
    if (!current || current.access.tenantId !== context.access.tenantId || current.principal.subjectId !== selected.userId || current.principal.audience !== selected.audience
      || !current.access.communicationPermissions.includes("messages:read")) return denied();
    if (snapshot.source.kind === "notice") {
      if (enterpriseId !== null) await enterpriseMember(current, enterpriseId);
      return snapshot;
    }
    return source(current, enterpriseId, snapshot.source);
  }
  return {
    source, recipient, ...(noticeRecipient ? { noticeRecipient } : {}),
    async recipients(context, selection, snapshot) {
      const rows = (await candidates(context, selection.enterpriseId, snapshot)).filter(row => selection.recipientIds.includes(row.userId));
      if (rows.length > 100) throw new MultimodalError("state_conflict", "请缩小原通知接收范围"); return rows;
    },
    async newsCategories(input) {
      const context = contextOf(input), page = await context.store.portal.page("category", PortalPageQuery.parse({ limit: 100 }), { kind: "public", at: new Date().toISOString(), client: false, customerIds: [], interests: [], windowFrom: new Date().toISOString() });
      return page.rows.flatMap(row => row.kind === "category" && row.active ? [{ id: row.id, label: row.name }] : []);
    },
    async catalog(input, enterpriseId) {
      const context = contextOf(input), { store, principal, access } = context, sources: PublishingCatalog["sources"] = [], recipientMap = new Map<string, NotificationRecipient>();
      const add = async (reference: NotificationSource) => {
        try {
          const snapshot = await source(context, enterpriseId, reference); if (snapshot.status !== "available") return;
          sources.push({ enterpriseId, source: reference, label: snapshot.title });
          for (const candidate of await candidates(context, enterpriseId, snapshot)) {
            try { await recipient(context, candidate, enterpriseId, snapshot); recipientMap.set(JSON.stringify(candidate), candidate); }
            catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
          }
        } catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
      };
      if (enterpriseId) {
        const entity = await enterpriseMember(context, enterpriseId); await add({ kind: "enterprise", id: entity.id, revision: entity.revision });
        const page = await store.orders.page(OrdersQuery.parse({ kind: "order", limit: 30 }), { kind: "enterprise", enterpriseId });
        for (const row of page.rows) if (row.kind === "order") await add({ kind: row.value.kind === "service" ? "service" : "order", id: row.value.id, revision: row.value.revision });
      }
      const content = await store.portal.page("content", PortalPageQuery.parse({ limit: 30, ...(enterpriseId ? { enterpriseId } : {}) }), { kind: "admin", enterpriseId });
      for (const row of content.rows) if (row.kind === "content" && row.enterpriseId === enterpriseId && row.publishedRevision) await add({ kind: "content", id: row.id, revision: row.publishedRevision });
      // 人工公告也只列原news订阅者；发送时仍逐人复权、核分类与预览摘要。
      if (noticeRecipient) for (const candidate of await store.communications.newsRecipients("notice")) {
        try { await noticeRecipient(context, candidate, enterpriseId); recipientMap.set(JSON.stringify(candidate), candidate); }
        catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; }
      }
      return { sources: sources.slice(0, 100), recipients: [...recipientMap.values()].slice(0, 100).map(row => ({ ...row, label: row.userId })), templates };
    }
  };
}
