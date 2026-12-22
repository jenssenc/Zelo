/** CustomerWebsite消息详情补充；只读原client报价投影，导航和重读沿根当前读取寿命。 */
import { useEffect, useId, useRef, useState } from "react";
import type { ClientLocale } from "@rental-os/platform-client-contracts";
import type { EventWorkItem, EventWorkItems } from "@rental-os/multimodal-core/event-work-items";

export interface CustomerEventWorkItemResponsibility {
  readKey: string;
  workItemKey: EventWorkItem["key"];
  tenantId: EventWorkItem["tenantId"];
  audience: EventWorkItem["audience"];
  enterpriseId: EventWorkItem["enterpriseId"];
  target: Pick<EventWorkItem["target"], "kind" | "id">;
  currentRevision: EventWorkItem["currentRevision"];
  /** 原对象当前责任的受权文本投影，不从企业ID推断人员。 */
  label: string;
}
export interface CustomerEventWorkItemsProps {
  locale?: ClientLocale;
  /** 根捕获的原会话／权限／对象／页面代次，响应和客户输入不能填写。 */
  current: { readKey: string; tenantId: string };
  result?: { readKey: string; value: EventWorkItems };
  loading: boolean;
  error?: unknown;
  disabled?: boolean;
  responsibilities?: readonly CustomerEventWorkItemResponsibility[];
  /** 仅本端已登记的报价详情映射；回调仍须核根当前读取寿命。 */
  navigation?: { quote?: (item: EventWorkItem) => void | Promise<void> };
  openOrigin?: () => void | Promise<void>;
  /** 等待根当前只读请求完成；失败须拒绝或返回原query的isError。 */
  onRetry?: () => Promise<unknown>;
}

const copy = {
  "zh-CN": {
    section: "业务待办", title: "本人报价", loading: "正在读取当前待办…", unread: "当前待办尚未读取", retry: "重新读取",
    failed: "待办读取未完成", denied: "当前无权读取此待办", conflict: "原来源需要核对", missing: "原来源当前不可读取",
    unavailable: "待办结果暂不可用", recovery: "请重新读取当前消息或业务详情。", actionFailed: "入口暂不可用，请重新读取当前待办。",
    waiting: "本次提交尚无企业询价", waitingDetail: "当前分派情况请在原需求详情核对。",
    empty: "当前没有可见待办", emptyDetail: "消息已读或归档不代表业务已办理。", origin: "查看原业务",
    pending: "待处理", changed: "已变化，需核对", resolved: "本次待办已结束",
    source: "原对象", target: "办理对象", sourceRevision: "原对象版本", targetRevision: "待办依据版本",
    currentRevision: "当前对象版本", businessState: "当前业务状态", responsibility: "当前责任",
    responsibilityMissing: "未提供，请在原详情核对", enterprise: "企业范围", publicScope: "平台责任范围", quote: "报价", delivery: "站内收件",
    received: "本人收件已记录", notReceived: "未记录本人收件", notConnected: "投递尚未接入",
    receivedDetail: "站内收件不代表业务已办理，也不证明短信等其他渠道已送达。",
    notReceivedDetail: "当前未记录本人站内收件，请在原业务核对进展。",
    notConnectedDetail: "请在原业务查看当前进展；目前不能确认该通知已投递。",
    changedDetail: "对象或业务状态已变化，请到原详情核对后再办理。",
    resolvedDetail: "本次待办已结束，业务最终结果请查看原详情。", noNavigation: "原业务入口尚未接入", openQuote: "查看报价",
  },
  "en-US": {
    section: "Business follow-ups", title: "Your quote", loading: "Reading current follow-ups…", unread: "Current follow-ups have not been read", retry: "Read again",
    failed: "Follow-ups could not be read", denied: "You cannot read this follow-up", conflict: "The original source needs review", missing: "The original source is unavailable",
    unavailable: "Follow-up results are unavailable", recovery: "Read the current message or business detail again.", actionFailed: "The entry is unavailable. Read current follow-ups again.",
    waiting: "This submission has no enterprise inquiry", waitingDetail: "Check the original demand for the current assignment.",
    empty: "No visible follow-ups", emptyDetail: "Reading or archiving a message does not complete the business.", origin: "View original business",
    pending: "Pending", changed: "Changed — review required", resolved: "This follow-up has ended",
    source: "Original object", target: "Business object", sourceRevision: "Original object revision", targetRevision: "Follow-up revision",
    currentRevision: "Current object revision", businessState: "Current business state", responsibility: "Current responsibility",
    responsibilityMissing: "Not provided; check the original detail", enterprise: "Enterprise scope", publicScope: "Platform responsibility scope", quote: "Quote", delivery: "In-app receipt",
    received: "Your in-app receipt is recorded", notReceived: "No in-app receipt for you is recorded", notConnected: "Delivery is not connected",
    receivedDetail: "An in-app receipt does not complete the business or confirm delivery through SMS or other channels.",
    notReceivedDetail: "No in-app receipt for you is recorded. Check progress in the original business.",
    notConnectedDetail: "Check progress in the original business; notification delivery is not confirmed.",
    changedDetail: "The object or business state has changed. Review the original detail before acting.",
    resolvedDetail: "This follow-up has ended. Check the original detail for the final business result.", noNavigation: "The original business entry is not connected", openQuote: "View quote",
  },
} as const;
const quoteStates = {
  "zh-CN": { draft: "草稿", under_review: "待审核", approved: "已批准", accepted: "已接受", rejected: "已拒绝", expired: "已到期", superseded: "已有后续版本" },
  "en-US": { draft: "Draft", under_review: "Under review", approved: "Approved", accepted: "Accepted", rejected: "Rejected", expired: "Expired", superseded: "Superseded" },
} as const;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const revision = (value: number) => Number.isInteger(value) && value >= 1 && value <= 4294967295;

