/** 无身份的只读官网内容贡献。Shell/路由/主题、公共HTTP和二维码由真实宿主注入；客户写入进入CustomerWebsite。 */
import { isoToLocalInput } from "./shipping-time";
import { createElement, useEffect, useState, type ReactNode } from "react";
import type { ClientDestination } from "@rental-os/platform-client-contracts";
import { ContentKind, PortalPageQuery, PortalReference, PublicPortalCategory, PublicPortalCategoryPage, PublicPortalComments, PublicPortalContent, PublicPortalPage, PublicPortalSchedule, PublicPortalSchedules } from "@rental-os/multimodal-core/portal-contracts";
import { parseClientRichText, type ClientRichTextNode } from "@rental-os/multimodal-core/client-portal";
import "@rental-os/platform-client-web/styles.css";
export type PortalSection = "news" | "announcement" | "enterprise" | "service" | "opportunity" | "download" | "external_link" | "schedules";
export interface PortalPublicLocation { section: PortalSection; id?: string; revision?: number; archive?: boolean; offset?: number; search?: string; categoryId?: string; enterpriseId?: string; cooperationType?: string; serviceType?: string; from?: string; until?: string; sort?: "public" | "latest" | "popular"; windowDays?: "7" | "30"; year?: number; month?: number; mode?: string; fromNodeId?: string; toNodeId?: string; fromTime?: string; toTime?: string }
export interface PortalPublicHttp { get(path: string, query: Record<string, unknown>, signal: AbortSignal): Promise<unknown> }
export interface PortalPublicHost {
  http: PortalPublicHttp; siteOrigin: string; location: PortalPublicLocation; navigate(location: PortalPublicLocation): void;
  enterClient(destination: ClientDestination): void;
  /** 原站点登记映射，必须是本源路由；download/link/media每次重核原id+revision，不能映成资产地址。 */
  href(target: { kind: "share" | "download" | "external_link" | "media"; id: string; revision: number; mediaIndex?: number }): string;
  /** 公共二维码组件只编码传入的同一个本源绝对URL，不自行决定版本或跳转目标。 */
  renderQr(value: string): ReactNode;
}
const labels: Record<PortalSection, string> = { news: "新闻动态", announcement: "平台公告", enterprise: "合作企业", service: "服务目录", opportunity: "合作机会", download: "应用下载", external_link: "友情链接", schedules: "公开班期" };
const categoriesSchema = PublicPortalCategoryPage;
type PublicContent = ReturnType<typeof PublicPortalContent.parse>;
type PublicPage = ReturnType<typeof PublicPortalPage.parse>;
type PublicSchedules = ReturnType<typeof PublicPortalSchedules.parse>;
type PublicComments = ReturnType<typeof PublicPortalComments.parse>;
type PublicCategory = ReturnType<typeof PublicPortalCategory.parse>;
type PublicSchedule = ReturnType<typeof PublicPortalSchedule.parse>;
const local = (value: string) => { if (!/^\/(?!\/)/.test(value) || /[\u0000-\u0020\u007f\\]/.test(value)) throw new Error("当前站点路径不可用"); return value; };
function canonical(origin: string, path: string) { const root = new URL(origin); const loopback = root.protocol === "http:" && (root.hostname === "127.0.0.1" || root.hostname === "localhost" || root.hostname === "[::1]"); if ((root.protocol !== "https:" && !loopback) || root.username || root.password || root.pathname !== "/" || root.search || root.hash) throw new Error("公开站点地址未登记"); return new URL(local(path), root.origin).toString(); }
function Body({ value }: { value: string }) {
  const nodes = parseClientRichText(value);
  const render = (list: ClientRichTextNode[], prefix: string): ReactNode => list.map((node, index) => node.type === "text" ? node.text : createElement(node.name === "a" ? "span" : node.name, { key: `${prefix}:${index}` }, ["hr", "br"].includes(node.name) ? undefined : render(node.children, `${prefix}:${index}`)));
  return <div>{nodes ? render(nodes, "body") : value.split("\n").map((line, i) => <p key={i}>{line}</p>)}</div>;
}
function Loading({ error, loading, retry }: { error?: Error; loading: boolean; retry(): void }) {
  return error ? <div className="zc-status" role="alert"><p>当前资料不可用或已经撤回。</p><button type="button" onClick={retry}>重新读取</button></div> : loading ? <p role="status">正在读取当前发布资料…</p> : null;
}
/** 放在宿主公共内容区域；独立品牌标题由Multimodal官网总装配呈现，未复制Rental壳。 */
export function MultimodalPublicPortal({ host }: { host: PortalPublicHost }) {
  const key = JSON.stringify(host.location); return <PortalView key={key} host={host} />;
}
function PortalView({ host }: { host: PortalPublicHost }) {
  const { location } = host, [generation, setGeneration] = useState(0), [loading, setLoading] = useState(true), [error, setError] = useState<Error>();
  const [content, setContent] = useState<PublicContent>(), [page, setPage] = useState<PublicPage>(), [schedules, setSchedules] = useState<PublicSchedules>();
  const [comments, setComments] = useState<PublicComments>([]), [categories, setCategories] = useState<PublicCategory[]>([]);
  const [visible, setVisible] = useState(typeof document === "undefined" || document.visibilityState === "visible");
  useEffect(() => {
    const foreground = () => { setVisible(document.visibilityState === "visible"); setGeneration(value => value + 1); };
    const show = () => { setVisible(true); setGeneration(value => value + 1); }, hide = () => setVisible(false);
    document.addEventListener("visibilitychange", foreground); window.addEventListener("pageshow", show); window.addEventListener("pagehide", hide);
    return () => { document.removeEventListener("visibilitychange", foreground); window.removeEventListener("pageshow", show); window.removeEventListener("pagehide", hide); };
  }, []);
  useEffect(() => {
    const controller = new AbortController(); setContent(undefined); setPage(undefined); setSchedules(undefined); setComments([]); setError(undefined); setLoading(true);
    if (!visible) return () => controller.abort();
    const run = async () => {
      if (location.section === "schedules") {
        const data = await host.http.get("/public/portal/schedules", { offset: location.offset ?? 0, limit: 20, enterpriseId: location.enterpriseId, mode: location.mode, search: location.search, fromNodeId: location.fromNodeId, toNodeId: location.toNodeId, fromTime: location.fromTime, toTime: location.toTime, sort: "departure_asc" }, controller.signal);
        const parsed = PublicPortalSchedules.parse(data); if (!controller.signal.aborted) setSchedules(parsed);
      } else if (location.id) {
        const id = PortalReference.shape.id.parse(location.id), data = PublicPortalContent.parse(await host.http.get(`/public/portal/content/${id}`, { archive: location.archive ?? false, revision: location.revision }, controller.signal));
        // 分享版本由服务器按当前发布指针复核，页面仍核响应，不能把新正文冒充原文。
        if (data.id !== id || data.contentKind !== location.section || location.revision !== undefined && data.revision !== location.revision) throw new Error("内容范围已变化");
        let values: PublicComments = [];
        if (data.commentsEnabled) values = PublicPortalComments.parse(await host.http.get(`/public/portal/content/${id}/comments`, {}, controller.signal));
        if (!controller.signal.aborted) { setContent(data); setComments(values); }
      } else {
        const query = PortalPageQuery.parse({ offset: location.offset ?? 0, limit: 20, search: location.search, contentKind: ContentKind.parse(location.section), categoryId: location.categoryId, archive: location.archive ?? false,
          sort: location.sort ?? "public", windowDays: location.windowDays ?? "7", year: location.year, month: location.month, enterpriseId: location.enterpriseId, cooperationType: location.cooperationType, serviceType: location.serviceType, from: location.from, until: location.until });
        const [result, categories] = await Promise.all([host.http.get("/public/portal/content", query, controller.signal), host.http.get("/public/portal/categories", {}, controller.signal)]);
        const parsed = PublicPortalPage.parse(result), choices = categoriesSchema.parse(categories);
        if (!controller.signal.aborted) { setPage(parsed); setCategories(choices.rows.filter(c => c.contentKinds.includes(ContentKind.parse(location.section)))); }
      }
    };
    void run().catch(error => { if (!controller.signal.aborted) setError(error instanceof Error ? error : new Error("读取失败")); }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [host.http, generation, visible]);
  const retry = () => setGeneration(value => value + 1), total = page?.total ?? schedules?.total ?? 0, offset = location.offset ?? 0;
  return <main className="zc-main"><div className="zc-page-heading"><div><h1>{content?.title ?? labels[location.section]}</h1><p>{content?.summary ?? "多式联运公共信息与客户服务"}</p></div><button onClick={retry}>刷新当前信息</button></div>
    <nav className="zc-controls" aria-label="官网栏目">{Object.entries(labels).map(([key, label]) => <button key={key} type="button" aria-current={location.section === key ? "page" : undefined} onClick={() => host.navigate({ section: key as PortalSection })}>{label}</button>)}</nav>
    {location.id && <button type="button" onClick={() => host.navigate({ ...location, id: undefined, revision: undefined })}>返回原筛选列表</button>}
    {!location.id && <Filters location={location} categories={categories} navigate={host.navigate} />}
    <Loading loading={loading} error={error} retry={retry} />
    {visible && !loading && !error && <>{content ? <Article content={content} comments={comments} host={host} /> : schedules ? <ScheduleList rows={schedules.rows} enterClient={host.enterClient} /> : page && <>
      {page.window && <p>热门窗口：{page.window.from} 至 {page.window.until}；按已登录读者去重，同一读者计一次。</p>}
      {location.section === "download" && ["android", "ios"].map(os => !page.rows.some(row => row.details.some(d => d.label === "系统" && d.value === os)) && <p key={os}>当前筛选下，{os === "ios" ? "iOS" : "Android"} 暂无可见发布版本。</p>)}
      <ul className="zc-items">{page.rows.map(row => <li key={row.id}><div><h2><button type="button" onClick={() => host.navigate({ ...location, id: row.id, revision: row.revision })}>{row.title}</button></h2><p>{row.summary}</p><p>{row.categoryName} · {row.sourceName} · {row.publishedAt} · 版本 {row.revision}</p><p>{row.recommendation}</p></div>{row.priority > 0 && <span className="zc-item-status">置顶</span>}</li>)}</ul>
    </>}
    {!location.id && <><p role="status">共 {total} 条{total === 0 ? "，当前无可见发布资料" : ""}</p><div className="zc-controls"><button disabled={!offset} onClick={() => host.navigate({ ...location, offset: Math.max(0, offset - 20) })}>上一页</button><button disabled={offset + 20 >= total} onClick={() => host.navigate({ ...location, offset: offset + 20 })}>下一页</button></div></>}
    </>}
  </main>;
}
function Filters({ location, categories, navigate }: { location: PortalPublicLocation; categories: PublicCategory[]; navigate(location: PortalPublicLocation): void }) {
  return <div className="zc-tools"><form onSubmit={event => { event.preventDefault(); const values = new FormData(event.currentTarget), optional = (name: string) => String(values.get(name) ?? "").trim() || undefined;
    const common = { section: location.section, search: optional("search") };
    if (location.section === "schedules") navigate({ ...common, enterpriseId: location.enterpriseId, mode: optional("mode"), fromNodeId: optional("fromNodeId"), toNodeId: optional("toNodeId"),
      fromTime: optional("fromTime") ? new Date(optional("fromTime")!).toISOString() : undefined, toTime: optional("toTime") ? new Date(optional("toTime")!).toISOString() : undefined });
    else navigate({ ...common, categoryId: optional("categoryId"), sort: optional("sort") as PortalPublicLocation["sort"], windowDays: optional("windowDays") as "7" | "30",
      archive: values.get("archive") === "yes", year: optional("year") ? Number(optional("year")) : undefined, month: optional("month") ? Number(optional("month")) : undefined, enterpriseId: location.enterpriseId, cooperationType: optional("cooperationType"), serviceType: optional("serviceType"),
      from: optional("from") ? new Date(optional("from")!).toISOString() : undefined, until: optional("until") ? new Date(optional("until")!).toISOString() : undefined }); }}>
    <label>关键词<input name="search" defaultValue={location.search} maxLength={160} /></label>
    {location.section === "schedules" ? <><label>运输方式<select name="mode" defaultValue={location.mode ?? ""}><option value="">全部</option><option value="road">公路</option><option value="rail">铁路</option><option value="water">水运</option><option value="air">航空</option></select></label>
      <label>始发节点标识<input name="fromNodeId" defaultValue={location.fromNodeId} /></label><label>到达节点标识<input name="toNodeId" defaultValue={location.toNodeId} /></label>
      <label>出发不早于<input name="fromTime" type="datetime-local" defaultValue={isoToLocalInput(location.fromTime)} /></label><label>出发不晚于<input name="toTime" type="datetime-local" defaultValue={isoToLocalInput(location.toTime)} /></label></>
      : <><label>分类<select name="categoryId" defaultValue={location.categoryId ?? ""}><option value="">全部分类</option>{categories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        {location.section === "opportunity" && <label>合作类型<select name="cooperationType" defaultValue={location.cooperationType ?? ""}><option value="">全部合作</option><option value="logistics">物流</option><option value="technology">技术</option><option value="storage">仓储</option><option value="other">其他</option></select></label>}
        {location.section === "service" && <label>服务类型<select name="serviceType" defaultValue={location.serviceType ?? ""}><option value="">全部服务</option>{Object.entries({ transport: "运输", storage: "仓储", insurance: "保险", tracking: "跟踪", consulting: "咨询", customs: "报关", handling: "装卸", other: "其他" }).map(([value, title]) => <option key={value} value={value}>{title}</option>)}</select></label>}
        <label>排序<select name="sort" defaultValue={location.sort ?? "public"}><option value="public">公共顺序</option><option value="latest">最新发布</option><option value="popular">窗口热门</option></select></label><label>热门窗口<select name="windowDays" defaultValue={location.windowDays ?? "7"}><option value="7">7 天</option><option value="30">30 天</option></select></label>
        <label>发布不早于<input name="from" type="datetime-local" defaultValue={location.from ? new Date(Date.parse(location.from) - new Date(location.from).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""} /></label><label>发布不晚于<input name="until" type="datetime-local" defaultValue={location.until ? new Date(Date.parse(location.until) - new Date(location.until).getTimezoneOffset() * 60000).toISOString().slice(0, 16) : ""} /></label>
        <label>历史归档<select name="archive" defaultValue={location.archive ? "yes" : "no"}><option value="no">当前内容</option><option value="yes">允许阅读的归档</option></select></label><label>发布年份<input name="year" type="number" min={2000} max={2200} defaultValue={location.year} /></label><label>月份<input name="month" type="number" min={1} max={12} defaultValue={location.month} /></label></>}
    <button type="submit" className="zc-primary">查询</button>
  </form></div>;
}
function Article({ content, comments, host }: { content: PublicContent; comments: PublicComments; host: PortalPublicHost }) {
  const share = canonical(host.siteOrigin, host.href({ kind: "share", id: content.id, revision: content.revision }));
  const target = content.target && content.targetAvailable ? canonical(host.siteOrigin, host.href({ kind: content.target, id: content.id, revision: content.revision })) : undefined;
  return <article><p>{content.categoryName} · 来源：{content.sourceName} · 来源时间 {content.sourceObservedAt}</p><p>首次发布 {content.originalPublishedAt} · 本版本发布 {content.publishedAt} · 版本 {content.revision}{content.archived ? " · 历史归档" : ""}</p>
    <Body value={content.body} /><dl>{content.details.map((item, i) => <div key={i}><dt>{item.label}</dt><dd>{item.value}</dd></div>)}</dl>
    {content.media.map((media, index) => <figure key={index}>{media.path ? media.kind === "image" || media.kind === "chart" ? <img src={local(host.href({ kind: "media", id: content.id, revision: content.revision, mediaIndex: index }))} alt={media.caption} loading="lazy" /> : media.kind === "video" ? <video controls preload="none" src={local(host.href({ kind: "media", id: content.id, revision: content.revision, mediaIndex: index }))} aria-label={media.caption} /> : <a href={local(host.href({ kind: "media", id: content.id, revision: content.revision, mediaIndex: index }))}>查看文件</a> : <p>文件当前不可用</p>}<figcaption>{media.caption}</figcaption></figure>)}
    <div className="zc-actions"><a href={share}>当前内容分享入口</a>{host.renderQr(share)}
      {target && <section><h2>{content.target === "download" ? "安装此版本" : "访问已核准网站"}</h2><p>打开后将核对当前发布状态。版本 {content.revision}</p><a href={target} referrerPolicy="no-referrer" rel="noreferrer">{content.target === "download" ? "下载或前往应用商店" : "继续访问"}</a>{host.renderQr(target)}</section>}
      {content.target && !target && <p>{content.target === "download" ? "此系统下载尚未提供或已经下架" : "外部服务当前不可用"}</p>}
      {content.opportunity && !content.archived && <button disabled={Date.parse(content.opportunity.deadline) <= Date.now()} onClick={() => host.enterClient({ routeId: "portal-cooperation-request", params: { id: content.id, revision: String(content.revision) } })}>{Date.parse(content.opportunity.deadline) <= Date.now() ? "新申请已截止" : "登录并申请合作"}</button>}
      {content.serviceRequest && !content.archived && <button onClick={() => host.enterClient({ routeId: content.serviceRequest!.routeId, params: {
        targetEnterpriseId: content.serviceRequest!.enterpriseId, contentId: content.id, contentRevision: String(content.revision),
      } })}>填写服务需求</button>}
      {content.contentKind === "enterprise" && content.enterpriseId && <button onClick={() => host.navigate({ section: "service", search: undefined, enterpriseId: content.enterpriseId! })}>查看该企业已发布服务</button>}
      {content.contentKind === "news" && !content.archived && <button onClick={() => host.enterClient({ routeId: "message-news-subscription", params: { categoryId: content.categoryId } })}>分类订阅与渠道状态</button>}
      <button onClick={() => host.enterClient({ routeId: "portal-preferences" })}>管理兴趣与公共排序</button>
    </div>
    {content.commentsEnabled && <section><h2>评论与回复</h2><ul className="zc-items">{comments.filter(c => c.state === "approved").map(comment => <li key={comment.id}><div><h3>{comment.parentId ? "回复" : "评论"} · {comment.author}</h3><p>{comment.body}</p><p>{comment.createdAt}</p><button onClick={() => host.enterClient({ routeId: "portal-comment", params: { id: content.id, commentId: comment.id, revision: String(content.revision) } })}>登录后回复或举报</button></div></li>)}</ul><button onClick={() => host.enterClient({ routeId: "portal-comments", params: { id: content.id, revision: String(content.revision) } })}>登录后参与评论</button></section>}
  </article>;
}
function ScheduleList({ rows, enterClient }: { rows: PublicSchedule[]; enterClient(destination: ClientDestination): void }) {
  return <ul className="zc-items">{rows.map(row => <li key={`${row.id}:${row.version}`}><div><h2>{row.title} · {row.code}</h2><p>承接企业：{row.enterpriseName}</p><p>{row.from.title} → {row.to.title}</p><p>出发 {row.departureAt} · 到达 {row.arrivalAt} · 截单 {row.cutoffAt ?? "未提供"}</p>
    <p>时刻为来源提供的 UTC 时间；原资料尚未提供当地时区、实际离到和动态剩余配额。</p><details><summary>货物限制及配额口径</summary><p>{row.cargo} · 温控 {row.temperatureRequirements || "待核"} · 箱型 {row.containerTypes.join("、") || "待核"}</p><p>限重 {row.maximumWeightTonnes ?? "待核"} 吨 · 限容 {row.maximumVolumeM3 ?? "待核"} 立方米 · 危险品 {row.dangerousGoods === "not_supported" ? "不支持" : row.dangerousGoods === "supported" ? "已有支持依据" : "须专项核实"}</p><p>能力来源 {row.capacityBasis === "confirmed_share" ? "企业已确认采购份额" : row.capacityBasis === "owned_total" ? "企业自有总量" : "外部申报能力"}</p></details>
    <p>{row.capacities.map(c => `${c.unit}：申报 ${c.declared ?? "未知"}，确认 ${c.confirmed ?? "未知"}`).join("；")}。当前可供量由受理企业核实。</p><p>来源 {row.source.provider} · {row.source.observedAt} · 版本 {row.version} · {row.source.connectionStatus === "not_connected" ? "外部未接入" : row.source.connectionStatus}</p>
    <button disabled={!row.bookingAvailable || row.movementState === "cancelled" || Date.parse(row.cutoffAt ?? row.departureAt) <= Date.now()}
      onClick={() => { if (Date.parse(row.cutoffAt ?? row.departureAt) > Date.now()) enterClient(row.booking); }}>申请此班期</button></div><span className="zc-item-status">{row.movementState === "cancelled" ? "已取消" : row.movementState === "delayed" ? "已知晚点" : "计划班期"}</span></li>)}</ul>;
}
