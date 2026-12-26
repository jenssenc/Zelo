/** 本人周期订阅沿原消息和MM13报告；确认后才由原作业参加者启用。 */
import { useEffect, useState } from "react";
import { AppliedListSearch, useMultimodalListState } from "../../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import { Calendar, FileBarChart2, Filter } from "lucide-react";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableText, FormSection, ListFilterBar, ListFilterItem, ListSection, RecordDetailLayout, RecordFacts, Segmented, Table, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { ReportDates, ReportVersionHistory, reportGrid, todayInShanghai, type ReportView } from "./calendar";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../../list-ui";
import { ReportSubscription, ReportSubscriptionCatalog, ReportSubscriptionControl, ReportCalendar, type ReportCalendarEntry, ReportSubscriptionPreview,
  parseReportSubscriptionControlPage, parseReportSubscriptionCriteria, parseReportSubscriptionOriginalReceipt, reportSubscriptionModeIssue } from "../../../src/communications/publishing/contracts";
import { at, destination, options, periods, permit, PublishingFeedback, reportKinds, usePublishingDraftForm, usePublishingNavigation, usePublishingOperation } from "./shared";
import { ReportScheduleStatus, ReportSubscriptionPlan } from "./plan";
import { ReportSubscriptionOriginalReceipt, ReportSubscriptionPauseReceipt, useReportSubscriptionOriginalReceipt } from "./receipt";
import { ReportSubscriptionDeliveries } from "./deliveries";
const states = { draft: "待确认", active: "已启用", paused: "已暂停" };
const subscriptionTone = (state: ReportSubscription["state"]) => state === "active" ? "success" : state === "draft" ? "warning" : "neutral";
const modeNames: Record<string, string> = { road: "公路", rail: "铁路", water: "水运", air: "航空", transfer: "中转" };
function reportScope(row: Pick<ReportSubscription, "criteria">) {
  const { filter, kind } = row.criteria;
  const mode = filter.mode ?? (kind !== "overview" ? kind : undefined);
  return [mode ? modeNames[mode] ?? mode : null, filter.region,
    filter.customerId ? "客户 " + filter.customerId : null, filter.routeId ? "线路 " + filter.routeId : null]
    .filter(Boolean).join(" · ") || "企业全部授权范围";
}
function useReportCatalog() {
  const { request, queryKey } = useCoreRequest();
  return useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-subscription-catalog"],
    queryFn: async ({ signal }) => ReportSubscriptionCatalog.parse(await request("/report-subscription-catalog", { signal })) });
}

const deliveryResults = { recorded: "已送达站内", none: "暂无可见投递" };
const deliveryResult = (row: ReportCalendarEntry) => row.lastDelivery ? "recorded" : "none";
const nextTime = (row: ReportCalendarEntry) => shortAt(row.nextScheduledFor, row.state === "active" ? "计划待核" : "—");

