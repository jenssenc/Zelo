/** 发布及周期报告是原消息域的业务扩展；正文只来自人工公告或当前获权来源，结果仍存原 communications_result。 */
import { z } from "zod";
import { CommunicationAudience, CommunicationQuery, MessageSubscription, CustomerInboxTopic as MessageTopic } from "../contracts";
import { ReportFilter, ReportQuery } from "../../reporting/contracts";
const id = z.string().uuid(), key = z.string().trim().min(1).max(191), revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const timestamp = z.string().datetime({ precision: 3 }), hash = z.string().regex(/^[a-f0-9]{64}$/);
export const PUBLISHING_PERMISSIONS = ["notifications:read", "notifications:manage", "notifications:publish", "notifications:public"] as const;
export type PublishingPermission = typeof PUBLISHING_PERMISSIONS[number] | "messages:read" | "messages:manage";
export const NotificationChannel = z.enum(["in_app", "email", "sms", "push"]);
export const NotificationSource = z.object({ kind: z.enum(["enterprise", "order", "service", "support", "report", "notice", "content"]), id, revision }).strict();
export type NotificationSource = z.infer<typeof NotificationSource>;
export const NotificationRecipient = z.object({ userId: key, audience: CommunicationAudience }).strict();
export type NotificationRecipient = z.infer<typeof NotificationRecipient>;
export const NotificationExclusion = z.object({ userId: key,
  reason: z.enum(["not_authorized", "projection_mismatch", "not_subscribed", "channel_disabled", "category_not_subscribed"]) }).strict();
export type NotificationExclusion = z.infer<typeof NotificationExclusion>;
export const NotificationContent = z.object({ title: z.string().trim().min(1).max(160), text: z.string().trim().min(1).max(5000),
  importance: z.enum(["normal", "important"]), validFrom: timestamp, validUntil: timestamp.nullable(), categoryId: id.optional() }).strict()
  .refine(value => value.validUntil === null || value.validUntil > value.validFrom, "结束时间须晚于开始时间");
export const NotificationSelection = z.object({ enterpriseId: id.nullable(), source: NotificationSource.nullable(),
  recipientIds: z.array(key).min(1).max(50), recipients: z.array(NotificationRecipient).min(1).max(50).optional(),
  templateId: z.enum(["multimodal.business-update", "multimodal.news", "multimodal.notice", "multimodal.report-ready"]),
  channel: NotificationChannel, intent: z.string().trim().min(1).max(2000), content: NotificationContent.nullable() }).strict();
export type NotificationSelection = z.infer<typeof NotificationSelection>;
/** 可选身份只缩小已选用户的受众；未指定身份的旧输入仍须有唯一当前候选，不从旧预览猜身份。 */
export function parseNotificationSelection(input: unknown): NotificationSelection {
  const value = NotificationSelection.parse(input);
  if (value.recipients && (new Set(value.recipients.map(row => row.userId)).size !== value.recipients.length
    || value.recipients.some(row => !value.recipientIds.includes(row.userId))))
    throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ["recipients"], message: "每个已选用户只能指定一个收件身份，不能指定其他用户" }]);
  return value;
}
export const SaveNotificationDraft = NotificationSelection.extend({ operationId: id, draftId: id.optional(), expectedRevision: z.number().int().min(0), correction: z.string().trim().min(1).max(1000).nullable() });
export function parseSaveNotificationDraft(input: unknown) {
  const value = SaveNotificationDraft.parse(input);
  const { operationId: _operation, draftId: _draft, expectedRevision: _revision, correction: _correction, ...selection } = value;
  parseNotificationSelection(selection);
  return value;
}
export const ReviewNotification = z.object({ operationId: id, expectedRevision: revision, previewHash: hash }).strict();
export const SubmitNotificationReview = ReviewNotification;
export const ReturnNotificationReview = ReviewNotification.extend({ reason: z.string().trim().min(1).max(1000) });
export const SendNotification = ReviewNotification.extend({ draftId: id, enterpriseId: id.nullable() });
export type SendNotification = z.infer<typeof SendNotification>;
export const WithdrawNotification = z.object({ operationId: id, expectedRevision: revision, reason: z.string().trim().min(1).max(1000), action: z.enum(["withdraw", "delete_draft"]) }).strict();
/** 与 MM23 OriginalNotificationPreview 相同字段；公共公告另外允许 enterpriseId=null。受众/分类/有效期均进入 sourceVersion 摘要。 */
export const NotificationPreview = z.object({ enterpriseId: id.nullable(), draftId: id, revision, recipientIds: z.array(key).min(1).max(50),
  templateId: key, templateRevision: revision, channel: NotificationChannel, title: z.string().min(1).max(160), text: z.string().min(1).max(5000),
  sourceVersion: key, channelStatus: z.enum(["available", "not_connected"]), state: z.literal("reviewed") }).strict();
export type NotificationPreview = z.infer<typeof NotificationPreview>;
export const NotificationSourceSnapshot = z.object({ source: NotificationSource, sourceVersion: key, status: z.enum(["available", "withdrawn", "expired"]),
  topic: MessageTopic, category: key, title: z.string().min(1).max(160), text: z.string().min(1).max(5000), importance: z.enum(["normal", "important"]),
  validFrom: timestamp, validUntil: timestamp.nullable() }).strict();
export type NotificationSourceSnapshot = z.infer<typeof NotificationSourceSnapshot>;
export const NotificationReview = z.object({ preview: NotificationPreview, previewHash: hash, source: NotificationSourceSnapshot,
  recipients: z.array(NotificationRecipient).min(1).max(50), excludedRecipients: z.array(NotificationExclusion).max(50).optional(), reviewedBy: key, reviewedAt: timestamp }).strict();
