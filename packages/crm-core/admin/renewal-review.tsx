/** 续租前核对原客户和订单。选择仅在本人工作区内交接，每次重读均核对整组依据。 */
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { AgentPreparationProps } from "@rental-os/platform-admin/application";
import { MappingCandidate } from "@rental-os/platform-admin/collaboration";
import { CoreAgentReference, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useOriginalTaskReadExpiry, useCoreSession, useLocale } from "@rental-os/platform-admin/core";
import { useAdminRuntime, useAdminSession } from "@rental-os/platform-admin/runtime";
import { clearSettingsReference, readSettingsReference, retainSettingsReference } from "@rental-os/platform-admin/forms";
import { ActionButton, Alert, Button, Checkbox, ConfirmAction, DataTableText, DatePicker, Input, ListFilterBar, ListSection, RecordFacts, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmCustomerPageSchema, CrmCustomerSchema, CrmCustomerTaskReceiptLookupSchema, CrmIdSchema,
  CRM_FOLLOWUP_PRESET, CrmRenewalAssignmentSchema, CrmRenewalAssignmentLookupSchema, CrmRenewalAssignmentReceiptSchema,
  CrmRenewalKnowledgeCatalogSchema, type CrmRenewalKnowledgeCatalog, type CrmRenewalKnowledgeRef,
  CrmRenewalPreparationReviewSchema, matchesCrmRenewalRoles, type CrmRenewalPreparationReview, type CrmRenewalPreparation,
  CrmRenewalReviewSchema, CrmRenewalReferenceSchema, type CrmCustomer, type CrmCustomerTaskReceipt,
  type CrmRenewalReview, type CrmRenewalSelection } from "@rental-os/crm-core/contracts";
import { taskTimeFromZone } from "./task-schedule-time";

type Order = CrmRenewalReview["orders"][number];
type TimeField = CrmRenewalSelection["timeField"];
type Props = {
  customerId: string;
  revision: number;
  timeZone: string;
  read(query: { expectedRevision: number; selection?: CrmRenewalSelection }, signal: AbortSignal): Promise<unknown>;
  resume?: CrmRenewalSelection;
  fixedSelection?: CrmRenewalSelection;
  onVerified?(selection: CrmRenewalSelection): void;
  assignmentControls?(selection: CrmRenewalSelection, until: number): ReactNode;
  onManualFollowup?(selection: CrmRenewalSelection): void;
  manualLabel?: string;
};

