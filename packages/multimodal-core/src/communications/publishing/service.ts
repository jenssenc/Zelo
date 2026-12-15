/** 通知草稿/审核/人工确认/C05投递共用当前对象与有限受众校验；报告由原作业及MM13参加，不创建调度或操作账。 */
import { randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { AI_PROPOSAL_DRAFT_VERSION } from "@rental-os/platform-contracts";
import { MultimodalError } from "../../contracts";
import { ReportQuery } from "../../reporting/contracts";
import { ChangeReportSubscription, GeneratedReport, NotificationDraft, NotificationPage, NotificationPreview, NotificationQuery, NotificationReview,
  NotificationSelection, NotificationSourceSnapshot, PreviewView, PublishedMessage, PublishingCatalog, PublishingEvent, PublishingReceipt,
  ReportJobBinding, ReportRun, ReportSubscription, ReportSubscriptionCriteria, ReviewNotification, SaveNotificationDraft, SaveReportSubscription, SendNotification, WithdrawNotification,
  NewsSubscription, NewsSubscriptionView, SaveNewsSubscription, ReportSubscriptionCatalog, type NotificationRecipient, type PublishingPermission } from "./contracts";
import type { PublishingAccess, PublishingApprovedCall, PublishingContext, PublishingExecution, PublishingRepository, PublishingSources, PublishingStore,
  ReportingSources, ReportJobs, StoredPublishingReceipt } from "./ports";
import { publishingEventId } from "./events";
const denied = (message = "当前身份无权办理该通知"): never => { throw new MultimodalError("denied", message); };
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const expected = (actual: number, value: number) => { if (actual !== value) throw new MultimodalError("revision_conflict", "资料已变化，请重新预览"); };
const audience = (context: PublishingContext) => context.principal.audience === "client" ? "client" as const : "operator" as const;
const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
const recipientKey = (value: NotificationRecipient) => JSON.stringify([value.userId, value.audience]);
export const publishingReceiptReference = (operationId: string) => `multimodal:operation:${operationId}`;
export const reportSubscriptionHash = (value: ReportSubscription) => requestFingerprint({ id: value.id, tenantId: value.tenantId, userId: value.userId,
  audience: value.audience, revision: value.revision, criteria: value.criteria, state: value.state });
export const publishingChannels = () => ([{ id: "in_app", status: "available" }, { id: "email", status: "not_connected" },
  { id: "sms", status: "not_connected" }, { id: "push", status: "not_connected" }] as const);
type Result = { receipt: PublishingReceipt; event?: PublishingEvent; recipients?: NotificationRecipient[] };

/** 受控模板只取前一完整期间。由原作业决定触发，不轮询、不计算金额、不用当前时间替换原截止。 */
export function reportSubscriptionQuery(criteria: ReportSubscriptionCriteria, scheduledFor: string): ReportQuery {
  const valid = ReportSubscriptionCriteria.parse(criteria), at = new Date(scheduledFor), local = new Date(at.getTime() + 8 * 3_600_000);
  if (!Number.isFinite(at.getTime())) conflict("报告计划时间无效");
  const day = local.getUTCDay(), date = local.getUTCDate();
  if (valid.period === "weekly" && day !== 1 || valid.period === "monthly" && date !== 1) conflict("本次不是该周期的原计划触发日");
  const until = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), date) - 8 * 3_600_000;
  const from = valid.period === "monthly" ? Date.UTC(local.getUTCFullYear(), local.getUTCMonth() - 1, 1) - 8 * 3_600_000
    : until - (valid.period === "weekly" ? 7 : 1) * 86_400_000;
  return ReportQuery.parse({ from: new Date(from).toISOString(), until: new Date(until).toISOString(), timeZone: valid.timeZone,
    cutoff: at.toISOString(), comparison: null, filter: { ...valid.filter, ...(valid.kind === "overview" ? {} : { mode: valid.kind }) } });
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
    const fingerprint = requestFingerprint({ principal, permission, action, input, proposal: approval ? [approval.proposal.proposalId, approval.proposal.revision] : null });
    return this.execution.run({ principal, permission, purpose: "business", write: true, targetAudience: principal.audience === "client" ? "client" : "operator",
      startsNewBusiness: !["notification.withdrawn", "report.pause", "news.saved"].includes(action) }, async (store, access) => {
      const context = this.context(principal, store, access); this.require(context, permission);
      const execute = async (): Promise<PublishingReceipt> => {
        const previous = await store.publishing.operation(input.operationId);
        if (previous.status !== "absent") {
          if (previous.status !== "recorded" || previous.receipt.actorId !== access.userId || previous.receipt.fingerprint !== fingerprint)
            throw new MultimodalError("operation_conflict", "操作号已用于其他办理，请核对原结果");
          await this.assertReceipt(context, previous.receipt);
          const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = previous.receipt; return receipt;
        }
        const result = await work(context), receipt = PublishingReceipt.parse(result.receipt);
        await store.publishing.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
        if (result.event) {
          if (!result.recipients?.length || receipt.communications.eventId !== publishingEventId(result.event)) return conflict("通知原事件与接收范围不符");
          await store.publishing.append(result.event);
          await store.publishing.assertReceived(receipt.communications.eventId!, result.recipients);
        }
        return receipt;
      };
      if (!approval) return execute();
      const command = SendNotification.parse(approval.command), current = await this.load(context, command.draftId, false);
      // 重放采用已保存审核版本；不能将更正后的新稿替换成原批准输入。
      const original = await store.publishing.notificationVersion(current.id, command.expectedRevision);
      if (!original?.review || original.review.previewHash !== command.previewHash) return conflict("原审核预览不存在或已变化");
      const inputHash = requestFingerprint({ version: "multimodal-notification-send-1", command, preview: original.review.preview });
      this.approved(context, approval, inputHash);
      return approval.inTransaction(store.publishing, { principal, command, previewHash: command.previewHash, inputHash }, async () => ({
        value: await execute(), resultRef: publishingReceiptReference(input.operationId)
      }));
    });
  }
  private approved(context: PublishingContext, approval: PublishingApprovedCall, inputHash: string) {
    const p = approval.proposal, a = p.actions[0], c = approval.context, command = approval.command;
    if (p.contractVersion !== AI_PROPOSAL_DRAFT_VERSION || p.audience !== "operator" || p.atomicity !== "single_action" || p.actions.length !== 1
      || p.failurePolicy !== "stop_and_reconcile" || p.scope.kind !== "tenant" || p.scope.tenantId !== context.access.tenantId
      || c.audience !== "operator" || c.actor.kind !== "user" || c.actor.userId !== context.access.userId || !same(c.scope, p.scope)
      || a.toolCode !== "multimodal.notification.send" || a.toolVersion !== "1" || a.input.contentHash !== inputHash || !same(a.input, a.preview)
      || a.target.resourceType !== "multimodal-notification" || a.target.resourceId !== command.draftId || a.target.version !== String(command.expectedRevision)
      || !Number.isFinite(Date.parse(p.expiresAt)) || Date.parse(p.expiresAt) <= this.clock().getTime()) denied("C05原提案与当前通知、身份或预览不一致");
  }
  private receipt(context: PublishingContext, operationId: string, enterpriseId: string | null, id: string, revision: number,
    action: PublishingReceipt["communications"]["action"], state: PublishingReceipt["communications"]["state"], extra: Partial<PublishingReceipt["communications"]> = {}): PublishingReceipt {
    return PublishingReceipt.parse({ operationId, tenantId: context.access.tenantId, enterpriseId,
      communications: { kind: action.startsWith("notification.") ? "notification" : action === "news.saved" ? "news_subscription" : "report_subscription", id, revision, action, actorAudience: audience(context),
        targets: [], state, eventId: null, recipients: 0, channel: null, report: null, sourceVersion: null, ...extra } });
  }
  private async load(context: PublishingContext, id: string, write: boolean, startsNewBusiness = write) {
    const value = await context.store.publishing.notification(id); if (!value || value.tenantId !== context.access.tenantId) throw new MultimodalError("not_found", "通知不存在");
    await this.publisher(context, value.enterpriseId, write, startsNewBusiness); return value;
  }
  private async readable(context: PublishingContext, value: NotificationDraft) {
    // 管理权限不能继续暴露已撤权来源的历史正文。更正草稿可能同时含新来源与旧发布版本，逐份复核。
    const checked = new Set<string>();
    for (const snapshot of [value.prepared, value.review, value.publication?.review]) {
      if (!snapshot || checked.has(snapshot.previewHash)) continue;
      checked.add(snapshot.previewHash);
      const version = snapshot.preview.revision === value.revision ? value
        : await context.store.publishing.notificationVersion(value.id, snapshot.preview.revision);
      if (!version) return conflict("通知原预览版本不存在");
      if (version.selection.content) continue;
      if (!this.sources.source) return conflict("原通知来源的当前读取权限未接入");
      const current = NotificationSourceSnapshot.parse(await this.sources.source(context, value.enterpriseId, snapshot.source.source));
      if (!same(current, snapshot.source)) denied("原通知来源已撤回、失效或可见字段已变化");
    }
    return value;
  }
  private async source(context: PublishingContext, value: NotificationDraft): Promise<NotificationSourceSnapshot> {
    const selection = value.selection;
    if (selection.content) {
      if (selection.source !== null || selection.templateId !== "multimodal.notice") conflict("人工公告不能带入外部来源或业务模板");
      return NotificationSourceSnapshot.parse({ ...selection.content, source: { kind: "notice", id: value.id, revision: value.revision },
        sourceVersion: requestFingerprint(selection.content), status: "available", topic: "news", category: "notice" });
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
    const source = await this.source(context, value), selection = value.selection;
    if (source.status !== "available" || source.validUntil && source.validUntil <= this.clock().toISOString()) conflict("来源已撤回或失效，不能发布");
    if (!this.sources.recipients || !this.sources.recipient) conflict("当前接收范围权威未接入");
    if (new Set(selection.recipientIds).size !== selection.recipientIds.length) conflict("接收对象不能重复");
    const candidates = await this.sources.recipients!(context, selection, source);
    if (candidates.length > 100 || new Set(candidates.map(recipientKey)).size !== candidates.length) conflict("接收候选超过范围或重复");
    const recipients: NotificationRecipient[] = [];
    for (const userId of [...selection.recipientIds].sort()) {
      const matches = candidates.filter(value => value.userId === userId);
      if (matches.length !== 1) denied("接收对象已失权或存在不同受众，请重新选择");
      const recipient = matches[0], projection = NotificationSourceSnapshot.parse(await this.sources.recipient!(context, recipient, value.enterpriseId, source));
      if (!same(projection, source)) denied("接收对象的可见字段与预览不同，请按授权投影分别准备通知");
      const preference = source.topic === "news" ? await context.store.publishing.newsSubscription(recipient.userId, recipient.audience)
        : (await context.store.communications.subscriptions(recipient.userId, recipient.audience)).find(row => row.topic === source.topic);
      if (preference ? !preference.enabled || !preference.channels.includes("in_app") : source.topic === "news") conflict("接收对象未订阅该类别，请重新选择有限受众");
      if (source.topic === "news" && preference && "categoryIds" in preference && preference.categoryIds !== null
        && !(preference.categoryIds as string[]).includes(source.category)) conflict("接收对象未订阅该新闻分类");
      recipients.push(recipient);
    }
    const preview = NotificationPreview.parse({ enterpriseId: value.enterpriseId, draftId: value.id, revision: value.revision,
      recipientIds: recipients.map(row => row.userId), templateId: selection.templateId, templateRevision: 1, channel: selection.channel,
      title: source.title, text: source.text, sourceVersion: requestFingerprint({ source, recipients, templateId: selection.templateId, templateRevision: 1 }),
      channelStatus: selection.channel === "in_app" ? "available" : "not_connected", state: "reviewed" });
    return { preview, previewHash: requestFingerprint(preview), source, recipients, reviewedBy: context.access.userId, reviewedAt: this.clock().toISOString() };
  }
  private view(review: NotificationReview, lifecycle: "draft" | "reviewed") {
    return PreviewView.parse({ lifecycle, preview: review.preview, previewHash: review.previewHash, recipients: review.recipients,
      topic: review.source.topic, category: review.source.category, importance: review.source.importance, validFrom: review.source.validFrom, validUntil: review.source.validUntil });
  }
  catalog(principal: CorePrincipal, enterpriseId: string | null) {
    return this.read(principal, "notifications:manage", async context => {
      await this.publisher(context, enterpriseId, true); if (!this.sources.catalog) conflict("通知来源与接收候选尚未接入");
      return PublishingCatalog.parse(await this.sources.catalog!(context, enterpriseId));
    });
  }
  notifications(principal: CorePrincipal, input: unknown) {
    const query = NotificationQuery.parse(input);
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
    return this.read(principal, "notifications:read", async context => this.readable(context, await this.load(context, id, false)));
  }
  saveNotificationDraft(principal: CorePrincipal, input: unknown) {
    const parsed = SaveNotificationDraft.parse(input);
    return this.change(principal, "notifications:manage", "notification.saved", parsed, async context => {
      await this.publisher(context, parsed.enterpriseId, true);
      const previous = parsed.draftId ? await this.load(context, parsed.draftId, true) : undefined;
      expected(previous?.revision ?? 0, parsed.expectedRevision);
      if (previous && previous.enterpriseId !== parsed.enterpriseId || previous?.state === "deleted") conflict("通知归属不能变更，删除草稿不能恢复");
      if (previous?.publication && !parsed.correction) conflict("已发通知的更正须保留更正说明");
      const { operationId: _operation, draftId: _draft, expectedRevision: _revision, correction: _correction, ...selection } = parsed;
      const now = this.clock().toISOString(), value = NotificationDraft.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        enterpriseId: parsed.enterpriseId, revision: parsed.expectedRevision + 1, state: "draft", selection: NotificationSelection.parse(selection),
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
      const value = await this.load(context, id, false);
      if (!["draft", "reviewed"].includes(value.state)) conflict("当前通知不处于可审核状态");
      if (reviewedOnly && value.state !== "reviewed") conflict("T30只能使用原已审核通知版本");
      const review = await this.review(context, value);
      if (value.state === "draft" && value.prepared?.previewHash !== review.previewHash) conflict("草稿预览的来源或受众已变化，请保存新版本");
      if (value.review && value.review.previewHash !== review.previewHash) conflict("当前来源、受众或订阅已变化，请保存新版本重新审核");
      return this.view(value.review ?? review, value.state === "reviewed" ? "reviewed" : "draft");
    });
  }
  reviewNotification(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = ReviewNotification.parse(input);
    return this.change(principal, "notifications:publish", "notification.reviewed", { ...parsed, id }, async context => {
      const previous = await this.load(context, id, true); expected(previous.revision, parsed.expectedRevision);
      if (previous.state !== "draft") conflict("只有草稿可以提交审核");
      const preview = await this.review(context, previous);
      if (preview.previewHash !== parsed.previewHash || previous.prepared?.previewHash !== parsed.previewHash) conflict("预览已变化，请重新核对");
      const value = NotificationDraft.parse({ ...previous, revision: previous.revision + 1, state: "reviewed", updatedBy: context.access.userId, updatedAt: this.clock().toISOString() });
      value.review = await this.review(context, value);
      await context.store.publishing.saveNotification(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.enterpriseId, id, value.revision, "notification.reviewed", "reviewed") };
    });
  }
  sendNotificationManually(principal: CorePrincipal, input: unknown) { return this.send(principal, SendNotification.parse(input)); }
  sendApprovedNotification(principal: CorePrincipal, input: PublishingApprovedCall) {
    if (!input || typeof input.inTransaction !== "function") denied("原C05批准消费器尚未接入");
    const call: PublishingApprovedCall = { context: structuredClone(input.context), proposal: structuredClone(input.proposal),
      command: SendNotification.parse(input.command), inTransaction: input.inTransaction.bind(input) };
    return this.send(principal, call.command, call);
  }
  private send(principal: CorePrincipal, command: SendNotification, approval?: PublishingApprovedCall) {
    return this.change(principal, "notifications:publish", "notification.sent", command, async context => {
      const previous = await this.load(context, command.draftId, true); expected(previous.revision, command.expectedRevision);
      if (previous.enterpriseId !== command.enterpriseId || previous.state !== "reviewed" || !previous.review) conflict("通知尚未审核或企业不符");
      const review = await this.review(context, previous);
      if (review.previewHash !== command.previewHash || previous.review!.previewHash !== command.previewHash) conflict("审核后来源、受众或模板已变化，请重新审核");
      if (review.preview.channelStatus !== "available") conflict("所选外部渠道 not_connected，尚未发送");
      if (review.source.validFrom > this.clock().toISOString()) conflict("通知尚未到有效时间");
      const delivered = await context.store.publishing.notificationDeliveryOperation(review.source, review.preview.templateId, review.recipients);
      if (delivered) conflict(`同一来源已有接收记录，请核对原操作 ${delivered}；不能换稿重复投递`);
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
  private async ownSubscription(context: PublishingContext, id: string) {
    const value = await context.store.publishing.subscription(id);
    if (!value || value.tenantId !== context.access.tenantId || value.userId !== context.access.userId || value.audience !== audience(context)) denied("只能办理本人的周期报告订阅");
    return value!;
  }
  private async reportAuthority(context: PublishingContext, criteria: ReportSubscriptionCriteria) {
    if (!this.reporting) conflict("MM13周期报告授权来源未接入");
    const enterprise = await context.store.find(criteria.enterpriseId); if (!enterprise || enterprise.tenantId !== context.access.tenantId) denied();
    await this.reporting!.authorizeSubscriptionIn(context, criteria);
  }
  private async reportProjection(context: PublishingContext, report: GeneratedReport) {
    if (!this.reporting) return conflict("原报告读取未接入");
    const projection = GeneratedReport.parse(await this.reporting.readIn(context, report));
    if (!same(projection, report)) denied("原报告当前可见字段已变化");
    return projection;
  }
  reportSubscriptionCatalog(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      if (!this.reporting?.catalogIn) return conflict("本人报告候选权威未接入");
      return ReportSubscriptionCatalog.parse(await this.reporting.catalogIn(context));
    });
  }
  newsSubscription(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      if (!this.sources.newsCategories) return conflict("当前新闻分类来源未接入");
      return NewsSubscriptionView.parse({ subscription: await context.store.publishing.newsSubscription(context.access.userId, audience(context)) ?? null,
        categories: await this.sources.newsCategories(context) });
    });
  }
  saveNewsSubscription(principal: CorePrincipal, input: unknown) {
    const parsed = SaveNewsSubscription.parse(input);
    return this.change(principal, "messages:manage", "news.saved", parsed, async context => {
      const previous = await context.store.publishing.newsSubscription(context.access.userId, audience(context)); expected(previous?.revision ?? 0, parsed.expectedRevision);
      if (parsed.enabled && parsed.categoryIds !== null) {
        if (!this.sources.newsCategories) return conflict("当前新闻分类来源未接入");
        const categories = await this.sources.newsCategories(context);
        if (new Set(parsed.categoryIds).size !== parsed.categoryIds.length || parsed.categoryIds.some(id => !categories.some(value => value.id === id))) denied("新闻分类已失效或不可见");
      }
      const value = NewsSubscription.parse({ topic: "news", enabled: parsed.enabled, categoryIds: parsed.categoryIds, channels: parsed.enabled ? ["in_app"] : [],
        revision: parsed.expectedRevision + 1, updatedAt: this.clock().toISOString() });
      await context.store.publishing.saveNewsSubscription(context.access.userId, audience(context), value, parsed.expectedRevision);
      return { receipt: this.receipt(context, parsed.operationId, null, "news", value.revision, "news.saved", parsed.enabled ? "active" : "paused") };
    });
  }
  reportSubscriptions(principal: CorePrincipal) {
    return this.read(principal, "messages:read", async context => {
      const rows: ReportSubscription[] = [];
      for (const value of await context.store.publishing.subscriptions(context.access.userId, audience(context))) {
        try { await this.reportAuthority(context, value.criteria); }
        catch (error) { if (error instanceof MultimodalError && ["denied", "not_found"].includes(error.code)) continue; throw error; }
        rows.push(value);
      }
      return { rows, total: rows.length };
    });
  }
  reportSubscription(principal: CorePrincipal, id: string) {
    return this.read(principal, "messages:read", async context => {
      const value = await this.ownSubscription(context, id); await this.reportAuthority(context, value.criteria);
      return { subscription: value, previewHash: reportSubscriptionHash(value), channels: publishingChannels() };
    });
  }
  saveReportSubscription(principal: CorePrincipal, input: unknown) {
    const parsed = SaveReportSubscription.parse(input);
    return this.change(principal, "messages:manage", "report.saved", parsed, async context => {
      const { operationId, subscriptionId, expectedRevision, ...criteria } = parsed;
      await this.reportAuthority(context, criteria);
      const previous = subscriptionId ? await this.ownSubscription(context, subscriptionId) : undefined; expected(previous?.revision ?? 0, expectedRevision);
      if (previous && previous.criteria.enterpriseId !== criteria.enterpriseId) conflict("订阅企业不能变更");
      const duplicates = await context.store.publishing.subscriptions(context.access.userId, audience(context));
      if (duplicates.some(value => value.id !== previous?.id && same(value.criteria, criteria))) conflict("本人已保存同一范围和周期的报告订阅，请办理原订阅");
      if (previous?.state === "active") { if (!this.jobs) conflict("原周期作业未接入，不能替换活动订阅"); await this.jobs!.pauseIn(context, previous); }
      const now = this.clock().toISOString(), value = ReportSubscription.parse({ id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId,
        userId: context.access.userId, audience: audience(context), revision: expectedRevision + 1, criteria, state: "draft", job: null,
        operationId, createdAt: previous?.createdAt ?? now, updatedAt: now });
      await context.store.publishing.saveReportSubscription(value, expectedRevision);
      return { receipt: this.receipt(context, operationId, criteria.enterpriseId, value.id, value.revision, "report.saved", "draft") };
    });
  }
  changeReportSubscription(principal: CorePrincipal, id: string, input: unknown) {
    const parsed = ChangeReportSubscription.parse(input);
    return this.change(principal, "messages:manage", `report.${parsed.action}`, { ...parsed, id }, async context => {
      const previous = await this.ownSubscription(context, id); expected(previous.revision, parsed.expectedRevision);
      if (reportSubscriptionHash(previous) !== parsed.previewHash) conflict("订阅预览已变化");
      if (!this.jobs) conflict("原公共周期作业尚未接入");
      if (parsed.action === "pause" && previous.state !== "active" || parsed.action === "confirm" && previous.state === "active") conflict("订阅当前状态不允许该操作");
      const value = ReportSubscription.parse({ ...previous, revision: previous.revision + 1, state: parsed.action === "confirm" ? "active" : "paused",
        operationId: parsed.operationId, updatedAt: this.clock().toISOString() });
      if (parsed.action === "confirm") {
        await this.reportAuthority(context, value.criteria);
        value.job = ReportJobBinding.parse(await this.jobs!.confirmIn(context, value));
      } else await this.jobs!.pauseIn(context, previous);
      await context.store.publishing.saveReportSubscription(value, previous.revision);
      return { receipt: this.receipt(context, parsed.operationId, value.criteria.enterpriseId, id, value.revision,
        parsed.action === "confirm" ? "report.confirmed" : "report.paused", value.state) };
    });
  }
  /** 仅原作业 worker 调用；principal必须重建为订阅者当前身份，不能用系统operator冒充货主。 */
  runReportSubscription(principal: CorePrincipal, input: unknown) {
    const run = ReportRun.parse(input);
    return this.change(principal, "messages:manage", "report.generated", run, async context => {
      const value = await this.ownSubscription(context, run.subscriptionId); expected(value.revision, run.subscriptionRevision);
      if (value.state !== "active" || !value.job || value.job.ruleId !== run.ruleId || !this.jobs) conflict("原报告订阅或周期作业已变化");
      await this.jobs!.authorizeRunIn(context, value, run); await this.reportAuthority(context, value.criteria);
      if (run.scheduledFor > this.clock().toISOString()) conflict("报告计划尚未到期");
      const query = reportSubscriptionQuery(value.criteria, run.scheduledFor);
      const previous = await context.store.publishing.reportPeriodOperation(value.id, query.from, query.until);
      if (previous) conflict(`本周期已由原操作 ${previous} 办理，请核对原结果`);
      const report = GeneratedReport.parse(await this.reporting!.generateIn(context, { operationId: run.operationId, subscription: value, query }));
      if (report.enterpriseId !== value.criteria.enterpriseId || !same(report.query, query)) conflict("MM13报告与原订阅查询不符");
      await this.reportProjection(context, report);
      const event = PublishingEvent.parse({ tenantId: context.access.tenantId, enterpriseId: value.criteria.enterpriseId, operationId: run.operationId,
        type: "report_ready", record: { kind: "report_subscription", id: value.id, revision: value.revision, state: "generated" }, occurredAt: this.clock().toISOString() });
      const recipients = [{ userId: value.userId, audience: value.audience }];
      return { receipt: this.receipt(context, run.operationId, value.criteria.enterpriseId, value.id, value.revision, "report.generated", "in_app_recorded",
        { eventId: publishingEventId(event), recipients: 1, channel: "in_app", report }), event, recipients };
    });
  }
  async assertReceipt(context: PublishingContext, receipt: StoredPublishingReceipt) {
    if (receipt.tenantId !== context.access.tenantId || receipt.actorId !== context.access.userId || receipt.communications.actorAudience !== audience(context)) denied();
    if (receipt.communications.kind === "notification") await this.load(context, receipt.communications.id, false);
    else if (receipt.communications.kind === "report_subscription") { const subscription = await this.ownSubscription(context, receipt.communications.id); await this.reportAuthority(context, subscription.criteria); }
    if (receipt.communications.report) await this.reportProjection(context, receipt.communications.report);
  }
  originalReceipt(principal: CorePrincipal, operationId: string) {
    return this.read(principal, "messages:read", async context => {
      const result = await context.store.publishing.operation(operationId); if (result.status !== "recorded") return { status: "unavailable" as const };
      await this.assertReceipt(context, result.receipt); const { actorId: _actor, fingerprint: _fingerprint, ...receipt } = result.receipt;
      return { status: "recorded" as const, receipt };
    }, "original_receipt");
  }
  /** 由原消息源/原handoff调用。返回有限接收关系，实际写入仍归原 MM20 receive。 */
  async eventRecipientsIn(store: PublishingRepository, event: PublishingEvent): Promise<NotificationRecipient[]> {
    if (event.type === "report_ready") {
      const original = await store.operation(event.operationId);
      if (original.status !== "recorded" || original.receipt.communications.eventId !== publishingEventId(event) || !original.receipt.communications.report) return conflict("原周期报告结果不符");
      if (original.receipt.communications.id !== event.record.id || original.receipt.communications.revision !== event.record.revision) conflict("原周期报告订阅修订不符");
      return [{ userId: original.receipt.actorId, audience: original.receipt.communications.actorAudience }];
    }
    const value = await store.notificationVersion(event.record.id, event.record.revision);
    if (!value?.publication || value.publication.operationId !== event.operationId || value.publication.revision !== event.record.revision) conflict("原发布版本与事件不符");
    return value!.publication!.review.recipients;
  }
  async messageIn(context: PublishingContext, event: PublishingEvent): Promise<PublishedMessage> {
    this.require(context, "messages:read");
    if (event.tenantId !== context.access.tenantId) denied();
    const recipients = await this.eventRecipientsIn(context.store.publishing, event);
    if (!recipients.some(value => value.userId === context.access.userId && value.audience === audience(context))) denied();
    if (event.type === "report_ready") {
      const op = await context.store.publishing.operation(event.operationId);
      if (op.status !== "recorded" || !op.receipt.communications.report || !this.reporting) conflict("原报告来源未接入");
      const report = op.status === "recorded" ? op.receipt.communications.report! : denied();
      await this.reportProjection(context, report);
      return PublishedMessage.parse({ state: "available", title: report.title, text: report.summary, topic: "delivery", category: "periodic_report", importance: "normal", source: report.source, corrected: false });
    }
    const historical = await context.store.publishing.notificationVersion(event.record.id, event.record.revision), current = await context.store.publishing.notification(event.record.id);
    if (!historical?.publication || !current?.publication || !this.sources.recipient) conflict("原发布版本或接收权限来源不存在");
    const publication = historical!.publication!, original = publication.review.source;
    const projection = NotificationSourceSnapshot.parse(await this.sources.recipient!(context, { userId: context.access.userId, audience: audience(context) }, current!.enterpriseId, original));
    let state: PublishedMessage["state"] = current!.publication!.state === "withdrawn" ? "withdrawn" : "available";
    if (state === "available" && original.validUntil && original.validUntil <= this.clock().toISOString()) state = "expired";
    if (state === "available" && projection.status !== "available") state = projection.status;
    if (state === "available" && !same(projection, original)) denied("原消息字段的当前可见范围已变化");
    if (state === "available" && !historical!.selection.content) {
      if (!this.sources.source) conflict("原内容当前状态未接入");
      const latest = NotificationSourceSnapshot.parse(await this.sources.source!(context, current!.enterpriseId, original.source));
      if (latest.status !== "available") state = latest.status;
    }
    return PublishedMessage.parse({ state, title: state === "available" ? original.title : state === "withdrawn" ? "通知已撤回" : "通知已失效",
      text: state === "available" ? original.text : null, topic: original.topic, category: original.category, importance: original.importance,
      source: state === "available" ? original.source : null, corrected: current!.publication!.revision !== publication.revision });
  }
}
