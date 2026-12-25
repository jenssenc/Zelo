/** 普通待办的浏览器展示与读取代次；只消费原结果，不读取服务、生成路径或授予业务权。 */
import { useEffect, useRef, useState } from "react";
import type { ClientLocale } from "@rental-os/platform-client-contracts";
import type { EventWorkItem, EventWorkItems } from "@rental-os/multimodal-core/event-work-items";

export type { EventWorkItem, EventWorkItems };
export interface EventWorkItemsRead {
  /** 根读取时捕获的会话／权限／对象代次，不能由业务响应或客户输入填写。 */
  readKey: string;
  value: EventWorkItems;
}
export interface EventWorkItemResponsibility {
  readKey: string;
  workItemKey: EventWorkItem["key"];
  tenantId: EventWorkItem["tenantId"];
  audience: EventWorkItem["audience"];
  enterpriseId: EventWorkItem["enterpriseId"];
  target: Pick<EventWorkItem["target"], "kind" | "id">;
  currentRevision: EventWorkItem["currentRevision"];
  /** 来自原对象的当前责任／待接手投影，仅为普通文本。 */
  label: string;
}
export type EventWorkItemNavigation = Partial<Record<EventWorkItem["target"]["kind"],
  (item: EventWorkItem) => void | Promise<void>>>;
export interface EventWorkItemsProps {
  /** 根原 queryKey／ClientScope 与页面代次对应的当前读取定位。 */
  current: { readKey: string; tenantId: string };
  result?: EventWorkItemsRead;
  loading: boolean;
  error?: unknown;
  disabled?: boolean;
  responsibilities?: readonly EventWorkItemResponsibility[];
  /** 由本端已登记目标映射提供，并沿根当前读取寿命核验；结果内没有可执行路径。 */
  navigation?: EventWorkItemNavigation;
  /** 无企业询价等空投影时，由根绑定原来源详情，组件不猜对象。 */
  openOrigin?: () => void | Promise<void>;
  /** 等待根当前只读请求完成；失败须拒绝或返回原 query 的 isError。 */
  onRetry?: () => Promise<unknown>;
}

const copy = {
  "zh-CN": {
    section: "业务待办", loading: "正在读取当前待办…", unread: "当前待办尚未读取", retry: "重新读取", readComplete: "已重新读取",
    failed: "待办读取未完成", denied: "当前无权读取此待办", conflict: "原来源需要核对", missing: "原来源当前不可读取",
    unavailable: "待办结果暂不可用", recovery: "请重新读取当前消息或业务详情。", actionFailed: "入口暂不可用，请重新读取当前待办。",
    waiting: "本次提交尚无企业询价", waitingDetail: "当前分派情况请在原需求详情核对。",
    empty: "当前没有可见待办", emptyDetail: "消息已读或归档不代表业务已办理。", origin: "查看原业务",
    pending: "待处理", changed: "已变化，需核对", resolved: "本次待办已结束",
    source: "原对象", target: "办理对象", sourceRevision: "原对象版本", targetRevision: "待办依据版本",
    currentRevision: "当前对象版本", businessState: "当前业务状态", responsibility: "当前责任",
    responsibilityMissing: "未提供，请在原详情核对", enterprise: "企业范围", publicScope: "平台责任范围",
    audience: "处理受众", operator: "当前企业或责任方成员", client: "本人货主", delivery: "站内收件",
    received: "本人收件已记录", notReceived: "当前无本人收件", notConnected: "无法核实站内收件",
    receivedDetail: "站内收件不代表业务已办理，也不证明短信等其他渠道已送达。",
    notReceivedDetail: "个人清空后仍可在原业务核对办理进展。",
    notConnectedDetail: "请在原业务查看当前进展；目前不能确认该通知已投递。",
    changedDetail: "对象或业务状态已变化，请到原详情核对后再办理。",
    resolvedDetail: "本次待办已结束，业务最终结果请查看原详情。", noNavigation: "原业务入口尚未接入",
    inquiry: "询价", quote: "报价", support: "客服工单", supervision_case: "监管事项", demand: "需求", share: "需求份额",
    demandTitle: "企业询价", quoteTitle: "本人报价", governanceTitle: "治理责任", supervisionTitle: "监管说明",
    openInquiry: "查看询价", openQuote: "查看报价", openSupport: "查看原工单", openSupervision: "查看监管事项",
  },
  "en-US": {
    section: "Business follow-ups", loading: "Reading current follow-ups…", unread: "Current follow-ups have not been read", retry: "Read again", readComplete: "Read again",
    failed: "Follow-ups could not be read", denied: "You cannot read this follow-up", conflict: "The original source needs review", missing: "The original source is unavailable",
    unavailable: "Follow-up results are unavailable", recovery: "Read the current message or business detail again.", actionFailed: "The entry is unavailable. Read current follow-ups again.",
    waiting: "This submission has no enterprise inquiry", waitingDetail: "Check the original demand for the current assignment.",
    empty: "No visible follow-ups", emptyDetail: "Reading or archiving a message does not complete the business.", origin: "View original business",
    pending: "Pending", changed: "Changed — review required", resolved: "This follow-up has ended",
    source: "Original object", target: "Business object", sourceRevision: "Original object revision", targetRevision: "Follow-up revision",
    currentRevision: "Current object revision", businessState: "Current business state", responsibility: "Current responsibility",
    responsibilityMissing: "Not provided; check the original detail", enterprise: "Enterprise scope", publicScope: "Platform responsibility scope",
    audience: "Audience", operator: "Current enterprise or responsible member", client: "Current shipper", delivery: "In-app receipt",
    received: "Your in-app receipt is recorded", notReceived: "No current inbox entry", notConnected: "In-app receipt unavailable",
    receivedDetail: "An in-app receipt does not complete the business or confirm delivery through SMS or other channels.",
    notReceivedDetail: "You can still check progress on the original record after clearing a message.",
    notConnectedDetail: "Check progress in the original business; notification delivery is not confirmed.",
    changedDetail: "The object or business state has changed. Review the original detail before acting.",
    resolvedDetail: "This follow-up has ended. Check the original detail for the final business result.", noNavigation: "The original business entry is not connected",
    inquiry: "Inquiry", quote: "Quote", support: "Support case", supervision_case: "Supervision case", demand: "Demand", share: "Demand share",
    demandTitle: "Enterprise inquiry", quoteTitle: "Your quote", governanceTitle: "Governance responsibility", supervisionTitle: "Supervision response",
    openInquiry: "View inquiry", openQuote: "View quote", openSupport: "View support case", openSupervision: "View supervision case",
  },
} as const;
export const eventWorkItemsCopy = (locale: ClientLocale) => copy[locale];