export function RenewalReview({ customerId, revision, timeZone, read, resume, fixedSelection, onVerified, onManualFollowup, manualLabel, assignmentControls }: Props) {
  const { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const [review, setReview] = useState<CrmRenewalReview>();
  const [range, setRange] = useState<Pick<CrmRenewalSelection, "from" | "until">>();
  const [timeField, setTimeField] = useState<TimeField>("endAt");
  const [selected, select] = useState<string[]>([]);
  const [checked, setChecked] = useState<CrmRenewalSelection>();
  const [deadline, setDeadline] = useState(Infinity);
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string>();
  const request = useRef<AbortController | undefined>(undefined);
  const manual = useRef(onManualFollowup);
  useLayoutEffect(() => { manual.current = onManualFollowup; });
  useOriginalTaskReadExpiry(deadline, () => {
    setReview(undefined); setChecked(undefined); select([]); setDeadline(Infinity);
    setFailure(text("订单资料需要重新核对。", "Check the orders again to refresh these details."));
  });
  useLayoutEffect(() => {
    function withdraw() {
      request.current?.abort();
      request.current = undefined;
      setReview(undefined);
      setChecked(undefined);
      setDeadline(Infinity);
      select([]);
      setPending(false);
    }
    const hide = () => { if (document.hidden) withdraw(); };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      request.current?.abort();
    };
  }, []);
  const at = (value: string | null) => value ? new Date(value).toLocaleString(locale, { timeZone }) : text("待核对", "Unconfirmed");
  const fields = { endAt: text("约定结束", "Scheduled end"), effectiveEndAt: text("有效结束", "Effective end"),
    carrierRentalDueAt: text("承运租赁到期", "Carrier rental due") };
  const inRange = (order: Order) => {
    const date = order[timeField];
    return Boolean(range && date && date >= range.from && date < range.until);
  };
  const verify = async (selection?: CrmRenewalSelection, open = false) => {
    if (request.current || document.hidden) throw Error("Renewal review unavailable");
    const controller = new AbortController();
    request.current = controller;
    const started = performance.now();
    setFailure(undefined); setPending(true); setReview(undefined); setChecked(undefined); setDeadline(Infinity);
    try {
      const result = CrmRenewalReviewSchema.parse(await read({ expectedRevision: revision, selection }, controller.signal));
      if (controller.signal.aborted || document.hidden) throw new DOMException("Review cancelled", "AbortError");
      const keys = new Set(result.orders.map(order => order.hash));
      if (result.customerId !== customerId || result.revision !== revision || keys.size !== result.orders.length
        || selection && (result.observationHash !== selection.observationHash || keys.size !== selection.orders.length
          || selection.orders.some(key => !keys.has(key)) || result.orders.some(order => {
            const date = order[selection.timeField];
            return !date || date < selection.from || date >= selection.until;
          }))) throw Error("Renewal review mismatch");
      const until = started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS;
      if (performance.now() >= until) throw Error("Renewal review expired");
      setReview(result); setChecked(selection); select([]);
      setDeadline(until);
      if (selection) setTimeField(selection.timeField);
      setRange(selection ? { from: selection.from, until: selection.until } : undefined);
      if (selection) {
        if (open) manual.current?.(selection);
        else onVerified?.(selection);
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        const status = (error as { response?: { status?: number } })?.response?.status;
        setFailure(status === 409 ? text("客户或订单已变化，请重新读取后再选择。", "Records changed. Reload and select again.")
          : status === 403 || status === 404 ? text("当前无法查看这些依据，请核对客户和订单权限。", "Check access to the customer and orders.")
          : text("暂时无法核对续租依据，请稍后重试。", "Renewal records are unavailable. Try again later."));
      }
      throw error;
    } finally {
      if (request.current === controller) { request.current = undefined; setPending(false); }
    }
  };
  const refresh = () => verify(fixedSelection);
  const missingDates = review?.orders.filter(row => !row[timeField]).length ?? 0;
  const verifiedDates = checked && review?.orders.map(row => row[checked.timeField]).filter(date => date !== null).sort();
  const earliest = verifiedDates?.[0];
  const title = fixedSelection ? text("待办依据", "Follow-up evidence") : text("续租跟进", "Renewal follow-up");
  return <ListSection title={title} extra={
    <ActionButton variant="secondary" disabled={pending} onAction={refresh}
      label={fixedSelection ? text("复核本次依据", "Recheck evidence")
        : review ? text("重新选择", "Select again") : text("核对关联订单", "Check linked orders")} />}>
    {resume && !review && <ActionButton label={text("复核助手选定的订单", "Recheck the selected orders")}
      disabled={pending} onAction={() => verify(resume)} />}
    {failure && <Alert type="warning" title={failure} />}
    {review && <>
      <p>{text("客户版本", "Customer revision")} {revision} · {text("核对时间", "Checked")} {at(review.observedAt)} · {timeZone}</p>
      {review.mappingCoverage === "partial" && <Alert type="warning"
        title={text("部分关联无法核实，请人工补查。", "Some links could not be verified. Review them manually.")} />}
      {missingDates > 0 && <Alert type="info" title={text(
        `${missingDates} 笔订单缺少「${fields[timeField]}」时间，可改选时间依据或查原订单。`,
        `${missingDates} orders lack a date for “${fields[timeField]}”. Choose another date basis or check the orders.`)} />}
      {!review.orders.length ? <Alert type="info" title={text("没有可核对的关联订单，请先确认客户与订单的关联。",
        "No verifiable orders. Check the customer’s order links first.")} /> : <>
        {!checked && <ListFilterBar>
          <Select<TimeField> aria-label={text("时间依据", "Date basis")} value={timeField}
            options={Object.entries(fields).map(([value, label]) => ({ value, label }))}
            onChange={value => { setTimeField(value); select([]); }} />
          <DatePicker.RangePicker placeholder={[text("开始日期", "Start date"), text("结束日期", "End date")]}
            onChange={dates => {
              select([]); setRange(undefined); setFailure(undefined);
              if (!dates?.[0] || !dates[1]) return;
              // 包含结束日。用下一个本地日的零点，避免把切换夏令时的日期按 24 小时计算。
              try {
                setRange({ from: taskTimeFromZone(dates[0].format("YYYY-MM-DD") + "T00:00", timeZone),
                  until: taskTimeFromZone(dates[1].add(1, "day").format("YYYY-MM-DD") + "T00:00", timeZone) });
              } catch { setFailure(text("该时区的日期范围无效，请重新选择。", "Select valid dates for this time zone.")); }
            }} />
        </ListFilterBar>}
        <Table<Order> rowKey="hash" dataSource={review.orders} pagination={false} scroll={{ x: "max-content" }}
          onRefresh={refresh} rowSelection={checked ? undefined : { selectedRowKeys: selected,
            getCheckboxProps: row => ({ disabled: !inRange(row) }),
            onChange: (_, rows) => select(rows.filter(inRange).map(row => row.hash)) }}
          columns={[
            { title: text("订单 / 空间", "Order / workspace"), render: (_, row) => <DataTableText primary={row.orderId} secondary={row.workspaceId} /> },
            { title: text("订单状态", "Order status"), dataIndex: "status" },
            { title: fields[timeField], render: (_, row) => at(row[timeField]) },
            { title: text("订单修订时间", "Order updated"), render: (_, row) => at(row.revision) },
            { title: text("关联版本", "Link revision"), dataIndex: "mappingRevision" },
            { title: text("来源", "Source"), render: (_, row) => <>{text("租赁订单", "Rental order")} {!fixedSelection && <CoreAgentReference compact kind="record" resourceType="renewal-order"
              id={row.hash} revision={row.revision} label={row.orderId} facts={[
                { label: text("订单状态", "Order status"), value: row.status }, { label: fields[timeField], value: at(row[timeField]) },
              ]} />}</> },
          ]} />
        {checked && range && earliest ? <>
          <p>{text("已核对所选订单", "Verified selected orders")} · {review.orders.length} · {fields[timeField]} · {at(range.from)} – {at(new Date(Date.parse(range.until) - 1).toISOString())}</p>
          <Alert type="info" title={text("最早到期时间", "Earliest selected date") + " · " + at(earliest)}
            description={earliest <= review.observedAt
              ? text("所选日期已到，请先核实履约现状，再确认客户是否需要继续租用。", "A selected date has passed. Check the current order and confirm whether the customer needs a renewal.")
              : text("回访时可先确认继续租用的需求和期限。续租条件仍需核对适用政策。", "Confirm renewal needs and duration with the customer. Check the applicable policy for renewal terms.")} />
          {assignmentControls?.(checked, deadline)}
          {onManualFollowup && <ActionButton label={manualLabel ?? text("手动安排本人待办", "Plan my follow-up manually")}
            onAction={() => verify(checked, true)} />}
        </> : <ListFilterBar>
          <span>{range ? text("只可选择范围内有时间依据的订单", "Only orders with dates in range can be selected")
            : text("选择时间范围，再勾选本次跟进的订单", "Choose dates and select orders to follow up")}</span>
          <ActionButton disabled={!selected.length || !range} label={text("复核所选订单", "Verify selected orders")} onAction={async () => {
            if (!range || !selected.length) throw Error("Renewal selection unavailable");
            await verify({ observationHash: review.observationHash, orders: selected, timeField, ...range });
          }} />
        </ListFilterBar>}
      </>}
    </>}
  </ListSection>;
}

