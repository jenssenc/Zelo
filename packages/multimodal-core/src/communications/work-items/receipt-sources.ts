/** 四类原收据与统一索引同源核验；元数据不是业务结果，缺正文或混域不能解释成未执行。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { decodeMultimodalOperationIndex, type MultimodalOperationIndex } from "../../operation-index";
import type { EventContext, CommittedCommunication } from "./ports";

function legacyIndex(context: EventContext, operationId: string, row: MultimodalOperationIndex) {
  const index = decodeMultimodalOperationIndex(context.access.tenantId, operationId, row);
  if (index.storageKind !== "legacy") throw new MultimodalError("operation_conflict", "原待办操作号属于其他领域，请核对原结果");
  return index;
}
function assertReceipt(index: MultimodalOperationIndex, receipt: {
  operationId: string; tenantId: string; enterpriseId: string | null; actorId: string; fingerprint: string
}) {
  if (receipt.operationId !== index.operationId || receipt.tenantId !== index.operationTenantId || receipt.enterpriseId !== index.enterpriseId
    || receipt.actorId !== index.actorId || receipt.fingerprint !== index.fingerprint)
    throw new MultimodalError("state_conflict", "原待办收据与统一操作号身份、指纹或企业不一致");
}
export async function readOrderEventReceiptIn(context: EventContext, original: CommittedCommunication) {
  const index = legacyIndex(context, original.operationId, original.operationIndex);
  const saved = await context.store.orders.operation(original.operationId);
  if (saved.status !== "recorded") throw new MultimodalError("state_conflict", "原订单事件索引存在但收据不可用");
  assertReceipt(index, saved.receipt);
  return saved.receipt;
}
export async function readGovernanceEventReceiptIn(context: EventContext, original: CommittedCommunication) {
  const index = legacyIndex(context, original.operationId, original.operationIndex);
  const saved = await context.store.communications.operation(original.operationId);
  if (saved.status !== "recorded" || saved.receipt.communications.kind !== "support")
    throw new MultimodalError("state_conflict", "治理事件索引存在但原客服收据不可用");
  assertReceipt(index, saved.receipt);
  return saved.receipt;
}
export async function readSupervisionEventReceiptIn(context: EventContext, operationId: string, row: MultimodalOperationIndex) {
  const index = legacyIndex(context, operationId, row), receipt = await context.store.receipt(operationId);
  if (!receipt?.reporting) throw new MultimodalError("state_conflict", "原监管操作索引存在但报表收据不可用");
  assertReceipt(index, { ...receipt, tenantId: receipt.enterprise.tenantId, enterpriseId: receipt.enterprise.id });
  if (requestFingerprint(index.result) !== requestFingerprint(receipt.enterprise))
    throw new MultimodalError("state_conflict", "原监管收据与统一索引企业快照不一致");
  return receipt;
}
