/** 客服列表、详情与办理表单沿公共页面。所有动作等待原API结果，未知只核原操作号。 */
import { useEffect, useState } from "react";
import { SupportReplyDraftContext } from "../../src/communications/support-drafts/contracts";
import { AppliedListSearch, useMultimodalListState } from "../transport-resources/shared";
import { useQuery } from "@tanstack/react-query";
import dayjs, { type Dayjs } from "dayjs";
import { Clock, MessageSquare, ShieldAlert } from "lucide-react";
import { Alert, CorePage, Form, Input, Select, QueryState, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { Button, CardFacts, CardSection, DataTableStatus, DataTableText, DatePicker, FormSection, ListSection, RecordDetailLayout, RecordDetailStack, RecordFacts, Table, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CardDividerRow, CardMetaList, CardMetaRow, CardStack, columnRole, MultimodalList, RowAction, RowActions, shortAt, ShortCode, StatusPill, TabularText } from "../list-ui";
import { AdminAttachmentField, useOriginalAttachmentConnection, type AttachmentActivity } from "../attachments";
import { supportReplyDraftAction } from "./drafts";
import { EnterprisePage } from "../../src/contracts";
import { CreateSupportCase, SupportAction, SupportCase, SupportDetail, SupportPage } from "../../src/communications/contracts";
import { CARRIER_WEBHOOK_SUPPORT_PENDING } from "../../src/integrations/carrier-logistics/webhook-support-contracts";
import { actionLabels, at, CommunicationFeedback, destination, options, permit, supportCategories, supportStates, useCommunicationNavigation, useCommunicationOperation } from "./shared";
const state = (value: SupportCase["state"]) => <DataTableStatus variant="soft" tone={value === "closed" || value === "resolved" ? "success" : value === "open" ? "warning" : value === "awaiting_customer" ? "info" : "neutral"}>{supportStates[value]}</DataTableStatus>;
const supportChannel = (value: SupportCase) => value.requesterAudience === "client" ? "客户官网" : "管理后台";
const supportSource = (value: SupportCase) => value.source
  ? ({ order: "运输订单", service: "独立服务", statement: "费用对账单" })[value.source.kind] : value.governance ? "监管事项" : "未关联";
const supportBusinessNumber = (source: NonNullable<SupportCase["source"]>) =>
  source.kind === "order" ? "MM-" + source.id : source.id;
const supportOwner = (value: SupportCase) => value.enterpriseId ? "物流企业" : "公共运营";
const supportAssignment = (value: SupportCase) => value.pendingAssignment ? "转交待接手" : value.assignedUserId ? "已指派" : "责任范围受理";
const decisionLabel = (value: SupportCase) => value.category === "suggestion"
  ? ({ pending: "待评估", approved: "已采纳", revoked: "已撤销采纳" })[value.suggestionDecision] : undefined;

export function SupportListPage() {
  const { request, queryKey } = useCoreRequest(), { navigate, can } = useCommunicationNavigation();
  const city = can("platform-operations:read") && can("enterprise:read");
  const [filters, update] = useMultimodalListState(queryKey, "support", {
    offset: 0, limit: 20, search: "", from: "", until: "", enterpriseId: undefined as string | undefined, filter: undefined as string | undefined, category: undefined as string | undefined,
  });
  const { offset, limit, search, filter, category, from, until } = filters;
  const enterpriseId = city ? filters.enterpriseId : undefined;
  const [enterpriseSearch, setEnterpriseSearch] = useState("");
  const directory = useQuery({ enabled: city, meta: { liveRefresh: false },
    queryKey: [...queryKey, "support-enterprises", "active", enterpriseSearch],
    queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", {
      params: { offset: 0, limit: 50, search: enterpriseSearch, state: "active" }, signal })) });
  const enterprises = city && directory.isSuccess && !directory.isPlaceholderData ? directory.data.rows : [];
  const knownNames = new Map(enterprises.map(row => [row.id, row.legalName]));
  const ownerName = (item: SupportCase) => item.enterpriseId ? knownNames.get(item.enterpriseId) ?? supportOwner(item) : supportOwner(item);
  const [rangeError, setRangeError] = useState(false);
  const changeDate = (part: "from" | "until", date: Dayjs | null) => {
    const value = date ? (part === "from" ? date.startOf("day") : date.endOf("day")).toISOString() : "";
    const next = { ...filters, [part]: value, offset: 0 };
    const invalid = Boolean(next.from && next.until && dayjs(next.from).isAfter(dayjs(next.until)));
    setRangeError(invalid);
    if (!invalid) update(next);
  };
  const key = [...queryKey, "support", enterpriseId, offset, limit, search, filter, category, from, until];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => SupportPage.parse(await request("/support-pages", { params: { offset, limit, search, enterpriseId, state: filter, category, from: from || undefined, until: until || undefined }, signal })) });
  const cardView: ListCard<SupportCase> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.title,
    subtitle: row => `${supportCategories[row.category]} · ${row.severity === "serious" ? "严重" : "普通"}`,
    status: row => state(row.state),
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={MessageSquare}>{row.description === CARRIER_WEBHOOK_SUPPORT_PENDING ? "原承运接口投递待核对" : row.description}</CardMetaRow>
          <CardMetaRow icon={row.severity === "serious" ? ShieldAlert : Clock} muted>响应期限：{shortAt(row.dueAt, "未限定")}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="最近办理" value={shortAt(row.updatedAt, "未记录")} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="工单概要">
        <CardFacts items={[
          { label: "工单编号", value: row.id },
          { label: "工单类别", value: supportCategories[row.category] },
          { label: "发起端", value: supportChannel(row) }, { label: "关联业务", value: supportSource(row) },
          { label: "责任范围", value: ownerName(row) }, { label: "分派进度", value: supportAssignment(row) },
          { label: "提交时间", value: shortAt(row.createdAt) },
          ...(decisionLabel(row) ? [{ label: "采纳情况", value: decisionLabel(row) }] : []),
          { label: "严重程度", value: row.severity === "serious" ? "严重" : "普通" },
          { label: "办理状态", value: supportStates[row.state] },
          { label: "响应期限", value: shortAt(row.dueAt, "未限定") },
          { label: "最近办理", value: shortAt(row.updatedAt, "未记录") },
          { label: "责任人", value: row.assignedUserId ?? "责任范围受理" },
          ...(row.resolution ? [{ label: "处理结果", value: row.resolution }] : []),
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("support-detail", { recordId: row.id }))}>查看工单</NativeButton>
    ),
  };
  return <CorePage actions={[{ id: "create", kind: "navigate", label: "发起咨询或投诉", emphasis: "primary", permissions: permit("support:create"), to: destination("support-create") }]}>
    {city && directory.isError && <Alert type="warning" title="企业选项暂不可用，仍可按工单标题查询" />}
    {rangeError && <Alert type="warning" title="办理结束日期不能早于开始日期" />}
    <MultimodalList<SupportCase> query={query} queryKey={key} rowKey="id" caption="客服与投诉" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => update({ ...filters, offset: next, limit: size }) }}
      controls={<><AppliedListSearch label="搜索工单标题" placeholder="搜索工单标题" value={search} onApply={value => update({ ...filters, search: value, offset: 0 })} />
        {city && <Select aria-label="责任或待接手企业" placeholder="责任或待接手企业" value={enterpriseId} allowClear
          showSearch filterOption={false} loading={directory.isFetching} onSearch={setEnterpriseSearch}
          options={enterprises.map(row => ({ label: row.legalName, value: row.id }))}
          onChange={id => { setEnterpriseSearch(""); update({ ...filters, enterpriseId: id, offset: 0 }); }} />}
        <Select value={filter} allowClear placeholder="全部状态" options={options(supportStates)} onChange={value => update({ ...filters, filter: value, offset: 0 })} />
        <Select value={category} allowClear placeholder="全部类别" options={options(supportCategories)} onChange={value => update({ ...filters, category: value, offset: 0 })} />
        <DatePicker aria-label="办理开始日期" placeholder="办理开始日期" value={from ? dayjs(from) : null} onChange={date => changeDate("from", date)} />
        <DatePicker aria-label="办理结束日期" placeholder="办理结束日期" value={until ? dayjs(until) : null} onChange={date => changeDate("until", date)} /></>}
      columns={[{ title: "工单", key: "title", ...columnRole.primary(230), render: (_, value) => <DataTableText primary={value.title} secondary={<ShortCode value={value.id} />} /> },
        { title: "类别 / 发起端", key: "category", ...columnRole.compact(116), render: (_, value) => <DataTableText primary={supportCategories[value.category]} secondary={supportChannel(value)} /> },
        { title: "关联业务", key: "source", ...columnRole.text(132), render: (_, value) => <DataTableText primary={supportSource(value)} secondary={value.source ? <ShortCode value={supportBusinessNumber(value.source)} /> : undefined} /> },
        { title: "责任范围", key: "owner", ...columnRole.text(180), render: (_, value) => <DataTableText primary={ownerName(value)} secondary={value.enterpriseId ? <ShortCode value={value.enterpriseId} /> : undefined} /> },
        { title: "分派进度", key: "assignment", ...columnRole.text(128), render: (_, value) => <DataTableText primary={supportAssignment(value)} secondary={value.pendingAssignment ? "原责任方跟进" : undefined} /> },
        { title: "严重程度", key: "severity", ...columnRole.status(92), render: (_, value) => <StatusPill tone={value.severity === "serious" ? "error" : "neutral"}>{value.severity === "serious" ? "严重" : "普通"}</StatusPill> },
        { title: "办理状态", dataIndex: "state", ...columnRole.status(124), render: (_, value) => <DataTableText primary={state(value.state)} secondary={decisionLabel(value)} /> },
        { title: "提交时间", dataIndex: "createdAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "响应期限", dataIndex: "dueAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value, "未限定")}</TabularText> },
        { title: "最近办理", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value, "未记录")}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, value) => <RowActions><RowAction onClick={() => navigate("support-detail", { recordId: value.id })}>查看工单</RowAction></RowActions> }]} />
  </CorePage>;
}
function EnterpriseChoice({ value, onChange, disabled }: { value?: string | null; onChange?(value: string | null): void; disabled?: boolean }) {
  const { request, queryKey } = useCoreRequest(), [search, setSearch] = useState("");
  const query = useQuery({ queryKey: [...queryKey, "support-enterprises", "active", search], queryFn: async ({ signal }) => EnterprisePage.parse(await request("/enterprise-pages", { params: { offset: 0, limit: 50, search, state: "active" }, signal })) });
  return <><Select value={value ?? "public"} disabled={disabled} loading={query.isFetching} showSearch filterOption={false} onSearch={setSearch}
    options={[{ value: "public", label: "公共运营受理" }, ...(query.error ? [] : query.data?.rows ?? []).map(row => ({ value: row.id, label: row.legalName }))]} onChange={id => onChange?.(id === "public" ? null : id)} />
    {query.error && <Alert type="error" title="责任企业读取失败" />}</>;
}
export function SupportCreatePage() {
  const [form] = Form.useForm<Record<string, unknown>>(), operation = useCommunicationOperation();
  const editor = useCoreForm({ form, permissions: permit("support:create"), disabled: !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt),
    onSave: values => { const body = CreateSupportCase.parse({ ...values, customerId: null, source: null, operationId: crypto.randomUUID() }); return operation.execute("/support", body); } });
  const disabled = !operation.ready || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt);
  const actions: CoreAdminPageAction<Record<string, unknown>>[] = [{ id: "back", kind: "navigate", label: "返回客服", to: destination("support"), slot: "navigation" }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "result", kind: "navigate", label: "查看工单", to: destination("support-detail", { recordId: operation.receipt.communications.id }), emphasis: "primary" });
  else actions.push({ id: "save", kind: "save", label: "提交工单", emphasis: "primary", form, onSave: editor.submit, disabled });
  return <CorePage actions={actions}><CommunicationFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <Form form={form} layout="vertical" disabled={disabled} {...editor.formProps} initialValues={{ enterpriseId: null, category: "consultation", severity: "ordinary" }}>
      <FormSection title="咨询或投诉内容"><Form.Item name="enterpriseId" label="责任范围"><EnterpriseChoice disabled={disabled} /></Form.Item>
        <Form.Item name="category" label="工单类别" rules={[{ required: true }]}><Select options={options(supportCategories)} /></Form.Item>
        <Form.Item name="severity" label="严重程度" rules={[{ required: true }]}><Select options={options({ ordinary: "普通", serious: "严重" })} /></Form.Item>
        <Form.Item name="title" label="标题" rules={[{ required: true }]}><Input maxLength={160} /></Form.Item>
        <Form.Item name="description" label="问题描述与依据" rules={[{ required: true }]}><Input.TextArea maxLength={2000} /></Form.Item>
      </FormSection>
    </Form>
  </CorePage>;
}
function SupportCaseAttachments({ caseId, readOnly, disabled, onSelect, onActivityChange }: {
  caseId: string; readOnly?: boolean; disabled?: boolean;
  onSelect?: Parameters<typeof AdminAttachmentField>[0]["onSelect"];
  onActivityChange: (activity: AttachmentActivity) => void;
}) {
  const target = { scene: "support_case" as const, id: caseId };
  const connection = useOriginalAttachmentConnection(target);
  return <AdminAttachmentField title="工单原证据附件" locator={{ target }} connection={connection} readOnly={readOnly} disabled={disabled}
    onSelect={onSelect} onActivityChange={onActivityChange} />;
}
function SupportEditor({ value, action, own, attachmentsAvailable, onClose }: {
  value: SupportCase; action: keyof typeof actionLabels; own: boolean; attachmentsAvailable: boolean; onClose(): void;
}) {
  const [form] = Form.useForm<Record<string, unknown>>(), operation = useCommunicationOperation(value.id);
  const [attachments, setAttachments] = useState<string[]>([]), [attachmentActivity, setAttachmentActivity] = useState<AttachmentActivity>({ dirty: false, busy: false });
  const editor = useCoreForm({ form, disabled: !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt) || attachmentActivity.busy, onSave: values => {
    const body = SupportAction.parse({ text: values.text, evidence: values.evidence, visibility: "shared", attachments: attachmentsAvailable ? attachments : [],
      operationId: crypto.randomUUID(), expectedRevision: value.revision, action,
      ...(action === "assign" ? { enterpriseId: values.enterpriseId ?? null, assignedUserId: values.assignedUserId || null,
        dueAt: values.dueAt ? (values.dueAt as Dayjs).toISOString() : null } : {}),
      ...(action === "follow_up" ? { occurredAt: values.occurredAt ? (values.occurredAt as Dayjs).toISOString() : undefined, phoneOutcome: values.phoneOutcome } : {}) });
    const endpoint = action === "assign" ? "assignment" : action === "accept_assignment" || action === "reject_assignment" ? "assignment-decision" : own ? "responses" : "actions";
    return operation.execute(`/support/${value.id}/${endpoint}`, body);
  } });
  const disabled = !operation.ready || editor.busy || operation.busy || operation.unknown || Boolean(operation.receipt) || attachmentActivity.busy;
  const actions: CoreAdminPageAction<Record<string, unknown>>[] = [{ id: "cancel", kind: "command", label: operation.receipt ? "返回工单" : "取消",
    execute: async () => { editor.markClean(); onClose(); }, confirmation: editor.dirty || attachmentActivity.dirty || attachments.length > 0 ? "放弃尚未提交的办理内容？" : undefined,
    disabled: operation.unknown || operation.busy || editor.busy || attachmentActivity.busy }];
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原提交", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (!operation.receipt) actions.push({ id: "save", kind: "save", label: actionLabels[action], emphasis: "primary", form, onSave: editor.submit, disabled });
  return <CorePage title={actionLabels[action]} actions={actions}><CommunicationFeedback operation={operation} /><UnsavedChangesGuard dirty={editor.dirty || attachmentActivity.dirty || attachments.length > 0 || operation.unknown} busy={editor.busy || operation.busy || attachmentActivity.busy} />
    <Form form={form} layout="vertical" disabled={disabled} {...editor.formProps} initialValues={{ visibility: "shared", enterpriseId: value.enterpriseId,
      assignedUserId: value.assignedUserId, dueAt: value.dueAt ? dayjs(value.dueAt) : null, attachments: [] }}>
      <FormSection title="办理内容"><Form.Item name="text" label={action === "follow_up" ? "实际回访内容" : "办理说明"} rules={[{ required: true }]}><Input.TextArea maxLength={2000} /></Form.Item>
        <Form.Item name="evidence" label="办理依据" rules={[{ required: true }]}><Input.TextArea maxLength={2000} /></Form.Item>
        {action === "assign" && <><Form.Item name="enterpriseId" label="责任企业"
          extra={value.customerId || value.source ? "该工单关联客户或业务，仅可在原责任企业内转交。" : undefined}>
          <EnterpriseChoice disabled={disabled || Boolean(value.customerId || value.source)} /></Form.Item>
          <Form.Item name="assignedUserId" label="指定客服账号ID" extra="留空时由责任范围人员受理。"><Input maxLength={191} /></Form.Item>
          <Form.Item name="dueAt" label="响应期限"><DatePicker showTime /></Form.Item></>}
        {action === "follow_up" && <><Form.Item name="occurredAt" label="实际电话时间" rules={[{ required: true }]}><DatePicker showTime /></Form.Item>
          <Form.Item name="phoneOutcome" label="电话结果" rules={[{ required: true }]}><Select options={options({ reached: "已接通", unreachable: "未接通" })} /></Form.Item></>}
      </FormSection>
    </Form>
    {attachmentsAvailable && <>
      {attachments.length > 0 && <ListSection title={`已选入本次办理附件（${attachments.length}/10）`}>
        <RecordFacts items={attachments.map((fileId, idx) => ({ key: fileId, label: `附件 ${idx + 1}`, value: fileId }))} />
        <Button disabled={disabled} onClick={() => setAttachments([])}>清空本次已选附件</Button>
      </ListSection>}
      <SupportCaseAttachments caseId={value.id} disabled={disabled} onActivityChange={setAttachmentActivity} onSelect={async proof => {
        setAttachments(prev => prev.includes(proof.fileId) || prev.length >= 10 ? prev : [...prev, proof.fileId]);
      }} />
    </>}
  </CorePage>;
}
const entryNames = { reply: "答复", assignment: "发起转交", assignment_accepted: "确认接手", assignment_rejected: "退回转交",
  resolution: "处理结果", follow_up: "电话回访", closure: "关闭", reopen: "重新开启", suggestion_decision: "采纳决定" };