type Customer = Pick<CrmCustomer, "id" | "name" | "revision" | "ownerId">;
type CustomerPage = { offset: number; rows: Customer[]; more: boolean };

const storage = () => { try { return window.localStorage; } catch { return undefined; } };
const assignmentReference = CrmRenewalAssignmentSchema.pick({ operationId: true });
type AssignmentReceipt = ReturnType<typeof CrmRenewalAssignmentReceiptSchema.parse>;

export const renewalRoleNames = {
  coordinator: ["销售助手", "Sales assistant"], customer_analysis: ["客户分析", "Customer analysis"],
  rental_analysis: ["租赁分析", "Rental analysis"], policy_knowledge: ["政策知识", "Policy research"],
};

export function renewalQuantity(limit: CrmRenewalPreparationReview["modelLimit"], locale: string) {
  return limit.unit === "money" ? limit.amount + " " + limit.currency
    : limit.value.toLocaleString(locale) + (limit.unit === "tokens" ? " tokens" : locale === "en-US" ? " calls" : " 次调用");
}

export function RenewalLimits({ review }: { review: CrmRenewalPreparationReview }) {
  const { locale } = useLocale(), en = locale === "en-US";
  const seconds = (ms: number) => (ms / 1000).toLocaleString(locale) + (en ? " s" : " 秒");
  return <RecordFacts items={[
    { key: "roles", label: en ? "Assigned roles" : "参与岗位", value: review.roles.map(role => renewalRoleNames[role][en ? 1 : 0]).join(" · ") },
    { key: "analysis", label: en ? "Planned model calls" : "计划模型调用", value: review.roles.length === 1
      ? (en ? "One analysis by the sales assistant" : "销售助手分析 1 次")
      : (en ? (review.roles.length - 1) + " specialist calls and one summary" : "专业分析 " + (review.roles.length - 1) + " 次，销售助手汇总 1 次") },
    ...(review.supplementsPerRole ? [{ key: "supplements", label: en ? "Second checks" : "补充核对",
      value: en ? "One per specialist on request, within this budget" : "汇总前可要求每个专业岗位补充一次，计入本次预算" }] : []),
    ...(review.organizationModel ? [{ key: "route", label: en ? "Organization model" : "企业指定模型",
      value: review.organizationModel.model + " · v" + review.organizationModel.routeRevision }] : []),
    { key: "model", label: en ? "Model limit" : "模型预算上限", value: renewalQuantity(review.modelLimit, locale) },
    { key: "resources", label: en ? "Task limits" : "任务资源上限", value: en
      ? review.resources.steps + " steps · " + review.resources.calls + " calls"
      : review.resources.steps + " 步 · " + review.resources.calls + " 次调用" },
    { key: "active", label: en ? "Active time / output limit" : "执行时长 / 输出上限",
      value: seconds(review.resources.active_ms) + " / " + review.resources.output_bytes.toLocaleString(locale) + " B" },
    { key: "deadline", label: en ? "Time limit / queue limit" : "总时限 / 排队上限", value: seconds(review.maxWallMs) + " / " + seconds(review.maxQueueMs) },
    { key: "policy", label: en ? "Policy expiry" : "政策到期", value: new Date(review.policyExpiresAt).toLocaleString(locale) + " · v" + review.policyRevision },
  ]} />;
}

const formatLocator = (locator: CrmRenewalKnowledgeRef["locator"], en: boolean) => locator.kind === "page"
  ? (en ? "Page " + locator.page + ", para " + locator.paragraph : "第 " + locator.page + " 页 · 第 " + locator.paragraph + " 段")
  : (en ? "Section " + locator.sectionId + ", para " + locator.paragraph : "章节 " + locator.sectionId + " · 第 " + locator.paragraph + " 段");

export function RenewalExcerpts({ items }: { items: CrmRenewalPreparationReview["knowledge"] }) {
  const en = useLocale().locale === "en-US";
  if (!items?.length) return null;
  return <ListSection title={en ? "Policy excerpts" : "政策知识片段"}>
    {items.map(item => <div key={JSON.stringify([item.workspaceId, item.documentId, item.documentVersion, item.chunkId])}>
      <DataTableText primary={[item.workspaceId, item.documentId, item.locator && formatLocator(item.locator, en)].filter(Boolean).join(" · ")}
        secondary={item.documentVersion + " · " + item.chunkId} />
      {item.excerpt && <blockquote>{item.excerpt}</blockquote>}
    </div>)}
  </ListSection>;
}

type Specialists = NonNullable<CrmRenewalPreparation["specialists"]>;
const specialistTasks = {
  customer_analysis: ["核对客户类型和阶段", "Check customer type and stage"],
  rental_analysis: ["核对所选订单的租期和遗漏", "Check selected rental periods and gaps"],
  policy_knowledge: ["核对所选政策片段的适用条件", "Check how the selected policy excerpts apply"],
};

