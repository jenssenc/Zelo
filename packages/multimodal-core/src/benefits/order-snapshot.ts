/** 只读取原已消费权益和合同版本；减量基数沿原按实条款与税务快照，不批准退款或改写成交。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { calculateBillingLine } from "../billing/calculation";
import { ContractLinePricing } from "../billing/contract-line-pricing";
import { BillingDecimal } from "../billing/contracts";
import { add, compare, decimal, divide, exact, fixed } from "../billing/decimal";
import { effectiveOrderAllocations, reduceOrderAllocationLines } from "../orders/contract-obligations";
import type { OrderContractAdjustment } from "../orders/contract-adjustment-contracts";
import type { Order } from "../orders/contracts";
import type { OrdersStore } from "../orders/ports";
import { BenefitReservationSchema } from "./contracts";
import { cents, fromCents } from "./calculation";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const same = (left: unknown, right: unknown) => requestFingerprint(left) === requestFingerprint(right);

export async function readConsumedOrderBenefitsIn(store: OrdersStore, order: Order) {
  const original = order.benefitReservation, quote = order.acceptedQuote;
  if (!original) return undefined;
  const value = await store.benefits.reservation(order.enterpriseId, original.id);
  if (!value) return conflict("原成交权益账缺失，不能重建已消费优惠");
  const reservation = BenefitReservationSchema.parse(value), snapshot = reservation.snapshot;
  if (!quote || reservation.id !== original.id || reservation.tenantId !== order.tenantId || reservation.enterpriseId !== order.enterpriseId
    || reservation.customerId !== order.customerId || reservation.quoteId !== order.quoteId || reservation.state !== "consumed"
    || reservation.orderId !== order.id || reservation.orderKind !== order.kind || !same(reservation, original) || original.state !== "consumed"
    || original.orderId !== order.id || original.orderKind !== order.kind || !same(reservation.snapshot, original.snapshot)
    || quote.id !== order.quoteId || quote.version !== order.quoteVersion || quote.tenantId !== order.tenantId
    || quote.enterpriseId !== order.enterpriseId || quote.customerId !== order.customerId || quote.customerUserId !== order.customerUserId
    || quote.state !== "accepted" || quote.benefitReservation?.id !== original.id || !same(quote.benefitReservation.snapshot, snapshot)
    || snapshot.tenantId !== order.tenantId || snapshot.enterpriseId !== order.enterpriseId || snapshot.customerId !== order.customerId
    || snapshot.quoteId !== quote.id || snapshot.quoteRevision !== reservation.quoteRevision
    || snapshot.calculation.direction !== "sales" || snapshot.calculation.status !== "ready" || !snapshot.calculation.totals
    || !same(snapshot.calculation, quote.calculation) || !same(snapshot.original, snapshot.calculation.totals))
    return conflict("原合同、成交权益与原报价快照不一致");
  const persisted = await store.orders.version("quote", quote.id, quote.revision);
  if (!persisted || !same(persisted, quote)) return conflict("原成交报价不可变版本缺失");
  return reservation;
}

/** 只计算原已实施减量对应的折前差额；不把数量比例、运输成本或退款诉求当作核准金额。 */
export function contractReductionBenefitLines(before: Order, after: Order, adjustment: OrderContractAdjustment) {
  const quote = before.acceptedQuote, original = before.benefitReservation;
  if (!quote || !original || before.kind !== "transport" || after.kind !== before.kind || before.id !== after.id
    || before.tenantId !== after.tenantId || before.enterpriseId !== after.enterpriseId || before.customerId !== after.customerId
    || before.customerUserId !== after.customerUserId || before.revision !== adjustment.previousOrderRevision
    || after.revision !== adjustment.resultOrderRevision || !same(before.acceptedQuote, after.acceptedQuote)
    || !same(original, after.benefitReservation)
    || !same([...(before.contractAdjustments ?? []), adjustment], after.contractAdjustments))
    return conflict("优惠减量须对应原合同连续版本及同一成交快照");
  const prior = effectiveOrderAllocations(before), next = effectiveOrderAllocations(after);
  return reductionAmounts(before, adjustment.lines, prior, next);
}

