/** 多式联运公开官网首页：直接复用 UIArc 官方官网区块（HeroContent / StatsBand / ComparisonTable / FaqSection / CtaSection）。 */
import { useEffect, useState, type FormEvent } from "react";
import {
  Building2,
  ClipboardCheck,
  Download,
  Globe,
  Handshake,
  Layers,
  Newspaper,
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
import { FaqSection, type FaqItem } from "@/registry/blocks/faq-section/faq-section";
import { CtaSection } from "@/registry/blocks/cta-section/cta-section";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { EmptyState } from "@/registry/components/empty-state/empty-state";
import { Input } from "@/registry/components/input/input";
import { RadioCards, type RadioCardOption } from "@/registry/components/radio-cards/radio-cards";
import { Skeleton } from "@/registry/components/skeleton/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/registry/components/tabs/tabs";
import { PublicPortalPage } from "@rental-os/multimodal-core/portal-contracts";
import type { PortalPublicHttp, PortalPublicLocation } from "./public";
import { PortalTransportComparison } from "./transport-comparison";

type PublicPage = ReturnType<typeof PublicPortalPage.parse>;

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
    value: 24,
    suffix: "h",
    label: "全天候在途追踪",
    detail: "发运、换装与到站节点持续同步",
  },
  {
    value: 100,
    suffix: "%",
    label: "分主体独立对账",
    detail: "按签约承运企业独立出账开票",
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

const FAQ_ITEMS: FaqItem[] = [
  {
    id: "anon-tracking",
    question: "未登录可以直接查询货物运踪或办理现场签收吗？",
    answer: "可以。在首页或「物流查询」输入项目号或订单号与查询验证码（或收货手机后 4 位），即可查看发运、中转与到达动态；订单约定的收货人也可通过「现场快捷签收」核验手机短信完成清点与电子签收。",
  },
  {
    id: "dual-mode",
    question: "单主承运与多合同模式有什么区别？",
    answer: "单主承运模式下，货主仅与一家主承运企业签署主合同并由其组织分段委托；多合同模式下，货主按区段与多家承运企业分别签署直接合同，平台按项目号串联全程进度，同时严格隔离各企业的费用、账单与发票主体。",
  },
  {
    id: "schedule-confirm",
    question: "在空运、水运、铁运班期页面提交订舱申请就等于订妥了吗？",
    answer: "不等于。提交后会生成可查询的申请编号，待承运企业审核确认舱位后才会显示已订妥；如遇改班、调价或部分可供，需由货主确认新方案。",
  },
  {
    id: "account-opening",
    question: "新货主如何开通货主中心账号？",
    answer: "点击「申请货主开户」在线提交企业或个人资料，运营审核通过后将为您开通账号；已有账号的客户可直接点击右上角「货主中心 / 登录」进入工作台。",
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
      { label: "分段交接与签收", value: "各换装节点保留交接确认与箱封记录，终到签收后自动完成完工核对。" },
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
      { label: "异常与理赔处理", value: "按实际承运段分别发起改班、理赔或争议，互不影响其余正常运段。" },
      { label: "对账与开票", value: "各承运企业的账单、预收与发票独立核算，互不混账。" },
    ],
  },
};

const WORKFLOW_STAGES = [
  {
    id: "discover",
    tabLabel: "01 班期检索与下单",
    title: "实时检索干线班期与服务，一键转入在线下单",
    desc: "直接对比空运航班、水运船期、铁运班列与合作物流企业；登录货主中心后即可提交单主承运或分段直签需求并获取正式报价。",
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
    title: "在途动态随时可查，现场签收免安装即办",
    desc: "收发货方凭单号和验证码即可查看最新在途动态；收货人通过手机短信验证码即可完成现场清点与电子签收。",
    ctaLabel: "前往物流查询",
    action: "tracking" as const,
  },
  {
    id: "settle",
    tabLabel: "04 独立对账与开票",
    title: "账单、收付核销与发票严格按签约主体独立核算",
    desc: "每笔费用与调整均关联对应合同与履约记录，支持在线对账、逐行异议、开票申请与红蓝票更正，历史档案随时可查。",
    ctaLabel: "进入货主中心",
    action: "client" as const,
  },
];

