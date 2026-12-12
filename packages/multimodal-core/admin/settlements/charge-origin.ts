/** 运输／服务原费用的普通收付、对账引用；仅带入原合同主体，不带入实际资金或账单金额。 */
import type { MoneyMovement } from "../../src/settlements/contracts";
import { selectedCharge, type FinanceSelectionScope } from "./source-selection";

export function ordinaryChargeOrigin(input: unknown, scope: FinanceSelectionScope & { chargeId: string }) {
  const detail = selectedCharge(input, scope), charge = detail.charge;
  if (charge.source.kind === "claim" || charge.claim) throw new Error("理赔费用请沿原赔付或追偿入口办理");
  const receipt = charge.direction === "receivable", own = receipt ? charge.seller : charge.buyer, other = receipt ? charge.buyer : charge.seller;
  if (own.enterpriseId !== scope.enterpriseId || own.directoryPartyId !== null || other.directoryPartyId !== charge.counterpartyId
    || other.enterpriseId === scope.enterpriseId) throw new Error("原费用销购主体与本企业收付方向不一致");
  const movement: Pick<MoneyMovement, "kind" | "counterpartyId" | "business"> = {
    kind: receipt ? "receipt" : "payment", counterpartyId: charge.counterpartyId, business: charge.business
  };
  return { charge, balance: detail.balance, partyName: other.legalName, movement,
    statement: { direction: charge.direction, counterpartyId: charge.counterpartyId, currency: charge.currency } };
}
export type OrdinaryChargeOrigin = ReturnType<typeof ordinaryChargeOrigin>;
