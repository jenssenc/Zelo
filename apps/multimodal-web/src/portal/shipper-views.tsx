/** 货主中心全页面专用业务视图：按需求 Q02/Q10-Q14/Q16 及各子路由业务语义，采用 UIArc Switch / Stepper / Timeline / SegmentedControl / Badge / Button 与交互选择卡构建完整产品级界面。 */
import { PORTAL_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-portal";
import { PUBLISHING_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-publishing";
import { useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Bell,
  Building2,
  CalendarClock,
  ChevronRight,
  Clock,
  CreditCard,
  FileSpreadsheet,
  FileText,
  Globe,
  Handshake,
  HelpCircle,
  Inbox,
  Layers,
  Lightbulb,
  Mail,
  MapPin,
  MessageSquare,
  MessageSquareWarning,
  Newspaper,
  Package,
  Plus,
  Repeat,
  ShieldCheck,
  Smartphone,
  Truck,
  UserCheck,
} from "lucide-react";
import { Badge } from "@/registry/components/badge/badge";
import { Button } from "@/registry/components/button/button";
import { EmptyState } from "@/registry/components/empty-state/empty-state";
import SegmentedControl from "@/registry/components/segmented-control/segmented-control";
import { Stepper } from "@/registry/components/stepper/stepper";
import { Switch } from "@/registry/components/switch/switch";
import { Timeline, type TimelineEvent } from "@/registry/components/timeline/timeline";
import type { ClientDestination, ClientItem, ClientPageRequest } from "@rental-os/platform-client-contracts";
import { DiagonalArrowIcon, MoveRightIcon } from "./animated-icons";

export interface ShipperViewRenderProps {
  shortRouteId: string;
  request: ClientPageRequest;
  items: ClientItem[];
  emptyText?: string;
  statusFilter: string;
  busy?: boolean;
  onNavigate: (dest: ClientDestination) => void;
  onNavigateShort?: (shortId: string) => void;
  onExecuteAction?: (actionId: string, values: Readonly<Record<string, string>>) => Promise<void>;
  onOpenFirstAction?: () => void;
  firstActionLabel?: string;
  headerShortcuts?: ClientItem[];
  onOpenPublicSchedules?: () => void;
  onOpenPublicOpportunities?: () => void;
}

export function statusBadgeTone(status: string): "success" | "warning" | "danger" | "info" | "neutral" {
  if (/(异常|拒绝|驳回|争议|异议|失败|逾期|退回|取消拒绝|受损|已撤回|已失效|已停用)/.test(status)) {
    return "danger";
  }
  if (/(待|草稿|审核中|处理中|部分|未知|暂停|核实中|未取得|未接入|不可用|未接通|未确认)/.test(status)) {
    return "warning";
  }
  if (/(已确认|已完成|已签收|已生效|已付|已结清|已开票|已通过|正常|已启用|已订妥|已核实|已验证|原接口已提供|可用|可维护|默认|接收|实际接通)/.test(status)) {
    return "success";
  }
  if (/(在途|执行中|已提交|已发运|未读|当前)/.test(status)) {
    return "info";
  }
  return "neutral";
}

function splitDetailSegments(detail: string | undefined): string[] {
  if (!detail) return [];
  return detail
    .split(/\s*(?:·|｜|\||；)\s*/u)
    .map(part => part.trim())
    .filter(Boolean);
}

/** 提取应提升到页头右上角的快捷操作跳转项，绝不混入正文列表。 */
export function extractHeaderShortcutItems(shortRouteId: string, items: ClientItem[]): {
  shortcuts: ClientItem[];
  remaining: ClientItem[];
} {
  const shortcuts: ClientItem[] = [];
  const remaining: ClientItem[] = [];
  for (const item of items) {
    const isShortcut =
      Boolean(item.destination) &&
      (item.id === "new" ||
        item.id === "new-transport" ||
        item.id === "new-service" ||
        item.id === "create" ||
        item.id === "create-report" ||
        item.id === "controls" ||
        item.id === "edit" ||
        item.id === "action-reply" ||
        item.id === "action-close" ||
        item.id === "action-reopen" ||
        (shortRouteId === "profile-account" && (item.id === "addresses" || item.id === "customer-links")) ||
        (shortRouteId === "customer-communications-inbox" && (item.id === "subscriptions" || item.id === "batch")));
    if (isShortcut) shortcuts.push(item);
    else remaining.push(item);
  }
  return { shortcuts, remaining };
}

/** 判断该路由是否应将唯一主表单直接内嵌展示在页面正文区。 */
export function isInlineFormRoute(shortRouteId: string, actionCount: number, itemCount: number): boolean {
  if (shortRouteId === "customer-communications-subscriptions") return false;
  if (actionCount !== 1) return false;
  if (
    shortRouteId.endsWith("-draft") ||
    shortRouteId.endsWith("-create") ||
    shortRouteId.endsWith("-edit") ||
    shortRouteId.endsWith("-reply") ||
    shortRouteId.endsWith("-close") ||
    shortRouteId.endsWith("-reopen") ||
    shortRouteId === PUBLISHING_CLIENT_ROUTES.news ||
    shortRouteId === PORTAL_CLIENT_ROUTES.preferences ||
    shortRouteId === "profile-customer-certify" ||
    shortRouteId === PORTAL_CLIENT_ROUTES.application ||
    shortRouteId === "transport-booking-request" ||
    shortRouteId === "transport-demand-addresses" ||
    shortRouteId === "transport-demand-lines" ||
    shortRouteId === "transport-demand-share" ||
    shortRouteId === "finance-transfer" ||
    shortRouteId === "finance-refund-draft" ||
    shortRouteId === "finance-payment-prepare"
  ) {
    return true;
  }
  return itemCount === 0;
}

const DEDICATED_NO_STATUS_ROUTES = new Set([
  "profile-account",
  "profile-account-edit",
  "profile-address-books",
  "profile-address-select",
  "customer-communications-inbox",
  "customer-communications-message",
  "customer-communications-subscriptions",
  "customer-communications-support",
  "customer-communications-support-choose",
  "customer-communications-support-detail",
  "customer-finance",
  "message-report-subscription-create",
  "transport-address-books",
  "transport-project-routes",
]);

export function shouldShowGenericStatusBar(shortRouteId: string, items: ClientItem[]): boolean {
  if (DEDICATED_NO_STATUS_ROUTES.has(shortRouteId)) return false;
  const navigableCount = items.filter(i => Boolean(i.destination)).length;
  const staticCount = items.length - navigableCount;
  if (staticCount > navigableCount) return false;
  return true;
}

const PROFILE_BASIC_IDS = new Set(["name", "account", "tenant", "phone", "email", "contact"]);
const PROFILE_SECURITY_IDS = new Set([
  "profile",
  "password",
  "two_factor",
  "security_questions",
  "verification",
  "identity_bindings",
  "payment_bindings",
  "closure",
]);

function formatProfileStatus(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  if (raw === "原接口已提供") return "已接入";
  if (raw === "未取得已验证结果") return "未验证";
  if (raw === "原身份已验证") return "已验证";
  return raw;
}

function ProfileAccountView({ items, busy, onNavigate }: Pick<ShipperViewRenderProps, "items" | "busy" | "onNavigate">) {
  const basicFields = items.filter(i => PROFILE_BASIC_IDS.has(i.id));
  const identityNote = items.find(i => i.id === "identity");
  const capabilities = items.filter(i => PROFILE_SECURITY_IDS.has(i.id));
  const others = items.filter(
    i => !PROFILE_BASIC_IDS.has(i.id) && !PROFILE_SECURITY_IDS.has(i.id) && i.id !== "identity",
  );

  return (
    <div style={{ display: "grid", gap: 20 }}>
      <section className="mm-ws-section-card">
        <div className="mm-ws-section-head">
          <h2>基本资料与主体归属</h2>
          <p>账号基本信息与联系方式由平台身份服务统一维护。</p>
        </div>
        <dl className="mm-ws-kv-grid">
          {basicFields.map(field => {
            const labelStatus = formatProfileStatus(field.status);
            const valueText = field.detail || "原接口未提供";
            return (
              <div key={field.id} className="mm-ws-kv-cell">
                <dt className="mm-ws-kv-label">
                  <span>{field.title}</span>
                  {labelStatus && (
                    <Badge tone={labelStatus === "已验证" ? "success" : "neutral"} size="sm">
                      {labelStatus}
                    </Badge>
                  )}
                </dt>
                <dd className="mm-ws-kv-value">{valueText}</dd>
              </div>
            );
          })}
        </dl>
        {identityNote?.detail && <div className="mm-ws-section-note">{identityNote.detail}</div>}
      </section>

      {capabilities.length > 0 && (
        <section className="mm-ws-section-card">
          <div className="mm-ws-section-head">
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <ShieldCheck size={17} strokeWidth={1.75} />
              <h2>安全设置与实名认证</h2>
            </div>
            <p>按当前平台已启用的身份与合规能力展示可用状态。</p>
          </div>
          <div className="mm-ws-settings-list">
            {capabilities.map(cap => {
              const badgeText = formatProfileStatus(cap.status);
              return (
                <div key={cap.id} className="mm-ws-settings-row">
                  <div style={{ minWidth: 0 }}>
                    <div className="mm-ws-settings-title">{cap.title}</div>
                    {cap.detail && <div className="mm-ws-settings-desc">{cap.detail}</div>}
                  </div>
                  {badgeText && (
                    <Badge tone={badgeText === "已接入" ? "success" : "neutral"} size="sm">
                      {badgeText}
                    </Badge>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {others.length > 0 && (
        <section className="mm-ws-section-card">
          <dl className="mm-ws-kv-grid">
            {others.map(({ id, title, destination, detail }) => (
              <div key={id} className="mm-ws-kv-cell">
                <dt className="mm-ws-kv-label">{title}</dt>
                <dd className="mm-ws-kv-value">{destination
                  ? <Button type="button" size="sm" variant="secondary" aria-label={title} disabled={busy}
                      onClick={() => onNavigate(destination)}>进入办理 <ChevronRight size={14} /></Button>
                  : detail || "—"}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

const TOPIC_META: Record<string, { icon: ReactNode; desc: string }> = {
  quotation: { icon: <FileSpreadsheet size={18} strokeWidth={1.65} />, desc: "承运企业发送正式报价或更新报价有效期时提醒" },
  orders: { icon: <Package size={18} strokeWidth={1.65} />, desc: "合同成立、签署确认或订单变更获批时提醒" },
  departure: { icon: <Truck size={18} strokeWidth={1.65} />, desc: "货物装车、发船、起飞或干线发运时提醒" },
  arrival: { icon: <MapPin size={18} strokeWidth={1.65} />, desc: "预计到达变更、干线到港到站或准备交付时提醒" },
  handover: { icon: <Repeat size={18} strokeWidth={1.65} />, desc: "场站换装交接、箱封核验或批次签收完成时提醒" },
  delay: { icon: <AlertTriangle size={18} strokeWidth={1.65} />, desc: "发生运输晚点、线路中断或待确认改配方案时提醒" },
  delivery: { icon: <Layers size={18} strokeWidth={1.65} />, desc: "仓储、报关、保险等独立服务出具交付回执时提醒" },
  payment_due: { icon: <CreditCard size={18} strokeWidth={1.65} />, desc: "对账单出账、合同款项到期或收款核销完成时提醒" },
  invoice: { icon: <FileText size={18} strokeWidth={1.65} />, desc: "开票申请审核结果、蓝票开出或红字信息确认提醒" },
  support: { icon: <MessageSquare size={18} strokeWidth={1.65} />, desc: "咨询、投诉或建议工单收到新回复与回访结果时提醒" },
  news: { icon: <Newspaper size={18} strokeWidth={1.65} />, desc: "已订阅的平台政策公告与行业动态更新时提醒" },
};

function SubscriptionsView({
  items,
  busy,
  onNavigate,
  onExecuteAction,
}: {
  items: ClientItem[];
  busy?: boolean;
  onNavigate: (dest: ClientDestination) => void;
  onExecuteAction?: (actionId: string, values: Readonly<Record<string, string>>) => Promise<void>;
}) {
  const [togglingTopic, setTogglingTopic] = useState<string | null>(null);

  const channels = items.filter(i => i.id.startsWith("channel-"));
  const topics = items.filter(i => !i.id.startsWith("channel-"));

  const channelIcon = (id: string) => {
    if (id === "channel-in_app") return <Inbox size={18} strokeWidth={1.65} />;
    if (id === "channel-sms") return <MessageSquare size={18} strokeWidth={1.65} />;
    if (id === "channel-email") return <Mail size={18} strokeWidth={1.65} />;
    return <Smartphone size={18} strokeWidth={1.65} />;
  };

  const handleToggle = async (topic: ClientItem, nextChecked: boolean) => {
    if (!onExecuteAction || busy || togglingTopic) return;
    setTogglingTopic(topic.id);
    try {
      await onExecuteAction("toggle-topic", {
        topic: topic.id,
        enabled: nextChecked ? "1" : "0",
      });
    } finally {
      setTogglingTopic(null);
    }
  };

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {channels.length > 0 && (
        <section className="mm-ws-section-card">
          <div className="mm-ws-section-head">
            <h2>通知触达渠道</h2>
            <p>站内收件箱已启用并跨设备同步；短信、邮件与移动端推送按平台渠道接入状态如实呈现。</p>
          </div>
          <div className="mm-ws-channel-grid">
            {channels.map(ch => (
              <div key={ch.id} className="mm-ws-channel-card">
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <span style={{ color: "var(--foreground)", display: "inline-flex" }}>{channelIcon(ch.id)}</span>
                  <span style={{ fontSize: 14, fontWeight: 600, color: "var(--foreground)" }}>{ch.title}</span>
                </div>
                {ch.status && (
                  <Badge tone={ch.status === "可用" ? "success" : "neutral"} size="sm">
                    {ch.status === "可用" ? "已启用" : "未接入"}
                  </Badge>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      <section className="mm-ws-section-card">
        <div className="mm-ws-section-head">
          <h2>业务事件通知开关</h2>
          <p>{onExecuteAction ? "保存后显示当前订阅结果。可查看各项的默认规则和保存时间。" : "暂不能修改。请先核对原操作结果和当前权限。"}</p>
        </div>
        {topics.length > 0 ? (
          <div className="mm-ws-switch-grid">
            {topics.map(topic => {
              const isChecked = topic.status === "接收" || topic.status === "默认接收";
              const meta = TOPIC_META[topic.id];
              return (
                <div key={topic.id} className="mm-ws-switch-card">
                  <div style={{ display: "flex", alignItems: "flex-start", gap: 12, minWidth: 0 }}>
                    <span style={{ color: "var(--foreground)", display: "inline-flex", marginTop: 2, flex: "none" }}>
                      {meta?.icon ?? <Bell size={18} strokeWidth={1.65} />}
                    </span>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontSize: 14.5, fontWeight: 600, color: "var(--foreground)" }}>
                        {topic.title}通知
                      </div>
                      <div style={{ fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5, marginTop: 2 }}>
                        {meta?.desc ?? "开启后在业务状态更新时发送站内消息提醒"}
                      </div>
                      {topic.destination && <Button type="button" variant="ghost" size="sm" disabled={Boolean(busy || !onExecuteAction)}
                        onClick={() => onNavigate(topic.destination!)}>{topic.status} · 查看设置</Button>}
                    </div>
                  </div>
                  <Switch
                    checked={isChecked}
                    disabled={!onExecuteAction || Boolean(busy || togglingTopic) || (!isChecked && topic.status !== "已停用")}
                    aria-label={`${topic.title}通知开关`}
                    onCheckedChange={next => void handleToggle(topic, next)}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <EmptyState icon={<Bell size={22} />} title="暂无可配置的事件订阅项" description="当前账号暂无可用业务通知类别。" />
        )}
      </section>
    </div>
  );
}

const SUPPORT_WIZARD_STEPS = [
  { id: "type", label: "选择事项类型", description: "咨询、投诉或优化建议" },
  { id: "scope", label: "选择关联范围", description: "平台问题或具体订单账单" },
  { id: "submit", label: "填写工单详情", description: "描述问题并生成受理单号" },
];

const SUPPORT_CHOICE_CARDS: Record<string, { icon: ReactNode; title: string; desc: string; cta: string }> = {
  consultation: {
    icon: <HelpCircle size={24} strokeWidth={1.65} />,
    title: "业务与服务咨询",
    desc: "询问公铁水空班期、托运规则、仓储报关服务或对账开票流程，由对应承运企业或平台客服专员在线解答。",
    cta: "发起业务咨询",
  },
  complaint: {
    icon: <AlertTriangle size={24} strokeWidth={1.65} />,
    title: "履约与服务投诉",
    desc: "针对运输延误、交接货损、服务响应或费用争议发起正式投诉，系统全程留痕并按责任主体分派督办。",
    cta: "发起服务投诉",
  },
  suggestion: {
    icon: <Lightbulb size={24} strokeWidth={1.65} />,
    title: "平台与流程建议",
    desc: "提出系统功能、联运协同流程或公共信息服务改进建议；经审核采纳的有效建议可获积分或优惠券奖励。",
    cta: "提交优化建议",
  },
  ordinary: {
    icon: <MessageSquare size={24} strokeWidth={1.65} />,
    title: "普通服务投诉",
    desc: "适用于一般履约偏差、单证延迟或对账沟通事项，责任方将在约定服务时限内在线核实并书面答复。",
    cta: "按普通投诉办理",
  },
  serious: {
    icon: <MessageSquareWarning size={24} strokeWidth={1.65} />,
    title: "严重履约投诉（要求电话回访）",
    desc: "适用于重大货损、货物异常滞留或违规收费等紧急事项，要求客服专员必须完成真实电话回访并登记接通结果。",
    cta: "按严重投诉办理",
  },
  platform: {
    icon: <Globe size={22} strokeWidth={1.65} />,
    title: "平台功能与账号使用问题",
    desc: "无需绑定特定订单，直接反馈官网功能、账号权限或公共查询服务相关事项。",
    cta: "直接填写内容",
  },
  business: {
    icon: <Package size={22} strokeWidth={1.65} />,
    title: "关联本人的运输订单或服务",
    desc: "从您名下已有的联运合同订单或独立服务委托中选择具体单据，由实际承接企业直接跟进处理。",
    cta: "选择关联订单",
  },
  statement: {
    icon: <FileSpreadsheet size={22} strokeWidth={1.65} />,
    title: "关联本人的费用对账单",
    desc: "针对特定往来对账单中的费用明细、结算金额或核销进度发起专项咨询或异议投诉。",
    cta: "选择关联对账单",
  },
  customer: {
    icon: <Building2 size={22} strokeWidth={1.65} />,
    title: "关联当前获权客户组织",
    desc: "围绕所属企业货主组织的档案资质、合作关系或综合服务事项发起咨询或建议。",
    cta: "选择客户组织",
  },
};

function SupportWizardView({
  request,
  items,
  onNavigate,
}: {
  request: ClientPageRequest;
  items: ClientItem[];
  onNavigate: (dest: ClientDestination) => void;
}) {
  const stepIndex = !request.params.category ? 0 : 1;
  const gridClass = items.length === 3 ? "mm-grid-3" : "mm-grid-2";

  return (
    <div style={{ display: "grid", gap: 22 }}>
      <div className="mm-ws-section-card" style={{ padding: "18px 22px" }}>
        <Stepper steps={SUPPORT_WIZARD_STEPS} current={stepIndex} label="新建客服工单流程" />
      </div>

      <div className={gridClass}>
        {items.map(item => {
          const meta = SUPPORT_CHOICE_CARDS[item.id];
          return (
            <button
              key={item.id}
              type="button"
              className="mm-ws-choice-card"
              onClick={() => item.destination && onNavigate(item.destination)}
            >
              <div style={{ display: "grid", gap: 12 }}>
                <span style={{ color: "var(--foreground)", display: "inline-flex" }}>
                  {meta?.icon ?? <MessageSquare size={22} strokeWidth={1.65} />}
                </span>
                <div>
                  <h3 className="mm-ws-choice-title">{meta?.title ?? item.title}</h3>
                  <p className="mm-ws-choice-desc">
                    {meta?.desc ?? item.detail ?? "点击选择此项进入下一步填写具体说明。"}
                  </p>
                </div>
              </div>
              <span className="mm-ws-choice-cta">
                {meta?.cta ?? "选择此项"} <MoveRightIcon size={15} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SupportDetailView({
  items,
  onNavigate,
}: {
  items: ClientItem[];
  onNavigate: (dest: ClientDestination) => void;
}) {
  const timelineItems = items.filter(i => /^(本人|客服)\s*·/.test(i.title));
  const summaryFacts = items.filter(i => !/^(本人|客服)\s*·/.test(i.title) && !i.destination);
  const linkedJumpItems = items.filter(i => !/^(本人|客服)\s*·/.test(i.title) && Boolean(i.destination));

  const timelineEvents: TimelineEvent[] = timelineItems.map(entry => {
    const lines = (entry.detail ?? "").split(/\r?\n/);
    const at = lines[0] ?? "";
    const bodyLines = lines.slice(1);
    const isMe = entry.title.startsWith("本人");
    return {
      id: entry.id,
      at,
      actor: isMe ? "货主本人" : "平台 / 企业客服",
      title: entry.title.replace(/^(本人|客服)\s*·\s*/, ""),
      meta: entry.status,
      detail: bodyLines.length ? (
        <div style={{ display: "grid", gap: 4 }}>
          {bodyLines.map((line, idx) => (
            <p key={idx} style={{ margin: 0 }}>{line}</p>
          ))}
        </div>
      ) : undefined,
      tone: entry.status?.includes("未接通") ? "neutral" : isMe ? "neutral" : "success",
      icon: isMe ? <UserCheck size={14} /> : <MessageSquare size={14} />,
    };
  });

  return (
    <div style={{ display: "grid", gap: 20 }}>
      {(summaryFacts.length > 0 || linkedJumpItems.length > 0) && (
        <section className="mm-ws-section-card">
          <div className="mm-ws-section-head">
            <h2>工单受理概况</h2>
          </div>
          <dl className="mm-ws-kv-grid">
            {summaryFacts.map(fact => (
              <div key={fact.id} className="mm-ws-kv-cell">
                <dt className="mm-ws-kv-label">
                  <span>{fact.title}</span>
                  {fact.status && (
                    <Badge tone={statusBadgeTone(fact.status)} size="sm">
                      {fact.status}
                    </Badge>
                  )}
                </dt>
                <dd className="mm-ws-kv-value mm-tabular">{fact.detail || "—"}</dd>
              </div>
            ))}
          </dl>
          {linkedJumpItems.length > 0 && (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, paddingTop: 4 }}>
              {linkedJumpItems.map(link => (
                <div key={link.id}>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => link.destination && onNavigate(link.destination)}
                >
                  {link.title} <DiagonalArrowIcon size={13} />
                </Button>
                {link.detail && <p className="mm-ws-settings-desc">{link.detail}</p>}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {timelineEvents.length > 0 && (
        <section className="mm-ws-section-card">
          <div className="mm-ws-section-head">
            <h2>沟通与办理进展</h2>
          </div>
          <Timeline events={timelineEvents} now={Date.now()} label="客服工单处理时间线" />
        </section>
      )}
    </div>
  );
}

function MessageDetailView({
  items,
  onNavigate,
}: {
  items: ClientItem[];
  onNavigate: (dest: ClientDestination) => void;
}) {
  const contentItem = items.find(i => i.id === "content");
  const stateItem = items.find(i => i.id === "state");
  const receivedItem = items.find(i => i.id === "received");
  const occurredItem = items.find(i => i.id === "occurred");
  const sourceLink = items.find(i => i.id === "source" && i.destination);
  const notices = items.filter(i => i.id === "delivery" || i.id === "source-unavailable");

  return (
    <article className="mm-ws-section-card" style={{ gap: 18 }}>
      <div style={{ paddingBottom: 14, borderBottom: "1px solid var(--border-subtle)", display: "grid", gap: 8 }}>
        <div className="mm-meta-row">
          {stateItem?.detail && <Badge tone="info" size="sm">{stateItem.detail}</Badge>}
          {receivedItem?.detail && <span className="mm-tabular">接收于：{receivedItem.detail}</span>}
          {occurredItem?.detail && <span className="mm-tabular">业务发生：{occurredItem.detail}</span>}
        </div>
        <h2 style={{ margin: 0, fontSize: 19, fontWeight: 650, color: "var(--foreground)" }}>
          {contentItem?.title ?? "站内消息通知"}
        </h2>
      </div>

      <div style={{ fontSize: 15, lineHeight: 1.75, color: "var(--foreground)", whiteSpace: "pre-line" }}>
        {contentItem?.detail ?? "请进入关联业务对象核对最新状态。"}
      </div>

      {notices.map(item => <p key={item.id} className="mm-ws-section-note">{item.title} · {item.detail}</p>)}
      {sourceLink?.destination && (
        <div style={{ paddingTop: 12, borderTop: "1px solid var(--border-subtle)" }}>
          <Button type="button" variant="primary" size="sm" onClick={() => onNavigate(sourceLink.destination!)}>
            {sourceLink.title} <MoveRightIcon size={15} />
          </Button>
        </div>
      )}
    </article>
  );
}

function WizardChoiceCardsView({
  shortRouteId,
  items,
  onNavigate,
}: {
  shortRouteId: string;
  items: ClientItem[];
  onNavigate: (dest: ClientDestination) => void;
}) {
  const staticFacts = items.filter(i => !i.destination);
  const choices = items.filter(i => Boolean(i.destination));
  const gridClass = choices.length === 3 ? "mm-grid-3" : "mm-grid-2";

  const iconForChoice = (item: ClientItem) => {
    if (item.id === "sender" || item.title.includes("发货")) return <Truck size={22} strokeWidth={1.65} />;
    if (item.id === "recipient" || item.title.includes("收货")) return <MapPin size={22} strokeWidth={1.65} />;
    if (shortRouteId.includes("report")) return <Clock size={22} strokeWidth={1.65} />;
    return <Layers size={22} strokeWidth={1.65} />;
  };

  const descForChoice = (item: ClientItem) => {
    if (item.detail) return item.detail;
    if (item.id === "sender") return "用于登记货物起运仓库、工厂、园区或铁路始发站场的发货联系人地址。";
    if (item.id === "recipient") return "用于登记终端客户、目的港码头或到站交接点的收货联系人地址。";
    return "点击选定此项并继续下一步配置。";
  };

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {staticFacts.length > 0 && (
        <section className="mm-ws-section-card">
          <dl className="mm-ws-kv-grid">
            {staticFacts.map(fact => (
              <div key={fact.id} className="mm-ws-kv-cell">
                <dt className="mm-ws-kv-label">{fact.title}</dt>
                <dd className="mm-ws-kv-value mm-tabular">{fact.detail || "—"}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      <div className={gridClass}>
        {choices.map(item => (
          <button
            key={item.id}
            type="button"
            className="mm-ws-choice-card"
            onClick={() => item.destination && onNavigate(item.destination)}
          >
            <div style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
                <span style={{ color: "var(--foreground)", display: "inline-flex" }}>{iconForChoice(item)}</span>
                {item.status && (
                  <Badge tone={statusBadgeTone(item.status)} size="sm">
                    {item.status}
                  </Badge>
                )}
              </div>
              <div>
                <h3 className="mm-ws-choice-title">{item.title}</h3>
                <p className="mm-ws-choice-desc">{descForChoice(item)}</p>
              </div>
            </div>
            <span className="mm-ws-choice-cta">
              选择并继续 <MoveRightIcon size={15} />
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function AddressBooksView({
  shortRouteId,
  items,
  emptyText,
  onNavigate,
  createShortcut,
}: {
  shortRouteId: string;
  items: ClientItem[];
  emptyText?: string;
  onNavigate: (dest: ClientDestination) => void;
  createShortcut?: ClientItem;
}) {
  if (items.length === 0) {
    return (
      <EmptyState
        icon={<MapPin size={22} />}
        title={emptyText || "尚未保存常用收发地址"}
        description="保存常用发货与收货联系人地址后，提交运输需求时可直接选用并自动固化快照。"
        action={
          createShortcut?.destination ? (
            <Button type="button" variant="primary" size="sm" onClick={() => onNavigate(createShortcut.destination!)}>
              <Plus size={14} /> {createShortcut.title}
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div className="mm-grid-2">
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          className="mm-ws-choice-card"
          onClick={() => item.destination && onNavigate(item.destination)}
        >
          <div style={{ display: "grid", gap: 10, width: "100%" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
              <MapPin size={20} strokeWidth={1.65} style={{ color: "var(--foreground)" }} />
              {item.status && (
                <Badge tone={statusBadgeTone(item.status)} size="sm">
                  {item.status}
                </Badge>
              )}
            </div>
            <div>
              <h3 className="mm-ws-choice-title">{item.title}</h3>
              <p className="mm-ws-choice-desc mm-tabular">
                {item.detail ||
                  (shortRouteId === "profile-address-books"
                    ? "管理该地址簿名下的常用发货起运点与收货到达点联系人信息。"
                    : "点击查看完整地址详情、修改或设为默认地址。")}
              </p>
            </div>
          </div>
          <span className="mm-ws-choice-cta">
            {shortRouteId === "profile-address-books" ? "进入地址簿" : "查看详情"} <MoveRightIcon size={15} />
          </span>
        </button>
      ))}
    </div>
  );
}

function InboxView({
  items,
  emptyText,
  onNavigate,
}: {
  items: ClientItem[];
  emptyText?: string;
  onNavigate: (dest: ClientDestination) => void;
}) {
  const stateItems = items.filter(i => i.id.startsWith("state-") && i.destination);
  const topicItems = items.filter(i => (i.id === "all-topics" || i.id.startsWith("topic-")) && i.destination);
  const messages = items.filter(
    i =>
      !i.id.startsWith("state-") &&
      i.id !== "all-topics" &&
      !i.id.startsWith("topic-") &&
      i.id !== "empty",
  );

  const activeState = stateItems.find(i => i.status === "当前")?.id ?? stateItems[0]?.id ?? "state-inbox";
  const hasActiveTopic = topicItems.some(i => i.status === "当前类型");

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {(stateItems.length > 0 || topicItems.length > 0) && (
        <div className="mm-ws-filter-panel">
          {stateItems.length > 0 && (
            <div>
              <SegmentedControl
                value={activeState}
                onValueChange={val => {
                  const target = stateItems.find(i => i.id === val);
                  if (target?.destination) onNavigate(target.destination);
                }}
                options={stateItems.map(i => ({ value: i.id, label: i.title }))}
              />
            </div>
          )}
          {topicItems.length > 0 && (
            <div className="mm-pill-row">
              {topicItems.map(t => {
                const active = t.id === "all-topics" ? !hasActiveTopic : t.status === "当前类型";
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="mm-pill"
                    data-active={active ? "true" : undefined}
                    onClick={() => t.destination && onNavigate(t.destination)}
                  >
                    {t.id === "all-topics" ? "全部类型" : t.title}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {messages.length > 0 ? (
        <div className="mm-ws-table-card">
          {messages.map(msg => {
            const unread = msg.status === "未读";
            return msg.destination ? (
              <button
                key={msg.id}
                type="button"
                className="mm-ws-table-row mm-ws-table-row-clickable"
                onClick={() => onNavigate(msg.destination!)}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    {unread && <span className="mm-ws-unread-dot" aria-hidden="true" />}
                    <span className="mm-ws-record-title" style={{ fontWeight: unread ? 650 : 500 }}>
                      {msg.title}
                    </span>
                    {msg.status && (
                      <Badge tone={statusBadgeTone(msg.status)} size="sm">
                        {msg.status}
                      </Badge>
                    )}
                  </div>
                  {msg.detail && <div className="mm-ws-record-detail mm-tabular">{msg.detail}</div>}
                </div>
                <ChevronRight size={16} className="mm-ws-row-chevron" />
              </button>
            ) : (
              <div key={msg.id} className="mm-ws-table-row">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="mm-ws-record-title">{msg.title}</div>
                  {msg.detail && <div className="mm-ws-record-detail">{msg.detail}</div>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <EmptyState
          icon={<Inbox size={22} />}
          title="暂无符合条件的系统消息"
          description={emptyText || "业务进度通知、账期提醒与公告发布后将在此展示。"}
        />
      )}
    </div>
  );
}

function SupportCasesView({
  request,
  items,
  emptyText,
  onNavigate,
  createShortcut,
}: {
  request: ClientPageRequest;
  items: ClientItem[];
  emptyText?: string;
  onNavigate: (dest: ClientDestination) => void;
  createShortcut?: ClientItem;
}) {
  const catItems = items.filter(i => (i.id === "all" || i.id.startsWith("category-")) && i.destination);
  const stateItems = items.filter(i => i.id.startsWith("state-") && i.destination);
  const cases = items.filter(
    i =>
      i.id !== "all" &&
      !i.id.startsWith("category-") &&
      !i.id.startsWith("state-") &&
      i.id !== "empty",
  );

  const activeCatId = request.params.category ? `category-${request.params.category}` : "all";
  const activeStateId = request.params.state ? `state-${request.params.state}` : "";

  return (
    <div style={{ display: "grid", gap: 16 }}>
      {(catItems.length > 0 || stateItems.length > 0) && (
        <div className="mm-ws-filter-panel">
          {catItems.length > 0 && (
            <div>
              <SegmentedControl
                value={activeCatId}
                onValueChange={val => {
                  const target = catItems.find(c => c.id === val);
                  if (target?.destination) onNavigate(target.destination);
                }}
                options={catItems.map(c => ({ value: c.id, label: c.id === "all" ? "全部事项" : c.title }))}
              />
            </div>
          )}
          {stateItems.length > 0 && (
            <div className="mm-pill-row">
              {stateItems.map(s => (
                <button
                  key={s.id}
                  type="button"
                  className="mm-pill"
                  data-active={activeStateId === s.id ? "true" : undefined}
                  onClick={() => s.destination && onNavigate(s.destination)}
                >
                  {s.title}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {cases.length > 0 ? (
        <div className="mm-ws-table-card">
          {cases.map(row => (
            <button
              key={row.id}
              type="button"
              className="mm-ws-table-row mm-ws-table-row-clickable"
              onClick={() => row.destination && onNavigate(row.destination)}
            >
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="mm-ws-record-title">{row.title}</span>
                  {row.status && (
                    <Badge tone={statusBadgeTone(row.status)} size="sm">
                      {row.status}
                    </Badge>
                  )}
                </div>
                {row.detail && <div className="mm-ws-record-detail mm-tabular">{row.detail}</div>}
              </div>
              <ChevronRight size={16} className="mm-ws-row-chevron" />
            </button>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<MessageSquareWarning size={22} />}
          title="暂无咨询或投诉工单"
          description={emptyText || "如在运输履约、对账核销或开票过程中需要协助，可点击下方按钮发起工单。"}
          action={
            createShortcut?.destination ? (
              <Button type="button" variant="primary" size="sm" onClick={() => onNavigate(createShortcut.destination!)}>
                <Plus size={14} /> {createShortcut.title}
              </Button>
            ) : undefined
          }
        />
      )}
    </div>
  );
}

function FinanceHubView({
  items,
  emptyText,
  onNavigate,
  onNavigateShort,
}: {
  items: ClientItem[];
  emptyText?: string;
  onNavigate: (dest: ClientDestination) => void;
  onNavigateShort?: (shortId: string) => void;
}) {
  const groups = new Map<
    string,
    { orderNo: string; seller?: string; order?: ClientItem; finance?: ClientItem; invoices?: ClientItem }
  >();
  const loose: ClientItem[] = [];

  for (const item of items) {
    const match = /^(.+):(order|finance|invoices)$/.exec(item.id);
    if (!match) {
      loose.push(item);
      continue;
    }
    const [, orderId, kind] = match;
    const existing = groups.get(orderId) ?? { orderNo: item.title.split(" · ")[0] ?? orderId };
    if (kind === "order") {
      existing.order = item;
      if (item.detail) existing.seller = item.detail;
    }
    if (kind === "finance") {
      existing.finance = item;
      if (item.detail) existing.seller = item.detail;
    }
    if (kind === "invoices") existing.invoices = item;
    groups.set(orderId, existing);
  }

  const list = [...groups.entries()];
  if (list.length === 0 && loose.length === 0) {
    return (
      <EmptyState
        icon={<CreditCard size={22} />}
        title={emptyText || "当前暂无可办理账务的已确认订单"}
        description="合同订单成立后，可在此按签约承运企业独立核对往来账单、提交转账凭证与申请开票。"
        action={
          onNavigateShort ? (
            <Button type="button" variant="primary" size="sm" onClick={() => onNavigateShort("transport-demands")}>
              前往提交运输需求 <MoveRightIcon size={14} />
            </Button>
          ) : undefined
        }
      />
    );
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      {loose.map(item => item.destination
        ? <div key={item.id}><Button type="button" variant="secondary" size="sm"
            onClick={() => onNavigate(item.destination!)}>{item.title}</Button></div>
        : <p key={item.id} role="status">{item.title}{item.detail && " · " + item.detail}</p>)}
      {list.map(([orderId, group]) => (
        <div key={orderId} className="mm-ws-record-card">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="mm-ws-record-title mm-tabular">{group.orderNo}</div>
            {group.seller && <div className="mm-ws-record-detail">签约企业 {group.seller}</div>}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {group.finance?.destination && (
              <Button type="button" variant="primary" size="sm" onClick={() => onNavigate(group.finance!.destination!)}>
                费用与账单
              </Button>
            )}
            {group.invoices?.destination && (
              <Button type="button" variant="secondary" size="sm" onClick={() => onNavigate(group.invoices!.destination!)}>
                发票与申请
              </Button>
            )}
            {group.order?.destination && (
              <Button type="button" variant="ghost" size="sm" onClick={() => onNavigate(group.order!.destination!)}>
                合同详情 <DiagonalArrowIcon size={13} />
              </Button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 对照仅保留本页用户勾选的原报价，不跨页拼接快照，不生成推荐价。 */
function QuoteList({ items, statusFilter, onNavigate }: Pick<ShipperViewRenderProps, "items" | "statusFilter" | "onNavigate">) {
  const [selected, select] = useState<string[]>([]);
  const [comparing, compare] = useState(false);
  const isQuote = (row: ClientItem) => row.destination?.routeId.replace(/^multimodal[.]/, "") === "transport-quote";
  const rows = items.filter(row => isQuote(row) && (statusFilter === "all" || row.status === statusFilter));
  const chosen = rows.filter(row => selected.includes(row.id));
  const focused = comparing && chosen.length >= 2;
  return <div style={{ display:"grid", gap:12 }}>
    {rows.length > 1 && <div className="mm-ws-line-card">
      <div className="mm-ws-line-card-head" style={{ flexWrap:"wrap" }}>
        <strong>本页已选 {chosen.length} 份报价</strong>
        <Button type="button" size="sm" variant="secondary" disabled={chosen.length < 2} onClick={() => compare(!focused)}>
          {focused ? "返回本页全部报价" : "并排对照所选报价"}
        </Button>
      </div>
      <span>本页份额序号仅用于区分来源。不同服务段、数量或计量单位的报价不能直接比价。成交须逐份核对。</span>
    </div>}
    <div style={{ display:"grid", gap:12, alignItems:"stretch", gridTemplateColumns:"repeat(auto-fit, minmax(min(100%, 300px), 1fr))" }}>
      {(focused ? chosen : rows).map(row => <article className="mm-ws-line-card" key={row.id} style={{ minWidth:0, overflowWrap:"anywhere" }}>
        <div className="mm-ws-line-card-head" style={{ flexWrap:"wrap" }}>
          <strong>{row.title}</strong>{row.status && <Badge tone={statusBadgeTone(row.status)} size="sm">{row.status}</Badge>}
        </div>
        <div className="mm-tabular" style={{ whiteSpace:"pre-line", fontSize:14, lineHeight:1.75 }}>{row.detail}</div>
        <div className="mm-ws-line-card-head" style={{ alignSelf:"end", flexWrap:"wrap" }}>
          {rows.length > 1 && <label><input type="checkbox" checked={selected.includes(row.id)} onChange={event => {
            const checked = event.target.checked;
            select(ids => checked ? [...ids, row.id] : ids.filter(id => id !== row.id));
            if (!checked && chosen.length <= 2) compare(false);
          }} /> 加入对照</label>}
          <Button type="button" size="sm" variant="secondary" onClick={() => onNavigate(row.destination!)}>核对报价与议价</Button>
        </div>
      </article>)}
    </div>
    {items.filter(row => !isQuote(row)).map(row => row.destination
      ? <div key={row.id}><Button type="button" size="sm" variant="ghost" onClick={() => onNavigate(row.destination!)}>{row.title}</Button></div>
      : <div key={row.id}><strong>{row.title}</strong><p>{row.detail}</p></div>)}
  </div>;
}

function emptyIconFor(shortRouteId: string) {
  if (shortRouteId.includes("demand")) return <FileText size={22} />;
  if (shortRouteId.includes("quote")) return <FileSpreadsheet size={22} />;
  if (shortRouteId.includes("booking")) return <CalendarClock size={22} />;
  if (shortRouteId.includes("recurring")) return <Repeat size={22} />;
  if (shortRouteId.includes("address")) return <MapPin size={22} />;
  if (shortRouteId === PORTAL_CLIENT_ROUTES.applications) return <Handshake size={22} />;
  return <Package size={22} />;
}

export function ShipperRouteBody({
  shortRouteId,
  request,
  items,
  emptyText,
  statusFilter,
  busy,
  onNavigate,
  onNavigateShort,
  onExecuteAction,
  onOpenFirstAction,
  firstActionLabel,
  headerShortcuts = [],
  onOpenPublicSchedules,
  onOpenPublicOpportunities,
  inlineFormMode = false,
}: ShipperViewRenderProps & { inlineFormMode?: boolean }) {
  if (shortRouteId === "profile-account" || shortRouteId === "profile-account-edit") {
    return <ProfileAccountView items={items} busy={busy} onNavigate={onNavigate} />;
  }
  if (shortRouteId === "customer-communications-subscriptions") {
    return (
      <SubscriptionsView
        items={items}
        busy={busy}
        onNavigate={onNavigate}
        onExecuteAction={onExecuteAction}
      />
    );
  }
  if (shortRouteId === "customer-communications-support-choose") {
    return <SupportWizardView request={request} items={items} onNavigate={onNavigate} />;
  }
  if (shortRouteId === "customer-communications-support-detail") {
    return <SupportDetailView items={items} onNavigate={onNavigate} />;
  }
  if (shortRouteId === "customer-communications-message") {
    return <MessageDetailView items={items} onNavigate={onNavigate} />;
  }
  if (
    shortRouteId === "profile-address-select" ||
    shortRouteId === "transport-address-books" ||
    shortRouteId === "transport-project-routes" ||
    (shortRouteId === "message-report-subscription-create" && !inlineFormMode)
  ) {
    return <WizardChoiceCardsView shortRouteId={shortRouteId} items={items} onNavigate={onNavigate} />;
  }
  if (shortRouteId === "profile-address-books" || shortRouteId === "profile-addresses") {
    return (
      <AddressBooksView
        shortRouteId={shortRouteId}
        items={items}
        emptyText={emptyText}
        onNavigate={onNavigate}
        createShortcut={headerShortcuts[0]}
      />
    );
  }
  if (shortRouteId === "customer-communications-inbox") {
    return <InboxView items={items} emptyText={emptyText} onNavigate={onNavigate} />;
  }
  if (shortRouteId === "customer-communications-support") {
    return (
      <SupportCasesView
        request={request}
        items={items}
        emptyText={emptyText}
        onNavigate={onNavigate}
        createShortcut={headerShortcuts[0]}
      />
    );
  }
  if (shortRouteId === "customer-finance") {
    return (
      <FinanceHubView
        items={items}
        emptyText={emptyText}
        onNavigate={onNavigate}
        onNavigateShort={onNavigateShort}
      />
    );
  }
  if (shortRouteId === "transport-quotes" && items.length > 0) {
    return <QuoteList key={JSON.stringify([request.params, statusFilter])} items={items} statusFilter={statusFilter} onNavigate={onNavigate} />;
  }

  // 草稿选址与分类配置等已被内联结构化表单接管的辅助项，不再重复渲染在表单上方
  if (
    inlineFormMode &&
    (shortRouteId === "transport-draft" ||
      shortRouteId === "service-draft" ||
      shortRouteId === "transport-demand-addresses" ||
      shortRouteId === PUBLISHING_CLIENT_ROUTES.news ||
      shortRouteId === PORTAL_CLIENT_ROUTES.preferences)
  ) {
    const facts = items.filter(item => item.id === "state" || item.id === "scope" || item.id === "current" || item.id === "inquiry-enterprise" || item.id === "service-content-source"
      || item.id.startsWith("address-") || item.id === "address-original-demand");
    if (!facts.length) return null;
    items = facts;
  }

  const filtered =
    statusFilter === "all" ? items : items.filter(item => item.status === statusFilter);
  const staticFacts = filtered.filter(item => !item.destination);
  const linkedItems = filtered.filter(item => Boolean(item.destination));

  if (filtered.length === 0) {
    if (inlineFormMode) return null;

    let fallbackAction: ReactNode;
    if (headerShortcuts.length > 0) {
      fallbackAction = (
        <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 10 }}>
          {headerShortcuts.map((shortcut, idx) => (
            <Button
              key={shortcut.id}
              type="button"
              variant={idx === 0 ? "primary" : "secondary"}
              size="sm"
              onClick={() => shortcut.destination && onNavigate(shortcut.destination)}
            >
              <Plus size={14} /> {shortcut.title}
            </Button>
          ))}
        </div>
      );
    } else if (firstActionLabel && onOpenFirstAction) {
      fallbackAction = (
        <Button type="button" variant="primary" size="sm" onClick={onOpenFirstAction}>
          {firstActionLabel}
        </Button>
      );
    } else if (shortRouteId === "transport-bookings" && onOpenPublicSchedules) {
      fallbackAction = (
        <Button type="button" variant="primary" size="sm" onClick={onOpenPublicSchedules}>
          浏览公开班期并申请订舱 <DiagonalArrowIcon size={14} />
        </Button>
      );
    } else if (shortRouteId === PORTAL_CLIENT_ROUTES.applications && onOpenPublicOpportunities) {
      fallbackAction = (
        <Button type="button" variant="primary" size="sm" onClick={onOpenPublicOpportunities}>
          浏览公开合作机会 <DiagonalArrowIcon size={14} />
        </Button>
      );
    } else if (
      (shortRouteId === "transport-orders" || shortRouteId === "transport-quotes") &&
      onNavigateShort
    ) {
      fallbackAction = (
        <Button type="button" variant="primary" size="sm" onClick={() => onNavigateShort("transport-demands")}>
          前往提交运输需求 <MoveRightIcon size={14} />
        </Button>
      );
    }

    return (
      <EmptyState
        icon={emptyIconFor(shortRouteId)}
        title={emptyText || "当前暂无记录"}
        description={
          fallbackAction
            ? "您可以点击下方按钮立即发起办理，或切换左侧栏目查看其他业务。"
            : "相关业务数据产生后将自动在此展示。"
        }
        action={fallbackAction}
      />
    );
  }

  // 详情页模式：静态事实字段用紧凑 2 列键值卡，关联入口用交互选择卡
  const isDetailLayout = staticFacts.length >= 2;
  if (isDetailLayout) {
    return (
      <div style={{ display: "grid", gap: 18 }}>
        <section className="mm-ws-section-card">
          <dl className="mm-ws-kv-grid">
            {staticFacts.map(fact => (
              <div key={fact.id} className="mm-ws-kv-cell">
                <dt className="mm-ws-kv-label">
                  <span>{fact.title}</span>
                  {fact.status && (
                    <Badge tone={statusBadgeTone(fact.status)} size="sm">
                      {fact.status}
                    </Badge>
                  )}
                </dt>
                <dd className="mm-ws-kv-value mm-tabular">{fact.detail || "—"}</dd>
              </div>
            ))}
          </dl>
        </section>

        {linkedItems.length > 0 && (
          <section className="mm-ws-section-card">
            <div className="mm-ws-section-head">
              <h2>关联业务与办理入口</h2>
            </div>
            <div className="mm-grid-2">
              {linkedItems.map(item => (
                <button
                  key={item.id}
                  type="button"
                  className="mm-ws-topic-card"
                  onClick={() => onNavigate(item.destination!)}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="mm-ws-record-title">{item.title}</span>
                      {item.status && (
                        <Badge tone={statusBadgeTone(item.status)} size="sm">
                          {item.status}
                        </Badge>
                      )}
                    </div>
                    {item.detail && <div className="mm-ws-record-detail mm-tabular">{item.detail}</div>}
                  </div>
                  <ChevronRight size={16} className="mm-ws-row-chevron" />
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  return (
    <div className="mm-ws-table-card">
      {filtered.map(item => {
        const segments = splitDetailSegments(item.detail);
        const body = (
          <>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className="mm-ws-record-title">{item.title}</span>
                {item.status && (
                  <Badge tone={statusBadgeTone(item.status)} size="sm">
                    {item.status}
                  </Badge>
                )}
              </div>
              {segments.length > 1 ? (
                <div className="mm-ws-record-meta" style={{ marginTop: 4 }}>
                  {segments.map((seg, idx) => (
                    <span key={idx} className="mm-tabular">
                      {seg}
                    </span>
                  ))}
                </div>
              ) : item.detail ? (
                <div className="mm-ws-record-detail mm-tabular">{item.detail}</div>
              ) : null}
            </div>
            {item.destination && <ChevronRight size={16} className="mm-ws-row-chevron" />}
          </>
        );
        return item.destination ? (
          <button
            key={item.id}
            type="button"
            className="mm-ws-table-row mm-ws-table-row-clickable"
            onClick={() => onNavigate(item.destination!)}
          >
            {body}
          </button>
        ) : (
          <div key={item.id} className="mm-ws-table-row">
            {body}
          </div>
        );
      })}
    </div>
  );
}
