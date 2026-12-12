/** 理赔债务按原债务人/债权人复权；不把赔付、追偿解释为运输销售或采购，也不改历史金额。 */
import { MultimodalError } from "../../contracts";
import { ClaimFeeBasisSchema, type ClaimFeeBasis } from "../../exceptions/claim-contracts";
import { LegalPartySnapshot, type Charge, type MoneyMovement } from "../contracts";
import type { SettlementContext } from "../context";
import type { SettlementFeeFact, SettlementSources } from "../ports";
import { settlementConflict } from "../ledger";

export const CLAIM_FEE_LINE = "claim";
export function claimParties(basis: ClaimFeeBasis) {
  const compensation = basis.direction === "customer_compensation";
  if (basis.settlementDirection !== (compensation ? "payable" : "receivable")) settlementConflict("理赔债务方向与原确认不一致");
  const own = compensation ? basis.debtor : basis.creditor, other = compensation ? basis.creditor : basis.debtor;
  if (own.kind === null || other.kind === null) settlementConflict("理赔原主体类别尚待核，不能用当前目录补造历史主体");
  if (own.enterpriseId !== basis.enterpriseId || own.directoryPartyId !== null || !other.directoryPartyId || other.enterpriseId === basis.enterpriseId)
    settlementConflict("理赔债务缺少原责任企业或真实往来主体");
  return { own, other, partyKind: compensation ? "customer" as const : "carrier" as const,
    seller: LegalPartySnapshot.parse(compensation ? own : other), buyer: LegalPartySnapshot.parse(compensation ? other : own) };
}
export function assertClaimChargeIdentity(value: Pick<Charge, "tenantId" | "enterpriseId" | "source" | "claim" | "business" | "direction" | "counterpartyId" | "seller" | "buyer" | "amounts" | "dueAt" | "occurredAt" | "benefits">) {
  if (value.source.kind !== "claim") {
    if (value.claim) settlementConflict("普通运输费用不能携带理赔债务依据");
    return;
  }
  if (!value.claim) settlementConflict("原理赔费用缺少已确认债务快照");
  const basis = ClaimFeeBasisSchema.parse(value.claim), parties = claimParties(basis);
  if (value.tenantId !== basis.tenantId || value.enterpriseId !== basis.enterpriseId || value.source.id !== basis.claimId || value.source.lineId !== CLAIM_FEE_LINE
    || value.business.kind !== "transport" || value.business.id !== basis.orderId || value.direction !== basis.settlementDirection
    || value.counterpartyId !== parties.other.directoryPartyId || value.amounts.gross !== basis.amount || value.dueAt !== basis.dueAt
    || value.occurredAt !== basis.confirmedAt || value.benefits !== null
    || JSON.stringify(value.seller) !== JSON.stringify(parties.seller) || JSON.stringify(value.buyer) !== JSON.stringify(parties.buyer))
    settlementConflict("理赔费用与原确认债务、期限或历史销购主体不一致");
  return basis;
}
const denied = (): never => { throw new MultimodalError("denied", "当前不可读取该理赔原债务及真实往来主体"); };
export async function currentClaimBasis(context: SettlementContext, sources: Partial<SettlementSources>, id: string, revision?: number) {
  const raw = await sources.claimBasis?.(context.store, context.access, context.enterprise.id, id, revision);
  if (!raw) return denied();
  const basis = ClaimFeeBasisSchema.parse(raw);
  if (basis.tenantId !== context.access.tenantId || basis.enterpriseId !== context.enterprise.id || basis.claimId !== id
    || revision !== undefined && basis.claimRevision !== revision) return denied();
  const parties = claimParties(basis), party = await context.store.directory.party(context.enterprise.id, parties.other.directoryPartyId!);
  if (!party || party.id !== parties.other.directoryPartyId || party.tenantId !== basis.tenantId || party.enterpriseId !== basis.enterpriseId
    || party.state === "deleted" || party.kind !== parties.partyKind || party.entityKind !== parties.other.kind
    || party.registrationCode !== parties.other.registrationCode || parties.other.enterpriseId !== null && party.linkedEnterpriseId !== parties.other.enterpriseId
    || parties.own.registrationCode !== context.enterprise.creditCode) return denied();
  return basis;
}
export async function assertClaimChargeAuthority(context: SettlementContext, sources: Partial<SettlementSources>, value: Charge | SettlementFeeFact) {
  const historical = assertClaimChargeIdentity(value);
  if (!historical) return;
  // 读取原收据只核当前权威和原范围；不以当前金额、修订或到期日重写当次结果。
  const original = await currentClaimBasis(context, sources, historical.claimId, historical.claimRevision);
  if (JSON.stringify(original) !== JSON.stringify(historical)) return denied();
}
export async function assertClaimMovementAuthority(context: SettlementContext, sources: Partial<SettlementSources>,
  value: Pick<MoneyMovement, "business" | "counterpartyId" | "kind" | "claim">, currentRevision = false) {
  if (!value.claim) return denied();
  const basis = await currentClaimBasis(context, sources, value.claim.id, currentRevision ? undefined : value.claim.revision), parties = claimParties(basis);
  if (!value.business || value.business.kind !== "transport" || value.business.id !== basis.orderId || value.counterpartyId !== parties.other.directoryPartyId
    || value.kind !== (basis.settlementDirection === "receivable" ? "receipt" : "payment")) return denied();
  if (currentRevision && value.claim.revision !== basis.claimRevision) throw new MultimodalError("revision_conflict", "理赔确认版本已变化，请核对原债务");
  return basis;
}
