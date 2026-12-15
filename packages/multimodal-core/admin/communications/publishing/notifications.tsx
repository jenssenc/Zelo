/** 普通发布、审核、确认和撤回沿公共Form/详情/确认组件；关闭AI后同样可办理。 */
import { useEffect, useRef, useState } from "react";
import { AppliedListSearch } from "../../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Bell, Send, Users } from "lucide-react";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardFacts, CardSection, DataTableText, DatePicker, FormSection, ListSection, RecordDetailLayout, RecordFacts, Table, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../../list-ui";
import { EnterprisePage } from "../../../src/contracts";
import { NotificationDraft, NotificationPage, PreviewView, PublishingCatalog } from "../../../src/communications/publishing/contracts";
import { at, destination, options, permit, PublishingFeedback, publishingStates, usePublishingNavigation, usePublishingOperation } from "./shared";
const publishingTone = (value: NotificationDraft["state"]) => value === "published" ? "success" : value === "withdrawn" ? "error" : value === "reviewed" || value === "draft" ? "warning" : "neutral";
export function NotificationListPage() {
  const { request, queryKey } = useCoreRequest(), { navigate } = usePublishingNavigation();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [search, setSearch] = useState(""), [state, setState] = useState<string>();
  const key = [...queryKey, "notification-pages", offset, limit, search, state];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => NotificationPage.parse(await request("/notification-pages", { params: { offset, limit, search, state }, signal })) });
  const cardView: ListCard<NotificationDraft> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.review?.preview.title ?? row.prepared?.preview.title ?? row.selection.content?.title ?? row.selection.intent,
    subtitle: row => `${row.enterpriseId === null ? "公共范围" : "企业范围"} · 版本 ${row.revision}`,
    status: row => <StatusPill tone={publishingTone(row.state)}>{publishingStates[row.state]}</StatusPill>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={Bell}>{row.selection.content?.text ?? row.selection.intent}</CardMetaRow>
          <CardMetaRow icon={Users} muted>指定接收 {row.selection.recipientIds.length} 人</CardMetaRow>
          <CardMetaRow icon={Send} muted>{row.selection.channel === "in_app" ? "站内渠道" : "外部渠道未接入"}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="更新时间" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="通知详情概要">
        <CardFacts items={[
          { label: "通知编号", value: row.id },
          { label: "当前版本", value: `版本 ${row.revision}` },
          { label: "状态", value: publishingStates[row.state] },
          { label: "范围", value: row.enterpriseId === null ? "公共范围" : "企业范围" },
          { label: "指定接收人数", value: `${row.selection.recipientIds.length} 人` },
          { label: "渠道", value: row.selection.channel === "in_app" ? "站内" : "外部渠道未接入" },
          { label: "发布时间", value: row.publication ? shortAt(row.publication.publishedAt) : "尚未发布" },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("notification-detail", { recordId: row.id }))}>查看通知</NativeButton>
    ),
  };
  return <CorePage actions={[{ id: "create", label: "新建通知", kind: "navigate", emphasis: "primary", permissions: permit("notifications:manage"), to: destination("notification-create") }]}>
    <MultimodalList<NotificationDraft> query={query} queryKey={key} rowKey="id" caption="通知发布" cardView={cardView}
      pagination={{ offset, limit, onChange: (page, size) => { setOffset(page); setLimit(size); } }}
      controls={<><AppliedListSearch label="搜索通知标题" placeholder="搜索通知标题" value={search} onApply={value => { setSearch(value); setOffset(0); }} />
        <Select placeholder="全部状态" value={state} options={options(publishingStates)} allowClear onChange={value => { setState(value); setOffset(0); }} /></>}
      columns={[{ title: "通知", key: "notification", ...columnRole.primary(220), render: (_, row) => <DataTableText primary={row.review?.preview.title ?? row.prepared?.preview.title ?? row.selection.content?.title ?? row.selection.intent} secondary={<><ShortCode value={row.id} /> · 版本 {row.revision}</>} /> },
        { title: "范围", key: "scope", ...columnRole.compact(96), render: (_, row) => row.enterpriseId === null ? "公共范围" : "企业范围" },
        { title: "指定接收人数", key: "count", ...columnRole.compact(112), render: (_, row) => <TabularText>{row.selection.recipientIds.length} 人</TabularText> },
        { title: "渠道", dataIndex: ["selection", "channel"], ...columnRole.compact(92), render: value => <StatusPill tone={value === "in_app" ? "info" : "neutral"}>{value === "in_app" ? "站内" : "未接入"}</StatusPill> },
        { title: "状态", dataIndex: "state", ...columnRole.status(108), render: value => <StatusPill tone={publishingTone(value as NotificationDraft["state"])}>{publishingStates[value as NotificationDraft["state"]]}</StatusPill> },
        { title: "更新时间", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("notification-detail", { recordId: row.id })}>查看通知</RowAction></RowActions> }]} />
  </CorePage>;
}
type Values = { enterpriseId: string; sourceKey: string; recipientIds: string[]; channel: string; intent: string; title?: string; text?: string;
  importance?: string; validFrom?: Dayjs; validUntil?: Dayjs | null; correction?: string };
