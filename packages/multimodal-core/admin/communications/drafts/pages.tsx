/** 原客服工单下的普通草稿编辑与确认入口，复用公共表单、缓存、导航和唯一原操作恢复。 */
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest,
  type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DataTableText, FormSection, ListSection, RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { columnRole, MultimodalList, RowAction, RowActions, shortAt, StatusPill, TabularText } from "../../list-ui";
import { SupportReplyDraft, SupportReplyDraftContext, SupportReplyDraftDetail, SupportReplyDraftPage } from "../../../src/communications/support-drafts/contracts";
import { at, destination, DraftOperationFeedback, options, permit, supportStates, useCommunicationNavigation,
  useSupportReplyDraftOperation, useSupportReplySendOperation } from "./shared";
import type { z } from "zod";
const visibility = { shared: "对客答复", internal: "内部意见" };
export function SupportReplyDraftListPage() {
  const { params, navigate } = useCommunicationNavigation(), { request, queryKey } = useCoreRequest(), caseId = params.caseId;
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), [state, setState] = useState<string>();
  const context = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "support-draft-context", caseId], queryFn: async ({ signal }) => SupportReplyDraftContext.parse(await request(`/support/${caseId}/reply-draft-context`, { signal })) });
  const key = [...queryKey, "support-reply-drafts", caseId, offset, limit, state];
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: key, queryFn: async ({ signal }) => SupportReplyDraftPage.parse(await request(`/support/${caseId}/reply-drafts`, { params: { offset, limit, state }, signal })) });
  return <CorePage actions={[{ id: "back", label: "返回原工单", kind: "navigate", slot: "navigation", to: destination("support-detail", { recordId: caseId }) },
    { id: "new", label: "新建答复草稿", kind: "navigate", emphasis: "primary", permissions: permit("support:manage"),
      disabled: !context.data?.canEdit || Boolean(context.error) || context.isFetching, to: destination("support-reply-draft-create", { caseId }) }]}>
    <QueryState loading={context.isPending} error={context.error} onRetry={() => context.refetch({ throwOnError: true })}>
      {context.data && !context.error && <>
        <RecordFacts items={[{ key: "case", label: "原工单", value: context.data.value.title },
          { key: "state", label: "工单状态", value: supportStates[context.data.value.state] }]} />
        {!context.data.canEdit && <Alert type="info" title={context.data.value.state === "closed" ? "工单已关闭，草稿仅供查阅" : "当前账号仅可查看答复草稿"}
          description={context.data.value.state === "closed" ? undefined : "请由工单责任方起草答复。需要转交时，请返回原工单办理。"} />}
      </>}
    </QueryState>
    <MultimodalList<SupportReplyDraft> query={query} queryKey={key} rowKey="id" caption="客服答复草稿" pagination={{ offset, limit, onChange: (page, size) => { setOffset(page); setLimit(size); } }}
      controls={<Select value={state} allowClear placeholder="全部状态" options={options({ draft: "未发送", sent: "已记录原答复" })} onChange={value => { setState(value); setOffset(0); }} />}
      columns={[{ title: "答复草稿", key: "draft", ...columnRole.primary(260), render: (_, row) => <DataTableText primary={row.content.text} secondary={`草稿版本 ${row.revision}`} /> },
        { title: "可见范围", key: "visibility", ...columnRole.compact(96), render: (_, row) => <StatusPill tone={row.content.visibility === "shared" ? "info" : "neutral"}>{visibility[row.content.visibility]}</StatusPill> },
        { title: "状态", dataIndex: "state", ...columnRole.status(120), render: value => <StatusPill tone={value === "sent" ? "success" : "warning"}>{value === "sent" ? "已记录原答复" : "未发送"}</StatusPill> },
        { title: "最近编辑", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("support-reply-draft-detail", { recordId: row.id })}>查看草稿</RowAction></RowActions> }]} />
  </CorePage>;
}
type Values = { text: string; evidence: string; visibility: "shared" | "internal"; revisionReason?: string };
type Opening = { context: SupportReplyDraftContext; draft?: SupportReplyDraft };
function SupportReplyDraftEditor({ id, caseId }: { id?: string; caseId?: string }) {
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), operation = useSupportReplyDraftOperation(id);
  const opened = useRef<Opening | undefined>(undefined), [snapshot, setSnapshot] = useState<Opening>();
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "support-draft-edit", id, caseId], queryFn: async ({ signal }): Promise<Opening> => {
    if (id) { const value = SupportReplyDraftDetail.parse(await request(`/support-reply-drafts/${id}`, { signal })); return { context: value.context, draft: value.value }; }
    return { context: SupportReplyDraftContext.parse(await request(`/support/${caseId}/reply-draft-context`, { signal })) };
  } });
  const changed = snapshot && query.data && (snapshot.context.value.revision !== query.data.context.value.revision || snapshot.draft?.revision !== query.data.draft?.revision);
  const disabled = !snapshot || !query.data || Boolean(query.error) || query.isFetching || operation.busy || operation.unknown || !operation.ready
    || Boolean(operation.receipt) || Boolean(changed) || !snapshot.context.canEdit || Boolean(snapshot.draft && snapshot.draft.state !== "draft");
  const editor = useCoreForm({ form, permissions: permit("support:manage"), disabled, onSave: async values => {
    const opening = opened.current; if (!opening) throw new Error("请先读取原工单");
    return operation.execute("/support-reply-drafts", { draftId: id, expectedRevision: opening.draft?.revision ?? 0,
      caseId: opening.context.value.id, caseRevision: opening.context.value.revision, enterpriseId: opening.context.value.enterpriseId,
      text: values.text, evidence: values.evidence, visibility: values.visibility, attachments: opening.draft?.content.attachments ?? [],
      revisionReason: values.revisionReason?.trim() || null });
  } });
  useEffect(() => {
    if (!query.data || query.error || opened.current || editor.dirty || operation.unknown || operation.busy) return;
    opened.current = query.data; setSnapshot(query.data);
    form.setFieldsValue(query.data.draft ? { ...query.data.draft.content, revisionReason: undefined } : { text: "", evidence: "", visibility: "shared", revisionReason: undefined });
  }, [query.data, query.error, form, editor.dirty, operation.unknown, operation.busy]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", label: "返回", kind: "navigate", slot: "navigation",
    to: destination(id ? "support-reply-draft-detail" : "support-reply-drafts", id ? { recordId: id } : { caseId: caseId! }) }];
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原保存", kind: "command", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "saved", label: "查看已保存草稿", kind: "navigate", to: destination("support-reply-draft-detail", { recordId: operation.receipt.communications.id }) });
  else {
    actions.push({ id: "save", label: "保存草稿", kind: "save", emphasis: "primary", form, onSave: editor.submit, disabled });
    actions.push({ id: "check", label: "核对当前版本", kind: "command", disabled: operation.busy || query.isFetching,
      execute: () => query.refetch({ throwOnError: true }) });
  }
  if (changed && !operation.unknown && !operation.receipt) actions.push({ id: "rebase", label: "按已核对版本继续编辑", kind: "command",
    disabled: operation.busy || query.isFetching || Boolean(query.error), confirmation: "已核对下方当前工单和草稿内容？将保留你的输入，后续保存形成新的草稿修订。",
    execute: async () => { if (query.data) { opened.current = query.data; setSnapshot(query.data); } } });
  return <Form form={form} layout="vertical" {...editor.formProps}>
    <CorePage actions={actions}><DraftOperationFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
        {snapshot && !query.error && <><ListSection title="原客服工单"><RecordFacts items={[
          { key: "title", label: "工单", value: snapshot.context.value.title }, { key: "revision", label: "本次编辑依据", value: `工单版本 ${snapshot.context.value.revision} · 草稿版本 ${snapshot.draft?.revision ?? 0}` },
          { key: "description", label: "原诉求", value: snapshot.context.value.description, wide: true },
          { key: "state", label: "状态", value: supportStates[snapshot.context.value.state] }]} /></ListSection>
          {changed && <Alert type="warning" title="原资料已有新版本，输入已保留" description={`当前工单版本 ${query.data!.context.value.revision}，草稿版本 ${query.data!.draft?.revision ?? 0}。核对后再继续编辑。`} />}
          {changed && <ListSection title="当前版本供核对"><RecordFacts items={[
            { key: "state", label: "当前工单状态", value: supportStates[query.data!.context.value.state] },
            { key: "resolution", label: "当前处理结果", value: query.data!.context.value.resolution ?? "尚未登记" },
            { key: "text", label: "当前保存的草稿", value: query.data!.draft?.content.text ?? "尚无草稿", wide: true },
            { key: "evidence", label: "当前草稿依据", value: query.data!.draft?.content.evidence ?? "尚无草稿", wide: true }
          ]} /></ListSection>}
          <FormSection title="未发送答复"><Form.Item name="visibility" label="发送后可见范围" rules={[{ required: true }]}><Select disabled={disabled} options={options(visibility)} /></Form.Item>
            <Form.Item name="text" label="答复正文" rules={[{ required: true, whitespace: true, max: 2000 }]}><Input.TextArea maxLength={2000} disabled={disabled} /></Form.Item>
            <Form.Item name="evidence" label="处理依据" rules={[{ required: true, whitespace: true, max: 2000 }]}><Input.TextArea maxLength={2000} disabled={disabled} /></Form.Item>
            {id && <Form.Item name="revisionReason" label="本次修订或核对说明" rules={[{ required: true, whitespace: true, max: 1000 }]}><Input.TextArea maxLength={1000} disabled={disabled} /></Form.Item>}
            {snapshot.draft?.content.attachments.length ? <Alert type="info" title={`保留 ${snapshot.draft.content.attachments.length} 个原附件引用`} description="保存和发送时重新核验原文件权限。" /> : null}
          </FormSection></>}
      </QueryState>
    </CorePage>
  </Form>;
}
export function SupportReplyDraftEditorPage() {
  const { params } = useCommunicationNavigation(), { queryKey } = useCoreRequest();
  return <SupportReplyDraftEditor key={JSON.stringify([...queryKey, params.recordId, params.caseId])} id={params.recordId} caseId={params.caseId} />;
}
type Detail = z.infer<typeof SupportReplyDraftDetail>;
function SupportReplyDraftActions({ detail, refresh }: { detail: Detail; refresh(): Promise<unknown> }) {
  const { value } = detail, operation = useSupportReplySendOperation(value.caseId);
  const actions: CoreAdminPageAction<unknown>[] = [];
  const ready = operation.ready && !operation.busy && !operation.unknown && !operation.receipt;
  if (operation.unknown) actions.push({ id: "reconcile", label: "核对原发送", kind: "command", execute: operation.reconcile });
  else if (operation.receipt) actions.push({ id: "result", label: "查看原客服答复", kind: "navigate", to: destination("support-detail", { recordId: value.caseId }) });
  else {
    if (detail.canRevise) actions.push({ id: "edit", label: "编辑草稿", kind: "navigate", disabled: !ready, permissions: permit("support:manage"), to: destination("support-reply-draft-edit", { recordId: value.id }) });
    if (value.state === "draft") actions.push({ id: "send", label: value.content.visibility === "shared" ? "确认发送对客答复" : "确认追加内部意见", kind: "command", emphasis: "primary",
      disabled: !ready || !detail.canSend, permissions: permit("support:manage"), confirmation: value.content.visibility === "shared"
        ? "将当前草稿作为原工单正式答复，并按原客服消息关系通知客户？" : "将当前草稿追加到原工单内部意见？客户不能读取该内容。",
      execute: () => operation.execute("/support-reply-drafts/send", { draftId: value.id, expectedRevision: value.revision, sourceVersion: value.sourceVersion, contentHash: value.contentHash }) });
  }
  actions.push({ id: "refresh", label: "刷新", kind: "command", intent: "refresh", disabled: operation.busy, execute: refresh });
  return <CorePage actions={actions}><DraftOperationFeedback operation={operation} sent />
    {value.state === "draft" && detail.context.sendStatus === "not_connected" && <Alert type="warning" title="正式发送接点尚未接入" description="当前内容仍为未发送草稿。" />}
    {detail.sourceStatus !== "current" && value.state === "draft" && <Alert type="warning" title={detail.sourceStatus === "closed" ? "工单已关闭" : "工单已变化，请先核对并修订草稿"} />}
  </CorePage>;
}
export function SupportReplyDraftDetailPage() {
  const { params, navigate } = useCommunicationNavigation(), { request, queryKey } = useCoreRequest(), id = params.recordId;
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "support-reply-draft", id], queryFn: async ({ signal }) => SupportReplyDraftDetail.parse(await request(`/support-reply-drafts/${id}`, { signal })) });
  const detail = query.error ? undefined : query.data, value = detail?.value;
  return <RecordDetailLayout title="客服答复草稿" onBack={() => navigate(value ? "support-reply-drafts" : "support", value ? { caseId: value.caseId } : {})}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
      {detail && <><SupportReplyDraftActions key={JSON.stringify([...queryKey, id])} detail={{ ...detail, canSend: detail.canSend && !query.isFetching }} refresh={() => query.refetch({ throwOnError: true })} />
        <ListSection title="原工单与草稿"><RecordFacts items={[
          { key: "case", label: "原工单", value: <RowAction onClick={() => navigate("support-detail", { recordId: detail.value.caseId })}>{detail.context.value.title}</RowAction> },
          { key: "state", label: "草稿状态", value: detail.value.state === "draft" ? "未发送" : "已记录原答复" },
          { key: "version", label: "草稿版本", value: detail.value.revision }, { key: "source", label: "依据工单版本", value: detail.value.source.revision },
          { key: "visibility", label: "发送后可见范围", value: visibility[detail.value.content.visibility] },
          { key: "text", label: "正文", value: detail.value.content.text, wide: true }, { key: "evidence", label: "处理依据", value: detail.value.content.evidence, wide: true },
          { key: "reason", label: "修订说明", value: detail.value.revisionReason ?? "首次保存" }, { key: "updated", label: "编辑时间", value: at(detail.value.updatedAt) },
          { key: "sender", label: "原发送操作", value: detail.value.sent?.operationId ?? "尚未发送" },
          { key: "attachments", label: "原附件引用", value: detail.value.content.attachments.length ? `${detail.value.content.attachments.length} 个` : "无" }
        ]} /></ListSection></>}
    </QueryState>
  </RecordDetailLayout>;
}
