/** 固定站点内的有限公开定位。只编解码原栏目、版本目标与媒体路径，不监听浏览器或采用 URL 身份。 */
import { z } from "zod";
import { ContentKind, PortalPageQuery, PortalReference, PortalRevision, PublicPortalSchedule } from "@rental-os/multimodal-core/portal-contracts";
import type { PortalPublicHost, PortalPublicLocation, PortalSection } from "./public";

const publicSort = PortalPageQuery.shape.sort.removeDefault().exclude(["interest"]).default("public");
const contentLocation = PortalPageQuery.omit({ contentKind: true, state: true, limit: true }).extend({
  section: ContentKind, id: PortalReference.shape.id.optional(), revision: PortalRevision.optional(), sort: publicSort
});
const scheduleLocation = PortalPageQuery.pick({ offset: true, search: true, enterpriseId: true }).extend({
  section: z.literal("schedules"), mode: PublicPortalSchedule.shape.mode.optional(),
  fromNodeId: PortalReference.shape.id.optional(), toNodeId: PortalReference.shape.id.optional(),
  fromTime: PortalPageQuery.shape.from, toTime: PortalPageQuery.shape.until
});
type Resource = Parameters<PortalPublicHost["href"]>[0];
export type PortalPublicRoute =
  | { kind: "view"; location: PortalPublicLocation }
  | { kind: "target"; target: { kind: "download" | "external_link"; id: string; revision: number } }
  | { kind: "media"; target: { id: string; revision: number; mediaIndex: number } };

