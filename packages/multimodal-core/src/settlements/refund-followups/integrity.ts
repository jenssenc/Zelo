/** 只核原退款的同一意图与确定终态；关联本身不构成银行付款或债权放弃。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { Refund } from "../contracts";
import { moneyCents, settlementConflict } from "../ledger";
import { RefundFollowupRecord, StoredRefundFollowupReceipt, type ConfirmRefundFollowup } from "./contracts";

export const refundIntentFingerprint = (value: Refund) => requestFingerprint({ movementId: value.movementId, accountId: value.accountId,
  changeSourceId: value.changeSourceId, amount: value.amount, unallocatedAmount: value.unallocatedAmount,
  allocations: [...value.allocations].sort((a, b) => a.allocationId.localeCompare(b.allocationId)) });
export const refundFollowupFingerprint = (original: Refund, successor: Refund) => requestFingerprint({ original, successor });
export const refundFollowupOperationFingerprint = (actorId: string, enterpriseId: string, refundId: string, command: ConfirmRefundFollowup) =>
  requestFingerprint({ actorId, audience: "operator", enterpriseId, refundId, action: "refund-followup-confirm", command });
export function assertDefiniteRefund(value: Refund) {
  const sum = value.allocations.reduce((amount, line) => amount + moneyCents(line.amount), moneyCents(value.unallocatedAmount));
  if (!["failed", "succeeded"].includes(value.state) || !value.resultReference || !value.resultEvidence || !value.resultAt || !value.resultBy
    || !value.reservedAt || Date.parse(value.resultAt) < Date.parse(value.reservedAt) || moneyCents(value.amount) <= 0n
    || sum !== moneyCents(value.amount) || new Set(value.allocations.map(line => line.allocationId)).size !== value.allocations.length)
    settlementConflict("只能关联已核实完整终态的原退款，未知结果仍须核原号");
}
export function assertRefundFollowupPair(original: Refund, successor: Refund) {
  assertDefiniteRefund(original); assertDefiniteRefund(successor);
  if (original.state !== "failed" || original.id === successor.id || original.tenantId !== successor.tenantId
    || original.enterpriseId !== successor.enterpriseId || refundIntentFingerprint(original) !== refundIntentFingerprint(successor)
    || original.resultReference === successor.resultReference || Date.parse(successor.reservedAt!) < Date.parse(original.resultAt!))
    settlementConflict("后继须在原退款确定失败后办理，且准确承接同款项、账户、变更依据及逐项金额");
}
export function assertRefundFollowup(input: unknown): RefundFollowupRecord {
  const value = RefundFollowupRecord.parse(input); assertRefundFollowupPair(value.original, value.successor);
  if (value.original.tenantId !== value.tenantId || value.original.enterpriseId !== value.enterpriseId
    || value.sourceFingerprint !== refundFollowupFingerprint(value.original, value.successor)
    || Date.parse(value.confirmedAt) < Date.parse(value.successor.resultAt!)) settlementConflict("退款后继关联与原范围、指纹或确认时间不一致");
  return value;
}
export function assertRefundFollowupReceipt(input: unknown): StoredRefundFollowupReceipt {
  const receipt = StoredRefundFollowupReceipt.parse(input), value = assertRefundFollowup(receipt.value);
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.confirmedBy || receipt.enterprise.tenantId !== value.tenantId || receipt.enterprise.id !== value.enterpriseId
    || receipt.fingerprint !== refundFollowupOperationFingerprint(receipt.actorId, value.enterpriseId, value.original.id, {
      operationId: value.operationId, successorId: value.successor.id, originalRevision: value.original.revision,
      successorRevision: value.successor.revision, sourceFingerprint: value.sourceFingerprint, evidence: value.evidence }))
    settlementConflict("退款后继收据与原办理人、企业或不可变记录不一致");
  return receipt;
}
