/** 原合同范围搜索；字段改变撤下结果，保存复验来源并沿原唯一操作恢复。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, Button, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { OrderDocumentSchema, type Order } from "../../src/orders/contracts";
import { PreviewRouteSearch, RouteSearchPreview } from "../../src/optimization/route-contracts";
import { RoutePreferenceLookup } from "../../src/optimization/route-preference-contracts";
import { RouteSearchFacts, RouteSearchFeedback, routeSorts, useRouteSearchOperation } from "./route-shared";
import { destination, noteField, numericField, options, permit, useOptimizationNavigation } from "./shared";
type Values = Record<string, unknown>;
export function RouteSearchEditor() { const { params } = useOptimizationNavigation(); return <Opening key={`${params.enterpriseId}:${params.orderId}`} />; }
function Opening() {
  const { params } = useOptimizationNavigation(), { enterpriseId, orderId } = params, { request, queryKey } = useCoreRequest();
  const query = useQuery({ queryKey: [...queryKey, "route-search-order", enterpriseId, orderId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = OrderDocumentSchema.parse(await request(`/enterprises/${enterpriseId}/orders/order/${orderId}`, { signal }));
    if (value.kind !== "order" || value.value.id !== orderId || value.value.enterpriseId !== enterpriseId) throw new Error("原合同范围不符"); return value.value;
  } });
  return <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{query.data && !query.error && <Editor key={query.data.revision} order={query.data} />}</QueryState>;
}
function Editor({ order }: { order: Order }) {
  const { navigate, can } = useOptimizationNavigation(), { request, queryKey } = useCoreRequest(), enterpriseId = order.enterpriseId;
  const [preference, setPreference] = useState<PreviewRouteSearch["preference"]>();
  const preferences = useQuery({ queryKey: [...queryKey, "route-preference", enterpriseId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = RoutePreferenceLookup.parse(await request(`/enterprises/${enterpriseId}/route-preferences`, { signal }));
    if (value.status === "configured" && value.value.enterpriseId !== enterpriseId) throw new Error("原企业配置不符"); return value;
  } });
  const [form] = Form.useForm<Values>(), sort = Form.useWatch("sort", form), operation = useRouteSearchOperation(enterpriseId), [preview, setPreview] = useState<RouteSearchPreview>(), [mode, setMode] = useState<"observe" | "save">("observe");
  const disabled = !operation.ready || operation.busy || operation.unknown || Boolean(operation.receipt);
  const editor = useCoreForm({ form, disabled, permissions: permit(mode === "observe" ? "optimization:read" : "optimization:manage"), onSave: async values => {
    const input = PreviewRouteSearch.parse({ orderId: order.id, expectedOrderRevision: order.revision, ...(preference ? { preference } : {}), sort: values.sort, weights: values.sort === "weighted" ? values.weights : null,
      maxLegs: values.maxLegs, bufferMinutes: values.bufferMinutes, evidence: values.basisEvidence });
    if (mode === "observe") {
      const value = RouteSearchPreview.parse(await request(`/enterprises/${enterpriseId}/route-search/preview`, { method: "post", data: input }));
      if (value.enterpriseId !== enterpriseId || JSON.stringify(value.request) !== JSON.stringify(input)) throw new Error("线路观察返回范围不符"); setPreview(value); return value;
    }
    if (!preview || JSON.stringify(preview.request) !== JSON.stringify(input)) throw new Error("请先观察当前搜索条件");
    return operation.execute(`/enterprises/${enterpriseId}/route-search`, { request: input, observedBasisHash: preview.basisHash, evidence: values.evidence });
  } });
  const actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业线路观察", slot: "navigation", to: destination("route-search-list", { enterpriseId }) }];
  if (mode === "observe") actions.push({ id: "observe", kind: "save", label: "搜索原线路组合", form, onSave: editor.submit, disabled, permissions: permit("optimization:read"), emphasis: "primary" });
  else actions.push({ id: "save", kind: "command", label: "保存本次观察", disabled: disabled || !preview, permissions: permit("optimization:manage"), confirmation: "确认复验原来源并保存线路观察？",
    execute: async () => { const value = await editor.submit(await form.validateFields()); editor.markClean(); return value; } });
  if (operation.unknown) actions.push({ id: "reconcile", kind: "command", label: "核对原结果", disabled: operation.busy, execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={{ sort: "earliest_arrival", maxLegs: 6, bufferMinutes: 0 }} {...editor.formProps}
    onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); if (Object.keys(changed).some(key => ["sort", "weights", "maxLegs", "bufferMinutes"].includes(key))) setPreference(undefined);
      if (Object.keys(changed).some(key => key !== "evidence")) { setPreview(undefined); setMode("observe"); } }}>
    <UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="观察替代线路" summary={order.internalNumber} actions={actions}>
      <RouteSearchFeedback operation={operation} error={editor.error} />
      <Alert type="info" title={preference ? `使用企业配置 · 版本 ${preference.revision}` : "使用本次排序设置"} />
      <QueryState loading={preferences.isPending} error={preferences.error} onRetry={() => preferences.refetch({ throwOnError: true })}>{null}</QueryState>
      {!preferences.error && preferences.data?.status === "configured" && <Button disabled={disabled || editor.busy || preferences.isFetching} onClick={() => {
        if (preferences.data?.status !== "configured") return; const value = preferences.data.value;
        form.setFieldsValue(value.definition); setPreference({ id: value.id, revision: value.revision }); setPreview(undefined); setMode("observe");
      }}>使用企业已确认默认配置</Button>}
      <Form.Item name="sort" label="候选排序" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={options(routeSorts)} /></Form.Item>
      {sort === "weighted" && <>{numericField(["weights", "arrival"], "到达权重（0～100）", disabled || editor.busy)}{numericField(["weights", "cost"], "成本权重（0～100）", disabled || editor.busy)}
        {numericField(["weights", "transfers"], "中转权重（0～100，三项合计100）", disabled || editor.busy)}</>}
      {numericField(["maxLegs"], "最多运输段（1～12）", disabled || editor.busy)}
      {numericField(["bufferMinutes"], "每段衔接缓冲（分钟）", disabled || editor.busy)}
      {noteField(["basisEvidence"], "本次搜索和缓冲依据", disabled || editor.busy)}
      {noteField(["evidence"], "保存说明", disabled || editor.busy, mode === "save")}
      {preview && <><RouteSearchFacts preview={preview} />{mode === "observe" && can("optimization:manage") && <Button disabled={disabled || editor.busy} onClick={() => setMode("save")}>准备保存</Button>}</>}
      {operation.receipt && <Button onClick={() => navigate("route-search-detail", { enterpriseId, routeSearchId: operation.receipt!.routeSearchId })}>查看已保存观察</Button>}
    </CorePage>
  </Form>;
}
