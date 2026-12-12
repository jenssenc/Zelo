/** 普通管理复用公共会话、导航与原操作恢复；浏览器只保存操作号。 */
import { Alert } from "@rental-os/platform-admin/core";
import { BindingReceipt, BindingReceiptLookup } from "../../src/knowledge-bindings/contracts";
import { useMultimodalOriginalOperation } from "../transport-resources/operation";
import { enterpriseOperationFailure } from "../operations";
export { destination, permit, usePortalNavigation as useBindingNavigation } from "../portal/shared";
export const states = { draft: "草稿", active: "已启用", withdrawn: "已撤回" };
export const projections = { public: "公开资料", client: "货主", enterprise: "企业", government: "政府监管", operations: "平台运营" };
export const reasons = { ready: "当前来源和知识版本已核对", knowledge_scope_not_connected: "知识服务尚未接通", source_evidence_not_connected: "来源导入证据尚未接通", current_source_unavailable: "来源已变化或当前不可访问" };
export function useBindingOperation(id?: string) {
  return useMultimodalOriginalOperation<BindingReceipt>({ module: "knowledge-bindings", receipt: value => BindingReceipt.parse(value),
    lookup: value => BindingReceiptLookup.parse(value), identity: value => ({ id: value.id, tenantId: value.tenantId, enterpriseId: value.enterpriseId }) }, id);
}
export function BindingOperationState({ operation, error }: { operation: ReturnType<typeof useBindingOperation>; error?: unknown }) {
  return <>{operation.receipt && <Alert type="success" title="操作已记录" description={`原操作 ${operation.receipt.operationId} · 版本 ${operation.receipt.revision}`} />}
    {operation.unknown && <Alert type="warning" title="原结果待核对" description={`保留原操作 ${operation.operationId}，请先核对结果。`} />}
    {!operation.unknown && Boolean(error || operation.failure) && <Alert type="error" title="本次未完成" description={enterpriseOperationFailure(error || operation.failure)} />}</>;
}
