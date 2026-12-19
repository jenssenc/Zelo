/** 普通发布、审核、确认和撤回沿公共Form/详情/确认组件；关闭AI后同样可办理。 */
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { AppliedListSearch } from "../../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Bell, Send, Users } from "lucide-react";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { ActionButton, CardFacts, CardSection, DataTableText, DatePicker, FormSection, ListSection, Pagination, RecordDetailLayout, RecordFacts, Table, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../../list-ui";
import { EnterprisePage } from "../../../src/contracts";
import { NotificationDraft, NotificationPage, NotificationRecipient, NoticeCategoryCatalog, NoticeRecipientQuery, PreviewView, PublishingCatalog, assertNotificationReviewLifecycle, notificationControlOf, parseNotificationControl, parseNotificationPreviewView, parseNoticeRecipientPage, parseNotificationQuery, type NotificationControl } from "../../../src/communications/publishing/contracts";
import { at, destination, exclusionReasons, options, permit, PublishingFeedback, publishingStates, useNotificationReviewReturnForm, usePublishingDraftForm, usePublishingNavigation, usePublishingOperation } from "./shared";
import { NotificationPublicationOriginalReceipt } from "./receipt";
import { NotificationVersionHistory } from "./history";
import { NotificationControlFacts } from "./controls";
const notificationListSnapshot = (value: NotificationDraft) => ["draft", "pending_review", "returned", "deleted"].includes(value.state)
  ? value.prepared : value.state === "reviewed" ? value.review : value.publication?.review;
const publishingTone = (value: NotificationDraft["state"]) => value === "published" ? "success" : value === "returned" || value === "withdrawn" ? "error" : value === "pending_review" || value === "reviewed" || value === "draft" ? "warning" : "neutral";
const notificationSummaryText = (row: NotificationDraft) => {
  const body = notificationListSnapshot(row)?.source.text ?? row.selection.content?.text;
  if (body === undefined) return "原正文待核";
  const characters = [...body];
  return characters.length > 100 ? `${characters.slice(0, 100).join("")}…` : body;
};
export function NotificationListPage() {
  const { request, queryKey } = useCoreRequest(), { navigate } = usePublishingNavigation();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [search, setSearch] = useState(""), [state, setState] = useState<string>();
  const [from, setFrom] = useState<Dayjs>(), [until, setUntil] = useState<Dayjs>();
  const key = [...queryKey, "notification-pages", offset, limit, search, state, from?.toISOString(), until?.toISOString()];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const params = parseNotificationQuery({ offset, limit, search, state, from: from?.toISOString(), until: until?.toISOString() });
    const page = NotificationPage.parse(await request("/notification-pages", { params, signal }));
    page.rows.forEach(assertNotificationReviewLifecycle);
    return page;
  } });
  const cardView: ListCard<NotificationDraft> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => notificationListSnapshot(row)?.preview.title ?? row.selection.content?.title ?? row.selection.intent,
    subtitle: row => `${row.enterpriseId === null ? "公共范围" : "企业范围"} · 版本 ${row.revision}`,
    status: row => <StatusPill tone={publishingTone(row.state)}>{publishingStates[row.state]}</StatusPill>,
    body: row => {
      const preview = notificationListSnapshot(row);
      return (
        <CardStack>
          <CardMetaList>
            <CardMetaRow icon={Bell}>{notificationSummaryText(row)}</CardMetaRow>
            <CardMetaRow icon={Users} muted>{preview ? `受众 ${preview.recipients.length} 人` : "原受众待核"}</CardMetaRow>
            <CardMetaRow icon={Send} muted>{row.selection.channel === "in_app" ? "站内渠道" : "外部渠道未接入"}</CardMetaRow>
          </CardMetaList>
          <CardDividerRow label={row.publication ? "发布时间" : "更新时间"} value={row.publication ? shortAt(row.publication.publishedAt) : shortAt(row.updatedAt)} />
        </CardStack>
      );
    },
    details: row => {
      const preview = notificationListSnapshot(row);
      return (
        <CardSection title="通知详情概要">
          <CardFacts items={[
            { label: "通知编号", value: row.id },
            { label: "当前版本", value: `版本 ${row.revision}` },
            { label: "状态", value: publishingStates[row.state] },
            { label: "范围", value: row.enterpriseId === null ? "公共范围" : "企业范围" },
            { label: "受众人数", value: preview ? `${preview.recipients.length} 人` : "原受众待核" },
            { label: "渠道", value: row.selection.channel === "in_app" ? "站内" : "外部渠道未接入" },
            { label: "发布时间", value: row.publication ? shortAt(row.publication.publishedAt) : "尚未发布" },
            { label: "更新时间", value: shortAt(row.updatedAt) },
          ]} />
        </CardSection>
      );
    },
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("notification-detail", { recordId: row.id }))}>查看通知</NativeButton>
    ),
  };
  return <CorePage actions={[{ id: "create", label: "新建通知", kind: "navigate", emphasis: "primary", permissions: permit("notifications:manage"), to: destination("notification-create") },
    { id: "controls", label: "通知原状态", kind: "navigate", to: destination("notification-controls") }]}>
    <MultimodalList<NotificationDraft> query={query} queryKey={key} rowKey="id" caption="通知发布" cardView={cardView}
      pagination={{ offset, limit, onChange: (page, size) => { setOffset(page); setLimit(size); } }}
      controls={<><AppliedListSearch label="通知编号或标题" placeholder="通知编号或标题" value={search} onApply={value => { setSearch(value); setOffset(0); }} />
        <Select placeholder="全部状态" value={state} options={options(publishingStates)} allowClear onChange={value => { setState(value); setOffset(0); }} />
        <DatePicker showTime value={from} placeholder="更新起点" onChange={value => { setFrom(value ?? undefined); setOffset(0); }} />
        <DatePicker showTime value={until} placeholder="更新终点" onChange={value => { setUntil(value ?? undefined); setOffset(0); }} /></>}
      columns={[{ title: "通知", key: "notification", ...columnRole.primary(210), render: (_, row) => <DataTableText primary={notificationListSnapshot(row)?.preview.title ?? row.selection.content?.title ?? row.selection.intent} secondary={<><ShortCode value={row.id} /> · 版本 {row.revision}</>} /> },
        { title: "摘要", key: "summary", ...columnRole.text(200), render: (_, row) => notificationSummaryText(row) },
        { title: "状态", dataIndex: "state", ...columnRole.status(108), render: value => <StatusPill tone={publishingTone(value as NotificationDraft["state"])}>{publishingStates[value as NotificationDraft["state"]]}</StatusPill> },
        { title: "受众", key: "audience", ...columnRole.text(156), render: (_, row) => {
          const preview = notificationListSnapshot(row);
          const stage = row.state === "deleted" ? "原草稿预览" : row.state === "draft" ? "草稿预览" : row.state === "pending_review" ? "申请审核范围"
            : row.state === "returned" ? "退回时范围" : row.state === "reviewed" ? "审核预览" : "发布版受众";
          return <DataTableText primary={row.enterpriseId === null ? "公共范围" : "企业范围"} secondary={preview ? `${stage}：${preview.recipients.length} 人` : "原受众待核"} />;
        } },
        { title: "发布时间", key: "published", ...columnRole.dateTime(160), render: (_, row) => <DataTableText primary={row.publication ? <TabularText>{shortAt(row.publication.publishedAt)}</TabularText> : "尚未发布"} secondary={<TabularText>更新 {shortAt(row.updatedAt)}</TabularText>} /> },
        { title: "渠道", dataIndex: ["selection", "channel"], ...columnRole.compact(92), render: value => <StatusPill tone={value === "in_app" ? "info" : "neutral"}>{value === "in_app" ? "站内" : "未接入"}</StatusPill> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("notification-detail", { recordId: row.id })}>查看通知</RowAction></RowActions> }]} />
  </CorePage>;
}
type Values = { enterpriseId: string; sourceKey: string; recipientKeys: string[]; channel: string; intent: string; title?: string; text?: string;
  importance?: string; validFrom?: Dayjs; validUntil?: Dayjs | null; correction?: string; categoryId?: string };
