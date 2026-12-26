import { AssistantGuide } from "./assistant-guide";
import { useChannelPhoto, useWebsiteChannel } from "./channel";
/** 多式联运公开官网首页：直接复用 UIArc 官方官网区块（HeroContent / StatsBand / ComparisonTable / FaqSection / CtaSection）。 */
import { useEffect, useState, type FormEvent } from "react";
import {
  Building2,
  ClipboardCheck,
  Download,
  Globe,
  Handshake,
  Layers,
  Plane,
  Route,
  Search,
  ShieldCheck,
  Ship,
  Train,
} from "lucide-react";
import { ChevronGlideIcon, DiagonalArrowIcon, MoveRightIcon, PortalEnterIcon } from "./animated-icons";
import { HeroContent } from "@/registry/blocks/hero-section/hero-content";
import { StatsBand, type Stat } from "@/registry/blocks/stats-band/stats-band";
import type { ComparisonColumn, ComparisonSection } from "@/registry/blocks/comparison-table/comparison-table";
import { FaqSection } from "@/registry/blocks/faq-section/faq-section";
import { CtaSection } from "@/registry/blocks/cta-section/cta-section";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { Alert } from "@/registry/components/alert/alert";
import { Input } from "@/registry/components/input/input";
import { RadioCards, type RadioCardOption } from "@/registry/components/radio-cards/radio-cards";
import { Skeleton } from "@/registry/components/skeleton/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/registry/components/tabs/tabs";
import { PublicPortalPage } from "@rental-os/multimodal-core/portal-contracts";
import type { PortalPublicHttp, PortalPublicLocation } from "./public";
import { PortalTransportComparison } from "./transport-comparison";

type PublicPage = ReturnType<typeof PublicPortalPage.parse>;

// 公告条只显示原发布列表中的有效版本。到期收起，重新打开详情仍按版本核对撤稿。
function HomeAnnouncement({ http, onNavigateSection }: Pick<PortalHomePageProps, "http" | "onNavigateSection">) {
  const [notice, setNotice] = useState<PublicPage["rows"][number]>();
  useEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    setNotice(undefined);
    void http.get("/public/portal/content", { contentKind: "announcement", offset: 0, limit: 1, archive: false, sort: "public" }, controller.signal)
      .then(raw => {
        if (controller.signal.aborted) return;
        const item = PublicPortalPage.parse(raw).rows[0];
        if (!item || item.archived || item.contentKind !== "announcement" || Date.parse(item.publishedAt) > Date.now()) return;
        const remaining = () => {
          if (controller.signal.aborted || !item.expiresAt) return;
          const delay = Date.parse(item.expiresAt) - Date.now();
          if (delay <= 0) setNotice(undefined);
          else timer = window.setTimeout(remaining, Math.min(delay, 2147483647));
        };
        setNotice(item);
        remaining();
      }).catch(() => { if (!controller.signal.aborted) setNotice(undefined); });
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [http]);
  if (!notice) return null;
  return <div className="mm-container mm-home-announcement">
    <Badge tone="info" size="sm">平台公告</Badge>
    <button type="button" className="mm-text-link" onClick={() => onNavigateSection({ section: "announcement", id: notice.id, revision: notice.revision })}>
      {notice.title}
    </button>
  </div>;
}

const CAPABILITY_STATS: Stat[] = [
  {
    value: 4,
    suffix: " 类",
    label: "公铁水空联运",
    detail: "干线运力与港站枢纽顺畅衔接",
  },
  {
    value: 2,
    suffix: " 种",
    label: "灵活签约模式",
    detail: "单主承运总包与多段直签并行",
  },
  {
    value: 2,
    suffix: " 项",
    label: "受限运踪查询",
    detail: "单号和收货手机后 4 位",
  },
  {
    value: 4,
    suffix: " 项",
    label: "逐批核对交付数量",
    detail: "实收、拒收、短少与破损",
  },
];

