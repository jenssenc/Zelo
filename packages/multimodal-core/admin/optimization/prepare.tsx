/** 观察与保存为两步；输入变化撤下旧候选，未知原操作仅沿公共恢复入口读取。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { DispatchPreview, PreviewDispatch } from "../../src/optimization/contracts";
import { WaybillRecordSchema } from "../../src/waybills/contracts";
import { CandidateFacts, dateField, destination, noteField, numericField, OptimizationFeedback, permit, useOptimizationNavigation, useOptimizationOperation } from "./shared";
type Values = Record<string, unknown>;
export function OptimizationEditor() { const { params } = useOptimizationNavigation(); return <Editor key={`${params.enterpriseId}:${params.waybillId}`} />; }
function Editor() {
  const { params, navigate } = useOptimizationNavigation(), { enterpriseId, waybillId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [preview, setPreview] = useState<DispatchPreview>(), [mode, setMode] = useState<"observe" | "save">("observe"), operation = useOptimizationOperation(enterpriseId);
  const source = useQuery({ queryKey: [...queryKey, "optimization-source", enterpriseId, waybillId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = WaybillRecordSchema.parse(await request(`/enterprises/${enterpriseId}/transport-execution/waybill/${waybillId}`, { signal }));
    if (value.kind !== "waybill" || value.value.id !== waybillId || value.value.operatorEnterpriseId !== enterpriseId || value.value.state !== "draft") throw new Error("请选择本企业待安排原运单"); return value.value;
  } });
  const disabled = !source.data || Boolean(source.error) || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(mode === "save" ? "optimization:manage" : "optimization:read"), disabled, onSave: async values => {
    const input = PreviewDispatch.parse({ waybillId, expectedWaybillRevision: source.data!.revision, readyAt: values.readyAt,
      handlingMinutes: values.handlingMinutes, bufferMinutes: values.bufferMinutes, handlingEvidence: values.handlingEvidence, sort: values.sort });
    if (mode === "observe") {
      const result = DispatchPreview.parse(await request(`/enterprises/${enterpriseId}/transport-optimization/preview`, { method: "post", data: input }));
      if (result.waybillId !== waybillId || result.waybillRevision !== source.data!.revision || result.enterpriseId !== enterpriseId) throw new Error("候选观察与原运单不符");
      setPreview(result); return result;
    }
    if (!preview || JSON.stringify(input) !== JSON.stringify(preview.request)) throw new Error("请先重新观察本次输入");
    return operation.execute(`/enterprises/${enterpriseId}/transport-optimization`, { request: input, observedBasisHash: preview.basisHash, evidence: values.handlingEvidence });
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业方案", slot: "navigation", to: destination("optimization-enterprise", { enterpriseId }) }];
  if (mode === "observe") actions.push({ id: "observe", kind: "save", label: "观察候选", form, onSave: editor.submit, permissions: permit("optimization:read"), disabled, emphasis: "primary" });
  else actions.push({ id: "save", kind: "command", label: "保存当前方案", permissions: permit("optimization:manage"), disabled: disabled || !preview,
    confirmation: "确认保存本次原输入与候选？保存不占用运力，也不改变客户合同。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", execute: () => operation.reconcile(), disabled: operation.busy });
  return <Form form={form} layout="vertical" initialValues={{ sort: "earliest_arrival" }} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setPreview(undefined); setMode("observe"); }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="准备调度方案" actions={actions}><QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>{null}</QueryState>
      <OptimizationFeedback operation={operation} error={editor.error} />
      {dateField(["readyAt"], "本批可到装货节点时间", disabled || editor.busy)}{numericField(["handlingMinutes"], "装卸作业分钟", disabled || editor.busy)}
      {numericField(["bufferMinutes"], "必要缓冲分钟", disabled || editor.busy)}{noteField(["handlingEvidence"], "本次时间与作业依据", disabled || editor.busy)}
      <Form.Item name="sort" label="候选排序" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={[{ value: "earliest_arrival", label: "最早可核到达" }, { value: "lowest_known_cost", label: "最低已知成本" }]} /></Form.Item>
      {preview && <><CandidateFacts preview={preview} />{mode === "observe" && <Button disabled={disabled || editor.busy} onClick={() => setMode("save")}>核对后准备保存</Button>}</>}
      {operation.receipt && <Button onClick={() => navigate("optimization-detail", { enterpriseId, runId: operation.receipt!.runId })}>查看已保存方案</Button>}
    </CorePage>
  </Form>;
}
