/** 从原核准金额、计量与明确税务依据核守恒，分摊使用原工具；不套当前运费税率，不改历史金额。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { compare, decimal } from "../../billing/decimal";
import { moneyCents, positiveMoney, requirePositiveAmount, settlementConflict, splitDirectCost } from "../ledger";
import { ConfirmDirectCostBasis, DirectCostBasisFields, DirectCostBasisRecord, StoredDirectCostBasisReceipt,
  type DirectCostPreparationBasis } from "./contracts";

export function assertDirectCostMeasurements(value: DirectCostBasisFields, confirmedAt?: string): void {
  if (value.basis === "ratio") {
    if (value.measurements !== undefined) settlementConflict("固定比例不得附带另一种实际计量依据");
    return;
  }
  const measurements = value.measurements;
  if (!measurements || (value.basis === "weight" ? !["kg", "tonne"].includes(measurements.unit)
    : measurements.unit !== (value.basis === "volume" ? "m3" : "km")))
    return settlementConflict("按实分摊须提供与重量、体积或里程对应的同单位原计量凭据");
  if (measurements.rows.length !== value.items.length) settlementConflict("原计量凭据须逐项对应本次全部分摊合同");
  const seen = new Set<string>();
  for (const item of value.items) {
    const key = JSON.stringify([item.business.kind, item.business.id]);
    const matches = measurements.rows.filter(row => row.business.kind === item.business.kind && row.business.id === item.business.id);
    if (seen.has(key) || matches.length !== 1 || compare(decimal(matches[0].quantity), decimal(item.weight)) !== 0)
      settlementConflict("原计量值、合同或唯一凭据范围与本次分摊不一致");
    if (confirmedAt && Date.parse(matches[0].measuredAt) > Date.parse(confirmedAt))
      settlementConflict("计量尚未发生，不能核准为实际成本分摊依据");
    seen.add(key);
  }
}

export function directCostAmount(input: DirectCostBasisFields): string {
  const value = DirectCostBasisFields.parse(input), gross = moneyCents(value.grossAmount);
  assertDirectCostMeasurements(value);
  requirePositiveAmount(value.grossAmount);
  if (value.inputTax !== null && moneyCents(value.inputTax) > gross) settlementConflict("原费用税额不能超过原含税额");
  if (value.taxStatus === "estimated") {
    if (value.deductibleTax !== null) settlementConflict("未核定税务不能先扣除可抵税额");
    return value.grossAmount;
  }
  if (value.inputTax === null || value.deductibleTax === null || !value.taxEvidence)
    return settlementConflict("税务已核须明确原税额、可抵税额及核准依据；零额也须明确确认");
  if (moneyCents(value.deductibleTax) > moneyCents(value.inputTax)) settlementConflict("可抵税额不能超过本费用原税额");
  const amount = positiveMoney(gross - moneyCents(value.deductibleTax)); requirePositiveAmount(amount);
  return amount;
}
export function directCostPreparationFingerprint(enterpriseId: string, basisId: string, fields: DirectCostBasisFields,
  preparation: DirectCostPreparationBasis): string {
  return requestFingerprint({ enterpriseId, basisId, fields, preparation });
}
export function assertDirectCostBasis(input: unknown): DirectCostBasisRecord {
  const value = DirectCostBasisRecord.parse(input), preparation = value.preparation;
  assertDirectCostMeasurements(value.fields, value.confirmedAt);
  if (value.costAmount !== directCostAmount(value.fields) || preparation.expectedVersion !== value.version - 1
    || preparation.previousId !== value.replacesId || (value.version === 1 ? value.replacesId !== null : value.replacesId === null)
    || value.version === 1 && preparation.previousCost !== null
    || Date.parse(value.confirmedAt) < Date.parse(value.fields.occurredAt))
    settlementConflict("自营成本依据金额、前版或确认时间与原文不一致");
  splitDirectCost({ amount: value.costAmount, ...value.fields });
  if (preparation.businesses.length !== value.fields.items.length
    || preparation.businesses.some((source, index) => source.tenantId !== value.tenantId || source.enterpriseId !== value.enterpriseId
      || source.business.kind !== value.fields.items[index].business.kind || source.business.id !== value.fields.items[index].business.id)
    || directCostPreparationFingerprint(value.enterpriseId, value.basisId, value.fields, preparation) !== value.sourceFingerprint)
    settlementConflict("成本依据的原业务范围或准备指纹不一致");
  return value;
}
export function assertDirectCostBasisReceipt(input: unknown): StoredDirectCostBasisReceipt {
  const receipt = StoredDirectCostBasisReceipt.parse(input), value = assertDirectCostBasis(receipt.value);
  const command = ConfirmDirectCostBasis.parse({ ...value.fields, operationId: value.operationId,
    expectedVersion: value.version - 1, sourceFingerprint: value.sourceFingerprint });
  const fingerprint = requestFingerprint({ actorId: receipt.actorId, enterpriseId: receipt.enterpriseId,
    basisId: value.basisId, action: "confirm_direct_cost_basis", command });
  if (receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId || receipt.operationId !== value.operationId
    || receipt.actorId !== value.confirmedBy || receipt.fingerprint !== fingerprint
    || receipt.enterprise.tenantId !== value.tenantId || receipt.enterprise.id !== value.enterpriseId)
    settlementConflict("成本依据原收据与原办理人、企业或不可变正文不一致");
  return receipt;
}