const sourceKey = (value: { kind: string; id: string; revision: number }) => `${value.kind}:${value.id}:${value.revision}`;
const recipientChoiceKey = (value: NotificationRecipient) => JSON.stringify([value.userId, value.audience]);
const notificationRecipientKeys = (selection: NotificationDraft["selection"]) => selection.recipientIds.map(userId => {
  const recipient = selection.recipients?.find(row => row.userId === userId);
  return recipient ? recipientChoiceKey(recipient) : JSON.stringify([userId]);
});
/** 只转换原下拉选项与已存选择；单元素保留旧输入，不从候选页、旧预览或账号ID补收件身份。 */
function notificationRecipientInput(keys: readonly string[]): Pick<NotificationDraft["selection"], "recipientIds" | "recipients"> {
  const recipientIds: string[] = [], recipients: NotificationRecipient[] = [];
  for (const key of keys) {
    let parts: unknown;
    try { parts = JSON.parse(key); } catch { throw new Error("请重新选择接收对象及收件身份"); }
    if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2) throw new Error("请重新选择接收对象及收件身份");
    const userId = NotificationRecipient.shape.userId.parse(parts[0]); recipientIds.push(userId);
    if (parts.length === 2) recipients.push(NotificationRecipient.parse({ userId, audience: parts[1] }));
  }
  if (new Set(recipientIds).size !== recipientIds.length) throw new Error("同一账号只能选择一个收件身份");
  return { recipientIds, ...(recipients.length ? { recipients } : {}) };
}
const canReplaceDraft = (state: NotificationControl["state"] | undefined) => state === "draft" || state === "returned";
const hasCurrentPreview = (state: NotificationControl["state"] | undefined) => state === "draft" || state === "pending_review" || state === "reviewed";

