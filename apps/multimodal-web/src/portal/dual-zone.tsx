/** 同源双区独立官网外壳沿 UIArc 公共区块，衔接原认证货主中心与现场签收入口。 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { QRCodeCanvas } from "@rc-component/qrcode";
import {
  Building2,
  CalendarClock,
  ClipboardCheck,
  Globe,
  Handshake,
  Layers,
  Megaphone,
  Newspaper,
  Plane,
  Ship,
  Train,
  Truck,
} from "lucide-react";
import { MoveLeftIcon } from "./animated-icons";
import { SiteFooter, type SiteFooterColumn } from "@/registry/blocks/site-footer/site-footer";
import { Alert } from "@/registry/components/alert/alert";
import { AnnouncementBar } from "@/registry/components/announcement-bar/announcement-bar";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { ThemeSwitch, type Theme } from "@/registry/components/theme-switch/theme-switch";
import type { ClientDestination, ClientRoute, ClientView } from "@rental-os/platform-client-contracts";
import { PublicPortalContent } from "@rental-os/multimodal-core/portal-contracts";
import { clientScopeKey } from "@rental-os/platform-client-contracts";
import { clientHash, readClientHash } from "@rental-os/platform-client-web";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import { PortalDirectoryPage } from "./directory-pages";
import { PortalHomePage } from "./home-page";
import { createPortalPublicHost } from "./host";
import { createPortalPublicHttp } from "./http";
import { PortalLoginPage } from "./login-page";
import type { PortalPublicLocation } from "./public";
import { PortalQuickSignPage } from "./quick-sign-page";
import { PortalRegisterPage } from "./register-page";
import { applicantSession, type ApplicantTransport } from "./applicant-session";
import { MultimodalShipperWorkspace } from "./shipper-workspace";
import { PortalSiteHeader, type PortalHeaderItem } from "./site-header";
import { PortalTrackingPage } from "./tracking-page";
import { createPortalPublicUrls, type PortalPublicRoute } from "./urls";
import "@rental-os/platform-client-web/styles.css";
import "./portal.css";

const BASE_PATH = "/portal";
const CORE_PATH = "/api/cores/multimodal";

type ExtendedPublicRoute =
  | { kind: "home" }
  | { kind: "tracking"; orderNo?: string; code?: string }
  | { kind: "quick_sign" }
  | { kind: "register" }
  | PortalPublicRoute;

function isClientHash(hash: string): boolean {
  return hash === "#/" || /^#\/multimodal\.[a-z0-9.-]+(?:\?[^#]*)?$/u.test(hash);
}

function readExtendedRoute(
  urls: ReturnType<typeof createPortalPublicUrls>,
  pathname: string,
  search: string,
): ExtendedPublicRoute | undefined {
  if (pathname === "/" || pathname === "") {
    return { kind: "home" };
  }
  if (pathname === BASE_PATH + "/tracking") return { kind: "tracking" };
  if (pathname === BASE_PATH + "/quick-sign") return { kind: "quick_sign" };
  if (pathname === `${BASE_PATH}/register`) {
    return { kind: "register" };
  }
  return urls.read(`${pathname}${search}`);
}

function PublicTargetView({
  target,
  http,
  onBack,
}: {
  target: { kind: "download" | "external_link"; id: string; revision: number };
  http: ReturnType<typeof createPortalPublicHttp>;
  onBack(): void;
}) {
  const [generation, reload] = useState(0);
  const [state, setState] = useState<{ status: "loading" } | { status: "available"; url: string; provider: string } | { status: "unavailable" }>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: "loading" });
    // 目标回读只返回原号与版本，须先核这一版正文的发布类型，避免把外链当作安装包。
    void http.get(`/public/portal/content/${target.id}`, { archive: false, revision: target.revision }, controller.signal).then(value => {
      const content = PublicPortalContent.parse(value);
      if (content.archived || !content.targetAvailable || content.contentKind !== target.kind || content.target !== target.kind)
        throw new Error("原版本目标不可用");
      return http.readTarget({ id: target.id, revision: target.revision }, controller.signal);
    }).then(result => {
      if (controller.signal.aborted) return;
      const record = result as { status?: string; url?: string; provider?: string };
      if (record.status === "available" && typeof record.url === "string" && typeof record.provider === "string") {
        setState({ status: "available", url: record.url, provider: record.provider });
      } else {
        setState({ status: "unavailable" });
      }
    }).catch(() => {
      if (!controller.signal.aborted) setState({ status: "unavailable" });
    });
    return () => controller.abort();
  }, [http, target.id, target.revision, target.kind, generation]);

  return (
    <section className="mm-section">
      <div className="mm-container" style={{ maxWidth: 680 }}>
        <div className="mm-surface-card" style={{ display: "grid", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <div>
              <Badge tone="neutral">版本 {target.revision}</Badge>
              <h1 style={{ margin: "8px 0 0", fontSize: 22 }}>{target.kind === "download" ? "版本下载核对" : "外部服务核对"}</h1>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={onBack}>返回官网首页</Button>
          </div>
          {state.status === "loading" && <p role="status" style={{ margin: 0, color: "var(--text-secondary)" }}>正在核对当前发布状态…</p>}
          {state.status === "unavailable" && (
            <Alert tone="warning" title="当前链接暂不可用">
              暂时无法核实原发布版本及目标地址。可重试，或返回官网查看其他版本。
              <Button type="button" variant="secondary" size="sm" onClick={() => reload(current => current + 1)}>重新核对</Button>
            </Alert>
          )}
          {state.status === "available" && (
            <div style={{ display: "grid", gap: 12 }}>
              <p style={{ margin: 0, color: "var(--text-secondary)" }}>提供方：{state.provider} · 即将访问 {new URL(state.url).hostname}</p>
              <div>
                <a className="mm-primary-link-btn" href={state.url} referrerPolicy="no-referrer" rel="noreferrer">
                  {target.kind === "download" ? "继续下载" : "继续访问"}
                </a>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export interface MultimodalDualZoneProps {
  readonly tenantCode?: string;
  readonly applicantTransport?: ApplicantTransport;
  readonly view: ClientView;
  readonly registeredClientRoutes: readonly Pick<ClientRoute, "id">[];
  readonly renderClientCenter: () => ReactNode;
  readonly clientSlots?: Pick<ClientShellProps, "renderActionField" | "renderPageSupplement">;
  readonly siteOrigin?: string;
}

import { ChannelContact, useWebsiteChannel, WebsiteBrand, WebsiteMark } from "./channel";
export function MultimodalDualZoneWebsite(props: MultimodalDualZoneProps) {
  const origin = props.siteOrigin ?? (typeof window !== "undefined" ? window.location.origin : "https://localhost");
  return <WebsiteBrand key={`${origin}:${props.tenantCode ?? ""}`} origin={origin} corePath={CORE_PATH} tenantCode={props.tenantCode}>
    <WebsiteBody {...props} />
  </WebsiteBrand>;
}
function WebsiteBody({
  applicantTransport,
  view,
  registeredClientRoutes,
  renderClientCenter,
  clientSlots,
  siteOrigin,
}: MultimodalDualZoneProps) {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  const profile = useWebsiteChannel();
  const owner=snapshot.session.status==="authenticated"?clientScopeKey(snapshot.session.scope):undefined;
  const applicant=useMemo(()=>owner?applicantSession(applicantTransport,owner):undefined,[owner,applicantTransport]);
  const resolvedOrigin = siteOrigin ?? (typeof window !== "undefined" ? window.location.origin : "https://localhost");
  const urls = useMemo(
    () => createPortalPublicUrls({ siteOrigin: resolvedOrigin, basePath: BASE_PATH, corePath: CORE_PATH }),
    [resolvedOrigin],
  );

  const [zone, setZone] = useState<"public" | "client">(() =>
    typeof window !== "undefined" && isClientHash(window.location.hash) ? "client" : "public",
  );
  const [route, setRoute] = useState<ExtendedPublicRoute | undefined>(() =>
    typeof window !== "undefined" ? readExtendedRoute(urls, window.location.pathname, window.location.search) : { kind: "home" },
  );
  const [theme, setTheme] = useState<Theme>("light");
  const mountEpoch = useRef(0);
  const activeRef = useRef(true);
  const returnToApplication=useRef(false);
  useEffect(()=>{
    if(zone!=="client") {returnToApplication.current=false;return;}
    if(!returnToApplication.current || !owner)return;
    returnToApplication.current=false;
    mountEpoch.current+=1;
    window.history.replaceState(null,"",BASE_PATH+"/register");
    setZone("public");
    setRoute({kind:"register"});
  },[zone,owner]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.theme = theme;
    }
  }, [theme]);

  useEffect(() => {
    // 旧的分享地址不触发查询，也不把单号或核验信息继续带进导航历史。
    if ((route?.kind === "tracking" || route?.kind === "quick_sign") && window.location.search && zone === "public") {
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [route, zone]);

  useEffect(() => {
    activeRef.current = true;
    const syncFromWindow = () => {
      mountEpoch.current += 1;
      if (isClientHash(window.location.hash)) {
        setZone("client");
      } else {
        setZone("public");
        setRoute(readExtendedRoute(urls, window.location.pathname, window.location.search));
      }
    };
    window.addEventListener("popstate", syncFromWindow);
    window.addEventListener("hashchange", syncFromWindow);
    return () => {
      activeRef.current = false;
      mountEpoch.current += 1;
      window.removeEventListener("popstate", syncFromWindow);
      window.removeEventListener("hashchange", syncFromWindow);
    };
  }, [urls]);

  const currentEpoch = mountEpoch.current;
  const assertCurrent = () => {
    if (!activeRef.current || mountEpoch.current !== currentEpoch) throw new Error("公开门户挂载已更新");
  };

  const publicHttp = useMemo(
    () =>
      createPortalPublicHttp({
        siteOrigin: resolvedOrigin,
        corePath: CORE_PATH,
        assertCurrent: () => {
          if (!activeRef.current) throw new Error("公开门户已卸载");
        },
      }),
    [resolvedOrigin],
  );

  const navigatePublic = (path: string, next?: ExtendedPublicRoute) => {
    mountEpoch.current += 1;
    window.history.pushState(null, "", path);
    setZone("public");
    const parsed = new URL(path, resolvedOrigin);
    setRoute(next ?? readExtendedRoute(urls, parsed.pathname, parsed.search));
    window.scrollTo({ top: 0, behavior: "instant" });
  };

  const navigateSection = (location: PortalPublicLocation) => {
    navigatePublic(urls.href(location));
  };

  const navigateTracking = (initial?: { orderNo?: string; code?: string }) =>
    navigatePublic(BASE_PATH + "/tracking", { kind: "tracking", orderNo: initial?.orderNo, code: initial?.code });

  const navigateQuickSign = () => navigatePublic(BASE_PATH + "/quick-sign");

  const enterClient = (destination?: ClientDestination) => {
    mountEpoch.current += 1;
    const nextHash = destination ? clientHash(destination) : "#/";
    window.history.pushState(null, "", `/${nextHash}`);
    window.scrollTo({ top: 0, behavior: "instant" });
    setZone("client");
    view.navigate(destination ?? readClientHash(nextHash));
    void view.refreshSession();
  };

  const returnToHome = () => {
    navigatePublic("/");
  };

  if (zone === "client") {
    const authenticated = snapshot.session.status === "authenticated";
    if (authenticated) {
      return (
        <div className="mm-client-zone-wrap" lang="zh-CN">
          {clientSlots ? (
            <MultimodalShipperWorkspace
              view={view}
              theme={theme}
              onThemeChange={next => setTheme(next)}
              onReturnHome={returnToHome}
              onOpenPublicSchedules={() => navigateSection({ section: "schedules" })}
              onOpenPublicOpportunities={() => navigateSection({ section: "opportunity" })}
              onOpenApplications={applicantTransport?()=>navigatePublic(BASE_PATH+"/register"):undefined}
              renderActionField={clientSlots.renderActionField}
              renderPageSupplement={clientSlots.renderPageSupplement}
            />
          ) : (
            renderClientCenter()
          )}
        </div>
      );
    }
    return (
      <div className="mm-client-zone-wrap" lang="zh-CN">
        <div className="mm-client-zone-bar">
          <button type="button" className="mm-client-zone-bar-left" title={profile.brandName} onClick={returnToHome}
            aria-label={`${profile.brandName}，返回官网首页`}>
            <WebsiteMark />
            <span className="mm-client-zone-title">{profile.brandName}</span>
          </button>
          <div className="mm-client-zone-bar-right">
            <ThemeSwitch theme={theme} onThemeChange={next => setTheme(next)} iconOnly />
            <Button type="button" variant="secondary" size="sm" onClick={returnToHome}
              className="mm-login-return" aria-label="返回官网" title="返回官网">
              <MoveLeftIcon size={15} /><span className="mm-login-return-label">返回官网</span>
            </Button>
          </div>
        </div>
        <PortalLoginPage
          view={view}
          snapshot={snapshot}
          onOpenRegister={() => navigatePublic(`${BASE_PATH}/register`)}
          onOpenTracking={() => navigateTracking()}
        />
      </div>
    );
  }

  const publicHost =
    route?.kind === "view"
      ? createPortalPublicHost({
          urls,
          http: publicHttp,
          location: route.location,
          registeredClientRoutes,
          assertCurrent,
          navigate: navigatePublic,
          enterClient,
          renderQr: url => (
            <div style={{ display: "grid", gap: 10, justifyItems: "center", padding: "8px 0" }}>
              <div
                style={{
                  padding: 8,
                  borderRadius: 14,
                  border: "1px solid var(--border)",
                  background: "#ffffff",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <QRCodeCanvas value={url} size={192} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000"
                  role="img" aria-label="当前发布版本二维码" />
              </div>
              <div className="mm-tabular" style={{ fontSize: 12, color: "var(--text-secondary)", wordBreak: "break-all" }}>
                {url}
              </div>
            </div>
          ),
        })
      : undefined;

  const clientLabel =
    snapshot.session.status === "authenticated"
      ? "进入货主中心"
      : "货主中心 / 登录";

  const currentNav =
    route?.kind === "home"
      ? "home"
      : route?.kind === "tracking" || route?.kind === "quick_sign"
        ? "tracking"
        : route?.kind === "view"
          ? route.location.section === "schedules"
            ? "schedules"
            : route.location.section === "news" || route.location.section === "announcement"
              ? "news"
              : route.location.section === "download"
                ? "download"
                : "services"
          : undefined;

  const headerItems: PortalHeaderItem[] = [
    { value: "home", label: "首页" },
    { value: "tracking", label: "物流查询" },
    {
      value: "schedules",
      label: "公开班期",
      links: [
        { label: "空运航班查询", description: "货运航班时刻、起降机场与可用舱位", icon: <Plane size={28} strokeWidth={1.6} /> },
        { label: "水运船期查询", description: "船公司航次、挂靠港与截港时间", icon: <Ship size={28} strokeWidth={1.6} /> },
        { label: "铁运班列查询", description: "国内与跨境货运班列及车皮箱位", icon: <Train size={28} strokeWidth={1.6} /> },
        { label: "公路班次查询", description: "公路干线班次与企业线路", icon: <Truck size={28} strokeWidth={1.6} /> },
        { label: "全部公开班期", description: "公路、铁路、水运与空运班期查询", icon: <CalendarClock size={28} strokeWidth={1.6} /> },
      ],
    },
    {
      value: "services",
      label: "业务与合作",
      links: [
        { label: "业务服务目录", description: "运输方案、仓储、保险、报关与咨询", icon: <Layers size={28} strokeWidth={1.6} /> },
        { label: "合作企业展示", description: "入驻承运与物流服务企业简介", icon: <Building2 size={28} strokeWidth={1.6} /> },
        { label: "企业合作机会", description: "物流、技术与仓储资源合作招募", icon: <Handshake size={28} strokeWidth={1.6} /> },
        { label: "现场签收", description: "进入货主中心核对原批次，查看短信通道接入状态", icon: <ClipboardCheck size={28} strokeWidth={1.6} /> },
        { label: "综合外部服务", description: "口岸、通关与常用外部工具入口", icon: <Globe size={28} strokeWidth={1.6} /> },
      ],
    },
    {
      value: "news",
      label: "资讯公告",
      links: [
        { label: "最新动态与新闻", description: "行业资讯、市场动态与历史归档", icon: <Newspaper size={28} strokeWidth={1.6} /> },
        { label: "平台公告", description: "重要通知与服务窗口公告", icon: <Megaphone size={28} strokeWidth={1.6} /> },
      ],
    },
    { value: "download", label: "应用下载" },
  ];

  const footerColumns: SiteFooterColumn[] = [
    {
      title: "公开查询工具",
      links: [
        { label: "物流运踪查询" },
        { label: "现场签收" },
        { label: "空运航班查询" },
        { label: "水运船期查询" },
        { label: "铁运班列查询" },
        { label: "公路班次查询" },
      ],
    },
    {
      title: "服务与生态",
      links: [
        { label: "业务服务目录" },
        { label: "合作企业展示" },
        { label: "企业合作机会" },
        { label: "综合外部服务" },
      ],
    },
    {
      title: "货主与资讯",
      links: [
        { label: "最新动态与新闻" },
        { label: "平台公告" },
        { label: "客户端下载" },
        { label: "申请开户" },
      ],
    },
  ];

  const handleHeaderNavigate = (dest: { label: string; section?: string }) => {
    if (dest.label === "首页") return returnToHome();
    if (dest.label === "现场签收") return navigateQuickSign();
    if (dest.label.includes("运踪") || dest.label === "物流查询") return navigateTracking();
    if (dest.label === "应用下载" || dest.label === "客户端下载") return navigateSection({ section: "download" });
    if (dest.label.includes("空运航班")) return navigateSection({ section: "schedules", mode: "air" });
    if (dest.label.includes("水运船期")) return navigateSection({ section: "schedules", mode: "water" });
    if (dest.label.includes("铁运班列")) return navigateSection({ section: "schedules", mode: "rail" });
    if (dest.label.includes("公路班次")) return navigateSection({ section: "schedules", mode: "road" });
    if (dest.label.includes("公开班期") || dest.section === "schedules") return navigateSection({ section: "schedules" });
    if (dest.label.includes("业务服务")) return navigateSection({ section: "service" });
    if (dest.label.includes("合作企业")) return navigateSection({ section: "enterprise" });
    if (dest.label.includes("企业合作")) return navigateSection({ section: "opportunity" });
    if (dest.label.includes("综合外部服务")) return navigateSection({ section: "external_link" });
    if (dest.label.includes("平台公告")) return navigateSection({ section: "announcement" });
    if (dest.label.includes("最新动态") || dest.section === "news") return navigateSection({ section: "news" });
    if (dest.label.includes("开户")) return navigatePublic(`${BASE_PATH}/register`);
  };

  return (
    <div className="mm-portal-root" lang="zh-CN">
      {(profile.noticeSchedules || profile.noticeSign || profile.noticeApply) && <AnnouncementBar
        id="mm-portal-top-notice-v1"
        tone="neutral"
        controls
        dismissible
        label="平台服务动态"
        messages={[
          {
            id: "schedules",
            message: profile.noticeSchedules,
            action: { label: "查看班期", onClick: () => navigateSection({ section: "schedules" }) },
          },
          {
            id: "quicksign",
            message: profile.noticeSign,
            action: { label: "现场签收", onClick: () => navigateQuickSign() },
          },
          {
            id: "register",
            message: profile.noticeApply,
            action: { label: "申请开户", onClick: () => navigatePublic(`${BASE_PATH}/register`) },
          },
        ].filter(item => item.message)}
      />}
      <PortalSiteHeader
        brandName={profile.brandName}
        items={headerItems}
        current={currentNav}
        onNavigate={handleHeaderNavigate}
        themeControl={<ThemeSwitch theme={theme} onThemeChange={next => setTheme(next)} iconOnly />}
        secondaryAction={{ label: "申请开户", onClick: () => navigatePublic(`${BASE_PATH}/register`) }}
        primaryAction={{ label: clientLabel, onClick: () => enterClient() }}
        label="多式联运官网主导航"
      />

      <main className="mm-portal-main">
        {route?.kind === "home" ? (
          <PortalHomePage
            http={publicHttp}
            onNavigateSection={navigateSection}
            onOpenTracking={navigateTracking}
            onOpenQuickSign={() => navigateQuickSign()}
            onOpenRegister={() => navigatePublic(`${BASE_PATH}/register`)}
            onEnterClient={() => enterClient()}
            hasAssistantRoute={route=>view.runtime.routes.some(item=>item.id==="multimodal."+route)}
            onOpenAssistant={route=>{
              const target = view.runtime.routes.find(item=>item.id==="multimodal."+route);
              if (target) enterClient({routeId:target.id,params:{}});
            }}
            clientAuthenticated={snapshot.session.status === "authenticated"}
            clientName={snapshot.session.status === "authenticated" && !snapshot.sessionBusy ? snapshot.session.displayName : undefined}
          />
        ) : route?.kind === "tracking" ? (
          <PortalTrackingPage
            key={currentEpoch}
            initialOrderNo={route.orderNo}
            initialCode={route.code}
            onBackHome={returnToHome}
            onEnterClientTracking={() => enterClient({ routeId: "multimodal.transport-orders" })}
            onOpenQuickSign={() => navigateQuickSign()}
          />
        ) : route?.kind === "quick_sign" ? (
          <PortalQuickSignPage
            onBackHome={returnToHome}
            onEnterClient={() => enterClient({ routeId: "multimodal.transport-exception-orders" })}
          />
        ) : route?.kind === "register" ? (
          <PortalRegisterPage key={owner??snapshot.session.status} applicant={applicant}
            onBackHome={returnToHome} onEnterLogin={() => {returnToApplication.current=!owner;enterClient();}} />
        ) : publicHost ? (
          <PortalDirectoryPage
            key={currentEpoch}
            host={publicHost}
            onBackHome={returnToHome}
            onOpenQuickSign={() => navigateQuickSign()}
          />
        ) : route?.kind === "target" ? (
          <PublicTargetView key={currentEpoch} target={route.target} http={publicHttp} onBack={returnToHome} />
        ) : (
          <section className="mm-section">
            <div className="mm-container" style={{ maxWidth: 680 }}>
              <div className="mm-surface-card" style={{ display: "grid", gap: 14 }}>
                <h1 style={{ margin: 0, fontSize: 22 }}>当前页面地址不可用</h1>
                <p style={{ margin: 0, color: "var(--text-secondary)" }}>请从官网首页或顶部导航重新选择需要浏览的栏目。</p>
                <div>
                  <Button type="button" variant="primary" size="md" onClick={returnToHome}>返回官网首页</Button>
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      <ChannelContact includeAddress />
      <SiteFooter
        className="mm-site-footer"
        variant="columns"
        brand={{
          name: profile.brandName,
          mark: <WebsiteMark />,
        }}
        tagline={profile.footer}
        columns={footerColumns}
        newsletter={null}
        legal={[{ label: "运踪查询" }, { label: "现场签收" }, { label: "进入货主中心" }]}
        socials={[]}
        status={null}
        year={new Date().getFullYear()}
        onNavigate={link => {
          if (link.label === profile.brandName) return returnToHome();
          if (link.label === "进入货主中心") return enterClient();
          if (link.label === "运踪查询") return navigateTracking();
          if (link.label === "现场签收") return navigateQuickSign();
          handleHeaderNavigate({ label: link.label });
        }}
      />
      {[profile.operator,profile.filing,profile.policeFiling].some(Boolean) && <div className="mm-container mm-channel-info">
        {[profile.operator,profile.filing,profile.policeFiling].map((item,i) => item && <span key={i}>{item}</span>)}
      </div>}
    </div>
  );
}
