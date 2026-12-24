/** 独立HTTP定义供负责人纳入原Guard/Nest/OpenAPI；公开路由必须先由宿主绑定站点和只读原事务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { ChangeWebsiteChannel, PublicWebsiteChannel, SaveWebsiteChannel, WebsiteChannelView } from "./contracts";
import { WebsiteChannelService, publishedWebsiteIn } from "./channel";
import { Id } from "../enterprise-contracts";
import { ChangeCooperation, ContentDecision, ModeratePortalComment, PortalCooperationProgress, PortalPage, PortalPageQuery, PortalPreference, PortalReceipt, PortalReceiptLookup, PortalRecord, PortalRecordKind, PortalRevision,
  PublicPortalCategory, PublicPortalComments, PublicPortalContent, PublicPortalPage, PublicPortalSchedules, RecordPortalRead, ReportPortalComment, ResolvePortalReport, SaveContentDraft, SavePortalCategory,
  SavePortalPreference, SubmitCooperation, SubmitPortalComment, type PortalPermission } from "./contracts";
import { TransportQuery } from "../transport-resources/contracts";
import type { PortalReadContext } from "./ports";
import type { MultimodalPortalService } from "./service";
import { PublicTrackingOutput, PublicTrackingQueryInput, readPublicTrackingIn } from "./public-tracking";
export { PublicTrackingOutput, PublicTrackingQueryInput, readPublicTrackingIn } from "./public-tracking";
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
type Invocation = { principal: CorePrincipal; params?: unknown; query?: unknown; body?: unknown };
type Handler = (input: Invocation) => Promise<unknown>;
export function portalHttpQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const name of ["offset", "limit", "year", "month", "revision"]) if (typeof query[name] === "string" && /^\d+$/.test(query[name] as string)) query[name] = Number(query[name]);
  if (query.archive === "true" || query.archive === "false") query.archive = query.archive === "true"; return query;
}
export function createPortalHttpHandlers(service: MultimodalPortalService): Record<keyof typeof MULTIMODAL_PORTAL_HTTP, Handler> {
  const args = (value: unknown) => record.parse(value), identifier = (value: unknown) => id.parse(value).id;
  const inClient = (principal: CorePrincipal, work: (context: PortalReadContext) => Promise<unknown>) => service.runtime.run(principal, "portal:self", actor => work({ tenantId: actor.access.tenantId, store: actor.store, actor }));
  const channel = new WebsiteChannelService(service.runtime);
  return {
    websiteChannel: i => channel.read(i.principal),
    websiteSave: i => channel.change(i.principal, "save", i.body),
    websitePublish: i => channel.change(i.principal, "publish", i.body),
    websiteWithdraw: i => channel.change(i.principal, "withdraw", i.body),
    portalPage: i => service.page(i.principal, record.pick({ kind: true }).parse(i.params).kind, portalHttpQuery(i.query)),
    portalGet: i => service.get(i.principal, args(i.params).kind, args(i.params).id),
    portalHistory: i => service.history(i.principal, args(i.params).kind, args(i.params).id, portalHttpQuery(i.query)),
    portalDraftSave: i => { const body = SaveContentDraft.parse(i.body); if ("enterpriseId" in body.data) throw new Error("企业稿请使用企业草稿入口"); return service.saveContentDraft(i.principal, body); },
    portalEnterpriseDraftSave: i => { const body = SaveContentDraft.parse(i.body); if (!("enterpriseId" in body.data)) throw new Error("公共稿请使用公共草稿入口"); return service.saveContentDraft(i.principal, body); },
    portalDecide: i => service.content.decide(i.principal, identifier(i.params), i.body), portalCategorySave: i => service.content.saveCategory(i.principal, i.body),
    portalCommentModerate: i => service.community.moderate(i.principal, identifier(i.params), i.body), portalReportResolve: i => service.community.resolveReport(i.principal, identifier(i.params), i.body),
    portalCooperationChange: i => service.cooperation.change(i.principal, identifier(i.params), i.body),
    portalCooperationProgress: i => service.cooperation.progress(i.principal, identifier(i.params)),
    portalClientContent: i => service.publicContent.page(i.principal, portalHttpQuery(i.query)),
    portalClientContentDetail: i => { const query = detailQuery.parse(portalHttpQuery(i.query));
      return service.publicContent.detail(i.principal, identifier(i.params), query.archive, query.revision); },
    portalClientTarget: i => inClient(i.principal, context => { const parsed = version.parse(i.params); return service.publicContent.targetIn(context, parsed.id, parsed.revision); }),
    portalClientCategories: i => inClient(i.principal, context => service.publicContent.categoriesIn(context)),
    portalClientComments: i => inClient(i.principal, context => service.publicContent.commentsIn(context, identifier(i.params))),
    portalClientPage: i => service.page(i.principal, record.pick({ kind: true }).parse(i.params).kind, portalHttpQuery(i.query)),
    portalClientGet: i => service.get(i.principal, args(i.params).kind, args(i.params).id), portalClientPreference: i => service.preference(i.principal),
    portalClientPreferenceSave: i => service.community.savePreference(i.principal, i.body), portalClientRead: i => service.community.recordRead(i.principal, i.body),
    portalClientComment: i => service.community.submitComment(i.principal, i.body), portalClientCommentWithdraw: i => service.community.moderate(i.principal, identifier(i.params), MULTIMODAL_PORTAL_HTTP.portalClientCommentWithdraw.body.parse(i.body)),
    portalClientReport: i => service.community.report(i.principal, i.body), portalClientCooperationSubmit: i => service.cooperation.submit(i.principal, i.body),
    portalClientCooperationChange: i => service.cooperation.change(i.principal, identifier(i.params), i.body), portalClientReceipt: i => service.receipt(i.principal, operation.parse(i.params).operationId),
    portalClientCooperationProgress: i => service.cooperation.progress(i.principal, identifier(i.params))
  };
}
export const MULTIMODAL_PORTAL_PUBLIC_HTTP = {
  channel: { method: "GET", path: "public/portal/website-channel", response: PublicWebsiteChannel },
  page: { method: "GET", path: "public/portal/content", query: PortalPageQuery, response: PublicPortalPage },
  detail: { method: "GET", path: "public/portal/content/:id", params: id, query: detailQuery, response: PublicPortalContent },
  categories: { method: "GET", path: "public/portal/categories", response: z.object({ rows: z.array(PublicPortalCategory), total: z.number() }) },
  comments: { method: "GET", path: "public/portal/content/:id/comments", params: id, response: PublicPortalComments },
  target: { method: "GET", path: "public/portal/content/:id/versions/:revision/target", params: version, response: targetResponse },
  schedules: { method: "GET", path: "public/portal/schedules", query: TransportQuery.omit({ kind: true, state: true }), response: PublicPortalSchedules },
  tracking: { method: "GET", path: "public/portal/tracking", query: PublicTrackingQueryInput, response: PublicTrackingOutput }
} as const;
export const MULTIMODAL_PORTAL_MEDIA_HTTP = { method: "GET", path: "public/portal/content/:id/versions/:revision/media/:index", cacheControl: "private, no-store",
  params: version.extend({ index: z.coerce.number().int().min(0).max(29) }), delivery: "host_file_stream" } as const;
export const MULTIMODAL_PORTAL_CLIENT_MEDIA_HTTP = { ...MULTIMODAL_PORTAL_MEDIA_HTTP, path: "my/portal/content/:id/versions/:revision/media/:index", audience: "client", permission: "portal:self" } as const;
/** 经过原client Guard后进入原只读事务，结果只能交宿主文件流，不是公共JSON响应。 */
export function createPortalClientMediaHandler(service: MultimodalPortalService) {
  return (input: Invocation) => service.runtime.run(input.principal, "portal:self", actor => {
    const params = MULTIMODAL_PORTAL_CLIENT_MEDIA_HTTP.params.parse(input.params);
    return service.publicContent.mediaIn({ tenantId: actor.access.tenantId, store: actor.store, actor }, params.id, params.revision, params.index);
  });
}
/** ctx不能来自请求tenant/用户字段。公开HTTP宿主应禁共享正文缓存，并对媒体/二维码目标逐次复权。 */
export function createPortalPublicHandlers(service: MultimodalPortalService) {
  return { channel: (ctx: PortalReadContext) => publishedWebsiteIn(ctx, service.runtime.sources.websiteBrandIn),
    page: (ctx: PortalReadContext, query: unknown) => service.publicContent.pageIn(ctx, portalHttpQuery(query)),
    detail: (ctx: PortalReadContext, params: unknown, query: unknown) => { const parsed = detailQuery.parse(portalHttpQuery(query));
      return service.publicContent.detailIn(ctx, id.parse(params).id, parsed.archive, parsed.revision); },
    categories: (ctx: PortalReadContext) => service.publicContent.categoriesIn(ctx), comments: (ctx: PortalReadContext, params: unknown) => service.publicContent.commentsIn(ctx, id.parse(params).id),
    target: (ctx: PortalReadContext, params: unknown) => { const parsed = version.parse(params); return service.publicContent.targetIn(ctx, parsed.id, parsed.revision); },
    media: (ctx: PortalReadContext, params: unknown) => { const parsed = MULTIMODAL_PORTAL_MEDIA_HTTP.params.parse(params); return service.publicContent.mediaIn(ctx, parsed.id, parsed.revision, parsed.index); },
    schedules: (ctx: PortalReadContext, query: unknown) => service.publicContent.schedulesIn(ctx, portalHttpQuery(query)),
    tracking: (ctx: PortalReadContext, query: unknown) => readPublicTrackingIn(ctx, portalHttpQuery(query)) };
}

export type WebsiteContentRead = Exclude<keyof typeof MULTIMODAL_PORTAL_PUBLIC_HTTP, "channel" | "tracking">;

/** 站点只读六项内容投影。不得传入客户身份或通过动态方法名取得内部媒体路径。 */
export function readWebsiteContentIn(service: MultimodalPortalService, context: PortalReadContext,
  operation: WebsiteContentRead, params: unknown, query: unknown): Promise<unknown> {
  if (context.actor) throw new Error("官网公开读取不能携带业务身份");
  const handlers = createPortalPublicHandlers(service);
  switch (operation) {
    case "page": return handlers.page(context, query);
    case "detail": return handlers.detail(context, params, query);
    case "categories": return handlers.categories(context);
    case "comments": return handlers.comments(context, params);
    case "target": return handlers.target(context, params);
    case "schedules": return handlers.schedules(context, query);
    default: throw new Error("官网公开读取未登记");
  }
}
