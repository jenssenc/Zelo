/** 匿名只读运输仅消费七个 JSON GET。固定站点由宿主绑定，不带凭据、不重定向、不缓存、不重试。 */
import { z } from "zod";
import type { ApiResult } from "@rental-os/platform-contracts";
import { PublicWebsiteChannel, PortalPageQuery, PortalReference, PublicPortalCategoryPage, PublicPortalComments, PublicPortalContent, PublicPortalPage, PublicPortalSchedule, PublicPortalSchedules } from "@rental-os/multimodal-core/portal-contracts";
import type { PortalPublicHttp } from "./public";
import { portalPublicCorePath, portalPublicRevision, portalPublicSiteOrigin } from "./urls";

const pageQuery = PortalPageQuery.omit({ state: true }).extend({ sort: PortalPageQuery.shape.sort.removeDefault().exclude(["interest"]).default("public") });
const schedulesQuery = PortalPageQuery.pick({ offset: true, limit: true, search: true, enterpriseId: true }).extend({
  mode: PublicPortalSchedule.shape.mode.optional(), fromNodeId: PortalReference.shape.id.optional(), toNodeId: PortalReference.shape.id.optional(),
  fromTime: PortalPageQuery.shape.from, toTime: PortalPageQuery.shape.until, sort: z.literal("departure_asc").default("departure_asc")
});
const noQuery = z.object({}).strict(), detailQuery = PortalPageQuery.pick({ archive: true }).extend({ revision: PortalReference.shape.revision.optional() });
type Reference = ReturnType<typeof PortalReference.parse>;
function envelope(value: unknown): ApiResult<unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || !Object.hasOwn(value, "data") || !("data" in value)
    || !("requestId" in value) || typeof value.requestId !== "string" || !value.requestId
    || Object.keys(value).some(key => key !== "data" && key !== "requestId")) throw new Error("公开 HTTP 信封不可用");
  return { data: value.data, requestId: value.requestId };
}
function targetResult(value: unknown, expected: Reference) {
  // 原 targetResponse 尚无纯浏览器出口；仅核其既有窄投影，绝不把 url 执行为导航。
  if (!value || typeof value !== "object" || Array.isArray(value) || !("status" in value)) throw new Error("公开目标响应不可用");
  if (value.status === "unavailable" && Object.keys(value).length === 1) return value;
  if (value.status !== "available" || !("content" in value) || !("url" in value) || typeof value.url !== "string"
    || !("provider" in value) || typeof value.provider !== "string"
    || Object.keys(value).some(key => !["status", "content", "url", "provider"].includes(key))) throw new Error("公开目标响应不可用");
  const ref = PortalReference.parse(value.content), url = new URL(value.url);
  if (ref.id !== expected.id || ref.revision !== expected.revision || url.protocol !== "https:" || url.username || url.password
    || /[\u0000-\u0020\u007f\\]/u.test(value.url)) throw new Error("原公开目标已变化");
  return value;
}

export function createPortalPublicHttp(input: {
  siteOrigin: string; corePath: string;
  /** 核原站点绑定及本次挂载寿命，不是按 URL 或响应字段授予权限。 */
  assertCurrent(): void;
  fetch?: typeof globalThis.fetch;
}): PortalPublicHttp & { readTarget(reference: Reference, signal: AbortSignal): Promise<unknown> } {
  const siteOrigin = portalPublicSiteOrigin(input.siteOrigin), corePath = portalPublicCorePath(input.corePath);
  const send = input.fetch ?? ((...args: Parameters<typeof globalThis.fetch>) => globalThis.fetch(...args)), assertCurrent = input.assertCurrent;
  function current(signal: AbortSignal) { signal.throwIfAborted(); assertCurrent(); }
  async function get(path: string, query: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    current(signal);
    let params: Record<string, unknown>, parse: (value: unknown) => unknown;
    if (path === "/public/portal/website-channel") {
      params = noQuery.parse(query); parse = value => PublicWebsiteChannel.parse(value);
    } else if (path === "/public/portal/content") {
      params = pageQuery.parse(query);
      parse = value => { const page = PublicPortalPage.parse(value);
        if (page.ordering === "interest" || page.rows.length > Number(params.limit)
          || page.rows.some(row => params.contentKind && row.contentKind !== params.contentKind || params.categoryId && row.categoryId !== params.categoryId
            || params.enterpriseId && row.enterpriseId !== params.enterpriseId)) throw new Error("公开列表范围已变化");
        return page; };
    } else if (path === "/public/portal/categories") {
      params = noQuery.parse(query); parse = value => PublicPortalCategoryPage.parse(value);
    } else if (path === "/public/portal/schedules") {
      params = schedulesQuery.parse(query); parse = value => { const page = PublicPortalSchedules.parse(value);
        if (page.rows.length > Number(params.limit) || page.rows.some(row => params.mode && row.mode !== params.mode
          || params.enterpriseId && row.enterpriseId !== params.enterpriseId
          || typeof params.fromTime === "string" && Date.parse(row.departureAt) < Date.parse(params.fromTime)
          || typeof params.toTime === "string" && Date.parse(row.departureAt) > Date.parse(params.toTime)
          || params.fromNodeId && row.from.id !== params.fromNodeId || params.toNodeId && row.to.id !== params.toNodeId
          || row.booking.params.id !== row.id || row.booking.params.version !== String(row.version))) throw new Error("公开班期范围已变化");
        return page; };
    } else {
      const parts = path.split("/");
      if (parts[0] !== "" || parts[1] !== "public" || parts[2] !== "portal" || parts[3] !== "content") throw new Error("公开 GET 路径未登记");
      const id = PortalReference.shape.id.parse(parts[4]);
      if (parts.length === 5) {
        params = detailQuery.parse(query); parse = value => { const content = PublicPortalContent.parse(value);
          if (content.id !== id || params.revision !== undefined && content.revision !== params.revision) throw new Error("原公开内容已变化"); return content; };
      } else if (parts.length === 6 && parts[5] === "comments") {
        params = noQuery.parse(query); parse = value => { const comments = PublicPortalComments.parse(value);
          if (comments.some(comment => comment.state !== "approved")) throw new Error("公开评论范围不可用"); return comments; };
      } else if (parts.length === 8 && parts[5] === "versions" && parts[7] === "target") {
        const revision = portalPublicRevision(parts[6]);
        params = noQuery.parse(query); parse = value => targetResult(value, { id, revision });
      } else throw new Error("公开 GET 路径未登记");
    }
    const url = new URL(`${corePath}${path}`, siteOrigin);
    for (const [key, value] of Object.entries(params)) if (value !== undefined) url.searchParams.set(key, String(value));
    current(signal);
    const response = await send(url.toString(), { method: "GET", headers: { Accept: "application/json" }, signal,
      credentials: "omit", mode: "same-origin", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer" });
    current(signal);
    if (!response.ok || response.redirected || response.url && response.url !== url.toString()
      || !/^application\/json(?:\s*;|$)/iu.test(response.headers.get("content-type") ?? "")) throw new Error("公开资料读取失败");
    const data = envelope(await response.json()).data;
    current(signal);
    return parse(data);
  }
  return Object.freeze({ get, readTarget(reference: Reference, signal: AbortSignal) {
    const ref = PortalReference.parse(reference);
    return get(`/public/portal/content/${ref.id}/versions/${ref.revision}/target`, {}, signal);
  } });
}
