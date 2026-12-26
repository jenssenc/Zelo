/** 业务账余额只由原正反流水推导；退款反向核销计一次，超收产生负待收余额而不被强制归零。 */
import { MultimodalError } from "../contracts";
import { BillingMoney, BillingTotals } from "../billing/contracts";
import { isZeroFixedTotal } from "../billing/contract-line-pricing";
import { decimal, exact, add, compare } from "../billing/decimal";
import { isZeroCostReplacement } from "./cost-reversals/zero";
import { ChargeBalanceSchema, CostAllocationSchema, MovementBalanceSchema, SignedSettlementMoney, type Charge, type ChargeAdjustment, type CostAllocation,
  type MoneyMovement, type Refund, type RevenueRecognition, type SettlementAllocation } from "./contracts";

export const moneyCents = (value: string) => { BillingMoney.parse(value); return BigInt(value.replace(".", "")); };
export function signedMoney(value: bigint) {
  const magnitude = value < 0n ? -value : value;
  return SignedSettlementMoney.parse(`${value < 0n ? "-" : ""}${magnitude / 100n}.${String(magnitude % 100n).padStart(2, "0")}`);
}
export const positiveMoney = (value: bigint) => BillingMoney.parse(signedMoney(value));
export const settlementConflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function requirePositiveAmount(value: string) { if (moneyCents(value) <= 0n) settlementConflict("办理金额须大于零"); }
export function requireBalancedAmounts(value: { net: string; tax: string; gross: string }) {
  BillingTotals.parse(value);
  if (moneyCents(value.net) + moneyCents(value.tax) !== moneyCents(value.gross)) settlementConflict("未税额与税额之和必须等于含税额");
}
/** 不形成债权的双边核价只保存在原非入账费用及其不可变操作结果中。 */
export function isNoReceivableCharge(charge: Charge) {
  const pricing = charge.contractPricing, approval = pricing?.kind === "fixed_total" ? pricing.revisedTotal : undefined;
  return Boolean(charge.noReceivable && charge.state === "void" && charge.revision > 1 && charge.confirmedAt === null && charge.confirmedBy === null
    && charge.deductibleTax === null && charge.taxEvidence === null && !charge.claim && charge.direction === "receivable"
    && charge.source.kind === "order" && charge.business.kind === "transport" && charge.source.id === charge.business.id
    && charge.amountAuthority === "verified_external" && pricing?.lineId === charge.source.lineId
    && approval && isZeroFixedTotal(approval) && approval.quantityChange.orderId === charge.business.id && charge.amountEvidence === approval.evidence
    && Date.parse(approval.confirmedAt) <= Date.parse(charge.occurredAt) && Date.parse(charge.occurredAt) <= Date.parse(charge.updatedAt)
    && charge.amounts.net === "0.00" && charge.amounts.tax === "0.00" && charge.amounts.gross === "0.00");
}
export function chargeAmounts(charge: Charge, adjustments: ChargeAdjustment[]) {
  requireBalancedAmounts(charge.amounts);
  if (charge.state !== "confirmed") return { net: "0.00", tax: "0.00", gross: "0.00" };
  const sum = (field: "net" | "tax" | "gross") => adjustments.reduce((total, adjustment) => {
    if (adjustment.chargeId !== charge.id || adjustment.tenantId !== charge.tenantId || adjustment.enterpriseId !== charge.enterpriseId) settlementConflict("费用调整归属不符");
    requireBalancedAmounts(adjustment.amounts);
    return total + (adjustment.kind === "credit" ? -1n : 1n) * moneyCents(adjustment.amounts[field]);
  }, moneyCents(charge.amounts[field]));
  const result = { net: positiveMoney(sum("net")), tax: positiveMoney(sum("tax")), gross: positiveMoney(sum("gross")) };
  requireBalancedAmounts(result); return result;
}
export function netAllocated(allocations: SettlementAllocation[]) {
  const ids = new Set<string>();
  let amount = 0n;
  for (const value of allocations) {
    if (ids.has(value.id)) settlementConflict("核销流水重复"); ids.add(value.id);
    requirePositiveAmount(value.amount); amount += (value.kind === "allocate" ? 1n : -1n) * moneyCents(value.amount);
  }
  for (const value of allocations) {
    if (value.kind === "allocate") allocationRemaining(value, allocations);
    else if (!allocations.some(original => original.id === value.originalId && original.kind === "allocate")) settlementConflict("反向流水缺少原正向核销");
  }
  if (amount < 0n) settlementConflict("反向核销超过原正向金额"); return amount;
}
export function allocationRemaining(original: SettlementAllocation, allocations: SettlementAllocation[]) {
  if (original.kind !== "allocate") settlementConflict("反向流水只能关联原正向核销");
  const reverse = allocations.filter(value => value.originalId === original.id);
  for (const value of reverse) if (value.kind === "allocate" || value.chargeId !== original.chargeId || value.movementId !== original.movementId
    || value.tenantId !== original.tenantId || value.enterpriseId !== original.enterpriseId) settlementConflict("反向流水与原核销归属不符");
  const amount = moneyCents(original.amount) - reverse.reduce((sum, value) => sum + moneyCents(value.amount), 0n);
  if (amount < 0n) settlementConflict("原核销已超额冲销"); return amount;
}
export const activeRefund = (value: Refund) => value.state === "reserved" || value.state === "unknown";
export function allocationRefundHeld(id: string, refunds: Refund[], excludingId?: string) {
  return refunds.filter(value => activeRefund(value) && value.id !== excludingId).flatMap(value => value.allocations)
    .filter(value => value.allocationId === id).reduce((sum, value) => sum + moneyCents(value.amount), 0n);
}
type RevenueAmount = Pick<RevenueRecognition, "amountNet" | "regions">;

