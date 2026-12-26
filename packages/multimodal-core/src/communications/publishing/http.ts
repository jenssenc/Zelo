/** 原Guard注册的固定普通业务路由；无C05批准入口、任意URL或作业执行入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ReportCalendarQuery, ReportScheduleCheck, ReportScheduleQuery, ReportVersionPage, ReportVersionQuery } from "./contracts";
import { ChangeReportSubscription, NotificationDraft, NotificationControl, NotificationControlPage, NotificationControlQuery, NotificationPage, NotificationQuery, NotificationVersionPage, NotificationVersionQuery, NoticeCategoryCatalog, NoticeCategoryQuery, NoticeRecipientPage, NoticeRecipientQuery, PreviewView, PublishingCatalog, PublishingReceipt,
  PublishingReceiptLookup, ReportCalendar, ReportDeliveryQuery, ReportDeliveryPage, ReportSubscriptionPage, ReportSubscriptionControl, ReportSubscriptionControlPage, ReportSubscriptionPreview, ReportSubscriptionCatalog, NewsSubscriptionControl, NewsSubscriptionView, SaveNewsSubscription,
  ReviewNotification, SaveNotificationDraft, SaveReportSubscription, SendNotification, WithdrawNotification } from "./contracts";
import type { MultimodalPublishingService } from "./service";
const business = { purpose: "business", startsNewBusiness: false } as const;
const record = z.object({ recordId: z.string().uuid() }).strict();
export const MULTIMODAL_PUBLISHING_HTTP = {
  notificationCatalog: { ...business, method: "GET", path: "notification-catalog", permission: "notifications:manage", summary: "读取当前来源、模板与有限接收候选", query: z.object({ enterpriseId: z.string().uuid().optional() }).strict(), response: PublishingCatalog },
  notificationCategories: { ...business, method: "GET", path: "notification-categories", permission: "notifications:manage", summary: "读取人工公告当前可选分类，不创建审核预览", query: NoticeCategoryQuery, response: NoticeCategoryCatalog },
  notificationRecipients: { ...business, method: "GET", path: "notification-recipients", permission: "notifications:manage", summary: "按当前公告分类、订阅及原身份分页读取有限接收候选", query: NoticeRecipientQuery, response: NoticeRecipientPage },
  notifications: { ...business, method: "GET", path: "notification-pages", permission: "notifications:read", summary: "读取获权通知发布版本", query: NotificationQuery, response: NotificationPage },
  notification: { ...business, method: "GET", path: "notifications/:recordId", permission: "notifications:read", summary: "读取通知草稿和原发布版本", params: record, response: NotificationDraft },
  notificationControls: { ...business, method: "GET", path: "notification-controls", permission: "notifications:read", summary: "读取当前获权发布者的原通知状态，不读取受限正文或受众", query: NotificationControlQuery, response: NotificationControlPage },
  notificationControl: { ...business, method: "GET", path: "notification-controls/:recordId", permission: "notifications:read", summary: "读取原通知修订和发布引用，供原撤回动作办理", params: record, response: NotificationControl },
  notificationVersions: { ...business, method: "GET", path: "notifications/:recordId/versions", permission: "notifications:read", summary: "按已读当前修订回查原通知审核、发布及撤回版本", params: record, query: NotificationVersionQuery, response: NotificationVersionPage },
  notificationSave: { ...business, method: "POST", path: "notification-drafts", permission: "notifications:manage", startsNewBusiness: true, summary: "保存有界通知草稿，不发送", body: SaveNotificationDraft, response: PublishingReceipt },
  notificationPreview: { ...business, method: "GET", path: "notifications/:recordId/preview", permission: "notifications:read", summary: "复核来源、订阅、受众及模板的当前预览", params: record, response: PreviewView },
  notificationReview: { ...business, method: "POST", path: "notifications/:recordId/review", permission: "notifications:publish", summary: "审核并固化通知预览版本", params: record, body: ReviewNotification, response: PublishingReceipt },
  notificationSend: { ...business, method: "POST", path: "notifications/send", permission: "notifications:publish", startsNewBusiness: true, summary: "人工确认投递已审核通知到原站内收件箱", body: SendNotification, response: PublishingReceipt },
  notificationWithdraw: { ...business, method: "POST", path: "notifications/:recordId/withdraw", permission: "notifications:publish", summary: "撤回有效内容或删除未投递草稿，保留原证据", params: record, body: WithdrawNotification, response: PublishingReceipt },
  reportSubscriptions: { ...business, method: "GET", path: "report-subscriptions", permission: "messages:read", summary: "读取本人获权周期报告订阅", response: ReportSubscriptionPage },
  reportCalendar: { ...business, method: "GET", path: "report-subscription-calendar", permission: "messages:read", summary: "核对本人报告计划、按期投递和最近生成时间", query: ReportCalendarQuery, response: ReportCalendar },
  reportScheduleCheck: { ...business, method: "GET", path: "report-subscription-controls/:recordId/schedule", permission: "messages:read", summary: "核对本人当前报告计划与未生效原因", params: record, query: ReportScheduleQuery, response: ReportScheduleCheck },
  reportVersions: { ...business, method: "GET", path: "report-subscriptions/:recordId/versions", permission: "messages:read", summary: "按已读版本回查本人订阅历次设置和原确认", params: record, query: ReportVersionQuery, response: ReportVersionPage },
  reportSubscriptionControls: { ...business, method: "GET", path: "report-subscription-controls", permission: "messages:read", summary: "读取本人已存订阅设置，不读取报告正文或原筛选", response: ReportSubscriptionControlPage },
  reportSubscriptionControl: { ...business, method: "GET", path: "report-subscription-controls/:recordId", permission: "messages:read", summary: "读取本人订阅状态及原暂停摘要，不授予报告权", params: record, response: ReportSubscriptionControl },
  reportSubscriptionCatalog: { ...business, method: "GET", path: "report-subscription-catalog", permission: "messages:read", summary: "读取本人获权报告企业与类型", response: ReportSubscriptionCatalog },
  newsSubscription: { ...business, method: "GET", path: "news-subscription", permission: "messages:read", summary: "读取原新闻订阅与当前分类", response: NewsSubscriptionView },
  newsSubscriptionControl: { ...business, method: "GET", path: "news-subscription-control", permission: "messages:read", summary: "只读本人原新闻偏好，供分类来源失效后停用", response: NewsSubscriptionControl },
  newsSubscriptionSave: { ...business, method: "POST", path: "news-subscription", permission: "messages:manage", summary: "保存本人分类偏好到原news订阅", body: SaveNewsSubscription, response: PublishingReceipt },
  reportSubscription: { ...business, method: "GET", path: "report-subscriptions/:recordId", permission: "messages:read", summary: "读取本人报告范围与确认预览", params: record, response: ReportSubscriptionPreview },
  reportDeliveries: { ...business, method: "GET", path: "report-subscriptions/:recordId/deliveries", permission: "messages:read", summary: "按已读订阅修订及原截止查询本人可读报告的实际站内投递结果", params: record, query: ReportDeliveryQuery, response: ReportDeliveryPage },
  reportSubscriptionSave: { ...business, method: "POST", path: "report-subscription-drafts", permission: "messages:manage", startsNewBusiness: true, summary: "保存本人报告订阅草稿", body: SaveReportSubscription, response: PublishingReceipt },
  reportSubscriptionChange: { ...business, method: "POST", path: "report-subscriptions/:recordId/actions", permission: "messages:manage", summary: "确认或暂停原周期报告作业", params: record, body: ChangeReportSubscription, response: PublishingReceipt },
  publishingOperation: { purpose: "original_receipt", startsNewBusiness: false, method: "GET", path: "publishing-operations/:recordId", permission: "messages:read", summary: "按原操作读取发布或订阅结果，不重发", params: record, response: PublishingReceiptLookup }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const result = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit", "currentRevision", "subscriptionRevision"]) if (typeof result[key] === "string" && /^\d+$/.test(result[key] as string)) result[key] = Number(result[key]);
  return result;
}
export function createPublishingHttpHandlers(service: MultimodalPublishingService) {
  const id = (params: unknown) => record.parse(params).recordId;
  return {
    notificationCatalog: (principal: CorePrincipal, query: unknown) => service.catalog(principal, MULTIMODAL_PUBLISHING_HTTP.notificationCatalog.query.parse(query).enterpriseId ?? null),
    notificationCategories: (principal: CorePrincipal, query: unknown) => service.noticeCategories(principal, query),
    notificationRecipients: (principal: CorePrincipal, query: unknown) => service.readNoticeRecipients(principal, paging(query)),
    notifications: (principal: CorePrincipal, query: unknown) => service.notifications(principal, paging(query)),
    notification: (principal: CorePrincipal, params: unknown) => service.notification(principal, id(params)),
    notificationControls: (principal: CorePrincipal, query: unknown) => service.notificationControls(principal, paging(query)),
    notificationControl: (principal: CorePrincipal, params: unknown) => service.notificationControl(principal, id(params)),
    notificationVersions: (principal: CorePrincipal, params: unknown, query: unknown) => service.notificationVersions(principal, id(params), paging(query)),
    notificationSave: (principal: CorePrincipal, input: unknown) => service.saveNotificationDraft(principal, input),
    notificationPreview: (principal: CorePrincipal, params: unknown) => service.readNotificationPreview(principal, id(params)),
    notificationReview: (principal: CorePrincipal, params: unknown, input: unknown) => service.reviewNotification(principal, id(params), input),
    notificationSend: (principal: CorePrincipal, input: unknown) => service.sendNotificationManually(principal, input),
    notificationWithdraw: (principal: CorePrincipal, params: unknown, input: unknown) => service.withdrawNotification(principal, id(params), input),
    reportSubscriptions: (principal: CorePrincipal) => service.reportSubscriptions(principal),
    reportCalendar: (principal: CorePrincipal, query?: unknown) => service.reportCalendar(principal, query),
    reportScheduleCheck: (principal: CorePrincipal, params: unknown, query: unknown) => service.reportScheduleCheck(principal, id(params), paging(query)),
    reportVersions: (principal: CorePrincipal, params: unknown, query: unknown) => service.reportVersions(principal, id(params), paging(query)),
    reportSubscriptionControls: (principal: CorePrincipal) => service.reportSubscriptionControls(principal),
    reportSubscriptionControl: (principal: CorePrincipal, params: unknown) => service.reportSubscriptionControl(principal, id(params)),
    reportSubscriptionCatalog: (principal: CorePrincipal) => service.reportSubscriptionCatalog(principal),
    newsSubscription: (principal: CorePrincipal) => service.newsSubscription(principal),
    newsSubscriptionControl: (principal: CorePrincipal) => service.newsSubscriptionControl(principal),
    newsSubscriptionSave: (principal: CorePrincipal, input: unknown) => service.saveNewsSubscription(principal, input),
    reportSubscription: (principal: CorePrincipal, params: unknown) => service.reportSubscription(principal, id(params)),
    reportDeliveries: (principal: CorePrincipal, params: unknown, query: unknown) => service.reportDeliveries(principal, id(params), paging(query)),
    reportSubscriptionSave: (principal: CorePrincipal, input: unknown) => service.saveReportSubscription(principal, input),
    reportSubscriptionChange: (principal: CorePrincipal, params: unknown, input: unknown) => service.changeReportSubscription(principal, id(params), input),
    publishingOperation: (principal: CorePrincipal, params: unknown) => service.originalReceipt(principal, id(params))
  };
}
/** 这些是相同服务的client路由别名；宿主必须按targetAudience=client经原Guard注册，不把operator路径直接开放。 */
export const MULTIMODAL_PUBLISHING_CLIENT_HTTP = {
  reportSubscriptions: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscriptions, path: "my/messages/report-subscriptions", targetAudience: "client" },
  reportSubscriptionCatalog: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscriptionCatalog, path: "my/messages/report-subscription-catalog", targetAudience: "client" },
  reportSubscription: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscription, path: "my/messages/report-subscriptions/:recordId", targetAudience: "client" },
  reportSubscriptionSave: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscriptionSave, path: "my/messages/report-subscription-drafts", targetAudience: "client" },
  reportSubscriptionChange: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscriptionChange, path: "my/messages/report-subscriptions/:recordId/actions", targetAudience: "client" },
  newsSubscription: { ...MULTIMODAL_PUBLISHING_HTTP.newsSubscription, path: "my/messages/news-subscription", targetAudience: "client" },
  newsSubscriptionSave: { ...MULTIMODAL_PUBLISHING_HTTP.newsSubscriptionSave, path: "my/messages/news-subscription", targetAudience: "client" },
  publishingOperation: { ...MULTIMODAL_PUBLISHING_HTTP.publishingOperation, path: "my/messages/publishing-operations/:recordId", targetAudience: "client" }
} as const;
/** 新控制别名须由中心显式合并Guard/Nest；不扩大既有客户静态允许表。 */
export const MULTIMODAL_PUBLISHING_CLIENT_CONTROL_HTTP = {
  reportSubscriptionControls: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscriptionControls, path: "my/messages/report-subscription-controls", targetAudience: "client" },
  reportSubscriptionControl: { ...MULTIMODAL_PUBLISHING_HTTP.reportSubscriptionControl, path: "my/messages/report-subscription-controls/:recordId", targetAudience: "client" }
} as const;
export function createPublishingClientControlHttpHandlers(service: MultimodalPublishingService) {
  const handlers = createPublishingHttpHandlers(service);
  const client = (principal: CorePrincipal) => { if (principal.audience !== "client") throw new Error("客户订阅控制入口拒绝非client身份"); return principal; };
  return {
    reportSubscriptionControls: (principal: CorePrincipal) => handlers.reportSubscriptionControls(client(principal)),
    reportSubscriptionControl: (principal: CorePrincipal, params: unknown) => handlers.reportSubscriptionControl(client(principal), params)
  };
}
/** 本人报告投递只读别名须由中心显式合入原client允许表；不开放作业执行或operator读取。 */
export const MULTIMODAL_PUBLISHING_CLIENT_DELIVERY_HTTP = {
  reportDeliveries: { ...MULTIMODAL_PUBLISHING_HTTP.reportDeliveries, path: "my/messages/report-subscriptions/:recordId/deliveries", targetAudience: "client" }
} as const;
export function createPublishingClientDeliveryHttpHandlers(service: MultimodalPublishingService) {
  const handlers = createPublishingHttpHandlers(service);
  return { reportDeliveries(principal: CorePrincipal, params: unknown, query: unknown) {
    if (principal.audience !== "client") throw new Error("客户报告投递入口拒绝非client身份");
    return handlers.reportDeliveries(principal, params, query);
  } };
}
/** 本人原新闻设置的只读别名独立登记，原订阅POST及客户八份映射保持原入口。 */
export const MULTIMODAL_PUBLISHING_CLIENT_NEWS_CONTROL_HTTP = {
  newsSubscriptionControl: { ...MULTIMODAL_PUBLISHING_HTTP.newsSubscriptionControl, path: "my/messages/news-subscription-control", targetAudience: "client" }
} as const;
export function createPublishingClientNewsControlHttpHandlers(service: MultimodalPublishingService) {
  const handlers = createPublishingHttpHandlers(service);
  return { newsSubscriptionControl(principal: CorePrincipal) {
    if (principal.audience !== "client") throw new Error("客户新闻设置入口拒绝非client身份");
    return handlers.newsSubscriptionControl(principal);
  } };
}
export function createPublishingClientHttpHandlers(service: MultimodalPublishingService) {
  const handlers = createPublishingHttpHandlers(service);
  const client = (principal: CorePrincipal) => { if (principal.audience !== "client") throw new Error("客户发布订阅入口拒绝非client身份"); return principal; };
  return {
    reportSubscriptions: (principal: CorePrincipal) => handlers.reportSubscriptions(client(principal)),
    reportSubscriptionCatalog: (principal: CorePrincipal) => handlers.reportSubscriptionCatalog(client(principal)),
    reportSubscription: (principal: CorePrincipal, params: unknown) => handlers.reportSubscription(client(principal), params),
    reportSubscriptionSave: (principal: CorePrincipal, input: unknown) => handlers.reportSubscriptionSave(client(principal), input),
    reportSubscriptionChange: (principal: CorePrincipal, params: unknown, input: unknown) => handlers.reportSubscriptionChange(client(principal), params, input),
    newsSubscription: (principal: CorePrincipal) => handlers.newsSubscription(client(principal)),
    newsSubscriptionSave: (principal: CorePrincipal, input: unknown) => handlers.newsSubscriptionSave(client(principal), input),
    publishingOperation: (principal: CorePrincipal, params: unknown) => handlers.publishingOperation(client(principal), params)
  };
}
