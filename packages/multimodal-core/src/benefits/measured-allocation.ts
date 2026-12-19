/** 按实新费用只消费原已锁优惠和已持久返还；不再试领券、不读取当前优惠规则、不写权益账。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import type { BillingCalculatedLine } from "../billing/contracts";
import type { Order } from "../orders/contracts";
import type { OrdersStore } from "../orders/ports";
import { BenefitReturnSchema, type BenefitPreview } from "./contracts";
import { cents, discountedAmounts, fromCents } from "./calculation";
import { assertCustomerBenefitReturnHistory } from "./customer-returns/integrity";
import { MeasuredBenefitAllocation } from "./measured-allocation-contracts";
import { contractReductionBenefitLines, readConsumedOrderBenefitsIn } from "./order-snapshot";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
type ReadyLine = Extract<BillingCalculatedLine, { status: "ready" }>;

/** 保存与历史读取共用的原金额守恒；不以当前返还账覆盖旧费用。 */
export function assertMeasuredBenefitAllocation(snapshot: BenefitPreview, line: ReadyLine, input: MeasuredBenefitAllocation) {
  const basis = MeasuredBenefitAllocation.parse(input), originals = snapshot.lines.filter(value => value.lineId === line.lineId),
    calculated = snapshot.calculation.lines.filter(value => value.lineId === line.lineId), original = originals[0];
  if (originals.length !== 1 || calculated.length !== 1 || calculated[0].status !== "ready"
    || !same(calculated[0].snapshot, line.snapshot) || !same(calculated[0].amounts, original.original)
    || basis.snapshotFingerprint !== requestFingerprint(snapshot)
    || (basis.returns.length === 0) !== (cents(basis.cancelledGross) === 0n)
    || new Set(basis.returns.map(value => value.id)).size !== basis.returns.length
    || new Set(basis.returns.map(value => value.sourceId)).size !== basis.returns.length
    || new Set(basis.allocations.map(value => value.couponId)).size !== basis.allocations.length)
    return conflict("原按实优惠与成交行或返还引用不一致");
  const originalParts = snapshot.allocations.filter(value => value.lineId === line.lineId);
  if (new Set(originalParts.map(value => value.couponId)).size !== originalParts.length
    || originalParts.reduce((sum, value) => sum + cents(value.gross), 0n) !== cents(original.discountGross)
    || cents(original.original.gross) - cents(basis.cancelledGross) !== cents(line.amounts.gross)
    || cents(original.discountGross) - cents(basis.removedDiscountGross) !== cents(basis.remainingDiscountGross)
    || basis.allocations.some(value => !originalParts.some(part => part.couponId === value.couponId && cents(part.gross) >= cents(value.gross)))
    || basis.allocations.reduce((sum, value) => sum + cents(value.gross), 0n) !== cents(basis.remainingDiscountGross)
    || !same(discountedAmounts(line, cents(basis.remainingDiscountGross)), basis.discounted))
    return conflict("原按实金额与已保存优惠返还不守恒");
  return basis.discounted;
}

export async function readMeasuredBenefitAllocationIn(store: OrdersStore, order: Order, line: ReadyLine, input: BenefitPreview) {
  const reservation = await readConsumedOrderBenefitsIn(store, order);
  if (!reservation || !same(input, reservation.snapshot)) return conflict("按实费用缺少本合同原已消费优惠");
  const snapshot = reservation.snapshot, records = (await store.benefits.returns(order.enterpriseId, reservation.id)).map(value => BenefitReturnSchema.parse(value));
  if (records.some(value => value.tenantId !== order.tenantId || value.enterpriseId !== order.enterpriseId
    || value.reservationId !== reservation.id || value.orderId !== order.id)) return conflict("原优惠返还包含其他合同或权益记录");
  assertCustomerBenefitReturnHistory(reservation, records);
  const selected = records.filter(value => value.lines.some(part => part.lineId === line.lineId)), expectedSources = new Set<string>();
  for (const adjustment of order.contractAdjustments ?? []) {
    const quoted = order.acceptedQuote!.lines.find(value => value.lineId === line.lineId);
    if (!quoted || !adjustment.lines.some(value => quoted.demandLineIds.includes(value.lineId) && value.quantity !== value.previousQuantity)) continue;
    const before = await store.orders.version("order", order.id, adjustment.previousOrderRevision),
      after = await store.orders.version("order", order.id, adjustment.resultOrderRevision);
    if (!before || !after) return conflict("按实优惠缺少原减量连续历史");
    const expected = contractReductionBenefitLines(before, after, adjustment);
    if (!expected.some(value => value.lineId === line.lineId)) continue;
    expectedSources.add(adjustment.operationId);
    const record = selected.find(value => value.sourceId === adjustment.operationId);
    if (!record || record.updatedBy !== adjustment.appliedBy || Date.parse(record.createdAt) < Date.parse(adjustment.appliedAt)
      || record.lines.length !== expected.length || expected.some(value => !record.lines.some(part => part.lineId === value.lineId && part.cancelledGross === value.cancelledGross)))
      return conflict("原合同减量的优惠返还尚未入账或与实施来源不符");
  }
  if (selected.some(value => !expectedSources.has(value.sourceId))) return conflict("不能挪用其他取消来源的优惠返还抵本笔按实费用");
  const original = snapshot.lines.find(value => value.lineId === line.lineId);
  if (!original) return conflict("原成交优惠缺少本费用行");
  const removed = selected.reduce((sum, record) => sum + cents(record.lines.find(value => value.lineId === line.lineId)!.removedDiscountGross), 0n),
    cancelled = selected.reduce((sum, record) => sum + cents(record.lines.find(value => value.lineId === line.lineId)!.cancelledGross), 0n),
    remaining = cents(original.discountGross) - removed;
  const allocations = snapshot.allocations.filter(value => value.lineId === line.lineId).map(value => ({ couponId: value.couponId,
    gross: fromCents(cents(value.gross) - selected.flatMap(record => record.allocations).filter(part => part.lineId === line.lineId && part.couponId === value.couponId)
      .reduce((sum, part) => sum + cents(part.gross), 0n)) })).filter(value => cents(value.gross) > 0n);
  const basis = MeasuredBenefitAllocation.parse({ reservationId: reservation.id, snapshotFingerprint: requestFingerprint(snapshot),
    returns: selected.map(value => ({ id: value.id, revision: value.revision, sourceId: value.sourceId, fingerprint: requestFingerprint(value) }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    cancelledGross: fromCents(cancelled), removedDiscountGross: fromCents(removed), remainingDiscountGross: fromCents(remaining), allocations,
    discounted: discountedAmounts(line, remaining) });
  assertMeasuredBenefitAllocation(snapshot, line, basis); return basis;
}