const MODE_COLUMNS: ComparisonColumn[] = [
  { id: "road", name: "公路干线", caption: "门到门 / 首末接驳", highlight: true },
  { id: "rail", name: "铁路班列", caption: "大宗 / 中欧跨境班列" },
  { id: "sea", name: "水运航线", caption: "内河 / 沿海 / 远洋船期" },
  { id: "air", name: "空运货运", caption: "高时效航空干线" },
];

const MODE_SECTIONS: ComparisonSection[] = [
  {
    id: "schedule-and-booking",
    title: "班期查询与订舱规则",
    rows: [
      {
        id: "public-schedule",
        feature: "公开班期与截单时间",
        hint: "标明数据提供方、当地时区与来源更新时间",
        values: { road: "按线路与企业发车计划", rail: "班列站点与车皮/箱位配额", sea: "船名航次、挂靠港与截港", air: "航班号、机场时刻与舱位" },
      },
      {
        id: "quota-truth",
        feature: "舱位确认规则",
        hint: "舱位申请需承运方确认后生效，状态清晰区分",
        values: { road: true, rail: true, sea: true, air: true },
      },
      {
        id: "partial-confirm",
        feature: "部分可供与改班二次确认",
        hint: "出现改班或调价时，需货主再次确认后生效",
        values: { road: true, rail: true, sea: true, air: true },
      },
    ],
  },
  {
    id: "tracking-and-settlement",
    title: "在途运踪与对账结算",
    rows: [
      {
        id: "tracking-source",
        feature: "节点位置与外部来源",
        values: { road: "场站交接 + 车队定位", rail: "站段节点 + 跨境口岸换装", sea: "港口动态 + 获权 AIS/船期", air: "起降事件 + 航空运单动态" },
      },
      {
        id: "separate-billing",
        feature: "按签约企业独立对账开票",
        hint: "各承运主体独立出账，往来账目清晰可核",
        values: { road: true, rail: true, sea: true, air: true },
      },
    ],
  },
];

const CONTRACTING_MODES: RadioCardOption[] = [
  {
    value: "single",
    label: "单主承运总包模式",
    description: "一份主合同覆盖全程公铁水空各段，由单一主承运人统筹分段转运与全程交付。",
    meta: "一票到底 · 单主体结算",
    icon: <ShieldCheck size={18} />,
  },
  {
    value: "multi",
    label: "多直接合同并行模式",
    description: "按运段分别与实际承运企业签约，各段合同、签收与发票严格按签约主体隔离。",
    meta: "分段直签 · 主体独立开票",
    icon: <Route size={18} />,
  },
];

const CONTRACTING_DETAILS: Record<string, { title: string; summary: string; items: { label: string; value: string }[] }> = {
  single: {
    title: "一次签约、全程责任清晰的联运总包",
    summary: "适合希望减少多方协调成本的货主企业：由主承运人负责各段承运衔接、场站换装与全程时效追踪。",
    items: [
      { label: "合同与委托关系", value: "货主与主承运方签署一份联运主合同，分段转运全程清晰记录。" },
      { label: "分段交接与签收", value: "按交付批次核对数量和箱封记录，签收后可查看原回执与合同履行状态。" },
      { label: "异常与理赔处理", value: "由主承运人统一受理延误、货损与改班确认，责任归属可追溯到具体运段。" },
      { label: "对账与开票", value: "统一由主承运方出具账单与发票，附加费与调整均附清晰依据。" },
    ],
  },
  multi: {
    title: "多承运方分工承运，账单发票各自清晰",
    summary: "适合已有固定铁路／船公司／车队合作资源的大宗或外贸货主，在同一联运项目下统筹监控各段进度。",
    items: [
      { label: "合同与委托关系", value: "项目下各运段分别与对应物流企业签约，报价与变更互不覆盖。" },
      { label: "分段交接与签收", value: "跨企业交接由双方在线确认并记录货权交接，责任边界清晰。" },
      { label: "异常与理赔处理", value: "按实际承运段发起改班、索赔或争议，按关联合同核对影响和处理进度。" },
      { label: "对账与开票", value: "各承运企业的账单、预收与发票独立核算，互不混账。" },
    ],
  },
};

