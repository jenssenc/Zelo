/** 先只读观察，再沿原事务复验保存；范围改变即撤下旧结果，恢复只读原操作收据。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { CapacityForecastPreview, CapacityForecastSchema, PreviewCapacityForecast, type ForecastScope } from "../../src/optimization/forecast-contracts";
import { ReferenceSelect } from "../transport-resources/fields";
import { modeLabels, unitLabels } from "../transport-resources/shared";
import { ForecastFacts, ForecastFeedback, forecastTasks, useForecastOperation } from "./forecast-shared";
import { dateField, destination, noteField, options, permit, useOptimizationNavigation } from "./shared";
type Values = Record<string, unknown>;
export function CapacityForecastEditor() {
  const { params } = useOptimizationNavigation(); return <Opening key={`${params.enterpriseId}:${params.forecastId ?? "new"}`} />;
}
function Opening() {
  const { params } = useOptimizationNavigation(), { enterpriseId, forecastId } = params, { request, queryKey } = useCoreRequest();
  const source = useQuery({ queryKey: [...queryKey, "forecast-followup", enterpriseId, forecastId], enabled: Boolean(forecastId), meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = CapacityForecastSchema.parse(await request(`/enterprises/${enterpriseId}/capacity-forecasts/${forecastId}`, { signal }));
    if (value.enterpriseId !== enterpriseId || value.id !== forecastId) throw new Error("原预测范围不符"); return value;
  } });
  if (!forecastId) return <Editor />;
  return <QueryState loading={source.isPending} error={source.error} onRetry={() => source.refetch({ throwOnError: true })}>
    {source.data && !source.error && <Editor initial={source.data.preview.scope} />}
  </QueryState>;
}
function Editor({ initial }: { initial?: ForecastScope }) {
  const { params, navigate, can } = useOptimizationNavigation(), { enterpriseId } = params, { request } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [preview, setPreview] = useState<CapacityForecastPreview>(), [mode, setMode] = useState<"observe" | "save">("observe"), operation = useForecastOperation(enterpriseId);
  const disabled = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit(mode === "observe" ? "optimization:read" : "optimization:manage"), disabled, onSave: async values => {
    if (Boolean(values.fromNode) !== Boolean(values.toNode)) throw new Error("线路查询须同时选择起点与终点");
    const input = PreviewCapacityForecast.parse({ scope: { mode: values.mode, unit: values.unit, task: values.task, region: String(values.region ?? "").trim() || null,
      route: values.fromNode ? { from: values.fromNode, to: values.toNode } : null, window: { from: values.from, until: values.until } } });
    if (mode === "observe") {
      const value = CapacityForecastPreview.parse(await request(`/enterprises/${enterpriseId}/capacity-forecasts/preview`, { method: "post", data: input }));
      if (value.enterpriseId !== enterpriseId || JSON.stringify(value.scope) !== JSON.stringify(input.scope)) throw new Error("预测返回范围与当前选择不符");
      setPreview(value); return value;
    }
    if (!preview || JSON.stringify(preview.scope) !== JSON.stringify(input.scope)) throw new Error("请先观察当前查询范围");
    return operation.execute(`/enterprises/${enterpriseId}/capacity-forecasts`, { request: input, observedBasisHash: preview.basisHash, evidence: values.evidence });
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业预测", slot: "navigation", to: destination("capacity-forecast-list", { enterpriseId }) }];
  if (mode === "observe") actions.push({ id: "observe", kind: "save", label: "查看供需预测", form, onSave: editor.submit, disabled, permissions: permit("optimization:read"), emphasis: "primary" });
  else actions.push({ id: "save", kind: "command", label: "保存本次预测", disabled: disabled || !preview, permissions: permit("optimization:manage"),
    confirmation: "确认保存当前预测与依据？系统会重新核对来源。", execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={{ mode: initial?.mode ?? "road", unit: initial?.unit ?? "tonne", task: initial?.task ?? "all",
    region: initial?.region ?? "", from: initial?.window.from, until: initial?.window.until, fromNode: initial?.route?.from, toNode: initial?.route?.to }} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); if (Object.keys(changed).some(key => key !== "evidence")) { setPreview(undefined); setMode("observe"); } }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="运力供需预测" summary="按发运窗口查看本企业任务、确认能力和四期样本。" actions={actions}>
      <ForecastFeedback operation={operation} error={editor.error} />
      <Form.Item name="mode" label="运输方式" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={options(modeLabels)} /></Form.Item>
      <Form.Item name="unit" label="统计单位" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={options(unitLabels)} /></Form.Item>
      <Form.Item name="task" label="任务类型" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={options(forecastTasks)} /></Form.Item>
      <Form.Item name="region" label="起点区域" rules={[{ max: 160 }]}><Input disabled={disabled || editor.busy} placeholder="留空查看全部已登记区域" /></Form.Item>
      {dateField(["from"], "发运窗口开始", disabled || editor.busy)}{dateField(["until"], "发运窗口结束", disabled || editor.busy)}
      <Form.Item name="fromNode" label="线路起点（可选）"><ReferenceSelect kind="node" label="起点" disabled={disabled || editor.busy} /></Form.Item>
      <Form.Item name="toNode" label="线路终点（可选）"><ReferenceSelect kind="node" label="终点" disabled={disabled || editor.busy} /></Form.Item>
      {noteField(["evidence"], "本次保存说明", disabled || editor.busy, mode === "save")}
      {preview && <><ForecastFacts preview={preview} />{mode === "observe" && can("optimization:manage") && <Button disabled={disabled || editor.busy} onClick={() => setMode("save")}>准备保存本次观察</Button>}</>}
      {operation.receipt && <Button onClick={() => navigate("capacity-forecast-detail", { enterpriseId, forecastId: operation.receipt!.forecastId })}>查看已保存预测</Button>}
    </CorePage>
  </Form>;
}
