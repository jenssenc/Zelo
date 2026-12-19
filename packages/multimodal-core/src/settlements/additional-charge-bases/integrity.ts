/** 核原合同、相应确认、独立来源及真实价税；本企业映射不运行定价公式，也不冒充历史约定费率。 */
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PricingSnapshot } from "../../billing/contracts";
import { assertBillingSnapshotScope } from "../../billing/receipts";
import { validateInvoiceAmounts } from "../../invoices/ledger";
import { requireBalancedAmounts, requirePositiveAmount, settlementConflict } from "../ledger";
import { AdditionalChargeContract, AdditionalChargeRecord, ConfirmAdditionalCharge, StoredAdditionalChargeReceipt,
  type AdditionalChargeDetails, type AdditionalChargeOrigin } from "./contracts";

export function additionalChargeIdentity(parts: readonly unknown[]) {
  const hex = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export const additionalChargeBasisId = (tenantId: string, origin: AdditionalChargeOrigin, details: AdditionalChargeDetails) =>
  additionalChargeIdentity(["multimodal-additional-charge-v1", tenantId, origin.kind, origin.id, details.agreement.reference, details.agreement.lineKey]);
export const additionalChargeSource = (origin: AdditionalChargeOrigin, basisId: string) => ({ ...origin, lineId: `additional-${basisId}` });
export function assertAdditionalContract(input: unknown): AdditionalChargeContract {
  const value = AdditionalChargeContract.parse(input), own = value.direction === "receivable" ? value.seller : value.buyer,
    other = value.direction === "receivable" ? value.buyer : value.seller;
  if (own.enterpriseId !== value.enterpriseId || own.directoryPartyId !== null || other.directoryPartyId !== value.counterpartyId
    || other.enterpriseId === value.enterpriseId || (value.origin.kind === "service") !== (value.business.kind === "service")
    || (value.origin.kind === "commission") !== (value.contract.kind === "commission")
    || value.cancellation && (value.origin.kind !== "commission" || value.cancellation.revision <= value.contract.revision
      || Date.parse(value.cancellation.effectiveAt) < Date.parse(value.acceptedAt)
      || Date.parse(value.cancellation.effectiveAt) > Date.parse(value.cancellation.recordedAt))
    || (value.origin.kind !== "commission" && (value.origin.id !== value.business.id || value.direction !== "receivable")))
    settlementConflict("附加费用原合同或真实销购主体不一致");
  return value;
}
export function assertAdditionalDetails(basis: AdditionalChargeContract, details: AdditionalChargeDetails, now: string) {
  requireBalancedAmounts(details.amounts); requirePositiveAmount(details.amounts.gross);
  const start = Date.parse(details.startedAt), end = details.endedAt === null ? null : Date.parse(details.endedAt), occurred = Date.parse(details.occurredAt);
  if (start < Date.parse(basis.acceptedAt) || start > occurred || occurred > Date.parse(now) || end !== null && (end < start || end > occurred)
    || (details.endedAt === null) !== (details.endEvidence === null)
    || ["waiting", "storage", "container"].includes(details.category) && end === null
    || details.agreement.kind === "counterparty_confirmation" && (Date.parse(details.agreement.confirmedAt) > Date.parse(now)
      || Date.parse(details.agreement.confirmedAt) < Date.parse(basis.acceptedAt)))
    settlementConflict("实际附加费须有原接受后的起止、适用条件及已取得的相应确认，不能用未来事件或通知代替");
  if (basis.cancellation && (occurred > Date.parse(basis.cancellation.effectiveAt) || details.agreement.kind !== "counterparty_confirmation"
    || Date.parse(details.agreement.confirmedAt) < Date.parse(basis.cancellation.effectiveAt)))
    settlementConflict("已取消委托只可核准取消前已发生或在取消时成立的原费用，须有本次取消确认后相应方对该笔金额的实际确认");
}
export function assertAdditionalMapping(basis: AdditionalChargeContract, mapping: PricingSnapshot, details: AdditionalChargeDetails) {
  assertBillingSnapshotScope(mapping, basis.tenantId, basis.enterpriseId);
  const sales = basis.direction === "receivable", sellerId = sales ? basis.enterpriseId : basis.counterpartyId;
  if (mapping.rule.direction !== (sales ? "sales" : "purchase") || mapping.seller.kind !== (sales ? "enterprise" : "carrier")
    || mapping.seller.id !== sellerId || mapping.seller.registrationCode !== basis.seller.registrationCode
    || mapping.seller.legalName !== basis.seller.legalName || mapping.tax.sellerPartyId !== (sales ? null : basis.counterpartyId)
    || mapping.tax.seller?.id !== sellerId || mapping.charge.state !== "active" || mapping.tax.state !== "published"
    || mapping.charge.category === "compensation")
    settlementConflict("附加费须关联本账簿企业收费科目及原销售方税务，不能借赔付科目、买方内部配置或套税率");
  validateInvoiceAmounts(details.amounts, { category: mapping.tax.taxCategory, treatment: mapping.tax.treatment,
    rate: mapping.tax.rate, rounding: mapping.tax.rounding }, false, mapping.rule.priceBasis);
}
export function assertAdditionalRecord(input: unknown): AdditionalChargeRecord {
  const value = AdditionalChargeRecord.parse(input), basis = assertAdditionalContract(value.basis);
  assertAdditionalDetails(basis, value.details, value.confirmedAt); assertAdditionalMapping(basis, value.mapping, value.details);
  if (value.tenantId !== basis.tenantId || value.enterpriseId !== basis.enterpriseId
    || value.basisId !== additionalChargeBasisId(value.tenantId, basis.origin, value.details)
    || requestFingerprint(value.source) !== requestFingerprint(additionalChargeSource(basis.origin, value.basisId))
    || (value.version === 1 ? value.replacesId !== null : value.replacesId === null)
    || value.sourceFingerprint !== requestFingerprint({ basis, mapping: value.mapping, details: value.details,
      latest: value.version === 1 ? null : { id: value.replacesId, version: value.version - 1 } }))
    settlementConflict("附加费核准依据与不可变版本、唯一来源或准备正文不一致");
  return value;
}
export function assertAdditionalReceipt(input: unknown): StoredAdditionalChargeReceipt {
  const receipt = StoredAdditionalChargeReceipt.parse(input), value = assertAdditionalRecord(receipt.value);
  const command = ConfirmAdditionalCharge.parse({ origin: value.basis.origin, direction: value.basis.direction,
    counterpartyId: value.basis.counterpartyId, ruleId: value.mapping.ruleId, details: value.details, operationId: value.operationId,
    expectedVersion: value.version - 1, sourceFingerprint: value.sourceFingerprint, evidence: value.evidence });
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.confirmedBy || receipt.enterprise.tenantId !== value.tenantId || receipt.enterprise.id !== value.enterpriseId
    || receipt.fingerprint !== requestFingerprint({ actorId: receipt.actorId, enterpriseId: receipt.enterpriseId, action: "confirm_additional_charge", command }))
    settlementConflict("附加费原收据与当前原办理身份、企业或不可变正文不一致");
  return receipt;
}