const scenarioTargets = { demand: "inquiry", quote: "quote", governance: "support", supervision: "supervision_case" } as const;
const scenarioSources = { demand: ["demand", "share"], quote: ["quote"], governance: ["support"], supervision: ["supervision_case"] } as const;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const revision = (value: number) => Number.isInteger(value) && value >= 1 && value <= 4294967295;

/** 仅检查展示所需的原结果一致性；原 HTTP 解析、读权和服务端同Native核验仍在根。 */
export function currentEventWorkItems(props: EventWorkItemsProps, audience: EventWorkItem["audience"]): {
  state: "loading" | "error" | "unread" | "unavailable" | EventWorkItems["state"];
  value?: EventWorkItems;
} {
  if (props.loading) return { state: "loading" };
  if (props.error != null) return { state: "error" };
  if (!props.current.readKey || !props.current.tenantId || !props.result || props.result.readKey !== props.current.readKey) return { state: "unread" };
  const value = props.result.value;
  if (!value || value.storage !== "original_business_objects" || value.businessExecution !== false || !Array.isArray(value.items)
    || value.items.length > 20 || !["available", "waiting_assignment", "not_applicable"].includes(value.state)
    || (value.state === "available") !== (value.items.length > 0) || new Set(value.items.map(item => item?.key)).size !== value.items.length)
    return { state: "unavailable" };
  for (const item of value.items) {
    if (!item || !/^mm24:[a-f0-9]{64}$/.test(item.key) || !Object.hasOwn(scenarioTargets, item.scenario)
      || !item.target || item.target.kind !== scenarioTargets[item.scenario] || !uuid.test(item.target.id) || !revision(item.target.revision)
      || !item.source || !scenarioSources[item.scenario].some(kind => kind === item.source.kind)
      || !uuid.test(item.source.id) || !revision(item.source.revision)
      || item.scenario !== "demand" && (item.source.id !== item.target.id || item.source.revision !== item.target.revision)
      || item.audience !== audience || (item.scenario === "quote" ? item.audience !== "client" : item.audience !== "operator")
      || item.tenantId !== props.current.tenantId || item.enterpriseId !== null && !uuid.test(item.enterpriseId)
      || !revision(item.currentRevision) || typeof item.currentState !== "string" || !item.currentState || item.currentState.length > 191
      || !["pending", "changed", "resolved"].includes(item.state) || item.businessExecution !== false || !item.delivery
      || !["in_app_recorded", "not_received", "not_connected"].includes(item.delivery.state)
      || (item.delivery.state === "in_app_recorded" ? !item.delivery.messageId || !uuid.test(item.delivery.messageId) : item.delivery.messageId !== null))
      return { state: "unavailable" };
  }
  return { state: value.state, value };
}

