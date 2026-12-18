/** 异常准备材料编辑与核对共用原查询/表单/操作恢复，保存草稿不会报告事实或冻结货物。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout } from "@rental-os/platform-admin/ui";
import { ExceptionAction, ExceptionRecordSchema, IncidentDraftPreview, IncidentDraftSource, SaveIncidentDraft, SubmitIncidentDraft, type IncidentDraft } from "../../src/exceptions/contracts";
import { WaybillsPage } from "../../src/waybills/contracts";
import { dateField, destination, ExceptionFacts, ExceptionsFeedback, incidentKinds, noteField, options, permit, useExceptionOperation, useExceptionsNavigation } from "./shared";
type Values = Record<string, unknown>;
function useDraft() {
  const { params } = useExceptionsNavigation(), { request, queryKey } = useCoreRequest(), { enterpriseId, recordId } = params;
  return useQuery({ queryKey: [...queryKey, "incident-draft", enterpriseId, recordId], enabled: Boolean(recordId && recordId !== "new"), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => { const record = ExceptionRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-exceptions/incident_draft/${recordId}`, { signal }));
      if (record.kind !== "incident_draft" || record.value.id !== recordId) throw new Error("异常草稿不符"); return record.value; } });
}
export function IncidentDraftEditorPage() {
  const { params } = useExceptionsNavigation(), query = useDraft(), edit = Boolean(params.recordId && params.recordId !== "new");
  if (edit) return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <Editor key={`${params.enterpriseId}:${query.data.id}:${query.data.revision}`} previous={query.data} />}</QueryState>;
  return <Editor key={`${params.enterpriseId}:${params.orderId}:${params.side}`} />;
}
function Editor({ previous }: { previous?: IncidentDraft }) {
  const { params, navigate, can } = useExceptionsNavigation(), { enterpriseId } = params, orderId = previous?.orderId ?? params.orderId,
    side = previous ? enterpriseId === previous.enterpriseId ? "owner" : "supplier" : params.side;
  const { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), [offset, setOffset] = useState(0);
  const [selectedWaybill, setSelectedWaybill] = useState<{ value: string; label: string }>();
  const selected = Form.useWatch("waybillId", form) as string | undefined, waybillId = previous ? previous.waybillId : selected ?? null;
  const operation = useExceptionOperation(previous?.id ?? orderId, enterpriseId, !previous);
  const bills = useQuery({ queryKey: [...queryKey, "incident-draft-waybills", enterpriseId, orderId, offset], enabled: !previous && can("waybills:read"), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => WaybillsPage.parse(await request(`/enterprises/${enterpriseId}/transport-execution`, { signal, params: { kind: "waybill", orderId, offset, limit: 20 } })) });
  const source = useQuery({ queryKey: [...queryKey, "incident-draft-source", enterpriseId, orderId, waybillId], enabled: side !== "supplier" || Boolean(waybillId), meta: { liveRefresh: false },
    queryFn: async ({ signal }) => IncidentDraftSource.parse(await request(`/enterprises/${enterpriseId}/transport-incident-drafts/source`, { signal,
      params: { orderId, ...(waybillId ? { waybillId } : {}) } })) });
  const waybillChoices = bills.data?.rows.flatMap(record => record.kind === "waybill" ? [{ value: record.value.id, label: record.value.number }] : []) ?? [];
  if (selectedWaybill && !waybillChoices.some(value => value.value === selectedWaybill.value)) waybillChoices.push(selectedWaybill);
  const blocked = !source.data || Boolean(source.error) || source.isFetching || previous && previous.state !== "draft" || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: Boolean(blocked), onSave: values => {
    if (blocked || !source.data) throw new Error("须重读本方原来源");
    return operation.execute(`/enterprises/${enterpriseId}/transport-incident-drafts`, SaveIncidentDraft.parse({ operationId: crypto.randomUUID(),
      ...(previous ? { id: previous.id } : {}), expectedRevision: previous?.revision ?? 0, orderId, waybillId,
      expectedOrderRevision: source.data.orderRevision, expectedWaybillRevision: source.data.waybillRevision, category: values.category,
      occurredAt: values.occurredAt, description: values.description, evidence: values.evidence }));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原合同异常", slot: "navigation", to: destination("exceptions-order", { enterpriseId, orderId, side }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原保存", execute: () => operation.reconcile() });
  else if (operation.receipt) actions.push({ id: "result", kind: "command", label: "核对已存草稿", execute: async () => {
    const record = operation.receipt!.records[0]; navigate("exceptions-detail", { enterpriseId, kind: record.kind, recordId: record.id });
  } });
  else actions.push({ id: "save", kind: "command", label: "保存待核草稿", emphasis: "primary", disabled: Boolean(blocked), pending: editor.busy,
    permissions: permit("exceptions:manage"), execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" initialValues={previous ? { ...previous } : undefined} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="异常待核材料" summary="保存后仍须核对来源并明确提交，不判定责任或处置货物。" actions={actions}>
      <ExceptionsFeedback operation={operation} error={editor.error} />
      {!previous && <ListSection title="原运输段"><QueryState loading={bills.isPending && can("waybills:read")} error={bills.error} onRetry={() => bills.refetch({ throwOnError: true })}>
        <Form.Item name="waybillId" label="本方原运单" rules={[{ required: side === "supplier" }]}><Select allowClear disabled={operation.busy || operation.unknown}
          options={waybillChoices} onChange={id => setSelectedWaybill(waybillChoices.find(value => value.value === id))} /></Form.Item>
        {offset > 0 && <Button onClick={() => setOffset(Math.max(0, offset - 20))}>上一页</Button>}{offset + 20 < (bills.data?.total ?? 0) && <Button onClick={() => setOffset(offset + 20)}>下一页</Button>}
      </QueryState></ListSection>}
      <QueryState loading={source.isPending && (side !== "supplier" || Boolean(waybillId))} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>
      <ListSection title="待核情况"><Form.Item name="category" label="异常类型" rules={[{ required: true }]}><Select disabled={Boolean(blocked) || editor.busy} options={options(incidentKinds)} /></Form.Item>
        {dateField(["occurredAt"], "报告的发生时间", Boolean(blocked) || editor.busy)}{noteField(["description"], "待核情况", Boolean(blocked) || editor.busy)}
        {noteField(["evidence"], "原材料和来源依据", Boolean(blocked) || editor.busy)}</ListSection>
    </CorePage>
  </Form>;
}
export function IncidentDraftDetailPage() {
  const query = useDraft(), { params } = useExceptionsNavigation();
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>
    {query.data && <DraftDetail key={`${params.enterpriseId}:${query.data.id}:${query.data.revision}`} value={query.data} refresh={() => query.refetch({ throwOnError: true })} />}</QueryState>;
}
function DraftDetail({ value, refresh }: { value: IncidentDraft; refresh(): Promise<unknown> }) {
  const { params, navigate } = useExceptionsNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>();
  const [mode, setMode] = useState<"submit" | "withdraw">("submit"), operation = useExceptionOperation(value.id, enterpriseId), side = enterpriseId === value.enterpriseId ? "owner" : "supplier";
  const preview = useQuery({ queryKey: [...queryKey, "incident-draft-preview", enterpriseId, value.id, value.revision], enabled: value.state === "draft", meta: { liveRefresh: false },
    queryFn: async ({ signal }) => IncidentDraftPreview.parse(await request(`/enterprises/${enterpriseId}/transport-incident-drafts/${value.id}/preview`, { signal })) });
  const blocked = value.state !== "draft" || !operation.ready || operation.unknown || operation.busy || Boolean(operation.receipt)
    || mode === "submit" && (!preview.data || Boolean(preview.error) || preview.isFetching || preview.data.draft.revision !== value.revision);
  const editor = useCoreForm({ form, permissions: permit("exceptions:manage"), disabled: blocked, onSave: fields => {
    if (blocked) throw new Error("当前准备材料不可办理"); const command = { operationId: crypto.randomUUID(), expectedRevision: value.revision, evidence: fields.evidence };
    return operation.execute(`/enterprises/${enterpriseId}/transport-incident-drafts/${value.id}/${mode}`, mode === "submit"
      ? SubmitIncidentDraft.parse({ ...command, previewHash: preview.data!.previewHash }) : ExceptionAction.parse(command));
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "原合同异常", slot: "navigation", to: destination("exceptions-order", { enterpriseId, orderId: value.orderId, side }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原办理", execute: () => operation.reconcile() });
  else if (operation.receipt) actions.push({ id: "refresh", kind: "command", label: "读取当前结果", execute: async () => { await refresh(); operation.prepareNext(); } });
  else if (value.state === "draft") actions.push({ id: "act", kind: "command", label: mode === "submit" ? "确认报告异常" : "撤回准备材料", emphasis: "primary",
    disabled: blocked, pending: editor.busy, permissions: permit("exceptions:manage"), confirmation: mode === "submit" ? "按所示准确版本报告异常；责任和后续处置仍待各方核定。" : "仅撤回未提交材料，不取消其他正式异常。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage<Values> title="核对异常准备材料" actions={actions}><ExceptionsFeedback operation={operation} error={editor.error} />
      <RecordDetailLayout title="异常准备材料" onBack={() => navigate("exceptions-order", { enterpriseId, orderId: value.orderId, side })}><ExceptionFacts record={{ kind: "incident_draft", value }} />
        {value.state === "draft" && <ListSection title="本次办理"><QueryState loading={preview.isPending} error={preview.error} onRetry={() => preview.refetch({ throwOnError: true })}>{null}</QueryState>
          <Select aria-label="异常草稿办理" value={mode} onChange={setMode} disabled={operation.busy || editor.busy || operation.unknown}
            options={[{ value: "submit", label: "核对并正式报告" }, { value: "withdraw", label: "撤回准备材料" }]} />{noteField(["evidence"], "本次确认依据", blocked || editor.busy)}
          <Button disabled={operation.unknown || operation.busy || editor.dirty} onClick={() => navigate("exceptions-incident-draft-edit", { enterpriseId, orderId: value.orderId, side, recordId: value.id })}>编辑并刷新来源</Button>
        </ListSection>}
        {value.submittedIncidentId && <Button onClick={() => navigate("exceptions-detail", { enterpriseId, kind: "incident", recordId: value.submittedIncidentId! })}>查看原已报告异常</Button>}
        {value.state === "draft" && <Alert type="info" title="准备材料尚未形成正式异常，不冻结数量或裁定责任" />}
      </RecordDetailLayout>
    </CorePage>
  </Form>;
}