const WORKFLOW_STAGES = [
  {
    id: "discover",
    tabLabel: "01 班期检索与下单",
    title: "实时检索干线班期与服务，一键转入在线下单",
    desc: "对比公开班期和合作企业。登录后先提交运输需求，再按项目选择签约方式，等待承运企业发布正式报价。",
    ctaLabel: "查看公开班期",
    action: "schedules" as const,
  },
  {
    id: "dispatch",
    tabLabel: "02 分段配载与交接",
    title: "换装、装箱与场站交接全程有据可查",
    desc: "发运、换装、铁路装车、港口装船与末端接驳全程记录实际时间、箱封号与双签确认，让每次交接清清楚楚。",
    ctaLabel: "了解合作企业",
    action: "enterprise" as const,
  },
  {
    id: "track",
    tabLabel: "03 在途运踪与签收",
    title: "核对在途动态与原批次签收",
    desc: "凭合同号或运单号和收货手机后四位核对公开运踪，登录货主中心查看本人待签收批次和原签收回执。",
    ctaLabel: "前往物流查询",
    action: "tracking" as const,
  },
  {
    id: "settle",
    tabLabel: "04 独立对账与开票",
    title: "账单、收付核销与发票严格按签约主体独立核算",
    desc: "每笔费用与调整均关联对应合同与履约记录，支持在线对账、逐行异议、开票申请与红蓝票更正，历史档案随时可查。",
    ctaLabel: "核对本人的账单与发票",
    action: "client" as const,
  },
];

const CORRIDOR_SHOWCASE = [
  {
    id: "sea-rail" as const,
    photo: new URL("./corridors/sea-rail.webp", import.meta.url).href,
    actionLabel: "查询水运船期",
    location: { section: "schedules" as const, mode: "water" },
  },
  {
    id: "cross-border-rail" as const,
    photo: new URL("./corridors/rail.webp", import.meta.url).href,
    actionLabel: "查询铁运班列",
    location: { section: "schedules" as const, mode: "rail" },
  },
  {
    id: "air-road" as const,
    photo: new URL("./corridors/air.webp", import.meta.url).href,
    actionLabel: "查询空运航班",
    location: { section: "schedules" as const, mode: "air" },
  },
];

export interface PortalHomePageProps {
  http: PortalPublicHttp;
  onNavigateSection: (location: PortalPublicLocation) => void;
  onOpenTracking: (initial?: { orderNo?: string; code?: string }) => void;
  onOpenQuickSign: () => void;
  onOpenRegister: () => void;
  onEnterClient: () => void;
  onOpenAssistant: (route:string) => void;
  hasAssistantRoute: (route:string) => boolean;
  clientAuthenticated: boolean;
  clientName?: string;
}

