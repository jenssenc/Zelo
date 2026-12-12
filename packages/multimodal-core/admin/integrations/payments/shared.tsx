/** 复用原会话/请求寿命/operations恢复；管理回执与付款结果分开呈现。 */
import { Alert } from "@rental-os/platform-admin/core";
import { Id, PaymentIntegrationReceipt, PaymentIntegrationReceiptLookup } from "../../../src/integrations/payments/contracts";
import { useMultimodalOriginalOperation, transportOperationFailure } from "../../transport-resources/operation";
export { at, destination, permit, useTransportNavigation as usePaymentNavigation } from "../../transport-resources/shared";
export { textField, noteField } from "../../transport-resources/fields";
export const providerLabels = { alipay: "支付宝", wechat_pay: "微信支付", stripe: "Stripe（未支持本Core CNY）" };
export const bindingStates = { draft: "待核验草稿", active: "已核验启用", disabled: "已停用" };
export const paymentStates = { prepared: "准备稿", pending: "待付", processing: "渠道处理中", succeeded: "渠道已确认付款", failed: "原交易失败", closed: "原交易关闭", unknown: "原结果待核" };
export const merchantPath = (enterpriseId: string, id?: string) => `/enterprises/${Id.parse(enterpriseId)}/payment-merchants${id ? `/${Id.parse(id)}` : ""}`;
export function usePaymentOperation(enterpriseId: string, bindingId?: string, itemId?: string) {
  return useMultimodalOriginalOperation({ module: `payment-integration${itemId ? `:${itemId}` : ""}`, receipt: PaymentIntegrationReceipt.parse, lookup: PaymentIntegrationReceiptLookup.parse,
    identity: receipt => { if (itemId && (receipt.action !== "recover" || receipt.itemId !== itemId)) throw new Error("查单收据不属于本原子单");
      return { id: receipt.bindingId, tenantId: receipt.tenantId, enterpriseId: receipt.enterpriseId }; } }, bindingId, enterpriseId);
}
export function PaymentFeedback({ operation, error }: { operation: ReturnType<typeof usePaymentOperation>; error?: unknown }) {
  return <>{operation.unknown && <Alert type="warning" title="原办理结果待核" description={`保留原操作 ${operation.operationId}，请核对原收据后继续。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure || error)} />}
    {operation.receipt && <Alert type="success" title={operation.receipt.action === "recover" ? "原号查单任务已登记" : "商户管理办理已记录"}
      description={operation.receipt.action === "recover" ? `原作业 ${operation.receipt.job?.jobId}。查询结果尚须读取原子单确认。` : `原操作 ${operation.receipt.operationId}；绑定版本 ${operation.receipt.revision}。`} />}</>;
}
