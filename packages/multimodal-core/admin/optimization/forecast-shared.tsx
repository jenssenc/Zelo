/** 预测页面复用公共HTTP和原操作恢复；显示原观察，不在客户端重算业务数量。 */
import { Alert, Button, DataTableText, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { CapacityForecastReceipt, CapacityForecastReceiptLookup, type CapacityForecastPreview } from "../../src/optimization/forecast-contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
import { modeLabels, unitLabels } from "../transport-resources/shared";
import { at, useOptimizationNavigation } from "./shared";
export const forecastStates = { open: "待处理", handling: "处理中", resolved: "已解除" };
export const forecastAlerts = { shortage: "运力不足", surplus: "运力富余", balanced: "供需持平", needs_review: "数据待核" };
export const forecastTasks = { all: "全部本方任务", self: "主承运自营", commission: "已接受受托任务", direct_contract: "直接签约任务" };
export const forecastActions = { supplement: "增补运力", reroute: "改线", reschedule: "改期", decline: "不采纳", observe: "跟进核查" };
export const forecastAmount = (value: string | null) => value === null ? "待核" : value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value;
export function useForecastOperation(enterpriseId: string, forecastId?: string) {
  return useMultimodalOriginalOperation({ module: "optimization", receipt: CapacityForecastReceipt.parse, lookup: CapacityForecastReceiptLookup.parse,
    identity: value => ({ id: value.forecastId, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, forecastId, enterpriseId);
}
export function ForecastFeedback({ operation, error }: { operation: ReturnType<typeof useForecastOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="预测办理已保存" />}
    {operation.unknown && <Alert type="warning" title="办理结果待核" description={`保留原操作号 ${operation.operationId}，请核对原结果。`} />}
    {!operation.unknown && Boolean(error || operation.failure) && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(error || operation.failure)} />}</>;
}
export function ForecastFacts({ preview }: { preview: CapacityForecastPreview }) {
  const { can, navigate } = useOptimizationNavigation(), unit = unitLabels[preview.scope.unit], enterpriseId = preview.enterpriseId;
  return <>
    <ListSection title="供需结果"><RecordFacts items={[
      { key: "scope", label: "统计范围", value: `${modeLabels[preview.scope.mode]} · ${preview.scope.region ?? "全部已登记区域"} · ${forecastTasks[preview.scope.task]}` },
      { key: "window", label: "发运窗口", value: `${at(preview.scope.window.from)} 至 ${at(preview.scope.window.until)}`, wide: true },
      { key: "observed", label: "数据截止", value: at(preview.evaluatedAt) }, { key: "alert", label: "供需情况", value: forecastAlerts[preview.alert] },
      { key: "known", label: `已确认任务量（${unit}）`, value: forecastAmount(preview.confirmedDemand) },
      { key: "dispatched", label: `已发运任务量（${unit}）`, value: forecastAmount(preview.dispatchedDemand) },
      { key: "pending-task", label: `待执行任务量（${unit}）`, value: forecastAmount(preview.pendingDemand) },
      { key: "baseline", label: `四期历史基准（${unit}）`, value: forecastAmount(preview.baseline) },
      { key: "expected", label: `预计总需求（${unit}）`, value: forecastAmount(preview.expectedDemand) },
      { key: "declared", label: `申报能力（${unit}）`, value: forecastAmount(preview.supply.declared) },
      { key: "confirmed", label: `确认能力（${unit}）`, value: forecastAmount(preview.supply.confirmed) },
      { key: "stopped", label: `停用能力（${unit}）`, value: forecastAmount(preview.supply.unavailable) },
      { key: "available", label: `可供总量（${unit}）`, value: forecastAmount(preview.supply.totalAvailable) },
      { key: "gap", label: `缺口（${unit}，负数为富余）`, value: forecastAmount(preview.gap) },
      { key: "occupied", label: `原有效占用（${unit}）`, value: forecastAmount(preview.supply.occupied) },
      { key: "remaining", label: `扣占用后剩余（${unit}）`, value: forecastAmount(preview.supply.remaining) },
      { key: "pending", label: `待确认订舱（${unit}）`, value: forecastAmount(preview.supply.awaitingConfirmation) }
    ]} />
      <Alert type={preview.status === "estimated" ? "info" : "warning"} title={preview.status === "insufficient_samples" ? "历史不足四期，当前仅比较已确认任务与供给" : preview.status === "incomplete_source" ? "存在未核实来源" : "按四个完整周期均值预测"}
        description="预计总需求取本窗口已确认任务与历史基准的较大值；已发运、待执行、占用和待确认订舱另列。统计本企业已登记的分段任务量，不代表新增货源。" />
    </ListSection>
    <ListSection title={`历史样本（${preview.sampleCount}/4）`}><Table dataSource={preview.periods} rowKey={row => row.window.from} pagination={false} columns={[
      { title: "周期开始", key: "from", render: (_, row) => at(row.window.from) }, { title: "周期结束", key: "until", render: (_, row) => at(row.window.until) },
      { title: `需求（${unit}）`, key: "quantity", render: (_, row) => forecastAmount(row.quantity) },
      { title: "完整性", key: "coverage", render: (_, row) => ({ complete: "完整", incomplete: "资料不足", not_connected: "来源未接" })[row.coverage] }
    ]} /></ListSection>
    {preview.missing.length > 0 && <ListSection title="待核事项"><Table dataSource={preview.missing.map((message, index) => ({ message, index }))} rowKey="index"
      pagination={{ pageSize: 10 }} columns={[{ title: "来源限制", dataIndex: "message" }]} /></ListSection>}
    <ListSection title="本窗口任务来源"><Table dataSource={preview.demandDetails} rowKey="key" pagination={{ pageSize: 20 }} columns={[
      { title: "运输段", key: "name", render: (_, row) => <DataTableText primary={row.title} secondary={`修订 ${row.reference.revision}`} /> },
      { title: "任务类型", key: "type", render: (_, row) => forecastTasks[row.task] }, { title: "计划发运", key: "at", render: (_, row) => at(row.at) },
      { title: `任务量（${unit}）`, key: "quantity", render: (_, row) => forecastAmount(row.quantity) },
      { title: `已发运（${unit}）`, key: "dispatched", render: (_, row) => forecastAmount(row.dispatchedQuantity) },
      { title: `待执行（${unit}）`, key: "pending", render: (_, row) => forecastAmount(row.pendingQuantity) }, { title: "依据", dataIndex: "evidence" },
      { title: "操作", key: "actions", render: (_, row) => row.reference.kind === "commission" ? can("plans:read") && <Button onClick={() => navigate("transport-plans-received", { enterpriseId, recordId: row.reference.id })}>查看受托任务</Button>
        : can("orders:read") && <Button onClick={() => navigate("orders-detail", { enterpriseId, kind: "order", recordId: row.orderId })}>查看原合同</Button> }
    ]} /></ListSection>
    <ListSection title="本窗口能力来源"><Table dataSource={preview.capacityDetails} rowKey="key" pagination={{ pageSize: 20 }} columns={[
      { title: "班期或趟次", key: "name", render: (_, row) => <DataTableText primary={row.title} secondary={`修订 ${row.reference.revision}`} /> },
      { title: "发运时间", key: "at", render: (_, row) => at(row.at) },
      { title: `确认（${unit}）`, key: "confirmed", render: (_, row) => forecastAmount(row.confirmed) },
      { title: `停用（${unit}）`, key: "unavailable", render: (_, row) => forecastAmount(row.unavailable) },
      { title: `有效占用（${unit}）`, key: "occupied", render: (_, row) => forecastAmount(row.occupied) },
      { title: `待确认（${unit}）`, key: "awaiting", render: (_, row) => forecastAmount(row.awaitingConfirmation) },
      { title: "占用窗口", key: "window", render: (_, row) => `${at(row.window.from)} 至 ${at(row.window.until)}` },
      { title: "操作", key: "actions", render: (_, row) => row.reference.kind === "trip" ? can("waybills:read") && <Button onClick={() => navigate("waybills-detail", { enterpriseId, kind: "trip", recordId: row.reference.id })}>查看趟次</Button>
        : can("transport:read") && <Button onClick={() => navigate("transport-detail", { recordId: row.reference.id })}>查看班期</Button> }
    ]} /></ListSection>
    <ListSection title="历史预测误差"><Table dataSource={preview.errors} rowKey={row => `${row.reference.id}:${row.reference.revision}`} pagination={{ pageSize: 10 }} columns={[
      { title: "周期", key: "window", render: (_, row) => `${at(row.window.from)} 至 ${at(row.window.until)}` },
      { title: `原预测（${unit}）`, key: "predicted", render: (_, row) => forecastAmount(row.predicted) },
      { title: `期末需求（${unit}）`, key: "actual", render: (_, row) => forecastAmount(row.actual) },
      { title: `差值（${unit}）`, key: "error", render: (_, row) => forecastAmount(row.error) }
    ]} /></ListSection>
  </>;
}
