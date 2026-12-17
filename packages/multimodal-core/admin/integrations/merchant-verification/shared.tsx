/** 会话、请求寿命和原号恢复复用公共后台及原 operations；没有自建缓存、身份或支付动作。 */
import { Alert } from "@rental-os/platform-admin/core";
import { Id, MerchantVerificationReceipt, MerchantVerificationReceiptLookup } from "../../../src/integrations/merchant-verification/contracts";
import { transportOperationFailure, useMultimodalOriginalOperation } from "../../transport-resources/operation";
export { at, destination, permit, useTransportNavigation as useMerchantVerificationNavigation } from "../../transport-resources/shared";
export { textField, noteField } from "../../transport-resources/fields";
export const verificationStates = { draft: "待人工核验", verified: "已人工核验", disabled: "已停用" };
export const verificationProviders = { alipay: "支付宝", wechat_pay: "微信支付", stripe: "Stripe（当前不支持 CNY）" };
export const evidencePurposes = { legal_entity: "法律主体", merchant_agreement: "商户签约", settlement_account: "收款账户", collection_limit: "收款限额" };
export const verificationPath = (enterpriseId: string, id?: string) => `/enterprises/${Id.parse(enterpriseId)}/merchant-verifications${id ? `/${Id.parse(id)}` : ""}`;
export function useMerchantVerificationOperation(enterpriseId: string, id?: string) {
  return useMultimodalOriginalOperation({ module: "merchant-verification", receipt: MerchantVerificationReceipt.parse, lookup: MerchantVerificationReceiptLookup.parse,
    identity: receipt => ({ id: receipt.recordId, enterpriseId: receipt.enterpriseId, tenantId: receipt.tenantId }) }, id, enterpriseId);
}
export function VerificationFeedback({ operation, error }: { operation: ReturnType<typeof useMerchantVerificationOperation>; error?: unknown }) {
  return <>{operation.unknown && <Alert type="warning" title="原办理结果待核对" description={`保留原操作 ${operation.operationId}，请读取原收据。`} />}
    {!operation.unknown && Boolean(operation.failure || error) && <Alert type="error" title="办理未完成" description={transportOperationFailure(operation.failure || error)} />}
    {operation.receipt && <Alert type="success" title="商户核验办理已记录" description={`${verificationStates[operation.receipt.state]} · 版本 ${operation.receipt.revision}。支付渠道启用另行办理。`} />}</>;
}
