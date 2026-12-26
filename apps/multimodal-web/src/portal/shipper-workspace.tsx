import { SHIPPER_OVERVIEW } from "../profile";
import { PendingOperations } from "./pending-operations";
import { negotiationText } from "../quote-negotiation";
import { portalInitialValues } from "./portal-fields";
import { ShippingPrompt } from "./shipping-assistant";
import { amountSource } from "../finance/amount-fields";
import { AssistantGuide } from "./assistant-guide";
import { WebsiteMark, useWebsiteChannel, useWebsiteOverlayProps } from "./channel";
/** 多式联运认证货主中心工作台：基于 UIArc 组件体系重构侧栏导航、工作台概览、结构化记录卡片与抽屉式业务表单，完整保留 ClientView 会话与原操作幂等寿命。 */
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Bell,
  CalendarClock,
  ClipboardCheck,
  ChevronRight,
  Compass,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Handshake,
  Inbox,
  LayoutDashboard,
  LogOut,
  MapPin,
  Menu,
  Newspaper,
  MessageSquareWarning,
  Package,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  UserCheck,
} from "lucide-react";
import { DiagonalArrowIcon, MoveLeftIcon } from "./animated-icons";
import { ShipperStructuredFields } from "./shipper-forms";
import {
  extractHeaderShortcutItems,
  isInlineFormRoute,
  ShipperRouteBody,
  shouldShowGenericStatusBar,
} from "./shipper-views";
import { Alert } from "@/registry/components/alert/alert";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { Drawer, DrawerContent } from "@/registry/components/drawer/drawer";
import { EmptyState } from "@/registry/components/empty-state/empty-state";
import { Input } from "@/registry/components/input/input";
import { SearchField } from "@/registry/components/search-field/search-field";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { Select } from "@/registry/components/select/select";
import { Skeleton } from "@/registry/components/skeleton/skeleton";
import { Textarea } from "@/registry/components/textarea/textarea";
import { ThemeSwitch, type Theme } from "@/registry/components/theme-switch/theme-switch";
import {
  ClientError,
  clientErrorText,
  clientActionPending,
  type ClientAction,
  type ClientDestination,
  type ClientItem,
  type ClientLifetime,
  type ClientLocale,
  type ClientPageData,
  type ClientRoute,
  type ClientView,
} from "@rental-os/platform-client-contracts";
import { bindClientBrowser, clientHash } from "@rental-os/platform-client-web";
import { PUBLISHING_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-publishing";
import { PORTAL_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-portal";
import type {
  ClientActionFieldContext,
  ClientEditorActivity,
  ClientPageSupplementContext,
  ClientShellProps,
} from "@rental-os/platform-client-web/customer";
import { PortalBreadcrumb as Breadcrumb } from "./breadcrumb";

export interface MultimodalShipperWorkspaceProps {
  readonly view: ClientView;
  readonly theme: Theme;
  readonly onThemeChange: (next: Theme) => void;
  readonly onReturnHome: () => void;
  readonly onOpenPublicSchedules: () => void;
  readonly onOpenPublicOpportunities?: () => void;
  readonly onOpenApplications?: () => void;
  readonly renderActionField?: ClientShellProps["renderActionField"];
  readonly renderPageSupplement?: ClientShellProps["renderPageSupplement"];
}

interface NavGroupSpec {
  id: string;
  title: string;
  items: {
    shortId: string;
    label?: string;
    icon: ReactNode;
    matchPrefixes?: string[];
  }[];
}

const NAV_GROUPS: NavGroupSpec[] = [
  {
    id: "transport",
    title: "运输",
    items: [
      {
        shortId: "transport-orders",
        label: "我的订单",
        icon: <Package size={16} />,
        matchPrefixes: ["transport-order", "service-delivery", "order-", "delivery-", "exception", "claim-", "waybill-", "tracking"],
      },
      {
        shortId: "transport-exception-orders",
        label: "签收与售后",
        icon: <ClipboardCheck size={16} />,
        matchPrefixes: ["transport-exception", "transport-fulfillment", "transport-delivery-", "transport-receipt-",
          "transport-incident-", "transport-change-", "transport-claim-", "transport-insurance-", "transport-emergency-",
          "transport-origin-return", "transport-reverse-return", "transport-disposition-", "customer-service-evaluation"],
      },
      {
        shortId: "transport-demands",
        label: "我的需求",
        icon: <FileText size={16} />,
        matchPrefixes: ["transport-demand", "transport-draft", "service-draft", "transport-project", "demand-"],
      },
      {
        shortId: "transport-quotes",
        label: "我的报价",
        icon: <FileSpreadsheet size={16} />,
        matchPrefixes: ["transport-quote", "quote-"],
      },
      {
        shortId: "transport-bookings",
        label: "班期申请",
        icon: <CalendarClock size={16} />,
        matchPrefixes: ["transport-booking"],
      },
      {
        shortId: "transport-recurring",
        label: "周期模板",
        icon: <Repeat size={16} />,
        matchPrefixes: ["recurring"],
      },
    ],
  },
  {
    id: "finance",
    title: "账务",
    items: [
      {
        shortId: "customer-finance",
        label: "我的账单",
        icon: <CreditCard size={16} />,
        matchPrefixes: ["finance-", "invoice-", "refund-", "prepaid-", "statement-", "benefit-", "points-", "suggestion-"],
      },
    ],
  },
  {
    id: "communications",
    title: "消息",
    items: [
      {
        shortId: "customer-communications-inbox",
        label: "系统消息",
        icon: <Inbox size={16} />,
        matchPrefixes: ["customer-communications-message", "inbox-", "message-announcement"],
      },
      {
        shortId: "customer-communications-support",
        label: "投诉建议",
        icon: <MessageSquareWarning size={16} />,
        matchPrefixes: ["customer-communications-support-"],
      },
      {
        shortId: "customer-communications-subscriptions",
        label: "消息订阅",
        icon: <Bell size={16} />,
        matchPrefixes: ["customer-communications-subscription", "message-report-", "message-news-"],
      },
    ],
  },
  {
    id: "account",
    title: "账户",
    items: [
      {
        shortId: "profile-account",
        label: "账户资料",
        icon: <UserCheck size={16} />,
        matchPrefixes: ["profile-account-"],
      },
      {
        shortId: "profile-customer-relationships",
        label: "我的货主身份",
        icon: <UserCheck size={16} />,
        matchPrefixes: ["profile-customer-"],
      },
      {
        shortId: "profile-address-books",
        label: "地址簿",
        icon: <MapPin size={16} />,
        matchPrefixes: ["profile-address", "transport-address"],
      },
      {
        shortId: PORTAL_CLIENT_ROUTES.content,
        label: "资讯与互动",
        icon: <Newspaper size={16} />,
        matchPrefixes: ["portal-article", "portal-comment", "portal-own-comment"],
      },
      {
        shortId: PORTAL_CLIENT_ROUTES.applications,
        label: "合作申请",
        icon: <Handshake size={16} />,
        matchPrefixes: ["portal-cooperation"],
      },
    ],
  },
];

const SECONDARY_SUB_TABS: Record<string, { shortId: string; label: string }[]> = {
  "customer-communications-subscriptions": [
    { shortId: "customer-communications-subscriptions", label: "业务事件通知" },
    { shortId: PUBLISHING_CLIENT_ROUTES.reports, label: "周期报告订阅" },
    { shortId: PUBLISHING_CLIENT_ROUTES.news, label: "新闻分类订阅" },
  ],
  [PORTAL_CLIENT_ROUTES.content]: [
    { shortId: PORTAL_CLIENT_ROUTES.content, label: "新闻与资讯" },
    { shortId: PORTAL_CLIENT_ROUTES.myComments, label: "我的评论" },
    { shortId: PORTAL_CLIENT_ROUTES.reports, label: "我的举报" },
    { shortId: PORTAL_CLIENT_ROUTES.preferences, label: "资讯偏好" },
  ],
};
const PORTAL_PARENT_ROUTES: Readonly<Record<string, string>> = {
  [PORTAL_CLIENT_ROUTES.article]: PORTAL_CLIENT_ROUTES.content,
  [PORTAL_CLIENT_ROUTES.comments]: PORTAL_CLIENT_ROUTES.content,
  [PORTAL_CLIENT_ROUTES.comment]: PORTAL_CLIENT_ROUTES.content,
  [PORTAL_CLIENT_ROUTES.ownComment]: PORTAL_CLIENT_ROUTES.myComments,
  [PORTAL_CLIENT_ROUTES.application]: PORTAL_CLIENT_ROUTES.applications,
  [PORTAL_CLIENT_ROUTES.cooperation]: PORTAL_CLIENT_ROUTES.applications,
  [PORTAL_CLIENT_ROUTES.task]: PORTAL_CLIENT_ROUTES.applications,
  [PUBLISHING_CLIENT_ROUTES.report]: PUBLISHING_CLIENT_ROUTES.reports,
  [PUBLISHING_CLIENT_ROUTES.reportControls]: PUBLISHING_CLIENT_ROUTES.reports,
  [PUBLISHING_CLIENT_ROUTES.reportControl]: PUBLISHING_CLIENT_ROUTES.reports,
  [PUBLISHING_CLIENT_ROUTES.reportDeliveries]: PUBLISHING_CLIENT_ROUTES.reports,
  [PUBLISHING_CLIENT_ROUTES.createReport]: PUBLISHING_CLIENT_ROUTES.reports,
};

function stripNamespace(routeId: string | undefined): string {
  if (!routeId) return "";
  return routeId.startsWith("multimodal.") ? routeId.slice("multimodal.".length) : routeId;
}

function toFullRouteId(shortId: string, routes: readonly ClientRoute[]): string | undefined {
  const full = `multimodal.${shortId}`;
  if (routes.some(r => r.id === full)) return full;
  if (routes.some(r => r.id === shortId)) return shortId;
  return undefined;
}

function statusBadgeTone(status: string): "success" | "warning" | "danger" | "info" | "neutral" {
  if (/(已确认|已完成|已签收|已生效|已付|已结清|已开票|已通过|正常|启用|已订妥|已核实)/.test(status)) return "success";
  if (/(异常|拒绝|驳回|争议|异议|失败|逾期|退回|取消拒绝|受损)/.test(status)) return "danger";
  if (/(待|草稿|审核中|处理中|部分|未知|暂停|核实中)/.test(status)) return "warning";
  if (/(在途|执行中|已提交|已发运|未读)/.test(status)) return "info";
  return "neutral";
}

function splitDetailSegments(detail: string | undefined): string[] {
  if (!detail) return [];
  return detail
    .split(/\s*(?:·|｜|\||；)\s*/u)
    .map(part => part.trim())
    .filter(Boolean);
}

/** 每版报价单独核对。未归类的同次原字段也要保留，避免新条款被默认忽略。 */
function QuoteReview({ facts, disabled }: { facts: ClientItem[]; disabled: boolean }) {
  const groups = [
    { label: "签约双方、报价版本与有效期", match: /^(seller|buyer|quote-version|validity|state)$/ },
    { label: "本份额的货物、数量与服务范围", match: /^(plan|project-mode|contract-scope|included-service-|route|quote-arrival|[0-9a-f]{8}-)/ },
    { label: "价格行、计费方式、优惠与价税", match: /^(fee-|total|quote-currency)/ },
    { label: "收款账户、付款节点与开票约定", match: /^(account|invoice|payment-|quote-due-|quote-payment)/ },
    { label: "签署、生效与交付条件", match: /^(quote-signature|quote-completion|delivery-method|trunk-formation|use-term-)/ },
    { label: "保险、复磅、损耗与赔偿", match: /^(insurance|compensation|measurement-tolerance-)/ },
    { label: "与上版的差异", match: /^quote-change-/ },
    { label: "其他原始约定与资料", match: /.*/ },
  ];
  const sections = groups.map(group => ({ ...group, items: [] as ClientItem[] }));
  for (const item of facts) sections.find(group => group.match.test(item.id))!.items.push(item);
  return <>
    <Alert tone="info" title="本次仅确认这一份合同">
      请逐项核对。订舱、成团、保单和收发授权以原约定与各自的办理结果为准。未列明的条件请先向签约企业核实。
    </Alert>
    {sections.filter(section => section.items.length).map(section => <section key={section.label} className="mm-ws-line-card">
      <strong>{section.label}</strong>
      <dl className="mm-ws-kv-grid">
        {section.items.map(item => <div className="mm-ws-kv-cell" key={item.id}>
          <dt className="mm-ws-kv-label">{item.title}</dt>
          <dd className="mm-ws-kv-value mm-tabular" style={{ whiteSpace:"pre-line", overflowWrap:"anywhere" }}>
            {[item.status, item.detail].filter(Boolean).join(" · ")}
          </dd>
        </div>)}
      </dl>
      <label><input type="checkbox" required disabled={disabled} /> 已核对{section.label}</label>
    </section>)}
  </>;
}

/** 只复述当前受权页面的原核对项，勾选不替代服务端的版本、范围及成交校验。 */
function ActionReview({ actionId, page, disabled }: { actionId: string; page: ClientPageData; disabled: boolean }) {
  if (actionId === "configure-single-lead" || actionId === "configure-multi-direct") {
    const single = actionId === "configure-single-lead";
    return <Alert tone="info" title={single ? "单主承运 · 全程一份主合同" : "多直接合同 · 逐段签约"}>
      {single ? "各段运输包含在全程范围内，无需逐段重复成交。" : "各段分别核对卖方、报价、付款和开票。未成交的运输段仍需落实。"}
      {page.description}
    </Alert>;
  }
  const quote = actionId === "accept-quote";
  const payment = actionId === "confirm-payment";
  const reward = actionId === "claim-coupon" || actionId === "exchange-points";
  if (!quote && !payment && !reward && actionId !== "submit-demand") return null;
  const facts = page.items.filter(item => payment ? !item.destination || item.destination.routeId.endsWith(".finance-business")
    : reward ? item.id === "points" || (item.id.startsWith("offer-") && item.status === "已选中") : !item.destination);
  if (quote) return <QuoteReview facts={facts} disabled={disabled} />;
  return <section className="mm-ws-line-card">
    <strong>{payment ? "核对各收款企业和金额" : reward ? "本次所选优惠" : "核对本次询价"}</strong>
    {page.description && <p>{page.description}</p>}
    <dl className="mm-ws-kv-grid">
      {facts.map(item => (
        <div className="mm-ws-kv-cell" key={item.id}>
          <dt className="mm-ws-kv-label">{item.title}</dt>
          <dd className="mm-ws-kv-value mm-tabular">{[item.status, item.detail].filter(Boolean).join(" · ")}</dd>
        </div>
      ))}
    </dl>
    <label><input type="checkbox" required disabled={disabled} /> {payment
      ? "已核对各项收款人和金额。本次只确认付款方案，实际付款和到账另行核实。"
      : reward ? "已核对所选规则、有效期与使用条件，确认本次办理。"
      : "我已核对需求内容和询价对象，同意提交本次询价。"}</label>
  </section>;
}

function ActionFormSurface({
  shortRouteId,
  action,
  open,
  inline = false,
  onClose,
  pageItems,
  onNavigate,
  context,
  renderField,
  report,
  blocked,
}: {
  shortRouteId: string;
  action: ClientAction;
  open: boolean;
  inline?: boolean;
  onClose: () => void;
  pageItems: readonly ClientItem[];
  onNavigate: (dest: ClientDestination) => void;
  context: Omit<ClientPageSupplementContext, "onActivityChange">;
  renderField?: ClientShellProps["renderActionField"];
  report(key: string, activity: ClientEditorActivity): void;
  blocked(): boolean;
}) {
  const { view, locale, disabled, generation, routeId } = context;
  const timedQuote = action.id === "accept-quote" || action.id === "request-quote-negotiation";
  const expiry = timedQuote ? Date.parse(context.page.items.find(row => row.id === "validity")?.detail ?? "") : undefined;
  const [pastDeadline, markExpired] = useState(false);
  useEffect(() => {
    if (expiry === undefined) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const remaining = expiry - Date.now();
      markExpired(!Number.isFinite(remaining) || remaining <= 0);
      if (remaining > 0) timer = setTimeout(check, Math.min(remaining, 2147483647));
    };
    check();
    return () => clearTimeout(timer);
  }, [expiry]);
  const missingCharges = (action.id === "decide-statement-lines" || action.id === "submit-invoice")
    && !amountSource(action.id, context.page, context.request);
  const overlayProps = useWebsiteOverlayProps();
  const [draft, setDraft] = useState(() => portalInitialValues(action.id, context));
  const negotiating = action.id === "request-quote-negotiation";
  const message = negotiating ? negotiationText(draft) : "";
  const needsSelection = (action.id === "save-news-subscription" && !(
    draft.enabled === "停用" || draft.enabled === "订阅" && draft.categoryIds)) ||
    (negotiating && (!draft.request?.trim() || message.length > 2000)) ||
    (action.id === "save-preferences" && !draft.enabled) || (action.id === "progress-cooperation" && !draft.state);
  const [activity, setActivity] = useState<ClientEditorActivity>({ dirty: false, busy: false });
  const fields = useRef(new Map<string, ClientEditorActivity>());
  const alive = useRef(true);
  const submitting = useRef(false);
  const currentDraft = useRef(draft);
  const editing = useRef(inline || open);
  const editorRevision = useRef(0);
  const contextRef = useRef(context);

  contextRef.current = context;
  currentDraft.current = draft;
  editing.current = inline || open;

  const current = () =>
    alive.current &&
    !view.getSnapshot().sessionBusy &&
    view.getSnapshot().generation === generation &&
    view.getSnapshot().destination?.routeId === routeId;

  const touched = useRef(false);

  const publish = (nextDraft = currentDraft.current) => {
    const next = {
      dirty: [...fields.current.values()].some(v => v.dirty),
      busy: submitting.current || [...fields.current.values()].some(v => v.busy),
    };
    setActivity(next);
    report(action.id, {
      dirty: (touched.current && Object.values(nextDraft).some(Boolean)) || next.dirty,
      busy: next.busy,
    });
  };

  useLayoutEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      editing.current = false;
      editorRevision.current += 1;
      report(action.id, { dirty: false, busy: false });
    };
  }, [report, action.id]);

  const revisionAtRender = editorRevision.current;
  const currentEditor = () => current() && editing.current && editorRevision.current === revisionAtRender;

  const update = (patch: Readonly<Record<string, string>>, life?: ClientLifetime, silentInit = false) => {
    life?.assertCurrent();
    if (!currentEditor() || contextRef.current.disabled || blocked() || submitting.current) {
      if (life) throw new ClientError("stale");
      return;
    }
    for (const [name, value] of Object.entries(patch)) {
      const field = action.fields?.find(f => f.name === name);
      if (!field || typeof value !== "string" || (field.maxLength !== undefined && value.length > field.maxLength)) {
        if (life) throw new ClientError("unavailable");
        return;
      }
    }
    if (!silentInit) touched.current = true;
    const next = { ...currentDraft.current, ...patch };
    currentDraft.current = next;
    setDraft(next);
    publish(next);
  };

  const requestClose = () => {
    const child = [...fields.current.values()];
    if (submitting.current || child.some(v => v.busy)) return;
    if (
      ((touched.current && Object.values(currentDraft.current).some(Boolean)) || child.some(v => v.dirty)) &&
      !window.confirm("当前表单有未保存的填写内容，确定放弃吗？")
    ) {
      return;
    }
    editing.current = false;
    touched.current = false;
    editorRevision.current += 1;
    currentDraft.current = {};
    setDraft({});
    fields.current.clear();
    publish({});
    onClose();
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (expiry !== undefined && (!Number.isFinite(expiry) || Date.now() >= expiry)) {
      markExpired(true);
      return;
    }
    if (
      !currentEditor() || missingCharges || needsSelection ||
      contextRef.current.disabled ||
      blocked() ||
      submitting.current ||
      [...fields.current.values()].some(v => v.busy)
    ) {
      return;
    }
    submitting.current = true;
    publish();
    void view
      .execute(action.id, { ...currentDraft.current })
      .then(() => {
        if (!current()) return;
        const result = view.getSnapshot().feedback;
        if ((result?.status === "recorded" || result?.status === "unknown") && result.reference.actionId === action.id && result.reference.routeId === routeId) {
          currentDraft.current = {};
          touched.current = false;
          setDraft({});
          fields.current.clear();
          if (!inline) {
            editing.current = false;
            editorRevision.current += 1;
            onClose();
          }
        }
      })
      .finally(() => {
        submitting.current = false;
        if (current()) publish();
      });
  };

  const feedback = view.getSnapshot().feedback;

  const formInner = (
    <form className="mm-form-stack" aria-busy={activity.busy} onSubmit={handleSubmit} style={{ paddingTop: inline ? 0 : 8 }}>
      {(!action.fields || action.fields.length === 0) && !["claim-coupon", "exchange-points"].includes(action.id) && (
        <Alert tone="info" title="确认执行本次操作">
          请核对当前对象及操作内容，确认后再办理。
        </Alert>
      )}

        {missingCharges && <Alert tone="warning" title="暂不能核对选中的原费用">请关闭表单并刷新后重新选择费用。</Alert>}
        {pastDeadline && <Alert tone="warning" title="暂不能提交本版报价">
          按本机时间已到截止时间或有效期无法核实。请刷新并核对新报价，议价不会延长有效期。
        </Alert>}
        <ActionReview actionId={action.id} page={context.page} disabled={disabled || activity.busy || pastDeadline} />
        <ShipperStructuredFields
          shortRouteId={shortRouteId}
          action={action}
          draft={draft}
          disabled={disabled}
          busy={activity.busy}
          locale={locale}
          pageItems={pageItems}
          context={context}
          renderField={renderField}
          onUpdate={update}
          onFieldActivity={(fieldName, next) => {
            if (currentEditor()) {
              fields.current.set(fieldName, next);
              publish();
            }
          }}
          onNavigate={onNavigate}
        />
        {negotiating && <Alert tone={message.length > 2000 ? "warning" : "info"} title={"议价原文预览（" + message.length + " / 2000）"}>
          <div style={{ whiteSpace:"pre-wrap", overflowWrap:"anywhere" }}>{message || "请填写议价诉求与原因。"}</div>
          {message.length > 2000 ? "请缩短诉求及补充条件后再提交。" : "提交后等待销售答复，原报价的价格和有效期保持不变。"}
        </Alert>}

      {feedback && (feedback.status === "error" || feedback.status === "rejected") && (
        <Alert tone="danger" title="未能完成提交">
          {feedback.status === "error" ? clientErrorText(feedback.code, locale) : feedback.message}
        </Alert>
      )}

      <div style={{ display: "flex", justifyContent: inline ? "flex-start" : "flex-end", gap: 10, paddingTop: 8 }}>
        {!inline && (
          <Button type="button" variant="secondary" size="md" disabled={activity.busy} onClick={requestClose}>
            取消
          </Button>
        )}
        <Button type="submit" variant="primary" size="md" loading={activity.busy} disabled={disabled || activity.busy || missingCharges || needsSelection || pastDeadline}>
          {action.label[locale]}
        </Button>
      </div>
    </form>
  );

  if (inline) {
    return (
      <section className="mm-ws-section-card">
        <div className="mm-ws-section-head">
          <h2>{action.label[locale]}</h2>
          <p>填写并确认本次办理内容，提交后将自动生成可核对的原操作回执。</p>
        </div>
        {formInner}
      </section>
    );
  }

  return (
    <Drawer open={open} onOpenChange={nextOpen => !nextOpen && requestClose()}>
      <DrawerContent
        {...overlayProps}
        side="right"
        title={action.label[locale]}
        description="核对并填写本次业务办理信息，提交后将生成可追溯的原操作回执。"
      >
        {formInner}
      </DrawerContent>
    </Drawer>
  );
}

