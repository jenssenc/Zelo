/** 企业默认排序沿原政策权限确认，页面不授自动执行权；旧观察继续保留固定版本。 */
import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { Alert, CorePage, Form, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { RoutePreferenceDefinition, RoutePreferenceLookup, RoutePreferenceReceipt, RoutePreferenceReceiptLookup } from "../../src/optimization/route-preference-contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
import { at, destination, noteField, numericField, options, permit, useOptimizationNavigation } from "./shared";
import { routeSorts } from "./route-shared";
type Values = Record<string, unknown>;
export function RoutePreferencesPage() { const { params } = useOptimizationNavigation(); return <Preferences key={params.enterpriseId} />; }
function Preferences() {
  const { params } = useOptimizationNavigation(), { enterpriseId } = params, { request, queryKey } = useCoreRequest(), [form] = Form.useForm<Values>(), initialized = useRef(false);
  const operation = useMultimodalOriginalOperation({ module: "optimization-route-preference", receipt: RoutePreferenceReceipt.parse, lookup: RoutePreferenceReceiptLookup.parse,
    identity: value => ({ id: value.routePreferenceId, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, enterpriseId, enterpriseId);
  const query = useQuery({ queryKey: [...queryKey, "route-preference", enterpriseId], meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
    const value = RoutePreferenceLookup.parse(await request(`/enterprises/${enterpriseId}/route-preferences`, { signal }));
    if (value.status === "configured" && value.value.enterpriseId !== enterpriseId) throw new Error("企业排序配置范围不符"); return value;
  } });
  const original = !query.error && query.data?.status === "configured" ? query.data.value : undefined;
  const disabled = !query.data || Boolean(query.error) || query.isFetching || operation.unknown || operation.busy || !operation.ready || Boolean(operation.receipt);
  const editor = useCoreForm({ form, disabled, permissions: permit("optimization:policy-manage"), onSave: async values => {
    const definition = RoutePreferenceDefinition.parse({ sort: values.sort, weights: values.sort === "weighted" ? values.weights : null, maxLegs: values.maxLegs, bufferMinutes: values.bufferMinutes });
    const result = await operation.execute(`/enterprises/${enterpriseId}/route-preferences`, { expectedRevision: original?.revision ?? 0, definition, evidence: values.evidence }); editor.markClean(); return result;
  } });
  useEffect(() => { if (initialized.current || !query.data || query.error) return; if (original) form.setFieldsValue({ ...original.definition, evidence: "" }); initialized.current = true; editor.markClean(); }, [query.data, query.error]);
  const sort = Form.useWatch("sort", form), actions: CoreAdminPageAction<Values>[] = [{ id: "back", kind: "navigate", label: "企业线路观察", slot: "navigation", to: destination("route-search-list", { enterpriseId }) }];
  if (operation.unknown) actions.push({ id: "recover", kind: "command", label: "核对原配置保存", execute: async () => { const result = await operation.reconcile(); editor.markClean(); return result; } });
  else if (operation.receipt) actions.push({ id: "refresh", kind: "command", label: "读取已保存配置", execute: async () => { initialized.current = false; await query.refetch({ throwOnError: true }); operation.prepareNext(); } });
  else actions.push({ id: "save", kind: "save", label: "确认企业排序默认配置", form, onSave: editor.submit, disabled, permissions: permit("optimization:policy-manage"), emphasis: "primary" });
  return <Form form={form} layout="vertical" {...editor.formProps}><UnsavedChangesGuard dirty={editor.dirty || operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="企业线路排序默认配置" summary="线路观察可选择本配置或本次设置；配置变更不会改写历史观察。" actions={actions}>
      <QueryState loading={query.isPending} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{null}</QueryState>
      {operation.unknown && <Alert type="warning" title="原保存结果待核" description={`保留操作号 ${operation.operationId}`} />}
      {Boolean(editor.error || operation.failure) && !operation.unknown && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(editor.error || operation.failure)} />}
      {!query.error && query.data?.status === "not_configured" && <Alert type="info" title="企业尚未确认默认配置" description="请明确排序、权重及搜索范围。" />}
      {original && <RecordFacts items={[{ key: "version", label: "当前版本", value: original.revision }, { key: "by", label: "确认人", value: original.confirmedBy },
        { key: "at", label: "确认时间", value: at(original.confirmedAt) }, { key: "reason", label: "确认依据", value: original.evidence, wide: true }]} />}
      <Form.Item name="sort" label="默认排序" rules={[{ required: true }]}><Select disabled={disabled || editor.busy} options={options(routeSorts)} /></Form.Item>
      {sort === "weighted" && <>{numericField(["weights", "arrival"], "到达权重（0～100）", disabled || editor.busy)}{numericField(["weights", "cost"], "成本权重（0～100）", disabled || editor.busy)}
        {numericField(["weights", "transfers"], "中转权重（0～100，三项合计100）", disabled || editor.busy)}</>}
      {numericField(["maxLegs"], "最多运输段（1～12）", disabled || editor.busy)}{numericField(["bufferMinutes"], "每段缓冲（分钟）", disabled || editor.busy)}
      {noteField(["evidence"], "企业确认依据", disabled || editor.busy)}
    </CorePage></Form>;
}
