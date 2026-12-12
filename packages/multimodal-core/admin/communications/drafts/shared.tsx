import { Alert, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { OriginalSupportReplyLookup, OriginalSupportReplyReceipt, SupportReplyDraftReceipt, SupportReplyDraftReceiptLookup } from "../../../src/communications/support-drafts/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
export { at, destination, options, permit, supportStates, useCommunicationNavigation } from "../shared";
export function useSupportReplyDraftOperation(id?: string) {
  return useMultimodalOriginalOperation<SupportReplyDraftReceipt>({ module: "support-reply-drafts", receipt: value => SupportReplyDraftReceipt.parse(value),
    lookup: value => SupportReplyDraftReceiptLookup.parse(value), identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, id);
}
export function useSupportReplySendOperation(caseId: string) {
  return useMultimodalOriginalOperation<OriginalSupportReplyReceipt>({ module: "support-reply-send", receipt: value => OriginalSupportReplyReceipt.parse(value),
    lookup: value => OriginalSupportReplyLookup.parse(value), identity: value => ({ id: value.communications.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, caseId);
}
export function DraftOperationFeedback({ operation, sent = false }: {
  operation: Pick<ReturnType<typeof useSupportReplyDraftOperation>, "unknown" | "busy" | "failure" | "operationId"> & { receipt?: { operationId: string } }; sent?: boolean
}) {
  return <>{operation.unknown && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="原操作结果待核对"
    description={`请核对原操作 ${operation.operationId}，不要重新提交。`} /></>}
    {operation.failure && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure)} />}
    {operation.receipt && <Alert type="success" title={sent ? "原客服答复已记录" : "草稿已保存，尚未发送"} description={`原操作 ${operation.receipt.operationId}`} />}</>;
}