const decisions = { pending: "待决定", approved: "已采纳", revoked: "已撤销" };
export function SupportDetailPage() {
  const { params, navigate, can } = useCommunicationNavigation(), { request, queryKey } = useCoreRequest(), [action, setAction] = useState<keyof typeof actionLabels>();
  useEffect(() => setAction(undefined), [params.recordId]);
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "support-detail", params.recordId], queryFn: async ({ signal }) => {
    const detail = SupportDetail.parse(await request(`/support/${params.recordId}`, { signal }));
    if (detail.value.id !== params.recordId) throw new Error("工单与当前编号不符");
    return detail;
  } });
  const value = query.isSuccess && !query.isPlaceholderData ? query.data.value : undefined;
  const own = query.data?.access === "requester";
  // 跨企业转交权也会返回 staff。先核对原工单办理范围，转交和接手独立判断。
  const verifyStaff = Boolean(value && value.state !== "closed" && query.data?.access === "staff" && can("support:manage"));
  const authority = useQuery({ queryKey: [...queryKey, "support-draft-context", params.recordId], enabled: verifyStaff,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
      SupportReplyDraftContext.parse(await request(`/support/${params.recordId}/reply-draft-context`, { signal })) });
  const current = value && authority.data?.value.id === value.id && authority.data.value.revision === value.revision;
  const handle = current && !authority.error && authority.data?.canEdit;
  const actions: CoreAdminPageAction<unknown>[] = [{ id: "back", kind: "navigate", label: "返回客服", slot: "navigation", to: destination("support") },
    { id: "refresh", kind: "command", label: "刷新", intent: "refresh", slot: "tools", disabled: Boolean(action), execute: async () => { await Promise.all([query.refetch({ throwOnError: true }), ...(verifyStaff ? [authority.refetch({ throwOnError: true })] : [])]); } }];
  if (value && !own && !action && query.data?.access === "staff" && can("support:manage")) actions.push(supportReplyDraftAction(value.id));
  if (value && !action) for (const [id, label] of Object.entries(actionLabels) as Array<[keyof typeof actionLabels, string]>) {
    const decision = id === "accept_assignment" || id === "reject_assignment";
    if (decision && !query.data?.assignmentDecisionAllowed || query.data?.access === "handoff" && !decision || query.data?.access === "supervisor") continue;
    if (own && !["reply", "close", "reopen"].includes(id) || !own && !value.governance && ["close", "reopen"].includes(id)) continue;
    if (id === "reopen" && !["resolved", "closed"].includes(value.state)) continue;
    if (id === "approve_suggestion" && value.suggestionDecision === "approved"
      || id === "revoke_suggestion" && value.suggestionDecision !== "approved") continue;
    if (verifyStaff && !decision && id !== "assign" && !handle) continue;
    const permission = id === "assign" ? "support:assign" : own ? "support:create" : "support:manage";
    if (!can(permission) || value.state === "closed" && id !== "reopen" || value.category !== "suggestion" && id.includes("suggestion")) continue;
    actions.push({ id, label, kind: "open", disabled: query.isFetching || id === "close" && query.data?.closure.status !== "ready"
      || id === "resolve" && Boolean(value.pendingAssignment), open: () => setAction(id) });
  }
  return <RecordDetailLayout title={value?.title ?? "客服工单"} onBack={() => navigate("support")} status={value && state(value.state)}
    header={<CorePage title={value?.title ?? "客服工单"} actions={actions}>{null}</CorePage>} facts={value ? [
      { key: "number", label: "工单编号", value: <ShortCode value={value.id} /> },
      ...(value.source ? [{ key: "business", label: supportSource(value), value: supportBusinessNumber(value.source) }] : []),
      { key: "category", label: "类别", value: supportCategories[value.category] }, { key: "revision", label: "修订", value: value.revision },
      { key: "created", label: "发起时间", value: at(value.createdAt) }, { key: "updated", label: "最近办理", value: at(value.updatedAt) },
      ...(value.category === "suggestion" ? [{ key: "decision", label: "采纳状态", value: decisions[value.suggestionDecision] }] : [])] : undefined}>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <RecordDetailStack>
      {verifyStaff && !authority.isFetching && !handle && <Alert type="info"
        title={authority.error || !current ? "请刷新工单，重新核对办理权限" : "当前账号不能代责任方答复"}
        description={authority.error || !current ? undefined : "请由责任方处理。如需调整责任方，可由运营人员转交工单。"} />}
      {query.data?.overdue && <Alert type="warning" title="已超过约定响应期限" />}
      {value.pendingAssignment && <Alert type="info" title="转交待接手，原责任方继续跟进"
        description={`目标：${value.pendingAssignment.assignedUserId ?? "目标责任范围人员"}；拟定响应期限：${at(value.pendingAssignment.dueAt)}。确认接手前不改变当前责任和期限。`} />}
      {query.data?.followUpStatus === "pending" && <Alert type="warning" title="电话回访待跟进" description="尚未登记有效接通结果，请继续联系并记录实际结果后再关闭。" />}
      {value.state === "resolved" && query.data?.closure.status !== "ready" && <Alert type="warning" title="关闭前待核实"
        description={query.data?.closure.reasons.map(reason => ({ resolution_required: "待登记处理结论", assignment_pending: "待确认接手", follow_up_pending: "待回访接通",
          business_dispute: "关联账单仍有争议", refund_pending: "关联退款未完成", business_unavailable: "关联业务当前结果尚不可核实" })[reason]).join("；")} />}
      <ListSection title="诉求与处理"><RecordFacts items={[{ key: "description", label: "诉求", value: value.description === CARRIER_WEBHOOK_SUPPORT_PENDING
        ? "原承运接口投递待核对，办理依据已关联原工单，请继续补证及处理。" : value.description, wide: true },
        { key: "severity", label: "严重程度", value: value.severity === "serious" ? "严重" : "普通" }, { key: "due", label: "响应期限", value: at(value.dueAt) },
        { key: "channel", label: "发起端", value: supportChannel(value) },
        { key: "scope", label: "责任范围", value: value.enterpriseId ? <DataTableText primary={supportOwner(value)} secondary={<ShortCode value={value.enterpriseId} />} /> : supportOwner(value) },
        { key: "assignment", label: "分派进度", value: supportAssignment(value) },
        { key: "owner", label: "指定客服", value: value.assignedUserId ?? "未指定" }, { key: "result", label: "处理结果", value: value.resolution ?? "尚未登记", wide: true }]} /></ListSection>
      {query.data?.governance && <ListSection title="治理处理材料"><RecordFacts items={[
        { key: "requirement", label: "处理要求", value: query.data.governance.requirement, wide: true },
        { key: "evidence", label: "原依据", value: query.data.governance.evidence, wide: true }
      ]} />{query.data.governance.sources.map(source => <RecordFacts key={`${source.enterpriseId}:${source.dataset}:${source.id}`} items={[
        { key: "record", label: "原材料", value: source.id }, { key: "version", label: "提交时修订", value: source.revision ?? "未提供" },
        ...source.fields.map(field => ({ key: field.code, label: ({ name: "名称", business_kind: "业务类型", business_id: "原业务", currency: "币种", amount: "原记录金额", net: "未税金额", tax: "税额", due_at: "期限", occurred_at: "发生时间", created_at: "创建时间", relationship: "关系", mode: "运输方式", item_count: "明细数" } as Record<string, string>)[field.code] ?? field.code,
          value: field.value ?? "未提供" }))
      ]} />)}</ListSection>}
      {action && <SupportEditor key={`${value.id}:${action}`} value={value} action={action} own={own} attachmentsAvailable={query.data?.attachmentsStatus === "available"} onClose={() => { setAction(undefined); void query.refetch(); if (verifyStaff) void authority.refetch(); }} />}
      <ListSection title="沟通与回访"><Table rowKey="id" pagination={false} dataSource={query.data?.entries ?? []} columns={[
        { title: "办理类型", key: "type", ...columnRole.compact(124), render: (_, entry) =>
          <DataTableText primary={entryNames[entry.kind]} secondary={entry.visibility === "internal" ? "仅内部可见" : "双方可见"} /> },
        { title: "办理记录", key: "text", ...columnRole.primary(240), render: (_, entry) => <DataTableText primary={entry.text} secondary={entry.evidence} /> },
        { title: "附件", key: "attachments", ...columnRole.code(140), render: (_, entry) => entry.attachments.length ? entry.attachments.join("、") : "—" },
        { title: "实际发生", dataIndex: "occurredAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value, "未记录")}</TabularText> },
        { title: "登记时间", dataIndex: "recordedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value, "未记录")}</TabularText> },
        { title: "回访结果", dataIndex: "phoneOutcome", ...columnRole.status(96), render: result => result === "reached" ? <StatusPill tone="success">已接通</StatusPill> : result === "unreachable" ? <StatusPill tone="warning">未接通</StatusPill> : "—" }
      ]} /></ListSection>
      {!action && query.data?.attachmentsStatus === "available" && <SupportCaseAttachments caseId={value.id} readOnly onActivityChange={() => undefined} />}

    </RecordDetailStack>}</QueryState>
  </RecordDetailLayout>;
}