function AssignmentConfirmation({ command, until, current, assign }: {
  command: CrmRenewalPreparation; until: number; current(): boolean;
  assign(draft: CrmRenewalPreparation, reviewedHash: string, expires: number): Promise<void>;
}) {
  const runtime = useAdminRuntime(), { locale } = useLocale(), en = locale === "en-US";
  const [checked, setChecked] = useState<{ review: CrmRenewalPreparationReview; expires: number;
    draft: CrmRenewalPreparation; signal: AbortSignal }>();
  const [editing, setEditing] = useState<{ options: Specialists; selected: Specialists; expires: number }>();
  const [failed, setFailed] = useState(false);
  const flight = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => () => flight.current?.abort(), []);
  const clear = () => {
    flight.current?.abort();
    setChecked(undefined); setEditing(undefined); setFailed(false);
  };
  useOriginalTaskReadExpiry(checked?.expires ?? editing?.expires ?? Infinity, clear);
  const prepare = async (specialists?: Specialists) => {
    if (!current() || document.hidden || performance.now() >= until) throw Error("AI_SCOPE_CHANGED");
    setFailed(false);
    const draft = specialists ? { ...command, specialists } : command;
    const controller = new AbortController(), started = performance.now();
    flight.current?.abort(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
    try {
      const review = CrmRenewalPreparationReviewSchema.parse(await runtime.request("/cores/crm/agent/renewals/prepare",
        { method: "post", data: draft, signal, retryAuthentication: false }));
      const readUntil = Math.min(Date.parse(review.policyExpiresAt), review.visibleUntil ? Date.parse(review.visibleUntil) : Infinity);
      const expires = Math.min(until, started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, started + readUntil - Date.parse(review.checkedAt));
      const selected = command.knowledge ?? [];
      const excerpts = review.knowledge ?? [];
      if (excerpts.length !== selected.length || selected.some((ref, index) => {
        const item = excerpts[index];
        return !item.excerpt || item.workspaceId !== ref.scope.workspaceId || item.documentId !== ref.documentId
          || item.documentVersion !== ref.documentVersion || item.chunkId !== ref.chunkId;
      })) throw Error("AI_SOURCES_CHANGED");
      if (!current() || document.hidden || signal.aborted || performance.now() >= expires || !matchesCrmRenewalRoles(draft, review))
        throw Error("AI_SCOPE_CHANGED");
      setEditing(undefined);
      setChecked({ review, expires, draft, signal });
    } catch (error) {
      if (!signal.aborted) setFailed(true);
      throw error;
    }
  };
  if (!checked) return <>
    {failed && <Alert type="warning" title={en ? "Check access, order versions and the tenant collaboration policy."
      : "无法核对交办条件，请检查本人权限、订单版本和租户协作政策。"} />}
    {editing && <ListSection title={en ? "Specialist checks" : "选择本次需要的专业分析"}>
      {editing.options.map(role => <Checkbox key={role} checked={editing.selected.includes(role)} onChange={event => {
        flight.current?.abort();
        setEditing({ ...editing, selected: editing.options.filter(name => name === role ? event.target.checked : editing.selected.includes(name)) });
      }}>{specialistTasks[role][en ? 1 : 0]}</Checkbox>)}
      {!editing.selected.length && <span>{en ? "Choose a check or switch to Sales assistant." : "请至少选择一项，或切换为销售助手办理。"}</span>}
    </ListSection>}
    <ActionButton disabled={editing?.selected.length === 0} label={en ? "Review roles and limits" : "核对岗位与预算"}
      onAction={() => prepare(editing?.selected)} />
    {editing && <Button onClick={clear}>{en ? "Reset roles" : "重选分工"}</Button>}
  </>;
  const options = checked.review.roles.filter(role => role !== "coordinator");
  return <div className="crm-uxd-stack">
    <RenewalLimits review={checked.review} />
    {options.length > 1 && <Button onClick={() => {
      if (checked.signal.aborted || document.hidden || !current() || performance.now() >= checked.expires) return;
      flight.current?.abort();
      setChecked(undefined);
      setEditing({ options, selected: options, expires: checked.expires });
    }}>{en ? "Choose specialist checks" : "调整专业分工"}</Button>}
    {checked.draft.specialists && <Button onClick={clear}>{en ? "Reset roles" : "重选分工"}</Button>}
    <RenewalExcerpts items={checked.review.knowledge} />
    <p>{en ? "The organization model receives your goal, customer type and stage, selected order references, dates and status. "
      : "企业指定模型将按岗位接收交办目标、客户类型与阶段，以及所选订单标识、时间和状态。"}
      {command.knowledge?.length ? (en ? "It also receives the published excerpts shown above. " : "模型还会收到上方已发布的知识摘录。")
        : (en ? "No policy excerpts selected. " : "本次未选政策摘录。")}
      {en ? "Creating a personal follow-up requires your approval." : "创建本人待办前须审阅并批准具体内容。"}</p>
    <ConfirmAction label={en ? "Assign follow-up plan" : "交办跟进计划"} prompt={en ? "Register this assignment?" : "按所选订单和上述预算登记任务？"}
      onConfirm={async () => {
        if (checked.signal.aborted || !current() || document.hidden || performance.now() >= checked.expires) throw Error("AI_SCOPE_CHANGED");
        await assign(checked.draft, checked.review.reviewedHash, checked.expires);
      }} />
  </div>;
}

type KnowledgeItem = CrmRenewalKnowledgeCatalog["items"][number];
type KnowledgeCursor = { after?: string; afterChunk?: CrmRenewalKnowledgeRef };
const knowledgeKey = (source: CrmRenewalKnowledgeRef) =>
  JSON.stringify([source.scope.workspaceId, source.documentId, source.documentVersion, source.chunkId, source.aclRevision]);

