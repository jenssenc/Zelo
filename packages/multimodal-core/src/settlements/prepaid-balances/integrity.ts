/** 预收用途及确认历史的领域不变量；只校验已保存事实，不用当前价格改写原方案。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { moneyCents, requirePositiveAmount } from "../ledger";
import { PrepaidCarryover, type PrepaidAction, type PrepaidPlan } from "./contracts";

export function prepaidConflict(message: string): never { throw new MultimodalError("state_conflict", message); }
export function prepaidProposalFingerprint(plan: PrepaidPlan) { return requestFingerprint(plan); }
export function assertPrepaidIntegrity(input: PrepaidCarryover) {
  const value = PrepaidCarryover.parse(input), plan = value.plan;
  requirePositiveAmount(plan.amount);
  if (value.enterpriseId !== plan.enterpriseId || value.customerId !== plan.customerId || !plan.finalBasis.complete
    || plan.finalBasis.finalGross === null || plan.finalBasis.finalizedAt === null || plan.finalBasis.tenantId !== value.tenantId
    || plan.finalBasis.enterpriseId !== value.enterpriseId || plan.finalBasis.customerId !== value.customerId
    || requestFingerprint(plan.finalBasis.business) !== requestFingerprint(plan.business)
    || !plan.finalBasis.movementIds.includes(plan.movementId) || value.proposalFingerprint !== prepaidProposalFingerprint(plan))
    prepaidConflict("原结转方案、双方主体或最终结算依据不一致");
  if (new Set(plan.corrections.map(line => line.allocationId)).size !== plan.corrections.length
    || plan.corrections.some(line => !plan.finalBasis.chargeIds.includes(line.chargeId))
    || plan.corrections.reduce((sum, line) => { requirePositiveAmount(line.amount); return sum + moneyCents(line.amount); }, moneyCents(plan.unallocatedAmount)) !== moneyCents(plan.amount))
    prepaidConflict("原未核销余款及超付冲销行与本次结转金额不平");
  for (const [side, confirmation] of [["customer", value.customerConfirmation], ["seller", value.sellerConfirmation]] as const)
    if (confirmation && (confirmation.side !== side || confirmation.proposalFingerprint !== value.proposalFingerprint
      || Date.parse(confirmation.at) < Date.parse(value.createdAt))) prepaidConflict("双方确认必须引用同一原方案");
  const signed = Boolean(value.customerConfirmation && value.sellerConfirmation);
  if (value.state === "proposed" && signed || ["ready", "carried"].includes(value.state) && !signed
    || (value.state === "carried") !== (value.carriedAt !== null)
    || value.state !== "carried" && (value.correctionIds.length !== 0 || value.uses.length !== 0)
    || value.state === "carried" && value.correctionIds.length !== plan.corrections.length
    || new Set(value.correctionIds).size !== value.correctionIds.length
    || new Set(value.uses.map(use => use.allocationId)).size !== value.uses.length
    || value.uses.some(use => requestFingerprint(use.business) === requestFingerprint(plan.business)
      || Date.parse(use.at) < Date.parse(value.carriedAt!))) prepaidConflict("原结转阶段、冲销或后续用途不一致");
  for (const use of value.uses) requirePositiveAmount(use.amount);
  if (Date.parse(value.updatedAt) < Date.parse(value.createdAt) || value.carriedAt && (Date.parse(value.carriedAt) < Date.parse(value.createdAt)
    || Date.parse(value.carriedAt) < Date.parse(value.customerConfirmation!.at) || Date.parse(value.carriedAt) < Date.parse(value.sellerConfirmation!.at)))
    prepaidConflict("原确认和执行时间不连续");
  return value;
}
export function assertPrepaidTransition(previous: PrepaidCarryover | undefined, value: PrepaidCarryover, action: PrepaidAction) {
  assertPrepaidIntegrity(value);
  if (!previous) {
    if (action !== "prepare" || value.revision !== 1 || value.state !== "proposed" || value.originOperationId !== value.lastOperationId
      || value.customerConfirmation || value.sellerConfirmation || value.createdBy !== value.updatedBy || value.createdAt !== value.updatedAt)
      prepaidConflict("初次结转方案不能带入确认或执行结果");
    return;
  }
  assertPrepaidIntegrity(previous);
  const immutable = (record: PrepaidCarryover) => ({ id: record.id, tenantId: record.tenantId, enterpriseId: record.enterpriseId,
    customerId: record.customerId, plan: record.plan, proposalFingerprint: record.proposalFingerprint,
    originOperationId: record.originOperationId, createdBy: record.createdBy, createdAt: record.createdAt });
  if (requestFingerprint(immutable(previous)) !== requestFingerprint(immutable(value)) || value.revision !== previous.revision + 1
    || Date.parse(value.updatedAt) < Date.parse(previous.updatedAt)) prepaidConflict("原金额方案、创建依据及历史不能覆盖");
  const equal = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
  if (action === "confirm") {
    const customerAdded = !previous.customerConfirmation && value.customerConfirmation !== null;
    const sellerAdded = !previous.sellerConfirmation && value.sellerConfirmation !== null;
    if (!["proposed", "ready"].includes(previous.state) || customerAdded === sellerAdded
      || previous.customerConfirmation && !equal(previous.customerConfirmation, value.customerConfirmation)
      || previous.sellerConfirmation && !equal(previous.sellerConfirmation, value.sellerConfirmation)
      || value.state !== (value.customerConfirmation && value.sellerConfirmation ? "ready" : "proposed")
      || !equal(previous.uses, value.uses) || !equal(previous.correctionIds, value.correctionIds) || value.carriedAt !== null)
      prepaidConflict("确认只能追加本方同方案签名");
  } else if (action === "cancel") {
    if (!["proposed", "ready"].includes(previous.state) || value.state !== "cancelled"
      || !equal(previous.customerConfirmation, value.customerConfirmation) || !equal(previous.sellerConfirmation, value.sellerConfirmation))
      prepaidConflict("已执行结转不能撤销，撤回不能抹掉双方原确认");
  } else if (action === "carry") {
    if (previous.state !== "ready" || value.state !== "carried" || !equal(previous.customerConfirmation, value.customerConfirmation)
      || !equal(previous.sellerConfirmation, value.sellerConfirmation) || value.uses.length) prepaidConflict("只有双方已确认的同方案可执行结转");
  } else if (action === "use") {
    if (previous.state !== "carried" || value.state !== "carried" || value.carriedAt !== previous.carriedAt
      || !equal(previous.customerConfirmation, value.customerConfirmation) || !equal(previous.sellerConfirmation, value.sellerConfirmation)
      || !equal(previous.correctionIds, value.correctionIds) || value.uses.length <= previous.uses.length
      || !equal(previous.uses, value.uses.slice(0, previous.uses.length))) prepaidConflict("后续核销只追加原用途，不改结转和既有核销历史");
  } else prepaidConflict("原结转方案不能再次准备或覆盖");
}
