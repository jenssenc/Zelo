/** 续租前核对原客户和订单。选择仅在本人工作区内交接，每次重读均核对整组依据。 */
import { useLayoutEffect, useRef, useState } from "react";
import type { AgentPreparationProps } from "@rental-os/platform-admin/application";
import { CoreAgentReference, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, useOriginalTaskReadExpiry, useCoreSession, useLocale } from "@rental-os/platform-admin/core";
import { useAdminRuntime, useAdminSession } from "@rental-os/platform-admin/runtime";
import { ActionButton, Alert, Button, DataTableText, DatePicker, Input, ListFilterBar, ListSection, Select, Table } from "@rental-os/platform-admin/ui";
import { CRM_CORE_ID, CrmCustomerPageSchema, CrmCustomerSchema, CrmCustomerTaskReceiptLookupSchema, CrmIdSchema,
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
  onManualFollowup?(selection: CrmRenewalSelection): void;
  manualLabel?: string;
};

export function RenewalReview({ customerId, revision, timeZone, read, resume, fixedSelection, onVerified, onManualFollowup, manualLabel }: Props) {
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
      setReview(result); setChecked(selection); select([]);
      setDeadline(performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS);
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

/** 岗位只选择原客户，不从提问文字解析客户或订单标识。切屏、换权与新查询立即撤下旧选择。 */
export function RenewalPreparation(props: AgentPreparationProps) {
  const cores = useCoreSession();
  const scope = cores.data?.cores.filter(entry => [CRM_CORE_ID, "rental"].includes(entry.core.id));
  return <CustomerSelection key={JSON.stringify(scope)} {...props} />;
}

function CustomerSelection({ configuration, returned, draft, isCurrent, openPage }: AgentPreparationProps) {
  const runtime = useAdminRuntime(), session = useAdminSession(), cores = useCoreSession(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === "en-US" ? en : zh;
  const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [term, setTerm] = useState("");
  const [page, setPage] = useState<CustomerPage>();
  const [customer, setCustomer] = useState<Customer>();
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
    {customer && <RenewalReview key={customer.id} customerId={customer.id} revision={customer.revision} timeZone={timeZone}
      resume={original?.customerId === customer.id && original.expectedRevision === customer.revision ? original.selection : undefined}
      read={async (query, signal) => {
        if (!current()) throw Error("Renewal access changed");
        const result = await runtime.request(`/cores/crm/customers/${encodeURIComponent(customer.id)}/renewal-review`, {
          method: "post", data: { ...query, configuration }, signal: AbortSignal.any([runtime.currentSessionSignal(), signal]),
        });
        if (!current()) throw Error("Renewal access changed");
        return result;
      }} onVerified={selection => {
        // 原收据和客户选择分别核权。只有本人明确移除后，才可用另一笔选择覆盖原收据定位。
        if (current() && !operation) draft?.update(() => ({ renewal: {
          customerId: customer.id, expectedRevision: customer.revision, selection,
        } }));
      }} manualLabel={text("前往客户待办", "Open customer tasks")}
      onManualFollowup={ownTasks && !operation ? selection => openPage("customer-tasks", { customerId: customer.id },
        { customerId: customer.id, expectedRevision: customer.revision, selection }) : undefined} />}
    {operation && <p>{text("本次已有原待办。请先核对收据，另办时移除本次引用。",
      "A task is already linked. Check its receipt or remove the reference to start a separate review.")}</p>}
    </>}
  </section>;
}
