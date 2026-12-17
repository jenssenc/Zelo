/** 优化页面沿公共HTTP/缓存与原操作恢复，不保存另一份业务结果或会话。 */
import { Alert, ListSection, Table } from "@rental-os/platform-admin/core";
import { RecordFacts } from "@rental-os/platform-admin/ui";
import { OptimizationReceiptLookup, OptimizationReceiptSchema, type DispatchPreview } from "../../src/optimization/contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
import { at } from "../transport-resources/shared";
export { at, destination, options, permit, useTransportNavigation as useOptimizationNavigation } from "../transport-resources/shared";
export { dateField, noteField, numericField } from "../transport-resources/fields";
export const runStates = { prepared: "待选择", selected: "已选择，待核原派单", adopted: "已关联实际采用", discarded: "已撤回" };
export function useOptimizationOperation(enterpriseId: string, runId?: string) {
  return useMultimodalOriginalOperation({ module: "optimization", receipt: OptimizationReceiptSchema.parse, lookup: OptimizationReceiptLookup.parse,
    identity: value => ({ id: value.runId, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, runId, enterpriseId);
}
export function OptimizationFeedback({ operation, error }: { operation: ReturnType<typeof useOptimizationOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="方案办理已保存" description={`原操作 ${operation.receipt.operationId}`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`保留操作号 ${operation.operationId}，核清前不可重做。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="本次未取得结果" description={transportOperationFailure(operation.failure || error)} />}</>;
}
export function CandidateFacts({ preview }: { preview: DispatchPreview }) {
  return <><ListSection title="原输入与时间"><RecordFacts items={[
    { key: "waybill", label: "原运单", value: preview.waybillId }, { key: "revision", label: "运单修订", value: preview.waybillRevision },
    { key: "ready", label: "作业及缓冲后可发", value: at(preview.readyForDepartureAt) }, { key: "promise", label: "原客户承诺到达", value: at(preview.promisedArrivalAt) },
    { key: "plan", label: "原计划到达上限", value: at(preview.planArrivalAt) }, { key: "estimate", label: "当前最早可核到达", value: at(preview.latestEstimatedArrivalAt) },
    { key: "source", label: "观察时间", value: at(preview.evaluatedAt) }, { key: "coverage", label: "候选范围", value: preview.coverage === "complete" ? "已读取本企业全部待发趟次" : "仅读取最近200个，非全局最优" }
  ]} />{preview.issues.length > 0 && <Alert type="warning" title="本运单存在未满足条件" description={preview.issues.map(value => value.message).join("；")} />}</ListSection>
    <ListSection title="合法候选与拒绝原因"><Table rowKey="tripId" pagination={false} dataSource={preview.candidates} columns={[
      { title: "趟次", dataIndex: "number" }, { title: "结果", key: "state", render: (_, value) => ({ eligible: "可核候选", needs_review: "待核", rejected: "不符合" }[value.state]) },
      { title: "排序", key: "rank", render: (_, value) => value.rank ?? "不参与" }, { title: "预计到达", key: "arrival", render: (_, value) => at(value.arrivalAt) },
      { title: "等候（分钟）", dataIndex: "waitingMinutes" }, { title: "运输（分钟）", dataIndex: "travelMinutes" },
      { title: "原成本", key: "cost", render: (_, value) => value.cost.status === "known" ? `${value.cost.amount} ${value.cost.currency}` : "未核定" },
      { title: "依据及缺口", key: "issues", render: (_, value) => value.issues.map(issue => issue.message).join("；") || "当前原条件可核，派单时仍重新校验" }
    ]} /></ListSection></>;
}