/** 办理前仅检查原价格约定能否确定差额。写入时仍须按已实施的连续合同修订重核。 */
export function previewReductionBenefits(order: Order, changes: OrderContractAdjustment["lines"]) {
  const prior = effectiveOrderAllocations(order);
  return reductionAmounts(order, changes, prior, reduceOrderAllocationLines(prior, changes));
}

function reductionAmounts(before: Order, changes: OrderContractAdjustment["lines"], prior: Order["allocations"], next: Order["allocations"]) {
  const quote = before.acceptedQuote, snapshot = before.benefitReservation?.snapshot;
  if (!quote || !snapshot) return conflict("原合同缺少成交报价或优惠依据");
  const affected = new Set(changes.filter(line => compare(decimal(line.quantity), decimal(line.previousQuantity)) < 0).map(line => line.lineId));
  const weight = (allocations: typeof prior, ids: Set<string>) => {
    const rows = allocations.filter(line => ids.has(line.lineId));
    if (rows.length !== ids.size) return conflict("原费用未完整对应合同货物行");
    const total = rows.reduce((sum, line) => add(sum, line.unit === "tonne" ? decimal(line.quantity)
      : line.unit === "kg" ? divide(decimal(line.quantity), exact(1000n)) : conflict("减量费用缺少原重量计量口径")), exact(0n));
    const text = fixed(total, 6, "down").replace(/\.?0+$/, "");
    if (!BillingDecimal.safeParse(text).success || compare(total, decimal(text)) !== 0) return conflict("原减量重量超出计费精度");
    return text;
  };
  const lines = [];
  for (const quoted of quote.lines) {
    if (!quoted.demandLineIds.some(id => affected.has(id))) continue;
    const terms = ContractLinePricing.safeParse(quoted.contractPricing);
    if (!terms.success) return conflict("减量费用缺少原价格性质，须先核准原金额依据");
    if (terms.data.kind === "fixed_total" && terms.data.quantityReduction === "keep_original_total") continue;
    if (terms.data.kind !== "measured") return conflict("本次减量尚未核定包干或估价费用的实际金额处理");
    const originalLine = snapshot.calculation.lines.find(line => line.lineId === quoted.lineId), ids = new Set(quoted.demandLineIds);
    if (!originalLine || originalLine.status !== "ready" || originalLine.unit !== "tonne" || ids.size !== quoted.demandLineIds.length
      || !same(quote.calculation?.lines.find(line => line.lineId === quoted.lineId), originalLine))
      return conflict("原优惠费用行或按实重量计价快照缺失");
    const beforeWeight = weight(prior, ids), afterWeight = weight(next, ids);
    if (originalLine.measurements.weightTonnes === null
      || compare(decimal(originalLine.measurements.weightTonnes), decimal(weight(before.allocations, ids))) !== 0)
      return conflict("原成交计费重量与合同签约范围不一致");
    if (compare(decimal(afterWeight), exact(0n)) <= 0) return conflict("整行解除的最低收费和取消费用须沿原解除金额依据另核");
    const calculate = (weightTonnes: string) => {
      const line = calculateBillingLine(originalLine.snapshot, { lineId: originalLine.lineId, ruleId: originalLine.ruleId,
        measurements: { ...originalLine.measurements, weightTonnes } });
      if (line.status !== "ready") return conflict("原减量计费或税务依据不完整");
      return line.amounts;
    };
    const removed = cents(calculate(beforeWeight).gross) - cents(calculate(afterWeight).gross);
    if (removed < 0n) return conflict("原阶梯或最低收费使减量金额增加，须另核正式费用依据");
    if (removed > 0n) lines.push({ lineId: quoted.lineId, cancelledGross: fromCents(removed) });
  }
  return lines;
}
