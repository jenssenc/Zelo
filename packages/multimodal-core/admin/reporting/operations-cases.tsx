/** 运营治理集中草稿/确认工作台，来源、责任人和期限经过原服务预览；仅移交原事项。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import dayjs, { type Dayjs } from "dayjs";
import { ClipboardList, Layers } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DatePicker, FormSection, RecordDetailLayout, RecordFacts, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CommunicationReceipt } from "../../src/communications/contracts";
import { OperationsCaseAssigneePage, OperationsCaseAssigneeQuery, OperationsCaseDetail, OperationsCaseDraft, OperationsCaseDraftReceipt, OperationsCasePage as DraftPage, OperationsCasePreview, OperationsCaseSubmissionResult, SaveOperationsCaseDraft } from "../../src/reporting/operations-cases/contracts";
import { OperationsDataset, OperationsQuery } from "../../src/reporting/operations/contracts";
import { labels, recordFacts, recordTitle, stateLabel, useRecords } from "./operations-records";
import { OperationsEnterpriseSelect } from "./operations";
import {
  CardDividerRow,
  CardMetaList,
  CardMetaRow,
  CardStack,
  columnRole,
  MultimodalList,
  RowAction,
  RowActions,
  shortAt,
  StatusPill,
  TabularText,
} from "../list-ui";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
import { at, destination, permit, useReportingNavigation } from "./shared";
const scopePermission = [...permit("platform-operations:read"), ...permit("support:read")];
const handlePermission = [...permit("support:manage"), ...permit("support:assign")];
const refreshCase = { meta: { liveRefresh: false }, gcTime: 0, retry: false, refetchOnMount: "always",
  refetchOnReconnect: "always", refetchOnWindowFocus: "always" } as const;
const lookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }), z.object({ status: z.literal("recorded"), receipt: z.unknown() })]);
const categoryLabels = { data_quality: "数据质量", organization: "机构资料", cooperation: "合作关系", complaint: "投诉问题" };
export function OperationsCaseWorkspace() {
  const { params, navigate } = useReportingNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "operations-case-drafts", enterpriseId, offset, limit];
  const session = useCoreSession();
  const query = useQuery({ queryKey: key, ...refreshCase, queryFn: async ({ signal }) => {
    const page = DraftPage.parse(await request("/reporting/operations/case-drafts", { signal, params: { enterpriseId, offset, limit } }));
    if (!session.isCurrent("multimodal") || page.rows.some(row => row.tenantId !== session.data?.tenantId || row.enterpriseId !== enterpriseId))
      throw new Error("治理材料范围已变化");
    return page;
  } });
  const current = query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  const cardView: ListCard<OperationsCaseDraft> & { defaultView: "list" } = {
    defaultView: "list",
    title: row => row.title,
    subtitle: row => `${categoryLabels[row.category]} · v${row.revision}`,
    status: row => <>
      <StatusPill tone={row.state === "draft" ? "warning" : "success"}>{row.state === "draft" ? "未分派草稿" : "已移交原事项"}</StatusPill>
      <CardBadge>{categoryLabels[row.category]}</CardBadge>
    </>,
    body: row => (
      <CardStack>
        <CardMetaList>
          <CardMetaRow icon={ClipboardList}>{row.description}</CardMetaRow>
          <CardMetaRow icon={Layers} muted>原治理来源 {row.sources.length} 项 · 截止 {shortAt(row.dueAt)}</CardMetaRow>
        </CardMetaList>
        <CardDividerRow label="来源更新" value={shortAt(row.updatedAt)} />
      </CardStack>
    ),
    details: row => (
      <CardSection title="运营治理材料">
        <CardFacts items={[
          { label: "标题", value: row.title },
          { label: "问题类型", value: categoryLabels[row.category] },
          { label: "状态", value: row.state === "draft" ? "未分派草稿" : "已移交原事项" },
          { label: "拟办理期限", value: shortAt(row.dueAt) },
          { label: "问题说明", value: row.description },
          { label: "处理要求", value: row.requirement },
          { label: "更新时间", value: shortAt(row.updatedAt) },
        ]} />
      </CardSection>
    ),
    actions: (row, afterClose) => (
      <NativeButton variant="secondary" size="sm" onClick={() => afterClose(() => navigate("reporting-operations-case", { enterpriseId, recordId: row.id }))}>查看材料</NativeButton>
    ),
  };
  return <CorePage title="运营治理事项" actions={[
    { id: "back", kind: "navigate", slot: "navigation", label: "返回运营查询", to: destination("reporting-operations") },
    { id: "create", kind: "navigate", label: "准备治理材料", emphasis: "primary", permissions: handlePermission, to: destination("reporting-operations-case", { enterpriseId, recordId: "new" }) }]}>
    <MultimodalList<OperationsCaseDraft> query={{ ...query, data: current }} queryKey={key} rowKey="id" caption="运营治理事项" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(Math.min(50, size)); } }} columns={[
        { title: "事项", key: "name", ...columnRole.primary(240), render: (_, row) => <DataTableText primary={row.title} secondary={categoryLabels[row.category]} /> },
        { title: "状态", key: "state", ...columnRole.status(112), render: (_, row) => <StatusPill tone={row.state === "draft" ? "warning" : "success"}>{row.state === "draft" ? "未分派草稿" : "已移交原事项"}</StatusPill> },
        { title: "关联业务", key: "source", ...columnRole.text(168), render: (_, row) => recordTitle(row.sourceSnapshots[0]) + (row.sources.length > 1 ? " 等 " + row.sources.length + " 项" : "") },
        { title: "拟接手人", dataIndex: "assigneeUserId", ...columnRole.text(148) },
        { title: "拟办理期限", dataIndex: "dueAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "材料更新", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("reporting-operations-case", { enterpriseId, recordId: row.id })}>查看材料</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
type Values = z.infer<typeof SaveOperationsCaseDraft>;
type Source = Values["sources"][number];
function sourceReference({ enterpriseId, dataset, id, revision, sourceVersion }: Source): Source {
  return { enterpriseId, dataset, id, revision, sourceVersion };
}

/** 其他来源也从当前授权的原记录带入修订。已经保存的历史版本只在经办人确认后替换。 */
function CaseSource({ value, onChange, disabled }: { value?: Source; onChange?: (value: Partial<Source>) => void; disabled: boolean }) {
  const [offset, setOffset] = useState(0);
  const { enterpriseId, dataset, id } = value ?? {};
  const target = enterpriseId && dataset ? OperationsQuery.safeParse({ enterpriseId, dataset, recordId: id, offset: id ? 0 : offset, limit: id ? 1 : 20 }) : undefined;
  const { query } = useRecords(target?.data, "case-selection");
  const page = query.data, row = id && page?.total === 1 && !page.missing.length ? page.rows[0] : undefined;
  function change(next: Partial<Source>) {
    setOffset(0);
    onChange?.(next);
  }
  return <>
    <Select aria-label="来源类型" disabled={disabled} placeholder="选择来源类型" value={dataset}
      options={OperationsDataset.options.map(key => ({ value: key, label: labels[key] }))}
      onChange={next => change({ dataset: next, enterpriseId })} />
    <OperationsEnterpriseSelect required value={enterpriseId} disabled={disabled} onChange={next => change({ enterpriseId: next, dataset })} />
    {id ? <>
      <RecordFacts items={[{ key: "id", label: "原记录编号", value: id }, { key: "version", label: "已选修订", value: value?.revision ?? "未提供" }]} />
      {row && <RecordFacts items={recordFacts(row)} />}
      {row && (row.revision !== value?.revision || row.sourceVersion !== value?.sourceVersion) &&
        <Alert type="warning" title="原记录已有新版本" action={<Button disabled={disabled} onClick={() => change(sourceReference(row))}>采用当前版本</Button>} />}
      {!row && page && <Alert type="warning" title="原记录已不可见或来源不完整" />}
      {!disabled && <Button onClick={() => change({ enterpriseId, dataset })}>重选记录</Button>}
    </> : <>
      <Select aria-label="原业务记录" disabled={disabled || !page} loading={query.isFetching} placeholder="选择原业务记录"
        options={page?.rows.map(item => ({ value: item.id, label: [recordTitle(item), item.id.slice(-8), stateLabel(item.dataset, item.state)].join(" · ") }))}
        onChange={next => {
          const match = page?.rows.find(item => item.id === next);
          if (match) change(sourceReference(match));
        }} />
      {page && (offset > 0 || page.nextOffset !== null) && <>
        <Button disabled={!offset || disabled} onClick={() => setOffset(offset - 20)}>上一页</Button>
        <Button disabled={page.nextOffset === null || disabled} onClick={() => setOffset(page.nextOffset ?? offset)}>下一页</Button>
      </>}
    </>}
    {query.isError && <Alert type="warning" title="原来源读取失败" action={<Button onClick={() => query.refetch()}>重试</Button>} />}
  </>;
}
function CaseEditor({ source }: { source?: OperationsQuery }) {
  const { params, navigate, can } = useReportingNavigation(), { enterpriseId } = params;
  const recordId = source ? "new" : params.recordId, creating = recordId === "new";
  const session = useCoreSession();
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const { query: original } = useRecords(source, "case-source");
  const selected = original.data?.total === 1 && !original.data.missing.length ? original.data.rows[0] : undefined;
  const [version, setVersion] = useState<Values["sources"][number]>();
  const changed = version && selected && (version.revision !== selected.revision || version.sourceVersion !== selected.sourceVersion);
  const initialized = useRef(false), [preview, setPreview] = useState<z.infer<typeof OperationsCasePreview>>(), [preparing, setPreparing] = useState(false), [previewError, setPreviewError] = useState<unknown>();
  const submissionDraft = useRef<OperationsCaseDraft | undefined>(undefined);
  const draftOperation = useMultimodalOriginalOperation<OperationsCaseDraftReceipt>({ module: "operations-case-draft", receipt: raw => OperationsCaseDraftReceipt.parse(raw),
    lookup: raw => { const found = lookup.parse(raw); return found.status === "unavailable" ? found : { status: "recorded", receipt: OperationsCaseDraftReceipt.parse(found.receipt) }; },
    identity: receipt => ({ id: receipt.reporting.value.id, tenantId: receipt.enterprise.tenantId, enterpriseId: receipt.enterprise.id }) }, creating ? undefined : recordId, enterpriseId);
  const projectSubmission = (raw: unknown) => {
    const full = OperationsCaseSubmissionResult.safeParse(raw);
    if (full.success) {
      if (full.data.enterpriseId !== enterpriseId || full.data.draftId !== recordId
        || full.data.originalReceipt.enterpriseId !== full.data.currentResponsibility.enterpriseId
        || full.data.pendingAssignment.enterpriseId !== enterpriseId) throw new Error("原提交结果与当前治理材料不符");
      return full.data.originalReceipt;
    }
    const original = CommunicationReceipt.parse(raw), saved = submissionDraft.current;
    if (!saved || saved.id !== recordId || saved.enterpriseId !== enterpriseId || !saved.submission
      || JSON.stringify(CommunicationReceipt.parse(saved.submission.originalReceipt)) !== JSON.stringify(original))
      throw new Error("请先回读原治理材料，核对本次创建待接手收据");
    return original;
  };
  const submission = useMultimodalOriginalOperation<CommunicationReceipt>({ module: "operations-case-submit", receipt: projectSubmission,
    lookup: raw => { const found = lookup.parse(raw); return found.status === "unavailable" ? found : { status: "recorded", receipt: projectSubmission(found.receipt) }; },
    // 缓存定位属于草稿目标企业；上方逐原收据绑定后，不能再把现任责任企业当作草稿企业。
    identity: receipt => ({ id: receipt.communications.id, tenantId: receipt.tenantId, enterpriseId }) }, undefined, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "operations-case-draft", enterpriseId, recordId], enabled: !creating, ...refreshCase,
    queryFn: async ({ signal }) => {
      OperationsCaseDraft.shape.enterpriseId.parse(enterpriseId);
      OperationsCaseDraft.shape.id.parse(recordId);
      const result = OperationsCaseDetail.parse(await request(`/enterprises/${enterpriseId}/reporting/operations/case-drafts/${recordId}`, { signal }));
      if (!session.isCurrent("multimodal") || result.draft.tenantId !== session.data?.tenantId || result.draft.enterpriseId !== enterpriseId
        || result.draft.id !== recordId || result.original && (result.original.tenantId !== result.draft.tenantId
          || result.original.id !== result.draft.submission?.originalReceipt.communications.id)) throw new Error("原材料与当前事项不符");
      return result;
    } });
  const current = query.isSuccess && query.isFetchedAfterMount && !query.isFetching && !query.isPlaceholderData ? query.data : undefined;
  const draft = current?.draft, pending = draftOperation.unknown || submission.unknown;
  const [assigneeFilter, setAssigneeFilter] = useState({ search: "", offset: 0 });
  const assigneeQuery = OperationsCaseAssigneeQuery.parse({ offset: assigneeFilter.offset,
    ...(assigneeFilter.search.trim() ? { search: assigneeFilter.search.trim() } : {}) });
  const canAssign = () => session.isCurrent("multimodal") && ["platform-operations:read", "support:read", "support:manage", "support:assign"].every(can);
  const assigneeEditable = creating || draft?.state === "draft";
  const assignees = useQuery({ queryKey: [...queryKey, "operations-case-assignees", enterpriseId, assigneeQuery],
    ...refreshCase, enabled: canAssign() && assigneeEditable, queryFn: async ({ signal }) => {
      const result = OperationsCaseAssigneePage.parse(await request("/enterprises/" + enterpriseId + "/reporting/operations/case-assignees",
        { signal, params: assigneeQuery, retryAuthentication: false }));
      if (!canAssign() || result.tenantId !== session.data?.tenantId || result.enterpriseId !== enterpriseId
        || JSON.stringify(result.query) !== JSON.stringify(assigneeQuery) || new Set(result.rows.map(row => row.userId)).size !== result.rows.length
        || result.rows.length !== Math.min(assigneeQuery.limit, Math.max(0, result.total - assigneeQuery.offset)))
        throw new Error("治理接手范围已变化，请重新读取");
      return result;
    } });
  const assigneePage = canAssign() && assignees.isSuccess && assignees.isFetchedAfterMount && !assignees.isFetching && !assignees.isPlaceholderData ? assignees.data : undefined;
  const [editingRevision, setEditingRevision] = useState<number>();
  const outdated = draft && editingRevision !== undefined && draft.revision !== editingRevision && !submission.receipt;
  submissionDraft.current = draft;
  const disabled = !draftOperation.ready || !submission.ready || pending || draftOperation.busy || submission.busy || Boolean(submission.receipt) || preparing
    || !creating && (!draft || draft.state !== "draft" || draft.revision !== editingRevision) || !can("support:manage") || !can("support:assign")
    || Boolean(source && (!selected || !version || changed)) || assigneeEditable && !assigneePage;
  const editor = useCoreForm({ form, permissions: permit("support:manage"), disabled: disabled || Boolean(preview) || Boolean(draftOperation.receipt), onSave: async values => {
    if (source && (!version || !selected || changed)) throw new Error("请先复核原治理来源");
    const sources = version ? [version, ...values.sources] : values.sources;
    const command = SaveOperationsCaseDraft.parse({ ...values, operationId: crypto.randomUUID(), responsibleEnterpriseId: enterpriseId,
      id: creating ? undefined : recordId, expectedRevision: editingRevision ?? 0, sources });
    const { operationId, ...body } = command;
    return draftOperation.execute("/reporting/operations/case-drafts", body, operationId);
  } });
  function adoptSource() {
    if (!selected) return;
    setVersion(sourceReference(selected));
  }
  useEffect(() => {
    if (initialized.current || !creating && !draft || source && !selected) return;
    const sources: Values["sources"] = [];
    form.setFieldsValue(draft ? SaveOperationsCaseDraft.omit({ operationId: true, expectedRevision: true }).strip().parse(draft) : { responsibleEnterpriseId: enterpriseId, sources });
    if (source) adoptSource();
    setEditingRevision(draft?.revision);
    initialized.current = true; editor.markClean();
  }, [draft, creating, selected]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "返回治理材料", to: destination("reporting-operations-cases", { enterpriseId }) }];
  if (pending) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: async () => {
    if (submission.unknown) submissionDraft.current = (await query.refetch({ throwOnError: true })).data?.draft;
    const result = draftOperation.unknown ? await draftOperation.reconcile() : await submission.reconcile(); editor.markClean(); return result;
  } });
  else if (draftOperation.receipt) actions.push({ id: "read", kind: "command", label: "读取已保存材料", execute: async () => {
    const saved = draftOperation.receipt!.reporting.value;
    if (creating) navigate("reporting-operations-case", { enterpriseId, recordId: saved.id });
    else {
      await query.refetch({ throwOnError: true });
      setEditingRevision(saved.revision);
      draftOperation.prepareNext();
    }
  } });
  else if (!submission.receipt && !preview && (creating || draft?.state === "draft")) {
    actions.push({ id: "save", kind: "save", label: "保存未分派材料", form, onSave: editor.submit, disabled, permissions: permit("support:manage") });
    if (draft) actions.push({ id: "preview", kind: "command", label: "核对分派材料", disabled: disabled || editor.dirty, permissions: permit("support:assign"), execute: async () => {
      setPreparing(true); setPreviewError(undefined);
      try {
        const selection = { operationId: crypto.randomUUID(), enterpriseId, draftId: draft.id, expectedRevision: draft.revision };
        const result = OperationsCasePreview.parse(await request("/reporting/operations/case-submissions/preview", {
          method: "post", retryAuthentication: false, data: selection }));
        const { command, draft: reviewed } = result;
        if (command.operationId !== selection.operationId || command.enterpriseId !== enterpriseId || command.draftId !== draft.id
          || command.expectedRevision !== draft.revision || reviewed.tenantId !== draft.tenantId || reviewed.enterpriseId !== enterpriseId
          || reviewed.id !== draft.id || reviewed.revision !== draft.revision || reviewed.contentHash !== draft.contentHash
          || reviewed.state !== "draft" || command.responsibilityVersion !== draft.responsibilityVersion)
          throw new Error("治理材料或受理范围已变化，请重新读取");
        setPreview(result);
      } catch (error) { setPreviewError(error); throw error; } finally { setPreparing(false); }
    } });
  } else if (preview && !submission.receipt) {
    actions.push({ id: "submit", kind: "command", label: "确认分派事项", permissions: permit("support:assign"), disabled,
      confirmation: "确认按所示原来源、拟接手人和期限提交事项？目标确认接手前，现任责任保持不变。", execute: async () => {
        const { operationId, ...body } = preview.command;
        const result = await submission.execute("/reporting/operations/case-submissions", body, operationId);
        editor.markClean(); await query.refetch(); return result;
      } });
    actions.push({ id: "edit", kind: "command", label: "返回修改", disabled, execute: async () => setPreview(undefined) });
  }
  const locked = disabled || Boolean(preview) || Boolean(draftOperation.receipt), receipt = submission.receipt;
  const originalCase = current?.original?.id ?? receipt?.communications.id;
  if (originalCase) actions.push({ id: "original", kind: "navigate", label: "查看原处理事项", to: destination("support-detail", { recordId: originalCase }) });
  if (outdated && !pending) actions.push({ id: "refresh", kind: "command", label: "读取新修订", confirmation: "重新读取会替换本页尚未保存的修改，确认继续？",
    execute: async () => {
      const latest = await query.refetch({ throwOnError: true });
      if (!latest.data) return;
      setPreview(undefined); setPreviewError(undefined);
      form.setFieldsValue(SaveOperationsCaseDraft.omit({ operationId: true, expectedRevision: true }).strip().parse(latest.data.draft));
      setEditingRevision(latest.data.draft.revision); editor.markClean();
    } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || pending || Boolean(preview) && !receipt} busy={editor.busy || draftOperation.busy || submission.busy || preparing} />
    <RecordDetailLayout title="运营治理材料" onBack={() => navigate("reporting-operations-cases", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {!creating && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
      {outdated && <Alert type="warning" title="治理材料已有新修订，请重新核对后办理" />}
      {pending && <Alert type="warning" title="原结果待核" description={`保留操作号 ${draftOperation.operationId ?? submission.operationId}，请核对原操作。`} />}
      {Boolean(editor.error || draftOperation.failure || submission.failure || previewError) && <Alert type="error" title="尚未确认办理成功" description={transportOperationFailure(editor.error || draftOperation.failure || submission.failure || previewError)} />}
      {(draftOperation.receipt || receipt) && <Alert type="success" title={receipt ? "已创建待接手事项" : "未分派材料已保存"} />}
      {current?.original && <RecordFacts items={[{ key: "original", label: "原事项", value: current.original.id }, { key: "state", label: "当前处理状态", value: current.original.state },
        { key: "currentEnterprise", label: "现任责任企业", value: current.original.enterpriseId ?? "平台受理" }, { key: "currentUser", label: "现任责任人", value: current.original.assignedUserId ?? "未指定" },
        { key: "currentDue", label: "现任期限", value: current.original.dueAt ? at(current.original.dueAt) : "未指定" },
        { key: "pendingEnterprise", label: "待接手企业", value: current.original.pendingAssignment?.enterpriseId ?? "无待接手分派" },
        { key: "pendingUser", label: "待接手人", value: current.original.pendingAssignment?.assignedUserId ?? "无待接手分派" },
        { key: "pendingDue", label: "拟接手期限", value: current.original.pendingAssignment?.dueAt ? at(current.original.pendingAssignment.dueAt) : "未指定" },
        { key: "time", label: "来源更新", value: at(current.original.updatedAt) }]} />}
      <FormSection title="处理材料"><Form.Item name="category" label="问题类型" rules={[{ required: true }]}><Select disabled={locked} options={Object.entries(categoryLabels).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item name="title" label="标题" rules={[{ required: true }, { max: 160 }]}><Input disabled={locked} maxLength={160} /></Form.Item>
        {([['description','问题说明'],['requirement','处理要求'],['evidence','原依据']] as const).map(([name,label]) => <Form.Item key={name} name={name} label={label} rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={locked} maxLength={2000} /></Form.Item>)}
        <Form.Item name="assigneeUserId" label="拟接手人" rules={[{ required: true }]} extra="候选已按当前企业岗位和原客服授权核对，保存与分派时会再次核验。">
          <Select disabled={locked} showSearch filterOption={false} loading={assignees.isFetching} placeholder="选择企业在岗接手人"
            onSearch={search => setAssigneeFilter({ search: search.slice(0, 191), offset: 0 })}
            options={assigneePage?.rows.map(row => ({ value: row.userId, label: (row.name || row.userId) + " · "
              + (row.role === "administrator" ? "企业管理员" : row.role === "business" ? "业务" : "运输作业") }))} />
        </Form.Item>
        {assigneeEditable && assignees.isError && <Alert type="warning" title="接手候选读取失败" action={<Button onClick={() => assignees.refetch()}>重试</Button>} />}
        {assigneePage && !assigneePage.total && <Alert type="info" title={assigneeQuery.search ? "当前范围没有匹配的接手人" : "当前企业暂无获权接手人"} />}
        {assigneePage && (assigneeQuery.offset > 0 || assigneePage.nextOffset !== null) && <>
          <Button disabled={!assigneeQuery.offset || preparing || pending} onClick={() => setAssigneeFilter({ ...assigneeFilter, offset: Math.max(0, assigneeQuery.offset - assigneeQuery.limit) })}>上一页接手人</Button>
          <Button disabled={assigneePage.nextOffset === null || preparing || pending} onClick={() => setAssigneeFilter({ ...assigneeFilter, offset: assigneePage.nextOffset ?? assigneeQuery.offset })}>下一页接手人</Button>
        </>}
        <Form.Item name="dueAt" label="拟办理期限" rules={[{ required: true }]} getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString()}><DatePicker showTime disabled={locked} /></Form.Item>
      </FormSection>
      {source && !selected && (original.isFetching ? <Alert type="info" title="正在核对原治理来源" /> :
        <Alert type="warning" title="原记录不可见或来源不完整" action={<Button onClick={() => original.refetch()}>重新核对</Button>} />)}
      {source && selected && <FormSection title={labels[selected.dataset] + " · " + recordTitle(selected)}>
        {changed && <Alert type="warning" title="原记录已变化，请核对以下最新内容" action={<Button disabled={pending || editor.busy || !!draftOperation.receipt} onClick={adoptSource}>采用当前版本</Button>} />}
        <RecordFacts items={[{ key: "id", label: "原记录编号", value: selected.id }, { key: "revision", label: "原修订", value: selected.revision ?? "未提供" }, ...recordFacts(selected)]} />
      </FormSection>}
      <Form.List name="sources">{(fields, controls) => <FormSection title={source ? "其他治理来源" : "原治理来源"}>{fields.map(field => <FormSection key={field.key} title={`来源${field.name + 1}`}>
        <Form.Item name={field.name} rules={[{ validator: async (_, value?: Source) => {
          if (!value?.id || !value.enterpriseId || !value.dataset) throw new Error("请选择原业务记录");
        } }]}><CaseSource disabled={locked} /></Form.Item>
        <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除此来源</Button></FormSection>)}
        <Button disabled={locked || fields.length >= (source ? 19 : 20)} onClick={() => controls.add({ enterpriseId })}>增加原来源</Button>
      </FormSection>}</Form.List>
      {preview && draft && !outdated && !receipt && <FormSection title="确认范围"><RecordFacts items={[{ key: "enterprise", label: "拟接手企业", value: preview.draft.enterpriseId }, { key: "assignee", label: "拟接手人", value: preview.draft.assigneeUserId },
        { key: "due", label: "拟接手期限", value: at(preview.draft.dueAt) }, { key: "version", label: "材料／责任授权", value: `${preview.draft.revision}／${preview.draft.responsibilityVersion}` }, { key: "scope", label: "办理范围", value: "创建待接手事项；目标确认前仍由现任责任方处理", wide: true }]} />
        {preview.draft.sourceSnapshots.map(row => <RecordFacts key={`${row.enterpriseId}:${row.dataset}:${row.id}`} items={[{ key: "id", label: labels[row.dataset], value: row.id }, { key: "revision", label: "原修订", value: row.revision ?? "未提供" }, ...recordFacts(row)]} />)}</FormSection>}
    </RecordDetailLayout></Form>;
}
export function OperationsCasePage() {
  const { params } = useReportingNavigation(), { queryKey } = useCoreRequest();
  return <CaseEditor key={JSON.stringify([queryKey, params.enterpriseId, params.recordId])} />;
}
function OperationsCaseFromRecord() {
  const { params } = useReportingNavigation(), { queryKey } = useCoreRequest();
  const target = OperationsQuery.safeParse({ dataset: params.dataset, enterpriseId: params.enterpriseId, recordId: params.sourceId, limit: 1 });
  if (!target.success || !target.data.recordId || !target.data.enterpriseId) return <Alert type="error" title="治理来源编号无效" />;
  return <CaseEditor key={JSON.stringify([queryKey, target.data])} source={target.data} />;
}
export function operationsCasePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "reporting-operations-cases", path: "/enterprises/:enterpriseId/reporting/operations/cases", title: "运营治理材料", permissions: scopePermission, component: OperationsCaseWorkspace },
    { id: "reporting-operations-case-source", path: "/enterprises/:enterpriseId/reporting/operations/sources/:dataset/:sourceId", title: "提问题", parent: "reporting-operations-cases",
      permissions: [...scopePermission, ...handlePermission], component: OperationsCaseFromRecord },
    { id: "reporting-operations-case", path: "/enterprises/:enterpriseId/reporting/operations/cases/:recordId", title: "运营治理事项", parent: "reporting-operations-cases", permissions: scopePermission, component: OperationsCasePage }];
}