export type NotificationReview = z.infer<typeof NotificationReview>;
export const NotificationPublication = z.object({ operationId: id, revision, review: NotificationReview,
  state: z.enum(["published", "withdrawn"]), publishedAt: timestamp, withdrawnAt: timestamp.nullable(), reason: z.string().max(1000).nullable() }).strict();
export const NotificationReviewRequest = z.object({ operationId: id, revision, previewHash: hash, requestedBy: key, requestedAt: timestamp }).strict();
export const NotificationReviewReturn = z.object({ operationId: id, revision, reviewRevision: revision, previewHash: hash,
  returnedBy: key, returnedAt: timestamp, reason: z.string().trim().min(1).max(1000) }).strict();
export const NotificationDraft = z.object({ id, tenantId: key, enterpriseId: id.nullable(), revision,
  state: z.enum(["draft", "pending_review", "returned", "reviewed", "published", "withdrawn", "deleted"]), selection: NotificationSelection,
  correction: z.string().max(1000).nullable(), prepared: NotificationReview.omit({ reviewedBy: true, reviewedAt: true }).nullable(),
  review: NotificationReview.nullable(), publication: NotificationPublication.nullable(),
  reviewRequest: NotificationReviewRequest.optional(), reviewReturn: NotificationReviewReturn.optional(),
  createdBy: key, createdAt: timestamp, updatedBy: key, updatedAt: timestamp }).strict();
export type NotificationDraft = z.infer<typeof NotificationDraft>;
/** 申请与退回只引用原版本和原操作；旧稿不补字段，待审核及退回不等于审核通过。 */
export function assertNotificationReviewLifecycle(value: NotificationDraft): void {
  const request = value.reviewRequest, returned = value.reviewReturn, prepared = value.prepared;
  if (request && (!prepared || request.revision > value.revision || prepared.preview.revision !== request.revision
    || prepared.previewHash !== request.previewHash)
    || returned && (!request || returned.revision !== returned.reviewRevision + 1 || returned.revision > value.revision
      || returned.reviewRevision !== request.revision || returned.previewHash !== request.previewHash)
    || value.state === "draft" && (request !== undefined || returned !== undefined)
    || value.state === "pending_review" && (!request || returned || request.revision !== value.revision || value.review !== null
      || request.requestedBy !== value.updatedBy || request.requestedAt !== value.updatedAt)
    || value.state === "returned" && (!returned || returned.revision !== value.revision || value.review !== null
      || returned.returnedBy !== value.updatedBy || returned.returnedAt !== value.updatedAt)
    || returned && ["pending_review", "reviewed", "published"].includes(value.state))
    throw new Error("通知的审核申请、退回记录与原版本不一致");
}
export const NotificationQuery = CommunicationQuery.extend({ enterpriseId: id.optional(), state: NotificationDraft.shape.state.optional() });
export type NotificationQuery = z.infer<typeof NotificationQuery>;
/** 原字段schema保留；普通列表和同Native仓储共用更新时间范围校验，反向范围不能冒充空结果。 */
export function parseNotificationQuery(input: unknown): NotificationQuery {
  const value = NotificationQuery.parse(input);
  if (value.from && value.until && Date.parse(value.from) > Date.parse(value.until))
    throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ["until"], message: "更新终点不能早于更新起点" }]);
  return value;
}
export const NotificationPage = z.object({ rows: z.array(NotificationDraft), total: z.number().int().min(0) }).strict();
/** 发布者原状态投影，供受限来源的撤回办理；不返回标题、正文、来源、受众或更正材料。 */
export const NotificationControl = NotificationDraft.pick({ id: true, tenantId: true, enterpriseId: true, revision: true, state: true, updatedAt: true }).extend({
  publication: NotificationPublication.pick({ operationId: true, revision: true, state: true, publishedAt: true, withdrawnAt: true }).nullable(),
  reviewRequest: NotificationReviewRequest.pick({ operationId: true, revision: true, previewHash: true, requestedAt: true }).optional()
}).strict();
export type NotificationControl = z.infer<typeof NotificationControl>;
/** 不接受标题搜索，避免通过受限正文的匹配结果扩大元数据读取。 */
export const NotificationControlQuery = CommunicationQuery.pick({ offset: true, limit: true, from: true, until: true }).extend({
  enterpriseId: id.optional(), state: NotificationDraft.shape.state.optional()
}).strict();
export type NotificationControlQuery = z.infer<typeof NotificationControlQuery>;
export const NotificationControlPage = z.object({ rows: z.array(NotificationControl).max(100), total: z.number().int().min(0).max(1000) }).strict();
export type NotificationControlPage = z.infer<typeof NotificationControlPage>;
export function parseNotificationControl(input: unknown): NotificationControl {
  const value = NotificationControl.parse(input), publication = value.publication, request = value.reviewRequest;
  if (!publication && ["published", "withdrawn"].includes(value.state) || value.state === "deleted" && publication !== null
    || request && request.revision > value.revision
    || value.state === "pending_review" && (!request || request.revision !== value.revision)
    || publication && (publication.revision > value.revision || value.state === "published" && (publication.state !== "published" || publication.revision !== value.revision)
      || value.state === "withdrawn" && (publication.state !== "withdrawn" || publication.revision >= value.revision)
      || (publication.state === "published" ? publication.withdrawnAt !== null : publication.withdrawnAt === null)))
    throw new Error("通知原状态与发布版本引用不一致，请重新读取");
  return value;
}
export function notificationControlOf(value: NotificationDraft): NotificationControl {
  assertNotificationReviewLifecycle(value);
  const publication = value.publication;
  return parseNotificationControl({ id: value.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId,
    revision: value.revision, state: value.state, updatedAt: value.updatedAt,
    publication: publication ? { operationId: publication.operationId, revision: publication.revision, state: publication.state,
      publishedAt: publication.publishedAt, withdrawnAt: publication.withdrawnAt } : null,
    ...(value.reviewRequest ? { reviewRequest: { operationId: value.reviewRequest.operationId, revision: value.reviewRequest.revision,
      previewHash: value.reviewRequest.previewHash, requestedAt: value.reviewRequest.requestedAt } } : {}) });
}
export function parseNotificationControlPage(input: unknown): NotificationControlPage {
  const value = NotificationControlPage.parse(input);
  if (value.total < value.rows.length || new Set(value.rows.map(row => row.id)).size !== value.rows.length)
    throw new Error("通知原状态列表的数量或标识不一致");
  return { ...value, rows: value.rows.map(parseNotificationControl) };
}
/** 历史只读查询固定已读当前修订；翻页不追活动版本，不用当前配置替代旧审核材料。 */
export const NotificationVersionQuery = CommunicationQuery.pick({ offset: true, limit: true }).extend({
  currentRevision: revision, limit: z.number().int().min(1).max(100).default(10)
});
export type NotificationVersionQuery = z.infer<typeof NotificationVersionQuery>;
export const NotificationVersionPage = z.object({ id, currentRevision: revision, rows: z.array(NotificationDraft).max(100),
  total: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER) }).strict();
