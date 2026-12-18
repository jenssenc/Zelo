/** 券按原费用行含税额确定性分摊；尾分按余数和稳定行号分配，折后税额只使用原税务快照。 */
import { createHash } from "node:crypto";
import { MultimodalError } from "../contracts";
import { BillingCalculationSchema, BillingMoney, BillingTotals, type BillingCalculatedLine } from "../billing/contracts";
import { add, decimal, divide, exact, fromMoney, money, multiply, subtract, totalAmounts } from "../billing/decimal";
import { BenefitPreviewSchema, type BenefitPreview, type BenefitRuleFields, type CouponIssue } from "./contracts";
import type { BenefitQuoteFacts } from "./ports";

export const cents = (value: string) => { BillingMoney.parse(value); return BigInt(value.replace(".", "")); };
export const fromCents = (value: bigint) => {
  if (value < 0n) throw new MultimodalError("state_conflict", "权益金额不能为负数");
  return BillingMoney.parse(`${value / 100n}.${String(value % 100n).padStart(2, "0")}`);
};
const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function benefitQuoteFingerprint(quote: BenefitQuoteFacts) {
  return createHash("sha256").update(JSON.stringify({ tenantId: quote.tenantId, enterpriseId: quote.enterpriseId, quoteId: quote.quoteId,
    customerId: quote.customerId, customerUserId: quote.customerUserId, validUntil: new Date(quote.validUntil).toISOString(),
    calculation: BillingCalculationSchema.parse(quote.calculation), lineRoutes: [...quote.lineRoutes].sort((left, right) => left.lineId.localeCompare(right.lineId, "en"))
      .map(line => ({ lineId: line.lineId, routeIds: [...line.routeIds].sort() })) })).digest("hex");
}
export function validateBenefitRule(rule: BenefitRuleFields): string[] {
  const errors: string[] = [];
  if (Date.parse(rule.validFrom) >= Date.parse(rule.validUntil)) errors.push("有效截止须晚于开始时间");
  if (rule.kind === "coupon") {
    const ceiling = rule.discount.kind === "fixed" ? rule.discount.amount : rule.discount.maximumAmount;
    if (cents(ceiling) <= 0n || cents(rule.maximumBudget) < cents(ceiling)) errors.push("单券上限须大于零，发行预算须足以覆盖一张券");
    if (rule.perCustomerLimit > rule.maximumIssues) errors.push("每客限领不能超过总发行量");
    if (rule.discount.kind === "percentage") {
      const rate = decimal(rule.discount.rate);
      if (rate.numerator <= 0n || rate.numerator > rate.denominator) errors.push("优惠比例须大于0且不超过1");
    }
    for (const values of [rule.customerIds, rule.routeIds, rule.chargeDefinitionIds]) if (new Set(values).size !== values.length) errors.push("适用范围不能重复");
  } else {
    if (BigInt(rule.suggestionPoints) <= 0n || BigInt(rule.maximumAwardPoints) < BigInt(rule.suggestionPoints)) errors.push("奖励积分须大于零且不超过发行积分预算");
    if (rule.exchanges.some(value => BigInt(value.requiredPoints) <= 0n)) errors.push("兑换积分须大于零");
    if (new Set(rule.exchanges.map(value => value.couponRuleId)).size !== rule.exchanges.length) errors.push("兑换券规则不能重复");
  }
  return errors;
}
export function allocateDiscount(total: bigint, rows: Array<{ key: string; weight: bigint }>): Map<string, bigint> {
  const weight = rows.reduce((sum, row) => sum + row.weight, 0n);
  if (total < 0n || total > weight || rows.some(row => row.weight < 0n) || new Set(rows.map(row => row.key)).size !== rows.length) conflict("优惠分摊范围或金额不符");
  if (weight === 0n) return new Map(rows.map(row => [row.key, 0n]));
  const parts = rows.map(row => ({ key: row.key, amount: total * row.weight / weight, remainder: total * row.weight % weight }));
  let remainder = total - parts.reduce((sum, row) => sum + row.amount, 0n);
  // 语言排序可能把不同原行号视为相同；按原字符串排序，尾分归属不随输入顺序或宿主语言变化。
  parts.sort((left, right) => left.remainder === right.remainder ? (left.key < right.key ? -1 : left.key > right.key ? 1 : 0) : left.remainder > right.remainder ? -1 : 1);
  for (const part of parts) if (remainder > 0n && part.remainder > 0n) { part.amount++; remainder--; }
  if (remainder !== 0n) conflict("优惠尾分未能归属");
  return new Map(parts.map(row => [row.key, row.amount]));
}
/** 原成交优惠或已保存剩余分摊共用原税务算法；调用方负责优惠来源，不能用此函数批准抵扣。 */
export function discountedAmounts(line: Extract<BillingCalculatedLine, { status: "ready" }>, discount: bigint) {
  if (discount === 0n) return line.amounts;
  const gross = fromCents(cents(line.amounts.gross) - discount), taxProfile = line.snapshot.tax;
  if (taxProfile.treatment === "external_only") conflict("特殊计税费用须先核明合法折后金额");
  if (taxProfile.treatment === "exempt") return { net: gross, tax: "0.00", gross };
  const net = money(divide(fromMoney(gross), add(exact(1n), decimal(taxProfile.rate!))), taxProfile.rounding);
  return BillingTotals.parse({ net, tax: money(subtract(fromMoney(gross), fromMoney(net)), "down"), gross });
}
export function calculateBenefits(quote: BenefitQuoteFacts, issues: CouponIssue[], at: Date): BenefitPreview {
  const calculation = quote.calculation;
  if (calculation.tenantId !== quote.tenantId || calculation.enterpriseId !== quote.enterpriseId || calculation.direction !== "sales"
    || calculation.status !== "ready" || !calculation.totals || calculation.lines.length === 0) conflict("优惠仅用于本企业已核明的对客销售费用");
  if (new Set(issues.map(value => value.id)).size !== issues.length || issues.length > 20) conflict("券不能重复或超过单次处理上限");
  if (issues.length > 1 && issues.some(value => value.rule.stacking === "exclusive")) conflict("所选券含不可叠加规则");
  const lines = calculation.lines.map(line => {
    if (line.status !== "ready") return conflict("费用尚未齐备");
    if (line.snapshot.tenantId !== quote.tenantId || line.snapshot.enterpriseId !== quote.enterpriseId || line.snapshot.rule.direction !== "sales") conflict("费用快照不属于当前销售企业");
    if (cents(line.amounts.net) + cents(line.amounts.tax) !== cents(line.amounts.gross)) conflict("费用价税不平");
    return line;
  });
  if (new Set(lines.map(line => line.lineId)).size !== lines.length || new Set(quote.lineRoutes.map(line => line.lineId)).size !== quote.lineRoutes.length) conflict("费用或线路行引用重复");
  if (JSON.stringify(totalAmounts(lines.map(line => line.amounts))) !== JSON.stringify(calculation.totals)) conflict("费用汇总与逐行结果不一致");
  const remaining = new Map(lines.map(line => [line.lineId, cents(line.amounts.gross)]));
  const allocations: BenefitPreview["allocations"] = [];
  for (const issue of [...issues].sort((left, right) => left.id.localeCompare(right.id, "en"))) {
    const rule = issue.rule;
    if (issue.tenantId !== quote.tenantId || issue.enterpriseId !== quote.enterpriseId || issue.customerId !== quote.customerId
      || issue.recipientId !== null && issue.recipientId !== quote.customerUserId) conflict("券不属于当前企业、客户或获奖人");
    if (issue.state !== "available" || Date.parse(rule.validFrom) > at.getTime() || Date.parse(issue.validUntil) <= at.getTime()) conflict("券尚未生效、已占用或已失效");
    if (rule.customerIds.length && !rule.customerIds.includes(quote.customerId)) conflict("客户不在原券适用范围");
    const eligible = lines.filter(line => {
      const routes = quote.lineRoutes.find(value => value.lineId === line.lineId)?.routeIds;
      return (!rule.chargeDefinitionIds.length || rule.chargeDefinitionIds.includes(line.snapshot.charge.id))
        && (!rule.routeIds.length || Boolean(routes?.length) && routes!.every(id => rule.routeIds.includes(id)));
    });
    const original = eligible.reduce((sum, line) => sum + cents(line.amounts.gross), 0n);
    const base = eligible.reduce((sum, line) => sum + remaining.get(line.lineId)!, 0n);
    if (original < cents(rule.minimumEligibleGross) || base <= 0n) conflict("适用费用未达到用券门槛或已无可抵金额");
    const raw = rule.discount.kind === "fixed" ? cents(rule.discount.amount)
      : cents(money(multiply(exact(base, 100n), decimal(rule.discount.rate)), "down"));
    const cap = cents(rule.discount.kind === "fixed" ? rule.discount.amount : rule.discount.maximumAmount);
    const discount = [raw, cap, base].reduce((minimum, value) => value < minimum ? value : minimum);
    if (discount === 0n) conflict("本次优惠不足一分，不能占用整张券");
    const parts = allocateDiscount(discount, eligible.map(line => ({ key: line.lineId, weight: remaining.get(line.lineId)! })));
    for (const [lineId, amount] of parts) if (amount > 0n) {
      remaining.set(lineId, remaining.get(lineId)! - amount); allocations.push({ couponId: issue.id, lineId, gross: fromCents(amount) });
    }
  }
  const resultLines = lines.map(line => {
    const discount = cents(line.amounts.gross) - remaining.get(line.lineId)!;
    return { lineId: line.lineId, original: line.amounts, discountGross: fromCents(discount), discounted: discountedAmounts(line, discount) };
  });
  return BenefitPreviewSchema.parse({ tenantId: quote.tenantId, enterpriseId: quote.enterpriseId, quoteId: quote.quoteId, quoteRevision: quote.revision,
    customerId: quote.customerId, basisFingerprint: benefitQuoteFingerprint(quote), calculation, couponSnapshots: issues, allocations, lines: resultLines, original: calculation.totals,
    discountGross: fromCents(resultLines.reduce((sum, line) => sum + cents(line.discountGross), 0n)), discounted: totalAmounts(resultLines.map(line => line.discounted)) });
}