export function eventWorkItemsError(error: unknown, locale: ClientLocale) {
  const text = copy[locale], code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return code === "denied" ? text.denied : code === "revision_conflict" || code === "state_conflict" || code === "operation_conflict" ? text.conflict
    : code === "not_found" ? text.missing : code === "not_connected" || code === "unavailable" ? text.unavailable : text.failed;
}
export function eventWorkItemPresentation(item: EventWorkItem, locale: ClientLocale) {
  const text = copy[locale];
  return {
    title: ({ demand: text.demandTitle, quote: text.quoteTitle, governance: text.governanceTitle, supervision: text.supervisionTitle })[item.scenario],
    status: text[item.state],
    delivery: ({ in_app_recorded: text.received, not_received: text.notReceived, not_connected: text.notConnected })[item.delivery.state],
    deliveryDetail: ({ in_app_recorded: text.receivedDetail, not_received: text.notReceivedDetail, not_connected: text.notConnectedDetail })[item.delivery.state],
    note: item.state === "changed" ? text.changedDetail : item.state === "resolved" ? text.resolvedDetail : undefined,
    openLabel: ({ inquiry: text.openInquiry, quote: text.openQuote, support: text.openSupport, supervision_case: text.openSupervision })[item.target.kind],
  };
}
const businessStates = {
  "zh-CN": { invited: "已邀请", withdrawn: "已撤回", draft: "草稿", under_review: "待审核", approved: "已批准", rejected: "已拒绝",
    accepted: "已接受", expired: "已到期", superseded: "已有后续版本", open: "待处理", processing: "处理中", awaiting_customer: "待客户答复", resolved: "已处理，待确认",
    closed: "已关闭", awaiting_reply: "待企业说明", awaiting_review: "待监管复核" },
  "en-US": { invited: "Invited", withdrawn: "Withdrawn", draft: "Draft", under_review: "Under review", approved: "Approved", rejected: "Rejected",
    accepted: "Accepted", expired: "Expired", superseded: "Superseded", open: "Open", processing: "In progress", awaiting_customer: "Awaiting customer reply", resolved: "Resolved, awaiting confirmation",
    closed: "Closed", awaiting_reply: "Awaiting enterprise response", awaiting_review: "Awaiting supervision review" },
} as const;
export function eventWorkItemBusinessState(item: EventWorkItem, locale: ClientLocale) {
  const labels: Readonly<Record<string, string>> = businessStates[locale];
  return Object.hasOwn(labels, item.currentState) ? labels[item.currentState] : item.currentState;
}
const responsibilities = {
  "zh-CN": { unclaimed: "责任企业 · 待认领", mine: "由我办理", handoff: "待接手", supervision_review: "待监管复核",
    operations_review: "待运营复核", closed: "已办结" },
  "en-US": { unclaimed: "Enterprise · Awaiting claim", mine: "Assigned to me", handoff: "Awaiting handover acceptance",
    supervision_review: "Awaiting supervision review", operations_review: "Awaiting operations review", closed: "Closed" }
} as const;
export function eventWorkItemResponsibility(props: EventWorkItemsProps, item: EventWorkItem, locale: ClientLocale = "zh-CN") {
  if (item.responsibility) return responsibilities[locale][item.responsibility];
  const sources = props.responsibilities?.filter(source => source?.target && source.readKey === props.current.readKey && source.workItemKey === item.key
    && source.tenantId === item.tenantId && source.audience === item.audience && source.enterpriseId === item.enterpriseId
    && source.target.kind === item.target.kind && source.target.id === item.target.id && source.currentRevision === item.currentRevision);
  if (!sources?.length && item.scenario === "demand" && item.state === "pending")
    return locale === "zh-CN" ? "待本企业受理" : "Awaiting your enterprise's review";
  if (sources?.length !== 1 || typeof sources[0].label !== "string" || !sources[0].label.trim() || sources[0].label.length > 160) return undefined;
  return sources[0].label;
}

/** 只等待根导航／只读重读，保存短暂忙碌与失败；不保留业务结果、授权或操作收据。 */
export function useEventWorkItemsControls(readKey: string, disabled: boolean) {
  const current = useRef({ readKey, disabled }), active = useRef(true), flight = useRef<{ readKey: string } | undefined>(undefined);
  const [state, setState] = useState<{ readKey: string; busy: boolean; failed: boolean }>();
  current.current = { readKey, disabled };
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const run = async (work: () => unknown) => {
    const owner = readKey;
    if (!active.current || current.current.readKey !== owner || current.current.disabled || flight.current?.readKey === owner) return false;
    const ticket = { readKey: owner }; flight.current = ticket;
    setState({ readKey: owner, busy: true, failed: false });
    let failed = false;
    try {
      const result = await work();
      const failedRead = (value: unknown): boolean => Array.isArray(value) ? value.some(failedRead)
        : Boolean(value && typeof value === "object" && "isError" in value && value.isError);
      failed = failedRead(result);
    } catch { failed = true; }
    finally {
      if (flight.current === ticket) {
        flight.current = undefined;
        if (active.current && current.current.readKey === owner) setState({ readKey: owner, busy: false, failed });
      }
    }
    return !failed && active.current && current.current.readKey === owner;
  };
  return { busy: state?.readKey === readKey && state.busy, failed: state?.readKey === readKey && state.failed, run };
}