export type NotificationVersionPage = z.infer<typeof NotificationVersionPage>;
export function parseNotificationVersionPage(notification: NotificationDraft, input: unknown): NotificationVersionPage {
  const page = NotificationVersionPage.parse(input);
  if (page.id !== notification.id || page.currentRevision !== notification.revision || page.total < page.rows.length
    || page.rows.some((value, index) => value.id !== notification.id || value.tenantId !== notification.tenantId || value.enterpriseId !== notification.enterpriseId
      || value.revision > notification.revision || index > 0 && value.revision >= page.rows[index - 1].revision))
    throw new Error("通知历史与已读对象或版本不一致，请重新读取通知");
  return page;
}
export const PreviewView = z.object({ lifecycle: z.enum(["draft", "pending_review", "returned", "reviewed"]), preview: NotificationPreview, previewHash: hash, recipients: z.array(NotificationRecipient),
  excludedRecipients: z.array(NotificationExclusion).max(50).default([]),
  topic: MessageTopic, category: key, importance: z.enum(["normal", "important"]), validFrom: timestamp, validUntil: timestamp.nullable() }).strict();
export type PreviewView = z.infer<typeof PreviewView>;
/** 普通页面及T23/T30共用已固化材料核对；结构正确的其他通知/版本不能冒充当前审核预览。 */
export function parseNotificationPreviewView(notification: NotificationDraft, input: unknown): PreviewView {
  assertNotificationReviewLifecycle(notification);
  const value = PreviewView.parse(input), snapshot = ["draft", "pending_review", "returned"].includes(notification.state) ? notification.prepared
    : notification.state === "reviewed" ? notification.review : null;
  const expectedRevision = notification.state === "returned" ? notification.reviewReturn?.reviewRevision : notification.revision;
  if (!snapshot || snapshot.preview.draftId !== notification.id || snapshot.preview.enterpriseId !== notification.enterpriseId
    || snapshot.preview.revision !== expectedRevision)
    throw new Error("当前通知没有对应的固化预览，请重新读取原通知");
  const original = PreviewView.parse({ lifecycle: notification.state,
    preview: snapshot.preview, previewHash: snapshot.previewHash, recipients: snapshot.recipients,
    excludedRecipients: snapshot.excludedRecipients, topic: snapshot.source.topic, category: snapshot.source.category,
    importance: snapshot.source.importance, validFrom: snapshot.source.validFrom, validUntil: snapshot.source.validUntil });
  // 两份材料先由同一schema规范化键和默认值；接收人顺序也是原摘要的一部分，不排序或删改来迁就响应。
  if (JSON.stringify(value) !== JSON.stringify(original))
    throw new Error("审核预览与当前通知的原版本、正文或接收范围不一致，请重新读取");
  return value;
}
export const PublishingCatalog = z.object({ sources: z.array(z.object({ enterpriseId: id.nullable(), source: NotificationSource, label: key }).strict()).max(100),
  recipients: z.array(NotificationRecipient.extend({ label: key })).max(100),
  templates: z.array(z.object({ id: NotificationSelection.shape.templateId, label: key, revision }).strict()).max(4) }).strict();
export type PublishingCatalog = z.infer<typeof PublishingCatalog>;
/** 与原 multimodal_message_subscriptions 的 news 行共用修订；null表示全部分类，非空数组表示所选分类。 */
export const NewsSubscription = MessageSubscription.extend({ topic: z.literal("news"), categoryIds: z.array(id).min(1).max(30).nullable().default(null) });
export type NewsSubscription = z.infer<typeof NewsSubscription>;
export const NewsCategory = z.object({ id, label: key }).strict();
/** 公告分类及接收候选是普通只读准备；不能代替原通知草稿的固化预览、审核或批准。 */
export const NoticeCategoryQuery = z.object({ enterpriseId: id.optional() }).strict();
export const NoticeCategoryCatalog = z.object({ enterpriseId: id.nullable(), categories: z.array(NewsCategory).max(100) }).strict();
export type NoticeCategoryCatalog = z.infer<typeof NoticeCategoryCatalog>;
export const NoticeRecipientQuery = NoticeCategoryQuery.extend({ categoryId: id, offset: z.number().int().min(0).max(500).default(0),
  limit: z.number().int().min(1).max(100).default(50) });