export function portalPublicSiteOrigin(value: string): string {
  if (/[\u0000-\u0020\u007f\\]/u.test(value)) throw new Error("公开站点地址未登记");
  const url = new URL(value);
  const loopback = url.protocol === "http:" && (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]");
  if ((url.protocol !== "https:" && !loopback) || url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("公开站点地址未登记");
  return url.origin;
}
export function portalPublicBasePath(value: string): string {
  if (!/^\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+$/u.test(value)) throw new Error("公开挂载路径未登记");
  return value;
}
export function portalPublicCorePath(value: string): string {
  const path = portalPublicBasePath(value);
  if (!path.endsWith("/cores/multimodal")) throw new Error("多式联运公开 HTTP 根未登记");
  return path;
}
/** 十进制保持原安全整数边界；不接受指数、符号、小数或隐式空值。 */
export function portalPublicRevision(value: string): number {
  if (!/^(?:0|[1-9]\d*)$/u.test(value)) throw new Error("原版本不可用");
  return PortalRevision.parse(Number(value));
}
export function normalizePortalPublicLocation(input: PortalPublicLocation): PortalPublicLocation {
  const defined = Object.fromEntries(Object.entries(input).filter(([, value]) => value !== undefined));
  const location = input.section === "schedules" ? scheduleLocation.parse(defined) : contentLocation.parse(defined);
  if ("revision" in location && location.revision !== undefined && !location.id) throw new Error("原内容定位缺失");
  return Object.freeze(location);
}
function mediaIndex(value: number | undefined): number {
  if (!Number.isInteger(value) || value === undefined || value < 0 || value > 29) throw new Error("原媒体定位不可用");
  return value;
}
const queryFields = ["offset", "search", "categoryId", "enterpriseId", "cooperationType", "serviceType", "from", "until", "archive", "sort", "windowDays", "year", "month", "mode", "fromNodeId", "toNodeId", "fromTime", "toTime"] as const;

export function createPortalPublicUrls(input: { siteOrigin: string; basePath: string; corePath: string }) {
  const siteOrigin = portalPublicSiteOrigin(input.siteOrigin), basePath = portalPublicBasePath(input.basePath), corePath = portalPublicCorePath(input.corePath);
  function href(value: PortalPublicLocation): string {
    const location = normalizePortalPublicLocation(value), query = new URLSearchParams();
    for (const key of queryFields) {
      const value = location[key];
      if (value === undefined || value === "" || key === "offset" && value === 0 || key === "archive" && value === false
        || key === "sort" && value === "public" || key === "windowDays" && value === "7") continue;
      query.set(key, String(value));
    }
    const content = location.id ? `/${location.id}${location.revision === undefined ? "" : `/versions/${location.revision}`}` : "";
    return `${basePath}/${location.section}${content}${query.size ? `?${query}` : ""}`;
  }
  function read(value: string): PortalPublicRoute | undefined {
    try {
      if (!value || value.length > 4096 || /[\u0000-\u0020\u007f\\]/u.test(value) || value.startsWith("//") || value.includes("#")) return;
      // URL 会先消去点段，因此必须在解析前拒绝原始路径逃逸；查询文本不参与路径判断。
      const rawPath = value.split(/[?#]/u)[0];
      if (/(?:^|\/)\.{1,2}(?:\/|$)/u.test(rawPath)) return;
      const url = new URL(value, siteOrigin);
      if (url.origin !== siteOrigin || url.username || url.password || url.hash || /%/u.test(url.pathname)) return;
      const query: Record<string, unknown> = {};
      for (const [key, value] of url.searchParams) {
        if (Object.hasOwn(query, key) || !queryFields.includes(key as typeof queryFields[number])) return;
        if (["offset", "year", "month"].includes(key)) {
          if (!/^(?:0|[1-9]\d*)$/u.test(value)) return;
          query[key] = Number(value);
        } else if (key === "archive") {
          if (value !== "true" && value !== "false") return;
          query[key] = value === "true";
        } else query[key] = value;
      }
      const mediaPrefix = `${corePath}/public/portal/content/`;
      if (url.pathname.startsWith(mediaPrefix)) {
        const parts = url.pathname.slice(mediaPrefix.length).split("/");
        if (url.search || parts.length !== 5 || parts[1] !== "versions" || parts[3] !== "media" || !/^(?:0|[1-9]\d*)$/u.test(parts[4])) return;
        const ref = PortalReference.parse({ id: parts[0], revision: portalPublicRevision(parts[2]) });
        return { kind: "media", target: { ...ref, mediaIndex: mediaIndex(Number(parts[4])) } };
      }
      if (url.pathname === basePath || url.pathname === `${basePath}/`)
        return { kind: "view", location: normalizePortalPublicLocation({ section: "news", ...query }) };
      if (!url.pathname.startsWith(`${basePath}/`)) return;
      const parts = url.pathname.slice(basePath.length + 1).split("/");
      const section: PortalSection = parts[0] === "schedules" ? "schedules" : ContentKind.parse(parts[0]);
      if (parts.length === 1) return { kind: "view", location: normalizePortalPublicLocation({ section, ...query }) };
      if (section === "schedules" || ![2, 4, 5].includes(parts.length) || parts.length > 2 && parts[2] !== "versions") return;
      const id = PortalReference.shape.id.parse(parts[1]), revision = parts.length > 2 ? portalPublicRevision(parts[3]) : undefined;
      if (parts.length === 5) {
        if (parts[4] !== "target" || !["download", "external_link"].includes(section) || url.search || revision === undefined) return;
        return { kind: "target", target: { kind: section as "download" | "external_link", id, revision } };
      }
      return { kind: "view", location: normalizePortalPublicLocation({ section, id, revision, ...query }) };
    } catch { return; }
  }
  function resource(target: Resource, section: PortalSection, archive = false): string {
    const ref = PortalReference.parse({ id: target.id, revision: target.revision });
    if (target.kind === "media") {
      return `${corePath}/public/portal/content/${ref.id}/versions/${ref.revision}/media/${mediaIndex(target.mediaIndex)}`;
    }
    if (target.mediaIndex !== undefined || section === "schedules") throw new Error("原内容定位不可用");
    if (target.kind === "share") return href({ section, ...ref, archive });
    if ((target.kind !== "download" && target.kind !== "external_link") || section !== target.kind)
      throw new Error("原公开目标不可用");
    return `${basePath}/${target.kind}/${ref.id}/versions/${ref.revision}/target`;
  }
  return Object.freeze({ siteOrigin, basePath, corePath, href, read, resource });
}
export type PortalPublicUrls = ReturnType<typeof createPortalPublicUrls>;
