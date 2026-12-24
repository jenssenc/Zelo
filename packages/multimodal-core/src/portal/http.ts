/** 独立HTTP定义供负责人纳入原Guard/Nest/OpenAPI；公开路由必须先由宿主绑定站点和只读原事务。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { PublicWebsiteChannel, PublicPortalCategory, PublicPortalComments, PublicPortalContent,
  PublicPortalPage, PublicPortalSchedules, PortalPageQuery, SaveContentDraft } from "./contracts";
import { WebsiteChannelService, publishedWebsiteIn } from "./channel";
import { TransportQuery } from "../transport-resources/contracts";
import type { PortalReadContext } from "./ports";
import type { MultimodalPortalService } from "./service";
import { PublicTrackingOutput, PublicTrackingQueryInput, readPublicTrackingIn } from "./public-tracking";
import { MULTIMODAL_PORTAL_HTTP } from "./http-contracts";
export { MULTIMODAL_PORTAL_HTTP } from "./http-contracts";
export type { PortalEndpoint } from "./http-contracts";
export { PublicTrackingOutput, PublicTrackingQueryInput, readPublicTrackingIn } from "./public-tracking";
const id = MULTIMODAL_PORTAL_HTTP.portalDecide.params;
const record = MULTIMODAL_PORTAL_HTTP.portalGet.params;
const operation = MULTIMODAL_PORTAL_HTTP.portalClientReceipt.params;
const detailQuery = MULTIMODAL_PORTAL_HTTP.portalClientContentDetail.query;
const version = MULTIMODAL_PORTAL_HTTP.portalClientTarget.params;
const targetResponse = MULTIMODAL_PORTAL_HTTP.portalClientTarget.response;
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