export type NoticeRecipientQuery = z.infer<typeof NoticeRecipientQuery>;
export const NoticeRecipientPage = z.object({ enterpriseId: id.nullable(), categoryId: id, offset: z.number().int().min(0).max(500),
  limit: z.number().int().min(1).max(100), rows: z.array(NotificationRecipient.extend({ label: key })).max(100),
  total: z.number().int().min(0).max(500) }).strict();
export type NoticeRecipientPage = z.infer<typeof NoticeRecipientPage>;
export function parseNoticeRecipientPage(input: unknown, query: NoticeRecipientQuery): NoticeRecipientPage {
  const value = NoticeRecipientPage.parse(input);
  if (value.enterpriseId !== (query.enterpriseId ?? null) || value.categoryId !== query.categoryId || value.offset !== query.offset || value.limit !== query.limit
    || value.rows.length > value.limit || value.total < value.rows.length || value.rows.length > 0 && value.total < value.offset + value.rows.length
    || new Set(value.rows.map(row => JSON.stringify([row.userId, row.audience]))).size !== value.rows.length)
    throw new Error("公告接收候选与当前分类、主体或分页不一致，请重新读取");
  return value;
}
export const NewsSubscriptionView = z.object({ subscription: NewsSubscription.nullable(), categories: z.array(NewsCategory).max(100) }).strict();
/** 本人原偏好只读投影；不读分类名或内容，不由已存分类ID授予重新启用权限。 */
export const NewsSubscriptionControl = z.object({ subscription: NewsSubscription.nullable() }).strict();
export type NewsSubscriptionControl = z.infer<typeof NewsSubscriptionControl>;
export const SaveNewsSubscription = z.object({ operationId: id, expectedRevision: z.number().int().min(0), enabled: z.boolean(), categoryIds: z.array(id).min(1).max(30).nullable() }).strict();

export const ReportSubscriptionCriteria = z.object({ enterpriseId: id, kind: z.enum(["overview", "road", "rail", "water", "air", "transfer"]),
  period: z.enum(["daily", "weekly", "monthly"]), timeZone: z.literal("Asia/Shanghai"), templateId: z.literal("multimodal.previous-period.v1"),
  filter: ReportFilter, channel: z.literal("in_app") }).strict();
export type ReportSubscriptionCriteria = z.infer<typeof ReportSubscriptionCriteria>;
export const effectiveReportSubscriptionFilter = (criteria: ReportSubscriptionCriteria) =>
  ({ ...criteria.filter, ...(criteria.kind === "overview" ? {} : { mode: criteria.kind }) });
/** 比较实际报告范围；专类报告省略方式时仍按该类型查询。保留客户、线路和区域差异。 */
export function sameReportSubscriptionSelection(left: ReportSubscriptionCriteria, right: ReportSubscriptionCriteria) {
  const a = effectiveReportSubscriptionFilter(left), b = effectiveReportSubscriptionFilter(right);
  return left.enterpriseId === right.enterpriseId && left.kind === right.kind && left.period === right.period
    && left.timeZone === right.timeZone && left.templateId === right.templateId && left.channel === right.channel
    && a.customerId === b.customerId && a.routeId === b.routeId && a.mode === b.mode && a.region === b.region;
}
export const ReportSubscriptionCatalog = z.object({ enterprises: z.array(z.object({ enterpriseId: id, label: key,
  kinds: z.array(ReportSubscriptionCriteria.shape.kind).min(1).max(6) }).strict()).max(100) }).strict();
export type ReportSubscriptionCatalog = z.infer<typeof ReportSubscriptionCatalog>;
export const SaveReportSubscription = ReportSubscriptionCriteria.extend({ operationId: id, subscriptionId: id.optional(), expectedRevision: z.number().int().min(0) });
/** 原字段schema保留供既有shape消费者与历史读取；新增办理不能静默覆盖与报告类型冲突的筛选。 */
export function reportSubscriptionModeIssue(kind: ReportSubscriptionCriteria["kind"] | undefined, mode: ReportSubscriptionCriteria["filter"]["mode"]): string | null {
  return kind && kind !== "overview" && mode !== undefined && mode !== kind ? "运输方式必须与报告类型一致，请核对运输方式或重新选择报告类型。" : null;
}
export function parseReportSubscriptionCriteria(input: unknown): ReportSubscriptionCriteria {
  const value = ReportSubscriptionCriteria.parse(input), issue = reportSubscriptionModeIssue(value.kind, value.filter.mode);
  if (issue) throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ["filter", "mode"], message: issue }]);
  return value;
}
export function parseSaveReportSubscription(input: unknown) {
  const value = SaveReportSubscription.parse(input);
  const { operationId: _operation, subscriptionId: _subscription, expectedRevision: _revision, ...criteria } = value;
  parseReportSubscriptionCriteria(criteria);
  return value;
}
export const ReportJobBinding = z.object({ kind: z.literal("automation"), ruleId: key, revision }).strict();
export type ReportJobBinding = z.infer<typeof ReportJobBinding>;
export const ReportSubscription = z.object({ id, tenantId: key, userId: key, audience: CommunicationAudience, revision,
  criteria: ReportSubscriptionCriteria, state: z.enum(["draft", "active", "paused"]), job: ReportJobBinding.nullable(),
  operationId: id, createdAt: timestamp, updatedAt: timestamp }).strict();