/** 展示一致性检查不代替原服务端解析和本人读权；官网不释放operator投影。 */
function currentCustomerEventWorkItems(props: CustomerEventWorkItemsProps): {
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
    if (!item || !/^mm24:[a-f0-9]{64}$/.test(item.key) || item.scenario !== "quote" || item.audience !== "client"
      || item.tenantId !== props.current.tenantId || item.enterpriseId !== null && !uuid.test(item.enterpriseId)
      || !item.target || item.target.kind !== "quote" || !uuid.test(item.target.id) || !revision(item.target.revision)
      || !item.source || item.source.kind !== "quote" || item.source.id !== item.target.id || item.source.revision !== item.target.revision
      || !revision(item.currentRevision) || typeof item.currentState !== "string" || !item.currentState || item.currentState.length > 191
      || !["pending", "changed", "resolved"].includes(item.state) || item.businessExecution !== false || !item.delivery
      || !["in_app_recorded", "not_received", "not_connected"].includes(item.delivery.state)
      || (item.delivery.state === "in_app_recorded" ? !item.delivery.messageId || !uuid.test(item.delivery.messageId) : item.delivery.messageId !== null))
      return { state: "unavailable" };
  }
  return { state: value.state, value };
}
function responsibility(props: CustomerEventWorkItemsProps, item: EventWorkItem) {
  const sources = props.responsibilities?.filter(source => source?.target && source.readKey === props.current.readKey && source.workItemKey === item.key
    && source.tenantId === item.tenantId && source.audience === item.audience && source.enterpriseId === item.enterpriseId
    && source.target.kind === item.target.kind && source.target.id === item.target.id && source.currentRevision === item.currentRevision);
  if (sources?.length !== 1 || typeof sources[0].label !== "string" || !sources[0].label.trim() || sources[0].label.length > 160) return undefined;
  return sources[0].label;
}
function errorLabel(error: unknown, locale: ClientLocale) {
  const text = copy[locale], code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  return code === "denied" ? text.denied : code === "revision_conflict" || code === "state_conflict" || code === "operation_conflict" ? text.conflict
    : code === "not_found" ? text.missing : code === "not_connected" || code === "unavailable" ? text.unavailable : text.failed;
}

