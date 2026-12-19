/** 独立退款申请收据；原操作索引保留身份，其他领域或资金结果不能解释成申请成功。 */
import { EnterpriseSchema } from "../../enterprise-contracts";
import { RefundApplicationReceipt } from "./contracts";
import type { StoredRefundApplicationReceipt } from "./ports";
import { assertRefundApplication } from "./postgres";
export function decodeRefundApplicationReceipt(input: unknown, tenantId: string, enterpriseId: string) {
  const receipt = RefundApplicationReceipt.parse(input), value = receipt.settlement.value;
  assertRefundApplication(value);
  if (receipt.tenantId !== tenantId || receipt.enterpriseId !== enterpriseId || value.tenantId !== tenantId || value.enterpriseId !== enterpriseId)
    throw new Error("退款申请收据不属于原企业范围");
  return receipt;
}
export function refundApplicationAuditProjection(stored: StoredRefundApplicationReceipt) {
  const receipt = decodeRefundApplicationReceipt({ operationId: stored.operationId, tenantId: stored.tenantId, enterpriseId: stored.enterpriseId, settlement: stored.settlement }, stored.tenantId, stored.enterpriseId);
  const enterprise = EnterpriseSchema.parse(stored.enterprise);
  if (enterprise.id !== stored.enterpriseId || enterprise.tenantId !== stored.tenantId || !stored.actorId || !/^[a-f0-9]{64}$/.test(stored.fingerprint)) throw new Error("退款申请原收据身份或企业快照不符");
  return { targetType: "multimodal-refund-application", targetId: receipt.settlement.value.id, revision: receipt.settlement.value.revision, state: receipt.settlement.value.state };
}