export function ReportSubscriptionsPage() {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = usePublishingNavigation(), key = [...queryKey, "report-subscriptions"];
  const catalog = useReportCatalog();
  const choices = catalog.isSuccess && !catalog.isPlaceholderData ? catalog.data.enterprises : undefined;
  const names = new Map(choices?.map(row => [row.enterpriseId, row.label]));
  const actions: CoreAdminPageAction<unknown>[] = [];
  if (can("messages:manage") && choices?.length && !catalog.isFetching)
    actions.push({ id: "create", label: "订阅周期报告", kind: "navigate", permissions: permit("messages:manage"), emphasis: "primary", to: destination("report-subscription-create") });
  const [calendar, setCalendar] = useMultimodalListState(queryKey, "report-calendar", { view: "list" as ReportView, focus: todayInShanghai() });
  const grid = reportGrid(calendar.view, calendar.focus);
  const query = useQuery({ queryKey: [...key, "calendar", grid?.params], gcTime: 0, refetchOnMount: "always", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => ReportCalendar.parse(await request("/report-subscription-calendar", { signal, params: grid?.params })) });
  const [filters, update] = useMultimodalListState(queryKey, "report-subscriptions", {
    kind: undefined as string | undefined, period: undefined as string | undefined, status: undefined as string | undefined,
    delivery: undefined as string | undefined, search: ""
  });
  const { kind, period, status, delivery, search } = filters;
  const keyword = search.trim().toLowerCase();
  function matches(row: ReportCalendarEntry, criteria: ReportSubscription["criteria"], recorded: boolean) {
    if (status && row.state !== status || kind && criteria.kind !== kind || period && criteria.period !== period) return false;
    if (delivery && delivery !== (recorded ? "recorded" : "none")) return false;
    return !keyword || [reportKinds[criteria.kind], row.id, row.userId, "本人", criteria.enterpriseId, names.get(criteria.enterpriseId), reportScope({ criteria })]
      .some(value => value?.toLowerCase().includes(keyword));
  }
  const ready = query.isSuccess && !query.isPlaceholderData && !query.isFetching;
  const current = ready ? query.data.rows : [];
  // 清单按本次设置和最近投递筛选，日历按每期原报告筛选，避免改订后旧报告落入新的期间或范围。
  const rows = grid ? current.map(row => ({ ...row, slots: row.slots?.filter(slot =>
    matches(row, slot.delivery?.criteria ?? row.criteria, Boolean(slot.delivery))) })) : current.filter(row => matches(row, row.criteria, Boolean(row.lastDelivery)));
  const cardView: ListCard<ReportCalendarEntry> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => reportKinds[row.criteria.kind],
    subtitle: row => `${periods[row.criteria.period]} · ${row.criteria.timeZone}`,
    status: row => <>
      <StatusPill tone={subscriptionTone(row.state)}>{states[row.state]}</StatusPill>
      <CardBadge>{periods[row.criteria.period]}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileBarChart2}>{deliveryResults[deliveryResult(row)]}{row.lastDelivery && ` · ${shortAt(row.lastDelivery.generatedAt)} 生成`}</CardMetaRow>
          <CardMetaRow icon={Filter} muted>{reportScope(row)}</CardMetaRow>
          <CardMetaRow icon={Calendar} muted>下次计划 · {nextTime(row)}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="最近更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="订阅配置概要">
        <CardFacts items={[
          { label: "报告类型", value: reportKinds[row.criteria.kind] },
          { label: "所属企业", value: names.get(row.criteria.enterpriseId) ?? row.criteria.enterpriseId }, { label: "报告范围", value: reportScope(row) },
          { label: "统计周期", value: periods[row.criteria.period] },
          { label: "订阅状态", value: states[row.state] },
          { label: "下次计划", value: nextTime(row) }, { label: "渠道", value: "本人站内消息" },
          { label: "最近生成", value: shortAt(row.lastDelivery?.generatedAt, "暂无可见报告") },
          ...(row.lastDelivery ? [{ label: "生成时订阅版本", value: `第 ${row.lastDelivery.subscriptionRevision} 版` },
            { label: "原数据截止", value: shortAt(row.lastDelivery.cutoff) }] : []),
          { label: "送达结果", value: deliveryResults[deliveryResult(row)] },
          { label: "最近更新", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("report-subscription-detail", { recordId: row.id }))}>查看订阅</NativeButton>
    ),
  };
  actions.push({ id: "controls", label: "管理本人订阅", kind: "navigate", to: destination("report-subscription-controls") });
  actions.push({ id: "refresh", label: "刷新", kind: "command", intent: "refresh", disabled: query.isFetching || catalog.isFetching,
    execute: () => Promise.all([query.refetch({ throwOnError: true }), catalog.refetch({ throwOnError: true })]) });
  const controls = <>
      <ListFilterItem kind="search" label="搜索订阅" active={Boolean(keyword)}><AppliedListSearch label="报告、企业、订阅人、编号或区域" placeholder="报告、企业、订阅人、编号或区域" value={search} onApply={search => update({ ...filters, search })} /></ListFilterItem>
      <ListFilterItem label="报告类型" active={Boolean(kind)}><Select aria-label="报告类型" allowClear options={options(reportKinds)} value={kind} onChange={kind => update({ ...filters, kind })} placeholder="全部报告" /></ListFilterItem>
      <ListFilterItem label="周期" active={Boolean(period)}><Select aria-label="订阅周期" allowClear options={options(periods)} value={period} onChange={period => update({ ...filters, period })} placeholder="全部周期" /></ListFilterItem>
      <ListFilterItem label="状态" active={Boolean(status)}><Select aria-label="订阅状态" allowClear options={options(states)} value={status} onChange={status => update({ ...filters, status })} placeholder="全部状态" /></ListFilterItem>
      <ListFilterItem label="站内送达" active={Boolean(delivery)}><Select aria-label="站内送达" allowClear options={options(deliveryResults)} value={delivery} onChange={delivery => update({ ...filters, delivery })} placeholder="全部结果" /></ListFilterItem>
    </>;
  return <CorePage actions={actions}>
    {catalog.isError && <Alert type="warning" title="报告企业范围读取失败" action={<NativeButton size="sm" variant="secondary" onClick={() => void catalog.refetch()}>重新获取</NativeButton>} />}
    {can("messages:manage") && choices?.length === 0 && <Alert type="info" title="当前没有可订阅报告的企业" />}
    <Segmented<ReportView> aria-label="报告日历视图" value={calendar.view} onChange={view => setCalendar({ ...calendar, view })}
      options={[{ value: "list", label: "清单" }, { value: "week", label: "周历" }, { value: "month", label: "月历" }]} />
    {grid && <ListFilterBar>{controls}</ListFilterBar>}
    <QueryState loading={!ready && !query.isError} hasData={ready} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {grid ? <ReportDates grid={grid} focus={calendar.focus} rows={rows} names={names}
      select={focus => setCalendar({ ...calendar, focus })} /> : <ListSection title="本人订阅" controls={controls}>
    <Table<ReportCalendarEntry> dataSource={rows} refreshing={query.isFetching} rowKey="id" caption="本人周期报告订阅" cardView={cardView} pagination={{ pageSize: 20 }} columns={[
      { title: "报告", key: "report", ...columnRole.primary(108), render: (_, row) => <DataTableText primary={reportKinds[row.criteria.kind]} secondary={`第 ${row.revision} 版`} /> },
      { title: "报告范围", key: "filter", ...columnRole.primary(145), render: (_, row) => <DataTableText primary={names.get(row.criteria.enterpriseId) ?? row.criteria.enterpriseId} secondary={reportScope(row)} /> },
      { title: "周期与时区", key: "period", ...columnRole.compact(112), render: (_, row) => <DataTableText primary={periods[row.criteria.period]} secondary="上海时间" /> },
      { title: "订阅与下次计划", key: "next", ...columnRole.dateTime(146), render: (_, row) => <DataTableText
        primary={<StatusPill tone={subscriptionTone(row.state)}>{states[row.state]}</StatusPill>} secondary={nextTime(row)} /> },
      { title: "站内送达与最近生成", key: "delivered", ...columnRole.dateTime(162), render: (_, row) => <DataTableText
        primary={deliveryResults[deliveryResult(row)]} secondary={shortAt(row.lastDelivery?.generatedAt, "—")} /> },
      { title: "操作", ...columnRole.actions(160), render: (_, row) => <RowActions>
        <RowAction onClick={() => navigate("report-subscription-detail", { recordId: row.id })}>查看订阅</RowAction>
        {row.lastDelivery && can("reporting:read") && <RowAction onClick={() => navigate("reporting-report", {
          enterpriseId: row.criteria.enterpriseId, recordId: row.lastDelivery!.reportId })}>打开原报告</RowAction>}
      </RowActions> }
    ]} /></ListSection>}</QueryState>
  </CorePage>;
}
export function ReportSubscriptionControlsPage() {
  const { request, queryKey } = useCoreRequest(), { navigate } = usePublishingNavigation(), key = [...queryKey, "report-subscription-controls"];
  const [filters, update] = useMultimodalListState(queryKey, "report-subscription-controls", {
    offset: 0, limit: 20, search: "", status: undefined as string | undefined, period: undefined as string | undefined, kind: undefined as string | undefined
  });
  const { offset, limit, search, status, kind, period } = filters;
  const apply = (next: Partial<typeof filters>) => update({ ...filters, ...next, offset: 0 });
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => parseReportSubscriptionControlPage(await request("/report-subscription-controls", { signal })) });
  // 原仓储返回最多1000条完整本人设置；这里只分页该已核集合，不读取报告或拿一页行数冒充总数。
  const matches = query.isSuccess && !query.isPlaceholderData ? query.data.rows.filter(row =>
    (!status || row.state === status) && (!period || row.period === period) && (!kind || row.kind === kind)
    && (!search || [row.id, row.enterpriseId].some(value => value.toLowerCase().includes(search.trim().toLowerCase())))) : undefined;
  const start = matches ? Math.min(offset, Math.max(0, Math.floor((matches.length - 1) / limit) * limit)) : 0;
  const data = matches && { rows: matches.slice(start, start + limit), total: matches.length };
  return <CorePage actions={[{ id: "reports", label: "获权报告订阅", kind: "navigate", to: destination("report-subscriptions") }]}>
    <MultimodalList<ReportSubscriptionControl> query={{ ...query, data }} queryKey={[...key, filters]} rowKey="id" caption="本人订阅设置"
      controls={<>
        <AppliedListSearch label="订阅编号或企业编号" placeholder="订阅编号或企业编号" value={search} onApply={search => apply({ search })} />
        <ListFilterItem label="报告类型" active={Boolean(kind)}><Select aria-label="报告类型" allowClear options={options(reportKinds)} value={kind} onChange={kind => apply({ kind })} placeholder="全部报告" /></ListFilterItem>
        <ListFilterItem label="周期" active={Boolean(period)}><Select aria-label="订阅周期" allowClear options={options(periods)} value={period} onChange={period => apply({ period })} placeholder="全部周期" /></ListFilterItem>
        <ListFilterItem label="状态" active={Boolean(status)}><Select aria-label="订阅状态" allowClear options={options(states)} value={status} onChange={status => apply({ status })} placeholder="全部状态" /></ListFilterItem>
      </>}
      pagination={{ offset: start, limit, onChange: (offset, limit) => update({ ...filters, offset, limit }) }} columns={[
        { title: "报告设置", key: "report", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={reportKinds[row.kind]} secondary={<ShortCode value={row.id} />} /> },
        { title: "企业编号", key: "enterprise", ...columnRole.code(150), render: (_, row) => <ShortCode value={row.enterpriseId} /> },
        { title: "周期", key: "period", ...columnRole.compact(92), render: (_, row) => periods[row.period] },
        { title: "周期计划", key: "plan", ...columnRole.compact(112), render: (_, row) => row.hasRule ? "已关联" : "未关联" },
        { title: "状态", dataIndex: "state", ...columnRole.status(96), render: (value: ReportSubscriptionControl["state"]) => <StatusPill tone={subscriptionTone(value)}>{states[value]}</StatusPill> },
        { title: "最近更新", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction disabled={query.isFetching} onClick={() => navigate("report-subscription-control-detail", { recordId: row.id })}>管理订阅</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
const pausePrompt = "暂停这项订阅？";
const pauseEffect = { key: "pause", label: "暂停影响", value: "停止新增周期任务，已生成的报告和消息仍保留。" };

/** 提交与原号核对共用同一回读。收据证明该次操作，当前设置也可能已被另一会话再次调整。 */
function useReportChange<T extends ReportSubscription | ReportSubscriptionControl>(operation: ReturnType<typeof usePublishingOperation>,
  subscription: T | undefined, refetch: () => Promise<unknown>) {
  const { receipt } = operation;
  useEffect(() => {
    if (receipt) void refetch();
  }, [receipt, refetch]);
  const recorded = receipt?.communications;
  const stale = receipt && recorded && subscription && (subscription.id !== recorded.id || subscription.tenantId !== receipt.tenantId
    || ("criteria" in subscription ? subscription.criteria.enterpriseId : subscription.enterpriseId) !== receipt.enterpriseId
    || subscription.revision < recorded.revision || subscription.revision === recorded.revision
      && (subscription.operationId !== receipt.operationId || subscription.state !== recorded.state));
  const value = stale || operation.unknown || operation.busy ? undefined : subscription;
  const change = (previewHash: string) => {
    if (!value) throw new Error("请先核对当前订阅版本");
    if (receipt) operation.prepareNext();
    return operation.execute(`/report-subscriptions/${value.id}/actions`, {
      expectedRevision: value.revision, previewHash, action: value.state === "active" ? "pause" : "confirm"
    });
  };
  return { value, change, stale };
}

export function ReportSubscriptionControlDetailPage() {
  const { params, navigate } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest();
  const [checkingOriginal, setCheckingOriginal] = useState(false), [checkingDeliveries, setCheckingDeliveries] = useState(false);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-subscription-control", id], queryFn: async ({ signal }) => {
    const value = ReportSubscriptionControl.parse(await request(`/report-subscription-controls/${id}`, { signal }));
    if (value.id !== id || value.audience !== "operator") throw new Error("本人订阅设置与当前对象或端不一致");
    return value;
  } });
  const operation = usePublishingOperation(id, query.data?.enterpriseId);
  const { value, change, stale } = useReportChange(operation, query.isSuccess && !query.isPlaceholderData ? query.data : undefined, query.refetch);
  const refresh = async () => {
    if (query.isFetching || checkingOriginal || checkingDeliveries || operation.busy) throw new Error("订阅或原结果正在读取，请稍后刷新");
    return query.refetch({ throwOnError: true });
  };
  const disabled = !value || query.isFetching || checkingOriginal || checkingDeliveries || !operation.ready;
  const actions: CoreAdminPageAction<unknown>[] = [
    { id: "back", label: "返回本人订阅", kind: "navigate", slot: "navigation", to: destination("report-subscription-controls") },
    { id: "refresh", label: "刷新", kind: "command", intent: "refresh", disabled: operation.busy || checkingOriginal || checkingDeliveries, execute: refresh }
  ];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", disabled: checkingOriginal || checkingDeliveries, execute: operation.reconcile });
  if (value) {
    actions.push({ id: "details", label: "查看获权报告范围", kind: "navigate", disabled: operation.busy,
      to: destination("report-subscription-detail", { recordId: id }) });
    if (value.state === "active") actions.push({ id: "pause", label: "暂停本人订阅", kind: "command", permissions: permit("messages:manage"),
      disabled: disabled || !value.hasRule, confirmation: pausePrompt, execute: () => change(value.previewHash) });
  }
  return <RecordDetailLayout title="本人订阅设置" onBack={() => navigate("report-subscription-controls")} header={<CorePage actions={actions}>{null}</CorePage>}>
    <PublishingFeedback operation={operation} />
    <QueryState loading={query.isPending || query.isFetching && !value} error={query.error} onRetry={refresh}>
      {stale && !query.isFetching && <Alert type="warning" title="尚未读到收据对应版本，请刷新订阅" />}
      {value && <RecordFacts items={[
      { key: "enterprise", label: "原订阅企业", value: value.enterpriseId }, { key: "report", label: "报告设置", value: `${reportKinds[value.kind]} · ${periods[value.period]}` },
      { key: "state", label: "订阅状态", value: states[value.state] }, { key: "updated", label: "最近更新", value: at(value.updatedAt) },
      { key: "rule", label: "周期计划关联", value: value.hasRule ? "已关联" : "尚未关联" },
      { key: "operation", label: "原订阅操作", value: value.operationId },
      { key: "scope", label: "报告读取", value: "打开报告、调整或重新启用订阅，均按当前报告权限办理" },
      ...(value.state === "active" ? [pauseEffect] : [])
    ]} />}</QueryState>
    {value && !query.isFetching && <ReportScheduleStatus subscription={value} />}
    {value?.state === "paused" && <ReportSubscriptionPauseReceipt control={value} disabled={query.isFetching || checkingDeliveries || operation.busy} onBusyChange={setCheckingOriginal} />}
    {value && <ReportSubscriptionDeliveries key={`${value.id}:${value.revision}`} subscription={value}
      disabled={query.isFetching || checkingOriginal || operation.busy || operation.unknown} onBusyChange={setCheckingDeliveries} />}
  </RecordDetailLayout>;
}
type Values = { enterpriseId: string; kind: ReportSubscription["criteria"]["kind"]; period: ReportSubscription["criteria"]["period"];
  mode?: ReportSubscription["criteria"]["filter"]["mode"]; region?: string };
