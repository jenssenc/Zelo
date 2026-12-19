/** 运营治理集中草稿/确认工作台，来源、责任人和期限经过原服务预览；仅移交原事项。 */
import { useEffect, useRef, useState, type ComponentType } from "react";
import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import dayjs, { type Dayjs } from "dayjs";
import { ClipboardList, Layers } from "lucide-react";
import type { CoreAdminContribution } from "@rental-os/core-contracts";
import { Alert, Button, CorePage, DataTableText, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CardBadge, CardFacts, CardSection, DatePicker, FormSection, RecordDetailLayout, RecordFacts, type ListCard } from "@rental-os/platform-admin/ui";
import { Button as NativeButton } from "@rental-os/platform-admin/native-ui";
import { CommunicationReceipt } from "../../src/communications/contracts";
import { OperationsCaseDetail, OperationsCaseDraft, OperationsCaseDraftReceipt, OperationsCasePage as DraftPage, OperationsCasePreview, OperationsCaseSubmissionResult, SaveOperationsCaseDraft } from "../../src/reporting/operations-cases/contracts";
import { OperationsDataset } from "../../src/reporting/operations/contracts";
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
const lookup = z.discriminatedUnion("status", [z.object({ status: z.literal("unavailable") }), z.object({ status: z.literal("recorded"), receipt: z.unknown() })]);
const categoryLabels = { data_quality: "数据质量", organization: "机构资料", cooperation: "合作关系", complaint: "投诉问题" };
export function OperationsCaseWorkspace() {
  const { params, navigate } = useReportingNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest();
  const [offset, setOffset] = useState(0), [limit, setLimit] = useState(20), key = [...queryKey, "operations-case-drafts", enterpriseId, offset, limit];
  const query = useQuery({ queryKey: key, meta: { liveRefresh: false }, queryFn: async ({ signal }) => DraftPage.parse(await request("/reporting/operations/case-drafts", { signal, params: { enterpriseId, offset, limit } })) });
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
  return <CorePage title="运营治理事项" actions={[{ id: "create", kind: "navigate", label: "准备治理材料", emphasis: "primary", permissions: permit("support:manage"), to: destination("reporting-operations-case", { enterpriseId, recordId: "new" }) }]}>
    <MultimodalList<OperationsCaseDraft> query={query} queryKey={key} rowKey="id" caption="运营治理事项" cardView={cardView}
      pagination={{ offset, limit, onChange: (next, size) => { setOffset(next); setLimit(Math.min(50, size)); } }} columns={[
        { title: "事项", key: "name", ...columnRole.primary(240), render: (_, row) => <DataTableText primary={row.title} secondary={categoryLabels[row.category]} /> },
        { title: "状态", key: "state", ...columnRole.status(112), render: (_, row) => <StatusPill tone={row.state === "draft" ? "warning" : "success"}>{row.state === "draft" ? "未分派草稿" : "已移交原事项"}</StatusPill> },
        { title: "来源更新", dataIndex: "updatedAt", ...columnRole.dateTime(148), render: value => <TabularText>{shortAt(value)}</TabularText> },
        { title: "操作", ...columnRole.actions(96), render: (_, row) => <RowActions><RowAction onClick={() => navigate("reporting-operations-case", { enterpriseId, recordId: row.id })}>查看材料</RowAction></RowActions> }
      ]} />
  </CorePage>;
}
type Values = z.infer<typeof SaveOperationsCaseDraft>;
function CaseEditor() {
  const { params, navigate, can } = useReportingNavigation(), { enterpriseId, recordId } = params, creating = recordId === "new", { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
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
  const query = useQuery({ queryKey: [...queryKey, "operations-case-draft", enterpriseId, recordId], enabled: !creating, meta: { liveRefresh: false }, queryFn: async ({ signal }) =>
    OperationsCaseDetail.parse(await request(`/enterprises/${enterpriseId}/reporting/operations/case-drafts/${recordId}`, { signal })) });
  const current = !query.error && !query.isFetching ? query.data : undefined, draft = current?.draft, pending = draftOperation.unknown || submission.unknown;
  submissionDraft.current = draft;
  const disabled = !draftOperation.ready || !submission.ready || pending || draftOperation.busy || submission.busy || Boolean(submission.receipt) || preparing
    || !creating && (!draft || draft.state !== "draft") || !can("support:manage");
  const editor = useCoreForm({ form, permissions: permit("support:manage"), disabled: disabled || Boolean(preview) || Boolean(draftOperation.receipt), onSave: async values => {
    const command = SaveOperationsCaseDraft.parse({ ...values, operationId: crypto.randomUUID(), responsibleEnterpriseId: enterpriseId,
      id: creating ? undefined : recordId, expectedRevision: draft?.revision ?? 0, sources: values.sources.map(source => ({ ...source, revision: source.revision ?? null, sourceVersion: source.sourceVersion || null })) });
    const { operationId: _id, ...body } = command; return draftOperation.execute("/reporting/operations/case-drafts", body);
  } });
  useEffect(() => { if (initialized.current || !creating && !draft) return;
    form.setFieldsValue(draft ? SaveOperationsCaseDraft.omit({ operationId: true, expectedRevision: true }).strip().parse(draft) : { responsibleEnterpriseId: enterpriseId, sources: [] });
    initialized.current = true; editor.markClean();
  }, [draft, creating]);
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", slot: "navigation", label: "返回治理材料", to: destination("reporting-operations-cases", { enterpriseId }) }];
  if (pending) actions.push({ id: "reconcile", kind: "command", label: "核对原操作", execute: async () => {
    if (submission.unknown) submissionDraft.current = (await query.refetch({ throwOnError: true })).data?.draft;
    const result = draftOperation.unknown ? await draftOperation.reconcile() : await submission.reconcile(); editor.markClean(); return result;
  } });
  else if (draftOperation.receipt) actions.push({ id: "read", kind: "command", label: "读取已保存材料", execute: async () => {
    const id = draftOperation.receipt!.reporting.value.id; draftOperation.prepareNext(); if (creating) navigate("reporting-operations-case", { enterpriseId, recordId: id }); else await query.refetch({ throwOnError: true });
  } });
  else if (!submission.receipt && !preview && (creating || draft?.state === "draft")) {
    actions.push({ id: "save", kind: "save", label: "保存未分派材料", form, onSave: editor.submit, disabled, permissions: permit("support:manage") });
    if (draft) actions.push({ id: "preview", kind: "command", label: "核对分派材料", disabled: disabled || editor.dirty, permissions: permit("support:assign"), execute: async () => {
      setPreparing(true); setPreviewError(undefined); try { setPreview(OperationsCasePreview.parse(await request("/reporting/operations/case-submissions/preview", { method: "post", retryAuthentication: false,
        data: { operationId: crypto.randomUUID(), enterpriseId, draftId: draft.id, expectedRevision: draft.revision } }))); } catch (error) { setPreviewError(error); throw error; } finally { setPreparing(false); }
    } });
  } else if (preview && !submission.receipt) {
    actions.push({ id: "submit", kind: "command", label: "确认分派事项", permissions: permit("support:assign"), disabled,
      confirmation: "确认按所示原来源、拟接手人和期限提交事项？目标确认接手前，现任责任保持不变。", execute: async () => {
        const { operationId: _id, ...body } = preview.command; const result = await submission.execute("/reporting/operations/case-submissions", body); editor.markClean(); await query.refetch(); return result;
      } });
    actions.push({ id: "edit", kind: "command", label: "返回修改", disabled, execute: async () => setPreview(undefined) });
  }
  const locked = disabled || Boolean(preview) || Boolean(draftOperation.receipt), receipt = submission.receipt;
  if (receipt) actions.push({ id: "original", kind: "navigate", label: "查看原处理事项", to: destination("support-detail", { recordId: receipt.communications.id }) });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || pending || Boolean(preview) && !receipt} busy={editor.busy || draftOperation.busy || submission.busy || preparing} />
    <RecordDetailLayout title="运营治理材料" onBack={() => navigate("reporting-operations-cases", { enterpriseId })} header={<CorePage actions={actions}>{null}</CorePage>}>
      {!creating && <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>}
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
        <Form.Item name="assigneeUserId" label="拟责任人原账号" rules={[{ required: true }]} extra="原服务须核该岗位和全部来源的可见范围。"><Input disabled={locked} /></Form.Item>
        <Form.Item name="dueAt" label="拟办理期限" rules={[{ required: true }]} getValueProps={value => ({ value: value ? dayjs(value as string) : null })} getValueFromEvent={(value: Dayjs | null) => value?.toISOString()}><DatePicker showTime disabled={locked} /></Form.Item>
      </FormSection>
      <Form.List name="sources">{(fields, controls) => <FormSection title="原治理来源">{fields.map(field => <FormSection key={field.key} title={`来源${field.name + 1}`}>
        <Form.Item name={[field.name,"dataset"]} label="登记数据集" rules={[{ required: true }]}><Select disabled={locked} options={OperationsDataset.options.map(value => ({ value, label: value }))} /></Form.Item>
        <Form.Item name={[field.name,"enterpriseId"]} label="原企业编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item><Form.Item name={[field.name,"id"]} label="原对象编号" rules={[{ required: true }]}><Input disabled={locked} /></Form.Item>
        <Form.Item name={[field.name,"revision"]} label="原修订（未提供留空）" getValueFromEvent={(event: { target: { value: string } }) => event.target.value === "" ? null : Number(event.target.value)}
          getValueProps={value => ({ value: value ?? "" })}><Input type="number" inputMode="numeric" disabled={locked} min={1} max={Number.MAX_SAFE_INTEGER - 1} step={1} /></Form.Item><Form.Item name={[field.name,"sourceVersion"]} label="原来源版本（未提供留空）"><Input disabled={locked} /></Form.Item>
        <Button disabled={locked} onClick={() => controls.remove(field.name)}>移除此来源</Button></FormSection>)}<Button disabled={locked || fields.length >= 20} onClick={() => controls.add({ enterpriseId, revision: null, sourceVersion: null })}>增加原来源</Button></FormSection>}</Form.List>
      {preview && <FormSection title="确认范围"><RecordFacts items={[{ key: "enterprise", label: "拟接手企业", value: preview.draft.enterpriseId }, { key: "assignee", label: "拟接手人", value: preview.draft.assigneeUserId },
        { key: "due", label: "拟接手期限", value: at(preview.draft.dueAt) }, { key: "version", label: "材料／责任授权", value: `${preview.draft.revision}／${preview.draft.responsibilityVersion}` }, { key: "scope", label: "办理范围", value: "创建待接手事项；目标确认前仍由现任责任方处理", wide: true }]} />
        {preview.draft.sourceSnapshots.map(row => <RecordFacts key={`${row.enterpriseId}:${row.dataset}:${row.id}`} items={[{ key: "id", label: row.dataset, value: row.id }, { key: "revision", label: "原版本", value: row.sourceVersion ?? "未提供" }, ...row.fields.map(field => ({ key: field.code, label: field.code, value: field.value ?? "未提供" }))]} />)}</FormSection>}
    </RecordDetailLayout></Form>;
}
export function OperationsCasePage() { const { params } = useReportingNavigation(); return <CaseEditor key={`${params.enterpriseId}:${params.recordId}`} />; }
export function operationsCasePages(): CoreAdminContribution<ComponentType>["pages"] {
  return [{ id: "reporting-operations-cases", path: "/enterprises/:enterpriseId/reporting/operations/cases", title: "运营治理材料", permissions: scopePermission, component: OperationsCaseWorkspace },
    { id: "reporting-operations-case", path: "/enterprises/:enterpriseId/reporting/operations/cases/:recordId", title: "运营治理事项", parent: "reporting-operations-cases", permissions: scopePermission, component: OperationsCasePage }];
}