const CORRIDOR_SHOWCASE = [
  {
    id: "sea-rail" as const,
    caption: "港口码头与铁路专线直装衔接",
    title: "海铁联运大宗通道",
    desc: "覆盖沿海枢纽港与内陆铁路场站，支持整箱与大宗散货的港口换装、班列衔接与箱封追踪。",
    actionLabel: "查询水运船期",
    location: { section: "schedules" as const, mode: "water" },
  },
  {
    id: "cross-border-rail" as const,
    caption: "口岸换装与国际铁路干线发运",
    title: "跨境公铁快线网络",
    desc: "衔接口岸报关、换装转运与末端公路配送，清晰呈现各段承运方、截单时刻与在途状态。",
    actionLabel: "查询铁运班列",
    location: { section: "schedules" as const, mode: "rail" },
  },
  {
    id: "air-road" as const,
    caption: "航空货运干线与区域陆运接驳",
    title: "高时效空陆联运",
    desc: "面向精密制造与高时效货物，整合货运航班时刻、机场货站交接与门到门卡车接驳。",
    actionLabel: "查询空运航班",
    location: { section: "schedules" as const, mode: "air" },
  },
];

function CorridorDiagram({ kind }: { kind: "sea-rail" | "cross-border-rail" | "air-road" }) {
  if (kind === "sea-rail") {
    return (
      <svg className="mm-visual-frame-svg" viewBox="0 0 360 225" fill="none" aria-hidden="true">
        <line x1="36" y1="144" x2="188" y2="144" stroke="currentColor" strokeWidth="2.2" />
        <line x1="36" y1="153" x2="188" y2="153" stroke="currentColor" strokeWidth="1.4" strokeDasharray="6 6" />
        <path d="M188 144 C 236 144, 260 94, 326 78" stroke="currentColor" strokeWidth="2.2" />
        <rect x="44" y="108" width="52" height="26" rx="5" stroke="currentColor" strokeWidth="1.6" fill="var(--surface)" />
        <rect x="104" y="108" width="52" height="26" rx="5" stroke="currentColor" strokeWidth="1.6" fill="var(--surface)" />
        <circle cx="36" cy="144" r="5" fill="currentColor" />
        <circle cx="188" cy="144" r="6" fill="var(--surface)" stroke="currentColor" strokeWidth="2.2" />
        <circle cx="326" cy="78" r="5" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "cross-border-rail") {
    return (
      <svg className="mm-visual-frame-svg" viewBox="0 0 360 225" fill="none" aria-hidden="true">
        <path d="M36 146 L 154 110 L 244 110 L 326 68" stroke="currentColor" strokeWidth="2.2" />
        <line x1="154" y1="74" x2="154" y2="148" stroke="currentColor" strokeWidth="1.4" strokeDasharray="4 4" />
        <line x1="244" y1="74" x2="244" y2="148" stroke="currentColor" strokeWidth="1.4" strokeDasharray="4 4" />
        <circle cx="36" cy="146" r="5" fill="currentColor" />
        <circle cx="154" cy="110" r="6.5" stroke="currentColor" strokeWidth="2.2" fill="var(--surface)" />
        <circle cx="244" cy="110" r="6.5" stroke="currentColor" strokeWidth="2.2" fill="var(--surface)" />
        <circle cx="326" cy="68" r="5" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg className="mm-visual-frame-svg" viewBox="0 0 360 225" fill="none" aria-hidden="true">
      <path d="M36 154 Q 176 36 320 92" stroke="currentColor" strokeWidth="2.2" strokeDasharray="6 5" />
      <line x1="244" y1="138" x2="326" y2="138" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="36" cy="154" r="5" fill="currentColor" />
      <circle cx="320" cy="92" r="6" fill="var(--surface)" stroke="currentColor" strokeWidth="2.2" />
      <circle cx="244" cy="138" r="4.5" fill="currentColor" />
    </svg>
  );
}

export interface PortalHomePageProps {
  http: PortalPublicHttp;
  onNavigateSection: (location: PortalPublicLocation) => void;
  onOpenTracking: (initial?: { orderNo?: string; code?: string }) => void;
  onOpenQuickSign: () => void;
  onOpenRegister: () => void;
  onEnterClient: () => void;
  clientAuthenticated: boolean;
}

export function PortalHomePage({
  http,
  onNavigateSection,
  onOpenTracking,
  onOpenQuickSign,
  onOpenRegister,
  onEnterClient,
  clientAuthenticated,
}: PortalHomePageProps) {
  const [orderNo, setOrderNo] = useState("");
  const [code, setCode] = useState("");
  const [quickError, setQuickError] = useState<string | undefined>();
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
    if (trimmedOrder.length < 3 || trimmedCode.length < 4) {
      setQuickError("请填写联运项目号／主订单号（至少 3 位）及查询验证码／收货手机后 4 位。");
      return;
    }
    setQuickError(undefined);
    onOpenTracking({ orderNo: trimmedOrder, code: trimmedCode });
  };

  return (
    <div>
      <div className="mm-hero-wrap">
        <HeroContent
          layout="split"
          animateIn={false}
          title={"多式联运\n公共信息服务平台"}
          description="汇聚公路、铁路、水运与航空持证运力资源，提供班期检索、全程运踪与线上履约协同，由签约承运企业独立承运结算。"
          primaryAction={{
            label: clientAuthenticated ? "进入货主中心" : "货主中心 / 登录",
            external: true,
            onClick: onEnterClient,
          }}
          secondaryAction={{
            label: "申请货主开户",
            onClick: onOpenRegister,
          }}
          media={
            <div className="mm-hero-track-card">
              <h3>实时查询货物动态</h3>
              <p>输入联运项目号或主订单号及验证码，查看最新发运、中转与到货状态。</p>
              <form className="mm-form-stack" onSubmit={handleQuickTrack}>
                <Input
                  label="联运项目号 / 主订单号"
                  placeholder="例如：MM-2026-0001"
                  value={orderNo}
                  onChange={event => {
                    setOrderNo(event.target.value);
                    if (quickError) setQuickError(undefined);
                  }}
                />
                <Input
                  label="查询验证码 / 收货手机后 4 位"
                  placeholder="请输入 4 位及以上验证码"
                  value={code}
                  onChange={event => {
                    setCode(event.target.value);
                    if (quickError) setQuickError(undefined);
                  }}
                  error={quickError}
                />
                <div className="mm-hero-track-actions">
                  <Button type="submit" variant="primary" size="md" style={{ width: "100%" }}>
                    <Search size={15} />
                    立即查询运踪
                  </Button>
                  <div className="mm-hero-track-footer" style={{ justifyContent: "space-between" }}>
                    <button type="button" className="mm-text-link" onClick={() => onOpenTracking()}>
                      完整运踪查询
                    </button>
                    <button type="button" className="mm-text-link" onClick={onOpenQuickSign}>
                      <ClipboardCheck size={14} /> 收货人快捷签收
                    </button>
                  </div>
                </div>
              </form>
            </div>
          }
        />
      </div>

      <StatsBand
        layout="divided"
        title="全链路联运公共服务网络"
        description="面向大宗重载、集装箱及高时效货类，实现运力协同、节点透明与分主体规范结算。"
        stats={CAPABILITY_STATS}
      />

      <section className="mm-section">
        <div className="mm-container">
          <div className="mm-section-head">
            <div>
              <h2>公开班期与业务服务直达</h2>
              <p>快速检索空水铁干线班期、配套服务与入驻承运企业，随时衔接在线订舱与托运。</p>
            </div>
          </div>
          <div className="mm-grid-4">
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
                title: "现场快捷签收",
                desc: "收货人免安装客户端，凭手机验证码在线清点与电子签收。",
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
              <h2>典型联运通道</h2>
              <p>覆盖大宗商品、跨境班列与高时效货运场景，按货物特性与时效目标灵活组合干线运力。</p>
            </div>
            <Button type="button" variant="secondary" size="sm" onClick={() => onNavigateSection({ section: "external_link" })}>
              <Globe size={14} /> 口岸与外部服务
            </Button>
          </div>
          <div className="mm-grid-3">
            {CORRIDOR_SHOWCASE.map(item => (
              <article
                key={item.id}
                className="mm-surface-card mm-surface-card-interactive"
                style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", gap: 16, padding: 16 }}
              >
                <div style={{ display: "grid", gap: 14 }}>
                  <div className="mm-visual-frame" role="img" aria-label={`${item.title}线路示意图`}>
                    <CorridorDiagram kind={item.id} />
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
            ))}
          </div>
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container" style={{ display: "grid", gap: 24 }}>
          <div className="mm-section-head" style={{ marginBottom: 0 }}>
            <div>
              <h2>按业务场景选择签约与结算模式</h2>
              <p>支持单主承运总包与多段直签并行两种合作方式，切换下方卡片查看责任划分与结算安排。</p>
            </div>
          </div>

          <RadioCards
            layout="grid"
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
                  <Button type="button" variant="secondary" size="sm" onClick={onEnterClient}>
                    进入货主中心下单 <PortalEnterIcon size={15} />
                  </Button>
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
              <h2>从查询班期到结算开票，四步清晰流转</h2>
              <p>点击下方任意步骤，查看对应环节的在线服务与办理入口。</p>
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
            title="四类运输方式对比"
            description="按货物特性与时效目标组合公、铁、水、空区段，同一项目号下透明呈现各段承运方、班期与对账主体。"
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
              <h2>最新动态与平台公告</h2>
              <p>及时了解行业动态、口岸政策与平台服务通知，支持分类筛选与历史归档查阅。</p>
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
            <EmptyState
              icon={<Newspaper size={22} />}
              title="暂无公开发布的新闻动态"
              description="最新行业资讯与平台动态发布后将在此展示。"
              action={<Button type="button" variant="secondary" size="sm" onClick={() => onNavigateSection({ section: "news" })}>进入新闻中心</Button>}
            />
          )}
          {newsState.status === "unavailable" && (
            <EmptyState
              icon={<Newspaper size={22} />}
              title="最新资讯正在同步中"
              description="当前暂无可展示的公开资讯，您可进入新闻中心查看或稍后刷新。"
              action={<Button type="button" variant="secondary" size="sm" onClick={() => onNavigateSection({ section: "news" })}>进入新闻中心查看</Button>}
            />
          )}
        </div>
      </section>

      <section className="mm-section">
        <div className="mm-container">
          <FaqSection
            variant="accordion"
            title="常见问题"
            description="关于货物运踪查询、现场快捷签收、签约模式与货主开户的常见解答。"
            items={FAQ_ITEMS}
            contact={{
              label: "进入货主中心或提交开户申请",
              description: "需要提交定制运输需求、查看账单或发起客服工单？",
              onClick: onEnterClient,
            }}
          />
        </div>
      </section>

      <CtaSection
        variant="centered"
        title="开启更清晰的多式联运协作"
        description="登录货主中心，一站管理您的联运订单、分段签收、往来账单与开票申请。"
        primaryAction={{ label: clientAuthenticated ? "进入货主中心" : "立即登录货主中心", onClick: onEnterClient }}
        secondaryAction={{ label: "申请货主开户", onClick: onOpenRegister }}
        note=""
        faces={[]}
      />
    </div>
  );
}
