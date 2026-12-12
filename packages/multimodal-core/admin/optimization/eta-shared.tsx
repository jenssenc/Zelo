/** ETA展示原观察和批次衔接；客户端不推算时间，不生成派单或客户承诺。 */
import { Alert, Button, DataTableText, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { PlanEtaReceipt, PlanEtaReceiptLookup, type PlanEtaPreview } from "../../src/optimization/eta-contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
import { modeLabels, unitLabels } from "../transport-resources/shared";
import { at, useTransportNavigation as useOptimizationNavigation } from "../transport-resources/shared";
export const etaStates = { actual: "已实际到达", estimated: "已核原趟次预计", needs_review: "有待核条件" };
const basisLabels = { actual_arrival: "全批实际到达", assigned_trip: "原分派趟次", next_schedule: "下一可赶班期", registered_road_time: "登记公路时长", unavailable: "来源不足" };
export function useEtaOperation(enterpriseId: string, orderId: string, planId: string) {
  return useMultimodalOriginalOperation({ module: `plan-eta:${orderId}:${planId}`, receipt: PlanEtaReceipt.parse, lookup: PlanEtaReceiptLookup.parse,
    identity: value => ({ id: value.etaId, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, undefined, enterpriseId);
}
export function EtaFeedback({ operation, error }: { operation: ReturnType<typeof useEtaOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="本次预计到达观察已保存" />}
    {operation.unknown && <Alert type="warning" title="保存结果待核对" description={`保留原操作号 ${operation.operationId}，请核对原结果。`} />}
    {!operation.unknown && Boolean(error || operation.failure) && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(error || operation.failure)} />}</>;
}
export function EtaFacts({ preview }: { preview: PlanEtaPreview }) {
  const { can, navigate } = useOptimizationNavigation(), enterpriseId = preview.enterpriseId;
  const cargo = (rows: PlanEtaPreview["flows"][number]["cargo"]) => rows.map(row => `${row.quantity} ${row.unit === "container" ? "箱" : unitLabels[row.unit]}`).join("、");
  return <><ListSection title="到达时间"><RecordFacts items={[
    { key: "order", label: "原合同", value: preview.orderNumber }, { key: "version", label: "计划版本", value: preview.planVersion },
    { key: "scope", label: "观察范围", value: preview.visibility === "coordination" ? "有权协调的项目全程" : "本合同运输范围" },
    { key: "state", label: "当前结果", value: etaStates[preview.status] },
    { key: "promise", label: "合同承诺到达", value: preview.visibility === "coordination" ? "分属各合同" : at(preview.promisedArrivalAt) },
    { key: "plan", label: "原计划到达上限", value: at(preview.plannedArrivalAt) },
    { key: "eta", label: preview.status === "actual" ? "全批实际到达" : "当前预计最晚到达", value: at(preview.latestEstimatedArrivalAt) },
    { key: "late", label: "相对合同承诺", value: preview.late === null ? "当前无法比较" : preview.late ? "预计超出承诺" : "未超出承诺" },
    { key: "time", label: "观察时间", value: at(preview.evaluatedAt) }
  ]} /><Alert type="info" title="预计时间随真实进度变化" description="保存时重新核对来源和当前时间。未分派的公路时长、未订舱的下一班期仍有待核条件；保存观察不会变更合同或派单。" />
    {preview.issues.length > 0 && <Alert type="warning" title="范围说明" description={preview.issues.join("；")} />}
    {preview.coverage === "limited" && <Alert type="warning" title="班期目录未完整读取，不能作为全量最早时刻" />}
    {can("orders:read") && <Button onClick={() => navigate("orders-detail", { enterpriseId, kind: "order", recordId: preview.orderId })}>查看原合同</Button>}
  </ListSection>
    <ListSection title="逐批次衔接"><Table dataSource={preview.flows} rowKey="flowId" pagination={{ pageSize: 20 }} columns={[
      { title: "批次与运输段", key: "flow", render: (_, row) => <DataTableText primary={row.title} secondary={`${row.segmentTitle} · ${modeLabels[row.mode]} · ${row.fromTitle} → ${row.toTitle}`} /> },
      { title: "货量", key: "cargo", render: (_, row) => cargo(row.cargo) },
      { title: "拆合来源", key: "sources", render: (_, row) => [row.sources.map(source => `${preview.flows.find(flow => flow.flowId === source.flowId)?.title ?? "原前序"}：${cargo(source.cargo)}`).join("；"),
        row.hasHiddenSources ? "含当前无权读取的上游" : !row.sources.length ? "原合同首发批次" : ""].filter(Boolean).join("；") },
      { title: "作业与缓冲", key: "handling", render: (_, row) => `${row.handlingMinutes ?? "待核"} + ${row.bufferMinutes} 分钟` },
      { title: "可衔接时间", key: "ready", render: (_, row) => at(row.readyAt) },
      { title: "发运与到达", key: "time", render: (_, row) => <DataTableText primary={at(row.departureAt)} secondary={at(row.arrivalAt)} /> },
      { title: "计划到达上限", key: "plan", render: (_, row) => at(row.plannedArrivalAt) },
      { title: "等候分钟", key: "wait", render: (_, row) => row.waitingMinutes === null ? "待核" : Math.round(row.waitingMinutes * 10) / 10 },
      { title: "依据与待核条件", key: "issues", render: (_, row) => <DataTableText primary={`${basisLabels[row.basis]} · ${etaStates[row.status]}`} secondary={row.issues.join("；") || "原依据已核"} /> },
      { title: "查看来源", key: "actions", render: (_, row) => <>
        {row.schedule && can("transport:read") && <Button onClick={() => navigate("transport-detail", { recordId: row.schedule!.id })}>班期</Button>}
        {can("waybills:read") && [...new Set(row.tripIds)].map((tripId, index) => <Button key={tripId} onClick={() => navigate("waybills-detail", { enterpriseId, kind: "trip", recordId: tripId })}>趟次{index + 1}</Button>)}
      </> }
    ]} /></ListSection>
  </>;
}
