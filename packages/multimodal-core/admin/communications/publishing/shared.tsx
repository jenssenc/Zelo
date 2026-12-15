/** 发布页消费原Core请求/会话/缓存和原操作恢复；不建立第二个消息列表或身份。 */
import { Alert, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { PublishingReceipt, PublishingReceiptLookup } from "../../../src/communications/publishing/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
export { destination, options, permit, useCommunicationNavigation as usePublishingNavigation, at } from "../shared";
export const publishingStates = { draft: "草稿", reviewed: "已审核", published: "已发布", withdrawn: "已撤回", deleted: "草稿已删除" };
export const reportKinds = { overview: "综合报告", road: "公路报告", rail: "铁路报告", water: "水运报告", air: "航空报告", transfer: "中转报告" };
export const periods = { daily: "每日", weekly: "每周", monthly: "每月" };
export function usePublishingOperation(id?: string) {
  return useMultimodalOriginalOperation<PublishingReceipt>({ module: "publishing", receipt: value => PublishingReceipt.parse(value),
    lookup: value => PublishingReceiptLookup.parse(value), identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, id);
}
export function PublishingFeedback({ operation }: { operation: ReturnType<typeof usePublishingOperation> }) {
  return <>{operation.unknown && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="提交结果待核对" description={`保留原操作 ${operation.operationId}，只核对原结果。`} /></>}
    {operation.failure && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure)} />}
    {operation.receipt && <Alert type="success" title="原操作已记录" description={operation.receipt.communications.state === "in_app_recorded"
      ? `已写入 ${operation.receipt.communications.recipients} 个站内接收记录。` : "刷新读取当前状态后可继续办理。"} />}</>;
}
