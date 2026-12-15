/** 发布及周期报告是原消息域的业务扩展；正文只来自人工公告或当前获权来源，结果仍存原 communications_result。 */
import { z } from "zod";
import { CommunicationAudience, CommunicationQuery, MessageSubscription, MessageTopic } from "../contracts";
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
export const NotificationContent = z.object({ title: z.string().trim().min(1).max(160), text: z.string().trim().min(1).max(5000),
  importance: z.enum(["normal", "important"]), validFrom: timestamp, validUntil: timestamp.nullable() }).strict()
  .refine(value => value.validUntil === null || value.validUntil > value.validFrom, "结束时间须晚于开始时间");
export const NotificationSelection = z.object({ enterpriseId: id.nullable(), source: NotificationSource.nullable(),
  recipientIds: z.array(key).min(1).max(50), templateId: z.enum(["multimodal.business-update", "multimodal.news", "multimodal.notice", "multimodal.report-ready"]),
  channel: NotificationChannel, intent: z.string().trim().min(1).max(2000), content: NotificationContent.nullable() }).strict();
export type NotificationSelection = z.infer<typeof NotificationSelection>;
export const SaveNotificationDraft = NotificationSelection.extend({ operationId: id, draftId: id.optional(), expectedRevision: z.number().int().min(0), correction: z.string().trim().min(1).max(1000).nullable() });
export const ReviewNotification = z.object({ operationId: id, expectedRevision: revision, previewHash: hash }).strict();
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
  recipients: z.array(NotificationRecipient).min(1).max(50), reviewedBy: key, reviewedAt: timestamp }).strict();
export type NotificationReview = z.infer<typeof NotificationReview>;
export const NotificationPublication = z.object({ operationId: id, revision, review: NotificationReview,
  state: z.enum(["published", "withdrawn"]), publishedAt: timestamp, withdrawnAt: timestamp.nullable(), reason: z.string().max(1000).nullable() }).strict();
export const NotificationDraft = z.object({ id, tenantId: key, enterpriseId: id.nullable(), revision,
  state: z.enum(["draft", "reviewed", "published", "withdrawn", "deleted"]), selection: NotificationSelection,
  correction: z.string().max(1000).nullable(), prepared: NotificationReview.omit({ reviewedBy: true, reviewedAt: true }).nullable(),
  review: NotificationReview.nullable(), publication: NotificationPublication.nullable(),
  createdBy: key, createdAt: timestamp, updatedBy: key, updatedAt: timestamp }).strict();
export type NotificationDraft = z.infer<typeof NotificationDraft>;
export const NotificationQuery = CommunicationQuery.extend({ enterpriseId: id.optional(), state: NotificationDraft.shape.state.optional() });
export type NotificationQuery = z.infer<typeof NotificationQuery>;
export const NotificationPage = z.object({ rows: z.array(NotificationDraft), total: z.number().int().min(0) }).strict();
export const PreviewView = z.object({ lifecycle: z.enum(["draft", "reviewed"]), preview: NotificationPreview, previewHash: hash, recipients: z.array(NotificationRecipient),
  topic: MessageTopic, category: key, importance: z.enum(["normal", "important"]), validFrom: timestamp, validUntil: timestamp.nullable() }).strict();
export const PublishingCatalog = z.object({ sources: z.array(z.object({ enterpriseId: id.nullable(), source: NotificationSource, label: key }).strict()).max(100),
  recipients: z.array(NotificationRecipient.extend({ label: key })).max(100),
  templates: z.array(z.object({ id: NotificationSelection.shape.templateId, label: key, revision }).strict()).max(4) }).strict();
export type PublishingCatalog = z.infer<typeof PublishingCatalog>;
/** 与原 multimodal_message_subscriptions 的 news 行共用修订；null表示全部分类，非空数组表示所选分类。 */
export const NewsSubscription = MessageSubscription.extend({ topic: z.literal("news"), categoryIds: z.array(id).min(1).max(30).nullable().default(null) });
export type NewsSubscription = z.infer<typeof NewsSubscription>;
export const NewsCategory = z.object({ id, label: key }).strict();
export const NewsSubscriptionView = z.object({ subscription: NewsSubscription.nullable(), categories: z.array(NewsCategory).max(100) }).strict();
export const SaveNewsSubscription = z.object({ operationId: id, expectedRevision: z.number().int().min(0), enabled: z.boolean(), categoryIds: z.array(id).min(1).max(30).nullable() }).strict();