function KnowledgeSelection({ current, confirmation }: {
  confirmation(selected: CrmRenewalKnowledgeRef[], validUntil: number): ReactNode;
  current(): boolean;
}) {
  const runtime = useAdminRuntime(), { locale } = useLocale(), en = locale === "en-US";
  const [selected, setSelected] = useState<CrmRenewalKnowledgeRef[]>([]);
  const [pages, setPages] = useState<KnowledgeCursor[]>([{}]);
  const [catalog, setCatalog] = useState<CrmRenewalKnowledgeCatalog>();
  const [deadline, setDeadline] = useState(Infinity);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const flight = useRef<AbortController | undefined>(undefined);
  const clear = () => {
    flight.current?.abort(); flight.current = undefined;
    setCatalog(undefined); setSelected([]); setPages([{}]); setDeadline(Infinity); setBusy(false);
  };
  useOriginalTaskReadExpiry(deadline, clear);
  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) clear(); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); flight.current?.abort(); };
  }, []);
  const load = async (workspaceId?: string, history: KnowledgeCursor[] = [{}]) => {
    if (!current() || document.hidden) throw Error("AI_SCOPE_CHANGED");
    flight.current?.abort();
    const controller = new AbortController(), started = performance.now();
    const switched = workspaceId !== catalog?.selectedWorkspaceId;
    if (switched) setCatalog(undefined);
    flight.current = controller; setBusy(true); setFailed(false);
    const signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
    try {
      const data = CrmRenewalKnowledgeCatalogSchema.parse(await runtime.request("/cores/crm/agent/renewals/knowledge-sources", {
        method: "post", data: workspaceId ? { workspaceId, ...history[history.length - 1] } : {}, signal
      }));
      const windowMs = data.readWindow ? Date.parse(data.readWindow.visibleUntil) - Date.parse(data.readWindow.checkedAt) : Infinity;
      const until = started + Math.min(ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, windowMs);
      if (signal.aborted || !current() || document.hidden || !(performance.now() < until)) throw Error("AI_SCOPE_CHANGED");
      if (data.unavailable || (workspaceId && data.selectedWorkspaceId !== workspaceId)
        || selected.some(ref => !data.workspaces.some(space => space.id === ref.scope.workspaceId))) setSelected([]);
      setCatalog(data); setPages(data.unavailable ? [{}] : history);
      // 翻页不能延长其他页摘录的有效期。
      setDeadline(selected.length ? Math.min(deadline, until) : until);
    } catch (error) {
      if (flight.current === controller) { clear(); setFailed(true); }
      throw error;
    } finally {
      if (flight.current === controller) { flight.current = undefined; setBusy(false); }
    }
  };
  const selectedKeys = new Set(selected.map(knowledgeKey));
  const activeCatalog = catalog && deadline > performance.now() && current() ? catalog : undefined;
  const workspace = activeCatalog?.selectedWorkspaceId ?? undefined;
  const next = activeCatalog?.nextAfter ? { after: activeCatalog.nextAfter, afterChunk: activeCatalog.nextChunk } : undefined;
  return <div className="crm-uxd-stack">
    <ListFilterBar>
      <ActionButton variant="secondary" disabled={busy}
        label={activeCatalog ? (en ? "Refresh policy excerpts" : "刷新政策知识片段") : (en ? "Select policy excerpts (optional)" : "选择政策知识片段（可选）")}
        onAction={() => load(workspace, pages)} />
      {selected.length > 0 && <>
        <span>{en ? `Selected ${selected.length} / 6` : `已选 ${selected.length} / 6 份`}</span>
        <Button disabled={busy} onClick={() => setSelected([])}>{en ? "Clear selection" : "清空知识选择"}</Button>
      </>}
    </ListFilterBar>
    {failed && <Alert type="warning" title={en ? "Could not load authorized policy excerpts." : "暂时无法读取当前有权引用的政策知识片段。"} />}
    {activeCatalog && <div className="crm-uxd-stack">
        {activeCatalog.workspaces.length > 0 && <ListFilterBar>
          <Select<string> aria-label={en ? "Knowledge workspace" : "知识所属经营空间"}
            value={workspace} disabled={busy}
            options={activeCatalog.workspaces.map(item => ({ value: item.id, label: item.name }))}
            onChange={workspaceId => { void load(workspaceId).catch(() => {}); }} />
        </ListFilterBar>}
        {activeCatalog.unavailable ? <Alert type="warning"
          title={en ? "Access or source changed. Refresh or choose a workspace." : "知识读取暂不可用，请刷新或重新选择经营空间。"} />
          : !activeCatalog.items.length ? <Alert type="info"
          title={en ? "No selectable excerpts on this page." : "本页暂无可选的政策片段。"} />
          : <Table<KnowledgeItem> rowKey={row => knowledgeKey(row.source)} dataSource={[...activeCatalog.items]}
            pagination={false} scroll={{ x: "max-content" }}
            rowSelection={{
              selectedRowKeys: [...selectedKeys],
              getCheckboxProps: row => ({ disabled: busy || !selectedKeys.has(knowledgeKey(row.source)) && selected.length >= 6 }),
              onChange: (_, rows) => {
                if (busy || !current() || performance.now() >= deadline) return;
                const pageKeys = new Set(activeCatalog.items.map(item => knowledgeKey(item.source)));
                const retained = selected.filter(item => !pageKeys.has(knowledgeKey(item)));
                const additions = rows.filter(item => pageKeys.has(knowledgeKey(item.source))).map(item => item.source);
                setSelected([...retained, ...additions].slice(0, 6));
              }
            }}
            columns={[
              { title: en ? "Document" : "文档标题", render: (_, row) => <DataTableText primary={row.title} secondary={row.source.documentId + " · " + row.source.documentVersion} /> },
              { title: en ? "Excerpt" : "片段位置", render: (_, row) => <DataTableText primary={formatLocator(row.source.locator, en)} secondary={row.source.chunkId} /> },
            ]} />}
        {activeCatalog.partial && <Alert type="warning" title={en ? "Some documents could not be verified." : "部分文档暂时无法核实。"} />}
        {(pages.length > 1 || next) && <ListFilterBar>
          <ActionButton variant="secondary" disabled={busy || pages.length === 1} label={en ? "Previous" : "上一页"}
            onAction={() => load(workspace, pages.slice(0, -1))} />
          <span>{en ? "Page " + pages.length : "第 " + pages.length + " 页"}</span>
          {next && <ActionButton variant="secondary" disabled={busy} label={en ? "Next" : "下一页"}
            onAction={() => load(workspace, [...pages, next])} />}
        </ListFilterBar>}
      </div>}
    {!busy && (!selected.length || activeCatalog) && confirmation(selected, selected.length ? deadline : Infinity)}
  </div>;
}

