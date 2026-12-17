/** 候选选择沿原操作；实际派单回到原运单办理，页面不把选中状态当已运输。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, Input, ListSection, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { DispatchRunSchema } from "../../src/optimization/contracts";
import { OptimizationAssignment } from "./assignment";
import { at, CandidateFacts, destination, noteField, OptimizationFeedback, permit, runStates, useOptimizationNavigation, useOptimizationOperation } from "./shared";
type Values = Record<string, unknown>;
export function OptimizationDetail() { const { params } = useOptimizationNavigation(); return <Detail key={`${params.enterpriseId}:${params.runId}`} />; }
function Detail() {
  const { params, can, navigate } = useOptimizationNavigation(), { enterpriseId, runId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [chosenAction, setMode] = useState<"select" | "discard" | "result">(), operation = useOptimizationOperation(enterpriseId, runId);
  const query = useQuery({ queryKey: [...queryKey, "optimization-run", enterpriseId, runId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = DispatchRunSchema.parse(await request(`/enterprises/${enterpriseId}/transport-optimization/${runId}`, { signal }));
    if (value.id !== runId || value.enterpriseId !== enterpriseId) throw new Error("原优化方案范围不符"); return value;
  } });
  const value = query.data, mode = chosenAction ?? (value?.state === "selected" ? "result" : "select"), permission = mode === "discard" ? "optimization:manage" : "optimization:adopt",
    disabled = !value || Boolean(query.error) || ["discarded", "adopted"].includes(value.state) || mode === "select" && value.state !== "prepared"
      || mode === "result" && value.state !== "selected" || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(permission), disabled, onSave: values => operation.execute(`/enterprises/${enterpriseId}/transport-optimization/${runId}/${mode}`,
    { expectedRevision: value!.revision, evidence: values.evidence, ...(mode === "select" ? { tripId: values.tripId, observedBasisHash: value!.preview.basisHash }
      : mode === "result" ? { assignmentOperationId: values.assignmentOperationId } : {}) }) });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业方案", slot: "navigation", to: destination("optimization-enterprise", { enterpriseId }) }];
  if (value && !["discarded", "adopted"].includes(value.state)) actions.push({ id: "decision", kind: "command", label: mode === "select" ? "核定选择" : mode === "result" ? "读取原派单并关联" : "撤回方案", permissions: permit(permission), disabled,
    confirmation: mode === "select" ? "确认选择此候选？服务将重核当前依据。实际派单仍须另走原运单办理。"
      : mode === "result" ? "确认以该原派单收据核对实际采用？系统会逐项读取准确运单、货物预留和容量历史。" : "确认撤回本建议？这不会取消已经执行的运输。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", execute: () => operation.reconcile(), disabled: operation.busy });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="原调度方案" onBack={() => navigate("optimization-enterprise", { enterpriseId })}
      header={<CorePage title="原调度方案" actions={actions}>{null}</CorePage>}>
      <OptimizationFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        <RecordFacts items={[{ key: "state", label: "状态", value: runStates[value.state] }, { key: "revision", label: "修订", value: value.revision },
          { key: "selected", label: "选择时间", value: at(value.selectedAt) }, { key: "evidence", label: "选择依据", value: value.evidence, wide: true }]} />
        <CandidateFacts preview={value.preview} />
        {value.result && <ListSection title="原实际采用"><RecordFacts items={[{ key: "operation", label: "原派单操作", value: value.result.operationId },
          { key: "assigned", label: "实际分配时间", value: at(value.result.assignedAt) }, { key: "revision", label: "原运单修订", value: value.result.revision }]} /></ListSection>}
        {value.state === "selected" && can("waybills:manage") && <OptimizationAssignment run={value} locked={operation.busy || operation.unknown || editor.busy}
          onRecorded={receipt => { setMode("result"); form.setFieldsValue({ assignmentOperationId: receipt.operationId }); }} />}
        {!operation.receipt && !["discarded", "adopted"].includes(value.state) && <><Select aria-label="本次办理" value={mode} disabled={editor.busy || operation.busy || operation.unknown}
          options={[...(value.state === "prepared" && can("optimization:adopt") ? [{ value: "select", label: "选择候选" }] : []),
            ...(value.state === "selected" && can("optimization:adopt") ? [{ value: "result", label: "关联原采用结果" }] : []), ...(can("optimization:manage") ? [{ value: "discard", label: "撤回建议" }] : [])]}
          onChange={next => { setMode(next); form.resetFields(); }} />
          {mode === "select" && <Form.Item name="tripId" label="选择原候选" rules={[{ required: true }]}><Select disabled={disabled || editor.busy}
            options={value.preview.candidates.filter(item => item.state === "eligible").map(item => ({ value: item.tripId, label: `${item.number} · ${at(item.arrivalAt)}` }))} /></Form.Item>}
          {mode === "result" && <Form.Item name="assignmentOperationId" label="原派单操作号" rules={[{ required: true }]}><Input disabled={disabled || editor.busy} /></Form.Item>}
          {noteField(["evidence"], "本次人工核定依据", disabled || editor.busy)}</>}
        <Alert type="info" title="方案选择与实际派单分别记录" description="只有原运单办理取得分配收据，才表示原货物和容量已预留。" />
        <Button onClick={() => navigate("waybills-detail", { enterpriseId, kind: "waybill", recordId: value.preview.waybillId })}>打开原运单办理</Button>
      </>}</QueryState>
      {operation.receipt && <Button onClick={async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); setMode(undefined); }}>读取当前版本</Button>}
    </RecordDetailLayout>
  </Form>;
}
