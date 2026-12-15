/** 本人周期订阅沿原消息和MM13报告；确认后才由原作业参加者启用。 */
import { useEffect, useRef } from "react";
import { AppliedListSearch, useMultimodalListState } from "../../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import { Calendar, FileBarChart2, Filter } from "lucide-react";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DataTableText, FormSection, ListFilterItem, ListSection, RecordDetailLayout, RecordFacts, Table, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../../list-ui";
import { ReportSubscription, ReportSubscriptionCatalog, ReportSubscriptionPage, ReportSubscriptionPreview } from "../../../src/communications/publishing/contracts";
import { destination, options, periods, permit, PublishingFeedback, reportKinds, usePublishingNavigation, usePublishingOperation } from "./shared";
const states = { draft: "待确认", active: "已启用", paused: "已暂停" };
const subscriptionTone = (state: ReportSubscription["state"]) => state === "active" ? "success" : state === "draft" ? "warning" : "neutral";
const modeNames: Record<string, string> = { road: "公路", rail: "铁路", water: "水运", air: "航空", transfer: "中转" };
function reportScope(row: ReportSubscription) {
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

export function ReportSubscriptionsPage() {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = usePublishingNavigation(), key = [...queryKey, "report-subscriptions"];
  const catalog = useReportCatalog();
  const choices = catalog.isSuccess && !catalog.isPlaceholderData ? catalog.data.enterprises : undefined;
  const names = new Map(choices?.map(row => [row.enterpriseId, row.label]));
  const actions: CoreAdminPageAction<unknown>[] = [];
  if (can("messages:manage") && choices?.length && !catalog.isFetching)
    actions.push({ id: "create", label: "订阅周期报告", kind: "navigate", permissions: permit("messages:manage"), emphasis: "primary", to: destination("report-subscription-create") });
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => ReportSubscriptionPage.parse(await request("/report-subscriptions", { signal })) });
  const [filters, update] = useMultimodalListState(queryKey, "report-subscriptions", {
    kind: undefined as string | undefined, period: undefined as string | undefined, status: undefined as string | undefined, search: ""
  });
  const { kind, period, status, search } = filters;
  const keyword = search.trim().toLowerCase();
  const rows = query.data?.rows.filter(row => (!kind || row.criteria.kind === kind) && (!period || row.criteria.period === period)
    && (!status || row.state === status) && (!keyword || [row.id, row.criteria.enterpriseId, names.get(row.criteria.enterpriseId), row.criteria.filter.region]
      .some(value => value?.toLowerCase().includes(keyword))));
  const cardView: ListCard<ReportSubscription> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => reportKinds[row.criteria.kind],
    subtitle: row => `${periods[row.criteria.period]} · Asia/Shanghai`,
    status: row => <>
      <StatusPill tone={subscriptionTone(row.state)}>{states[row.state]}</StatusPill>
      <CardBadge>{periods[row.criteria.period]}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={FileBarChart2}>{row.state === "active" ? "按计划投递站内消息" : row.state === "paused" ? "已暂停投递" : "确认后启用"}</CardMetaRow>
          <CardMetaRow icon={Filter} muted>{reportScope(row)}</CardMetaRow>
          <CardMetaRow icon={Calendar} muted>周期：{periods[row.criteria.period]}</CardMetaRow>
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
          { label: "最近更新", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("report-subscription-detail", { recordId: row.id }))}>查看订阅</NativeButton>
    ),
  };
  return <CorePage actions={actions}>
    {catalog.isError && <Alert type="warning" title="报告企业范围读取失败" action={<NativeButton size="sm" variant="secondary" onClick={() => void catalog.refetch()}>重新获取</NativeButton>} />}
    {can("messages:manage") && choices?.length === 0 && <Alert type="info" title="当前没有可订阅报告的企业" />}
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}><ListSection title="本人订阅" controls={<>
      <AppliedListSearch label="企业名称或编号、订阅编号、区域" placeholder="企业名称或编号、订阅编号、区域" value={search} onApply={search => update({ ...filters, search })} />
      <ListFilterItem label="报告类型" active={Boolean(kind)}><Select aria-label="报告类型" allowClear options={options(reportKinds)} value={kind} onChange={kind => update({ ...filters, kind })} placeholder="全部报告" /></ListFilterItem>
      <ListFilterItem label="周期" active={Boolean(period)}><Select aria-label="订阅周期" allowClear options={options(periods)} value={period} onChange={period => update({ ...filters, period })} placeholder="全部周期" /></ListFilterItem>
      <ListFilterItem label="状态" active={Boolean(status)}><Select aria-label="订阅状态" allowClear options={options(states)} value={status} onChange={status => update({ ...filters, status })} placeholder="全部状态" /></ListFilterItem>
    </>}><Table<ReportSubscription> dataSource={rows} refreshing={query.isFetching} rowKey="id" caption="本人周期报告订阅" cardView={cardView} pagination={{ pageSize: 20 }} columns={[
      { title: "报告", key: "report", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={reportKinds[row.criteria.kind]} secondary={<ShortCode value={row.id} />} /> },
      { title: "所属企业", key: "enterprise", ...columnRole.primary(190), render: (_, row) => <DataTableText primary={names.get(row.criteria.enterpriseId) ?? "—"} secondary={<ShortCode value={row.criteria.enterpriseId} />} /> },
      { title: "周期", key: "period", ...columnRole.compact(92), render: (_, row) => periods[row.criteria.period] },
      { title: "报告范围", key: "filter", ...columnRole.text(174), render: (_, row) => reportScope(row) },
      { title: "状态", dataIndex: "state", ...columnRole.status(96), render: (value: ReportSubscription["state"]) => <StatusPill tone={subscriptionTone(value)}>{states[value]}</StatusPill> },
      { title: "创建时间", key: "createdAt", ...columnRole.dateTime(148), render: (_, row) => <TabularText>{shortAt(row.createdAt)}</TabularText> },
      { title: "最近更新", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
      { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("report-subscription-detail", { recordId: row.id })}>查看订阅</RowAction></RowActions> }
    ]} /></ListSection></QueryState>
  </CorePage>;
}
type Values = { enterpriseId: string; kind: string; period: string; region?: string };
export function ReportSubscriptionEditorPage() {
  const { params } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id), [form] = Form.useForm<Values>();
  const opened = useRef<ReportSubscription | undefined>(undefined);
  const enterpriseId = Form.useWatch("enterpriseId", form);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-subscription", id], enabled: Boolean(id), queryFn: async ({ signal }) => ReportSubscriptionPreview.parse(await request(`/report-subscriptions/${id}`, { signal })) });
  const enterprises = useReportCatalog();
  useEffect(() => { const value = query.data?.subscription; if (value && !editor.dirty && !operation.busy && !operation.unknown) { opened.current = value; form.setFieldsValue({ ...value.criteria, region: value.criteria.filter.region }); } }, [query.data, form]);
  const catalog = !enterprises.error && !enterprises.isPlaceholderData ? enterprises.data?.enterprises : undefined;
  const only = catalog?.length === 1 ? catalog[0].enterpriseId : undefined;
  useEffect(() => {
    if (!id && only && !enterprises.isFetching && !form.getFieldValue("enterpriseId") && !operation.unknown && !operation.busy && !operation.receipt)
      form.setFieldValue("enterpriseId", only);
  }, [id, only, form, enterprises.isFetching, operation.unknown, operation.busy, operation.receipt]);
  const empty = catalog?.length === 0;
  const unavailable = Boolean(id && query.data && catalog && !catalog.some(item => item.enterpriseId === query.data.subscription.criteria.enterpriseId));
  const disabled = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || !catalog || empty || unavailable || enterprises.isFetching || Boolean(enterprises.error)
    || Boolean(id && (!query.data || query.isFetching || query.error));
  const editor = useCoreForm({ form, permissions: permit("messages:manage"), disabled, onSave: values => operation.execute("/report-subscription-drafts", {
    subscriptionId: id, expectedRevision: opened.current?.revision ?? 0, enterpriseId: values.enterpriseId, kind: values.kind, period: values.period,
    timeZone: "Asia/Shanghai", templateId: "multimodal.previous-period.v1", channel: "in_app", filter: { ...(opened.current?.criteria.filter ?? {}), ...(values.region?.trim() ? { region: values.region.trim() } : { region: undefined }) }
  }) });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", label: "返回订阅", kind: "navigate", slot: "navigation", to: destination("report-subscriptions") }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "result", label: "查看确认预览", kind: "navigate", to: destination("report-subscription-detail", { recordId: operation.receipt.communications.id }) });
  else if (catalog && !empty && !unavailable) actions.push({ id: "save", label: "保存订阅草稿", kind: "save", emphasis: "primary", form, onSave: editor.submit, disabled });
  return <Form form={form} layout="vertical" initialValues={{ period: "monthly" }} {...editor.formProps}><CorePage actions={actions}>
    <PublishingFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
    <QueryState loading={enterprises.isPending || Boolean(id && query.isPending)} error={enterprises.error ?? query.error} onRetry={async () => { await enterprises.refetch({ throwOnError: true }); if (id) await query.refetch({ throwOnError: true }); }}>
      {unavailable || empty ? <Alert type="info" title={unavailable ? "原订阅企业已不在可选范围" : "当前没有可订阅报告的企业"} description="请核对任职企业及报告权限，已有订阅可返回列表查看。" /> :
      <FormSection title="本人报告范围"><Form.Item name="enterpriseId" label="报告所属企业" rules={[{ required: true }]}><Select showSearch optionFilterProp="label" placeholder="按企业名称查找" disabled={Boolean(id) || Boolean(only && enterpriseId === only)} options={(enterprises.data?.enterprises ?? []).map(row => ({ value: row.enterpriseId, label: row.label }))}
        onChange={() => form.setFieldsValue({ kind: undefined })} /></Form.Item>
        <Form.Item name="kind" label="报告类型" rules={[{ required: true }, {
          async validator(_, selected) {
            if (selected && !catalog?.some(row => row.enterpriseId === form.getFieldValue("enterpriseId") && row.kinds.some(value => value === selected)))
              throw new Error("请重新选择该企业可订阅的报告类型");
          }
        }]}><Select disabled={!enterpriseId} placeholder={enterpriseId ? "选择报告类型" : "请先选择企业"} options={(enterprises.data?.enterprises.find(row => row.enterpriseId === enterpriseId)?.kinds ?? []).map(kind => ({ value: kind, label: reportKinds[kind] }))} /></Form.Item>
        <Form.Item name="period" label="周期" rules={[{ required: true }]}><Select options={options(periods)} /></Form.Item>
        <Form.Item name="region" label="区域筛选" rules={[{ max: 160 }]}><Input maxLength={160} /></Form.Item>
        <RecordFacts items={[{ key: "window", label: "查询模板", value: "上一完整期间，以原计划时间作为数据截止" }, { key: "channel", label: "接收方式", value: "本人站内消息" },
          { key: "zone", label: "时区", value: "Asia/Shanghai" }]} />
      </FormSection>}
    </QueryState>
  </CorePage></Form>;
}
export function ReportSubscriptionDetailPage() {
  const { params, navigate } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-subscription", id], queryFn: async ({ signal }) => ReportSubscriptionPreview.parse(await request(`/report-subscriptions/${id}`, { signal })) });
  const value = query.error ? undefined : query.data?.subscription;
  const refresh = async () => { const result = await query.refetch({ throwOnError: true }); if (!operation.unknown) operation.prepareNext(); return result; };
  const disabled = !value || query.isFetching || Boolean(query.error) || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt);
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", label: "返回订阅", kind: "navigate", slot: "navigation", to: destination("report-subscriptions") },
    { id: "refresh", label: "刷新", kind: "command", intent: "refresh", execute: refresh }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  if (value) actions.push({ id: "edit", label: "调整订阅", kind: "navigate", permissions: permit("messages:manage"), disabled, to: destination("report-subscription-edit", { recordId: id }) },
    { id: "change", label: value.state === "active" ? "暂停订阅" : "确认订阅", kind: "command", permissions: permit("messages:manage"), disabled,
      confirmation: value.state === "active" ? "暂停后停止新增周期任务，原报告及消息仍保留。" : "确认按当前企业、报告类型、周期与筛选生成报告并投递到本人站内消息？",
      execute: () => operation.execute(`/report-subscriptions/${id}/actions`, { expectedRevision: value.revision, previewHash: query.data!.previewHash, action: value.state === "active" ? "pause" : "confirm" }) });
  return <RecordDetailLayout title="周期报告订阅" onBack={() => navigate("report-subscriptions")} header={<CorePage actions={actions}>{null}</CorePage>}>
    <PublishingFeedback operation={operation} /><QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{value && <RecordFacts items={[
      { key: "enterprise", label: "企业", value: value.criteria.enterpriseId }, { key: "kind", label: "报告", value: reportKinds[value.criteria.kind] },
      { key: "period", label: "周期", value: periods[value.criteria.period] }, { key: "query", label: "查询范围", value: "上一完整期间；数据截止固定为原计划时间" },
      { key: "filters", label: "筛选", value: reportScope(value) }, { key: "state", label: "状态", value: states[value.state] },
      { key: "channel", label: "渠道", value: "本人站内消息；短信、邮件和App推送未接入" }, { key: "operation", label: "原操作", value: value.operationId }
    ]} />}</QueryState>
  </RecordDetailLayout>;
}
