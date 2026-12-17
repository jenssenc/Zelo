/** 政策读写沿公共会话、缓存和原操作恢复；不保存私有业务状态或凭据。 */
import { Alert } from "@rental-os/platform-admin/core";
import { PolicyReceiptLookup, PolicyReceiptSchema } from "../../src/optimization/policy-contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../transport-resources/operation";
export function usePolicyOperation(enterpriseId: string, policyId?: string) {
  return useMultimodalOriginalOperation({ module: "carrier-policies", receipt: PolicyReceiptSchema.parse, lookup: PolicyReceiptLookup.parse,
    identity: value => ({ id: value.policyId, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, policyId, enterpriseId);
}
export function PolicyFeedback({ operation, error }: { operation: ReturnType<typeof usePolicyOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="政策办理已记录" description={`原操作 ${operation.receipt.operationId}`} />}
    {operation.unknown && <Alert type="warning" title="原政策操作结果待核" description={`保留 ${operation.operationId}，只查原结果，不另建操作重试。`} />}
    {!operation.unknown && Boolean(error || operation.failure) && <Alert type="error" title="本次尚未完成" description={transportOperationFailure(error || operation.failure)} />}</>;
}
