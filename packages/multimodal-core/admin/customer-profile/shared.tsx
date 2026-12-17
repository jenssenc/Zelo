import { Alert, UnsavedChangesGuard } from "@rental-os/platform-admin/core";
import { ProfileReceipt, ProfileReceiptLookup } from "../../src/customer-profile/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../transport-resources/operation";
export { destination, options, permit, useDirectoryNavigation as useProfileNavigation } from "../directory-shared";
export const purposeLabels = { sender: "发货地址", recipient: "收货地址" };
export function useProfileOperation(id?: string) {
  return useMultimodalOriginalOperation<ProfileReceipt>({ module: "customer-profile", receipt: value => ProfileReceipt.parse(value), lookup: value => ProfileReceiptLookup.parse(value),
    identity: value => ({ id: value.profile.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, id);
}
export function ProfileFeedback({ operation }: { operation: ReturnType<typeof useProfileOperation> }) {
  return <>{operation.unknown && <><UnsavedChangesGuard dirty busy={operation.busy} /><Alert type="warning" title="办理结果待核对" description={`保留原操作 ${operation.operationId}，只核对原结果。`} /></>}
    {operation.failure && <Alert type="error" title="资料未保存" description={transportOperationFailure(operation.failure)} />}
    {operation.receipt && <Alert type="success" title="原操作已记录" description="请重新读取当前地址与默认选择。历史订单快照保持原值。" />}</>;
}