export type ReportSubscription = z.infer<typeof ReportSubscription>;
export const ReportSubscriptionPage = z.object({ rows: z.array(ReportSubscription), total: z.number().int().min(0) }).strict();
/** 本人核对当前生成条件。失权时不返回报告范围、原作业标识或计划时刻。 */
export const ReportScheduleQuery = z.object({ currentRevision: revision }).strict();
const scheduleIdentity = ReportScheduleQuery.extend({ id, checkedAt: timestamp });
export const ReportScheduleCheck = z.discriminatedUnion("status", [
  scheduleIdentity.extend({ status: z.literal("scheduled"), nextScheduledFor: timestamp }),
  scheduleIdentity.extend({ status: z.enum(["draft", "paused", "permission_required", "not_connected", "rule_unverified",
    "rule_disabled", "tenant_paused", "no_next_time"]) })
]);
export type ReportScheduleCheck = z.infer<typeof ReportScheduleCheck>;
export const ReportVersionQuery = NotificationVersionQuery;
export const ReportVersionPage = ReportSubscriptionPage.extend({ id, currentRevision: revision, rows: z.array(ReportSubscription).max(100) });
export function parseReportVersionPage(subscription: ReportSubscription, input: unknown, query: z.infer<typeof ReportVersionQuery>) {
  const page = ReportVersionPage.parse(input);
  if (page.id !== subscription.id || page.currentRevision !== subscription.revision || query.currentRevision !== subscription.revision
    || page.total !== subscription.revision || page.rows.length !== Math.min(query.limit, Math.max(0, page.total - query.offset))
    || page.rows.some((row, i) => row.id !== subscription.id || row.tenantId !== subscription.tenantId || row.userId !== subscription.userId
      || row.audience !== subscription.audience || row.criteria.enterpriseId !== subscription.criteria.enterpriseId
      || row.revision !== subscription.revision - query.offset - i)) throw new Error("订阅历史与当前对象或修订不一致，请重新读取");
  return page;
}
export const ReportCalendarWindow = z.object({ from: timestamp, until: timestamp }).strict();
export type ReportCalendarWindow = z.infer<typeof ReportCalendarWindow>;
export const ReportCalendarQuery = ReportCalendarWindow.partial();
export function parseReportCalendarWindow(input: unknown) {
  const query = ReportCalendarQuery.parse(input);
  if (!query.from && !query.until) return;
  const range = ReportCalendarWindow.parse(query), span = Date.parse(range.until) - Date.parse(range.from);
  if (!(span > 0 && span <= 42 * 86_400_000))
    throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ["until"], message: "报告日历每次最多查询六周，结束时间须晚于起点" }]);
  return range;
}
/** 日期按计划截止归属。历史报告始终使用生成时的订阅条件。 */
export const ReportCalendarSlot = z.object({ cutoff: timestamp, due: z.boolean(),
  delivery: z.object({ reportId: id, subscriptionRevision: revision, criteria: ReportSubscriptionCriteria }).strict().nullable() }).strict();
export type ReportCalendarSlot = z.infer<typeof ReportCalendarSlot>;
/** 日历是本人当前可读的计划和原站内收据投影，不进入订阅版本或确认摘要。 */
export const ReportCalendarEntry = ReportSubscription.extend({
  nextScheduledFor: timestamp.nullable(),
  slots: z.array(ReportCalendarSlot).max(42).optional(),
  lastDelivery: z.object({ generatedAt: timestamp, cutoff: timestamp, subscriptionRevision: revision,
    reportId: id, state: z.literal("in_app_recorded") }).strict().nullable()
});
export type ReportCalendarEntry = z.infer<typeof ReportCalendarEntry>;
export const ReportCalendar = z.object({ rows: z.array(ReportCalendarEntry).max(1000), total: z.number().int().min(0).max(1000) }).strict();
/** 本人订阅控制只投影已存设置及暂停摘要；企业引用不授予报告权，不返回原筛选或业务正文。 */
export const ReportSubscriptionControl = ReportSubscription.pick({ id: true, tenantId: true, userId: true, audience: true, revision: true,
  state: true, operationId: true, updatedAt: true }).extend({ enterpriseId: ReportSubscriptionCriteria.shape.enterpriseId,
  kind: ReportSubscriptionCriteria.shape.kind, period: ReportSubscriptionCriteria.shape.period, previewHash: hash, hasRule: z.boolean() }).strict();
export type ReportSubscriptionControl = z.infer<typeof ReportSubscriptionControl>;
export const ReportSubscriptionControlPage = z.object({ rows: z.array(ReportSubscriptionControl).max(1000),
  total: z.number().int().min(0).max(1000) }).strict();
export type ReportSubscriptionControlPage = z.infer<typeof ReportSubscriptionControlPage>;
export function parseReportSubscriptionControlPage(input: unknown): ReportSubscriptionControlPage {
  const value = ReportSubscriptionControlPage.parse(input);
  if (value.total !== value.rows.length || new Set(value.rows.map(row => row.id)).size !== value.rows.length)
    throw new Error("本人订阅设置的原记录数量或标识不一致，请重新读取");
  return value;
}
export const ReportSubscriptionPreview = z.object({ subscription: ReportSubscription, previewHash: hash,
  channels: z.array(z.object({ id: NotificationChannel, status: z.enum(["available", "not_connected"]) }).strict()) }).strict();