const sourceKey = (value: { kind: string; id: string; revision: number }) => `${value.kind}:${value.id}:${value.revision}`;
export function NotificationEditorPage() {
  const { params, can } = usePublishingNavigation(), id = params.recordId;
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = usePublishingOperation(id);
  const opened = useRef<NotificationDraft | undefined>(undefined);
  const enterpriseId = Form.useWatch("enterpriseId", form), source = Form.useWatch("sourceKey", form);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "notification", id], enabled: Boolean(id), queryFn: async ({ signal }) => NotificationDraft.parse(await request(`/notifications/${id}`, { signal })) });
  const enterprises = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "publishing-enterprises"], queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { params: { offset: 0, limit: 100 }, signal })) });
  const catalog = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "notification-catalog", enterpriseId], enabled: Boolean(enterpriseId),
    queryFn: async ({ signal }) => PublishingCatalog.parse(await request("/notification-catalog", { params: enterpriseId === "public" ? {} : { enterpriseId }, signal })) });
  useEffect(() => {
    const value = query.data; if (!value || editor.dirty || operation.busy || operation.unknown) return; opened.current = value;
    form.setFieldsValue({ enterpriseId: value.enterpriseId ?? "public", sourceKey: value.selection.source ? sourceKey(value.selection.source) : "manual",
      recipientIds: value.selection.recipientIds, channel: value.selection.channel, intent: value.selection.intent, correction: undefined,
      ...(value.selection.content ? { ...value.selection.content, validFrom: dayjs(value.selection.content.validFrom), validUntil: value.selection.content.validUntil ? dayjs(value.selection.content.validUntil) : null } : {}) });
  }, [query.data, form]);
  const disabled = operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || catalog.isFetching || !catalog.data || Boolean(catalog.error)
    || Boolean(id && (!query.data || query.isFetching || query.error));
  const editor = useCoreForm({ form, permissions: permit("notifications:manage"), disabled,
    onSave: async values => {
      const selected = catalog.data?.sources.find(item => sourceKey(item.source) === values.sourceKey);
      if (values.sourceKey !== "manual" && !selected) throw new Error("请选择当前可读原对象");
      const kind = selected?.source.kind;
      const templateId = values.sourceKey === "manual" ? "multimodal.notice" : kind === "content" ? "multimodal.news" : kind === "report" ? "multimodal.report-ready" : "multimodal.business-update";
      if (!catalog.data?.templates.some(template => template.id === templateId)) throw new Error("该来源模板当前不可用");
      return operation.execute("/notification-drafts", { draftId: id, expectedRevision: opened.current?.revision ?? 0, enterpriseId: values.enterpriseId === "public" ? null : values.enterpriseId,
        source: selected?.source ?? null, recipientIds: values.recipientIds, channel: values.channel, templateId, intent: values.intent,
        content: values.sourceKey === "manual" ? { title: values.title, text: values.text, importance: values.importance, validFrom: values.validFrom?.toISOString(), validUntil: values.validUntil?.toISOString() ?? null } : null,
        correction: values.correction?.trim() || null });
    } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", label: "返回通知", kind: "navigate", slot: "navigation", to: destination(id ? "notification-detail" : "notification-publishing", id ? { recordId: id } : {}) }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "result", label: "查看通知", kind: "navigate", to: destination("notification-detail", { recordId: operation.receipt.communications.id }) });
  else actions.push({ id: "save", label: "保存草稿", kind: "save", emphasis: "primary", form, onSave: editor.submit, disabled });
  return <Form form={form} layout="vertical" initialValues={{ sourceKey: "manual", channel: "in_app", importance: "normal", validFrom: dayjs() }} {...editor.formProps}>
    <CorePage actions={actions}><PublishingFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
      {id && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      <FormSection title="来源与范围"><Form.Item name="enterpriseId" label="发布主体" rules={[{ required: true }]}><Select disabled={Boolean(id) || enterprises.isFetching || Boolean(enterprises.error)}
        options={[...(can("notifications:public") ? [{ value: "public", label: "公共运营" }] : []), ...(enterprises.data?.rows ?? []).map(row => ({ value: row.id, label: row.legalName }))]}
        onChange={() => form.setFieldsValue({ sourceKey: "manual", recipientIds: [] })} /></Form.Item>
        {enterprises.error && <Alert type="error" title="发布主体读取失败" />}
        <QueryState loading={Boolean(enterpriseId) && catalog.isPending} error={catalog.error} onRetry={() => catalog.refetch({ throwOnError: true })}>
          <Form.Item name="sourceKey" label="通知来源" rules={[{ required: true }]}><Select disabled={!catalog.data || catalog.isFetching}
            options={[...(catalog.data?.templates.some(row => row.id === "multimodal.notice") ? [{ value: "manual", label: "人工公告" }] : []),
              ...(catalog.data?.sources ?? []).map(row => ({ value: sourceKey(row.source), label: row.label }))]} /></Form.Item>
          <Form.Item name="recipientIds" label="有限接收对象" rules={[{ required: true, type: "array", min: 1, max: 50 }]}><Select mode="multiple" disabled={!catalog.data || catalog.isFetching}
            options={(catalog.data?.recipients ?? []).map(row => ({ value: row.userId, label: `${row.label} · ${row.audience === "client" ? "客户" : "后台成员"}` }))} /></Form.Item>
        </QueryState>
        <Form.Item name="channel" label="渠道" rules={[{ required: true }]}><Select options={options({ in_app: "站内消息", email: "邮件（未接入）", sms: "短信（未接入）", push: "App推送（未接入）" })} /></Form.Item>
        <Form.Item name="intent" label="准备说明" rules={[{ required: true, max: 2000 }]}><Input.TextArea maxLength={2000} /></Form.Item>
      </FormSection>
      {source === "manual" && <FormSection title="公告内容"><Form.Item name="title" label="标题" rules={[{ required: true, max: 160 }]}><Input maxLength={160} /></Form.Item>
        <Form.Item name="text" label="正文" rules={[{ required: true, max: 5000 }]}><Input.TextArea maxLength={5000} /></Form.Item>
        <Form.Item name="importance" label="重要程度" rules={[{ required: true }]}><Select options={options({ normal: "普通", important: "重要" })} /></Form.Item>
        <Form.Item name="validFrom" label="有效开始时间" rules={[{ required: true }]}><DatePicker showTime /></Form.Item>
        <Form.Item name="validUntil" label="有效结束时间"><DatePicker showTime /></Form.Item></FormSection>}
      {query.data?.publication && <FormSection title="发布更正"><Form.Item name="correction" label="本版更正说明" rules={[{ required: true, max: 1000 }]}><Input.TextArea maxLength={1000} /></Form.Item></FormSection>}
    </CorePage>
  </Form>;
}
export function NotificationDetailPage() {
  const { params, navigate } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id), [form] = Form.useForm<{ reason: string }>();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "notification", id], queryFn: async ({ signal }) => NotificationDraft.parse(await request(`/notifications/${id}`, { signal })) });
  const value = query.error ? undefined : query.data, reviewable = value && ["draft", "reviewed"].includes(value.state);
  const preview = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "notification-preview", id, value?.revision], enabled: Boolean(reviewable), queryFn: async ({ signal }) => PreviewView.parse(await request(`/notifications/${id}/preview`, { signal })) });
  const published = !reviewable ? value?.publication?.review : undefined;
  const displayed = reviewable ? (preview.error ? undefined : preview.data) : published ? PreviewView.parse({
    lifecycle: "reviewed", preview: published.preview, previewHash: published.previewHash, recipients: published.recipients, topic: published.source.topic,
    category: published.source.category, importance: published.source.importance, validFrom: published.source.validFrom, validUntil: published.source.validUntil
  }) : undefined;
  const ready = !query.isFetching && !query.error && !operation.busy && !operation.unknown && operation.ready && !operation.receipt;
  const refresh = async () => { await query.refetch({ throwOnError: true }); if (!operation.unknown) operation.prepareNext(); };
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", label: "返回通知", kind: "navigate", slot: "navigation", to: destination("notification-publishing") },
    { id: "refresh", label: "刷新", kind: "command", intent: "refresh", execute: refresh }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  if (value && value.state !== "deleted") actions.push({ id: "edit", label: value.publication ? "准备更正" : "编辑草稿", kind: "navigate", disabled: !ready, permissions: permit("notifications:manage"), to: destination("notification-edit", { recordId: id }) });
  if (reviewable && preview.data && !preview.error) {
    const p = preview.data;
    if (value.state === "draft") actions.push({ id: "review", label: "确认审核预览", kind: "command", permissions: permit("notifications:publish"), disabled: !ready || preview.isFetching,
      confirmation: "确认当前来源、版本、受众、类别及渠道？审核后仍需明确确认投递。", execute: () => operation.execute(`/notifications/${id}/review`, { expectedRevision: value.revision, previewHash: p.previewHash }) });
    else actions.push({ id: "send", label: "确认站内投递", kind: "command", emphasis: "primary", permissions: permit("notifications:publish"), disabled: !ready || preview.isFetching || p.preview.channelStatus !== "available",
      confirmation: `将当前审核版本投递给 ${p.recipients.length} 位接收人？`, execute: () => operation.execute("/notifications/send", { draftId: id, enterpriseId: value.enterpriseId, expectedRevision: value.revision, previewHash: p.previewHash }) });
  }
  if (value && value.state !== "deleted" && (value.publication?.state === "published" || !value.publication)) actions.push({ id: "withdraw", label: value.publication ? "撤回通知" : "删除草稿", kind: "command", confirmTone: "danger", permissions: permit("notifications:publish"), disabled: !ready,
    confirmation: value.publication ? "撤回后旧消息仅显示撤回状态，原投递和审核记录仍保留。" : "删除未投递草稿？原办理记录仍保留。", execute: async () => { const values = await form.validateFields(); return operation.execute(`/notifications/${id}/withdraw`, { expectedRevision: value.revision, action: value.publication ? "withdraw" : "delete_draft", reason: values.reason }); } });
  return <RecordDetailLayout title={value?.review?.preview.title ?? value?.prepared?.preview.title ?? value?.selection.content?.title ?? "通知详情"} status={value ? <StatusPill tone={publishingTone(value.state)}>{publishingStates[value.state]}</StatusPill> : undefined} onBack={() => navigate("notification-publishing")} header={<CorePage actions={actions}>{null}</CorePage>}>
    <PublishingFeedback operation={operation} /><QueryState loading={query.isPending} error={query.error} onRetry={refresh}>{value && <RecordFacts items={[
      { key: "state", label: "状态", value: <StatusPill tone={publishingTone(value.state)}>{publishingStates[value.state]}</StatusPill> }, { key: "revision", label: "当前版本", value: `v${value.revision}` },
      { key: "published", label: "发布时间", value: at(value.publication?.publishedAt ?? null) }, { key: "correction", label: "更正说明", value: value.correction ?? "无" },
      { key: "operation", label: "原投递操作", value: value.publication?.operationId ?? "尚未投递" },
      { key: "withdrawn", label: "撤回依据", value: value.publication?.reason ?? "无" }
    ]} />}</QueryState>
    {(reviewable || displayed) && <QueryState loading={Boolean(reviewable && preview.isPending)} error={reviewable ? preview.error : undefined} onRetry={() => preview.refetch({ throwOnError: true })}>{displayed && <ListSection title={reviewable ? "审核预览" : "原投递版本"}>
      <RecordFacts items={[{ key: "title", label: "标题", value: displayed.preview.title }, { key: "body", label: "正文", value: displayed.preview.text },
        { key: "template", label: "模板", value: `${displayed.preview.templateId} · ${displayed.preview.templateRevision}` },
        { key: "category", label: "类别", value: displayed.category }, { key: "importance", label: "重要程度", value: displayed.importance === "important" ? "重要" : "普通" },
        { key: "channel", label: "渠道", value: displayed.preview.channelStatus === "available" ? "站内" : "外部渠道未接入" },
        { key: "valid", label: "有效期", value: `${at(displayed.validFrom)} 至 ${at(displayed.validUntil)}` }, { key: "hash", label: "审核摘要", value: displayed.previewHash }]} />
      <Table rowKey={row => `${row.audience}:${row.userId}`} dataSource={displayed.recipients} pagination={false} columns={[
        { title: "接收对象", dataIndex: "userId", ...columnRole.primary(220), render: value => <ShortCode value={value} /> },
        { title: "身份", dataIndex: "audience", ...columnRole.status(108), render: value => <StatusPill tone={value === "client" ? "info" : "neutral"}>{value === "client" ? "客户" : "后台成员"}</StatusPill> }]} />
    </ListSection>}</QueryState>}
    {value && value.state !== "deleted" && <Form form={form} layout="vertical"><Form.Item name="reason" label="撤回或删除依据" rules={[{ required: true, max: 1000 }]}><Input.TextArea maxLength={1000} /></Form.Item></Form>}
  </RecordDetailLayout>;
}
