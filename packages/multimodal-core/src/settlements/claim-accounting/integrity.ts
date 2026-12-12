/** 核原理赔与发布依据的内部守恒；历史计算仅用记录自身快照，不查当前费率。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { BillingCalculatedLine } from "../../billing/contracts";
import { calculateBillingLine } from "../../billing/calculation";
import { decimal, money } from "../../billing/decimal";
import { claimParties, CLAIM_FEE_LINE } from "../claim-finance/authority";
import { requireBalancedAmounts, requirePositiveAmount, settlementConflict } from "../ledger";
import { ClaimAccountingRecord, ConfirmClaimAccounting, StoredClaimAccountingReceipt } from "./contracts";

export function assertClaimAccounting(input: unknown): ClaimAccountingRecord {
  const value = ClaimAccountingRecord.parse(input), basis = value.basis, parties = claimParties(basis), line = value.billing;
  requireBalancedAmounts(value.amounts); requirePositiveAmount(value.amounts.gross);
  if (value.tenantId !== basis.tenantId || value.enterpriseId !== basis.enterpriseId || value.claimId !== basis.claimId
    || value.claimRevision !== basis.claimRevision || value.amounts.gross !== basis.amount
    || (value.version === 1 ? value.replacesId !== null : !value.replacesId)
    || Date.parse(value.confirmedAt) < Date.parse(basis.confirmedAt) || line.status !== "ready")
    return settlementConflict("理赔价税依据与原债务、版本或确认时间不一致");
  if (line.status !== "ready") return settlementConflict("理赔财务依据尚未核定实际价税");
  const snapshot = line.snapshot;
  if (line.lineId !== CLAIM_FEE_LINE || line.ruleId !== snapshot.ruleId || snapshot.tenantId !== value.tenantId
    || snapshot.enterpriseId !== value.enterpriseId || snapshot.charge.category !== "compensation"
    || snapshot.rule.chargeDefinitionId !== snapshot.charge.id || snapshot.rule.taxProfileId !== snapshot.tax.id
    || snapshot.rule.direction !== (basis.direction === "customer_compensation" ? "sales" : "purchase")
    || snapshot.seller.id !== (basis.direction === "customer_compensation" ? value.enterpriseId : parties.other.directoryPartyId)
    || snapshot.seller.registrationCode !== parties.seller.registrationCode
    || requestFingerprint(line.amounts) !== requestFingerprint(value.amounts))
    settlementConflict("理赔科目、计费版本、主体及实际价税未核平");
  const original = calculateBillingLine(snapshot, { lineId: line.lineId, ruleId: line.ruleId, measurements: line.measurements });
  if (value.method === "published_rule") {
    if (snapshot.tax.treatment === "external_only" || original.status !== "ready"
      || requestFingerprint(original) !== requestFingerprint(line)) settlementConflict("原发布赔付规则不能支持本次确认的价税");
  } else {
    if (snapshot.tax.treatment !== "external_only" || snapshot.rule.unit !== "fixed" || snapshot.rule.pricing.kind !== "fixed"
      || line.unit !== "fixed" || line.quantity !== "1" || line.chargeableDays !== null || line.minimumApplied)
      return settlementConflict("外部理赔价税须沿已发布的固定赔付科目及明确特殊计税依据");
    const pricingAmount = snapshot.rule.priceBasis === "inclusive" ? value.amounts.gross : value.amounts.net;
    if (money(decimal(snapshot.rule.pricing.amount), snapshot.rule.amountRounding) !== pricingAmount || line.pricingAmount !== pricingAmount)
      settlementConflict("外部原价税与发布赔付规则的计价金额不一致");
    const expected = BillingCalculatedLine.parse({ lineId: CLAIM_FEE_LINE, ruleId: snapshot.ruleId, measurements: line.measurements,
      snapshot, status: "ready", unit: "fixed", quantity: "1", chargeableDays: null, minimumApplied: false,
      pricingAmount, amounts: value.amounts, steps: [{ label: `核准外部价税：${value.externalReference}`, quantity: "1", unitPrice: snapshot.rule.pricing.amount }] });
    if (requestFingerprint(line) !== requestFingerprint(expected)) settlementConflict("外部理赔价税记录缺少准确原引用及计算投影");
  }
  const source = { basis, line: original, latest: value.version === 1 ? null : { id: value.replacesId, version: value.version - 1 } };
  if (requestFingerprint(source) !== value.sourceFingerprint) settlementConflict("理赔财务依据与当次准备的原来源指纹不一致");
  return value;
}
export function assertClaimAccountingReceipt(input: unknown): StoredClaimAccountingReceipt {
  const receipt = StoredClaimAccountingReceipt.parse(input), value = assertClaimAccounting(receipt.value);
  const command = ConfirmClaimAccounting.parse({ operationId: value.operationId, ruleId: value.billing.ruleId,
    measurements: value.billing.measurements, expectedClaimRevision: value.claimRevision, expectedVersion: value.version - 1,
    sourceFingerprint: value.sourceFingerprint, amounts: value.amounts, externalReference: value.externalReference, evidence: value.evidence });
  const fingerprint = requestFingerprint({ actorId: receipt.actorId, enterpriseId: receipt.enterpriseId, claimId: value.claimId,
    action: "confirm_claim_accounting", command });
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.confirmedBy || receipt.fingerprint !== fingerprint
    || receipt.enterprise.tenantId !== value.tenantId || receipt.enterprise.id !== value.enterpriseId)
    settlementConflict("理赔依据原收据与办理人、企业及不可变记录不一致");
  return receipt;
}