export function MultimodalShipperWorkspace({
  view,
  theme,
  onThemeChange,
  onReturnHome,
  onOpenPublicSchedules,
  onOpenPublicOpportunities,
  onOpenApplications,
  renderActionField,
  renderPageSupplement,
}: MultimodalShipperWorkspaceProps) {
  const locale: ClientLocale = "zh-CN";
  const { brandName } = useWebsiteChannel();
  const overlayProps = useWebsiteOverlayProps();
  const state = useSyncExternalStore(view.subscribe, view.getSnapshot, view.getSnapshot);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const showOverview = !state.destination || (stripNamespace(state.destination.routeId) === SHIPPER_OVERVIEW && state.page.status !== "error");
  const [prompt,setPrompt]=useState<{generation:number; text:string}>();
  useEffect(()=>{setPrompt(old=>old?.generation===state.generation?old:undefined);},[state.generation]);
  const [searchDraft, setSearchDraft] = useState(state.request.search ?? "");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [activeActionId, setActiveActionId] = useState<string | null>(null);

  const editors = useRef(new Map<string, ClientEditorActivity>());
  const editorGeneration = useRef(state.generation);
  const retainedPage = useRef<{ generation: number; data?: ClientPageData }>({ generation: state.generation });
  const [, bumpActivity] = useState(0);

  if (editorGeneration.current !== state.generation) {
    editors.current.clear();
    editorGeneration.current = state.generation;
  }
  const pageDenied =
    state.page.status === "error" && ["anonymous", "denied", "disabled", "route_missing"].includes(state.page.error ?? "");
  if (retainedPage.current.generation !== state.generation || pageDenied) {
    retainedPage.current = { generation: state.generation };
  }
  if (state.page.status === "ready" && state.page.data) {
    retainedPage.current.data = state.page.data;
  }
  const editorPage = retainedPage.current.data;
  // 拒绝后原视图会重读页面。仅在该次读取期间保留表单，原依据改变就重新核对。
  const retainingRejected = state.page.status === "loading" && state.feedback?.status === "rejected";

  useEffect(() => {
    setSearchDraft(state.request.search ?? "");
    setStatusFilter("all");
    setActiveActionId(null);
  }, [state.destination?.routeId, state.generation, state.request.search]);

  const report = useCallback(
    (key: string, value: ClientEditorActivity) => {
      if (view.getSnapshot().generation !== state.generation) return;
      const previous = editors.current.get(key);
      if (previous?.dirty === value.dirty && previous.busy === value.busy) return;
      editors.current.set(key, value);
      bumpActivity(c => c + 1);
    },
    [view, state.generation],
  );

  const activity = () =>
    editorGeneration.current === view.getSnapshot().generation
      ? {
          dirty: [...editors.current.values()].some(v => v.dirty),
          busy: view.getSnapshot().busy || [...editors.current.values()].some(v => v.busy),
        }
      : { dirty: false, busy: false };

  const otherBusy = (key: string) => [...editors.current].some(([name, val]) => name !== key && val.busy);
  const activityRef = useRef(activity);
  activityRef.current = activity;

  const canLeave = () => {
    const val = activity();
    return !val.busy && (!val.dirty || window.confirm("当前页面有未保存的填写内容，确定离开吗？"));
  };
  const leaveRef = useRef(canLeave);
  leaveRef.current = canLeave;

  useEffect(() => {
    const onHash = (event: HashChangeEvent) => {
      if (!leaveRef.current()) {
        event.stopImmediatePropagation();
        const dest = view.getSnapshot().destination;
        window.history.replaceState(null, "", dest ? clientHash(dest) : "#/");
        return;
      }
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      const val = activityRef.current();
      if (val.dirty || val.busy) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("hashchange", onHash, true);
    window.addEventListener("beforeunload", onBeforeUnload);
    const stop = bindClientBrowser(view, window);
    return () => {
      stop();
      window.removeEventListener("hashchange", onHash, true);
      window.removeEventListener("beforeunload", onBeforeUnload);
    };
  }, [view]);

  const go = (destination?: ClientDestination) => {
    if (!canLeave()) return;
    setMobileNavOpen(false);
    if (!destination) {
      const routeId = toFullRouteId(SHIPPER_OVERVIEW, view.runtime.routes);
      if (!routeId) return;
      destination = { routeId };
    }
    const hash = clientHash(destination);
    // 与对话发货共用一次导航。写 hash 再手动 navigate 会触发第二次读取并清空刚打开的编辑器。
    if (window.location.hash !== hash) window.history.pushState(null, "", hash);
    view.navigate(destination);
  };

  const goShort = (shortId: string, params?: Record<string, string>) => {
    const full = toFullRouteId(shortId, view.runtime.routes);
    if (!full) return;
    go(params ? { routeId: full, params } : { routeId: full });
  };

  const currentRoute = view.runtime.routes.find(item => item.id === state.destination?.routeId);
  const currentShortId = stripNamespace(currentRoute?.id ?? state.destination?.routeId);

  // Locate active navigation group & primary nav item
  const activeNavMatch = useMemo(() => {
    if (!currentShortId) return undefined;
    for (const group of NAV_GROUPS) {
      for (const item of group.items) {
        if (
          item.shortId === currentShortId ||
          SECONDARY_SUB_TABS[item.shortId]?.some(sub => sub.shortId === currentShortId) ||
          item.matchPrefixes?.some(prefix => currentShortId.startsWith(prefix))
        ) {
          return { group, item };
        }
      }
    }
    return undefined;
  }, [currentShortId]);

  const pageActions =
    currentRoute?.actions?.filter(
      action =>
        action.id !== "toggle-topic" &&
        editorPage?.availableActionIds?.includes(action.id) !== false,
    ) ?? [];

  const session = state.session;
  const displayName = session.status === "authenticated" ? session.displayName : "货主用户";
  const tenantName = session.status === "authenticated" ? session.tenantName : "";
  const workspaceName = session.status === "authenticated" ? session.workspaceName : undefined;

  // Separate pagination items and header shortcut items from real business records
  const { businessItems, headerShortcuts, prevItem, nextItem, statusOptions, showStatusBar } = useMemo(() => {
    const rawItems = (retainingRejected ? editorPage : state.page.data)?.items ?? [];
    let prev: ClientItem | undefined;
    let next: ClientItem | undefined;
    const nonPageItems: ClientItem[] = [];
    for (const item of rawItems) {
      if ((item.id === "previous" || item.title === "上一页") && item.destination) {
        prev = item;
      } else if ((item.id === "next" || item.title === "下一页") && item.destination) {
        next = item;
      } else {
        nonPageItems.push(item);
      }
    }
    const { shortcuts, remaining } = extractHeaderShortcutItems(currentShortId, nonPageItems);
    const statuses = new Set<string>();
    const allowStatusBar = shouldShowGenericStatusBar(currentShortId, remaining);
    if (allowStatusBar) {
      for (const item of remaining) {
        if (item.status) statuses.add(item.status);
      }
    }
    return {
      businessItems: remaining,
      headerShortcuts: shortcuts,
      prevItem: prev,
      nextItem: next,
      statusOptions: [...statuses],
      showStatusBar: allowStatusBar && statuses.size > 1,
    };
  }, [state.page.data, editorPage, retainingRejected, currentShortId]);

  const subTabs = activeNavMatch ? SECONDARY_SUB_TABS[activeNavMatch.item.shortId] : undefined;
  const currentSectionRoute = PORTAL_PARENT_ROUTES[currentShortId] ?? currentShortId;
  const parentNavItem = subTabs?.find(tab => tab.shortId === currentSectionRoute) ?? activeNavMatch?.item;
  const parentNavLabel = parentNavItem?.label ?? activeNavMatch?.group.title ?? "当前栏目";

  const renderSidebarContent = () => (
    <div className="mm-ws-nav-inner">
      <div className="mm-ws-brand" title={brandName}>
        <WebsiteMark />
        <span className="mm-ws-brand-title"><span>{brandName}</span><span>货主中心</span></span>
      </div>

      <div className="mm-ws-nav-scroll">
        <div className="mm-ws-nav-group">
          <button
            type="button"
            className="mm-ws-nav-link"
            data-active={showOverview || !state.destination ? "true" : undefined}
            onClick={() => go(undefined)}
          >
            <LayoutDashboard size={16} />
            <span>工作台</span>
          </button>
        </div>

        {NAV_GROUPS.map(group => (
          <div key={group.id} className="mm-ws-nav-group">
            <div className="mm-ws-nav-group-label">{group.title}</div>
            {group.items.map(item => {
              const fullId = toFullRouteId(item.shortId, view.runtime.routes);
              if (!fullId) return null;
              const isActive = !showOverview && activeNavMatch?.item.shortId === item.shortId;
              return (
                <button
                  key={item.shortId}
                  type="button"
                  className="mm-ws-nav-link"
                  data-active={isActive ? "true" : undefined}
                  onClick={() => go({ routeId: fullId })}
                >
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <div className="mm-ws-nav-footer">
        {state.scopeChoices.length > 0 && (
          <div style={{ marginBottom: 10 }}>
            <Select
              label="切换授权主体范围"
              placeholder="选择客户组织"
              options={state.scopeChoices.map(c => ({ value: c.id, label: c.label }))}
              onValueChange={val => {
                if (val && canLeave()) void view.selectScope(val);
              }}
            />
          </div>
        )}

        <div className="mm-ws-user-card">
          <div className="mm-ws-user-avatar" aria-hidden="true">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--foreground)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {displayName}
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {[tenantName, workspaceName].filter(Boolean).join(" · ") || "认证货主账号"}
            </div>
          </div>
          <button
            type="button"
            className="mm-ws-icon-btn"
            title="退出登录"
            aria-label="退出登录"
            disabled={activity().busy}
            onClick={() => {
              if (canLeave()) void view.signOut();
            }}
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </div>
  );

  const activeAction = pageActions.find(a => a.id === activeActionId);
  const pendingTopic = state.pending.some(ref => ref.actionId === "toggle-topic");

  return (
    <ShippingPrompt.Provider value={currentShortId==="transport-draft" && prompt?.generation===state.generation?prompt.text:""}>
    <div className="mm-ws-layout">
      <aside className="mm-ws-sidebar" aria-label="货主中心主导航">
        {renderSidebarContent()}
      </aside>

      <Drawer open={mobileNavOpen} onOpenChange={setMobileNavOpen}>
        <DrawerContent {...overlayProps} side="left" title="货主中心导航">
          {renderSidebarContent()}
        </DrawerContent>
      </Drawer>

      <div className="mm-ws-main-col">
        <header className="mm-ws-topbar">
          <div className="mm-ws-topbar-left">
            <button
              type="button"
              className="mm-ws-mobile-trigger"
              aria-label="打开工作台菜单"
              onClick={() => setMobileNavOpen(true)}
            >
              <Menu size={18} />
            </button>

            <Breadcrumb
              ariaLabel="工作台位置"
              items={
                showOverview || !state.destination
                  ? [{ label: "货主中心" }, { label: "工作台" }]
                  : parentNavItem && parentNavItem.shortId !== currentShortId
                    ? [
                        { label: "工作台", onClick: () => go(undefined) },
                        {
                          label: parentNavLabel,
                          onClick: () => goShort(parentNavItem.shortId),
                        },
                        { label: state.page.data?.title ?? currentRoute?.label[locale] ?? "详情" },
                      ]
                    : [
                        { label: "工作台", onClick: () => go(undefined) },
                        ...(activeNavMatch ? [{ label: activeNavMatch.group.title }] : []),
                        { label: state.page.data?.title ?? currentRoute?.label[locale] ?? "当前页面" },
                      ]
              }
            />
          </div>

          <div className="mm-ws-topbar-right">
            {!showOverview && state.destination && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={state.page.status === "loading" || activity().busy}
                onClick={() => {
                  if (canLeave()) view.navigate(state.destination);
                }}
              >
                <RefreshCw size={14} /> 刷新
              </Button>
            )}
            <ThemeSwitch theme={theme} onThemeChange={onThemeChange} iconOnly />
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (canLeave()) onReturnHome();
              }}
            >
              <MoveLeftIcon size={15} /> 返回官网
            </Button>
          </div>
        </header>

        <main className="mm-ws-content" key={state.generation}>
          {state.feedback && (
            <div style={{ marginBottom: 20 }}>
              <Alert
                tone={
                  state.feedback.status === "error" || state.feedback.status === "rejected"
                    ? "danger"
                    : state.feedback.status === "unknown"
                      ? "warning"
                      : "success"
                }
                title={
                  state.feedback.status === "error" || state.feedback.status === "rejected"
                    ? "操作未能完成"
                    : state.feedback.status === "unknown"
                      ? "操作结果待核对"
                      : "操作已记录"
                }
              >
                {state.feedback.status === "error"
                  ? clientErrorText(state.feedback.code, locale)
                  : state.feedback.status === "unknown"
                    ? "原操作结果尚未确认，请继续用原操作号查询。也可回到工作台，查看本机待核操作。"
                    : state.feedback.message}
                {state.feedback.status !== "error" && <div className="mm-tabular" style={{ overflowWrap:"anywhere" }}>
                  操作号 {state.feedback.reference.operationKey}
                </div>}
              </Alert>
            </div>
          )}

          {state.receiptError && (
            <div style={{ marginBottom: 20 }}>
              <Alert tone="warning" title="原业务回执暂未读取成功">
                原操作结果暂时无法核对，已暂停本页提交。请确认当前身份与权限后重新读取。
                <Button type="button" size="sm" variant="secondary" disabled={activity().busy}
                  onClick={() => { if (canLeave()) void view.reload(); }}>重新读取</Button>
              </Alert>
            </div>
          )}

          {state.pending.length > 0 && (
            <section className="mm-ws-pending-card" style={{ marginBottom: 20 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, marginBottom: 10 }}>
                <strong style={{ fontSize: 14, color: "var(--foreground)" }}>待核对的原业务操作（{state.pending.length}）</strong>
                <Badge tone="warning" size="sm">幂等保护中</Badge>
              </div>
              <div style={{ display: "grid", gap: 8 }}>
                {state.pending.map(reference => (
                  <div key={reference.operationKey} className="mm-ws-pending-row">
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                        {currentRoute?.actions?.find(a => a.id === reference.actionId)?.label[locale] ?? reference.actionId}
                      </div>
                      <div className="mm-tabular" style={{ fontSize: 12, color: "var(--text-muted)", overflowWrap: "anywhere" }}>
                        {reference.targetId === state.request.params.id && "当前对象 · "}操作号 {reference.operationKey}
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={activity().busy}
                      onClick={() => {
                        if (canLeave()) void view.readReceipt(reference);
                      }}
                    >
                      读取原结果
                    </Button>
                  </div>
                ))}
              </div>
            </section>
          )}

          {showOverview || !state.destination ? (
            <div style={{ display: "grid", gap: 24 }}>
              <section className="mm-ws-hero-card">
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "flex-start", justifyContent: "space-between", gap: 16 }}>
                  <div style={{ maxWidth: 620 }}>
                    <h1 style={{ margin: "0 0 8px", fontSize: "clamp(22px, 2.6vw, 28px)", fontWeight: 650, letterSpacing: "-0.02em" }}>
                      欢迎回来，{displayName}
                    </h1>
                    <p className="mm-guide-scope">{[tenantName, workspaceName, session.status === "authenticated" && session.locationName].filter(Boolean).join(" · ")}</p>
                  </div>
                  <div className="mm-guide-actions">
                    <Button type="button" variant="secondary" size="md" onClick={() => goShort("profile-customer-relationships")}>
                      <UserCheck size={15} /> 查看货主身份与权限
                    </Button>
                    <Button type="button" variant="secondary" size="md" onClick={onOpenPublicSchedules}>
                      <Compass size={15} /> 检索公开班期
                    </Button>
                  </div>
                </div>
                <AssistantGuide key={state.generation} available={route=>route==="register" ? Boolean(onOpenApplications) : Boolean(toFullRouteId(route,view.runtime.routes))}
                  workspace={{view,navigate:go,startDraft:text=>{
                    const routeId=toFullRouteId("transport-draft",view.runtime.routes);
                    if (!routeId || !canLeave() || state.sessionBusy || view.getSnapshot().generation!==state.generation) return;
                    // 一次导航只交给紧接着的草稿，发货资料不进 URL、历史记录或本地存储。
                    window.history.pushState(null,"",clientHash({routeId}));
                    setPrompt({text,generation:state.generation+1});
                    view.navigate({routeId});
                  }}}
                  open={route=>{ if(route==="register"){ if(canLeave()) onOpenApplications?.(); } else goShort(route); }} />
              </section>

              <PendingOperations key={state.generation} view={view} />

              <section>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-muted)", marginBottom: 12 }}>
                  核心业务办理
                </div>
                <div className="mm-grid-2">
                  {[
                    {
                      shortId: "transport-orders",
                      icon: <Package size={24} strokeWidth={1.65} />,
                      title: "我的合同订单与运踪",
                      desc: "查看单主承运或多直接合同订单、分段运单节点、分批签收、合同变更与售后理赔。",
                      cta: "查看订单列表",
                    },
                    {
                      shortId: "transport-demands",
                      icon: <FileText size={24} strokeWidth={1.65} />,
                      title: "运输需求与销售报价",
                      desc: "起草公铁水空联运或独立仓储/通关需求，对比承运企业正式报价并确认成交。",
                      cta: "管理我的需求",
                    },
                    {
                      shortId: "customer-finance",
                      icon: <CreditCard size={24} strokeWidth={1.65} />,
                      title: "账务、对账单与发票",
                      desc: "按签约企业独立核对往来账单、提交转账凭证、查询预收余额与优惠券、办理开票申请。",
                      cta: "进入账务中心",
                    },
                    {
                      shortId: "customer-communications-inbox",
                      icon: <Inbox size={24} strokeWidth={1.65} />,
                      title: "系统消息与客服工单",
                      desc: "接收发运、到货、账期与开票提醒，随时发起在线咨询、对账异议或服务投诉。",
                      cta: "打开消息收件箱",
                    },
                  ].map(card => (
                    <button
                      key={card.shortId}
                      type="button"
                      className="mm-directory-tile"
                      onClick={() => goShort(card.shortId)}
                    >
                      <div style={{ width: "100%" }}>
                        <div className="mm-directory-tile-head">
                          <span className="mm-directory-tile-icon">{card.icon}</span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 13, fontWeight: 500, color: "var(--text-secondary)" }}>
                            {card.cta} <DiagonalArrowIcon size={14} className="mm-directory-tile-arrow" />
                          </span>
                        </div>
                        <h2 style={{ margin: "0 0 6px", fontSize: 16.5, fontWeight: 600, color: "var(--foreground)" }}>
                          {card.title}
                        </h2>
                        <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, color: "var(--text-secondary)" }}>
                          {card.desc}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </section>

              <section>
                <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-muted)", marginBottom: 12 }}>
                  常用配套管理
                </div>
                <div className="mm-grid-4">
                  {[
                    { shortId: "transport-quotes", icon: <FileSpreadsheet size={20} strokeWidth={1.65} />, title: "待核对报价", desc: "审阅企业报价单与生效条件" },
                    { shortId: "transport-bookings", icon: <CalendarClock size={20} strokeWidth={1.65} />, title: "班期预订申请", desc: "跟踪航班、船期与班列配额结果" },
                    { shortId: "profile-address-books", icon: <MapPin size={20} strokeWidth={1.65} />, title: "收发地址簿", desc: "维护默认发货与收货联系人地址" },
                    { shortId: "profile-account", icon: <UserCheck size={20} strokeWidth={1.65} />, title: "账户与实名认证", desc: "查看主体认证、绑定账户与安全设置" },
                  ].map(item => (
                    <button
                      key={item.shortId}
                      type="button"
                      className="mm-directory-tile"
                      style={{ padding: 16 }}
                      onClick={() => goShort(item.shortId)}
                    >
                      <div style={{ width: "100%" }}>
                        <div className="mm-directory-tile-head" style={{ marginBottom: 10 }}>
                          <span className="mm-directory-tile-icon">{item.icon}</span>
                          <ChevronRight size={15} className="mm-directory-tile-arrow" />
                        </div>
                        <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--foreground)", marginBottom: 4 }}>{item.title}</div>
                        <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>{item.desc}</div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            </div>
          ) : (
            <div style={{ display: "grid", gap: 20 }}>
              {subTabs && (
                <div className="mm-scroll-x">
                  <SegmentedControl
                    value={
                      subTabs.some(t => t.shortId === currentSectionRoute)
                        ? currentSectionRoute
                        : subTabs[0].shortId
                    }
                    onValueChange={val => goShort(val)}
                    options={subTabs.map(t => ({ value: t.shortId, label: t.label }))}
                  />
                </div>
              )}

              <div className="mm-ws-page-head">
                <div style={{ minWidth: 0, flex: "1 1 320px" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                    {parentNavItem && parentNavItem.shortId !== currentShortId && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => goShort(parentNavItem.shortId)}
                      >
                        <MoveLeftIcon size={15} /> 返回{parentNavLabel}
                      </Button>
                    )}
                    {currentShortId === PORTAL_CLIENT_ROUTES.applications && onOpenPublicOpportunities && (
                      <Button type="button" variant="secondary" size="sm" onClick={() => { if (canLeave()) onOpenPublicOpportunities(); }}>
                        浏览合作机会 <DiagonalArrowIcon size={14} />
                      </Button>
                    )}
                    <h1 style={{ margin: 0, fontSize: "clamp(20px, 2.4vw, 26px)", fontWeight: 650, letterSpacing: "-0.02em" }}>
                      {state.page.data?.title ?? currentRoute?.label[locale] ?? "业务详情"}
                    </h1>
                  </div>
                  {state.page.data?.description && (
                    <p style={{ margin: "6px 0 0", fontSize: 14, color: "var(--text-secondary)", lineHeight: 1.6, maxWidth: 760 }}>
                      {state.page.data.description}
                    </p>
                  )}
                </div>

                {state.page.status === "ready" && (headerShortcuts.length > 0 || (pageActions.length > 0 && !isInlineFormRoute(currentShortId, pageActions.length, businessItems.length))) && (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    {headerShortcuts.map((shortcut, idx) => (
                      <Button
                        key={shortcut.id}
                        type="button"
                        variant={idx === 0 && (pageActions.length === 0 || isInlineFormRoute(currentShortId, pageActions.length, businessItems.length)) ? "primary" : "secondary"}
                        size="sm"
                        onClick={() => shortcut.destination && go(shortcut.destination)}
                      >
                        {shortcut.title}
                      </Button>
                    ))}
                    {!isInlineFormRoute(currentShortId, pageActions.length, businessItems.length) &&
                      pageActions.map((act, idx) => {
                        const isDisabled =
                          !view.writable ||
                          state.busy ||
                          otherBusy(act.id) ||
                          Boolean(state.receiptError) ||
                          clientActionPending(act, state.request, state.pending);
                        return (
                          <Button
                            key={act.id}
                            type="button"
                            variant={idx === 0 ? "primary" : "secondary"}
                            size="sm"
                            disabled={isDisabled}
                            onClick={() => setActiveActionId(act.id)}
                          >
                            {act.label[locale]}
                          </Button>
                        );
                      })}
                  </div>
                )}
              </div>

              {(currentRoute?.searchable || showStatusBar) && state.page.status === "ready" && (
                <div className="mm-ws-toolbar-card">
                  {showStatusBar ? (
                    <div className="mm-pill-row">
                      <button
                        type="button"
                        className="mm-pill"
                        data-active={statusFilter === "all" ? "true" : undefined}
                        onClick={() => setStatusFilter("all")}
                      >
                        全部状态（{businessItems.length}）
                      </button>
                      {statusOptions.map(st => (
                        <button
                          key={st}
                          type="button"
                          className="mm-pill"
                          data-active={statusFilter === st ? "true" : undefined}
                          onClick={() => setStatusFilter(st)}
                        >
                          {st}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <div />
                  )}

                  {currentRoute?.searchable && (
                    <form
                      role="search"
                      style={{ display: "flex", gap: 8, alignItems: "flex-end", flex: "1 1 260px", maxWidth: 380 }}
                      onSubmit={event => {
                        event.preventDefault();
                        if (canLeave()) view.search(searchDraft.trim());
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <SearchField
                          label="关键词筛选"
                          placeholder="输入编号、标题或关键词"
                          value={searchDraft}
                          onValueChange={setSearchDraft}
                        />
                      </div>
                      <Button type="submit" variant="primary" size="md">
                        <Search size={14} /> 搜索
                      </Button>
                    </form>
                  )}
                </div>
              )}

              {state.page.status === "loading" && (
                <div style={{ display: "grid", gap: 12 }} role="status" aria-label="正在加载业务数据">
                  {[0, 1, 2].map(idx => (
                    <div key={idx} className="mm-surface-card">
                      <Skeleton label="正在加载数据" lines={3} />
                    </div>
                  ))}
                </div>
              )}

              {state.page.status === "error" && (
                <EmptyState
                  icon={<MessageSquareWarning size={22} />}
                  title={state.page.error === "denied" ? "暂未开通该业务模块权限" : "当前页面未能完成读取"}
                  description={
                    state.page.error === "denied"
                      ? "当前账号尚未分配此业务模块的客户访问范围，请联系所属企业管理员或平台运营完成权限配置。"
                      : clientErrorText(state.page.error ?? "unavailable", locale)
                  }
                  action={
                    <div style={{ display: "flex", gap: 10 }}>
                      <Button type="button" variant="primary" size="sm" onClick={() => view.navigate(state.destination)}>
                        重新读取
                      </Button>
                      <Button type="button" variant="secondary" size="sm" onClick={() => go(undefined)}>
                        返回工作台
                      </Button>
                    </div>
                  }
                />
              )}

              {(state.page.status === "ready" || retainingRejected) && (
                <div style={{ display: retainingRejected ? "none" : "contents" }}>
                  {currentShortId==="profile-account" && onOpenApplications && (
                    <Button type="button" variant="secondary" size="sm" onClick={()=>{
                      if(canLeave())onOpenApplications();
                    }}>查询开户进度</Button>
                  )}
                  <ShipperRouteBody
                    shortRouteId={currentShortId}
                    request={state.request}
                    items={businessItems}
                    emptyText={state.page.data?.emptyText}
                    statusFilter={statusFilter}
                    busy={activity().busy}
                    onNavigate={go}
                    onNavigateShort={goShort}
                    onExecuteAction={view.writable && !state.receiptError && !pendingTopic
                      ? (actionId, values) => view.execute(actionId, values) : undefined}
                    headerShortcuts={headerShortcuts}
                    onOpenPublicSchedules={onOpenPublicSchedules}
                    onOpenPublicOpportunities={onOpenPublicOpportunities}
                    inlineFormMode={isInlineFormRoute(currentShortId, pageActions.length, businessItems.length)}
                    firstActionLabel={pageActions[0]?.label[locale]}
                    onOpenFirstAction={pageActions[0] ? () => setActiveActionId(pageActions[0].id) : undefined}
                  />

                  {currentRoute && editorPage && isInlineFormRoute(currentShortId, pageActions.length, businessItems.length) && pageActions[0]
                    && !clientActionPending(pageActions[0], state.request, state.pending) && (
                    <ActionFormSurface
                      key={JSON.stringify([pageActions[0].id, editorPage.actionBasis])}
                      shortRouteId={currentShortId}
                      action={pageActions[0]}
                      open
                      inline
                      onClose={() => {}}
                      pageItems={businessItems}
                      onNavigate={go}
                      renderField={renderActionField}
                      report={report}
                      blocked={() => {
                        const snap = view.getSnapshot();
                        const targetAction = pageActions[0];
                        return (
                          snap.generation !== state.generation ||
                          snap.page.status !== "ready" ||
                          !view.writable ||
                          snap.page.data?.availableActionIds?.includes(targetAction.id) === false ||
                          snap.busy ||
                          Boolean(snap.receiptError) ||
                          otherBusy(targetAction.id) ||
                          clientActionPending(targetAction, snap.request, snap.pending)
                        );
                      }}
                      context={{
                        view,
                        routeId: currentRoute.id,
                        generation: state.generation,
                        request: state.request,
                        page: editorPage,
                        locale,
                        disabled:
                          state.page.status !== "ready" ||
                          !view.writable ||
                          state.busy ||
                          otherBusy(pageActions[0].id) ||
                          Boolean(state.receiptError) ||
                          clientActionPending(pageActions[0], state.request, state.pending),
                      }}
                    />
                  )}

                  {(prevItem || nextItem) && (
                    <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, paddingTop: 4 }}>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!prevItem}
                        onClick={() => prevItem?.destination && go(prevItem.destination)}
                      >
                        上一页
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={!nextItem}
                        onClick={() => nextItem?.destination && go(nextItem.destination)}
                      >
                        下一页
                      </Button>
                    </div>
                  )}
                </div>
              )}

              {currentRoute && editorPage && (
                <div className="mm-ws-supplement" hidden={state.page.status !== "ready"}>
                  {renderPageSupplement?.({
                    view,
                    routeId: currentRoute.id,
                    generation: state.generation,
                    request: state.request,
                    page: editorPage,
                    locale,
                    disabled: state.page.status !== "ready" || state.busy || otherBusy("page"),
                    onActivityChange: value => report("page", value),
                  })}
                </div>
              )}

              {!view.writable && pageActions.length > 0 && (
                <Alert tone="warning" title="只读环境提示">
                  当前浏览器环境无法保存本地操作定位，暂不支持提交写入动作。
                </Alert>
              )}

              {currentRoute && editorPage && activeAction && !isInlineFormRoute(currentShortId, pageActions.length, businessItems.length) && (
                <Fragment key={JSON.stringify([activeAction.id, editorPage.actionBasis])}>
                  <ActionFormSurface
                    shortRouteId={currentShortId}
                    action={activeAction}
                    open={Boolean(activeAction)}
                    onClose={() => setActiveActionId(null)}
                    pageItems={businessItems}
                    onNavigate={go}
                    renderField={renderActionField}
                    report={report}
                    blocked={() => {
                      const snap = view.getSnapshot();
                      return (
                        snap.generation !== state.generation ||
                        snap.page.status !== "ready" ||
                        !view.writable ||
                        snap.page.data?.availableActionIds?.includes(activeAction.id) === false ||
                        snap.busy ||
                        Boolean(snap.receiptError) ||
                        otherBusy(activeAction.id) ||
                        clientActionPending(activeAction, snap.request, snap.pending)
                      );
                    }}
                    context={{
                      view,
                      routeId: currentRoute.id,
                      generation: state.generation,
                      request: state.request,
                      page: editorPage,
                      locale,
                      disabled:
                        state.page.status !== "ready" ||
                        !view.writable ||
                        state.busy ||
                        otherBusy(activeAction.id) ||
                        Boolean(state.receiptError) ||
                        clientActionPending(activeAction, state.request, state.pending),
                    }}
                  />
                </Fragment>
              )}
            </div>
          )}
        </main>
      </div>
    </div>
    </ShippingPrompt.Provider>
  );
}