export function ReportSubscriptionEditorPage() {
  const { params } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id), [form] = Form.useForm<Values>();
  const [opened, setOpened] = useState<ReportSubscription>();
  const enterpriseId = Form.useWatch("enterpriseId", form), kind = Form.useWatch("kind", form), period = Form.useWatch("period", form), mode = Form.useWatch("mode", form);
  const modeIssue = reportSubscriptionModeIssue(kind, mode);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-subscription", id], enabled: Boolean(id), queryFn: async ({ signal }) => {
    const value = ReportSubscriptionPreview.parse(await request(`/report-subscriptions/${id}`, { signal }));
    if (value.subscription.id !== id || value.subscription.audience !== "operator") throw new Error("原订阅与当前编辑对象或端不一致");
    return value;
  } });
  const enterprises = useReportCatalog();
  useEffect(() => { const value = query.data?.subscription;
    // 占位、刷新和错误不更换原编辑基准；已保存结果也不能被旧缓存回填覆盖。
    if (value && value.id === id && value.audience === "operator" && !query.isFetching && !query.isPlaceholderData && !query.error
      && !editor.dirty && !operation.busy && !operation.unknown && !operation.receipt) { setOpened(value);
    form.setFieldsValue({ ...value.criteria, mode: value.criteria.filter.mode ?? (value.criteria.kind === "overview" ? undefined : value.criteria.kind), region: value.criteria.filter.region });
  } }, [query.data, query.isFetching, query.isPlaceholderData, query.error, id, operation.busy, operation.unknown, operation.receipt, form]);
  const originalSubscription = opened && opened.id === id && opened.audience === "operator" && !query.error && !query.isPlaceholderData ? opened : undefined;
  const original = useReportSubscriptionOriginalReceipt(originalSubscription, Boolean(id) && !query.isFetching && !operation.busy && !operation.unknown);
  const catalog = !enterprises.error && !enterprises.isPlaceholderData ? enterprises.data?.enterprises : undefined;
  const only = catalog?.length === 1 ? catalog[0].enterpriseId : undefined;
  useEffect(() => {
    if (!id && only && !enterprises.isFetching && !form.getFieldValue("enterpriseId") && !operation.unknown && !operation.busy && !operation.receipt)
      form.setFieldValue("enterpriseId", only);
  }, [id, only, form, enterprises.isFetching, operation.unknown, operation.busy, operation.receipt]);
  const empty = catalog?.length === 0;
  const unavailable = Boolean(id && query.data && catalog && !catalog.some(item => item.enterpriseId === query.data.subscription.criteria.enterpriseId));
  const disabled = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !catalog || empty || unavailable || enterprises.isFetching || Boolean(enterprises.error)
    || Boolean(id && !original.ready)
    || Boolean(id && (!query.data || query.isFetching || query.isPlaceholderData || query.error
      || query.data.subscription.id !== id || query.data.subscription.audience !== "operator"));
  const editor = usePublishingDraftForm({ form, operation, permissions: permit("messages:manage"), disabled,
    receiptBasis: values => ({ action: "report.saved", id, enterpriseId: values.enterpriseId, revision: (opened?.revision ?? 0) + 1 }),
    onSave: values => {
      if (id && (!opened || opened.id !== id || opened.audience !== "operator" || !query.data
        || query.data.subscription.id !== id || query.data.subscription.audience !== "operator" || query.isFetching || query.isPlaceholderData || query.error))
        throw new Error("请先重新读取当前本人订阅，再保存本页草稿");
      if (id && (!opened || !original.ready || !original.query.data || parseReportSubscriptionOriginalReceipt(opened, original.query.data).status !== "recorded"))
        throw new Error("原订阅操作尚未核清，请保留原操作号继续核对后再调整");
      const criteria = parseReportSubscriptionCriteria({ enterpriseId: values.enterpriseId, kind: values.kind, period: values.period,
        timeZone: "Asia/Shanghai", templateId: "multimodal.previous-period.v1", channel: "in_app",
        // 不覆盖表单中的冲突方式；旧客户/线路筛选保留，原操作号仍由execute一次分配。
        filter: { ...(opened?.criteria.filter ?? {}), mode: values.mode ?? (values.kind === "overview" ? undefined : values.kind), region: values.region?.trim() || undefined } });
      return operation.execute("/report-subscription-drafts", { subscriptionId: id, expectedRevision: opened?.revision ?? 0, ...criteria });
    } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", label: "返回订阅", kind: "navigate", slot: "navigation", to: destination("report-subscriptions") }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "result", label: "查看确认预览", kind: "navigate", to: destination("report-subscription-detail", { recordId: operation.receipt.communications.id }) });
  else if (catalog && !empty && !unavailable) actions.push({ id: "save", label: "保存订阅草稿", kind: "save", emphasis: "primary", form, onSave: editor.submit, disabled });
  return <Form form={form} layout="vertical" initialValues={{ period: "monthly" }} {...editor.formProps}><CorePage actions={actions}>
    <PublishingFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
    <QueryState loading={enterprises.isPending || Boolean(id && query.isPending)} error={enterprises.error ?? query.error} onRetry={async () => { await enterprises.refetch({ throwOnError: true }); if (id) await query.refetch({ throwOnError: true }); }}>
      {unavailable || empty ? <Alert type="info" title={unavailable ? "原订阅企业已不在可选范围" : "当前没有可订阅报告的企业"} description="请核对任职企业及报告权限，已有订阅可返回列表查看。" /> :
      <FormSection title="本人报告范围"><Form.Item name="enterpriseId" label="报告所属企业" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" placeholder="按企业名称查找" disabled={Boolean(id) || Boolean(only && enterpriseId === only)} options={(enterprises.data?.enterprises ?? []).map(row => ({ value: row.enterpriseId, label: row.label }))}
        onChange={() => form.setFieldsValue({ kind: undefined, mode: undefined })} /></Form.Item>
        <Form.Item name="kind" label="报告类型" rules={[{ required: true }, {
          async validator(_, selected) {
            if (selected && !catalog?.some(row => row.enterpriseId === form.getFieldValue("enterpriseId") && row.kinds.some(value => value === selected)))
              throw new Error("请重新选择该企业可订阅的报告类型");
          }
        }]}><Select disabled={!enterpriseId} placeholder={enterpriseId ? "选择报告类型" : "请先选择企业"} options={(enterprises.data?.enterprises.find(row => row.enterpriseId === enterpriseId)?.kinds ?? []).map(kind => ({ value: kind, label: reportKinds[kind] }))}
          onChange={value => { form.setFieldsValue({ mode: value === "overview" ? undefined : value as Values["mode"] }); }} /></Form.Item>
        <Form.Item name="period" label="周期" rules={[{ required: true }]}><Select options={options(periods)} /></Form.Item>
        <Form.Item name="mode" label="运输方式" dependencies={["kind"]} extra={kind === "overview" ? "留空表示全部方式。" : "按所选报告类型确定。"}
          rules={[{ async validator(_, value) { const issue = reportSubscriptionModeIssue(form.getFieldValue("kind"), value); if (issue) throw new Error(issue); } }]}><Select allowClear disabled={operation.busy || operation.unknown || Boolean(operation.receipt) || (kind !== "overview" && !modeIssue)}
          options={options({ road: "公路", rail: "铁路", water: "水运", air: "航空", transfer: "中转" })} /></Form.Item>
        {modeIssue && <Alert type="warning" title="订阅设置需要修正" description={modeIssue} />}
        <Form.Item name="region" label="区域筛选" rules={[{ max: 160 }]}><Input maxLength={160} /></Form.Item>
        <RecordFacts items={[{ key: "channel", label: "接收方式", value: "本人站内消息" }]} />
        {period && <ReportSubscriptionPlan period={period} job={opened?.job} />}
      </FormSection>}
    </QueryState>
    {originalSubscription && <ReportSubscriptionOriginalReceipt subscription={originalSubscription} autoCheck disabled={query.isFetching || operation.busy || operation.unknown} />}
  </CorePage></Form>;
}
export function ReportSubscriptionDetailPage() {
  const { params, navigate } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id);
  const [checkingOriginal, setCheckingOriginal] = useState(false), [checkingDeliveries, setCheckingDeliveries] = useState(false);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-subscription", id], queryFn: async ({ signal }) => {
    const value = ReportSubscriptionPreview.parse(await request(`/report-subscriptions/${id}`, { signal }));
    if (value.subscription.id !== id || value.subscription.audience !== "operator") throw new Error("原订阅与当前详情对象或端不一致");
    return value;
  } });
  const { value, change, stale } = useReportChange(operation, query.isSuccess && !query.isPlaceholderData ? query.data.subscription : undefined, query.refetch);
  // 重送期间只锁住手动核对。重新启用订阅查询会刷新整个投递区，丢失刚返回的本人收据。
  const original = useReportSubscriptionOriginalReceipt(value, !query.isFetching && !operation.busy && !operation.unknown);
  const modeIssue = value ? reportSubscriptionModeIssue(value.criteria.kind, value.criteria.filter.mode) : null;
  const refresh = async () => {
    if (query.isFetching || checkingOriginal || checkingDeliveries || operation.busy) throw new Error("订阅或原结果正在读取，请稍后刷新");
    return query.refetch({ throwOnError: true });
  };
  const disabled = !value || query.isFetching || checkingOriginal || checkingDeliveries || !operation.ready || !original.ready;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", label: "返回订阅", kind: "navigate", slot: "navigation", to: destination("report-subscriptions") },
    { id: "controls", label: "管理本人订阅", kind: "navigate", to: destination("report-subscription-control-detail", { recordId: id }) },
    { id: "refresh", label: "刷新", kind: "command", intent: "refresh", disabled: query.isFetching || checkingOriginal || checkingDeliveries || operation.busy, execute: refresh }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", disabled: query.isFetching || checkingOriginal || checkingDeliveries || operation.busy, execute: operation.reconcile });
  if (value) actions.push({ id: "edit", label: "调整订阅", kind: "navigate", permissions: permit("messages:manage"), disabled, to: destination("report-subscription-edit", { recordId: id }) },
    { id: "change", label: value.state === "active" ? "暂停订阅" : value.state === "paused" ? "恢复订阅" : "确认订阅", kind: "command", permissions: permit("messages:manage"), disabled: disabled || (value.state !== "active" && Boolean(modeIssue)),
      confirmation: value.state === "active" ? pausePrompt : "按此计划站内投递？",
      execute: () => {
        if (!original.ready || !original.query.data || parseReportSubscriptionOriginalReceipt(value, original.query.data).status !== "recorded")
          throw new Error("原订阅操作尚未核清，请保留原操作号继续核对后再办理");
        return change(query.data!.previewHash);
      } });
  return <RecordDetailLayout title="周期报告订阅" onBack={() => navigate("report-subscriptions")} header={<CorePage actions={actions}>{null}</CorePage>}>
    <PublishingFeedback operation={operation} />
    <QueryState loading={query.isPending || query.isFetching && !value} error={query.error} onRetry={refresh}>
      {stale && !query.isFetching && <Alert type="warning" title="尚未读到收据对应版本，请刷新订阅" />}
      {value && <>
      {modeIssue && <Alert type="warning" title="订阅设置需要修正" description={`${modeIssue}请调整原订阅后重新确认。`} />}
      <RecordFacts items={[
      { key: "enterprise", label: "企业", value: value.criteria.enterpriseId }, { key: "kind", label: "报告", value: reportKinds[value.criteria.kind] },
      { key: "subscription", label: "订阅编号", value: value.id }, { key: "revision", label: "当前版本", value: `第 ${value.revision} 版` },
      { key: "period", label: "周期", value: periods[value.criteria.period] }, { key: "query", label: "查询范围", value: "上一完整期间；数据截止固定为原计划时间" },
      { key: "filters", label: "筛选", value: reportScope(value) }, { key: "state", label: "状态", value: states[value.state] },
      { key: "channel", label: "渠道", value: "本人站内消息；短信、邮件和App推送未接入" },
      ...(value.state === "active" ? [pauseEffect] : [])
    ]} /></>}</QueryState>
    {value && <><ReportSubscriptionPlan period={value.criteria.period} job={value.job} />
      {!query.isFetching && <ReportScheduleStatus subscription={value} />}
      <ReportSubscriptionOriginalReceipt subscription={value} autoCheck disabled={query.isFetching || operation.busy || operation.unknown}
        lookupDisabled={checkingDeliveries} onBusyChange={setCheckingOriginal} />
      <ReportVersionHistory key={value.id + ":" + value.revision} subscription={value} disabled={query.isFetching || operation.busy || operation.unknown} />
      <ReportSubscriptionDeliveries key={`${value.id}:${value.revision}`} subscription={value}
        disabled={query.isFetching || checkingOriginal || operation.busy || operation.unknown} onBusyChange={setCheckingDeliveries} /></>}
  </RecordDetailLayout>;
}