export const ReportSubscriptionCriteria = z.object({ enterpriseId: id, kind: z.enum(["overview", "road", "rail", "water", "air", "transfer"]),
  period: z.enum(["daily", "weekly", "monthly"]), timeZone: z.literal("Asia/Shanghai"), templateId: z.literal("multimodal.previous-period.v1"),
  filter: ReportFilter, channel: z.literal("in_app") }).strict();
export type ReportSubscriptionCriteria = z.infer<typeof ReportSubscriptionCriteria>;
export const ReportSubscriptionCatalog = z.object({ enterprises: z.array(z.object({ enterpriseId: id, label: key,
  kinds: z.array(ReportSubscriptionCriteria.shape.kind).min(1).max(6) }).strict()).max(100) }).strict();
export type ReportSubscriptionCatalog = z.infer<typeof ReportSubscriptionCatalog>;
export const SaveReportSubscription = ReportSubscriptionCriteria.extend({ operationId: id, subscriptionId: id.optional(), expectedRevision: z.number().int().min(0) });
export const ReportJobBinding = z.object({ kind: z.literal("automation"), ruleId: key, revision }).strict();
export type ReportJobBinding = z.infer<typeof ReportJobBinding>;
export const ReportSubscription = z.object({ id, tenantId: key, userId: key, audience: CommunicationAudience, revision,
  criteria: ReportSubscriptionCriteria, state: z.enum(["draft", "active", "paused"]), job: ReportJobBinding.nullable(),
  operationId: id, createdAt: timestamp, updatedAt: timestamp }).strict();
export type ReportSubscription = z.infer<typeof ReportSubscription>;
export const ReportSubscriptionPage = z.object({ rows: z.array(ReportSubscription), total: z.number().int().min(0) }).strict();
export const ReportSubscriptionPreview = z.object({ subscription: ReportSubscription, previewHash: hash,
  channels: z.array(z.object({ id: NotificationChannel, status: z.enum(["available", "not_connected"]) }).strict()) }).strict();
export const ChangeReportSubscription = z.object({ operationId: id, expectedRevision: revision, previewHash: hash, action: z.enum(["confirm", "pause"]) }).strict();
export const ReportRun = z.object({ operationId: id, subscriptionId: id, subscriptionRevision: revision, jobId: key, ruleId: key, scheduledFor: timestamp }).strict();
export type ReportRun = z.infer<typeof ReportRun>;
export const GeneratedReport = z.object({ source: NotificationSource.extend({ kind: z.literal("report") }), enterpriseId: id, query: ReportQuery,
  sourceVersion: key, title: z.string().min(1).max(160), summary: z.string().min(1).max(5000) }).strict();
export type GeneratedReport = z.infer<typeof GeneratedReport>;

export const PublishingReceipt = z.object({ operationId: id, tenantId: key, enterpriseId: id.nullable(), communications: z.object({
  kind: z.enum(["notification", "report_subscription", "news_subscription"]), id: key, revision, action: z.enum(["notification.saved", "notification.reviewed", "notification.sent", "notification.withdrawn", "notification.deleted", "report.saved", "report.confirmed", "report.paused", "report.generated", "news.saved"]),
  actorAudience: CommunicationAudience, targets: z.array(z.object({ id, revision }).strict()).max(100),
  state: z.enum(["draft", "reviewed", "in_app_recorded", "withdrawn", "deleted", "active", "paused"]),
  eventId: key.nullable(), recipients: z.number().int().min(0).max(50), channel: NotificationChannel.nullable(),
  report: GeneratedReport.nullable(), sourceVersion: key.nullable()
}).strict() }).strict();
export type PublishingReceipt = z.infer<typeof PublishingReceipt>;
export const PublishingReceiptLookup = z.discriminatedUnion("status", [z.object({ status: z.literal("recorded"), receipt: PublishingReceipt }).strict(), z.object({ status: z.literal("unavailable") }).strict()]);
export const PublishingEvent = z.object({ tenantId: key, enterpriseId: id.nullable(), operationId: id,
  type: z.enum(["notification_published", "notification_withdrawn", "report_ready"]),
  record: z.object({ kind: z.enum(["notification", "report_subscription"]), id, revision, state: key }).strict(), occurredAt: timestamp }).strict();
export type PublishingEvent = z.infer<typeof PublishingEvent>;
export const PublishedMessage = z.object({ state: z.enum(["available", "withdrawn", "expired"]), title: z.string().max(160), text: z.string().max(5000).nullable(),
  topic: MessageTopic, category: key, importance: z.enum(["normal", "important"]), source: NotificationSource.nullable(), corrected: z.boolean() }).strict();
export type PublishedMessage = z.infer<typeof PublishedMessage>;