/** 仅将原交办号带过刷新。恢复时使用本人查询，旧浏览器状态不能重发目标。 */
function useRenewalAssignment({ assignment, configuration, isCurrent }: AgentPreparationProps) {
  const runtime = useAdminRuntime(), session = useAdminSession(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const key = JSON.stringify(["core-operation", session.tenant?.tenantId, session.user?.id, CRM_CORE_ID, "renewal-assignment"]);
  const read = () => readSettingsReference(storage(), key, value => assignmentReference.safeParse(value).data ?? null);
  const [journal, setJournal] = useState(read);
  const [receipt, setReceipt] = useState<AssignmentReceipt>();
  const [mode, setMode] = useState<"single" | "multi">("single");
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const live = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => {
    if (!assignment) return;
    const refresh = () => {
      live.current?.abort();
      live.current = document.hidden ? undefined : new AbortController();
      setJournal(read()); setReceipt(undefined); setBusy(false); setFailed(false);
    };
    const changed = (event: StorageEvent) => { if (!event.key || event.key === key) refresh(); };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("storage", changed);
    return () => {
      live.current?.abort(); live.current = undefined;
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("storage", changed);
    };
  }, [key, Boolean(assignment)]);
  if (!assignment) return;
  const path = "/cores/crm/agent/renewals";
  const run = async (work: (signal: AbortSignal) => Promise<AssignmentReceipt>) => {
    if (!live.current || !isCurrent() || busy || document.hidden) throw Error("AI_SCOPE_CHANGED");
    const signal = AbortSignal.any([live.current.signal, runtime.currentSessionSignal()]);
    setBusy(true); setFailed(false);
    try {
      const observed = await work(signal);
      if (signal.aborted || !isCurrent() || document.hidden) throw Error("AI_SCOPE_CHANGED");
      setReceipt(observed);
    } catch (error) {
      if (!signal.aborted) setFailed(true);
      throw error;
    } finally {
      if (!signal.aborted) { setBusy(false); setJournal(read()); }
    }
  };
  const lookup = async (operationId: string, signal: AbortSignal) => {
    const result = CrmRenewalAssignmentLookupSchema.parse(await runtime.request(path + "/operations/" + encodeURIComponent(operationId) + "/receipt", { signal }));
    if (result.state !== "registered" || result.receipt.operationId !== operationId) throw Error("AI_RESULT_UNKNOWN");
    return result.receipt;
  };
  const pending = journal.pending;
  const controls = (customer: Customer, selection: CrmRenewalSelection, until: number) => {
    if (busy || receipt || journal.blocked || pending) return null;
    const goal = assignment.goal.trim();
    const assign = (draft: CrmRenewalPreparation, reviewedHash: string, expires: number) => run(async signal => navigator.locks.request(key, { ifAvailable: true }, async lock => {
      const prior = read();
      if (!lock || prior.pending || prior.blocked || !isCurrent() || signal.aborted || document.hidden || performance.now() >= expires)
        throw Error("AI_SCOPE_CHANGED");
      const reference = { operationId: crypto.randomUUID() };
      const command = CrmRenewalAssignmentSchema.parse({ ...reference, ...draft, reviewedHash });
      retainSettingsReference(storage(), key, reference);
      try {
        const result = CrmRenewalAssignmentReceiptSchema.parse(await runtime.request(path + "/assign", {
          method: "post", data: command, signal, retryAuthentication: false }));
        if (result.operationId !== reference.operationId || result.mode !== mode) throw Error("AI_RESULT_UNKNOWN");
        return result;
      } catch (error) {
        const response = (error as { response?: { status: number; data?: { code?: string } } }).response;
        // 通用输入异常也可能来自写入后的回读。只有明确的写前拒绝可解除本次交办号。
        if (response?.status === 409 && response.data?.code === "assignment_rejected")
          clearSettingsReference(storage(), key, reference);
        throw error;
      }
    }));
    return <div className="crm-uxd-stack"><ListFilterBar>
      <Select<"single" | "multi"> aria-label={text("办理方式", "Assignment mode")} value={mode} onChange={setMode} options={[
        { value: "single", label: text("销售助手办理", "Sales assistant") },
        { value: "multi", label: text("多助手协作", "Multiple assistants") },
      ]} />
      {!goal && <span>{text("请先填写任务目标", "Enter a goal first")}</span>}
    </ListFilterBar>
      <KnowledgeSelection key={JSON.stringify([customer.id, customer.revision, selection])} current={isCurrent}
        confirmation={(knowledge, validUntil) => {
          if (!goal || !navigator.locks) return null;
          const draft: CrmRenewalPreparation = { customerId: customer.id, expectedRevision: customer.revision, selection, configuration, goal, mode,
            ...(knowledge.length ? { knowledge } : {}) };
          return <AssignmentConfirmation key={JSON.stringify(draft)} command={draft} current={isCurrent} until={Math.min(until, validUntil)} assign={assign} />;
        }} />
    </div>;
  };
  return { controls, status: <>
    {busy && <span role="status">{text("正在核对交办结果…", "Checking the assignment…")}</span>}
    {failed && <Alert type="warning" title={text("交办未能核实，请核对原操作、协作政策和所选订单。", "Check the original operation, collaboration policy and selected orders.")} />}
    {(journal.blocked || !navigator.locks) && <Alert type="warning" title={text("当前浏览器无法安全保存交办号。", "This browser cannot safely retain an assignment reference.")} />}
    {!busy && pending && !receipt && <Alert type="warning" title={text("原交办结果待核对", "Assignment result pending")}
      description={pending.operationId} action={<ActionButton label={text("核对原任务", "Check original task")}
        onAction={() => run(signal => lookup(pending.operationId, signal))} />} />}
    {receipt && <Alert type="success" title={text("已登记跟进任务", "Follow-up registered")} description={receipt.taskId}
      action={<span className="crm-uxd-row-actions"><ActionButton label={text("查看原任务", "Open original task")} disabled={busy}
        onAction={async () => { await assignment.openOriginal(receipt.taskId); }} />
        <Button onClick={() => {
          clearSettingsReference(storage(), key, { operationId: receipt.operationId });
          setReceipt(undefined); setJournal(read());
        }}>{text("另办一项", "New assignment")}</Button></span>} />}
  </> };
}