export function assertRevenueRegions({ amountNet, regions }: RevenueAmount) {
  if (!regions) return;
  const seen = new Set<string>();
  let total = 0n;
  for (const line of regions) {
    if (seen.has(line.region)) settlementConflict("同一笔收入的同一归属地区只能列一次");
    seen.add(line.region);
    requirePositiveAmount(line.amountNet);
    total += moneyCents(line.amountNet);
  }
  if (total !== moneyCents(amountNet)) settlementConflict("归属地区的未税金额合计须等于本次收入净额");
}

// 冲减只消耗原确认未冲完的地区份额。多地区部分冲减的分配须由财务明确。
export function reversalRegions(original: RevenueRecognition, reversals: RevenueRecognition[], input: RevenueAmount) {
  if (!original.regions) {
    if (input.regions || reversals.some(row => row.regions)) settlementConflict("原收入未确认地区归属，冲减不能另行指定地区");
    return;
  }
  assertRevenueRegions(original);
  const remaining = new Map(original.regions.map(line => [line.region, moneyCents(line.amountNet)]));
  const deduct = (row: RevenueAmount) => {
    if (!row.regions) return settlementConflict("原收入已确认地区，冲减须有对应的归属金额");
    assertRevenueRegions(row);
    for (const line of row.regions) {
      const balance = (remaining.get(line.region) ?? 0n) - moneyCents(line.amountNet);
      if (balance < 0n) settlementConflict("冲减地区或金额超出原收入在该地区的剩余净额");
      if (balance === 0n) remaining.delete(line.region);
      else remaining.set(line.region, balance);
    }
  };
  for (const row of reversals) {
    if (row.kind !== "reverse" || row.originalId !== original.id || row.performanceId !== original.performanceId
      || row.chargeId !== original.chargeId || row.enterpriseId !== original.enterpriseId || row.tenantId !== original.tenantId)
      settlementConflict("地区冲减记录与原收入不一致");
    deduct(row);
  }
  if (input.regions) {
    deduct(input);
    return input.regions;
  }
  const available = [...remaining.entries()];
  if (available.length === 1 && moneyCents(input.amountNet) <= available[0][1])
    return [{ region: available[0][0], amountNet: input.amountNet }];
  if (available.reduce((sum, [, amount]) => sum + amount, 0n) !== moneyCents(input.amountNet))
    settlementConflict("跨地区收入部分冲减须逐项填写本次冲减地区和净额");
  return available.map(([region, amount]) => ({ region, amountNet: positiveMoney(amount) }));
}

