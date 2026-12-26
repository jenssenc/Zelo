import { rethrowMultimodalPostgresFailure } from "../../postgres-errors";
/** 通知草稿/审核/人工确认/C05投递共用当前对象与有限受众校验；报告由原作业及MM13参加，不创建调度或操作账。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AI_PROPOSAL_DRAFT_VERSION } from "@rental-os/platform-contracts";
import { MultimodalError } from "../../contracts";
import { parseReportCalendarWindow, parseReportVersionPage, ReportScheduleCheck, ReportScheduleQuery, ReportVersionQuery, type ReportCalendarSlot, type ReportCalendarWindow } from "./contracts";
import { ChangeReportSubscription, GeneratedReport, ReportCalendar, type ReportCalendarEntry, reportSummaryText, NotificationDraft, NotificationControlQuery, NotificationPage, NotificationPreview, NotificationVersionQuery, NotificationReview,
  NotificationSourceSnapshot, NoticeCategoryCatalog, NoticeCategoryQuery, NoticeRecipientQuery, NotificationRecipient, PreviewView, PublishedMessage, PublishingCatalog, PublishingEvent, PublishingReceipt,
  ReportJobBinding, ReportRun, ReportSubscription, ReportSubscriptionControl, ReportSubscriptionCriteria, ReviewNotification, SubmitNotificationReview, ReturnNotificationReview, SaveReportSubscription, SendNotification, WithdrawNotification,
  NewsSubscription, NewsSubscriptionControl, NewsSubscriptionView, SaveNewsSubscription, ReportSubscriptionCatalog, notificationControlOf, parseNotificationControlPage, parseNotificationPreviewView, parseNotificationVersionPage,
  assertNotificationReviewLifecycle, parseNotificationStateReceipt, parseNotificationReviewReceipt, parsePublishingReceipt, parseNotificationSelection, parseSaveNotificationDraft, parseReportDeliveryQuery, parseReportDeliveryReceipt, parseReportDeliveryPage, parseReportSubscriptionOriginalReceipt, parseReportSubscriptionControlPage, parseNoticeRecipientPage, parseReportSubscriptionCriteria, parseNotificationQuery,
  sameReportSubscriptionSelection, type NotificationControl, type NotificationExclusion, type PublishingPermission } from "./contracts";
import type { NotificationDeliveryMatch, PublishingAccess, PublishingApprovedCall, PublishingContext, PublishingExecution, PublishingRepository, PublishingSources, PublishingStore,
  ReportingSources, ReportJobs, StoredPublishingReceipt } from "./ports";
import { assertRecordedReportConfirmation, publishingEventId, readRecordedNotificationPublication, readRecordedPublishingEvent, readRecordedReportSubscription,
  reportDeliveryEventVersion, reportSubscriptionQuery } from "./events";
import { readRegisteredPublishingApprovedCall } from "./approved-call";
export { reportSubscriptionQuery } from "./events";
const denied = (message = "当前身份无权办理该通知"): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const expected = (actual: number, value: number) => { if (actual !== value) throw new MultimodalError("revision_conflict", "资料已变化，请重新预览"); };
const audience = (context: PublishingContext) => context.principal.audience === "client" ? "client" as const : "operator" as const;
const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
const recipientKey = (value: NotificationRecipient) => JSON.stringify([value.userId, value.audience]);
const newsSubscriptionVersion = (context: PublishingContext, operationId: string, value: NewsSubscription) =>
  requestFingerprint({ version: "multimodal-news-subscription-1", operationId, tenantId: context.access.tenantId,
    userId: context.access.userId, audience: audience(context), subscription: value });
const operationFingerprint = (principal: CorePrincipal, permission: PublishingPermission, action: string, input: { operationId: string }, approval?: PublishingApprovedCall) =>
  requestFingerprint({ principal, permission, action, input, proposal: approval ? [approval.proposal.proposalId, approval.proposal.revision] : null });
export const publishingReceiptReference = (operationId: string) => `multimodal:operation:${operationId}`;
export const reportSubscriptionHash = (value: ReportSubscription) => requestFingerprint({ id: value.id, tenantId: value.tenantId, userId: value.userId,
  audience: value.audience, revision: value.revision, criteria: value.criteria, state: value.state });
export const publishingChannels = () => ([{ id: "in_app", status: "available" }, { id: "email", status: "not_connected" },
  { id: "sms", status: "not_connected" }, { id: "push", status: "not_connected" }] as const);
type Result = { receipt: PublishingReceipt; event?: PublishingEvent; recipients?: NotificationRecipient[] };

function assertReviewTransition(previous: NotificationDraft, checked: NotificationReview, next: NotificationReview) {
  const material = (review: NotificationReview, source = review.source) => {
    const { revision: _revision, sourceVersion: _sourceVersion, ...preview } = review.preview;
    return { preview, source, recipients: review.recipients, excludedRecipients: review.excludedRecipients ?? [] };
  };
  // 人工公告的源就是本通知，新修订只更新该定位。外部业务来源、原摘要和受众都须与已核预览一致。
  const source = previous.selection.content
    ? { ...checked.source, source: { ...checked.source.source, revision: previous.revision + 1 } }
    : checked.source;
  if (!same(material(checked, source), material(next)))
    conflict("审核期间通知来源、内容或接收范围已变化，请重新保存草稿并核对预览");
}

function manualNoticeSource(value: NotificationDraft, content: NonNullable<NotificationDraft["selection"]["content"]>) {
  if (value.selection.source !== null || value.selection.templateId !== "multimodal.notice") conflict("人工公告不能带入外部来源或业务模板");
  const { categoryId, ...fields } = content;
  // 旧公告不补默认 categoryId，保留原内容摘要；有分类的公告继续使用实际分类。
  return NotificationSourceSnapshot.parse({ ...fields, source: { kind: "notice", id: value.id, revision: value.revision },
    sourceVersion: requestFingerprint(content), status: "available", topic: "news", category: categoryId ?? "notice" });
}

export class MultimodalPublishingService {
  constructor(private readonly execution: PublishingExecution, readonly sources: PublishingSources = {},
    readonly reporting?: ReportingSources, readonly jobs?: ReportJobs, private readonly clock: () => Date = () => new Date()) {}
  private context(principal: CorePrincipal, store: PublishingStore, access: PublishingAccess): PublishingContext {
    if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["operator", "client"].includes(principal.audience)) denied();
    if (!store.publishing) conflict("通知发布事务参加者未接入");
    return { principal, store, access };
  }
  private require(context: PublishingContext, permission: PublishingPermission) {
    const permitted = permission === "messages:read" || permission === "messages:manage"
      ? context.access.communicationPermissions.includes(permission) : context.access.publishingPermissions?.includes(permission);
    if (!permitted) denied();
  }
  private async publisher(context: PublishingContext, enterpriseId: string | null, write: boolean, startsNewBusiness = write) {
    this.require(context, write ? "notifications:manage" : "notifications:read");
    if (context.principal.audience !== "operator") denied();
    const { access, store } = context;
    if (enterpriseId === null) {
      this.require(context, "notifications:public"); if (access.dataScope !== "all") denied(); return;
    }
    const enterprise = await store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId) denied();
    if (write && access.supervisionRead) denied("政府监管身份不能代企业发布业务通知");
    if (!write && access.supervisionRead && access.dataScope === "all") return;
    const scoped = access.dataScope === "all" || access.dataScope === "own" && enterprise!.createdBy === access.userId
      || access.dataScope === "organization" && access.organizationId !== null && enterprise!.organizationId === access.organizationId;
    const member = (await store.members(enterpriseId)).find(value => value.active && value.userId === access.userId);
    if (!scoped || !member || write && !["administrator", "business", "operations"].includes(member.role)) denied();
    if (startsNewBusiness && enterprise!.state !== "active") conflict("企业当前不可新增通知发布");
  }
  private read<T>(principal: CorePrincipal, permission: PublishingPermission, work: (context: PublishingContext) => Promise<T>, purpose: "business" | "original_receipt" = "business") {
    return this.execution.run({ principal, permission, purpose, targetAudience: principal.audience === "client" ? "client" : "operator" }, (store, access) => {
      const context = this.context(principal, store, access); this.require(context, permission); return work(context);
    });
  }
  private change<T extends { operationId: string }>(principal: CorePrincipal, permission: PublishingPermission, action: string, input: T,
    work: (context: PublishingContext) => Promise<Result>, approval?: PublishingApprovedCall) {
    const fingerprint = operationFingerprint(principal, permission, action, input, approval);
    return this.execution.run({ principal, permission, purpose: "business", write: true, targetAudience: principal.audience === "client" ? "client" : "operator",
      startsNewBusiness: !["notification.withdrawn", "notification.review.returned", "report.pause", "news.saved"].includes(action) }, async (store, access) => {
      const context = this.context(principal, store, access); this.require(context, permission);
      const writeResult = async (): Promise<PublishingReceipt> => {
        const result = await work(context), receipt = parsePublishingReceipt(result.receipt);
        await store.publishing.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
        if (result.event) {
          if (!result.recipients?.length || receipt.communications.eventId !== publishingEventId(result.event)) return conflict("通知原事件与接收范围不符");
          await store.publishing.append(result.event);
          await store.publishing.assertReceived(receipt.communications.eventId!, result.recipients);
        }
        return receipt;
      };
      if (!approval) return (await this.readExistingOperation(context, input.operationId, fingerprint)) ?? writeResult();
      const { binding, expiresAt, preview } = await this.approvalBinding(context, approval);
      const resultRef = publishingReceiptReference(input.operationId);
      const assertCanExecute = () => { if (expiresAt <= this.clock().getTime()) denied("C05原提案已过期，不能首次投递"); };
      return approval.inTransaction(store.publishing, binding, {
        assertCanExecute,
        readOriginal: async () => ({ value: await this.readApprovedOperation(context, binding.command, fingerprint, preview), resultRef }),
        execute: async () => {
          if ((await store.publishing.operation(input.operationId)).status !== "absent")
            throw new MultimodalError("operation_conflict", "原操作已变化，请核对匹配的批准消费和通知收据");
          assertCanExecute();
          return { value: await writeResult(), resultRef };
        }
      });
    });
  }
  private async readExistingOperation(context: PublishingContext, operationId: string, fingerprint: string): Promise<PublishingReceipt | undefined> {
    const previous = await context.store.publishing.operation(operationId);
    if (previous.status === "absent") return;
    if (previous.status !== "recorded" || previous.receipt.operationId !== operationId
      || previous.receipt.actorId !== context.access.userId || previous.receipt.fingerprint !== fingerprint)
      throw new MultimodalError("operation_conflict", "操作号已用于其他办理，请核对原结果");
    await this.assertReceipt(context, previous.receipt);
    const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
  }
  private async readApprovedOperation(context: PublishingContext, command: SendNotification, fingerprint: string, preview: NotificationPreview) {
    const receipt = await this.readExistingOperation(context, command.operationId, fingerprint), delivery = receipt?.communications;
    if (!receipt || receipt.enterpriseId !== command.enterpriseId || delivery?.action !== "notification.sent"
      || delivery.id !== command.draftId || delivery.revision !== command.expectedRevision + 1
      || delivery.sourceVersion !== preview.sourceVersion || delivery.recipients !== preview.recipientIds.length)
      throw new MultimodalError("operation_conflict", "C05原消费缺少准确的通知投递收据，请保留原操作号");
    return receipt;
  }
  private async approvalBinding(context: PublishingContext, approval: PublishingApprovedCall) {
    const command = SendNotification.parse(approval.command), current = await this.load(context, command.draftId, false);
    // 更正、撤回以及重放继续核当时的审核版本，不以当前正文代替原批准材料。
    const original = await context.store.publishing.notificationVersion(current.id, command.expectedRevision);
    if (current.enterpriseId !== command.enterpriseId || !original?.review || original.tenantId !== context.access.tenantId
      || original.id !== command.draftId || original.enterpriseId !== command.enterpriseId || original.state !== "reviewed"
      || original.revision !== command.expectedRevision || original.review.previewHash !== command.previewHash
      || requestFingerprint(original.review.preview) !== command.previewHash)
      return conflict("原审核预览不存在或已变化");
    const preview = original.review.preview, inputHash = requestFingerprint({ version: "multimodal-notification-send-1", command, preview });
    const expiresAt = this.validateApprovalMaterial(context, approval, inputHash);
    return { binding: { principal: context.principal, command, previewHash: command.previewHash, inputHash }, expiresAt, preview };
  }
  private validateApprovalMaterial(context: PublishingContext, approval: PublishingApprovedCall, inputHash: string) {
    const p = approval.proposal, a = p.actions[0], c = approval.context, command = approval.command, expiresAt = Date.parse(p.expiresAt);
    if (p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.audience !== "operator" || p.atomicity !== "single_action" || p.actions.length !== 1
      || p.failurePolicy !== "stop_and_reconcile" || p.scope.kind !== "tenant" || p.scope.tenantId !== context.access.tenantId
      || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== context.access.userId || !same(c.scope, p.scope)
      || a.toolCode !== "multimodal.notification.send" || a.toolVersion !== "1" || a.input.contentHash !== inputHash || !same(a.input, a.preview)
      || a.target.resourceType !== "multimodal-notification" || a.target.resourceId !== command.draftId || a.target.version !== String(command.expectedRevision)
      || !Number.isFinite(expiresAt)) denied("C05原提案与当前通知、身份或预览不一致");
    return expiresAt;
  }
  private receipt(context: PublishingContext, operationId: string, enterpriseId: string | null, id: string, revision: number,
    action: PublishingReceipt["communications"]["action"], state: PublishingReceipt["communications"]["state"], extra: Partial<PublishingReceipt["communications"]> = {}): PublishingReceipt {
    return parsePublishingReceipt({ operationId, tenantId: context.access.tenantId, enterpriseId,
      communications: { kind: action.startsWith("notification.") ? "notification" : action === "news.saved" ? "news_subscription" : "report_subscription", id, revision, action, actorAudience: audience(context),
        targets: [], state, eventId: null, recipients: 0, channel: null, report: null, sourceVersion: null, ...extra } });
  }
  private async load(context: PublishingContext, id: string, write: boolean, startsNewBusiness = write) {
    const value = await context.store.publishing.notification(id); if (!value || value.tenantId !== context.access.tenantId || value.id !== id) throw new MultimodalError("not_found", "通知不存在");
    await this.publisher(context, value.enterpriseId, write, startsNewBusiness); return value;
  }
  private async loadOriginalReviewVersion(context: PublishingContext, id: string, write: boolean, revision?: number, startsNewBusiness = write) {
    const current = await this.load(context, id, write, startsNewBusiness);
    if (revision !== undefined) expected(current.revision, revision);
    const original = await context.store.publishing.notificationVersion(id, current.revision);
    if (!original || !same(original, current)) return conflict("当前通知与原版本不一致，请重新读取");
    return original;
  }
  private async readable(context: PublishingContext, value: NotificationDraft) {
    const versions = new Map([[value.revision, value]]), checked = new Set<string>();
    for (const [field, snapshot] of [["prepared", value.prepared], ["review", value.review], ["review", value.publication?.review]] as const) {
      if (!snapshot) continue;
      const revision = snapshot.preview.revision;
      if (revision > value.revision) return conflict("通知原预览修订超出当前版本");
      const version = versions.get(revision) ?? await context.store.publishing.notificationVersion(value.id, revision);
      if (!version || version.id !== value.id || version.tenantId !== value.tenantId || version.enterpriseId !== value.enterpriseId
        || version.revision !== revision || !version[field] || !same(version[field], snapshot))
        return conflict("通知原预览与不可变版本不一致");
      versions.set(revision, version);
      // 只有确属当时人工公告的快照无需业务来源；不可用另一个版本的手写正文替代外部读权。
      if (version.selection.content) {
        if (!same(manualNoticeSource(version, version.selection.content), snapshot.source)) return conflict("原人工公告与预览正文不一致");
        continue;
      }
      if (!version.selection.source || !same(version.selection.source, snapshot.source.source)) return conflict("原预览与业务来源定位不一致");
      const key = requestFingerprint(snapshot.source);
      if (checked.has(key)) continue;
      if (!this.sources.source) return conflict("原通知来源的当前读取权限未接入");
      const current = NotificationSourceSnapshot.parse(await this.sources.source(context, value.enterpriseId, snapshot.source.source));
      if (!same(current, snapshot.source)) denied("原通知来源已撤回、失效或可见字段已变化");
      checked.add(key);
    }
    return value;
  }
  private async source(context: PublishingContext, value: NotificationDraft): Promise<NotificationSourceSnapshot> {
    const selection = value.selection;
    if (selection.content) {
      const snapshot = manualNoticeSource(value, selection.content);
      if (selection.content.categoryId) await this.noticeCategoryIn(context, selection.content.categoryId);
      return snapshot;
    }
    if (!selection.source || !this.sources.source) conflict("原业务通知来源未接入");
    const source = NotificationSourceSnapshot.parse(await this.sources.source!(context, value.enterpriseId, selection.source!));
    if (!same(source.source, selection.source)) conflict("原业务版本已变化，请保存新版本草稿");
    const template = source.source.kind === "content" || source.topic === "news" ? "multimodal.news"
      : source.source.kind === "report" ? "multimodal.report-ready" : "multimodal.business-update";
    if (selection.templateId !== template) conflict("该模板不适用于原业务分类");
    return source;
  }
  private async review(context: PublishingContext, value: NotificationDraft): Promise<NotificationReview> {
    const source = await this.source(context, value), selection = parseNotificationSelection(value.selection);
    if (source.status !== "available" || source.validUntil && source.validUntil <= this.clock().toISOString()) conflict("来源已撤回或失效，不能发布");
    if (!this.sources.recipients || !this.sources.recipient) conflict("当前接收范围权威未接入");
    if (new Set(selection.recipientIds).size !== selection.recipientIds.length) conflict("接收对象不能重复");
    const candidates = (await this.sources.recipients!(context, selection, source)).map(row => NotificationRecipient.parse(row));
    if (candidates.length > 100 || new Set(candidates.map(recipientKey)).size !== candidates.length) conflict("接收候选超过范围或重复");
    const recipients: NotificationRecipient[] = [], excludedRecipients: NotificationExclusion[] = [];
    for (const userId of [...selection.recipientIds].sort()) {
      const selected = selection.recipients?.find(row => row.userId === userId);
      const matches = candidates.filter(value => value.userId === userId && (!selected || value.audience === selected.audience));
      // 只报告本次已选ID的排除结果；缺当前身份和对象权时不泄露该人的其他范围或偏好。
      if (matches.length !== 1) { excludedRecipients.push({ userId, reason: "not_authorized" }); continue; }
      const recipient = matches[0]; let projection: NotificationSourceSnapshot;
      try { projection = NotificationSourceSnapshot.parse(await this.sources.recipient!(context, recipient, value.enterpriseId, source)); }
      catch (error) {
        if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error;
        excludedRecipients.push({ userId, reason: "not_authorized" }); continue;
      }
      if (!same(projection, source)) { excludedRecipients.push({ userId, reason: "projection_mismatch" }); continue; }
      const preference = source.topic === "news" ? await context.store.publishing.newsSubscription(recipient.userId, recipient.audience)
        : (await context.store.communications.subscriptions(recipient.userId, recipient.audience)).find(row => row.topic === source.topic);
      if (preference ? !preference.enabled : source.topic === "news") { excludedRecipients.push({ userId, reason: "not_subscribed" }); continue; }
      if (preference && !preference.channels.includes("in_app")) { excludedRecipients.push({ userId, reason: "channel_disabled" }); continue; }
      if (source.topic === "news" && preference && "categoryIds" in preference && preference.categoryIds !== null
        && !(preference.categoryIds as string[]).includes(source.category)) { excludedRecipients.push({ userId, reason: "category_not_subscribed" }); continue; }
      recipients.push(recipient);
    }
    if (!recipients.length) conflict("所选对象均已失权或未订阅，未生成可投递预览，请重新选择接收对象");
    const preview = NotificationPreview.parse({ enterpriseId: value.enterpriseId, draftId: value.id, revision: value.revision,
      recipientIds: recipients.map(row => row.userId), templateId: selection.templateId, templateRevision: 1, channel: selection.channel,
      title: source.title, text: source.text, sourceVersion: requestFingerprint({ source, recipients, templateId: selection.templateId, templateRevision: 1,
        ...(excludedRecipients.length ? { excludedRecipients } : {}) }),
      channelStatus: selection.channel === "in_app" ? "available" : "not_connected", state: "reviewed" });
    return { preview, previewHash: requestFingerprint(preview), source, recipients, excludedRecipients, reviewedBy: context.access.userId, reviewedAt: this.clock().toISOString() };
  }
  private view(review: NonNullable<NotificationDraft["prepared"]>, lifecycle: PreviewView["lifecycle"]) {
    return PreviewView.parse({ lifecycle, preview: review.preview, previewHash: review.previewHash, recipients: review.recipients, excludedRecipients: review.excludedRecipients,
      topic: review.source.topic, category: review.source.category, importance: review.source.importance, validFrom: review.source.validFrom, validUntil: review.source.validUntil });
  }
  catalog(principal: CorePrincipal, enterpriseId: string | null) {
    return this.read(principal, "notifications:manage", async context => {
      await this.publisher(context, enterpriseId, true); if (!this.sources.catalog) conflict("通知来源与接收候选尚未接入");
      return PublishingCatalog.parse(await this.sources.catalog!(context, enterpriseId));
    });
  }
  private async noticeCategoriesIn(context: PublishingContext) {
    if (!this.sources.newsCategories) conflict("原公告分类目录未接入");
    const categories = NoticeCategoryCatalog.shape.categories.parse(await this.sources.newsCategories!(context));
    if (new Set(categories.map(value => value.id)).size !== categories.length) conflict("原公告分类目录存在重复标识");
    return categories;
  }
  private async noticeCategoryIn(context: PublishingContext, categoryId: string) {
    if (!(await this.noticeCategoriesIn(context)).some(value => value.id === categoryId)) denied("公告分类已失效或不可见");
  }
  noticeCategories(principal: CorePrincipal, input: unknown) {
    const parsed = NoticeCategoryQuery.parse(input);
    return this.read(principal, "notifications:manage", async context => {
      const enterpriseId = parsed.enterpriseId ?? null; await this.publisher(context, enterpriseId, true);
      return NoticeCategoryCatalog.parse({ enterpriseId, categories: await this.noticeCategoriesIn(context) });
    });
  }
  readNoticeRecipients(principal: CorePrincipal, input: unknown) {
    const parsed = NoticeRecipientQuery.parse(input);
    return this.read(principal, "notifications:manage", async context => {
      const enterpriseId = parsed.enterpriseId ?? null; await this.publisher(context, enterpriseId, true);
      await this.noticeCategoryIn(context, parsed.categoryId);
      if (!this.sources.noticeRecipient) conflict("人工公告接收候选的原当前身份权威未接入");
      const candidates = (await context.store.publishing.newsSubscribers(parsed.categoryId)).map(value => NotificationRecipient.parse(value));
      if (candidates.length > 500) conflict("公告订阅超过原单次候选上限，需由原作业分批办理");
      const unique = [...new Map(candidates.map(value => [recipientKey(value), value])).values()];
      const authorized: NotificationRecipient[] = [];
      for (const recipient of unique) {
        try { await this.sources.noticeRecipient!(context, recipient, enterpriseId); }
        catch (error) { if (!(error instanceof MultimodalError && ["denied", "not_found"].includes(error.code))) throw error; continue; }
        const preference = await context.store.publishing.newsSubscription(recipient.userId, recipient.audience);
        if (!preference?.enabled || !preference.channels.includes("in_app") || preference.categoryIds !== null && !preference.categoryIds.includes(parsed.categoryId)) continue;
        authorized.push(recipient);
      }
      // 两种身份分别展示，草稿必须明确缩小身份或仍通过原唯一候选规则；候选本身不授予发送权。
      const rows = authorized.sort((a, b) => recipientKey(a) < recipientKey(b) ? -1 : recipientKey(a) > recipientKey(b) ? 1 : 0);
      return parseNoticeRecipientPage({ enterpriseId, categoryId: parsed.categoryId, offset: parsed.offset, limit: parsed.limit,
        rows: rows.slice(parsed.offset, parsed.offset + parsed.limit).map(value => ({ ...value, label: value.userId })), total: rows.length }, parsed);
    });
  }
  notifications(principal: CorePrincipal, input: unknown) {
    const query = parseNotificationQuery(input);
    return this.read(principal, "notifications:read", async context => {
      const rows: NotificationDraft[] = [];
      for (const value of await context.store.publishing.notifications(query)) {
        try { await this.publisher(context, value.enterpriseId, false); await this.readable(context, value); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
        rows.push(value);
      }
      return NotificationPage.parse({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length });
    });
  }
  notification(principal: CorePrincipal, id: string) {
    return this.read(principal, "notifications:read", async context => this.readable(context, await this.loadOriginalReviewVersion(context, id, false)));
  }
  notificationControls(principal: CorePrincipal, input: unknown) {
    const query = parseNotificationQuery(NotificationControlQuery.parse(input));
    return this.read(principal, "notifications:read", async context => {
      const rows: NotificationControl[] = [];
      for (const value of await context.store.publishing.notifications(query)) {
        if (value.tenantId !== context.access.tenantId) denied();
        try { await this.publisher(context, value.enterpriseId, false); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
        rows.push(notificationControlOf(value));
      }
      return parseNotificationControlPage({ rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length });
    });
  }
  notificationControl(principal: CorePrincipal, id: string) {
    return this.read(principal, "notifications:read", async context => notificationControlOf(await this.load(context, id, false)));
  }
  notificationVersions(principal: CorePrincipal, id: string, input: unknown) {
    const query = NotificationVersionQuery.parse(input);
    return this.read(principal, "notifications:read", async context => {
      const current = await this.load(context, id, false); expected(current.revision, query.currentRevision);
      const result = await context.store.publishing.notificationVersions(id, query);
      const page = parseNotificationVersionPage(current, { id, currentRevision: current.revision, ...result });
      if (!page.total || page.rows.length > query.limit || !page.rows.length && query.offset < page.total)
        conflict("原通知版本记录不完整，请核对原保存结果");
      // 当前发布者能读通知，不代表能继续读旧业务来源；任何历史正文仍按原来源和当前字段权核对。
      for (const value of page.rows) await this.readable(context, value);
      return page;
    });
  }
  saveNotificationDraft(principal: CorePrincipal, input: unknown) {
    const parsed = parseSaveNotificationDraft(input);
    return this.change(principal, "notifications:manage", "notification.saved", parsed, async context => {
      await this.publisher(context, parsed.enterpriseId, true);
      const previous = parsed.draftId ? await this.load(context, parsed.draftId, true) : undefined;
      expected(previous?.revision ?? 0, parsed.expectedRevision);
      if (previous && previous.enterpriseId !== parsed.enterpriseId || previous?.state === "deleted") conflict("通知归属不能变更，删除草稿不能恢复");
      if (previous?.publication && !parsed.correction) conflict("已发通知的更正须保留更正说明");
      const { operationId: _operation, draftId: _draft, expectedRevision: _revision, correction: _correction, ...selection } = parsed;
      const now = this.clock().toISOString(), value = NotificationDraft.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        enterpriseId: parsed.enterpriseId, revision: parsed.expectedRevision + 1, state: "draft", selection: parseNotificationSelection(selection),
        correction: parsed.correction, prepared: null, review: null, publication: previous?.publication ?? null,
        createdBy: previous?.createdBy ?? context.access.userId, createdAt: previous?.createdAt ?? now, updatedBy: context.access.userId, updatedAt: now });
      const review = await this.review(context, value);
      const { reviewedBy: _reviewer, reviewedAt: _at, ...prepared } = review; value.prepared = prepared;
      await context.store.publishing.saveNotification(value, parsed.expectedRevision);
      return { receipt: this.receipt(context, parsed.operationId, value.enterpriseId, value.id, value.revision, "notification.saved", "draft", { sourceVersion: review.preview.sourceVersion }) };
    });
  }
  readNotificationPreview(principal: CorePrincipal, id: string, reviewedOnly = false) {
    return this.read(principal, "notifications:read", async context => {
      const value = await this.loadOriginalReviewVersion(context, id, false);
      assertNotificationReviewLifecycle(value);
      if (!["draft", "pending_review", "returned", "reviewed"].includes(value.state)) conflict("当前通知不处于可审核状态");
      if (reviewedOnly && value.state !== "reviewed") conflict("T30只能使用原已审核通知版本");
      if (value.state === "returned") {
        await this.readable(context, value);
        if (!value.prepared) return conflict("退回记录缺少原审核材料");
        return parseNotificationPreviewView(value, this.view(value.prepared, "returned"));
      }
      const review = await this.review(context, value);
      if (["draft", "pending_review"].includes(value.state) && value.prepared?.previewHash !== review.previewHash) conflict("草稿或审核申请的来源、受众已变化，请保存新版本");
      if (value.review && value.review.previewHash !== review.previewHash) conflict("当前来源、受众或订阅已变化，请保存新版本重新审核");
      return parseNotificationPreviewView(value, this.view(value.review ?? review, value.state === "reviewed" ? "reviewed" : value.state === "pending_review" ? "pending_review" : "draft"));
    });
  }
  submitNotificationReview(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = SubmitNotificationReview.parse(input);
    return this.change(principal, "notifications:manage", "notification.review.submitted", { ...parsed, id }, async context => {
      const previous = await this.loadOriginalReviewVersion(context, id, true, parsed.expectedRevision);
      assertNotificationReviewLifecycle(previous);
      if (previous.state !== "draft") conflict("只有已保存草稿可以提交审核；退回后须先补正草稿");
      const preview = await this.review(context, previous);
      if (preview.previewHash !== parsed.previewHash || previous.prepared?.previewHash !== parsed.previewHash) conflict("草稿预览已变化，请保存新版本并核对");
      const now = this.clock().toISOString(), value = NotificationDraft.parse({ ...previous, revision: previous.revision + 1,
        state: "pending_review", review: null, updatedBy: context.access.userId, updatedAt: now });
      const next = await this.review(context, value);
      assertReviewTransition(previous, preview, next);
      const { reviewedBy: _reviewer, reviewedAt: _at, ...prepared } = next;
      value.prepared = prepared;
      value.reviewRequest = { operationId: parsed.operationId, revision: value.revision, previewHash: prepared.previewHash,
        requestedBy: context.access.userId, requestedAt: now };
      await context.store.publishing.saveNotification(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.enterpriseId, id, value.revision,
        "notification.review.submitted", "pending_review", { sourceVersion: prepared.preview.sourceVersion }) };
    });
  }
  returnNotificationReview(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = ReturnNotificationReview.parse(input);
    return this.change(principal, "notifications:publish", "notification.review.returned", { ...parsed, id }, async context => {
      const previous = await this.loadOriginalReviewVersion(context, id, true, parsed.expectedRevision, false);
      assertNotificationReviewLifecycle(previous);
      if (previous.state !== "pending_review" || !previous.reviewRequest || !previous.prepared) conflict("只有原待审核申请可以退回");
      if (previous.prepared!.previewHash !== parsed.previewHash) conflict("审核材料已变化，请重新读取原申请");
      // 退回只取消这份审核申请；来源停用不应逼迫发布者批准或重新投递旧正文。
      const now = this.clock().toISOString(), value = NotificationDraft.parse({ ...previous, revision: previous.revision + 1,
        state: "returned", review: null, updatedBy: context.access.userId, updatedAt: now,
        reviewReturn: { operationId: parsed.operationId, revision: previous.revision + 1, reviewRevision: previous.revision,
          previewHash: parsed.previewHash, returnedBy: context.access.userId, returnedAt: now, reason: parsed.reason } });
      await context.store.publishing.saveNotification(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.enterpriseId, id, value.revision,
        "notification.review.returned", "returned", { sourceVersion: previous.prepared!.preview.sourceVersion }) };
    });
  }
  reviewNotification(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = ReviewNotification.parse(input);
    return this.change(principal, "notifications:publish", "notification.reviewed", { ...parsed, id }, async context => {
      const previous = await this.loadOriginalReviewVersion(context, id, true, parsed.expectedRevision);
      assertNotificationReviewLifecycle(previous);
      // 保留原草稿人工确认入口；新普通页面先提交待审核，T30仍只接受已审核版本。
      if (!["draft", "pending_review"].includes(previous.state)) conflict("只有草稿或原待审核申请可以确认审核");
      const preview = await this.review(context, previous);
      if (preview.previewHash !== parsed.previewHash || previous.prepared?.previewHash !== parsed.previewHash) conflict("预览已变化，请重新核对");
      const value = NotificationDraft.parse({ ...previous, revision: previous.revision + 1, state: "reviewed", updatedBy: context.access.userId, updatedAt: this.clock().toISOString() });
      value.review = await this.review(context, value);
      assertReviewTransition(previous, preview, value.review);
      await context.store.publishing.saveNotification(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.enterpriseId, id, value.revision, "notification.reviewed", "reviewed") };
    });
  }
  sendNotificationManually(principal: CorePrincipal, input: unknown) { return this.send(principal, SendNotification.parse(input)); }
  sendApprovedNotification(principal: CorePrincipal, input: PublishingApprovedCall) {
    const call = readRegisteredPublishingApprovedCall(input);
    return this.send(principal, call.command, call);
  }
  private async rejectDuplicateDelivery(context: PublishingContext, enterpriseId: string | null, match: NotificationDeliveryMatch): Promise<never> {
    const message = match.status === "recorded" ? "同一来源已有重叠收件，本次未投递。" : "此前投递仍待核对，本次未投递。";
    const reference = match.reference;
    let location = "请核对此前发布的原记录。";
    if (reference && reference.enterpriseId === enterpriseId) {
      try {
        const current = await this.load(context, reference.notificationId, false);
        if (current.enterpriseId === enterpriseId && current.revision >= reference.revision)
          location = `请在通知发布中查找通知 ${reference.notificationId}，核对第 ${reference.revision} 版的原操作 ${reference.operationId}。`;
      } catch (error) { rethrowMultimodalPostgresFailure(error); /* 旧通知未通过当前状态读取时，只说明本次被拒。 */ }
    }
    return conflict(message + location);
  }
  private send(principal: CorePrincipal, command: SendNotification, approval?: PublishingApprovedCall) {
    return this.change(principal, "notifications:publish", "notification.sent", command, async context => {
      const previous = await this.loadOriginalReviewVersion(context, command.draftId, true, command.expectedRevision);
      if (previous.enterpriseId !== command.enterpriseId || previous.state !== "reviewed" || !previous.review) conflict("通知尚未审核或企业不符");
      const review = await this.review(context, previous);
      if (review.previewHash !== command.previewHash || previous.review!.previewHash !== command.previewHash) conflict("审核后来源、受众或模板已变化，请重新审核");
      if (review.preview.channelStatus !== "available") conflict("所选外部渠道 not_connected，尚未发送");
      if (review.source.validFrom > this.clock().toISOString()) conflict("通知尚未到有效时间");
      const duplicate = await context.store.publishing.notificationDeliveryOperation(review.source, review.preview.templateId, review.recipients);
      if (duplicate) return this.rejectDuplicateDelivery(context, previous.enterpriseId, duplicate);
      const now = this.clock().toISOString(), next = previous.revision + 1;
      const value = NotificationDraft.parse({ ...previous, revision: next, state: "published", updatedAt: now, updatedBy: context.access.userId,
        publication: { operationId: command.operationId, revision: next, review: previous.review, state: "published", publishedAt: now, withdrawnAt: null, reason: null } });
      await context.store.publishing.saveNotification(value, previous.revision);
      const event = PublishingEvent.parse({ tenantId: context.access.tenantId, enterpriseId: value.enterpriseId, operationId: command.operationId,
        type: "notification_published", record: { kind: "notification", id: value.id, revision: next, state: "published" }, occurredAt: now });
      return { receipt: this.receipt(context, command.operationId, value.enterpriseId, value.id, next, "notification.sent", "in_app_recorded",
        { eventId: publishingEventId(event), recipients: review.recipients.length, channel: "in_app", sourceVersion: review.preview.sourceVersion }), event, recipients: review.recipients };
    }, approval);
  }
  withdrawNotification(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = WithdrawNotification.parse(input);
    return this.change(principal, "notifications:publish", "notification.withdrawn", { ...parsed, id }, async context => {
      const previous = await this.load(context, id, true, false); expected(previous.revision, parsed.expectedRevision);
      if (parsed.action === "delete_draft" ? previous.publication !== null || previous.state === "deleted" : !previous.publication || previous.publication.state !== "published") conflict("当前通知不能执行此操作");
      const now = this.clock().toISOString(), value = NotificationDraft.parse({ ...previous, revision: previous.revision + 1,
        state: parsed.action === "delete_draft" ? "deleted" : "withdrawn", review: null, updatedAt: now, updatedBy: context.access.userId,
        publication: previous.publication ? { ...previous.publication, state: "withdrawn", withdrawnAt: now, reason: parsed.reason } : null });
      // 撤回改变原对象的当前投影，旧接收关系保留；不向已失权用户另投包含正文的消息。
      await context.store.publishing.saveNotification(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.enterpriseId, id, value.revision,
        parsed.action === "delete_draft" ? "notification.deleted" : "notification.withdrawn", value.state === "deleted" ? "deleted" : "withdrawn") };
    });
  }
  private ownedSubscription(context: PublishingContext, input: ReportSubscription) {
    const value = ReportSubscription.parse(input);
    if (value.tenantId !== context.access.tenantId || value.userId !== context.access.userId || value.audience !== audience(context)) denied("只能办理本人的周期报告订阅");
    return value;
  }
  private async ownSubscription(context: PublishingContext, id: string) {
    const value = await context.store.publishing.subscription(id);
    if (!value || value.id !== id) return denied("只能办理本人的周期报告订阅");
    return this.ownedSubscription(context, value);
  }
  private async readSubscriptionReceiptVersion(context: PublishingContext, subscription: ReportSubscription, receipt: PublishingReceipt) {
    const result = receipt.communications;
    if (result.revision > subscription.revision)
      throw new MultimodalError("operation_conflict", "原订阅收据与当前修订不符，请保留原操作号");
    try {
      // 当前更改或暂停不改旧报告；生成收据使用当时的活动版本及固定期间。
      const original = result.action === "report.generated"
        ? (await readRecordedReportSubscription(context.store.publishing, receipt, context.access.userId)).subscription
        : ReportSubscription.parse(await context.store.publishing.subscriptionVersion(subscription.id, result.revision));
      if (original.id !== subscription.id || original.tenantId !== context.access.tenantId || original.userId !== context.access.userId
        || original.audience !== audience(context) || original.criteria.enterpriseId !== receipt.enterpriseId
        || original.revision !== result.revision || original.revision === subscription.revision && !same(original, subscription))
        throw new Error("原订阅版本或主体不符");
      if (result.action !== "report.generated") parseReportSubscriptionOriginalReceipt(original, { status: "recorded", receipt });
      return original;
    } catch (error) { rethrowMultimodalPostgresFailure(error);
      throw new MultimodalError("operation_conflict", "原订阅收据与不可变设置、主体或周期尚不能完整核对，请保留原操作号");
    }
  }
  private reportSources(context: PublishingContext): ReportingSources {
    if (!this.reporting) return conflict("MM13周期报告来源未接入");
    if (!(this.reporting.audiences ?? ["operator"]).includes(audience(context)))
      return conflict("当前端的周期报告范围与字段投影尚未接入");
    return this.reporting;
  }
  private async requireReportEnterprise(context: PublishingContext, enterpriseId: string) {
    const enterprise = await context.store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== context.access.tenantId) denied();
  }
  private async reportAuthority(context: PublishingContext, criteria: ReportSubscriptionCriteria) {
    const reporting = this.reportSources(context);
    await this.requireReportEnterprise(context, criteria.enterpriseId);
    await reporting.authorizeSubscriptionIn(context, criteria);
  }
  private async uniqueReportSubscription(context: PublishingContext, criteria: ReportSubscriptionCriteria, id?: string, activeOnly = false) {
    const subscriptions = (await context.store.publishing.subscriptions(context.access.userId, audience(context))).map(value => this.ownedSubscription(context, value));
    // 专类报告的省略方式与显式同方式生成同一查询；沿原查询投影查重，不改旧订阅或批准摘要。
    if (subscriptions.some(value => value.id !== id && (!activeOnly || value.state === "active")
      && sameReportSubscriptionSelection(value.criteria, criteria)))
      conflict("本人已保存同一范围和周期的报告订阅，请办理原订阅");
  }
  private async reportProjection(context: PublishingContext, report: GeneratedReport) {
    const projection = GeneratedReport.parse(await this.reportSources(context).readIn(context, report));
    if (!same(projection, report)) denied("原报告当前可见字段已变化");
    return projection;
  }
  reportSubscriptionCatalog(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      const reporting = this.reportSources(context);
      if (!reporting.catalogIn) return conflict("本人报告候选权威未接入");
      return ReportSubscriptionCatalog.parse(await reporting.catalogIn(context));
    });
  }
  newsSubscription(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      if (!this.sources.newsCategories) return conflict("当前新闻分类来源未接入");
      return NewsSubscriptionView.parse({ subscription: await context.store.publishing.newsSubscription(context.access.userId, audience(context)) ?? null,
        categories: await this.sources.newsCategories(context) });
    });
  }
  newsSubscriptionControl(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => NewsSubscriptionControl.parse({
      subscription: await context.store.publishing.newsSubscription(context.access.userId, audience(context)) ?? null
    }));
  }
  saveNewsSubscription(principal: CorePrincipal, input: unknown) {
    const parsed = SaveNewsSubscription.parse(input);
    return this.change(principal, "messages:manage", "news.saved", parsed, async context => {
      const previous = await context.store.publishing.newsSubscription(context.access.userId, audience(context)); expected(previous?.revision ?? 0, parsed.expectedRevision);
      if (parsed.enabled) {
        if (!this.sources.newsCategories) return conflict("当前新闻分类来源未接入");
        const { categories } = NewsSubscriptionView.parse({ subscription: previous ?? null, categories: await this.sources.newsCategories(context) });
        if (parsed.categoryIds !== null && (new Set(parsed.categoryIds).size !== parsed.categoryIds.length
          || parsed.categoryIds.some(id => !categories.some(value => value.id === id)))) denied("新闻分类已失效或不可见");
      }
      // 停用只改变启停；原行保留分类，不能由停用输入扩大后续重新启用的范围。
      const value = NewsSubscription.parse({ topic: "news", enabled: parsed.enabled, categoryIds: parsed.enabled ? parsed.categoryIds : previous?.categoryIds ?? null, channels: parsed.enabled ? ["in_app"] : [],
        revision: parsed.expectedRevision + 1, updatedAt: this.clock().toISOString() });
      await context.store.publishing.saveNewsSubscription(context.access.userId, audience(context), value, parsed.expectedRevision);
      const saved = await context.store.publishing.newsSubscription(context.access.userId, audience(context));
      if (!saved || !same(saved, value)) return conflict("原新闻订阅未完整保存，请重新读取原设置");
      return { receipt: this.receipt(context, parsed.operationId, null, "news", saved.revision, "news.saved", saved.enabled ? "active" : "paused",
        { sourceVersion: newsSubscriptionVersion(context, parsed.operationId, saved) }) };
    });
  }
  private async assertNewsSubscriptionReceipt(context: PublishingContext, receipt: PublishingReceipt) {
    try {
      const current = await context.store.publishing.newsSubscription(context.access.userId, audience(context));
      const { revision, state, sourceVersion } = receipt.communications, enabled = state === "active";
      // 本主题只有原设置当前行；后续合法修订不能替换已保存的原操作结果。
      if (!current || current.revision < revision || current.revision === revision && (current.enabled !== enabled
        || current.channels.length !== (enabled ? 1 : 0)
        || sourceVersion !== null && sourceVersion !== newsSubscriptionVersion(context, receipt.operationId, current)))
        throw new Error("原新闻订阅设置与收据不符");
    } catch (error) { rethrowMultimodalPostgresFailure(error); throw new MultimodalError("operation_conflict", "原新闻订阅尚不能完整核对，请保留原操作号"); }
  }
  private async visibleSubscriptions(context: PublishingContext) {
    this.reportSources(context);
    const rows: ReportSubscription[] = [];
    for (const record of await context.store.publishing.subscriptions(context.access.userId, audience(context))) {
      const value = this.ownedSubscription(context, record);
      try { await this.reportAuthority(context, value.criteria); }
      catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
      rows.push(value);
    }
    return rows;
  }
  reportSubscriptions(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      const rows = await this.visibleSubscriptions(context);
      return { rows, total: rows.length };
    });
  }
  /** 原设置和实际计划分开核对。调用方已核生成范围，作业领取和交付时仍各自复权。 */
  private async subscriptionSchedule(context: PublishingContext, subscription: ReportSubscription, now: Date, range?: ReportCalendarWindow) {
    if (!context.access.communicationPermissions.includes("messages:manage"))
      return { issue: "permission_required", next: null, occurrences: [] } as const;
    if (!this.jobs) return { issue: "not_connected", next: null, occurrences: [] } as const;
    const repository = context.store.publishing;
    await this.readOriginalReportSubscription(context, subscription);
    await assertRecordedReportConfirmation(repository, subscription);
    return repository.reportSchedule(subscription, now, range);
  }
  reportScheduleCheck(principal: CorePrincipal, id: string, input: unknown) {
    const { currentRevision } = ReportScheduleQuery.parse(input);
    return this.read(principal, "messages:read", async context => {
      if (principal.audience !== "operator") denied();
      const subscription = await this.ownSubscription(context, id);
      expected(subscription.revision, currentRevision);
      const now = this.clock();
      const checked = { id, currentRevision, checkedAt: now.toISOString() };
      const result = (status: Exclude<ReportScheduleCheck["status"], "scheduled">) => ReportScheduleCheck.parse({ ...checked, status });
      if (subscription.state !== "active") return result(subscription.state);
      if (!this.reporting) return result("not_connected");
      // 失去企业权限后仍能核对本人设置并自行暂停。拒绝时不回显来源、规则或受限数据。
      try { await this.reportAuthority(context, subscription.criteria); }
      catch (error) {
        if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) return result("permission_required");
        throw error;
      }
      const plan = await this.subscriptionSchedule(context, subscription, now);
      if (plan.issue) return result(plan.issue);
      return ReportScheduleCheck.parse({ ...checked, status: "scheduled", nextScheduledFor: plan.next });
    });
  }
  reportCalendar(principal: CorePrincipal, input: unknown = {}) {
    const range = parseReportCalendarWindow(input);
    return this.read(principal, "messages:read", async context => {
      if (principal.audience !== "operator") denied();
      const subscriptions = await this.visibleSubscriptions(context), repository = context.store.publishing;
      if (!subscriptions.length) return { rows: [], total: 0 };
      const latest = await repository.latestReportDeliveries(context.access.userId, audience(context));
      const rows: ReportCalendarEntry[] = [], now = this.clock();
      for (const subscription of subscriptions) {
        const schedule = subscription.state === "active" ? await this.subscriptionSchedule(context, subscription, now, range) : null;
        const candidate = latest.get(subscription.id);
        let lastDelivery: ReportCalendarEntry["lastDelivery"] = null;
        if (candidate) {
          const { receipt, report } = await this.deliveryReceipt(context, subscription, candidate.operationId);
          if (await this.visibleDelivery(context, subscription, receipt, report)) {
            lastDelivery = { generatedAt: candidate.generatedAt, cutoff: report.query.cutoff, subscriptionRevision: receipt.communications.revision,
              reportId: report.source.id, state: "in_app_recorded" };
          }
        }
        const slots = range && await this.calendarSlots(context, subscription, range, schedule?.occurrences ?? [], now);
        rows.push({ ...subscription, nextScheduledFor: schedule?.next ?? null, lastDelivery, ...(slots && { slots }) });
      }
      return ReportCalendar.parse({ rows, total: rows.length });
    });
  }
  private async calendarSlots(context: PublishingContext, subscription: ReportSubscription, range: ReportCalendarWindow,
    planned: readonly string[], now: Date) {
    const slots = new Map<string, ReportCalendarSlot>();
    for (const cutoff of planned) slots.set(cutoff, { cutoff, due: Date.parse(cutoff) <= now.getTime(), delivery: null });
    if (Date.parse(range.from) > now.getTime()) return [...slots.values()];
    const query = parseReportDeliveryQuery({ subscriptionRevision: subscription.revision, from: range.from,
      until: new Date(Date.parse(range.until) - 1).toISOString() });
    const ids = await context.store.publishing.reportDeliveryOperations(subscription.id, subscription.userId, subscription.audience, query);
    for (const operationId of ids) {
      const { receipt, report, original } = await this.deliveryReceipt(context, subscription, operationId);
      const { cutoff } = report.query;
      if (cutoff < range.from || cutoff >= range.until || slots.get(cutoff)?.delivery) return conflict("报告日历的原截止重复或超出所选期间");
      if (await this.visibleDelivery(context, subscription, receipt, report)) {
        slots.set(cutoff, { cutoff, due: true, delivery: { reportId: report.source.id, subscriptionRevision: original.revision, criteria: original.criteria } });
      }
    }
    return [...slots.values()].sort((a, b) => a.cutoff.localeCompare(b.cutoff));
  }
  private subscriptionControl(context: PublishingContext, input: ReportSubscription): ReportSubscriptionControl {
    const value = this.ownedSubscription(context, input);
    // 暂停不需要再次读取报告。只给原设置和原暂停摘要，关联规则不证明其已接入或正在运行。
    return ReportSubscriptionControl.parse({ id: value.id, tenantId: value.tenantId, userId: value.userId, audience: value.audience,
      revision: value.revision, state: value.state, operationId: value.operationId, updatedAt: value.updatedAt,
      enterpriseId: value.criteria.enterpriseId, kind: value.criteria.kind, period: value.criteria.period,
      previewHash: reportSubscriptionHash(value), hasRule: value.job !== null });
  }
  reportSubscriptionControls(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      const rows = (await context.store.publishing.subscriptions(context.access.userId, audience(context))).map(value => this.subscriptionControl(context, value));
      return parseReportSubscriptionControlPage({ rows, total: rows.length });
    });
  }
  reportSubscriptionControl(principal: CorePrincipal, id: string) {
    return this.read(principal, "messages:read", async context => this.subscriptionControl(context, await this.ownSubscription(context, id)));
  }
  reportSubscription(principal: CorePrincipal, id: string) {
    return this.read(principal, "messages:read", async context => {
      const value = await this.ownSubscription(context, id); await this.reportAuthority(context, value.criteria);
      return { subscription: value, previewHash: reportSubscriptionHash(value), channels: publishingChannels() };
    });
  }
  reportVersions(principal: CorePrincipal, id: string, input: unknown) {
    const query = ReportVersionQuery.parse(input);
    return this.read(principal, "messages:read", async context => {
      if (principal.audience !== "operator") denied();
      const subscription = await this.ownSubscription(context, id);
      expected(subscription.revision, query.currentRevision);
      await this.reportAuthority(context, subscription.criteria);
      const rows: ReportSubscription[] = [];
      const first = subscription.revision - query.offset;
      for (let revision = first; revision > Math.max(0, first - query.limit); revision--) {
        const version = await context.store.publishing.subscriptionVersion(id, revision);
        if (!version || version.id !== id || version.revision !== revision || version.criteria.enterpriseId !== subscription.criteria.enterpriseId
          || revision === subscription.revision && !same(subscription, version)) return conflict("原订阅版本缺失或不一致，请核对原操作");
        this.ownedSubscription(context, version);
        await this.reportAuthority(context, version.criteria);
        const result = await context.store.publishing.operation(version.operationId);
        if (result.status !== "recorded" || result.receipt.actorId !== subscription.userId) return conflict("缺少本人原订阅操作收据");
        const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
        parseReportSubscriptionOriginalReceipt(version, { status: "recorded", receipt });
        if (version.state === "active") await context.store.publishing.assertOriginalReportJob(version);
        rows.push(version);
      }
      return parseReportVersionPage(subscription, { id, currentRevision: subscription.revision, rows, total: subscription.revision }, query);
    });
  }
  private async deliveryReceipt(context: PublishingContext, subscription: ReportSubscription, operationId: string) {
    const original = await context.store.publishing.operation(operationId);
    if (original.status !== "recorded") return conflict("原周期报告投递结果缺失，请核对原操作");
    const { actorId, fingerprint: _fingerprint, ...receipt } = original.receipt;
    if (actorId !== context.access.userId || receipt.operationId !== operationId) denied("原周期报告结果不属于本人操作");
    const value = parseReportDeliveryReceipt(subscription, receipt);
    const version = await this.readSubscriptionReceiptVersion(context, subscription, value);
    return { receipt: value, report: value.communications.report!, original: version };
  }
  private async visibleDelivery(context: PublishingContext, subscription: ReportSubscription, receipt: PublishingReceipt, report: GeneratedReport) {
    // 改订阅不改旧报告查询，原报告当前投影失权时连生成时间也不带出。
    try { await this.reportProjection(context, report); }
    catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) return false; throw error; }
    await this.assertRecordedRecipients(context, receipt.communications.eventId!, [{ userId: subscription.userId, audience: subscription.audience }]);
    return true;
  }
  reportDeliveries(principal: CorePrincipal, id: string, input: unknown) {
    const query = parseReportDeliveryQuery(input);
    return this.read(principal, "messages:read", async context => {
      const subscription = await this.ownSubscription(context, id); expected(subscription.revision, query.subscriptionRevision);
      // 控制投影只定位本人订阅，历史正文仍逐份经过原报告读取权限，不要求当前生成权限。
      this.reportSources(context);
      await this.requireReportEnterprise(context, subscription.criteria.enterpriseId);
      const candidates = await context.store.publishing.reportDeliveryOperations(id, context.access.userId, audience(context), query);
      if (candidates.length > 1000 || new Set(candidates).size !== candidates.length) conflict("原报告投递候选超过可核范围或重复，请缩小截止条件");
      const verified: Array<{ receipt: PublishingReceipt; report: GeneratedReport }> = [], periods = new Set<string>();
      for (const operationId of candidates) {
        const { receipt, report } = await this.deliveryReceipt(context, subscription, operationId);
        if (query.from && Date.parse(report.query.cutoff) < Date.parse(query.from) || query.until && Date.parse(report.query.cutoff) > Date.parse(query.until))
          conflict("原报告投递与截止筛选不一致");
        // 唯一事实先于当前可见性；不能因某份报告失权而隐藏同一订阅期间的重复结果。
        const period = JSON.stringify([report.query.from, report.query.until]);
        if (periods.has(period)) throw new MultimodalError("operation_conflict", "同一订阅周期存在重复原投递结果，请保留原操作号核对");
        periods.add(period);
        verified.push({ receipt, report });
      }
      const rows: PublishingReceipt[] = [];
      for (const { receipt, report } of verified) {
        if (await this.visibleDelivery(context, subscription, receipt, report)) rows.push(receipt);
      }
      return parseReportDeliveryPage(subscription, { subscriptionId: id, subscriptionRevision: subscription.revision,
        rows: rows.slice(query.offset, query.offset + query.limit), total: rows.length }, query);
    });
  }
  private async readOriginalReportSubscription(context: PublishingContext, subscription: ReportSubscription) {
    const original = await context.store.publishing.subscriptionVersion(subscription.id, subscription.revision);
    if (!original || !same(original, subscription)) return conflict("原订阅版本或作业绑定已变化，请重新核对");
    return original;
  }
  private async pauseOriginalReportJob(context: PublishingContext, original: ReportSubscription) {
    const jobs = this.jobs;
    if (!jobs) return conflict("原公共周期作业尚未接入");
    await context.store.publishing.assertOriginalReportJob(original);
    await jobs.pauseIn(context, original);
  }
  saveReportSubscription(principal: CorePrincipal, input: unknown) {
    const parsed = SaveReportSubscription.parse(input);
    return this.change(principal, "messages:manage", "report.saved", parsed, async context => {
      const { operationId, subscriptionId, expectedRevision, ...selection } = parsed;
      const criteria = parseReportSubscriptionCriteria(selection);
      await this.reportAuthority(context, criteria);
      const current = subscriptionId ? await this.ownSubscription(context, subscriptionId) : undefined; expected(current?.revision ?? 0, expectedRevision);
      const previous = current ? await this.readOriginalReportSubscription(context, current) : undefined;
      if (previous && previous.criteria.enterpriseId !== criteria.enterpriseId) conflict("订阅企业不能变更");
      await this.uniqueReportSubscription(context, criteria, previous?.id);
      if (previous?.state === "active") await this.pauseOriginalReportJob(context, previous);
      const now = this.clock().toISOString(), value = ReportSubscription.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        userId: context.access.userId, audience: audience(context), revision: expectedRevision + 1, criteria, state: "draft", job: previous?.job ?? null,
        operationId, createdAt: previous?.createdAt ?? now, updatedAt: now });
      await context.store.publishing.saveReportSubscription(value, expectedRevision);
      return { receipt: this.receipt(context, operationId, criteria.enterpriseId, value.id, value.revision, "report.saved", "draft") };
    });
  }
  changeReportSubscription(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = ChangeReportSubscription.parse(input);
    return this.change(principal, "messages:manage", `report.${parsed.action}`, { ...parsed, id }, async context => {
      const current = await this.ownSubscription(context, id); expected(current.revision, parsed.expectedRevision);
      if (reportSubscriptionHash(current) !== parsed.previewHash) conflict("订阅预览已变化");
      if (!this.jobs) conflict("原公共周期作业尚未接入");
      const previous = await this.readOriginalReportSubscription(context, current);
      if (parsed.action === "pause" && previous.state !== "active" || parsed.action === "confirm" && previous.state === "active") conflict("订阅当前状态不允许该操作");
      const value = ReportSubscription.parse({ ...previous, revision: previous.revision + 1, state: parsed.action === "confirm" ? "active" : "paused",
        operationId: parsed.operationId, updatedAt: this.clock().toISOString() });
      if (parsed.action === "confirm") {
        parseReportSubscriptionCriteria(value.criteria);
        await this.reportAuthority(context, value.criteria);
        await this.uniqueReportSubscription(context, value.criteria, value.id, true);
        const job = ReportJobBinding.parse(await this.jobs!.confirmIn(context, value));
        if (previous.job && (job.ruleId !== previous.job.ruleId || job.revision <= previous.job.revision))
          return conflict("恢复订阅必须使用原周期规则的新版本");
        value.job = job;
        await context.store.publishing.assertOriginalReportJob(value);
      } else await this.pauseOriginalReportJob(context, previous);
      await context.store.publishing.saveReportSubscription(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.criteria.enterpriseId, id, value.revision,
        parsed.action === "confirm" ? "report.confirmed" : "report.paused", value.state) };
    });
  }
  /** 仅原作业 worker 调用；principal必须重建为订阅者当前身份，不能用系统operator冒充货主。 */
  runReportSubscription(principal: CorePrincipal, input: unknown) {
    const run = ReportRun.parse(input);
    return this.change(principal, "messages:manage", "report.generated", run, async context => {
      const current = await this.ownSubscription(context, run.subscriptionId); expected(current.revision, run.subscriptionRevision);
      if (current.state !== "active" || !current.job || current.job.ruleId !== run.ruleId || !this.jobs) conflict("原报告订阅或周期作业已变化");
      const value = await this.readOriginalReportSubscription(context, current);
      parseReportSubscriptionCriteria(value.criteria);
      await this.jobs!.authorizeRunIn(context, value, run); await this.reportAuthority(context, value.criteria);
      await assertRecordedReportConfirmation(context.store.publishing, value);
      await context.store.publishing.assertOriginalReportJob(value, { scheduledFor: run.scheduledFor, operationId: run.operationId });
      await this.uniqueReportSubscription(context, value.criteria, value.id, true);
      if (run.scheduledFor > this.clock().toISOString()) conflict("报告计划尚未到期");
      const query = reportSubscriptionQuery(value.criteria, run.scheduledFor);
      const previous = await context.store.publishing.reportPeriodOperation(value.id, query.from, query.until);
      if (previous) conflict(`本周期已由原操作 ${previous} 办理，请核对原结果`);
      const report = GeneratedReport.parse(await this.reportSources(context).generateIn(context, { operationId: run.operationId, subscription: value, query }));
      if (report.enterpriseId !== value.criteria.enterpriseId || !same(report.query, query)) conflict("MM13报告与原订阅查询不符");
      await this.reportProjection(context, report);
      const event = PublishingEvent.parse({ tenantId: context.access.tenantId, enterpriseId: value.criteria.enterpriseId, operationId: run.operationId,
        type: "report_ready", record: { kind: "report_subscription", id: value.id, revision: value.revision, state: "generated" }, occurredAt: this.clock().toISOString() });
      const recipients = [{ userId: value.userId, audience: value.audience }];
      return { receipt: this.receipt(context, run.operationId, value.criteria.enterpriseId, value.id, value.revision, "report.generated", "in_app_recorded",
        { eventId: publishingEventId(event), recipients: 1, channel: "in_app", report, sourceVersion: reportDeliveryEventVersion(event, report) }), event, recipients };
    });
  }
  /** 只在原号恢复时核已写入接收行；事务内source.confirm仍先核原收据，再由原handoff写接收关系。 */
  private async assertRecordedRecipients(context: PublishingContext, eventId: string, recipients: readonly NotificationRecipient[]) {
    try { await context.store.publishing.assertReceived(eventId, recipients); }
    catch (error) {
      // 已有原结果的损坏/缺件不是未执行，不能按普通state_conflict清号或重新提交。
      if (error instanceof MultimodalError && error.code === "state_conflict")
        throw new MultimodalError("operation_conflict", "原投递接收记录尚不能完整核对，请保留原操作号");
      throw error;
    }
  }
  async assertReceipt(context: PublishingContext, receipt: StoredPublishingReceipt) {
    const { actorId: _actor, fingerprint: _fingerprint, ...original } = receipt, value = parsePublishingReceipt(original);
    if (value.tenantId !== context.access.tenantId || receipt.actorId !== context.access.userId || value.communications.actorAudience !== audience(context)) denied();
    if (value.communications.kind === "notification") {
      const notification = await this.load(context, value.communications.id, false);
      if (value.enterpriseId !== notification.enterpriseId)
        throw new MultimodalError("operation_conflict", "原通知收据与原对象的发布主体不一致，请保留原操作号");
      if (["notification.saved", "notification.reviewed", "notification.withdrawn", "notification.deleted"].includes(value.communications.action)) {
        const historical = await context.store.publishing.notificationVersion(notification.id, value.communications.revision);
        try {
          if (!historical || historical.updatedBy !== receipt.actorId || historical.revision > notification.revision) throw new Error("原状态版本或操作者不一致");
          parseNotificationStateReceipt(historical, value);
        } catch { throw new MultimodalError("operation_conflict", "原通知状态收据与不可变版本或操作者尚不能完整核对，请保留原操作号"); }
      }
      if (["notification.review.submitted", "notification.review.returned"].includes(value.communications.action)) {
        const historical = await context.store.publishing.notificationVersion(notification.id, value.communications.revision);
        try {
          if (!historical) throw new Error("缺少原审核版本");
          parseNotificationReviewReceipt(historical, value);
          const actor = value.communications.action === "notification.review.submitted"
            ? historical.reviewRequest?.requestedBy : historical.reviewReturn?.returnedBy;
          if (actor !== receipt.actorId) throw new Error("原审核主体不一致");
        } catch { throw new MultimodalError("operation_conflict", "原通知审核收据与不可变申请、退回或主体不一致，请保留原操作号"); }
      }
      if (value.communications.action === "notification.sent") {
        if (value.communications.revision > notification.revision)
          throw new MultimodalError("operation_conflict", "原投递收据超出当前通知修订，请保留原操作号");
        const { publication, eventId } = await readRecordedNotificationPublication(context.store.publishing, value, receipt.actorId);
        await this.assertRecordedRecipients(context, eventId, publication.review.recipients);
      }
    }
    else if (value.communications.kind === "report_subscription") {
      const subscription = await this.ownSubscription(context, value.communications.id);
      if (value.enterpriseId !== subscription.criteria.enterpriseId) denied("原收据与本人订阅企业不符");
      const historical = await this.readSubscriptionReceiptVersion(context, subscription, value);
      // 保存/确认按当时的范围复核当前权威；不能用后来获权的设置放行旧范围。
      if (value.communications.action === "report.saved" || value.communications.action === "report.confirmed")
        await this.reportAuthority(context, historical.criteria);
      if (value.communications.action === "report.confirmed") {
        try { await context.store.publishing.assertOriginalReportJob(historical); }
        catch (error) { rethrowMultimodalPostgresFailure(error); throw new MultimodalError("operation_conflict", "原报告确认缺少可核对的周期规则，请保留原操作号"); }
      }
    } else await this.assertNewsSubscriptionReceipt(context, value);
    if (value.communications.report) await this.reportProjection(context, value.communications.report);
    if (value.communications.action === "report.generated")
      await this.assertRecordedRecipients(context, value.communications.eventId!, [{ userId: receipt.actorId, audience: value.communications.actorAudience }]);
  }
  /** 只从已核实的本人原投递定位收件行。暂停后仍以当时的快照和当前读取权为准。 */
  async reportDeliveryIn(context: PublishingContext, operationId: string) {
    this.require(context, "messages:read");
    const original = await context.store.publishing.operation(operationId);
    if (original.status !== "recorded" || original.receipt.operationId !== operationId
      || original.receipt.communications.action !== "report.generated") return denied("无法核对本人原报告投递");
    await this.assertReceipt(context, original.receipt);
    const { report, eventId } = original.receipt.communications;
    if (!report || !eventId) return conflict("原报告或接收事件缺失，请核对原投递");
    return { reportId: report.source.id, eventId };
  }
  originalReceipt(principal: CorePrincipal, operationId: string) {
    return this.read(principal, "messages:read", async context => {
      const result = await context.store.publishing.operation(operationId); if (result.status !== "recorded") return { status: "unavailable" as const };
      await this.assertReceipt(context, result.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
      return { status: "recorded" as const, receipt };
    }, "original_receipt");
  }
  /** T30仅核原批准提交及原投递，普通手工收据或未提交动作不能作为已批准结果。 */
  originalApprovedNotificationReceipt(principal: CorePrincipal, input: PublishingApprovedCall) {
    const approval = readRegisteredPublishingApprovedCall(input);
    return this.read(principal, "notifications:read", async context => {
      const { binding, preview } = await this.approvalBinding(context, approval);
      if (await approval.readCommitted(binding) === null) return { status: "unavailable" as const };
      const fingerprint = operationFingerprint(principal, "notifications:publish", "notification.sent", binding.command, approval);
      const receipt = await this.readApprovedOperation(context, binding.command, fingerprint, preview);
      return { status: "recorded" as const, receipt };
    }, "original_receipt");
  }
  /** 由原消息源/原handoff调用。返回有限接收关系，实际写入仍归原 MM20 receive。 */
  async eventRecipientsIn(store: PublishingRepository, event: PublishingEvent): Promise<NotificationRecipient[]> {
    return this.recordedRecipients(await readRecordedPublishingEvent(store, event));
  }
  private recordedRecipients(original: Awaited<ReturnType<typeof readRecordedPublishingEvent>>): NotificationRecipient[] {
    if (original.reportDelivery) {
      const { userId, audience } = original.reportDelivery.subscription;
      return [{ userId, audience }];
    }
    if (!original.notification?.publication) return conflict("原发布版本与事件不符");
    return original.notification.publication.review.recipients;
  }
  async messageIn(context: PublishingContext, event: PublishingEvent): Promise<PublishedMessage> {
    this.require(context, "messages:read");
    if (event.tenantId !== context.access.tenantId || context.principal.tenantId !== context.access.tenantId
      || context.principal.subjectId !== context.access.userId) return denied();
    const originalDelivery = await readRecordedPublishingEvent(context.store.publishing, event);
    const recipients = this.recordedRecipients(originalDelivery);
    if (!recipients.some(value => value.userId === context.access.userId && value.audience === audience(context))) denied();
    if (originalDelivery.reportDelivery) {
      const report = await this.reportProjection(context, originalDelivery.reportDelivery.report);
      return PublishedMessage.parse({ state: "available", title: report.title, text: reportSummaryText(report), topic: "delivery", category: "periodic_report", importance: "normal", source: report.source, corrected: false });
    }
    const historical = originalDelivery.notification, current = await context.store.publishing.notification(event.record.id);
    if (!historical?.publication || !current?.publication || !this.sources.recipient) return conflict("原发布版本或接收权限来源不存在");
    const publication = historical.publication, latestPublication = current.publication, original = publication.review.source;
    if (current.id !== historical.id || current.tenantId !== historical.tenantId || current.enterpriseId !== historical.enterpriseId
      || current.revision < publication.revision || latestPublication.revision < publication.revision || latestPublication.revision > current.revision
      || (latestPublication.revision === publication.revision
        && (latestPublication.operationId !== publication.operationId || latestPublication.publishedAt !== publication.publishedAt)))
      return conflict("当前通知与原投递的主体或发布版本不符");
    const projection = NotificationSourceSnapshot.parse(await this.sources.recipient(context,
      { userId: context.access.userId, audience: audience(context) }, historical.enterpriseId, original));
    if (!same(projection.source, original.source)) return conflict("接收投影与原投递的来源定位不符");
    // 撤回覆盖当时已发布的各版；重新发布只开放新版本，不能让旧收件恢复正文。
    const withdrawn = latestPublication.state === "withdrawn" || latestPublication.revision !== publication.revision
      && await context.store.publishing.notificationWasWithdrawn(current.id, publication.revision);
    let state: PublishedMessage["state"] = withdrawn ? "withdrawn" : "available";
    if (state === "available" && original.validUntil && original.validUntil <= this.clock().toISOString()) state = "expired";
    if (state === "available" && projection.status !== "available") state = projection.status;
    if (state === "available" && !same(projection, original)) denied("原消息字段的当前可见范围已变化");
    if (state === "available" && !historical.selection.content) {
      if (!this.sources.source) return conflict("原内容当前状态未接入");
      const latest = NotificationSourceSnapshot.parse(await this.sources.source(context, historical.enterpriseId, original.source));
      if (!same(latest.source, original.source)) return conflict("当前内容与原投递的来源定位不符");
      if (latest.status !== "available") state = latest.status;
      else if (!same(latest, original)) denied("原消息字段的当前可见范围已变化");
    }
    return PublishedMessage.parse({ state, title: state === "available" ? original.title : state === "withdrawn" ? "通知已撤回" : "通知已失效",
      text: state === "available" ? original.text : null, topic: original.topic, category: original.category, importance: original.importance,
      source: state === "available" ? original.source : null, corrected: latestPublication.revision !== publication.revision });
  }
}