/** 岗位只选择原客户，不从提问文字解析客户或订单标识。切屏、换权与新查询立即撤下旧选择。 */
export function RenewalPreparation(props: AgentPreparationProps) {
  const cores = useCoreSession();
  const scope = cores.data?.cores.filter(entry => [CRM_CORE_ID, "rental"].includes(entry.core.id));
  return <CustomerSelection key={JSON.stringify(scope)} {...props} />;
}

function CustomerSelection(props: AgentPreparationProps) {
  const { configuration, returned, draft, isCurrent, openPage, assignment } = props;
  const followup = useRenewalAssignment(props);
  const runtime = useAdminRuntime(), session = useAdminSession(), cores = useCoreSession(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [term, setTerm] = useState("");
  const [page, setPage] = useState<CustomerPage>();
  const [customer, setCustomer] = useState<Customer>();
  const [linkRevision, setLinkRevision] = useState(0);
  const [receipt, setReceipt] = useState<CrmCustomerTaskReceipt>();
  const [deadline, setDeadline] = useState(Infinity);
  const original = CrmRenewalReferenceSchema.safeParse(draft?.read()?.renewal).data;
  const operation = original?.operationId;
  useLayoutEffect(() => {
    if (!returned || !isCurrent()) return;
    const origin = CrmRenewalReferenceSchema.safeParse(returned.reference).data;
    if (!origin) return;
    const renewal = CrmRenewalReferenceSchema.parse({ ...origin, operationId: returned.operationId ?? origin.operationId });
    draft?.update(() => ({ renewal }));
  }, [returned]);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState(false);
  const flight = useRef<AbortController | undefined>(undefined);
  const clear = () => {
    flight.current?.abort(); flight.current = undefined;
    setBusy(false); setFailed(false); setPage(undefined); setCustomer(undefined); setReceipt(undefined); setDeadline(Infinity);
  };
  useOriginalTaskReadExpiry(deadline, clear);
  useLayoutEffect(() => {
    const hide = () => { if (document.hidden) clear(); };
    document.addEventListener("visibilitychange", hide);
    return () => { document.removeEventListener("visibilitychange", hide); flight.current?.abort(); };
  }, []);
  const current = () => !document.hidden && isCurrent() && cores.canAccess("rental", []);
  const canReadReceipt = () => !document.hidden && isCurrent() && cores.canAccess(CRM_CORE_ID, [{ resource: "task", action: "read" }]);
  const search = async (offset = 0, restore?: "customer" | "receipt") => {
    if (flight.current || !(restore === "receipt" ? canReadReceipt() : current())) throw Error("Customer search unavailable");
    clear();
    const controller = new AbortController(), limit = 10;
    flight.current = controller; setBusy(true);
    const signal = AbortSignal.any([runtime.currentSessionSignal(), controller.signal]);
    try {
      if (restore && !original) throw Error("Original customer unavailable");
      const path = original && "/cores/crm/customers/" + encodeURIComponent(original.customerId);
      if (restore === "receipt" && original && path && operation) {
        const result = CrmCustomerTaskReceiptLookupSchema.parse(await runtime.request(
          path + "/tasks/operations/" + encodeURIComponent(operation), { signal }));
        if (signal.aborted || !canReadReceipt() || result.status !== "recorded" || result.receipt.action !== "created"
          || result.receipt.customerId !== original.customerId || result.receipt.operationId !== operation)
          throw Error("Original receipt unavailable");
        setReceipt(result.receipt);
        setDeadline(performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS);
        return;
      }
      const result = restore === "customer" && path
        ? { rows: [CrmCustomerSchema.parse(await runtime.request(path, { signal }))], total: 1 }
        : CrmCustomerPageSchema.parse(await runtime.request("/cores/crm/customers/query", {
          method: "post", data: { search: term.trim() || undefined, offset, limit }, signal,
        }));
      if (signal.aborted || !current() || result.rows.length > limit || result.rows.some(row => row.archived || row.mergedIntoId
        || row.tenantId !== session.tenant?.tenantId)) throw Error("Customer scope changed");
      const rows = result.rows.map(({ id, name, revision, ownerId }) => ({ id, name, revision, ownerId }));
      if (restore === "customer") {
        if (rows[0].id !== original?.customerId || rows[0].revision !== original.expectedRevision) throw Error("Original customer changed");
        setCustomer(rows[0]);
      }
      setPage({ offset, more: offset + limit < result.total, rows });
      setDeadline(performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS);
    } catch (error) {
      if (!signal.aborted) setFailed(true);
      throw error;
    } finally {
      if (flight.current === controller) { flight.current = undefined; setBusy(false); }
    }
  };
  const ownTasks = customer && customer.ownerId === session.user?.id && cores.canAccess(CRM_CORE_ID, [{ resource: "task", action: "read" }]);
  return <section className="crm-uxd-stack" aria-label={text("核对客户与订单", "Review customer and orders")}>
    {followup?.status}
    {original && <ListFilterBar>
      {operation && <ActionButton disabled={busy || !canReadReceipt()} label={text("核对人工待办原收据", "Check manual task receipt")}
        onAction={() => search(0, "receipt")} />}
      <ActionButton disabled={busy || !current()} variant="secondary" label={text("重新读取原客户", "Reload original customer")}
        onAction={() => search(0, "customer")} />
      <Button disabled={busy} onClick={() => { clear(); draft?.update(() => undefined); }}>
        {text("移除本次引用", "Remove reference")}</Button>
    </ListFilterBar>}
    {receipt && original && <Alert type="success" title={text("CRM 已记录本人手动创建的待办", "Manual task recorded by CRM")}
      description={text("待办", "Task") + " · " + receipt.taskId + " · " + text("版本", "Revision") + " " + receipt.revision
        + " · " + text("原操作", "Operation") + " · " + receipt.operationId}
      action={<Button onClick={() => openPage("customer-tasks", { customerId: receipt.customerId },
        { ...original, operationId: receipt.operationId })}>{text("查看原待办和历史", "View task and history")}</Button>} />}
    {failed && <Alert type="warning" title={text("原资料或收据未能核实，请检查权限和版本后重试。", "Check access and revisions, then retry the original read.")} />}
    {!cores.canAccess("rental", []) ? <Alert type="info" title={text("核对关联订单需要当前租赁业务的访问权限。",
      "Rental access is required to review linked orders.")} /> : <>
    <ListFilterBar>
      <Input aria-label={text("客户名称", "Customer name")} placeholder={text("搜索获权客户", "Find a customer")} value={term}
        onChange={event => { clear(); setTerm(event.target.value); }} maxLength={160} allowClear />
      <ActionButton variant="secondary" label={text("查找客户", "Find customers")} disabled={busy} onAction={() => search()} />
    </ListFilterBar>
    {page && <ListFilterBar>
      {page.rows.length > 0 ? <Select<string> aria-label={text("选择客户", "Choose customer")} placeholder={text("选择客户", "Choose customer")}
        value={customer?.id} options={page.rows.map(row => ({ value: row.id, label: row.name + " · " + row.id }))}
        onChange={id => setCustomer(page.rows.find(row => row.id === id))} />
        : <span role="status">{text("没有符合条件的客户", "No matching customers")}</span>}
      {page.offset > 0 && <ActionButton variant="secondary" label={text("上一页", "Previous")} onAction={() => search(page.offset - 10)} />}
      {page.more && <ActionButton variant="secondary" label={text("下一页", "Next")} onAction={() => search(page.offset + 10)} />}
      {customer && <Button onClick={() => openPage("customer-detail", { customerId: customer.id })}>{text("查看客户", "Open customer")}</Button>}
    </ListFilterBar>}
    {customer && <RenewalReview key={customer.id + ":" + linkRevision} customerId={customer.id} revision={customer.revision} timeZone={timeZone}
      resume={original?.customerId === customer.id && original.expectedRevision === customer.revision ? original.selection : undefined}
      read={async (query, signal) => {
        if (!current()) throw Error("Renewal access changed");
        const result = await runtime.request(`/cores/crm/customers/${encodeURIComponent(customer.id)}/renewal-review`, {
          method: "post", data: { ...query, configuration, ...(assignment ? { presetId: CRM_FOLLOWUP_PRESET.presetId } : {}) },
          signal: AbortSignal.any([runtime.currentSessionSignal(), signal]),
        });
        if (!current()) throw Error("Renewal access changed");
        return result;
      }} onVerified={selection => {
        // 原收据和客户选择分别核权。只有本人明确移除后，才可用另一笔选择覆盖原收据定位。
        if (current() && !operation) draft?.update(() => ({ renewal: {
          customerId: customer.id, expectedRevision: customer.revision, selection,
        } }));
      }} manualLabel={text("前往客户待办", "Open customer tasks")}
      assignmentControls={ownTasks && followup ? (selection, until) => followup.controls(customer, selection, until) : undefined}
      onManualFollowup={ownTasks && !operation && !assignment ? selection => openPage("customer-tasks", { customerId: customer.id },
        { customerId: customer.id, expectedRevision: customer.revision, selection }) : undefined} />}
    {customer && !operation && cores.canAccess(CRM_CORE_ID, [{ resource: "customer", action: "link" }]) &&
      <MappingCandidate definitionId="rental.service-followup" definitionVersion={1}
        source={{ coreId: "rental", workSourceId: "orders", objectType: "order" }}
        target={{ coreId: CRM_CORE_ID, objectType: "customer", objectId: customer.id, revision: String(customer.revision) }}
        fieldLabels={{ source: { status: text("订单状态", "Order status"), completedAt: text("结算时间", "Settled") },
          target: { name: text("客户名称", "Customer"), kind: text("客户类型", "Type"), lifecycle: text("经营阶段", "Lifecycle") } }}
        current={current} onRecorded={() => {
          // 原范围随映射版本失效，必须重新读取后由本人选择本次订单。
          setLinkRevision(value => value + 1);
          if (original?.customerId === customer.id) draft?.update(() => undefined);
        }} />}
    {assignment && customer && !ownTasks && <Alert type="info" title={text("只能为本人负责的客户交办跟进。", "Only customers you own can be assigned for follow-up.")} />}
    {operation && <p>{text("本次已有原待办。请先核对收据，另办时移除本次引用。",
      "A task is already linked. Check its receipt or remove the reference to start a separate review.")}</p>}
    </>}
  </section>;
}
