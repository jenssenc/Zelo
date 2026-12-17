/** 处置只追加原办理；解除必须选择同窗口后续观察，服务端复验完整来源与准确修订。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, ListSection, QueryState, Select, Table, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordDetailLayout, RecordFacts } from "@rental-os/platform-admin/ui";
import { CapacityForecastPage, CapacityForecastSchema, type CapacityForecast, type ForecastOutcome } from "../../src/optimization/forecast-contracts";
import { ForecastFacts, ForecastFeedback, forecastActions, forecastAlerts, forecastStates, useForecastOperation } from "./forecast-shared";
import { at, destination, noteField, options, permit, useOptimizationNavigation } from "./shared";
import { ForecastClosureChoice, ForecastClosureFacts } from "./forecast-closure";
type Values = Record<string, unknown>;
type Replacement = { id: string; revision: number };
function ReplacementChoice({ previous, value, onChange, disabled }: { previous: CapacityForecast; value?: Replacement; onChange?(value?: Replacement): void; disabled: boolean }) {
  const { request, queryKey } = useCoreRequest(), [offset, setOffset] = useState(0);
  const query = useQuery({ queryKey: [...queryKey, "forecast-replacements", previous.enterpriseId, previous.id, offset], queryFn: async ({ signal }) =>
    CapacityForecastPage.parse(await request(`/enterprises/${previous.enterpriseId}/capacity-forecasts`, { signal, params: { offset, limit: 20 } })) });
  const rows = query.error ? [] : (query.data?.rows ?? []).filter(row => row.id !== previous.id && row.enterpriseId === previous.enterpriseId
    && Date.parse(row.createdAt) > Date.parse(previous.createdAt)
    && row.preview.scope.mode === previous.preview.scope.mode && row.preview.scope.unit === previous.preview.scope.unit
    && row.preview.scope.task === previous.preview.scope.task && row.preview.scope.region === previous.preview.scope.region
    && row.preview.scope.window.from === previous.preview.scope.window.from && row.preview.scope.window.until === previous.preview.scope.window.until
    && row.preview.scope.route?.from.id === previous.preview.scope.route?.from.id && row.preview.scope.route?.to.id === previous.preview.scope.route?.to.id);
  const choices = rows.map(row => ({ value: `${row.id}:${row.revision}`, label: `${at(row.createdAt)} · ${forecastAlerts[row.preview.alert]} · 修订${row.revision}` }));
  const selected = value ? `${value.id}:${value.revision}` : undefined;
  if (selected && !choices.some(row => row.value === selected)) choices.push({ value: selected, label: "已选后续观察，提交时重新核对" });
  return <><Select aria-label="后续观察" allowClear value={selected} disabled={disabled || Boolean(query.error)} options={choices}
    onChange={(key?: string) => { const row = rows.find(row => `${row.id}:${row.revision}` === key); onChange?.(row ? { id: row.id, revision: row.revision } : undefined); }} />
    <Button disabled={disabled || offset === 0 || query.isFetching} onClick={() => setOffset(offset - 20)}>上一页</Button>
    <Button disabled={disabled || query.isFetching || offset + 20 >= (query.data?.total ?? 0)} onClick={() => setOffset(offset + 20)}>下一页</Button>
    <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
    {!query.isPending && !query.error && !rows.length && <Alert type="info" title="本页没有同窗口的后续观察" description="可查看下一页，或先按本预测范围保存一次新观察。" />}</>;
}
export function CapacityForecastDetail() { const { params } = useOptimizationNavigation(); return <Detail key={`${params.enterpriseId}:${params.forecastId}`} />; }
function Detail() {
  const { params, can, navigate } = useOptimizationNavigation(), { enterpriseId, forecastId } = params, { request, queryKey } = useCoreRequest();
  const [form] = Form.useForm<Values>(), [mode, setMode] = useState<"handle" | "resolve" | "close">("handle"), operation = useForecastOperation(enterpriseId, forecastId);
  const query = useQuery({ queryKey: [...queryKey, "capacity-forecast", enterpriseId, forecastId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = CapacityForecastSchema.parse(await request(`/enterprises/${enterpriseId}/capacity-forecasts/${forecastId}`, { signal }));
    if (value.enterpriseId !== enterpriseId || value.id !== forecastId) throw new Error("原预测范围不符"); return value;
  } });
  const value = query.error ? undefined : query.data, disabled = !value || value.state === "resolved" || !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, permissions: permit("optimization:manage"), disabled, onSave: async values => {
    const replacement = values.replacement as Replacement | undefined, outcome = values.outcome as ForecastOutcome | undefined;
    if (mode === "resolve" && !replacement) throw new Error("请先选择同窗口的后续观察");
    if (mode === "close" && (!outcome || outcome.status !== "ready" || outcome.forecastId !== forecastId || outcome.forecastRevision !== value!.revision)) throw new Error("请先核对并选择当前原履约结案依据");
    return operation.execute(`/enterprises/${enterpriseId}/capacity-forecasts/${mode}/${forecastId}`, { expectedRevision: value!.revision, evidence: values.evidence,
      ...(mode === "handle" ? { action: values.action } : mode === "close" ? { observedBasisHash: outcome!.basisHash } : { replacementId: replacement!.id, expectedReplacementRevision: replacement!.revision }) });
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业预测", slot: "navigation", to: destination("capacity-forecast-list", { enterpriseId }) }];
  if (value && can("optimization:manage") && value.state !== "resolved") actions.push({ id: "submit", kind: "command", label: mode === "handle" ? "记录处置" : mode === "close" ? "核对并结案" : "核对并解除", disabled,
    permissions: permit("optimization:manage"), confirmation: mode === "handle" ? "确认记录本次处置？运输变更须在对应业务中办理。" : mode === "close" ? "确认按原已完或取消事实结案？系统会重核原责任与占用，保留历史预警。" : "确认按所选后续观察解除预警？系统会重新核对来源和解除条件。",
    execute: async () => { const result = await editor.submit(await form.validateFields()); editor.markClean(); return result; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={{ action: "observe" }} {...editor.formProps}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <RecordDetailLayout title="供需预测与处置" onBack={() => navigate("capacity-forecast-list", { enterpriseId })} header={<CorePage title="供需预测与处置" actions={actions}>{null}</CorePage>}>
      <ForecastFeedback operation={operation} error={editor.error} />
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{value && <>
        <RecordFacts items={[{ key: "state", label: "办理状态", value: forecastStates[value.state] }, { key: "revision", label: "修订", value: value.revision },
          { key: "created", label: "保存时间", value: at(value.createdAt) }, { key: "note", label: "保存说明", value: value.evidence, wide: true }]} />
        {value.state !== "resolved" && can("optimization:manage") && <ListSection title="本次办理">
          <Select aria-label="预警办理方式" value={mode} disabled={disabled || editor.busy} options={[{ value: "handle", label: "记录处置" }, { value: "resolve", label: "核对解除" }, { value: "close", label: "过窗履约结案" }]}
            onChange={next => { setMode(next); form.resetFields(); }} />
          {mode === "handle" ? <Form.Item name="action" label="处置类型" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={options(forecastActions)} /></Form.Item>
            : mode === "resolve" ? <Form.Item name="replacement" label="同窗口后续观察" rules={[{ required: true }]}><ReplacementChoice previous={value} disabled={disabled || editor.busy} /></Form.Item>
              : <Form.Item name="outcome" rules={[{ required: true, message: "请先核对并选择已完结果" }]}><ForecastClosureChoice previous={value} disabled={disabled || editor.busy} /></Form.Item>}
          {noteField(["evidence"], "处置依据", disabled || editor.busy)}
          <Button disabled={operation.busy || operation.unknown || editor.busy || editor.dirty} onClick={() => navigate("capacity-forecast-followup", { enterpriseId, forecastId })}>按本范围重新观察</Button>
        </ListSection>}
        {value.resolution && <ListSection title="解除依据"><RecordFacts items={[
          { key: "at", label: "解除时间", value: at(value.resolution.at) }, { key: "evidence", label: "依据", value: value.resolution.evidence, wide: true }
        ]} /><Button onClick={() => navigate("capacity-forecast-detail", { enterpriseId, forecastId: value.resolution!.forecastId })}>查看后续观察</Button></ListSection>}
        {value.closure && <ListSection title="履约结案依据"><RecordFacts items={[
          { key: "at", label: "结案时间", value: at(value.closure.at) }, { key: "evidence", label: "依据", value: value.closure.evidence, wide: true }
        ]} /><ForecastClosureFacts outcome={value.closure.outcome} /></ListSection>}
        <ListSection title="处置记录"><Table rowKey={row => `${row.at}:${row.by}`} dataSource={value.handling} pagination={{ pageSize: 10 }} columns={[
          { title: "时间", key: "at", render: (_, row) => at(row.at) }, { title: "类型", key: "action", render: (_, row) => forecastActions[row.action] },
          { title: "办理人", dataIndex: "by" }, { title: "依据", dataIndex: "evidence" }
        ]} /></ListSection>
        <ForecastFacts preview={value.preview} />
      </>}</QueryState>
      {operation.receipt && <Button onClick={async () => { await query.refetch({ throwOnError: true }); operation.prepareNext(); form.resetFields(); }}>读取当前版本</Button>}
    </RecordDetailLayout>
  </Form>;
}
