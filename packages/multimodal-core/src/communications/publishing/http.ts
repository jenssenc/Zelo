/** 原Guard注册的固定普通业务路由；无C05批准入口、任意URL或作业执行入口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ChangeReportSubscription, NotificationDraft, NotificationPage, NotificationQuery, PreviewView, PublishingCatalog, PublishingReceipt,
  PublishingReceiptLookup, ReportSubscriptionPage, ReportSubscriptionPreview, ReportSubscriptionCatalog, NewsSubscriptionView, SaveNewsSubscription,
  ReviewNotification, SaveNotificationDraft, SaveReportSubscription, SendNotification, WithdrawNotification } from "./contracts";
import type { MultimodalPublishingService } from "./service";
const business = { purpose: "business", startsNewBusiness: false } as const;
const record = z.object({ recordId: z.string().uuid() }).strict();
export const MULTIMODAL_PUBLISHING_HTTP = {
  notificationCatalog: { ...business, method: "GET", path: "notification-catalog", permission: "notifications:manage", summary: "读取当前来源、模板与有限接收候选", query: z.object({ enterpriseId: z.string().uuid().optional() }).strict(), response: PublishingCatalog },
  notifications: { ...business, method: "GET", path: "notification-pages", permission: "notifications:read", summary: "读取获权通知发布版本", query: NotificationQuery, response: NotificationPage },
  notification: { ...business, method: "GET", path: "notifications/:recordId", permission: "notifications:read", summary: "读取通知草稿和原发布版本", params: record, response: NotificationDraft },
  notificationSave: { ...business, method: "POST", path: "notification-drafts", permission: "notifications:manage", startsNewBusiness: true, summary: "保存有界通知草稿，不发送", body: SaveNotificationDraft, response: PublishingReceipt },
  notificationPreview: { ...business, method: "GET", path: "notifications/:recordId/preview", permission: "notifications:read", summary: "复核来源、订阅、受众及模板的当前预览", params: record, response: PreviewView },
  notificationReview: { ...business, method: "POST", path: "notifications/:recordId/review", permission: "notifications:publish", summary: "审核并固化通知预览版本", params: record, body: ReviewNotification, response: PublishingReceipt },
  notificationSend: { ...business, method: "POST", path: "notifications/send", permission: "notifications:publish", startsNewBusiness: true, summary: "人工确认投递已审核通知到原站内收件箱", body: SendNotification, response: PublishingReceipt },
  notificationWithdraw: { ...business, method: "POST", path: "notifications/:recordId/withdraw", permission: "notifications:publish", summary: "撤回有效内容或删除未投递草稿，保留原证据", params: record, body: WithdrawNotification, response: PublishingReceipt },
  reportSubscriptions: { ...business, method: "GET", path: "report-subscriptions", permission: "messages:read", summary: "读取本人获权周期报告订阅", response: ReportSubscriptionPage },
  reportSubscriptionCatalog: { ...business, method: "GET", path: "report-subscription-catalog", permission: "messages:read", summary: "读取本人获权报告企业与类型", response: ReportSubscriptionCatalog },
  newsSubscription: { ...business, method: "GET", path: "news-subscription", permission: "messages:read", summary: "读取原新闻订阅与当前分类", response: NewsSubscriptionView },
  newsSubscriptionSave: { ...business, method: "POST", path: "news-subscription", permission: "messages:manage", summary: "保存本人分类偏好到原news订阅", body: SaveNewsSubscription, response: PublishingReceipt },
  reportSubscription: { ...business, method: "GET", path: "report-subscriptions/:recordId", permission: "messages:read", summary: "读取本人报告范围与确认预览", params: record, response: ReportSubscriptionPreview },
  reportSubscriptionSave: { ...business, method: "POST", path: "report-subscription-drafts", permission: "messages:manage", startsNewBusiness: true, summary: "保存本人报告订阅草稿", body: SaveReportSubscription, response: PublishingReceipt },
  reportSubscriptionChange: { ...business, method: "POST", path: "report-subscriptions/:recordId/actions", permission: "messages:manage", summary: "确认或暂停原周期报告作业", params: record, body: ChangeReportSubscription, response: PublishingReceipt },
  publishingOperation: { purpose: "original_receipt", startsNewBusiness: false, method: "GET", path: "publishing-operations/:recordId", permission: "messages:read", summary: "按原操作读取发布或订阅结果，不重发", params: record, response: PublishingReceiptLookup }
} as const;
function paging(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const result = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof result[key] === "string" && /^\d+$/.test(result[key] as string)) result[key] = Number(result[key]);
  return result;
}
export function createPublishingHttpHandlers(service: MultimodalPublishingService) {
  const id = (params: unknown) => record.parse(params).recordId;
  return {
    notificationCatalog: (principal: CorePrincipal, query: unknown) => service.catalog(principal, MULTIMODAL_PUBLISHING_HTTP.notificationCatalog.query.parse(query).enterpriseId ?? null),
    notifications: (principal: CorePrincipal, query: unknown) => service.notifications(principal, paging(query)),
    notification: (principal: CorePrincipal, params: unknown) => service.notification(principal, id(params)),
    notificationSave: (principal: CorePrincipal, input: unknown) => service.saveNotificationDraft(principal, input),
    notificationPreview: (principal: CorePrincipal, params: unknown) => service.readNotificationPreview(principal, id(params)),
    notificationReview: (principal: CorePrincipal, params: unknown, input: unknown) => service.reviewNotification(principal, id(params), input),
    notificationSend: (principal: CorePrincipal, input: unknown) => service.sendNotificationManually(principal, input),
    notificationWithdraw: (principal: CorePrincipal, params: unknown, input: unknown) => service.withdrawNotification(principal, id(params), input),
    reportSubscriptions: (principal: CorePrincipal) => service.reportSubscriptions(principal),
    reportSubscriptionCatalog: (principal: CorePrincipal) => service.reportSubscriptionCatalog(principal),
    newsSubscription: (principal: CorePrincipal) => service.newsSubscription(principal),
    newsSubscriptionSave: (principal: CorePrincipal, input: unknown) => service.saveNewsSubscription(principal, input),
    reportSubscription: (principal: CorePrincipal, params: unknown) => service.reportSubscription(principal, id(params)),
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
