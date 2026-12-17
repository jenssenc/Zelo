/** 核原接受版本、双方约定金额和本企业映射；验证价税但不运行定价公式，也不改写历史主体。 */
import { createHash } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { PricingSnapshot } from "../../billing/contracts";
import { assertBillingSnapshotScope } from "../../billing/receipts";
import { validateInvoiceAmounts } from "../../invoices/ledger";
import { requireBalancedAmounts, requirePositiveAmount, settlementConflict } from "../ledger";
import { ConfirmProcurementReceivable, ProcurementReceivableRecord, ProcurementReceivableSource, StoredProcurementReceivableReceipt } from "./contracts";

function identity(parts: unknown[]) {
  const hex = createHash("sha256").update(JSON.stringify(parts)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
export const procurementMappingId = (enterpriseId: string, commissionId: string, lineId: string) =>
  identity(["multimodal-procurement-receivable-v1", enterpriseId, commissionId, lineId]);
export function assertProcurementSource(input: unknown): ProcurementReceivableSource {
  const value = ProcurementReceivableSource.parse(input);
  requireBalancedAmounts(value.amounts); requirePositiveAmount(value.amounts.gross);
  if (value.business.kind !== "transport" || value.seller.enterpriseId !== value.enterpriseId || value.seller.directoryPartyId !== null
    || !value.buyer.enterpriseId || value.buyer.enterpriseId === value.enterpriseId || value.buyer.directoryPartyId !== value.counterpartyId
    || value.seller.kind !== "organization" || value.buyer.kind !== "organization"
    || value.tradeId !== identity(["multimodal-trade-v1", value.tenantId, value.source])
    || Date.parse(value.occurredAt) < Date.parse(value.acceptedAt))
    settlementConflict("供应商应收原接受条款、双方主体或唯一交易引用不一致");
  return value;
}
export function assertProcurementMapping(basis: ProcurementReceivableSource, mapping: PricingSnapshot) {
  assertBillingSnapshotScope(mapping, basis.tenantId, basis.enterpriseId);
  if (mapping.rule.direction !== "sales" || mapping.seller.kind !== "enterprise" || mapping.seller.id !== basis.enterpriseId
    || mapping.seller.registrationCode !== basis.seller.registrationCode || mapping.seller.legalName !== basis.seller.legalName
    || mapping.tax.sellerPartyId !== null || mapping.tax.seller?.id !== basis.enterpriseId
    || mapping.tax.seller.registrationCode !== basis.seller.registrationCode
    || mapping.charge.state !== "active" || mapping.tax.state !== "published")
    settlementConflict("须选择供应商本企业已发布的收费项、收入科目及本方税务依据");
  validateInvoiceAmounts(basis.amounts, { category: mapping.tax.taxCategory, treatment: mapping.tax.treatment,
    rate: mapping.tax.rate, rounding: mapping.tax.rounding }, false, mapping.rule.priceBasis);
}
export function assertProcurementReceivable(input: unknown): ProcurementReceivableRecord {
  const value = ProcurementReceivableRecord.parse(input), basis = assertProcurementSource(value.basis);
  assertProcurementMapping(basis, value.mapping);
  if (value.tenantId !== basis.tenantId || value.enterpriseId !== basis.enterpriseId
    || value.mappingId !== procurementMappingId(value.enterpriseId, basis.source.id, basis.source.lineId)
    || value.acceptedRevision !== basis.acceptedRevision || requestFingerprint(value.amounts) !== requestFingerprint(basis.amounts)
    || (value.version === 1 ? value.replacesId !== null : !value.replacesId)
    || Date.parse(value.confirmedAt) < Date.parse(basis.acceptedAt))
    settlementConflict("供应商应收核准记录与原接受版本或约定价税不一致");
  const source = { basis, mapping: value.mapping, latest: value.version === 1 ? null : { id: value.replacesId, version: value.version - 1 } };
  if (requestFingerprint(source) !== value.sourceFingerprint) settlementConflict("供应商应收核准记录缺少准确准备依据");
  return value;
}
export function assertProcurementReceivableReceipt(input: unknown): StoredProcurementReceivableReceipt {
  const receipt = StoredProcurementReceivableReceipt.parse(input), value = assertProcurementReceivable(receipt.value);
  const command = ConfirmProcurementReceivable.parse({ operationId: value.operationId, ruleId: value.mapping.ruleId,
    expectedAcceptedRevision: value.acceptedRevision, expectedVersion: value.version - 1, sourceFingerprint: value.sourceFingerprint,
    externalReference: value.externalReference, evidence: value.evidence });
  const fingerprint = requestFingerprint({ actorId: receipt.actorId, enterpriseId: receipt.enterpriseId,
    commissionId: value.basis.source.id, lineId: value.basis.source.lineId, action: "confirm_procurement_receivable", command });
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.confirmedBy || receipt.fingerprint !== fingerprint
    || receipt.enterprise.tenantId !== value.tenantId || receipt.enterprise.id !== value.enterpriseId)
    settlementConflict("供应商应收原收据与办理人、企业或不可变正文不一致");
  return receipt;
}

