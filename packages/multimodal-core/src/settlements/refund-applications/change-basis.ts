/** 普通变更退款依据只认原财务核准，并逐项核原款项与核销；批准金额和实际资金分别设限。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { BusinessReference, SettlementId, type MoneyMovement, type Refund, type SettlementAllocation } from "../contracts";
import type { SettlementContext } from "../context";
import { activeRefund, moneyCents, positiveMoney, settlementConflict } from "../ledger";
import type { SettlementChangeRefundBasis, SettlementSources } from "../ports";

const Basis = z.object({ tenantId: z.string().min(1).max(191), enterpriseId: SettlementId, customerId: SettlementId, business: BusinessReference,
  movementId: SettlementId, accountId: SettlementId, allocationId: SettlementId.nullable(), sourceId: SettlementId, confirmedAt: z.string().datetime(),
  maximumRefundAmountForMovement: BillingMoney, feeCreditAvailableAmount: BillingMoney.optional(), evidence: BillingEvidence, state: z.literal("confirmed") }).strict();
const sameBusiness = (left: BusinessReference, right: BusinessReference | null) => left.kind === right?.kind && left.id === right.id;

export async function readChangeRefundBasesIn(context: SettlementContext, sources: Partial<SettlementSources>, movement: MoneyMovement,
  allocations: readonly SettlementAllocation[], sourceId?: string): Promise<SettlementChangeRefundBasis[]> {
  if (!sources.refundBases || movement.state !== "confirmed" || movement.kind !== "receipt" || movement.claim) return [];
  const { store, access, enterprise } = context;
  if (movement.tenantId !== access.tenantId || movement.enterpriseId !== enterprise.id) settlementConflict("退款依据与原款项企业不一致");
  const bases = z.array(Basis).parse(await sources.refundBases(store, access, enterprise.id, movement.id, sourceId) ?? []);
  if (!bases.length) return [];
  const account = await store.directory.account(enterprise.id, movement.accountId);
  if (!account || account.id !== movement.accountId || account.partyId !== null || account.state !== "verified" || account.currency !== movement.currency
    || movement.accountSnapshot.id !== account.id || account.accountName !== movement.accountSnapshot.accountName
    || account.accountNumber !== movement.accountSnapshot.accountNumber || account.bankName !== movement.accountSnapshot.bankName) {
    // 账户变化只影响新退款资格。货主仍可查看获权的原收款和退款记录。
    if (!sourceId) return [];
    settlementConflict("原收款账户已有变化，请核实原支付路径后办理退款");
  }
  const seen = new Set<string>();
  for (const basis of bases) {
    if (seen.has(basis.sourceId) || sourceId && basis.sourceId !== sourceId || basis.tenantId !== access.tenantId || basis.enterpriseId !== enterprise.id
      || basis.movementId !== movement.id || basis.customerId !== movement.counterpartyId || basis.accountId !== movement.accountId)
      settlementConflict("原退款核准的企业、客户、款项或编号不一致");
    seen.add(basis.sourceId);
    if (basis.allocationId === null) {
      if (!sameBusiness(basis.business, movement.business)) settlementConflict("未核销款项的退款依据须对应同一原合同");
      continue;
    }
    const allocation = allocations.find(value => value.id === basis.allocationId && value.kind === "allocate");
    if (!allocation || allocation.tenantId !== access.tenantId || allocation.enterpriseId !== enterprise.id || allocation.movementId !== movement.id)
      return settlementConflict("原退款核准未关联该款项的正向核销");
    const charge = await store.settlements.charge(enterprise.id, allocation.chargeId);
    if (!charge || charge.id !== allocation.chargeId || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id
      || charge.direction !== "receivable" || charge.counterpartyId !== basis.customerId || !sameBusiness(basis.business, charge.business))
      settlementConflict("退款核准超出原费用合同与往来关系");
  }
  return bases;
}

export function matchChangeRefundSelection(basis: Pick<SettlementChangeRefundBasis, "accountId" | "allocationId">,
  refund: Pick<Refund, "accountId" | "allocations" | "unallocatedAmount">) {
  if (refund.accountId !== basis.accountId) return false;
  return basis.allocationId === null ? refund.allocations.length === 0
    : refund.unallocatedAmount === "0.00" && refund.allocations.length === 1 && refund.allocations[0].allocationId === basis.allocationId;
}

export function changeRefundRemaining(basis: Pick<SettlementChangeRefundBasis, "sourceId" | "maximumRefundAmountForMovement" | "feeCreditAvailableAmount">, originalRefunds: readonly Refund[]) {
  const used = originalRefunds.filter(value => value.changeSourceId === basis.sourceId && (activeRefund(value) || value.state === "succeeded"))
    .reduce((sum, value) => sum + moneyCents(value.amount), 0n);
  const remaining = moneyCents(basis.maximumRefundAmountForMovement) - used;
  const current = basis.feeCreditAvailableAmount === undefined ? remaining : moneyCents(basis.feeCreditAvailableAmount);
  const available = current < remaining ? current : remaining;
  return positiveMoney(available > 0n ? available : 0n);
}
