/** 只把已读原理赔费用映射为收付款引用；不推定银行金额、到账、可退额或新的债务主体。 */
import { ChargeDetailSchema, SettlementId, type MoneyMovement } from "../../src/settlements/contracts";

export interface ClaimMovementSource {
  chargeId: string;
  partyName: string;
  directionLabel: string;
  fields: Pick<MoneyMovement, "counterpartyId" | "kind"> & {
    business: NonNullable<MoneyMovement["business"]>; claim: NonNullable<MoneyMovement["claim"]>
  };
}
export function claimMovementSource(input: unknown, scope: { tenantId: string; enterpriseId: string; chargeId: string }): ClaimMovementSource {
  SettlementId.parse(scope.enterpriseId); SettlementId.parse(scope.chargeId);
  const { charge } = ChargeDetailSchema.parse(input), basis = charge.claim;
  if (charge.id !== scope.chargeId || charge.tenantId !== scope.tenantId || charge.enterpriseId !== scope.enterpriseId
    || charge.state !== "confirmed" || charge.source.kind !== "claim" || charge.source.lineId !== "claim" || !basis)
    throw new Error("须读取本企业已确认的原理赔费用，不能使用普通运费或其他企业资料");
  const compensation = basis.direction === "customer_compensation", own = compensation ? basis.debtor : basis.creditor,
    other = compensation ? basis.creditor : basis.debtor, direction = compensation ? "payable" : "receivable";
  if (basis.tenantId !== scope.tenantId || basis.enterpriseId !== scope.enterpriseId || basis.claimId !== charge.source.id
    || basis.settlementDirection !== direction || charge.direction !== direction || charge.business.kind !== "transport"
    || charge.business.id !== basis.orderId || own.enterpriseId !== scope.enterpriseId || own.directoryPartyId !== null
    || own.kind === null || other.kind === null || !other.directoryPartyId || other.directoryPartyId !== charge.counterpartyId || other.enterpriseId === scope.enterpriseId
    || charge.amounts.gross !== basis.amount || charge.currency !== basis.currency)
    throw new Error("原理赔费用、合同、债务主体或方向不一致，请重新核对原依据");
  return { chargeId: charge.id, partyName: other.legalName, directionLabel: compensation ? "客户赔付付款" : "供应商追偿收款",
    fields: { claim: { id: basis.claimId, revision: basis.claimRevision }, business: { kind: "transport", id: basis.orderId },
      counterpartyId: other.directoryPartyId, kind: compensation ? "payment" : "receipt" } };
}