/** 仅保留根导航／只读重读的短暂忙碌；不缓存结果、权限、Task或操作号。 */
function useControls(readKey: string, disabled: boolean) {
  const current = useRef({ readKey, disabled }), active = useRef(true), flight = useRef<{ readKey: string } | undefined>(undefined);
  const [state, setState] = useState<{ readKey: string; busy: boolean; failed: boolean }>();
  current.current = { readKey, disabled };
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const run = async (work: () => unknown) => {
    const owner = readKey;
    if (!active.current || current.current.readKey !== owner || current.current.disabled || flight.current?.readKey === owner) return;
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
  };
  return { busy: state?.readKey === readKey && state.busy, failed: state?.readKey === readKey && state.failed, run };
}

export function CustomerEventWorkItems(props: CustomerEventWorkItemsProps) {
  const locale = props.locale ?? "zh-CN", text = copy[locale], heading = useId(), view = currentCustomerEventWorkItems(props);
  const controls = useControls(props.current.readKey, Boolean(props.disabled || props.loading));
  const disabled = Boolean(props.disabled || props.loading || controls.busy);
  const retry = props.onRetry && <button type="button" disabled={disabled} onClick={event => {
    event.stopPropagation(); void controls.run(props.onRetry!);
  }}>{text.retry}</button>;
  return <section aria-labelledby={heading} aria-busy={props.loading || controls.busy || undefined}>
    <h2 id={heading}>{text.section}</h2>
    {view.state === "loading" ? <p role="status">{text.loading}</p>
      : view.state === "error" || view.state === "unavailable" ? <>
        <p role="alert">{view.state === "error" ? errorLabel(props.error, locale) : text.unavailable}</p>
        <p>{text.recovery}</p>{retry}
      </> : view.state === "unread" ? <><p role="status">{text.unread}</p>{retry}</>
        : view.state === "waiting_assignment" || view.state === "not_applicable" ? <>
          <p role="status">{view.state === "waiting_assignment" ? text.waiting : text.empty}</p>
          <p>{view.state === "waiting_assignment" ? text.waitingDetail : text.emptyDetail}</p>
          {props.openOrigin ? <button type="button" disabled={disabled} onClick={event => {
            event.stopPropagation(); void controls.run(props.openOrigin!);
          }}>{text.origin}</button> : <p role="status">{text.noNavigation}</p>}
        </> : <ul className="zc-items">{view.value?.items.map(item => {
          const navigate = props.navigation?.quote, itemHeading = `${heading}-${item.key}`;
          const businessLabels: Readonly<Record<string, string>> = quoteStates[locale];
          const delivery = ({ in_app_recorded: text.received, not_received: text.notReceived, not_connected: text.notConnected })[item.delivery.state];
          const deliveryDetail = ({ in_app_recorded: text.receivedDetail, not_received: text.notReceivedDetail, not_connected: text.notConnectedDetail })[item.delivery.state];
          return <li key={item.key}><section aria-labelledby={itemHeading}>
            <h3 id={itemHeading}>{text.title}</h3>
            <p>{text[item.state]}</p>
            {item.state === "changed" ? <p>{text.changedDetail}</p> : item.state === "resolved" && <p>{text.resolvedDetail}</p>}
            <p>{text.target}：{text.quote} · {item.target.id}</p>
            <p>{text.responsibility}：{responsibility(props, item) ?? text.responsibilityMissing}</p>
            <p>{text.businessState}：{Object.hasOwn(businessLabels, item.currentState) ? businessLabels[item.currentState] : item.currentState}</p>
            <p>{text.currentRevision}：{item.currentRevision} · {text.targetRevision}：{item.target.revision}</p>
            <p>{text.source}：{text.quote} · {item.source.id}</p>
            <p>{text.sourceRevision}：{item.source.revision}</p>
            <p>{text.enterprise}：{item.enterpriseId ?? text.publicScope}</p>
            <p>{text.delivery}：{delivery}</p><p>{deliveryDetail}</p>
            {navigate ? <button type="button" disabled={disabled} onClick={event => {
              event.stopPropagation(); void controls.run(() => navigate(item));
            }}>{text.openQuote}</button> : <p role="status">{text.noNavigation}</p>}
          </section></li>;
        })}</ul>}
    {controls.failed && <p role="alert">{text.actionFailed}</p>}
  </section>;
}
