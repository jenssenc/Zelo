/** 浏览器与宿主共用的门户HTTP静态契约，领域处理由门户HTTP服务入口提供。 */
import { z } from "zod";
import { Id } from "../enterprise-contracts";
import {
  ChangeWebsiteChannel, SaveWebsiteChannel, WebsiteChannelView, ChangeCooperation, ContentDecision,
  ModeratePortalComment, PortalCooperationProgress, PortalPage, PortalPageQuery, PortalPreference,
  PortalReceipt, PortalReceiptLookup, PortalRecord, PortalRecordKind, PortalRevision,
  PublicPortalCategory, PublicPortalComments, PublicPortalContent, PublicPortalPage, RecordPortalRead,
  ReportPortalComment, ResolvePortalReport, SaveContentDraft, SavePortalCategory, SavePortalPreference,
  SubmitCooperation, SubmitPortalComment, type PortalPermission
} from "./contracts";
const id = z.object({ id: Id }).strict(), record = id.extend({ kind: PortalRecordKind }), operation = z.object({ operationId: Id }).strict();
const detailQuery = z.object({ archive: z.boolean().default(false), revision: PortalRevision.optional() }).strict();
// HTTP 仅归一数字字符串；空值／布尔值不转成零版本，范围继续由唯一领域合同校验。
const version = id.extend({ revision: z.preprocess(value => typeof value === "string" && /^\d+$/u.test(value) ? Number(value) : value, PortalRevision) });
const targetResponse = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }).strict(), z.object({ status: z.literal("available"), url: z.string().url(), provider: z.string(), content: version }).strict()]);
export interface PortalEndpoint {
  method: "GET" | "POST"; path: string; permission: PortalPermission; audience: "operator" | "client";
  purpose: "business" | "original_receipt"; startsNewBusiness: boolean; summary: string; response: z.ZodTypeAny; body?: z.ZodTypeAny; params?: z.ZodTypeAny; query?: z.ZodTypeAny;
}
const read = { method: "GET", audience: "operator", permission: "portal:read", purpose: "business", startsNewBusiness: false } as const;
const write = { ...read, method: "POST", response: PortalReceipt } as const;
const client = { ...read, audience: "client", permission: "portal:self" } as const;
const clientWrite = { ...write, ...client, method: "POST" } as const;
export const MULTIMODAL_PORTAL_HTTP = {
  websiteChannel: { ...read, path: "portal/website-channel", response: WebsiteChannelView, summary: "读取官网渠道配置及发布版本" },
  websiteSave: { ...write, permission: "portal:manage", path: "portal/website-channel/draft", body: SaveWebsiteChannel, summary: "保存官网渠道草稿" },
  websitePublish: { ...write, permission: "portal:publish", path: "portal/website-channel/publish", body: ChangeWebsiteChannel, summary: "发布官网渠道版本" },
  websiteWithdraw: { ...write, permission: "portal:publish", path: "portal/website-channel/withdraw", body: ChangeWebsiteChannel, summary: "撤回官网渠道发布" },
  portalPage: { ...read, path: "portal/records/:kind", params: record.pick({ kind: true }), query: PortalPageQuery, response: PortalPage, summary: "当前运营或企业展示内容列表" },
  portalGet: { ...read, path: "portal/records/:kind/:id", params: record, response: PortalRecord, summary: "读取获权内容后台资料" },
  portalHistory: { ...read, path: "portal/records/:kind/:id/history", params: record, query: PortalPageQuery.pick({ offset: true, limit: true }), response: PortalPage, summary: "读取不可变原版本" },
  portalDraftSave: { ...write, path: "portal/content/drafts", permission: "portal:manage", body: SaveContentDraft, startsNewBusiness: true, summary: "保存公共内容草稿，不发布" },
  portalEnterpriseDraftSave: { ...write, path: "portal/enterprise-content/drafts", permission: "portal-enterprise:manage", body: SaveContentDraft, startsNewBusiness: true, summary: "保存本企业展示或服务草稿" },
  portalDecide: { ...write, path: "portal/content/:id/decisions", params: id, body: ContentDecision, summary: "按具体动作再次核审核、发布或撤回权限" },
  portalCategorySave: { ...write, path: "portal/categories", permission: "portal:manage", body: SavePortalCategory, summary: "维护统一新闻内容分类" },
  portalCommentModerate: { ...write, path: "portal/comments/:id/moderation", permission: "portal-moderation:manage", params: id, body: ModeratePortalComment, summary: "审核或撤回评论" },
  portalReportResolve: { ...write, path: "portal/reports/:id/resolution", permission: "portal-moderation:manage", params: id, body: ResolvePortalReport, summary: "处理评论举报" },
  portalCooperationChange: { ...write, path: "portal/cooperation/:id", permission: "portal-cooperation:manage", params: id, body: ChangeCooperation, summary: "原申请中受理、面谈、协议及实施" },
  portalCooperationProgress: { ...read, path: "portal/cooperation/:id/progress", permission: "portal-cooperation:manage", params: id, response: PortalCooperationProgress, summary: "汇总当前申请实施和反馈" },
  portalClientContent: { ...client, path: "my/portal/content", query: PortalPageQuery, response: PublicPortalPage, summary: "读取本人当前获权内容投影" },
  portalClientContentDetail: { ...client, path: "my/portal/content/:id", params: id, query: detailQuery, response: PublicPortalContent, summary: "复核当前发布版本及本人受众" },
  portalClientTarget: { ...client, path: "my/portal/content/:id/versions/:revision/target", params: version, response: targetResponse, summary: "按当前客户受众复核下载或外链目标" },
  portalClientCategories: { ...client, path: "my/portal/categories", response: z.object({ rows: z.array(PublicPortalCategory), total: z.number() }), summary: "当前可选公开分类" },
  portalClientComments: { ...client, path: "my/portal/content/:id/comments", params: id, response: PublicPortalComments, summary: "公开评论与本人待审核评论" },
  portalClientPage: { ...client, path: "my/portal/records/:kind", params: record.pick({ kind: true }), query: PortalPageQuery, response: PortalPage, summary: "本人评论举报和合作申请" },
  portalClientGet: { ...client, path: "my/portal/records/:kind/:id", params: record, response: PortalRecord, summary: "读取本人申请资料与处理记录" },
  portalClientPreference: { ...client, path: "my/portal/preferences", response: z.object({ preference: PortalPreference.nullable() }), summary: "跨设备读取本人兴趣开关和分类" },
  portalClientPreferenceSave: { ...clientWrite, path: "my/portal/preferences", body: SavePortalPreference, summary: "保存本人兴趣设置" },
  portalClientRead: { ...clientWrite, path: "my/portal/reads", body: RecordPortalRead, summary: "记录有效阅读并按真实客户去重" },
  portalClientComment: { ...clientWrite, path: "my/portal/comments", body: SubmitPortalComment, startsNewBusiness: true, summary: "提交本人评论或回复审核" },
  portalClientCommentWithdraw: { ...clientWrite, path: "my/portal/comments/:id/withdraw", params: id, body: ModeratePortalComment.extend({ decision: z.literal("withdraw") }), summary: "撤回本人评论" },
  portalClientReport: { ...clientWrite, path: "my/portal/reports", body: ReportPortalComment, summary: "举报当前可见评论" },
  portalClientCooperationSubmit: { ...clientWrite, path: "my/portal/cooperation", body: SubmitCooperation, startsNewBusiness: true, summary: "按准确合作机会版本提交申请" },
  portalClientCooperationChange: { ...clientWrite, path: "my/portal/cooperation/:id", params: id, body: ChangeCooperation, summary: "原申请人补件、实施、反馈及撤回" },
  portalClientCooperationProgress: { ...client, path: "my/portal/cooperation/:id/progress", params: id, response: PortalCooperationProgress, summary: "本人申请实施反馈汇总" },
  portalClientReceipt: { ...client, path: "my/portal/operations/:operationId", purpose: "original_receipt", params: operation, response: PortalReceiptLookup, summary: "核对本人原操作，未知不得重做" }
} satisfies Record<string, PortalEndpoint>;
