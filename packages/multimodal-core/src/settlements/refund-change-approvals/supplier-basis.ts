/** 采购付款退回的原核准消费。只限定原账户、供应商和核销范围，不由当前余额产生批准金额。 */
import { z } from "zod";
import { BillingEvidence, BillingMoney } from "../../billing/contracts";
import { BusinessReference, SettlementId, type MoneyMovement, type SettlementAllocation } from "../contracts";
import type { SettlementContext } from "../context";
import { settlementConflict } from "../ledger";
import type { SettlementSources, SettlementSupplierRefundBasis } from "../ports";

const Basis = z.object({ tenantId: z.string().min(1).max(191), enterpriseId: SettlementId, supplierId: SettlementId, business: BusinessReference,
  movementId: SettlementId, accountId: SettlementId, allocationId: SettlementId, sourceId: SettlementId, confirmedAt: z.string().datetime(),
  maximumRefundAmountForMovement: BillingMoney, feeCreditAvailableAmount: BillingMoney.optional(), evidence: BillingEvidence, state: z.literal("confirmed") }).strict();

export async function readSupplierRefundBasesIn(context: SettlementContext, sources: Partial<SettlementSources>, movement: MoneyMovement,
  allocations: readonly SettlementAllocation[], sourceId: string): Promise<SettlementSupplierRefundBasis[]> {
  if (!sources.supplierRefundBases || movement.state !== "confirmed" || movement.kind !== "payment" || movement.claim) return [];
  const { store, access, enterprise } = context;
  if (access.principal?.audience !== "operator" || movement.tenantId !== access.tenantId || movement.enterpriseId !== enterprise.id)
    settlementConflict("供应商退回必须由原付款企业财务办理");
  const bases = z.array(Basis).parse(await sources.supplierRefundBases(store, access, enterprise.id, movement.id, sourceId) ?? []);
  if (!bases.length) return [];
  if (bases.length !== 1) settlementConflict("同一供应商退回核准不能返回多个原依据");
  const basis = bases[0], account = await store.directory.account(enterprise.id, movement.accountId);
  if (!account || account.id !== movement.accountId || account.partyId !== null || account.state !== "verified" || account.currency !== movement.currency
    || movement.accountSnapshot.id !== account.id || account.accountName !== movement.accountSnapshot.accountName
    || account.accountNumber !== movement.accountSnapshot.accountNumber || account.bankName !== movement.accountSnapshot.bankName)
    settlementConflict("原付款账户已变化，请核实原退回路径");
  if (basis.sourceId !== sourceId || basis.tenantId !== access.tenantId || basis.enterpriseId !== enterprise.id
    || basis.movementId !== movement.id || basis.supplierId !== movement.counterpartyId || basis.accountId !== movement.accountId)
    settlementConflict("供应商退回核准与原款项及主体不一致");
  const allocation = allocations.find(value => value.id === basis.allocationId && value.kind === "allocate");
  if (!allocation || allocation.tenantId !== access.tenantId || allocation.enterpriseId !== enterprise.id || allocation.movementId !== movement.id)
    return settlementConflict("供应商退回核准缺少原付款的正向核销");
  const charge = await store.settlements.charge(enterprise.id, allocation.chargeId);
  if (!charge || charge.id !== allocation.chargeId || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id
    || charge.direction !== "payable" || charge.source.kind === "claim" || charge.counterpartyId !== basis.supplierId
    || charge.business.kind !== basis.business.kind || charge.business.id !== basis.business.id)
    settlementConflict("供应商退回核准越出原采购费用和合同");
  return bases;
}