/** 原状态只定位本修订。预览正文另由原服务按当前来源与接收范围重新授权。 */
function parseCurrentNotificationPreview(control: NotificationControl, input: unknown): PreviewView {
  const value = PreviewView.parse(input), preview = value.preview;
  if (!hasCurrentPreview(control.state) || value.lifecycle !== control.state || preview.draftId !== control.id
    || preview.enterpriseId !== control.enterpriseId || preview.revision !== control.revision
    || (control.state === "pending_review" && control.reviewRequest?.previewHash !== value.previewHash)
    || preview.recipientIds.length !== value.recipients.length || value.recipients.some((row, index) => row.userId !== preview.recipientIds[index]))
    throw new Error("当前审核预览与通知原状态不一致，请刷新通知并重新核对");
  return value;
}

export function NotificationEditorPage() {
  const { params, can } = usePublishingNavigation(), id = params.recordId;
  const { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id);
  const canCorrect = Boolean(id) && can("notifications:manage"), scope = JSON.stringify([...queryKey, id]);
  const [replacementScope, setReplacementScope] = useState<string>();
  const query = useQuery({ queryKey: [...queryKey, "notification", id], enabled: Boolean(id), queryFn: async ({ signal }) => {
    const value = NotificationDraft.parse(await request(`/notifications/${id}`, { signal }));
    if (value.id !== id) throw new Error("通知与当前编辑对象不一致");
    notificationControlOf(value);
    return value;
  } });
  const control = useQuery({ queryKey: [...queryKey, "notification-edit-control", id, query.errorUpdatedAt], enabled: canCorrect && Boolean(query.error), queryFn: async ({ signal }) => {
    const value = parseNotificationControl(await request(`/notification-controls/${id}`, { signal }));
    if (value.id !== id) throw new Error("通知原状态与当前编辑对象不一致");
    return value;
  } });
  const original = query.error ? undefined : query.data;
  const currentState = original?.state ?? (control.error ? undefined : control.data?.state);
  const controlRecord = original && canReplaceDraft(original.state) ? notificationControlOf(original) : !original && !control.error ? control.data : undefined;
  const replacementBasis = canCorrect && canReplaceDraft(controlRecord?.state) ? controlRecord : undefined;
  const beginReplacement = Boolean(query.error && !query.isFetching && !control.isFetching && replacementBasis);
  // 进入只用原状态补正的编辑器后，刷新即使恢复旧正文也不覆盖用户新填的材料。
  useLayoutEffect(() => { if (beginReplacement) setReplacementScope(scope); }, [beginReplacement, scope]);
  const replacement = beginReplacement || replacementScope === scope;
  const openedOriginal = !replacement && original?.state !== "deleted" ? original : undefined;
  const openedReplacement = replacement ? replacementBasis : undefined;
  const notices = id ? <>
    {openedReplacement ? <Alert type="warning" title={openedReplacement.state === "returned" ? "补正原退回稿" : "编辑原草稿"} description="请重新选择当前可读来源和接收对象，再保存新草稿。" />
      : <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
    {canCorrect && query.error && !openedReplacement && <QueryState loading={control.isPending || control.isFetching} error={control.error} onRetry={() => control.refetch({ throwOnError: true })}>{null}</QueryState>}
    {replacement && currentState && !canReplaceDraft(currentState) && <Alert type="warning" title="当前通知状态已变化" description="请返回通知详情读取当前版本。" />}
  </> : null;
  return <NotificationEditorForm key={JSON.stringify([scope, replacement])}
    id={id} original={openedOriginal} replacementBasis={openedReplacement} reading={query.isFetching || (replacement && !original && control.isFetching)}
    notices={notices} operation={operation} />;
}

function NotificationEditorForm({ id, original, replacementBasis, reading, notices, operation }: {
  id?: string; original?: NotificationDraft; replacementBasis?: NotificationControl; reading: boolean; notices: ReactNode;
  operation: ReturnType<typeof usePublishingOperation>;
}) {
  const { can } = usePublishingNavigation(), canReadEnterprises = can("enterprise:read"), canPublishPublic = can("notifications:public");
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [opened, setOpened] = useState<Pick<NotificationControl, "id" | "tenantId" | "enterpriseId" | "revision">>();
  const [recipientOffset, setRecipientOffset] = useState(0);
  const enterpriseId = Form.useWatch("enterpriseId", form), source = Form.useWatch("sourceKey", form), categoryId = Form.useWatch("categoryId", form);
  const selectedRecipientKeys: string[] = Form.useWatch("recipientKeys", form) ?? [];
  const specificNotice = source === "manual" && Boolean(categoryId), basis = replacementBasis ?? original, canEdit = !id || Boolean(basis);
  const sameOpening = Boolean(opened && basis && opened.id === basis.id && opened.tenantId === basis.tenantId
    && opened.enterpriseId === basis.enterpriseId && opened.revision === basis.revision);
  const enterprises = useQuery({ queryKey: [...queryKey, "publishing-enterprises"], enabled: canReadEnterprises,
    queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { params: { offset: 0, limit: 100 }, signal })) });
  const catalog = useQuery({ queryKey: [...queryKey, "notification-catalog", enterpriseId], enabled: canEdit && Boolean(enterpriseId),
    queryFn: async ({ signal }) => PublishingCatalog.parse(await request("/notification-catalog", { params: enterpriseId === "public" ? {} : { enterpriseId }, signal })) });
  const noticeCategories = useQuery({ queryKey: [...queryKey, "notification-categories", enterpriseId], enabled: canEdit && source === "manual" && Boolean(enterpriseId),
    queryFn: async ({ signal }) => {
      const value = NoticeCategoryCatalog.parse(await request("/notification-categories", { params: enterpriseId === "public" ? {} : { enterpriseId }, signal }));
      if (value.enterpriseId !== (enterpriseId === "public" ? null : enterpriseId)) throw new Error("公告分类与当前发布主体不一致");
      return value;
    } });
  const noticeRecipients = useQuery({ queryKey: [...queryKey, "notification-recipients", enterpriseId, categoryId, recipientOffset], enabled: canEdit && specificNotice && Boolean(enterpriseId),
    queryFn: async ({ signal }) => {
      const input = NoticeRecipientQuery.parse({ ...(enterpriseId === "public" ? {} : { enterpriseId }), categoryId, offset: recipientOffset, limit: 50 });
      return parseNoticeRecipientPage(await request("/notification-recipients", { params: input, signal }), input);
    } });
  useEffect(() => {
    const page = noticeRecipients.data;
    if (specificNotice && page && !noticeRecipients.error && page.categoryId === categoryId && page.enterpriseId === (enterpriseId === "public" ? null : enterpriseId)
      && page.offset === recipientOffset && recipientOffset > 0 && page.total <= recipientOffset) setRecipientOffset(0);
  }, [noticeRecipients.data, noticeRecipients.error, categoryId, enterpriseId, specificNotice, recipientOffset]);
  const disabled = operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt) || catalog.isFetching || !catalog.data || Boolean(catalog.error)
    || Boolean(id && (reading || !sameOpening));
  const noticeUnavailable = specificNotice && (noticeCategories.isFetching || !noticeCategories.data || Boolean(noticeCategories.error)
    || noticeRecipients.isFetching || !noticeRecipients.data || Boolean(noticeRecipients.error));
  const saveDisabled = disabled || noticeUnavailable;
  const enterpriseChoicesReady = canReadEnterprises && Boolean(enterprises.data) && !enterprises.isFetching && !enterprises.error;
  const subjectDisabled = Boolean(id) || operation.busy || operation.unknown || !operation.ready || Boolean(operation.receipt)
    || (!canPublishPublic && !enterpriseChoicesReady);
  const recipientChoices = specificNotice ? noticeRecipients.error || noticeRecipients.isFetching ? [] : noticeRecipients.data?.rows ?? [] : catalog.data?.recipients ?? [];
  const legacyRecipientChoices = (original?.selection.recipientIds ?? []).flatMap(userId => {
    const value = JSON.stringify([userId]);
    return selectedRecipientKeys.includes(value) ? [{ value, label: `${userId} · 原选项（未指定身份）` }] : [];
  });
  const editor = usePublishingDraftForm({ form, operation, permissions: permit("notifications:manage"), disabled: saveDisabled,
    receiptBasis: values => ({ action: "notification.saved", id, enterpriseId: values.enterpriseId === "public" ? null : values.enterpriseId,
      revision: (opened?.revision ?? 0) + 1 }),
    onSave: async values => {
      const subject = values.enterpriseId === "public" ? null : values.enterpriseId;
      if (id && (!sameOpening || !opened || subject !== opened.enterpriseId)) throw new Error("通知原主体或修订已变化，请重新读取");
      const selected = catalog.data?.sources.find(item => sourceKey(item.source) === values.sourceKey);
      if (values.sourceKey !== "manual" && !selected) throw new Error("请选择当前可读原对象");
      const kind = selected?.source.kind;
      const templateId = values.sourceKey === "manual" ? "multimodal.notice" : kind === "content" ? "multimodal.news" : kind === "report" ? "multimodal.report-ready" : "multimodal.business-update";
      if (!catalog.data?.templates.some(template => template.id === templateId)) throw new Error("该来源模板当前不可用");
      if (values.sourceKey === "manual" && values.categoryId && (noticeUnavailable || !noticeCategories.data?.categories.some(category => category.id === values.categoryId)))
        throw new Error("请重新读取当前公告分类与接收对象");
      return operation.execute("/notification-drafts", { draftId: id, expectedRevision: opened?.revision ?? 0, enterpriseId: subject,
        source: selected?.source ?? null, ...notificationRecipientInput(values.recipientKeys), channel: values.channel, templateId, intent: values.intent,
        content: values.sourceKey === "manual" ? { title: values.title, text: values.text, importance: values.importance, validFrom: values.validFrom?.toISOString(), validUntil: values.validUntil?.toISOString() ?? null,
          ...(values.categoryId ? { categoryId: values.categoryId } : {}) } : null,
        correction: values.correction?.trim() || null });
    } });
  useEffect(() => {
    if (!basis || sameOpening || reading || editor.dirty || operation.busy || operation.unknown || operation.receipt) return;
    const { id, tenantId, enterpriseId, revision } = basis;
    if (replacementBasis) form.setFieldsValue({ enterpriseId: enterpriseId ?? "public", sourceKey: undefined, recipientKeys: [] });
    else if (original) {
      const { source, content, channel, intent } = original.selection;
      form.setFieldsValue({ enterpriseId: enterpriseId ?? "public", sourceKey: source ? sourceKey(source) : "manual",
        recipientKeys: notificationRecipientKeys(original.selection), channel, intent, correction: undefined, categoryId: content?.categoryId,
        title: content?.title, text: content?.text, importance: content?.importance ?? "normal",
        validFrom: content ? dayjs(content.validFrom) : dayjs(), validUntil: content?.validUntil ? dayjs(content.validUntil) : null });
    }
    setOpened({ id, tenantId, enterpriseId, revision }); editor.markClean();
  }, [basis, original, replacementBasis, sameOpening, reading, editor.dirty, editor.markClean, operation.busy, operation.unknown, operation.receipt, form]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", label: "返回通知", kind: "navigate", slot: "navigation", to: destination(id ? "notification-detail" : "notification-publishing", id ? { recordId: id } : {}) }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "result", label: "查看通知", kind: "navigate", to: destination("notification-detail", { recordId: operation.receipt.communications.id }) });
  else actions.push({ id: "save", label: "保存草稿", kind: "save", emphasis: "primary", form, onSave: editor.submit, disabled: saveDisabled });
  return <Form form={form} layout="vertical" initialValues={{ sourceKey: id ? undefined : "manual", channel: "in_app", importance: "normal", validFrom: dayjs() }} {...editor.formProps}>
    <CorePage actions={actions}><PublishingFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty} busy={editor.busy || operation.busy} />
      {notices}
      {id && basis && opened && !sameOpening && editor.dirty && <Alert type="warning" title="通知已更新" description="请返回通知详情核对当前版本，再重新打开编辑。" />}
      {canEdit && (!id || opened) && <>
      <FormSection title="来源与范围"><Form.Item name="enterpriseId" label="发布主体" rules={[{ required: true }]}><Select disabled={subjectDisabled} loading={canReadEnterprises && enterprises.isFetching}
        options={[...(canPublishPublic ? [{ value: "public", label: "公共运营" }] : []), ...(enterpriseChoicesReady ? enterprises.data!.rows : []).map(row => ({ value: row.id, label: row.legalName }))]}
        onChange={() => { form.setFieldsValue({ sourceKey: "manual", categoryId: undefined, recipientKeys: [] }); setRecipientOffset(0); }} /></Form.Item>
        {canReadEnterprises && enterprises.error && <Alert type="error" title="企业目录读取失败"
          description={!id && canPublishPublic ? "企业发布主体暂不可选，可另选公共运营。" : "请重新读取企业目录。"}
          action={<ActionButton label="重新读取企业目录" successLabel="已读取企业目录" intent="refresh" pending={enterprises.isFetching}
            disabled={operation.busy || operation.unknown} onAction={() => enterprises.refetch({ throwOnError: true })} />} />}
        <QueryState loading={Boolean(enterpriseId) && catalog.isPending} error={catalog.error} onRetry={() => catalog.refetch({ throwOnError: true })}>
          <Form.Item name="sourceKey" label="通知来源" rules={[{ required: true }]}><Select disabled={!catalog.data || catalog.isFetching}
            options={[...(catalog.data?.templates.some(row => row.id === "multimodal.notice") ? [{ value: "manual", label: "人工公告" }] : []),
              ...(catalog.data?.sources ?? []).map(row => ({ value: sourceKey(row.source), label: row.label }))]}
            onChange={() => { form.setFieldsValue({ categoryId: undefined, recipientKeys: [] }); setRecipientOffset(0); }} /></Form.Item>
          <Form.Item name="recipientKeys" label="有限接收对象" rules={[{ required: true, type: "array", min: 1, max: 50 },
            { validator: async (_rule, keys: string[] | undefined) => { if (keys?.length) notificationRecipientInput(keys); } }]}><Select mode="multiple" disabled={saveDisabled}
            options={[...recipientChoices.map(row => ({ value: recipientChoiceKey(row), label: `${row.label} · ${row.audience === "client" ? "客户" : "后台成员"}` })), ...legacyRecipientChoices]} /></Form.Item>
          {specificNotice && <QueryState loading={noticeRecipients.isPending || noticeRecipients.isFetching} error={noticeRecipients.error} onRetry={() => noticeRecipients.refetch({ throwOnError: true })}>
            {noticeRecipients.data && <Pagination current={Math.floor(recipientOffset / 50) + 1} pageSize={50} total={noticeRecipients.data.total} showSizeChanger={false}
              disabled={disabled || noticeRecipients.isFetching} onChange={page => setRecipientOffset((page - 1) * 50)} />}
          </QueryState>}
        </QueryState>
        <Form.Item name="channel" label="渠道" rules={[{ required: true }]}><Select options={options({ in_app: "站内消息", email: "邮件（未接入）", sms: "短信（未接入）", push: "App推送（未接入）" })} /></Form.Item>
        <Form.Item name="intent" label="准备说明" rules={[{ required: true, max: 2000 }]}><Input.TextArea maxLength={2000} /></Form.Item>
      </FormSection>
      {source === "manual" && <FormSection title="公告内容"><Form.Item name="categoryId" label="公告分类"><Select allowClear placeholder="通用公告（全部分类订阅者）" disabled={disabled || noticeCategories.isFetching}
        options={noticeCategories.error ? [] : (noticeCategories.data?.categories ?? []).map(category => ({ value: category.id, label: category.label }))}
        onChange={() => { form.setFieldsValue({ recipientKeys: [] }); setRecipientOffset(0); }} /></Form.Item>
        <QueryState loading={noticeCategories.isPending && Boolean(enterpriseId)} error={noticeCategories.error} onRetry={() => noticeCategories.refetch({ throwOnError: true })}>{null}</QueryState>
        <Form.Item name="title" label="标题" rules={[{ required: true, max: 160 }]}><Input maxLength={160} /></Form.Item>
        <Form.Item name="text" label="正文" rules={[{ required: true, max: 5000 }]}><Input.TextArea maxLength={5000} /></Form.Item>
        <Form.Item name="importance" label="重要程度" rules={[{ required: true }]}><Select options={options({ normal: "普通", important: "重要" })} /></Form.Item>
        <Form.Item name="validFrom" label="有效开始时间" rules={[{ required: true }]}><DatePicker showTime /></Form.Item>
        <Form.Item name="validUntil" label="有效结束时间"><DatePicker showTime /></Form.Item></FormSection>}
      {basis?.publication && <FormSection title="发布更正"><Form.Item name="correction" label="本版更正说明" rules={[{ required: true, max: 1000 }]}><Input.TextArea maxLength={1000} /></Form.Item></FormSection>}
      </>}
    </CorePage>
  </Form>;
}
export function NotificationDetailPage() {
  const { params, navigate, can } = usePublishingNavigation(), id = params.recordId, { request, queryKey } = useCoreRequest(), operation = usePublishingOperation(id), [form] = Form.useForm<{ reason: string; reviewReason?: string }>();
  const returnReview = useNotificationReviewReturnForm(operation, form, id);
  const reviewReason = Form.useWatch("reviewReason", form);
  const [checkingPublication, setCheckingPublication] = useState(false), [checkingHistory, setCheckingHistory] = useState(false);
  const query = useQuery({ queryKey: [...queryKey, "notification", id], queryFn: async ({ signal }) => {
    const value = NotificationDraft.parse(await request(`/notifications/${id}`, { signal }));
    if (value.id !== id) throw new Error("通知与当前详情对象不一致");
    notificationControlOf(value);
    return value;
  } });
  const control = useQuery({ queryKey: [...queryKey, "notification-control", id, query.errorUpdatedAt], enabled: Boolean(query.error), queryFn: async ({ signal }) => {
    const value = parseNotificationControl(await request(`/notification-controls/${id}`, { signal }));
    if (value.id !== id) throw new Error("通知原状态与当前对象不一致");
    return value;
  } });
  const value = query.error ? undefined : query.data;
  const current = value ? notificationControlOf(value) : query.error && !control.error && !control.isFetching ? control.data : undefined;
  const receiptBasis = value ?? current;
  const reviewable = hasCurrentPreview(current?.state) || value?.state === "returned";
  const preview = useQuery({ queryKey: [...queryKey, "notification-preview", id, current?.enterpriseId, current?.revision, current?.state,
    value ? "full" : "current", value ? query.dataUpdatedAt : control.dataUpdatedAt, value?.prepared?.previewHash ?? current?.reviewRequest?.previewHash, value?.review?.previewHash],
    enabled: reviewable && !query.isFetching, queryFn: async ({ signal }) => {
      if (!current || !reviewable || query.isFetching) throw new Error("尚未取得当前可核对的通知状态");
      const input = await request(`/notifications/${id}/preview`, { signal });
      return value ? parseNotificationPreviewView(value, input) : parseCurrentNotificationPreview(current, input);
  } });
  const published = !reviewable ? value?.publication?.review : undefined;
  const displayed = query.isFetching ? undefined : reviewable ? (preview.error || preview.isFetching ? undefined : preview.data) : published ? PreviewView.parse({
    lifecycle: "reviewed", preview: published.preview, previewHash: published.previewHash, recipients: published.recipients, excludedRecipients: published.excludedRecipients, topic: published.source.topic,
    category: published.source.category, importance: published.source.importance, validFrom: published.source.validFrom, validUntil: published.source.validUntil
  }) : undefined;
  const ready = !query.isFetching && Boolean(value || current) && !(query.error && control.isFetching)
    && !checkingPublication && !checkingHistory && !operation.busy && !operation.unknown && operation.ready && !operation.receipt;
  const refresh = async () => {
    const result = await (query.error ? control.refetch({ throwOnError: true }) : query.refetch({ throwOnError: true }));
    if (!result.data) throw new Error("尚未取得原通知状态");
    if (operation.ready && !operation.unknown && !operation.busy) operation.prepareNext();
    return result;
  };
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", label: "返回通知", kind: "navigate", slot: "navigation", to: destination("notification-publishing") },
    { id: "controls", label: "通知原状态", kind: "navigate", disabled: operation.busy, to: destination("notification-controls") },
    { id: "refresh", label: "刷新", kind: "command", intent: "refresh", disabled: checkingPublication || checkingHistory || query.isFetching || Boolean(query.error && control.isFetching) || operation.busy, execute: refresh }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原提交", kind: "command", disabled: checkingPublication || checkingHistory || query.isFetching || Boolean(query.error && control.isFetching) || operation.busy, execute: operation.reconcile });
  const editTarget = value ?? (canReplaceDraft(current?.state) ? current : undefined);
  if (editTarget && editTarget.state !== "deleted") actions.push({ id: "edit", label: editTarget.state === "returned" ? "补正草稿" : editTarget.publication ? "准备更正" : "编辑草稿", kind: "navigate", disabled: !ready, permissions: permit("notifications:manage"), to: destination("notification-edit", { recordId: id }) });
  if (current && reviewable && displayed) {
    const p = displayed;
    if (current.state === "draft") actions.push({ id: "submit-review", label: "提交审核", kind: "command", permissions: permit("notifications:manage"), disabled: !ready,
      confirmation: "将当前固定正文、来源和有限范围提交审核？提交不表示审核通过或已投递。", execute: () => operation.execute(`/notifications/${id}/submit-review`, { expectedRevision: current.revision, previewHash: p.previewHash }) });
    else if (current.state === "pending_review") actions.push({ id: "review", label: "确认审核预览", kind: "command", permissions: permit("notifications:publish"), disabled: !ready || Boolean(reviewReason?.trim()),
      confirmation: "确认该申请的当前来源、版本、受众、类别及渠道？通过后进入待发布，仍须明确确认投递。", execute: () => operation.execute(`/notifications/${id}/review`, { expectedRevision: current.revision, previewHash: p.previewHash }) });
    else if (current.state === "reviewed") actions.push({ id: "send", label: "确认站内投递", kind: "command", emphasis: "primary", permissions: permit("notifications:publish"), disabled: !ready || p.preview.channelStatus !== "available",
      confirmation: `将当前审核版本投递给 ${p.recipients.length} 位接收人？`, execute: () => operation.execute("/notifications/send", { draftId: id, enterpriseId: current.enterpriseId, expectedRevision: current.revision, previewHash: p.previewHash }) });
  }
  if (current?.state === "pending_review" && current.reviewRequest) {
    const pending = current;
    actions.push({ id: "return-review", label: "退回补正", kind: "command", permissions: permit("notifications:publish"), disabled: !ready || preview.isFetching,
      confirmation: "退回这份原审核申请并保存理由？不投递通知，原申请和已有业务记录保留。", execute: () => returnReview(pending) });
  }
  if (current && current.state !== "deleted" && (current.publication?.state === "published" || !current.publication)) actions.push({ id: "withdraw", label: current.publication ? "撤回通知" : "删除草稿", kind: "command", confirmTone: "danger", permissions: permit("notifications:publish"), disabled: !ready,
    confirmation: current.publication ? "撤回后旧消息仅显示撤回状态，原投递和审核记录仍保留。" : "删除未投递草稿？原办理记录仍保留。", execute: async () => { const values = await form.validateFields(["reason"]); return operation.execute(`/notifications/${id}/withdraw`, { expectedRevision: current.revision, action: current.publication ? "withdraw" : "delete_draft", reason: values.reason }); } });
  return <RecordDetailLayout title={value?.review?.preview.title ?? value?.prepared?.preview.title ?? value?.selection.content?.title ?? "通知详情"} status={value ? <StatusPill tone={publishingTone(value.state)}>{publishingStates[value.state]}</StatusPill> : undefined} onBack={() => navigate("notification-publishing")} header={<CorePage actions={actions}>{null}</CorePage>}>
    <UnsavedChangesGuard dirty={Boolean(reviewReason?.trim())} busy={operation.busy} /><PublishingFeedback operation={operation} /><QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordFacts items={[
      { key: "state", label: "状态", value: <StatusPill tone={publishingTone(value.state)}>{publishingStates[value.state]}</StatusPill> }, { key: "revision", label: "当前版本", value: `v${value.revision}` },
      { key: "published", label: "发布时间", value: at(value.publication?.publishedAt ?? null) }, { key: "correction", label: "更正说明", value: value.correction ?? "无" },
      { key: "withdrawn", label: "撤回依据", value: value.publication?.reason ?? "无" },
      { key: "review-request", label: "原审核申请", value: value.reviewRequest ? `${value.reviewRequest.operationId} · 版本 ${value.reviewRequest.revision}` : "尚无独立申请" },
      { key: "review-request-time", label: "申请时间", value: at(value.reviewRequest?.requestedAt ?? null) },
      { key: "review-return", label: "退回意见", value: value.reviewReturn?.reason ?? "无" }
    ]} />}</QueryState>
    {query.error && <QueryState loading={control.isPending || control.isFetching} error={control.error} onRetry={() => control.refetch({ throwOnError: true })}>
      {current && <><Alert type="warning" title="完整通知记录当前不可读" description={reviewable
        ? "可单独核对当前版本的审核预览。历史正文仍按原来源权限读取。"
        : "可核对原状态。退回、撤回或删除仍须当前发布权限。"} />
        <NotificationControlFacts control={current} /></>}
    </QueryState>}
    {receiptBasis?.publication && <NotificationPublicationOriginalReceipt notification={receiptBasis}
      disabled={query.isFetching || checkingHistory || operation.busy || operation.unknown} onBusyChange={setCheckingPublication} />}
    {(reviewable || displayed) && <QueryState loading={Boolean(reviewable && (preview.isPending || preview.isFetching || query.isFetching))} error={reviewable ? preview.error : undefined} onRetry={() => preview.refetch({ throwOnError: true })}>{displayed && <ListSection title={value?.state === "returned" ? "退回时审核材料" : reviewable ? "审核预览" : "原投递版本"}>
      <RecordFacts items={[{ key: "title", label: "标题", value: displayed.preview.title }, { key: "body", label: "正文", value: displayed.preview.text },
        { key: "template", label: "模板", value: `${displayed.preview.templateId} · ${displayed.preview.templateRevision}` },
        { key: "category", label: "类别", value: displayed.category }, { key: "importance", label: "重要程度", value: displayed.importance === "important" ? "重要" : "普通" },
        { key: "channel", label: "渠道", value: displayed.preview.channelStatus === "available" ? "站内" : "外部渠道未接入" },
        { key: "audience", label: "接收范围", value: `${displayed.recipients.length} 位接收，${displayed.excludedRecipients.length} 位排除` },
        { key: "valid", label: "有效期", value: `${at(displayed.validFrom)} 至 ${at(displayed.validUntil)}` }, { key: "hash", label: "审核摘要", value: displayed.previewHash }]} />
      <Table rowKey={row => `${row.audience}:${row.userId}`} dataSource={displayed.recipients} pagination={false} columns={[
        { title: "接收对象", dataIndex: "userId", ...columnRole.primary(220), render: value => <ShortCode value={value} /> },
        { title: "身份", dataIndex: "audience", ...columnRole.status(108), render: value => <StatusPill tone={value === "client" ? "info" : "neutral"}>{value === "client" ? "客户" : "后台成员"}</StatusPill> }]} />
      {displayed.excludedRecipients.length > 0 && <Table rowKey="userId" dataSource={displayed.excludedRecipients} pagination={false} columns={[
        { title: "排除对象", dataIndex: "userId", ...columnRole.code(180), render: value => <ShortCode value={value} /> },
        { title: "原因", key: "reason", ...columnRole.primary(220), render: (_, row) => exclusionReasons[row.reason] }]} />}
    </ListSection>}</QueryState>}
    {value && <NotificationVersionHistory key={`${value.id}:${value.revision}`} notification={value}
      disabled={query.isFetching || checkingPublication || operation.busy || operation.unknown} onBusyChange={setCheckingHistory} />}
    {current && current.state !== "deleted" && <Form form={form} layout="vertical">
      {current.state === "pending_review" && current.reviewRequest && can("notifications:publish") && <Form.Item name="reviewReason" label="退回意见" rules={[{ required: true, whitespace: true, max: 1000 }]}>
        <Input.TextArea maxLength={1000} disabled={!ready} />
      </Form.Item>}
      <Form.Item name="reason" label="撤回或删除依据" rules={[{ required: true, max: 1000 }]}><Input.TextArea maxLength={1000} disabled={!ready} /></Form.Item>
    </Form>}
  </RecordDetailLayout>;
}
