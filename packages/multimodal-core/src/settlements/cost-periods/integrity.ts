/** 期间由财务明示；逐原金额守恒及不重叠窗口防止同一成本重复归入报表。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { settlementConflict, moneyCents, signedMoney, positiveMoney, chargeAmounts } from "../ledger";
import { SignedSettlementMoney, type Charge, type ChargeAdjustment } from "../contracts";
import { CostPeriodWindow, type CostPeriodApproval, type CostPeriodView } from "./contracts";
export const signedCostCents = (value: string) => BigInt(SignedSettlementMoney.parse(value).replace(".", ""));
export function assertCostWindow(input: unknown) {
  const window = CostPeriodWindow.parse(input);
  const from = Date.parse(window.from), until = Date.parse(window.until);
  if (!Number.isFinite(from) || !Number.isFinite(until) || from >= until) return settlementConflict("成本期间须为非空半开区间");
  let timeZone: string;
  try { timeZone = new Intl.DateTimeFormat("en-US", { timeZone: window.timeZone }).resolvedOptions().timeZone; }
  catch { return settlementConflict("成本期间时区无效"); }
  return { from: new Date(from).toISOString(), until: new Date(until).toISOString(), timeZone };
}
export function costPeriodsOverlap(left: Pick<CostPeriodWindow, "from" | "until">, right: Pick<CostPeriodWindow, "from" | "until">) {
  return Date.parse(left.from) < Date.parse(right.until) && Date.parse(right.from) < Date.parse(left.until);
}
export function costPeriodSourceFacts(charge: Charge, adjustments: readonly ChargeAdjustment[]) {
  if (new Set(adjustments.map(row => row.id)).size !== adjustments.length || adjustments.some(row => row.tenantId !== charge.tenantId
    || row.enterpriseId !== charge.enterpriseId || row.chargeId !== charge.id)) return settlementConflict("成本期间原调整重复或越界");
  const sorted = [...adjustments].sort((left, right) => left.id.localeCompare(right.id));
  const sources: CostPeriodView["sources"] = [{ sourceKind: "charge", sourceId: charge.id, name: charge.chargeName,
    occurredAt: charge.occurredAt, gross: charge.amounts.gross, tax: charge.amounts.tax }];
  for (const adjustment of sorted) {
    const sign = adjustment.kind === "credit" ? -1n : 1n;
    sources.push({ sourceKind: "adjustment", sourceId: adjustment.id, name: adjustment.reason, occurredAt: adjustment.occurredAt,
      gross: signedMoney(sign * moneyCents(adjustment.amounts.gross)), tax: signedMoney(sign * moneyCents(adjustment.amounts.tax)) });
  }
  return { sources, amounts: chargeAmounts(charge, sorted), sourceFingerprint: requestFingerprint({ charge, adjustments: sorted }) };
}
export function assertCostPeriodApprovalScope(approval: CostPeriodApproval, charge: Charge) {
  if (approval.tenantId !== charge.tenantId || approval.enterpriseId !== charge.enterpriseId || approval.chargeId !== charge.id
    || approval.counterpartyId !== charge.counterpartyId || approval.business.kind !== charge.business.kind || approval.business.id !== charge.business.id
    || approval.chargeRevision > charge.revision) return settlementConflict("成本期间核准与原费用关系不一致");
}
export function assertCostPeriodLines(lines: CostPeriodApproval["lines"], source: Pick<CostPeriodView, "sources" | "cost" | "taxConfirmation">) {
  if (!source.taxConfirmation || source.cost === null) return settlementConflict("须先核实原采购抵扣依据及费用金额");
  const groups = new Map(source.sources.map(row => [`${row.sourceKind}:${row.sourceId}`, { source: row, cost: 0n, tax: 0n, count: 0 }]));
  if (groups.size !== source.sources.length) return settlementConflict("成本期间金额来源重复");
  const windows = new Map<string, ReturnType<typeof assertCostWindow>>();
  const allocations = new Set<string>();
  for (const line of lines) {
    const window = assertCostWindow({ from: line.from, until: line.until, timeZone: line.timeZone }), key = JSON.stringify(window);
    for (const [otherKey, other] of windows) if (otherKey !== key && (other.timeZone !== window.timeZone
      || costPeriodsOverlap(other, window)))
      return settlementConflict("成本归属期间须采用同一时区且不同窗口不能重叠");
    windows.set(key, window);
    const sourceKey = `${line.sourceKind}:${line.sourceId}`, group = groups.get(sourceKey), rowKey = `${sourceKey}:${key}`;
    if (!group || allocations.has(rowKey)) return settlementConflict("期间行须引用本费用的原金额来源，每个来源在同一期间只能登记一次");
    allocations.add(rowKey);
    const cost = signedCostCents(line.cost), tax = signedCostCents(line.deductibleTax), gross = signedCostCents(group.source.gross);
    if (gross === 0n ? cost !== 0n || tax !== 0n || group.count > 0 : cost === 0n && tax === 0n)
      return settlementConflict("期间行金额须与原来源一致，原零额只登记一行");
    if (gross >= 0n ? cost < 0n || tax < 0n : cost > 0n || tax > 0n)
      return settlementConflict("期间成本及抵扣方向须与原费用或调整一致");
    group.cost += cost; group.tax += tax; group.count++;
  }
  let cost = 0n, tax = 0n;
  for (const group of groups.values()) {
    const gross = signedCostCents(group.source.gross), originalTax = signedCostCents(group.source.tax);
    if (!group.count || group.cost + group.tax !== gross || (originalTax >= 0n ? group.tax < 0n || group.tax > originalTax : group.tax > 0n || group.tax < originalTax))
      return settlementConflict("各原费用/调整须完整归属，成本加抵扣等于原含税额且抵扣不超原税额");
    cost += group.cost; tax += group.tax;
  }
  if (tax !== moneyCents(source.taxConfirmation.deductibleTax) || signedMoney(cost) !== source.cost)
    return settlementConflict("期间归属与原已确认累计成本或抵扣不守恒");
}

export function assertStoredCostPeriodApproval(value: CostPeriodApproval) {
  const base = value.sources.filter(source => source.sourceKind === "charge");
  const covered = new Set(value.taxConfirmation.coveredAdjustments);
  const taxAdjustments = value.sources.filter(source => source.sourceKind === "adjustment" && signedCostCents(source.tax) !== 0n);
  if ((value.revision === 1 ? value.previousId !== null : !value.previousId || value.previousId === value.id)
    || base.length !== 1 || base[0]?.sourceId !== value.chargeId || value.taxConfirmation.revision > value.chargeRevision
    || covered.size !== value.taxConfirmation.coveredAdjustments.length || covered.size !== taxAdjustments.length
    || taxAdjustments.some(source => !covered.has(source.sourceId)))
    return settlementConflict("成本期间核准缺准确原费用、前版或抵扣覆盖依据");
  const totalGross = value.sources.reduce((sum, source) => sum + signedCostCents(source.gross), 0n);
  const cost = positiveMoney(totalGross - moneyCents(value.taxConfirmation.deductibleTax));
  assertCostPeriodLines(value.lines, { sources: value.sources, taxConfirmation: value.taxConfirmation, cost });
}
