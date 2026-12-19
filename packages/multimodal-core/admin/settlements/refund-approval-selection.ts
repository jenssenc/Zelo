/** 将已读财务核准与原收付、原核销绑定到退款草稿；不推算可退额，也不批准或执行退款。 */
import { MovementDetailSchema } from "../../src/settlements/contracts";
import { RefundChangeApprovalView } from "../../src/settlements/refund-change-approvals/contracts";

export function refundApprovalDraftSource(input: unknown, movementInput: unknown,
  scope: { tenantId: string; enterpriseId: string; movementId: string; approvalId: string }) {
  const view = RefundChangeApprovalView.parse(input), { movement, allocations } = MovementDetailSchema.parse(movementInput);
  const approvals = view.approvals.filter(value => value.id === scope.approvalId), approval = approvals[0];
  const matchesParty = (value: { customerId: string } | { movementKind: "payment"; supplierId: string }) => "customerId" in value
    ? movement.kind === "receipt" && value.customerId === movement.counterpartyId
    : movement.kind === "payment" && value.supplierId === movement.counterpartyId;
  if (approvals.length !== 1 || !approval || view.tenantId !== scope.tenantId || view.enterpriseId !== scope.enterpriseId
    || view.movementId !== scope.movementId || movement.tenantId !== scope.tenantId || movement.enterpriseId !== scope.enterpriseId
    || movement.id !== scope.movementId || movement.state !== "confirmed" || movement.claim
    || view.movementRevision !== movement.revision || !matchesParty(view)
    || approval.tenantId !== scope.tenantId || approval.enterpriseId !== scope.enterpriseId || approval.movementId !== movement.id
    || !matchesParty(approval) || approval.movementRevision > movement.revision)
    throw new Error("退款核准与当前原款项或企业不一致，请返回原款项核对");
  const account = movement.accountSnapshot;
  for (const original of [view.account, approval.account]) {
    if (original.id !== movement.accountId || original.id !== account.id || original.accountName !== account.accountName
      || original.accountNumber !== account.accountNumber || original.bankName !== account.bankName)
      throw new Error("退款核准的原收付账户不一致，请核对原付款路径");
  }
  const matching = allocations.filter(value => value.id === approval.allocationId), allocation = matching[0];
  if (matching.length !== 1 || !allocation || allocation.kind !== "allocate" || allocation.tenantId !== scope.tenantId
    || allocation.enterpriseId !== scope.enterpriseId || allocation.movementId !== movement.id || allocation.chargeId !== approval.chargeId
    || movement.business && (movement.business.kind !== approval.business.kind || movement.business.id !== approval.business.id))
    throw new Error("退款核准没有关联该款项的准确原核销，请重新读取");
  return { approval, fields: { movementId: movement.id, accountId: account.id, changeSourceId: approval.id,
    allocations: [{ allocationId: allocation.id, amount: "" }], unallocatedAmount: "0.00", reason: approval.reason } };
}