export function revenueNet(revenues: RevenueRecognition[]) {
  const sum = revenues.reduce((total, value) => total + (value.kind === "recognize" ? 1n : -1n) * moneyCents(value.amountNet), 0n);
  if (sum < 0n) settlementConflict("收入冲减超过原确认净额"); return sum;
}
export function chargeBalance(charge: Charge, adjustments: ChargeAdjustment[], revenues: RevenueRecognition[], allocations: SettlementAllocation[], refunds: Refund[] = []) {
  const amounts = chargeAmounts(charge, adjustments), net = netAllocated(allocations), recognized = revenueNet(revenues);
  if (recognized > moneyCents(amounts.net) || revenues.some(value => value.chargeId !== charge.id) || allocations.some(value => value.chargeId !== charge.id)) settlementConflict("费用与收入或核销范围不一致");
  const refundable = allocations.filter(value => value.kind === "allocate").reduce((sum, value) => sum + allocationRemaining(value, allocations) - allocationRefundHeld(value.id, refunds), 0n);
  if (refundable < 0n) settlementConflict("退款占用超过原核销余额");
  return ChargeBalanceSchema.parse({ chargeId: charge.id, amounts, recognizedNet: positiveMoney(recognized), settledGross: positiveMoney(net),
    outstandingGross: signedMoney(moneyCents(amounts.gross) - net), refundableAllocationGross: positiveMoney(refundable) });
}
export function movementBalance(movement: MoneyMovement, allocations: SettlementAllocation[], refunds: Refund[]) {
  if (allocations.some(value => value.movementId !== movement.id || value.tenantId !== movement.tenantId || value.enterpriseId !== movement.enterpriseId)
    || refunds.some(value => value.movementId !== movement.id || value.tenantId !== movement.tenantId || value.enterpriseId !== movement.enterpriseId)) settlementConflict("款项、核销或退款范围不符");
  const confirmed = movement.state === "confirmed" ? moneyCents(movement.amount) : 0n, allocated = netAllocated(allocations);
  const succeeded = refunds.filter(value => value.state === "succeeded"), held = refunds.filter(activeRefund);
  const refunded = succeeded.reduce((sum, value) => sum + moneyCents(value.amount), 0n), reserved = held.reduce((sum, value) => sum + moneyCents(value.amount), 0n);
  const unallocatedHeld = held.reduce((sum, value) => sum + moneyCents(value.unallocatedAmount), 0n);
  for (const refund of refunds) {
    const selected = refund.allocations.reduce((sum, line) => sum + moneyCents(line.amount), 0n) + moneyCents(refund.unallocatedAmount);
    if (selected !== moneyCents(refund.amount)) settlementConflict("退款金额与原核销选择不平");
    if (refund.state === "succeeded") {
      const reversed = allocations.filter(value => value.refundId === refund.id);
      if (reversed.some(value => value.kind !== "refund") || reversed.reduce((sum, value) => sum + moneyCents(value.amount), 0n) !== selected - moneyCents(refund.unallocatedAmount)
        || reversed.length !== refund.allocations.length || refund.allocations.some(selection => reversed.filter(value => value.originalId === selection.allocationId && value.amount === selection.amount).length !== 1)) settlementConflict("成功退款缺少一次且完整的原核销反向流水");
    }
  }
  if (allocations.some(value => value.kind === "refund" && !succeeded.some(refund => refund.id === value.refundId))) settlementConflict("退款反向核销缺少原成功退款事实");
  const available = confirmed - refunded - allocated - unallocatedHeld, refundable = confirmed - refunded - reserved;
  if (available < 0n || refundable < 0n) settlementConflict("款项已超额核销或退款");
  return MovementBalanceSchema.parse({ movementId: movement.id, confirmedAmount: positiveMoney(confirmed), refundedAmount: positiveMoney(refunded),
    allocatedAmount: positiveMoney(allocated), availableAmount: positiveMoney(available), reservedRefundAmount: positiveMoney(reserved), refundableAmount: positiveMoney(refundable) });
}
export function splitDirectCost(input: Pick<CostAllocation, "amount" | "basis" | "items" | "remainderBusinessId">) {
  requirePositiveAmount(input.amount);
  const keys = input.items.map(value => `${value.business.kind}:${value.business.id}`);
  if (new Set(keys).size !== keys.length || input.items.filter(value => value.business.id === input.remainderBusinessId).length !== 1) settlementConflict("成本分摊对象或尾差归属不符");
  const weights = input.items.map(value => decimal(value.weight)), total = weights.reduce(add, exact(0n));
  if (compare(total, exact(0n)) <= 0 || input.basis === "ratio" && compare(total, exact(1n)) !== 0) settlementConflict("分摊依据须为正合计，固定比例合计须为1");
  const amount = moneyCents(input.amount), shares = weights.map(weight => amount * weight.numerator * total.denominator / (weight.denominator * total.numerator));
  const tail = amount - shares.reduce((sum, value) => sum + value, 0n), target = input.items.findIndex(value => value.business.id === input.remainderBusinessId);
  shares[target] += tail;
  return input.items.map((value, index) => ({ business: value.business, amount: positiveMoney(shares[index]) }));
}
export function activeDirectCosts(values: CostAllocation[]) {
  const scopedId = (value: CostAllocation, id: string) => JSON.stringify([value.tenantId, value.enterpriseId, id]);
  const businessId = (business: CostAllocation["items"][number]["business"]) => JSON.stringify([business.kind, business.id]);
  const records = new Map<string, CostAllocation>(), sources = new Set<string>();
  for (const value of values) {
    CostAllocationSchema.parse(value);
    if (value.amount === "0.00" && value.replacesId === null) settlementConflict("原成本首版须为正额，零额须关联原成本归零");
    const id = scopedId(value, value.id), source = scopedId(value, value.sourceId);
    if (records.has(id) || sources.has(source)) settlementConflict("原成本记录或同一成本来源重复，不能重复计入分摊");
    records.set(id, value); sources.add(source);
    const items = new Set(value.items.map(item => businessId(item.business))), allocated = new Set<string>();
    if (items.size !== value.items.length || value.allocations.length !== items.size
      || value.items.filter(item => item.business.id === value.remainderBusinessId).length !== 1)
      settlementConflict("原成本分摊对象或尾差归属不完整");
    let total = 0n;
    for (const line of value.allocations) {
      const business = businessId(line.business);
      if (!items.has(business) || allocated.has(business)) settlementConflict("原成本分摊关联重复或越出原计量对象");
      allocated.add(business); total += moneyCents(line.amount);
    }
    // 只核已存分摊的守恒；不按当前计量重算金额或另分尾差。
    if (total !== moneyCents(value.amount)) settlementConflict("原订单成本分摊合计与原成本不一致，不能给出精确利润");
  }
  const successors = new Map<string, string>();
  for (const value of values) {
    if (value.replacesId === null) continue;
    const previous = scopedId(value, value.replacesId);
    const original = records.get(previous);
    if (!original) return settlementConflict("成本更正缺少同企业原版本，须补齐原历史后汇总");
    if (value.amount === "0.00" && !isZeroCostReplacement(original, value)) settlementConflict("成本零版没有完整保持原分摊及税务依据");
    if (successors.has(previous)) settlementConflict("同一原成本存在多个更正后继，不能重复计入");
    successors.set(previous, scopedId(value, value.id));
  }
  // 完整历史必须从原版走到唯一当前版；循环不能被过滤成零成本。
  const visited = new Set<string>();
  for (const value of values) {
    if (value.replacesId !== null) continue;
    let id: string | undefined = scopedId(value, value.id);
    while (id !== undefined) {
      if (visited.has(id)) settlementConflict("原成本更正历史存在循环或重复关联");
      visited.add(id); id = successors.get(id);
    }
  }
  if (visited.size !== records.size) settlementConflict("原成本更正历史存在循环，不能视为零成本");
  return values.filter(value => !successors.has(scopedId(value, value.id)));
}
