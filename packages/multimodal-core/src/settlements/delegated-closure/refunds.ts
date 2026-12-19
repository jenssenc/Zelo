/** 按已核受托费用/预收读取原退款及申请；原申请快照保留关联，后改草稿不能抹掉旧责任。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { ChargeSchema, MoneyMovementSchema, RefundSchema, SettlementAllocationSchema, type Charge, type Refund } from "../contracts";
import { RefundApplication } from "../refund-applications/contracts";
import { assertRefundApplication } from "../refund-applications/postgres";
import type { DelegatedClosureRepositories, DelegatedClosureScope } from "./ports";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const intent = (value: Refund) => requestFingerprint({ movementId: value.movementId, accountId: value.accountId, allocations: value.allocations,
  unallocatedAmount: value.unallocatedAmount, amount: value.amount, changeSourceId: value.changeSourceId, reason: value.reason });
const completed = (value: Refund) => value.state === "succeeded" && Boolean(value.resultReference && value.resultEvidence && value.resultAt && value.resultBy)
  || value.state === "cancelled" && Boolean(value.evidence);

export async function readDelegatedRefunds<Native extends object>(repositories: DelegatedClosureRepositories<Native>, scope: DelegatedClosureScope,
  charges: ReadonlyMap<string, Charge>) {
  const ledger = repositories.store.settlements, unallocated = new Set(scope.unallocatedMovementIds);
  let complete = true, refundPending = false, total: number | undefined;
  const owned = (value: { tenantId: string; enterpriseId: string }) => {
    if (value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId) conflict("原退款依据越出受托企业范围");
  };
  const relevant = async (refund: Refund): Promise<boolean | null> => {
    owned(refund);
    const raw = await ledger.movement(scope.enterpriseId, refund.movementId);
    if (!raw) return null;
    const movement = MoneyMovementSchema.parse(raw); owned(movement);
    if (movement.id !== refund.movementId) return conflict("原退款款项引用不一致");
    if (movement.kind !== "receipt" || movement.counterpartyId !== scope.counterpartyId) return false;
    let matches = unallocated.has(movement.id) && refund.unallocatedAmount !== "0.00";
    for (const item of refund.allocations) {
      const rawAllocation = await ledger.allocation(scope.enterpriseId, item.allocationId);
      if (!rawAllocation) return null;
      const allocation = SettlementAllocationSchema.parse(rawAllocation); owned(allocation);
      if (allocation.id !== item.allocationId || allocation.kind !== "allocate" || allocation.movementId !== movement.id)
        return conflict("原退款必须引用本款项的正向核销");
      const rawCharge = await ledger.charge(scope.enterpriseId, allocation.chargeId);
      if (!rawCharge) return null;
      const charge = ChargeSchema.parse(rawCharge); owned(charge);
      if (charge.id !== allocation.chargeId) return conflict("原退款费用引用不一致");
      if (charges.has(charge.id)) {
        if (requestFingerprint(charge) !== requestFingerprint(charges.get(charge.id))) return conflict("受托费用在关闭读取中发生变化");
        matches = true;
      } else if (charge.source.kind === "commission" && charge.source.id === scope.commissionId) return null;
    }
    return matches;
  };
  const seen = new Set<string>();
  for (let offset = 0; ; offset += 100) {
    // 使用本方真实购买方的客户目录号；仓储也保留申请旧草稿的款项引用，不只找当前退款。
    const page = await repositories.refundApplications.closureCandidates({ enterpriseId: scope.enterpriseId, customerId: scope.counterpartyId,
      business: scope.business }, offset, 100);
    if (!Number.isSafeInteger(page.total) || page.total < 0 || total !== undefined && total !== page.total
      || page.rows.length !== Math.min(100, Math.max(0, page.total - offset))) return conflict("受托退款关闭来源分页或计数不一致");
    total = page.total;
    for (const candidate of page.rows) {
      const key = `${candidate.kind}:${candidate.id}`;
      if (seen.has(key)) return conflict("受托退款关闭来源重复");
      seen.add(key);
      if (candidate.kind === "refund") {
        const raw = await ledger.refund(scope.enterpriseId, candidate.id);
        if (!raw) { complete = false; continue; }
        const value = RefundSchema.parse(raw);
        if (value.id !== candidate.id) return conflict("原退款与候选引用不一致");
        const related = await relevant(value);
        if (related === null) complete = false;
        else if (related) {
          if (["draft", "reserved", "unknown", "failed"].includes(value.state)) refundPending = true;
          else if (!completed(value)) complete = false;
        }
      } else if (candidate.kind === "refund_application") {
        const raw = await repositories.refundApplications.get(scope.enterpriseId, candidate.id);
        if (!raw) { complete = false; continue; }
        const value = RefundApplication.parse(raw); owned(value); assertRefundApplication(value);
        if (value.id !== candidate.id || value.customerId !== null && value.customerId !== scope.counterpartyId)
          return conflict("原申请与受托购买方引用不一致");
        const related = await relevant(value.draft);
        if (related === null) { complete = false; continue; }
        if (!related) continue;
        const rawRefund = await ledger.refund(scope.enterpriseId, value.refundId);
        if (!rawRefund) { complete = false; continue; }
        const current = RefundSchema.parse(rawRefund);
        if (current.id !== value.refundId) return conflict("原申请退款引用不一致");
        const currentRelated = await relevant(current);
        if (currentRelated === null) { complete = false; continue; }
        if (!currentRelated || intent(value.draft) !== intent(current)) {
          if (value.state !== "withdrawn") refundPending = true;
          continue;
        }
        if (value.state === "withdrawn" && current.state === "draft") continue;
        if (["submitted", "returned"].includes(value.state)) refundPending = true;
        if (["draft", "reserved", "unknown", "failed"].includes(current.state)) refundPending = true;
        else if (!completed(current)) complete = false;
      } else return conflict("受托退款关闭来源种类不符");
    }
    if (offset + page.rows.length >= total) break;
  }
  return { complete, refundPending };
}
