/** 中心按原reporting_result分派此草稿分支；正式提交的收据仍属于原communications_result。 */
import { OperationsCaseDraftReceipt } from "./contracts";
import { assertOperationsCaseDraft } from "./postgres";
export function decodeOperationsCaseDraftReceipt(input: unknown) {
  const receipt = OperationsCaseDraftReceipt.parse(input); assertOperationsCaseDraft(receipt.reporting.value);
  if (receipt.enterprise.id !== receipt.reporting.value.enterpriseId || receipt.enterprise.tenantId !== receipt.reporting.value.tenantId) throw new Error("运营草稿原企业快照不一致"); return receipt;
}
export function operationsCaseDraftAuditProjection(input: unknown) {
  const { reporting: { value } } = decodeOperationsCaseDraftReceipt(input); return { targetType: "multimodal-operations-case-draft", targetId: value.id, revision: value.revision, state: value.state };
}