export const ChangeReportSubscription = z.object({ operationId: id, expectedRevision: revision, previewHash: hash, action: z.enum(["confirm", "pause"]) }).strict();
export const ReportRun = z.object({ operationId: id, subscriptionId: id, subscriptionRevision: revision, jobId: key, ruleId: key, scheduledFor: timestamp }).strict();
export type ReportRun = z.infer<typeof ReportRun>;
/** 查询原已生成报告的投递结果；截止筛选不改变原报告期间，翻页固定已读订阅修订。 */
export const ReportDeliveryQuery = CommunicationQuery.pick({ offset: true, limit: true, from: true, until: true }).extend({
  subscriptionRevision: revision, limit: z.number().int().min(1).max(100).default(10)
}).strict();
export type ReportDeliveryQuery = z.infer<typeof ReportDeliveryQuery>;
export function parseReportDeliveryQuery(input: unknown): ReportDeliveryQuery {
  const value = ReportDeliveryQuery.parse(input);
  if (value.from && value.until && Date.parse(value.from) > Date.parse(value.until))
    throw new z.ZodError([{ code: z.ZodIssueCode.custom, path: ["until"], message: "报告截止筛选的起点不能晚于终点" }]);
  return value;
}
export const GeneratedReport = z.object({ source: NotificationSource.extend({ kind: z.literal("report") }), enterpriseId: id, query: ReportQuery,
  sourceVersion: key, title: z.string().min(1).max(160), summary: z.string().min(1).max(5000) }).strict();
export type GeneratedReport = z.infer<typeof GeneratedReport>;
/** 摘要属于原投递凭据，仅在展示时按原查询时区替换已核对的三个时间。 */
export function reportSummaryText({ summary, query }: GeneratedReport) {
  const format = new Intl.DateTimeFormat("zh-CN", { timeZone: query.timeZone, dateStyle: "short", timeStyle: "medium", hour12: false });
  for (const value of [query.from, query.until, query.cutoff]) summary = summary.replaceAll(value, format.format(new Date(value)));
  return summary;
}
export function reportFilterText(filter: ReportSubscription["criteria"]["filter"]) {
  const modes = { road: "公路", rail: "铁路", water: "水运", air: "航空", transfer: "中转" };
  return [filter.mode && `运输方式：${modes[filter.mode]}`, filter.customerId && `客户：${filter.customerId}`,
    filter.routeId && `线路：${filter.routeId}`, filter.region && `区域：${filter.region}`].filter(Boolean).join("；") || "全部获权范围";
}

export const PublishingReceipt = z.object({ operationId: id, tenantId: key, enterpriseId: id.nullable(), communications: z.object({
  kind: z.enum(["notification", "report_subscription", "news_subscription"]), id: key, revision, action: z.enum(["notification.saved", "notification.review.submitted", "notification.review.returned", "notification.reviewed", "notification.sent", "notification.withdrawn", "notification.deleted", "report.saved", "report.confirmed", "report.paused", "report.generated", "news.saved"]),
  actorAudience: CommunicationAudience, targets: z.array(z.object({ id, revision }).strict()).max(100),
  state: z.enum(["draft", "pending_review", "returned", "reviewed", "in_app_recorded", "withdrawn", "deleted", "active", "paused"]),
  eventId: key.nullable(), recipients: z.number().int().min(0).max(50), channel: NotificationChannel.nullable(),
  report: GeneratedReport.nullable(), sourceVersion: key.nullable()
}).strict() }).strict();
export type PublishingReceipt = z.infer<typeof PublishingReceipt>;
/** 原服务、仓储和业务消费者显式核收据自洽；OpenAPI沿原字段schema，跨字段业务约束不伪装成已登记的schema效果。 */
export function parsePublishingReceipt(input: unknown): PublishingReceipt {
  const receipt = PublishingReceipt.parse(input);
  const value = receipt.communications;
  const invalid = (message: string): never => { throw new Error(message); };
  const kind = value.action.startsWith("notification.") ? "notification" : value.action === "news.saved" ? "news_subscription" : "report_subscription";
  const state: string | readonly string[] = {
    "notification.review.submitted": "pending_review", "notification.review.returned": "returned",
    "notification.saved": "draft", "notification.reviewed": "reviewed", "notification.sent": "in_app_recorded",
    "notification.withdrawn": "withdrawn", "notification.deleted": "deleted", "report.saved": "draft",
    "report.confirmed": "active", "report.paused": "paused", "report.generated": "in_app_recorded", "news.saved": ["active", "paused"]
  }[value.action];
  // 收据自身须与原业务动作一致；这些字段校验不替代来源、本人权限、Native或原接收行核收。
  if (value.kind !== kind) invalid("原收据的业务类别与动作不一致");
  if (typeof state === "string" ? value.state !== state : !state.includes(value.state)) invalid("原收据的实际状态与动作不一致");
  if (kind === "news_subscription") {
    if (value.id !== "news" || receipt.enterpriseId !== null || value.targets.length !== 0
      || value.sourceVersion !== null && !hash.safeParse(value.sourceVersion).success) invalid("新闻订阅收据的原对象、范围或设置摘要不符");
  } else if (!id.safeParse(value.id).success) invalid("原发布或报告订阅对象标识不符");
  if (kind === "notification" && value.actorAudience !== "operator") invalid("通知发布收据不能替换为客户身份");
  if (kind === "report_subscription" && receipt.enterpriseId === null) invalid("报告订阅收据缺少原企业");
  const delivered = value.action === "notification.sent" || value.action === "report.generated";
  if (delivered) {
    if (!value.eventId || value.recipients < 1 || value.channel !== "in_app") invalid("站内记录收据缺少原事件、实际接收数或站内渠道");
    if (value.action === "report.generated" && (!value.report || value.report.enterpriseId !== receipt.enterpriseId || value.recipients !== 1
      || value.sourceVersion !== null && !hash.safeParse(value.sourceVersion).success))
      invalid("周期报告收据缺少同企业原报告、本人唯一接收记录或准确事件摘要");
    if (value.action === "notification.sent" && value.report !== null) invalid("通知投递收据不能替代周期报告生成结果");
  } else if (value.eventId !== null || value.recipients !== 0 || value.channel !== null || value.report !== null)
    invalid("尚未投递的原动作不能附带站内发送或报告生成结果");
  return receipt;
}
/** 仅列原报告生成及站内接收事实，不把订阅确认、当前配置或人工报告当作周期投递。 */
export type ReportDeliverySubscription = Pick<ReportSubscriptionControl, "id" | "tenantId" | "revision" | "audience"> & (
  Pick<ReportSubscriptionControl, "enterpriseId"> | { criteria: Pick<ReportSubscriptionCriteria, "enterpriseId" | "timeZone"> });
