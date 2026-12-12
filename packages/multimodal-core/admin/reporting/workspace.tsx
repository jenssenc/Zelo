/** 集中报表查询页支持原业务时区、期间与企业/监管范围，原报告保存复用唯一操作收据。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import type { z } from "zod";
import { Alert, CorePage, Form, Input, QueryState, Select, UnsavedChangesGuard, useCoreForm, useCoreRequest, useCoreSession, type CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { FormSection } from "@rental-os/platform-admin/ui";
import { ReportOutputSchema, ReportQuery } from "../../src/reporting/contracts";
import { ReportingReceiptSchema } from "../../src/reporting/receipts";
import { businessWeekWindow } from "../../src/reporting/time-window";
import { enterpriseOperationFailure, useEnterpriseOperation } from "../operations";
import { ReportingOutput } from "./view";
import { destination, permit, reportPath, useReportingNavigation, type ReportingAdminContext } from "./shared";
type Values = { from: string; until: string; timeZone: string; cutoff: string; scope: "enterprise" | "supervision"; customerId?: string; routeId?: string; mode?: string; region?: string; comparisonFrom?: string; comparisonUntil?: string };
export function ReportingWorkspace({ context, direct }: { context?: ReportingAdminContext; direct?: string }) {
  const { params } = useReportingNavigation(), { queryKey } = useCoreRequest(); return <Workspace key={JSON.stringify([queryKey, params, direct])} context={context} direct={direct} />;
}
function Workspace({ context, direct }: { context?: ReportingAdminContext; direct?: string }) {
  const { params, can, observer } = useReportingNavigation(), enterpriseId = direct ?? params.enterpriseId, { request, queryKey } = useCoreRequest(), session = useCoreSession(), [form] = Form.useForm<Values>(), operation = useEnterpriseOperation(enterpriseId);
  const [target, setTarget] = useState<{ query: z.infer<typeof ReportQuery>; scope: Values["scope"]; attempt: number }>();
  const initial = context ? { ...businessWeekWindow(new Date(), context.timeZone), cutoff: new Date().toISOString(), scope: "enterprise" as const } : undefined;
  const editor = useCoreForm({ form, permissions: permit("reporting:read"), disabled: !context, onSave: async values => {
    const filter = Object.fromEntries(["customerId", "routeId", "mode", "region"].filter(key => values[key as keyof Values]).map(key => [key, values[key as keyof Values]]));
    const query = ReportQuery.parse({ from: values.from, until: values.until, timeZone: values.timeZone, cutoff: values.cutoff, filter,
      comparison: values.comparisonFrom || values.comparisonUntil ? { from: values.comparisonFrom, until: values.comparisonUntil, timeZone: values.timeZone } : null });
    // 每次人工核对都读取原来源；同一查询参数不能只重用上次缓存。
    setTarget(previous => ({ query, scope: values.scope, attempt: (previous?.attempt ?? 0) + 1 }));
  } });
  const query = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "report-preview", enterpriseId, target], enabled: Boolean(target), queryFn: async ({ signal }) => {
    const value = ReportOutputSchema.parse(await request(reportPath(enterpriseId, target!.scope === "supervision" ? "supervision" : "preview"), { method: "post", data: target!.query, signal, retryAuthentication: false }));
    if (value.scope.tenantId !== session.data?.tenantId || target!.scope === "supervision" && !value.scope.supervision
      || target!.scope === "enterprise" && (value.scope.enterpriseIds.length !== 1 || value.scope.enterpriseIds[0] !== enterpriseId)
      || JSON.stringify(value.query) !== JSON.stringify(target!.query)) throw new Error("返回的报表与本次企业、读取范围或查询口径不一致，请重新核对");
    return value;
  } });
  const ready = query.isSuccess && !query.isPlaceholderData && query.fetchStatus === "idle";
  const receipt = operation.receipt ? ReportingReceiptSchema.parse(operation.receipt) : undefined;
  const actions: CoreAdminPageAction<Values>[] = [
    ...(direct ? [] : [{ id: "back", kind: "navigate" as const, label: "选择企业", slot: "navigation" as const, to: destination("reporting") }]),
    { id: "periods", kind: "navigate", label: "期间损益资料", to: destination("reporting-records", { enterpriseId, kind: "periods" }) },
    { id: "reports", kind: "navigate", label: "已保存周期报告", to: destination("reporting-records", { enterpriseId, kind: "reports" }) },
    { id: "cases", kind: "navigate", label: "监管说明事项", to: destination("reporting-records", { enterpriseId, kind: "supervision-cases" }) },
    { id: "policies", kind: "navigate", label: "绩效权重", to: destination("reporting-records", { enterpriseId, kind: "performance-policies" }) },
    { id: "reviews", kind: "navigate", label: "奖励与改进确认", to: destination("reporting-records", { enterpriseId, kind: "performance-reviews" }) },
    { id: "query", kind: "save", presentation: { control: "button" }, pending: editor.busy, label: "按范围核对指标", emphasis: "primary", form, onSave: editor.submit, disabled: !context }
  ];
  if (can("reporting:reports") && target?.scope === "enterprise" && query.data && !operation.receipt) actions.push({ id: "save-report", kind: "command", label: "保存本次周期报告", intent: "review", permissions: permit("reporting:reports"),
    disabled: !ready || operation.busy || operation.unknown || !operation.ready, execute: () => {
      if (!ready) throw new Error("请先完成本次报表核对后再保存");
      return operation.execute(reportPath(enterpriseId, "reports"), {
        kind: target.query.filter.mode ?? "overview", title: `${target.query.filter.mode ?? "综合"}周期报告`, query: target.query, evidence: "财务按当前查询参数保存原来源截止报告" });
    } });
  if (operation.unknown) actions.push({ id: "receipt", kind: "command", label: "核对原保存结果", intent: "review", execute: () => operation.reconcile() });
  return <Form form={form} layout="vertical" initialValues={initial} {...editor.formProps} onValuesChange={(changed, values) => { editor.formProps.onValuesChange?.(changed, values); setTarget(undefined); }}><UnsavedChangesGuard dirty={operation.unknown} busy={editor.busy || operation.busy} />
    <CorePage title="企业与政府统计报表" actions={actions}>
      {!context && <Alert type="warning" title="原业务时区尚未接入" description="统计周须以业务时区周一零时起算。" />}
      {Boolean(editor.error || operation.failure) && <Alert type="error" title="查询或保存未完成" description={enterpriseOperationFailure(editor.error || operation.failure)} />}
      {receipt && <Alert type="success" title="已保存原周期报告" description={receipt.operationId} />}
      <FormSection title="统计口径"><Form.Item name="scope" label="当前读取范围" rules={[{ required: true }]}><Select options={[{ value: "enterprise", label: observer ? "所选物流企业" : "本企业" }, ...(can("supervision:read") ? [{ value: "supervision", label: "全市监管统计" }] : [])]} /></Form.Item>
        {[["from", "开始时间（含时区）"], ["until", "结束时间（不含）"], ["cutoff", "来源截止时间"], ["timeZone", "业务时区"]].map(([name, label]) => <Form.Item key={name} name={name} label={label} rules={[{ required: true }]}><Input /></Form.Item>)}
        {[["customerId", "客户"], ["routeId", "线路"], ["region", "区域"], ["comparisonFrom", "同比期间开始（可选）"], ["comparisonUntil", "同比期间结束（可选）"]].map(([name, label]) => <Form.Item key={name} name={name} label={label}><Input /></Form.Item>)}
        <Form.Item name="mode" label="运输方式"><Select allowClear options={[{ value: "road", label: "公路" }, { value: "rail", label: "铁路" }, { value: "water", label: "水运" }, { value: "air", label: "航空" }, { value: "transfer", label: "中转" }]} /></Form.Item>
      </FormSection>
      {target && <QueryState transitionKey={JSON.stringify([target, query.fetchStatus])} loading={query.isPending || query.isFetching || query.isPlaceholderData} error={query.error} onRetry={() => query.refetch({ throwOnError: true })}>{ready && query.data && <ReportingOutput value={query.data} />}</QueryState>}
      {target && query.fetchStatus === "paused" && <Alert type="info" title="报表查询已暂停" description="恢复连接后请重新核对，当前结果尚不能保存。" />}
    </CorePage>
  </Form>;
}
