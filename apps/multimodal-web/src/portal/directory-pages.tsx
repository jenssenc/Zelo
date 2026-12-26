import { ScheduleSearch } from "./schedule-search";
import { CUSTOMER_COMMUNICATION_ROUTES } from "@rental-os/multimodal-core/client-communications";
import { ChannelName, useWebsiteOverlayProps } from "./channel";
/** UIArc 风格公开门户栏目页：完整承载 Q03/Q04 新闻公告及年月归档、Q05 企业合作、Q06 业务服务、Q07-Q09 空水铁班期及详情抽屉、Q15 客户端下载、Q32 企业展示与 Q33 外部服务。 */
import { createElement, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  Bell,
  Building2,
  CalendarClock,
  ClipboardCheck,
  Download,
  ExternalLink,
  FileText,
  Flag,
  Handshake,
  Layers,
  Newspaper,
  QrCode,
  Search,
  Smartphone,
} from "lucide-react";
import { ChevronGlideIcon } from "./animated-icons";
import { Alert } from "@/registry/components/alert/alert";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { CopyButton } from "@/registry/components/copy-button/copy-button";
import { Dialog, DialogContent } from "@/registry/components/dialog/dialog";
import { Drawer, DrawerContent } from "@/registry/components/drawer/drawer";
import { EmptyState } from "@/registry/components/empty-state/empty-state";
import { Pagination } from "@/registry/components/pagination/pagination";
import { SearchField } from "@/registry/components/search-field/search-field";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { Select } from "@/registry/components/select/select";
import { Skeleton } from "@/registry/components/skeleton/skeleton";
import {
  ContentKind,
  PortalPageQuery,
  PortalReference,
  PublicPortalCategory,
  PublicPortalCategoryPage,
  PublicPortalComments,
  PublicPortalContent,
  PublicPortalPage,
  PublicPortalSchedule,
  PublicPortalSchedules,
} from "@rental-os/multimodal-core/portal-contracts";
import { parseClientRichText, type ClientRichTextNode } from "@rental-os/multimodal-core/client-portal";
import { PortalBreadcrumb as Breadcrumb } from "./breadcrumb";
import type { PortalPublicHost, PortalSection } from "./public";

type PublicContent = ReturnType<typeof PublicPortalContent.parse>;
type PublicPage = ReturnType<typeof PublicPortalPage.parse>;
type PublicSchedules = ReturnType<typeof PublicPortalSchedules.parse>;
type PublicComments = ReturnType<typeof PublicPortalComments.parse>;
type PublicCategory = ReturnType<typeof PublicPortalCategory.parse>;
type PublicSchedule = ReturnType<typeof PublicPortalSchedule.parse>;

const PAGE_LIMIT = 20;
function archiveYears(selected?: number) {
  const last = Math.min(2200, Math.max(new Date().getFullYear(), selected ?? 2000));
  return Array.from({ length: last - 1999 }, (_, i) => ({ value: String(last - i), label: (last - i) + " 年" }));
}

const SECTION_META: Record<PortalSection, { badge: string; title: string; subtitle: string }> = {
  news: {
    badge: "新闻中心",
    title: "最新动态与行业资讯",
    subtitle: "浏览平台新闻、行业动态与市场资讯，支持分类筛选、热门排行、年月归档与公开分享。",
  },
  announcement: {
    badge: "平台公告",
    title: "政策通知与服务公告",
    subtitle: "查看平台发布的置顶公告、业务规则调整与服务窗口通知。",
  },
  schedules: {
    badge: "公开班期",
    title: "公开班期与舱位查询",
    subtitle: "统一检索空运航班、水运船期、铁运班列与公路干线，清晰查看承接企业、截单时间与可核舱位。",
  },
  service: {
    badge: "业务服务",
    title: "多式联运与配套业务服务目录",
    subtitle: "按运输方案、仓储、保险、报关与咨询筛选配套服务，直达服务企业提交定制需求。",
  },
  enterprise: {
    badge: "合作企业",
    title: "合作承运与物流企业目录",
    subtitle: "浏览入驻承运与物流企业的公司简介、主营运输方式、覆盖区域与业务联系方式。",
  },
  opportunity: {
    badge: "企业合作",
    title: "长期合作机会与在线提案",
    subtitle: "面向物流企业、技术服务商与仓储资源方的公开合作机会，查看受理期限与材料要求。",
  },
  download: {
    badge: "应用下载",
    title: "客户端版本与移动服务说明",
    subtitle: "查看 Android 与 iOS 正式版本、更新说明、权限声明及手机网页签收入口。",
  },
  external_link: {
    badge: "外部服务",
    title: "常用第三方业务与外部服务入口",
    subtitle: "汇集常用口岸、通关与外部综合业务工具，方便货主快速直达办理。",
  },
};

const SOURCE_STATUS_LABELS: Record<string, string> = {
  not_connected: "外部未接入", connected: "已连接", active: "已启用", degraded: "同步延迟", paused: "同步暂停",
};
const UNIT_LABELS: Record<string, string> = { tonne: "吨", m3: "立方米", teu: "标准箱", wagon: "车皮", kg: "千克", piece: "件", vehicle: "辆" };
function formatSourceStatus(raw: string): string {
  return Object.hasOwn(SOURCE_STATUS_LABELS, raw) ? SOURCE_STATUS_LABELS[raw] : "连接状态待核";
}
function capacityText(row: PublicSchedule) {
  return row.capacities.map(c => (Object.hasOwn(UNIT_LABELS,c.unit) ? UNIT_LABELS[c.unit] : c.unit)
    + "：申报 " + (c.declared ?? "待核") + " / 确认 " + (c.confirmed ?? "待核")).join("；") || "运力待承接企业核实";
}
const localPath = (value: string) => {
  if (!/^\/(?!\/)/.test(value) || /[\u0000-\u0020\u007f\\]/.test(value)) throw new Error("当前站点路径不可用");
  return value;
};