export function parseReportDeliveryReceipt(subscription: ReportDeliverySubscription, input: unknown): PublishingReceipt {
  const receipt = parsePublishingReceipt(input), value = receipt.communications, report = value.report;
  const { enterpriseId, timeZone } = "criteria" in subscription ? subscription.criteria
    : { enterpriseId: subscription.enterpriseId, timeZone: ReportSubscriptionCriteria.shape.timeZone.value };
  if (receipt.tenantId !== subscription.tenantId || receipt.enterpriseId !== enterpriseId
    || value.kind !== "report_subscription" || value.id !== subscription.id || value.actorAudience !== subscription.audience
    || value.action !== "report.generated" || value.revision > subscription.revision || !report
    || report.query.timeZone !== timeZone || report.query.comparison !== null
    || Date.parse(report.query.from) >= Date.parse(report.query.until) || Date.parse(report.query.cutoff) < Date.parse(report.query.until))
    throw new Error("原报告投递收据与本人订阅、修订或报告期间不一致");
  return receipt;
}
export const ReportDeliveryPage = z.object({ subscriptionId: id, subscriptionRevision: revision,
  rows: z.array(PublishingReceipt).max(100), total: z.number().int().min(0).max(1000) }).strict();
export type ReportDeliveryPage = z.infer<typeof ReportDeliveryPage>;
export function parseReportDeliveryPage(subscription: ReportDeliverySubscription, input: unknown, inputQuery: ReportDeliveryQuery): ReportDeliveryPage {
  const query = parseReportDeliveryQuery(inputQuery), value = ReportDeliveryPage.parse(input), rows = value.rows.map(row => parseReportDeliveryReceipt(subscription, row));
  if (value.subscriptionId !== subscription.id || value.subscriptionRevision !== subscription.revision || value.total < rows.length
    || query.subscriptionRevision !== value.subscriptionRevision || rows.length !== Math.min(query.limit, Math.max(value.total - query.offset, 0))
    || rows.some(row => query.from && Date.parse(row.communications.report!.query.cutoff) < Date.parse(query.from)
      || query.until && Date.parse(row.communications.report!.query.cutoff) > Date.parse(query.until))
    || new Set(rows.map(row => row.operationId)).size !== rows.length
    || new Set(rows.map(row => row.communications.eventId)).size !== rows.length
    || new Set(rows.map(row => JSON.stringify([row.communications.report!.query.from, row.communications.report!.query.until]))).size !== rows.length)
    throw new Error("原报告投递列表的对象、版本、数量或周期不一致，请重新读取订阅");
  return { ...value, rows };
}
export const PublishingReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: PublishingReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
/** 保存、审核通过及停止动作只核当时通知版本；当前更正或再发布不能替代原状态。 */
export function parseNotificationStateReceipt(notification: NotificationDraft, input: unknown): PublishingReceipt {
  const original = NotificationDraft.parse(notification), receipt = parsePublishingReceipt(input), value = receipt.communications;
  assertNotificationReviewLifecycle(original);
  if (!["notification.saved", "notification.reviewed", "notification.withdrawn", "notification.deleted"].includes(value.action)
    || receipt.tenantId !== original.tenantId || receipt.enterpriseId !== original.enterpriseId || value.kind !== "notification"
    || value.id !== original.id || value.revision !== original.revision || value.actorAudience !== "operator" || value.state !== original.state)
    throw new Error("原通知状态收据与不可变对象、版本或动作不一致");
  const snapshot = value.action === "notification.saved" ? original.prepared : value.action === "notification.reviewed" ? original.review : undefined;
  if (snapshot && (snapshot.preview.draftId !== original.id || snapshot.preview.enterpriseId !== original.enterpriseId
    || snapshot.preview.revision !== original.revision)
    || value.action === "notification.saved" && (!snapshot || value.sourceVersion !== snapshot.preview.sourceVersion)
    || value.action === "notification.reviewed" && (!original.review || original.review.reviewedBy !== original.updatedBy)
    || value.action === "notification.withdrawn" && (original.publication?.state !== "withdrawn" || original.publication.withdrawnAt !== original.updatedAt)
    || value.action === "notification.deleted" && (original.publication !== null || original.review !== null))
    throw new Error("原通知状态收据缺少对应草稿、审核或停止依据");
  return receipt;
}
/** 原审核申请／退回收据绑定当时不可变版本；当前状态不能替代历史操作事实。 */
export function parseNotificationReviewReceipt(notification: NotificationDraft, input: unknown): PublishingReceipt {
  assertNotificationReviewLifecycle(notification);
  const receipt = parsePublishingReceipt(input), value = receipt.communications;
  const submitted = value.action === "notification.review.submitted", returned = value.action === "notification.review.returned";
  const record = submitted ? notification.reviewRequest : returned ? notification.reviewReturn : undefined;
  if (!record || notification.state !== (submitted ? "pending_review" : "returned") || receipt.operationId !== record.operationId
    || receipt.tenantId !== notification.tenantId || receipt.enterpriseId !== notification.enterpriseId
    || value.kind !== "notification" || value.id !== notification.id || value.revision !== notification.revision
    || value.revision !== record.revision || value.actorAudience !== "operator"
    || value.sourceVersion !== notification.prepared?.preview.sourceVersion)
    throw new Error("原审核收据与通知的申请、退回或版本记录不一致");
  return receipt;
}
/** 前后台核对本人已读订阅的最近原操作；不把保存/确认/暂停收据当成报告已生成或消息已投递。 */
export function parseReportSubscriptionOriginalReceipt(subscription: ReportSubscription, input: unknown): z.infer<typeof PublishingReceiptLookup> {
  return subscriptionOriginalReceipt({ ...subscription, enterpriseId: subscription.criteria.enterpriseId }, input);
}
/** 控制页仅核原暂停事实；保存/确认收据仍随完整报告详情复核当前报告权。 */
export function parseReportSubscriptionPauseReceipt(subscription: ReportSubscriptionControl, input: unknown): z.infer<typeof PublishingReceiptLookup> {
  if (subscription.state !== "paused") throw new Error("该订阅尚无当前暂停结果");
  return subscriptionOriginalReceipt(subscription, input);
}
function subscriptionOriginalReceipt(subscription: Pick<ReportSubscriptionControl, "id" | "tenantId" | "enterpriseId" | "operationId" | "revision" | "audience" | "state">,
  input: unknown): z.infer<typeof PublishingReceiptLookup> {
  const result = PublishingReceiptLookup.parse(input);
  if (result.status !== "recorded") return result;
  const receipt = parsePublishingReceipt(result.receipt), value = receipt.communications;
  const action = subscription.state === "draft" ? "report.saved" : subscription.state === "active" ? "report.confirmed" : "report.paused";
  if (receipt.operationId !== subscription.operationId || receipt.tenantId !== subscription.tenantId || receipt.enterpriseId !== subscription.enterpriseId
    || value.kind !== "report_subscription" || value.id !== subscription.id || value.revision !== subscription.revision
    || value.actorAudience !== subscription.audience || value.action !== action || value.state !== subscription.state)
    throw new Error("原操作收据与当前订阅版本不一致，请重新读取订阅");
  return { status: "recorded", receipt };
}
function parsePublicationReceiptReference(notification: Pick<NotificationControl, "id" | "tenantId" | "enterpriseId" | "revision" | "publication">,
  input: unknown): z.infer<typeof PublishingReceiptLookup> {
  const publication = notification.publication;
  if (!publication) throw new Error("该通知尚无原投递记录");
  const result = PublishingReceiptLookup.parse(input);
  if (result.status !== "recorded") return result;
  const receipt = parsePublishingReceipt(result.receipt), value = receipt.communications;
  if (receipt.operationId !== publication.operationId || receipt.tenantId !== notification.tenantId || receipt.enterpriseId !== notification.enterpriseId
    || value.kind !== "notification" || value.id !== notification.id || value.revision !== publication.revision
    || value.actorAudience !== "operator" || value.action !== "notification.sent" || value.state !== "in_app_recorded"
    || value.channel !== "in_app" || !value.sourceVersion || notification.revision < publication.revision)
    throw new Error("原投递收据与通知的发布版本不一致，请重新读取通知");
  return { status: "recorded", receipt };
}
/** 原状态只绑定收据定位，正文和名单不从这里恢复。 */
export function parseNotificationPublicationControlReceipt(notification: NotificationControl, input: unknown): z.infer<typeof PublishingReceiptLookup> {
  return parsePublicationReceiptReference(parseNotificationControl(notification), input);
}
/** 核对已读完整通知的原投递收据，另核该发布版的预览与原人数。 */
export function parseNotificationPublicationReceipt(notification: NotificationDraft, input: unknown): z.infer<typeof PublishingReceiptLookup> {
  const result = parsePublicationReceiptReference(notification, input), publication = notification.publication;
  if (result.status !== "recorded" || !publication) return result;
  const value = result.receipt.communications, preview = publication.review.preview;
  if (value.sourceVersion !== preview.sourceVersion || value.recipients !== publication.review.recipients.length
    || preview.draftId !== notification.id || preview.enterpriseId !== notification.enterpriseId || preview.revision + 1 !== publication.revision
    || preview.channel !== "in_app" || preview.channelStatus !== "available")
    throw new Error("原投递收据与通知的发布版本不一致，请重新读取通知");
  return result;
}
export const PublishingEvent = z.object({ tenantId: key, enterpriseId: id.nullable(), operationId: id,
  type: z.enum(["notification_published", "notification_withdrawn", "report_ready"]),
  record: z.object({ kind: z.enum(["notification", "report_subscription"]), id, revision, state: key }).strict(), occurredAt: timestamp }).strict();
export type PublishingEvent = z.infer<typeof PublishingEvent>;
export const PublishedMessage = z.object({ state: z.enum(["available", "withdrawn", "expired"]), title: z.string().max(160), text: z.string().max(5000).nullable(),
  topic: MessageTopic, category: key, importance: z.enum(["normal", "important"]), source: NotificationSource.nullable(), corrected: z.boolean() }).strict();
export type PublishedMessage = z.infer<typeof PublishedMessage>;
