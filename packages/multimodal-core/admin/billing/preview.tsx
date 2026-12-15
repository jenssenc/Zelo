/** 试算只调用原Core计算，不在客户端重新计价；未知行及未税、税额、含税额分别展示。 */
import { useState } from "react";
import { useCorePageHost } from "@rental-os/platform-admin/core";
import { useQuery } from "@tanstack/react-query";
import type { Dayjs } from "dayjs";
import { Alert, CorePage, Form, Input, ListSection, QueryState, Table, useCoreForm, useCoreRequest } from "@rental-os/platform-admin/core";
import { DataTableMoney, DatePicker, FormSection, RecordFacts } from "@rental-os/platform-admin/ui";
import { CalculateBilling, PricingRuleSchema, type BillingCalculation } from "../../src/billing/contracts";
import { MULTIMODAL_BILLING_HTTP as HTTP } from "../../src/billing/http";
import { columnRole, StatusPill, TabularText } from "../list-ui";
import { billingPath, destination, permit, unitLabels, useBillingNavigation } from "./shared";
type Values = { quantity?: string; weightTonnes?: string; actualWeightKg?: string; volumeCubicMetres?: string; distanceKm?: string;
  storagePeriod?: [Dayjs | null, Dayjs | null]; evidence: string };
export function BillingPreviewPage() {
  const { params } = useBillingNavigation(), { enterpriseId, recordId } = params, { request, queryKey } = useCoreRequest();
  const fromList = useCorePageHost().page.definition.id === "billing-list-preview";
  const [form] = Form.useForm<Values>(), [result, setResult] = useState<BillingCalculation>();
  const rule = useQuery({ meta: { liveRefresh: false }, queryKey: [...queryKey, "billing-preview-rule", enterpriseId, recordId],
    queryFn: async ({ signal }) => PricingRuleSchema.parse(await request(billingPath(enterpriseId, "rules", recordId), { signal })) });
  const current = rule.isSuccess && !rule.isFetching && !rule.isPlaceholderData ? rule.data : undefined;
  const unavailable = current?.state !== "published" || !current.snapshot;
  const editor = useCoreForm({ form, permissions: permit("billing:calculate"), disabled: unavailable,
    onSave: async values => {
      if (unavailable) throw new Error("请先读取当前计费规则");
      const body = CalculateBilling.parse({ direction: rule.data!.direction, lines: [{ lineId: "preview", ruleId: recordId, measurements: {
        quantity: values.quantity || null, weightTonnes: values.weightTonnes || null, actualWeightKg: values.actualWeightKg || null,
        volumeCubicMetres: values.volumeCubicMetres || null, distanceKm: values.distanceKm || null,
        storageStart: values.storagePeriod?.[0]?.toISOString() ?? null, storageEnd: values.storagePeriod?.[1]?.toISOString() ?? null, evidence: values.evidence } }] });
      const value = HTTP.calculateBilling.response.parse(await request(`/enterprises/${enterpriseId}/billing/calculate`, { method: "post", data: body, retryAuthentication: false }));
      setResult(value); return value;
    } });
  const unit = rule.data?.unit;
  const field = (name: keyof Values, label: string) => <Form.Item name={name} label={label} extra="未知留空，实际为零时填写0。"
    rules={[{ pattern: /^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, message: "填写非负十进制数" }]}><Input inputMode="decimal" disabled={editor.busy} /></Form.Item>;
  return <Form form={form} layout="vertical" {...editor.formProps} onValuesChange={(...args) => { setResult(undefined); editor.formProps.onValuesChange?.(...args); }}>

    <CorePage<Values> summary={rule.data ? `${rule.data.name} · v${rule.data.version} · ${unitLabels[rule.data.unit]}` : undefined}
      actions={[{ id: "back", kind: "navigate", label: fromList ? "返回计费规则列表" : "返回规则详情", slot: "navigation", to: fromList ? destination("billing-rules", { enterpriseId }) : destination("billing-rules-detail", { enterpriseId, recordId }) },
        { id: "calculate", kind: "save", presentation: { control: "button" }, pending: editor.busy, label: "计算费用", emphasis: "primary", form, onSave: editor.submit, permissions: permit("billing:calculate"), disabled: unavailable || editor.busy }]}>
      <QueryState loading={rule.isPending} error={rule.error} onRetry={() => rule.refetch({ throwOnError: true })}>{null}</QueryState>
      {current && unavailable ? <Alert type="warning" title="该版本无法试算" description="请选择已发布且保留计费依据的规则版本。" /> : <Alert type="info" title="费用预估" description="试算不保存报价，不确认实际应收应付，也不占用优惠或资金。" />}
      {Boolean(editor.error) && <Alert type="error" title="本次费用未能计算，请核对输入、规则及当前权限" />}
      {(!current || !unavailable) && <FormSection title="本次计费依据">
        {unit && ["piece", "container", "vehicle", "trip", "container_day"].includes(unit) && field("quantity", "件、箱、车或趟数")}
        {unit && ["tonne", "tonne_km", "tonne_day"].includes(unit) && field("weightTonnes", "重量（吨）")}
        {unit === "chargeable_kg" && field("actualWeightKg", "实际重量（千克）")}
        {unit && ["cubic_metre", "cubic_metre_day", "chargeable_kg"].includes(unit) && field("volumeCubicMetres", "体积（立方米）")}
        {unit === "tonne_km" && field("distanceKm", "可信里程（公里）")}
        {unit?.endsWith("_day") && <Form.Item name="storagePeriod" label="仓储计费期间" extra={`${rule.data?.storage?.startBasis} → ${rule.data?.storage?.endBasis}`}><DatePicker.RangePicker showTime disabled={editor.busy} /></Form.Item>}
        <Form.Item name="evidence" label="数量、里程或固定收费依据" rules={[{ required: true }, { max: 2000 }]}><Input.TextArea disabled={editor.busy} /></Form.Item>
      </FormSection>}
      {!unavailable && result && <ListSection title="试算结果"><Alert type={result.status === "ready" ? "success" : "warning"} title={result.status === "ready" ? "费用试算完成" : "费用依据待齐，暂不能确定总额"} />
        {result.totals && <RecordFacts items={[{ key: "net", label: "未税金额", value: <DataTableMoney formatted={`CNY ${result.totals.net}`} /> },
          { key: "tax", label: "税额", value: <DataTableMoney formatted={`CNY ${result.totals.tax}`} /> },
          { key: "gross", label: "含税金额", value: <DataTableMoney formatted={`CNY ${result.totals.gross}`} /> }]} />}
        <Table rowKey="lineId" dataSource={result.lines} pagination={false} columns={[
          { title: "计费量", key: "quantity", ...columnRole.code(140), render: (_, row) => <TabularText>{row.status === "ready" ? `${row.quantity} ${unitLabels[row.unit]}` : "待核"}</TabularText> },
          { title: "计费明细", key: "basis", ...columnRole.primary(260), render: (_, row) => row.status === "ready" ? row.steps.map(step => `${step.label}：${step.quantity} × ${step.unitPrice}`).join("；") : row.reasons.join("；") },
          { title: "最低收费", key: "minimum", ...columnRole.status(104), render: (_, row) => row.status === "ready" ? <StatusPill tone={row.minimumApplied ? "info" : "neutral"}>{row.minimumApplied ? "已应用" : "未触发"}</StatusPill> : <StatusPill tone="warning">待核</StatusPill> },
          { title: "含税金额", key: "amount", ...columnRole.money(132), render: (_, row) => <DataTableMoney formatted={row.status === "ready" ? `CNY ${row.amounts.gross}` : "待核"} /> }
        ]} /></ListSection>}
    </CorePage>
  </Form>;
}