function canonicalUrl(origin: string, path: string) {
  const root = new URL(origin);
  const loopback = root.protocol === "http:" && (root.hostname === "127.0.0.1" || root.hostname === "localhost" || root.hostname === "[::1]");
  if ((root.protocol !== "https:" && !loopback) || root.username || root.password || root.pathname !== "/" || root.search || root.hash) {
    throw new Error("公开站点地址未登记");
  }
  return new URL(localPath(path), root.origin).toString();
}

function RichBody({ value }: { value: string }) {
  const nodes = parseClientRichText(value);
  const render = (list: ClientRichTextNode[], prefix: string): ReactNode =>
    list.map((node, index) =>
      node.type === "text"
        ? node.text
        : createElement(
            node.name === "a" ? "span" : node.name,
            { key: `${prefix}:${index}` },
            ["hr", "br"].includes(node.name) ? undefined : render(node.children, `${prefix}:${index}`),
          ),
    );
  return <div className="mm-detail-body">{nodes ? render(nodes, "body") : value.split("\n").map((line, i) => <p key={i}>{line}</p>)}</div>;
}

export function PortalDirectoryPage({
  host,
  onBackHome,
  onOpenQuickSign,
}: {
  host: PortalPublicHost;
  onBackHome?: () => void;
  onOpenQuickSign?: () => void;
}) {
  const { location } = host;
  const overlayProps = useWebsiteOverlayProps();
  const [generation, setGeneration] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<Error | undefined>();
  const [page, setPage] = useState<PublicPage | undefined>();
  const [schedules, setSchedules] = useState<PublicSchedules | undefined>();
  const [content, setContent] = useState<PublicContent | undefined>();
  const [comments, setComments] = useState<PublicComments | undefined>();
  const [categories, setCategories] = useState<PublicCategory[]>([]);

  const [searchDraft, setSearchDraft] = useState(location.search ?? "");

  const [qrOpen, setQrOpen] = useState(false);

  useEffect(() => {
    setSearchDraft(location.search ?? "");
  }, [location.search, location.section]);

  useEffect(() => {
    const controller = new AbortController();
    setContent(undefined);
    setPage(undefined);
    setSchedules(undefined);
    setComments(undefined);
    setError(undefined);
    setLoading(true);

    const run = async () => {
      if (location.section === "schedules") {
        const data = await host.http.get(
          "/public/portal/schedules",
          {
            offset: location.offset ?? 0,
            limit: PAGE_LIMIT,
            mode: location.mode,
            search: location.search,
            enterpriseId: location.enterpriseId,
            fromNodeId: location.fromNodeId,
            toNodeId: location.toNodeId,
            fromTime: location.fromTime,
            toTime: location.toTime,
            sort: "departure_asc",
          },
          controller.signal,
        );
        const parsed = PublicPortalSchedules.parse(data);
        if (!controller.signal.aborted) setSchedules(parsed);
      } else if (location.id) {
        const id = PortalReference.shape.id.parse(location.id);
        const data = PublicPortalContent.parse(
          await host.http.get(`/public/portal/content/${id}`, { archive: location.archive ?? false, revision: location.revision }, controller.signal),
        );
        if (data.id !== id || data.contentKind !== location.section || (location.revision !== undefined && data.revision !== location.revision)) {
          throw new Error("内容范围已变化");
        }
        let nextComments: PublicComments | undefined;
        if (data.commentsEnabled && !data.archived) {
          try {
            nextComments = PublicPortalComments.parse(await host.http.get(`/public/portal/content/${id}/comments`, {}, controller.signal));
          } catch {
            // 评论有独立读取范围。失败时仍展示原正文，不能把未读取当作没有评论。
          }
        }
        if (!controller.signal.aborted) {
          setContent(data);
          setComments(nextComments);
        }
      } else {
        const query = PortalPageQuery.parse({
          offset: location.offset ?? 0,
          limit: PAGE_LIMIT,
          search: location.search,
          contentKind: ContentKind.parse(location.section),
          categoryId: location.categoryId,
          archive: location.archive ?? false,
          sort: location.sort ?? "public",
          windowDays: location.windowDays ?? "7",
          year: location.year,
          month: location.month,
          enterpriseId: location.enterpriseId,
          cooperationType: location.cooperationType,
          serviceType: location.serviceType,
          from: location.from,
          until: location.until,
        });
        const [result, rawCategories] = await Promise.all([
          host.http.get("/public/portal/content", query, controller.signal),
          host.http.get("/public/portal/categories", {}, controller.signal),
        ]);
        const parsed = PublicPortalPage.parse(result);
        const choices = PublicPortalCategoryPage.parse(rawCategories);
        if (!controller.signal.aborted) {
          setPage(parsed);
          setCategories(choices.rows.filter(c => c.contentKinds.includes(ContentKind.parse(location.section))));
        }
      }
    };

    void run()
      .catch(err => {
        if (!controller.signal.aborted) setError(err instanceof Error ? err : new Error("读取失败"));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [host.http, location, generation]);

  const meta = SECTION_META[location.section];
  const retry = () => setGeneration(v => v + 1);
  const total = page?.total ?? schedules?.total ?? 0;
  const offset = location.offset ?? 0;
  const currentPage = Math.floor(offset / PAGE_LIMIT) + 1;
  const pageCount = Math.ceil(total / PAGE_LIMIT);

  const handleSearchSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (searchDraft.trim().length <= 160) host.navigate({ ...location, offset: 0, search: searchDraft.trim() || undefined });
  };

  const sectionIcon = () => {
    switch (location.section) {
      case "news":
      case "announcement":
        return <Newspaper size={22} />;
      case "schedules":
        return <CalendarClock size={22} />;
      case "service":
        return <Layers size={22} />;
      case "enterprise":
        return <Building2 size={22} />;
      case "opportunity":
        return <Handshake size={22} />;
      case "download":
        return <Smartphone size={22} />;
      case "external_link":
        return <ExternalLink size={22} />;
    }
  };

  return (
    <div>
      <section className="mm-page-banner" data-section={location.section} data-mode={location.mode}>
        <div className="mm-container">
          {onBackHome && (
            <div className="mm-breadcrumb-row">
              <Breadcrumb
                ariaLabel="当前位置"
                items={
                  content
                    ? [
                        { label: "首页", onClick: onBackHome },
                        { label: meta.badge, onClick: () => host.navigate({ ...location, id: undefined, revision: undefined }) },
                        { label: content.title },
                      ]
                    : [
                        { label: "首页", onClick: onBackHome },
                        { label: meta.badge },
                      ]
                }
              />
            </div>
          )}
          <h1>{content ? content.title : meta.title}</h1>
          <p>{content ? content.summary : meta.subtitle}</p>
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container">
          {!location.id && (
            <div className="mm-surface-card" style={{ marginBottom: 24, display: "grid", gap: 16 }}>
              <div className="mm-toolbar" style={{ marginBottom: 0 }}>
                {location.section === "schedules" ? (
                  <div className="mm-scroll-x">
                    <SegmentedControl
                      label="运输方式"
                      className="mm-schedule-modes"
                      value={location.mode ?? "all"}
                      onValueChange={val => host.navigate({ ...location, offset: 0, mode: val === "all" ? undefined : val })}
                      options={[
                        { value: "all", label: "全部" },
                        { value: "air", label: "空运" },
                        { value: "water", label: "水运" },
                        { value: "rail", label: "铁路" },
                        { value: "road", label: "公路" },
                      ]}
                    />
                  </div>
                ) : (
                  <div className="mm-pill-row">
                    {location.section === "news" && <button type="button" className="mm-pill"
                      onClick={() => host.enterClient({ routeId: "portal-preferences" })}>管理兴趣推荐</button>}
                    {(["public", "latest", "popular"] as const).map(sortKey => (
                      <button
                        key={sortKey}
                        type="button"
                        className="mm-pill"
                        data-active={(location.sort ?? "public") === sortKey ? "true" : undefined}
                        onClick={() => host.navigate({ ...location, offset: 0, sort: sortKey })}
                      >
                        {sortKey === "public" ? "综合排序" : sortKey === "latest" ? "最新发布" : "热门浏览"}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="mm-pill"
                      data-active={location.archive ? "true" : undefined}
                      onClick={() =>
                        host.navigate({
                          ...location,
                          offset: 0,
                          archive: !location.archive,
                          year: !location.archive ? location.year : undefined,
                          month: !location.archive ? location.month : undefined,
                        })
                      }
                    >
                      {location.archive ? "正在查看归档" : "历史归档"}
                    </button>
                  </div>
                )}

                {location.section !== "schedules" && (
                  <form onSubmit={handleSearchSubmit} style={{ display: "flex", gap: 8, alignItems: "flex-end", flex: "1 1 280px", maxWidth: 420 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <SearchField
                        label="关键词检索"
                        placeholder="输入标题或关键词"
                        value={searchDraft}
                        onValueChange={setSearchDraft}
                      />
                    </div>
                    {searchDraft.trim().length > 160 && <span role="alert">关键词请控制在 160 字内。</span>}
                    <Button type="submit" variant="primary" size="md" disabled={searchDraft.trim().length > 160}>
                      <Search size={14} /> 查询
                    </Button>
                  </form>
                )}
              </div>

              {location.section === "schedules" && <ScheduleSearch host={host} rows={schedules?.rows ?? []} />}

              {location.section !== "schedules" && (location.sort === "popular" || location.archive) && (
                <div className="mm-form-row">
                  {location.sort === "popular" && (
                    <div style={{ width: 200 }}>
                      <Select
                        label="热门有效阅读统计窗口"
                        value={location.windowDays ?? "7"}
                        onValueChange={val => host.navigate({ ...location, offset: 0, windowDays: val as "7" | "30" })}
                        options={[
                          { value: "7", label: "近 7 天去重有效阅读" },
                          { value: "30", label: "近 30 天去重有效阅读" },
                        ]}
                      />
                    </div>
                  )}
                  {location.archive && (
                    <>
                      <div style={{ width: 160 }}>
                        <Select
                          label="归档年份"
                          value={location.year ? String(location.year) : "all"}
                          onValueChange={val => host.navigate({ ...location, offset: 0, year: val === "all" ? undefined : Number(val) })}
                          options={[{ value: "all", label: "全部年份" }, ...archiveYears(location.year)]}
                        />
                      </div>
                      <div style={{ width: 160 }}>
                        <Select
                          label="归档月份"
                          value={location.month ? String(location.month) : "all"}
                          onValueChange={val =>
                            host.navigate({ ...location, offset: 0, month: val === "all" ? undefined : Number(val) })
                          }
                          options={[
                            { value: "all", label: "全年月份" },
                            ...Array.from({ length: 12 }, (_, idx) => ({
                              value: String(idx + 1),
                              label: `${idx + 1} 月`,
                            })),
                          ]}
                        />
                      </div>
                    </>
                  )}
                </div>
              )}

              {location.section !== "schedules" && location.enterpriseId && <div className="mm-guide-actions"><span>仅看所选企业的发布内容</span>
                <Button type="button" variant="ghost" size="sm" onClick={() => host.navigate({ ...location, offset: 0, enterpriseId: undefined })}>查看全部企业</Button>
              </div>}
              {location.section === "service" && (
                <div className="mm-pill-row">
                  {[
                    ["", "全部服务"],
                    ["transport", "运输方案"],
                    ["storage", "仓储服务"],
                    ["insurance", "保险服务"],
                    ["tracking", "货物跟踪"],
                    ["customs", "报关通关"],
                    ["consulting", "业务咨询"],
                    ["handling", "装卸服务"],
                    ["other", "其他服务"],
                  ].map(([val, label]) => (
                    <button
                      key={val || "all"}
                      type="button"
                      className="mm-pill"
                      data-active={(location.serviceType ?? "") === val ? "true" : undefined}
                      onClick={() => host.navigate({ ...location, offset: 0, serviceType: val || undefined })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {location.section === "opportunity" && (
                <div className="mm-pill-row">
                  {[
                    ["", "全部合作"],
                    ["logistics", "物流企业合作"],
                    ["technology", "技术服务商"],
                    ["storage", "仓储资源合作"],
                    ["other", "其他合作"],
                  ].map(([val, label]) => (
                    <button
                      key={val || "all"}
                      type="button"
                      className="mm-pill"
                      data-active={(location.cooperationType ?? "") === val ? "true" : undefined}
                      onClick={() => host.navigate({ ...location, offset: 0, cooperationType: val || undefined })}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {categories.length > 0 && (
                <div className="mm-pill-row">
                  <button
                    type="button"
                    className="mm-pill"
                    data-active={!location.categoryId ? "true" : undefined}
                    onClick={() => host.navigate({ ...location, offset: 0, categoryId: undefined })}
                  >
                    全部分类
                  </button>
                  {categories.map(cat => (
                    <button
                      key={cat.id}
                      type="button"
                      className="mm-pill"
                      data-active={location.categoryId === cat.id ? "true" : undefined}
                      onClick={() => host.navigate({ ...location, offset: 0, categoryId: cat.id })}
                    >
                      {cat.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          {location.section === "download" && !location.id && (
            <div className="mm-surface-card mm-app-preview-card" style={{ marginBottom: 24 }}>
              <div style={{ display: "grid", gap: 14 }}>
                <h2 style={{ margin: 0, fontSize: "clamp(20px, 2.4vw, 26px)", fontWeight: 600, letterSpacing: "-0.02em" }}>
                  移动端在途查运与现场签收
                </h2>
                <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.65, color: "var(--text-secondary)" }}>
                  客户端下载以当前已发布版本为准。手机浏览器可进入货主中心查运、核对待签收批次及读取原回执，短信快捷签收通道显示当前接入状态。
                </p>
                {onOpenQuickSign && (
                  <div style={{ paddingTop: 4 }}>
                    <Button type="button" variant="primary" size="sm" onClick={onOpenQuickSign}>
                      <ClipboardCheck size={14} /> 打开手机网页签收入口
                    </Button>
                  </div>
                )}
              </div>
              <div className="mm-phone-frame" role="img" aria-label="移动端服务界面示意图">
                <div>
                  <div className="mm-phone-notch" />
                  <div className="mm-visual-frame" style={{ aspectRatio: "4 / 5", padding: 14 }}>
                    <svg className="mm-visual-frame-svg" viewBox="0 0 220 275" fill="none" aria-hidden="true">
                      <rect x="20" y="28" width="180" height="52" rx="10" stroke="currentColor" strokeWidth="1.5" />
                      <line x1="36" y1="48" x2="128" y2="48" stroke="currentColor" strokeWidth="1.5" />
                      <line x1="36" y1="64" x2="96" y2="64" stroke="currentColor" strokeWidth="1.25" />
                      <path d="M44 128 L 44 206" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4" />
                      <circle cx="44" cy="128" r="4.5" fill="currentColor" />
                      <circle cx="44" cy="167" r="4.5" fill="currentColor" />
                      <circle cx="44" cy="206" r="4.5" fill="currentColor" />
                      <line x1="62" y1="128" x2="168" y2="128" stroke="currentColor" strokeWidth="1.5" />
                      <line x1="62" y1="167" x2="152" y2="167" stroke="currentColor" strokeWidth="1.5" />
                      <line x1="62" y1="206" x2="176" y2="206" stroke="currentColor" strokeWidth="1.5" />
                    </svg>
                    <div className="mm-visual-frame-bottom">
                      <span className="mm-visual-caption">在途追踪 · 移动签收</span>
                    </div>
                  </div>
                </div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", paddingTop: 10 }}>
                  <ChannelName />移动服务
                </div>
              </div>
            </div>
          )}

          {loading && (
            <div className="mm-grid-2" role="status" aria-label="正在加载内容">
              {[0, 1, 2, 3].map(idx => (
                <div key={idx} className="mm-surface-card">
                  <Skeleton label="正在加载栏目内容" lines={4} />
                </div>
              ))}
            </div>
          )}

          {!loading && error && (
            <EmptyState
              icon={sectionIcon()}
              title="暂时无法载入内容"
              description="请稍后重试，或先浏览其他栏目。"
              action={<Button type="button" variant="secondary" size="sm" onClick={retry}>重新读取</Button>}
            />
          )}

          {!loading && !error && content && (() => {
            const shareUrl = canonicalUrl(host.siteOrigin, host.href({ kind: "share", id: content.id, revision: content.revision }));
            const approvedComments = (comments ?? []).filter(c => c.state === "approved");
            return (
              <article className="mm-surface-card mm-detail-article">
                <div className="mm-meta-row">
                  <Badge tone="neutral">{content.categoryName}</Badge>
                  <span>发布方：{content.sourceName}</span>
                  <span className="mm-tabular">发布时间：{content.publishedAt}</span>
                  <span className="mm-tabular">来源更新：{content.sourceObservedAt} · 第 {content.revision} 版</span>
                  {content.expiresAt && <span className="mm-tabular">有效至 {content.expiresAt}</span>}
                  {content.archived && <Badge tone="warning" size="sm">历史归档</Badge>}
                </div>

                <RichBody value={content.body} />

                {content.details.length > 0 && (
                  <div className="mm-notice-box" style={{ marginTop: 20 }}>
                    <dl style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "10px 20px", margin: 0 }}>
                      {content.details.map((item, i) => (
                        <div key={i}>
                          <dt style={{ fontSize: 12, color: "var(--text-muted)" }}>{item.label}</dt>
                          <dd style={{ margin: "2px 0 0", fontWeight: 500, color: "var(--foreground)" }}>{item.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

                {content.media.length > 0 && (
                  <div className="mm-grid-2" style={{ marginTop: 20 }}>
                    {content.media.map((media, index) => (
                      <figure key={index} className="mm-surface-card" style={{ margin: 0 }}>
                        {media.path ? (
                          media.kind === "image" || media.kind === "chart" ? (
                            <img
                              src={localPath(host.href({ kind: "media", id: content.id, revision: content.revision, mediaIndex: index }))}
                              alt={media.caption}
                              loading="lazy"
                              style={{ width: "100%", borderRadius: 10 }}
                            />
                          ) : media.kind === "video" ? (
                            <video
                              controls
                              preload="none"
                              src={localPath(host.href({ kind: "media", id: content.id, revision: content.revision, mediaIndex: index }))}
                              style={{ width: "100%", borderRadius: 10 }}
                            />
                          ) : (
                            <a className="mm-text-link" href={localPath(host.href({ kind: "media", id: content.id, revision: content.revision, mediaIndex: index }))}>
                              <FileText size={15} /> 查看公开附件
                            </a>
                          )
                        ) : (
                          <p style={{ margin: 0, color: "var(--text-secondary)" }}>该媒体文件当前不可用</p>
                        )}
                        <figcaption style={{ marginTop: 8, fontSize: 12, color: "var(--text-secondary)" }}>{media.caption}</figcaption>
                      </figure>
                    ))}
                  </div>
                )}

                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", marginTop: 24, paddingTop: 20, borderTop: "1px solid var(--border)" }}>
                  <CopyButton value={shareUrl} label="复制分享链接" />

                  <Button type="button" variant="secondary" size="sm" onClick={() => setQrOpen(true)}>
                    <QrCode size={14} /> 二维码分享
                  </Button>

                  {content.target && (!content.targetAvailable || content.archived) && <span role="status">
                    {content.archived ? "已归档，仅供查阅" : content.target === "download" ? "该版本暂无可核实的下载地址" : "当前未提供可用的外部服务地址"}
                  </span>}
                  {content.target && content.targetAvailable && !content.archived && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        const targetHref = canonicalUrl(host.siteOrigin, host.href({ kind: content.target!, id: content.id, revision: content.revision }));
                        window.location.assign(targetHref);
                      }}
                    >
                      {content.target === "download" ? <Download size={14} /> : <ExternalLink size={14} />}
                      {content.target === "download" ? "下载此版本" : "访问外部服务"}
                    </Button>
                  )}

                  {content.opportunity && !content.archived && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      disabled={Date.parse(content.opportunity.deadline) <= Date.now()}
                      onClick={() => host.enterClient({ routeId: "portal-cooperation-request", params: { id: content.id, revision: String(content.revision) } })}
                    >
                      {Date.parse(content.opportunity.deadline) <= Date.now() ? "申请已截止" : "登录并提交合作申请"}
                    </Button>
                  )}

                  {content.serviceRequest && !content.archived && (
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => host.enterClient({ routeId: content.serviceRequest!.routeId, params: {
                        targetEnterpriseId: content.serviceRequest!.enterpriseId, contentId: content.id, contentRevision: String(content.revision),
                      } })}
                    >
                      登录后提交定制需求
                    </Button>
                  )}

                  {content.contentKind === "enterprise" && content.enterpriseId && !content.archived && (<>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => host.navigate({ section: "service", enterpriseId: content.enterpriseId! })}
                    >
                      查看该企业服务目录
                    </Button>
                    <Button type="button" variant="secondary" size="sm"
                      onClick={() => host.navigate({ section: "schedules", enterpriseId: content.enterpriseId! })}>查看该企业公开班期</Button>
                    <Button type="button" variant="secondary" size="sm"
                      onClick={() => host.enterClient({ routeId: "transport-draft", params: { enterpriseId: content.enterpriseId! } })}>向该企业询价</Button>
                  </>)}

                  {content.contentKind === "news" && !content.archived && <Button type="button" variant="ghost" size="sm"
                    onClick={() => host.enterClient({ routeId: "message-news-subscription", params: { categoryId: content.categoryId } })}>
                    <Bell size={14} /> 订阅该新闻分类
                  </Button>}
                </div>

                <Dialog open={qrOpen} onOpenChange={setQrOpen}>
                  <DialogContent
                    {...overlayProps}
                    title={content.target === "download" ? "扫码查看版本及下载状态" : "扫码在手机端阅读或分享"}
                    description="二维码与复制链接指向本页发布版本。打开后将重新核对是否仍可访问。"
                  >
                    <div style={{ display: "grid", gap: 14, paddingTop: 8 }}>
                      <div className="mm-notice-box" style={{ textAlign: "center" }}>
                        {host.renderQr ? host.renderQr(shareUrl) : <span className="mm-tabular">{shareUrl}</span>}
                      </div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                        <CopyButton value={shareUrl} label="复制公开地址" />
                        <Button type="button" variant="secondary" size="sm" onClick={() => setQrOpen(false)}>
                          关闭
                        </Button>
                      </div>
                    </div>
                  </DialogContent>
                </Dialog>

                {content.commentsEnabled && !content.archived && (
                  <div style={{ marginTop: 24, paddingTop: 20, borderTop: "1px solid var(--border)" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 14, gap: 12, flexWrap: "wrap" }}>
                      <h3 style={{ margin: 0, fontSize: 16 }}>读者评论{comments && "（" + approvedComments.length + "）"}</h3>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => host.enterClient({ routeId: "portal-comments", params: { id: content.id, revision: String(content.revision) } })}
                      >
                        登录后参与讨论
                      </Button>
                    </div>
                    {!comments ? <div className="mm-guide-actions" role="status">
                      <span>暂时无法读取公开评论。</span><Button type="button" size="sm" variant="ghost" onClick={retry}>重新读取</Button>
                    </div> : approvedComments.length === 0 ? (
                      <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)" }}>
                        暂无公开评论，登录货主中心后可发表评论或参与回复。
                      </p>
                    ) : (
                      <div style={{ display: "grid", gap: 10 }}>
                        {approvedComments.map(comment => (
                          <div key={comment.id} className="mm-notice-box">
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
                              <div className="mm-meta-row">
                                <strong style={{ color: "var(--foreground)" }}>{comment.author}</strong>
                                <span className="mm-tabular">{comment.createdAt}</span>
                              </div>
                              <button
                                type="button"
                                className="mm-text-link"
                                onClick={() => host.enterClient({
                                  routeId: "portal-comment",
                                  params: { id: content.id, commentId: comment.id, revision: String(content.revision) },
                                })}
                              >
                                <Flag size={12} /> 登录后举报
                              </button>
                            </div>
                            <p style={{ margin: 0, color: "var(--foreground)" }}>{comment.body}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

              </article>
            );
          })()}

          {!loading && !error && schedules && (
            <ScheduleCards rows={schedules.rows} host={host} retry={retry} />
          )}

          {!loading && !error && page && (
            <div style={{ display: "grid", gap: 20 }}>
              {location.section === "download" && (
                <div className="mm-grid-2">
                  {(["android", "ios"] as const).map(os => {
                    const matched = page.rows.find(row => row.details.some(d => d.label === "系统" && d.value.toLowerCase() === os));
                    return (
                      <div key={os} className="mm-surface-card">
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
                          <h3 style={{ margin: 0, fontSize: 18 }}>{os === "android" ? "Android 客户端" : "iOS 客户端"}</h3>
                          <Badge tone={matched?.targetAvailable && !matched.archived ? "success" : "neutral"}>
                            {!matched ? "本页无匹配版本" : matched.archived ? "已归档" : matched.targetAvailable ? "有发布地址" : "下载暂不可用"}
                          </Badge>
                        </div>
                        {matched ? (
                          <>
                            <p style={{ margin: "0 0 12px", fontSize: 14, color: "var(--text-secondary)" }}>{matched.summary}</p>
                            <Button type="button" variant="primary" size="sm" onClick={() => host.navigate({ ...location, id: matched.id, revision: matched.revision })}>
                              <Download size={14} /> 查看版本说明、二维码与权限声明
                            </Button>
                          </>
                        ) : (
                          <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)" }}>
                            {os === "android" ? "Android" : "iOS"} 版本未出现在当前结果，可调整筛选条件或翻页查找。
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {page.rows.length === 0 ? (
                <EmptyState
                  icon={sectionIcon()}
                  title="当前筛选条件下暂无内容"
                  description="您可以调整关键词、时间或分类条件后重新查询。"
                />
              ) : (
                <div className="mm-grid-2">
                  {page.rows.map(row => (
                    <article
                      key={`${row.id}:${row.revision}`}
                      className="mm-surface-card mm-surface-card-interactive"
                      style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}
                    >
                      <div style={{ display: "grid", gap: 12 }}>
                        {(location.section === "news" || location.section === "service" || location.section === "enterprise") && (
                          <div className="mm-visual-frame mm-visual-frame-wide" role="img" aria-label={`${row.title}封面示意图`}>
                            <svg className="mm-visual-frame-svg" viewBox="0 0 320 180" fill="none" aria-hidden="true">
                              <path d="M24 136 C 98 124, 152 68, 296 54" stroke="currentColor" strokeWidth="1.75" />
                              <circle cx="24" cy="136" r="4" fill="currentColor" />
                              <circle cx="164" cy="88" r="4" fill="currentColor" />
                              <circle cx="296" cy="54" r="4" fill="currentColor" />
                            </svg>
                            <div className="mm-visual-frame-bottom">
                              <span className="mm-visual-caption">{row.sourceName}</span>
                            </div>
                          </div>
                        )}
                        <div className="mm-meta-row">
                          <Badge tone="neutral" size="sm">{row.categoryName}</Badge>
                          {row.priority > 0 && page.ordering === "public" && <Badge tone="info" size="sm">置顶</Badge>}
                          <span className="mm-tabular">{row.publishedAt}</span>
                          {row.archived && <Badge tone="warning" size="sm">历史归档</Badge>}
                          {row.expiresAt && <span className="mm-tabular">有效至 {row.expiresAt}</span>}
                        </div>
                        <h3 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: "var(--foreground)" }}>{row.title}</h3>
                        {row.recommendation && <small>{row.recommendation}</small>}
                        <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>{row.summary}</p>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                        <span style={{ fontSize: 12.5, color: "var(--text-muted)" }}>{row.sourceName}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => host.navigate({ ...location, id: row.id, revision: row.revision })}
                        >
                          查看详情 <ChevronGlideIcon size={14} />
                        </Button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </div>
          )}

          {!location.id && !loading && !error && total > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, marginTop: 28 }}>
              <span className="mm-tabular" style={{ fontSize: 13, color: "var(--text-secondary)" }}>
                共 {total} 条记录 · 第 {currentPage} / {Math.max(1, pageCount)} 页
              </span>
              {pageCount > 1 && (
                <Pagination
                  page={currentPage}
                  pageCount={pageCount}
                  label="栏目列表翻页"
                  onPageChange={nextPage => host.navigate({ ...location, offset: (nextPage - 1) * PAGE_LIMIT })}
                />
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function ScheduleCards({ rows, host, retry }: { rows: PublicSchedule[]; host: PortalPublicHost; retry(): void }) {
  // 客户端只能收紧当前版本的受理提示。是否可申请仍以原班期与订舱端口复核为准。
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    const next = Math.min(...rows.filter(row => row.bookingAvailable).map(row => Date.parse(row.cutoffAt ?? row.departureAt)).filter(time => time > now));
    const refresh = () => tick(Date.now());
    const timer = Number.isFinite(next) ? window.setTimeout(refresh, Math.min(2147483647, Math.max(0, next - Date.now()))) : undefined;
    document.addEventListener("visibilitychange", refresh);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", refresh); };
  }, [rows, now]);
  const openAt = (row: PublicSchedule, at: number) => row.bookingAvailable && row.movementState !== "cancelled" && Date.parse(row.cutoffAt ?? row.departureAt) > at;
  const request = (row: PublicSchedule) => {
    if (openAt(row, Date.now())) host.enterClient(row.booking);
    else tick(Date.now());
  };
  const [selected, setSelected] = useState<PublicSchedule | null>(null);
  const overlayProps = useWebsiteOverlayProps();

  if (rows.length === 0) {
    return (
      <EmptyState
        icon={<CalendarClock size={22} />}
        title="暂无符合条件的公开班期"
        description="请尝试切换运输方式（空运 / 水运 / 铁运 / 公路）或调整起讫地检索条件。"
      />
    );
  }

  return (
    <>
      <div className="mm-guide-actions" style={{ marginBottom: 14 }}>
        <span>时刻按原记录显示，Z 表示 UTC。节点当地时区与实时剩余舱位待承接方核实。</span>
        <Button type="button" variant="secondary" size="sm" onClick={retry}>更新班期</Button>
      </div>
      <div className="mm-grid-2">
        {rows.map(row => (
          <article
            key={`${row.id}:${row.version}`}
            className="mm-surface-card mm-surface-card-interactive"
            style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 14 }}
          >
            <div>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 10 }}>
                <Badge tone="neutral" size="sm">{{ air: "空运", water: "水运", rail: "铁路", road: "公路" }[row.mode]} · {row.code}</Badge>
                <Badge tone={row.movementState === "cancelled" ? "danger" : row.movementState === "delayed" ? "warning" : "success"} size="sm">
                  {row.movementState === "cancelled" ? "已取消" : row.movementState === "delayed" ? "已知晚点" : "计划运行"}
                </Badge>
              </div>
              <h3 style={{ margin: "0 0 6px", fontSize: 17, fontWeight: 600 }}>{row.title}</h3>
              <p style={{ margin: "0 0 10px", fontSize: 14.5, fontWeight: 500, color: "var(--foreground)" }}>
                {row.from.title} → {row.to.title}
              </p>
              <div className="mm-meta-row mm-tabular">
                <span>承接企业：{row.enterpriseName}</span>
                <span>出发：{row.departureAt}</span>
                <span>到达：{row.arrivalAt}</span>
                <span>截单：{row.cutoffAt ?? "待承接方确认"}</span>
              </div>
              <div className="mm-notice-box mm-tabular" style={{ marginTop: 12 }}>
                {capacityText(row)}
                <div style={{ marginTop: 4, fontSize: 12 }}>
                  数据来源：{row.source.provider} · 更新于 {row.source.observedAt} · {formatSourceStatus(row.source.connectionStatus)}
                </div>
              </div>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(row)}>
                班期详情与规则
              </Button>
              <Button type="button" variant="primary" size="sm" disabled={!openAt(row, now)} onClick={() => request(row)}>
                {openAt(row, now) ? "申请预订舱位" : "当前停止受理"}
              </Button>
            </div>
          </article>
        ))}
      </div>

      <Drawer open={Boolean(selected)} onOpenChange={open => !open && setSelected(null)}>
        <DrawerContent
          {...overlayProps}
          side="right"
          title={selected ? `${selected.code} · ${selected.title}` : "班期详情"}
          description={selected ? `${selected.from.title} → ${selected.to.title}` : undefined}
        >
          {selected && (
            <div style={{ display: "grid", gap: 18, paddingTop: 8 }}>
              <div className="mm-detail-kv">
                <div className="mm-detail-kv-label">承接服务企业与运行状态</div>
                <div className="mm-detail-kv-value">
                  {selected.enterpriseName} ·{" "}
                  {selected.movementState === "cancelled" ? "本班次已取消" : selected.movementState === "delayed" ? "已知晚点" : "按计划运行"}
                </div>
              </div>

              <div className="mm-grid-2 mm-tabular">
                <div className="mm-detail-kv">
                  <div className="mm-detail-kv-label">计划出发时刻</div>
                  <div className="mm-detail-kv-value">{selected.departureAt}</div>
                </div>
                <div className="mm-detail-kv">
                  <div className="mm-detail-kv-label">预计到达时刻</div>
                  <div className="mm-detail-kv-value">{selected.arrivalAt}</div>
                </div>
                <div className="mm-detail-kv">
                  <div className="mm-detail-kv-label">截单 / 截港时刻</div>
                  <div className="mm-detail-kv-value">{selected.cutoffAt ?? "请提交申请前与企业确认"}</div>
                </div>
                <div className="mm-detail-kv">
                  <div className="mm-detail-kv-label">发布版本</div>
                  <div className="mm-detail-kv-value">第 {selected.version} 版</div>
                </div>
              </div>

              <div className="mm-detail-kv mm-tabular">
                <div className="mm-detail-kv-label">已公布的班次运力</div>
                <div className="mm-detail-kv-value">
                  {capacityText(selected)}
                  <div>{selected.capacityBasis === "confirmed_share" ? "企业已确认采购份额" : selected.capacityBasis === "owned_total" ? "企业自有总量" : selected.capacityBasis === "reported" ? "申报运力" : "来源待核"}，当前可申请量请向企业确认。</div>
                </div>
              </div>

              <div className="mm-detail-kv">
                <div className="mm-detail-kv-label">货物与装载限制</div>
                <div className="mm-detail-kv-value">
                  <div>货类：{selected.cargo || "待核"} · 温控要求：{selected.temperatureRequirements || "待核"}</div>
                  <div>箱型：{selected.containerTypes.join("、") || "待核"} · 危险品：{selected.dangerousGoods === "not_supported" ? "不支持" : selected.dangerousGoods === "supported" ? "已声明支持，需核实申报条件" : "须专项核实"}</div>
                  <div>限重：{selected.maximumWeightTonnes === null ? "待核" : selected.maximumWeightTonnes + " 吨"} · 限容：{selected.maximumVolumeM3 === null ? "待核" : selected.maximumVolumeM3 + " 立方米"}</div>
                </div>
              </div>
              <div className="mm-detail-kv mm-tabular">
                <div className="mm-detail-kv-label">数据提供方与同步状态</div>
                <div className="mm-detail-kv-value">
                  {selected.source.provider}（{formatSourceStatus(selected.source.connectionStatus)}，更新于 {selected.source.observedAt}）
                  <div>{selected.source.confirmation === "confirmed" ? "来源已确认" : selected.source.confirmation === "unconfirmed" ? "来源未确认" : "来源确认状态未知"}。班次动态不能证明货物已装载。</div>
                </div>
              </div>

              <Alert tone="info" title="订舱确认规则">
                提交预订申请后会生成可回查的申请编号；需待承接企业核实舱位并登记正式承运确认号后方为订妥。如遇部分可供或改班调价，需经您再次确认后生效。
              </Alert>

              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  disabled={!openAt(selected, now)}
                  onClick={() => request(selected)}
                >
                  {openAt(selected, now) ? "申请此班期" : "当前不可申请"}
                </Button>
                <Button type="button" variant="secondary" size="md" onClick={retry}>重查当前班期</Button>
                <Button type="button" variant="secondary" size="md"
                  onClick={() => host.navigate({ section: "service", enterpriseId: selected.enterpriseId })}>查看承接企业服务</Button>
                <Button type="button" variant="secondary" size="md"
                  onClick={() => host.enterClient({ routeId: CUSTOMER_COMMUNICATION_ROUTES.subscriptions })}>
                  <Bell size={14} /> 管理业务通知
                </Button>
                <small>可设置本人订单的发运、延误、到达等通知。单个公开班次的动态订阅暂未接通。</small>
              </div>
            </div>
          )}
        </DrawerContent>
      </Drawer>
    </>
  );
}