export function PortalHomePage({
  http,
  onNavigateSection,
  onOpenTracking,
  onOpenQuickSign,
  onOpenRegister,
  onEnterClient, onOpenAssistant, hasAssistantRoute,
  clientAuthenticated, clientName,
}: PortalHomePageProps) {
  const profile = useWebsiteChannel();
  const closingPhoto = useChannelPhoto(profile.closingImage);
  const [orderNo, setOrderNo] = useState("");
  const [code, setCode] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const [contractMode, setContractMode] = useState<string>("single");
  const [activeStage, setActiveStage] = useState<string>("discover");
  const [newsState, setNewsState] = useState<
    { status: "loading" } | { status: "ready"; page: PublicPage } | { status: "unavailable" }
  >({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    void http
      .get("/public/portal/content", { contentKind: "news", offset: 0, limit: 3, sort: "latest", archive: false, windowDays: "7" }, controller.signal)
      .then(raw => {
        if (controller.signal.aborted) return;
        setNewsState({ status: "ready", page: PublicPortalPage.parse(raw) });
      })
      .catch(() => {
        if (!controller.signal.aborted) setNewsState({ status: "unavailable" });
      });
    return () => controller.abort();
  }, [http]);

  const handleQuickTrack = (event: FormEvent) => {
    event.preventDefault();
    const trimmedOrder = orderNo.trim();
    const trimmedCode = code.trim();
    if (trimmedOrder.length < 3 || trimmedOrder.length > 80 || !/^\d{4}$/u.test(trimmedCode)) {
      setShowErrors(true);
      return;
    }
    setShowErrors(false);
    onOpenTracking({ orderNo: trimmedOrder, code: trimmedCode });
  };

  return (
    <div style={closingPhoto}>
      <HomeAnnouncement http={http} onNavigateSection={onNavigateSection} />
      <div className="mm-hero-wrap">
        <img className="mm-hero-terminal" src={profile.heroImage || new URL("./corridors/terminal.webp", import.meta.url).href}
          onError={event => { if (event.currentTarget.getAttribute("src") === profile.heroImage) event.currentTarget.src = new URL("./corridors/terminal.webp", import.meta.url).href; }}
          alt="" fetchPriority="high" width="1680" height="945" />
        <HeroContent
          layout="split"
          animateIn={false}
          title={profile.headline + "\n" + profile.subheading}
          description={clientAuthenticated && clientName ? "当前货主账号 · " + clientName + "　" + profile.introduction : profile.introduction}
          primaryAction={{
            label: clientAuthenticated ? "进入货主中心" : "货主中心 / 登录",
            external: true,
            onClick: onEnterClient,
          }}
          secondaryAction={{
            label: "申请开户",
            onClick: onOpenRegister,
          }}
          media={
            <div className="mm-hero-track-card">
              <h3>查询货物动态</h3>
              <p>核对已公开的发运、中转和到货记录。</p>
              <form className="mm-form-stack" onSubmit={handleQuickTrack}>
                <Input
                  label="合同内部单号 / 运单号" maxLength={80}
                  placeholder="例如：MM-2026-0001"
                  value={orderNo}
                  error={showErrors && orderNo.trim().length < 3 ? "请输入至少 3 位合同内部单号或运单号" : undefined}
                  onChange={event => setOrderNo(event.target.value)}
                />
                <Input
                  label="收货手机后 4 位" inputMode="numeric" maxLength={4} autoComplete="off"
                  placeholder="请输入 4 位数字"
                  value={code}
                  onChange={event => setCode(event.target.value)}
                  error={showErrors && !/^\d{4}$/u.test(code.trim()) ? "请输入收货手机后 4 位数字" : undefined}
                />
                <div className="mm-hero-track-actions">
                  <Button type="submit" variant="primary" size="md" style={{ width: "100%" }}>
                    <Search size={15} />
                    立即查询运踪
                  </Button>
                  <div className="mm-hero-track-footer" style={{ justifyContent: "space-between" }}>
                    <button type="button" className="mm-text-link" onClick={() => onNavigateSection({ section: "schedules" })}>
                      查询公开班期
                    </button>
                    <button type="button" className="mm-text-link" onClick={onOpenQuickSign}>
                      <ClipboardCheck size={14} /> 收货人现场签收
                    </button>
                  </div>
                </div>
              </form>
            </div>
          }
        />
      </div>

      <div className="mm-container mm-home-assistant">
        <img src={profile.assistantImage || new URL("./corridors/crossing.webp", import.meta.url).href} alt="" width="910" height="426" loading="lazy"
          onError={event => { if (event.currentTarget.getAttribute("src") === profile.assistantImage) event.currentTarget.src = new URL("./corridors/crossing.webp", import.meta.url).href; }} />
        <AssistantGuide home open={onOpenAssistant} available={hasAssistantRoute} />
      </div>

      <StatsBand
        className="mm-network"
        layout="divided"
        title={profile.serviceTitle}
        description={profile.serviceIntro}
        stats={CAPABILITY_STATS}
      />

      <section className="mm-section">
        <div className="mm-container">
          <div className="mm-section-head">
            <div>
              <h2>{profile.sections[0].title}</h2>
              <p>{profile.sections[0].description}</p>
            </div>
          </div>
          <div className="mm-grid-4 mm-service-tiles">
            {[
              {
                icon: <Plane size={24} strokeWidth={1.65} />,
                code: "air",
                title: "空运航班查询",
                desc: "按起讫机场与班号查询货运航班时刻、截单与可核舱位。",
                onClick: () => onNavigateSection({ section: "schedules", mode: "air" }),
              },
              {
                icon: <Ship size={24} strokeWidth={1.65} />,
                code: "water",
                title: "水运船期查询",
                desc: "查询船公司航次、挂靠港顺序、截港时刻与可用箱位。",
                onClick: () => onNavigateSection({ section: "schedules", mode: "water" }),
              },
              {
                icon: <Train size={24} strokeWidth={1.65} />,
                code: "rail",
                title: "铁运班列查询",
                desc: "查询国内及跨境货运班列、换装口岸与车皮箱位配额。",
                onClick: () => onNavigateSection({ section: "schedules", mode: "rail" }),
              },
              {
                icon: <Layers size={24} strokeWidth={1.65} />,
                code: "service",
                title: "业务服务目录",
                desc: "运输方案、仓储、保险、报关与定制组合服务目录。",
                onClick: () => onNavigateSection({ section: "service" }),
              },
              {
                icon: <Building2 size={24} strokeWidth={1.65} />,
                code: "enterprise",
                title: "合作企业展示",
                desc: "平台入驻承运与物流企业简介、主营线路与公开联系方式。",
                onClick: () => onNavigateSection({ section: "enterprise" }),
              },
              {
                icon: <Handshake size={24} strokeWidth={1.65} />,
                code: "opportunity",
                title: "企业合作机会",
                desc: "物流企业、技术服务商与仓储资源合作招募及在线提案。",
                onClick: () => onNavigateSection({ section: "opportunity" }),
              },
              {
                icon: <ClipboardCheck size={24} strokeWidth={1.65} />,
                code: "quicksign",
                title: "现场签收",
                desc: "在货主中心核对原批次并办理签收，短信通道显示当前接入状态。",
                onClick: onOpenQuickSign,
              },
              {
                icon: <Download size={24} strokeWidth={1.65} />,
                code: "download",
                title: "客户端与移动服务",
                desc: "获取官方移动客户端版本、安装说明及常用外部通关入口。",
                onClick: () => onNavigateSection({ section: "download" }),
              },
            ].map(item => (
              <button key={item.code} type="button" className="mm-directory-tile" onClick={item.onClick}>
                <div style={{ width: "100%" }}>
                  <div className="mm-directory-tile-head">
                    <span className="mm-directory-tile-icon">{item.icon}</span>
                    <DiagonalArrowIcon size={16} className="mm-directory-tile-arrow" />
                  </div>
                  <h3 style={{ margin: "0 0 6px", fontSize: 16, fontWeight: 600, color: "var(--foreground)" }}>
                    {item.title}
                  </h3>
                  <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: "var(--text-secondary)" }}>
                    {item.desc}
                  </p>
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="mm-section mm-section-muted">
        <div className="mm-container">
          <div className="mm-section-head">
            <div>
              <h2>{profile.sections[1].title}</h2>
              <p>{profile.sections[1].description}</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => onNavigateSection({ section: "external_link" })}>
              <Globe size={14} /> 口岸与外部服务
            </Button>
          </div>
          <div className="mm-grid-3">
            {CORRIDOR_SHOWCASE.map((entry, index) => {
              const config = profile.corridors[index];
              const item = { ...entry, ...config, photo: config.image || entry.photo };
              return (
              <article
                key={item.id}
                className="mm-surface-card mm-surface-card-interactive"
                style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16, padding: 16 }}
              >
                <div style={{ display: "grid", gap: 14 }}>
                  <div className="mm-visual-frame mm-corridor-photo">
                    <img src={item.photo} onError={event => { if (event.currentTarget.src !== entry.photo) event.currentTarget.src = entry.photo; }} alt={item.caption} width={840} height={525} loading="lazy" decoding="async" />
                    <div className="mm-visual-frame-bottom">
                      <span className="mm-visual-caption">{item.caption}</span>
                    </div>
                  </div>
                  <div style={{ padding: "0 4px" }}>
                    <h3 style={{ margin: "0 0 6px", fontSize: 17, fontWeight: 600, color: "var(--foreground)" }}>{item.title}</h3>
                    <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: "var(--text-secondary)" }}>{item.desc}</p>
                  </div>
                </div>
                <div style={{ padding: "0 4px" }}>
                  <Button type="button" variant="ghost" size="sm" onClick={() => onNavigateSection(item.location)}>
                    {item.actionLabel} <DiagonalArrowIcon size={14} />
                  </Button>
                </div>
              </article>
            ); })}
          </div>
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container" style={{ display: "grid", gap: 24 }}>
          <div className="mm-section-head" style={{ marginBottom: 0 }}>
            <div>
              <h2>{profile.sections[2].title}</h2>
              <p>{profile.sections[2].description}</p>
            </div>
          </div>

          <RadioCards
            layout="grid"
            className="mm-contract-options"
            minColumnWidth={280}
            options={CONTRACTING_MODES}
            value={contractMode}
            onValueChange={setContractMode}
            aria-label="多式联运签约模式选择"
          />

          {(() => {
            const detail = CONTRACTING_DETAILS[contractMode] ?? CONTRACTING_DETAILS.single;
            return (
              <div className="mm-detail-panel">
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
                  <div>
                    <h3 style={{ margin: "0 0 6px", fontSize: 19, fontWeight: 600 }}>{detail.title}</h3>
                    <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6 }}>{detail.summary}</p>
                  </div>
                  <div className="mm-guide-actions">
                    {hasAssistantRoute("transport-draft") && <Button type="button" variant="secondary" size="sm" onClick={() => onOpenAssistant("transport-draft")}>
                      起草运输需求 <PortalEnterIcon size={15} />
                    </Button>}
                    {hasAssistantRoute("transport-demands") && <Button type="button" variant="secondary" size="sm" onClick={() => onOpenAssistant("transport-demands")}>
                      从原需求核对项目
                    </Button>}
                  </div>
                </div>
                <div className="mm-detail-kv-grid">
                  {detail.items.map(kv => (
                    <div key={kv.label} className="mm-detail-kv">
                      <div className="mm-detail-kv-label">{kv.label}</div>
                      <div className="mm-detail-kv-value">{kv.value}</div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      </section>

      <section className="mm-section mm-section-muted">
        <div className="mm-container" style={{ display: "grid", gap: 24 }}>
          <div className="mm-section-head" style={{ marginBottom: 0 }}>
            <div>
              <h2>{profile.sections[3].title}</h2>
              <p>{profile.sections[3].description}</p>
            </div>
          </div>

          <div className="mm-detail-panel">
            <Tabs value={activeStage} onValueChange={setActiveStage}>
              <TabsList aria-label="多式联运全链路履约步骤">
                {WORKFLOW_STAGES.map(stage => (
                  <TabsTrigger key={stage.id} value={stage.id}>
                    {stage.tabLabel}
                  </TabsTrigger>
                ))}
              </TabsList>
              {WORKFLOW_STAGES.map(stage => (
                <TabsContent key={stage.id} value={stage.id}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 16,
                      flexWrap: "wrap",
                      paddingTop: 18,
                    }}
                  >
                    <div style={{ maxWidth: 680 }}>
                      <h3 style={{ margin: "0 0 6px", fontSize: 18, fontWeight: 600 }}>{stage.title}</h3>
                      <p style={{ margin: 0, fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.65 }}>{stage.desc}</p>
                    </div>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        if (stage.action === "schedules") onNavigateSection({ section: "schedules" });
                        else if (stage.action === "enterprise") onNavigateSection({ section: "enterprise" });
                        else if (stage.action === "tracking") onOpenTracking();
                        else if (hasAssistantRoute("customer-finance")) onOpenAssistant("customer-finance");
                        else onEnterClient();
                      }}
                    >
                      {stage.ctaLabel} <MoveRightIcon size={15} />
                    </Button>
                  </div>
                </TabsContent>
              ))}
            </Tabs>
          </div>
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container">
          <PortalTransportComparison
            title={profile.sections[5].title}
            description={profile.sections[5].description}
            columns={MODE_COLUMNS}
            sections={MODE_SECTIONS}
            stickyTop={64}
            cta={{ label: "查询公开班期", onClick: () => onNavigateSection({ section: "schedules" }) }}
          />
        </div>
      </section>

      <section className="mm-section mm-section-muted">
        <div className="mm-container">
          <div className="mm-section-head">
            <div>
              <h2>{profile.sections[4].title}</h2>
              <p>{profile.sections[4].description}</p>
            </div>
            <div style={{ display: "flex", gap: 10 }}>
              <Button type="button" variant="secondary" size="sm" onClick={() => onNavigateSection({ section: "announcement" })}>
                平台公告
              </Button>
              <Button type="button" variant="primary" size="sm" onClick={() => onNavigateSection({ section: "news" })}>
                全部资讯 <DiagonalArrowIcon size={14} />
              </Button>
            </div>
          </div>

          {newsState.status === "loading" && (
            <div className="mm-grid-3" role="status" aria-label="正在加载最新资讯">
              {[0, 1, 2].map(idx => (
                <div key={idx} className="mm-surface-card">
                  <Skeleton label="正在加载最新资讯" lines={3} />
                </div>
              ))}
            </div>
          )}
          {newsState.status === "ready" && newsState.page.rows.length > 0 && (
            <div className="mm-grid-3">
              {newsState.page.rows.map(item => (
                <article key={`${item.id}:${item.revision}`} className="mm-surface-card" style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 12 }}>
                  <div>
                    <div className="mm-meta-row" style={{ marginBottom: 8 }}>
                      {item.priority > 0 && <Badge tone="info" size="sm">置顶</Badge>}
                      <span className="mm-tabular">{item.publishedAt ?? "最新发布"}</span>
                    </div>
                    <h3 style={{ margin: "0 0 8px", fontSize: 16, fontWeight: 600, color: "var(--foreground)" }}>{item.title}</h3>
                    <p style={{ margin: 0, fontSize: 13.5, color: "var(--text-secondary)", lineHeight: 1.6 }}>{item.summary}</p>
                  </div>
                  <div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => onNavigateSection({ section: "news", id: item.id, revision: item.revision })}
                    >
                      阅读全文 <ChevronGlideIcon size={14} />
                    </Button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {newsState.status === "ready" && newsState.page.rows.length === 0 && (
            <Alert role="status" title="暂无公开资讯，可在全部资讯中查看归档。" />
          )}
          {newsState.status === "unavailable" && (
            <Alert role="status" title="最新资讯暂时无法加载，请稍后再试。" />
          )}
        </div>
      </section>

      {profile.faq.length > 0 && <section className="mm-section">
        <div className="mm-container">
          <FaqSection
            variant="accordion"
            title={profile.sections[6].title}
            description={profile.sections[6].description}
            items={profile.faq.map((item,i) => ({ ...item, id: String(i) }))}
            contact={{
              label: clientAuthenticated ? "进入货主中心" : "登录货主中心",
              description: "需要提交定制运输需求、查看账单或发起客服工单？",
              onClick: onEnterClient,
            }}
          />
        </div>
      </section>}

      <CtaSection
        className="mm-closing"
        variant="centered"
        title={profile.closingTitle}
        description={profile.closingIntro}
        primaryAction={{ label: clientAuthenticated ? "进入货主中心" : "立即登录货主中心", onClick: onEnterClient }}
        secondaryAction={{ label: "申请开户", onClick: onOpenRegister }}
        note=""
        faces={[]}
      />
    </div>
  );
}
