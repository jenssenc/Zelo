/** 只核已保存返还的关联与守恒；不重算历史比例、尾分或整券恢复资格。 */
import { MultimodalError } from "../../contracts";
import { cents } from "../calculation";
import type { BenefitReservation, BenefitReturn } from "../contracts";
export function assertCustomerBenefitReturnHistory(reservation: BenefitReservation, records: BenefitReturn[]) {
  const conflict = (): never => { throw new MultimodalError("state_conflict", "原权益返还明细与成交分摊不一致，请核原记录"); };
  const snapshot = reservation.snapshot, lines = new Map(snapshot.lines.map(value => [value.lineId, value])),
    coupons = new Map(snapshot.couponSnapshots.map(value => [value.id, value]));
  if (lines.size !== snapshot.lines.length || coupons.size !== snapshot.couponSnapshots.length
    || new Set(records.map(value => value.id)).size !== records.length || new Set(records.map(value => value.sourceId)).size !== records.length) conflict();
  const returned = new Map<string, { gross: bigint; discount: bigint }>(), couponReturned = new Map<string, bigint>(),
    originalParts = new Map<string, bigint>(), returnedParts = new Map<string, bigint>();
  for (const part of snapshot.allocations) {
    const key = JSON.stringify([part.couponId, part.lineId]);
    if (originalParts.has(key) || !coupons.has(part.couponId) || !lines.has(part.lineId)) conflict();
    originalParts.set(key, cents(part.gross));
  }
  for (const record of records) {
    if (new Set(record.lines.map(value => value.lineId)).size !== record.lines.length
      || new Set(record.couponAmounts.map(value => value.couponId)).size !== record.couponAmounts.length
      || new Set(record.restoredCouponIds).size !== record.restoredCouponIds.length
      || record.restoredCouponIds.some(id => !coupons.has(id))) conflict();
    for (const part of record.allocations) {
      const key = JSON.stringify([part.couponId, part.lineId]), total = (returnedParts.get(key) ?? 0n) + cents(part.gross);
      if (!originalParts.has(key) || !record.lines.some(line => line.lineId === part.lineId) || total > originalParts.get(key)!) conflict();
      returnedParts.set(key, total);
    }
    for (const line of record.lines) {
      const original = lines.get(line.lineId), previous = returned.get(line.lineId) ?? { gross: 0n, discount: 0n },
        gross = cents(line.cancelledGross), discount = cents(line.removedDiscountGross);
      if (!original || gross <= 0n || discount + cents(line.refundBaseGross) !== gross
        || record.allocations.filter(part => part.lineId === line.lineId).reduce((sum, part) => sum + cents(part.gross), 0n) !== discount) conflict();
      const total = { gross: previous.gross + gross, discount: previous.discount + discount };
      if (total.gross > cents(original!.original.gross) || total.discount > cents(original!.discountGross)) conflict();
      returned.set(line.lineId, total);
    }
    for (const coupon of record.couponAmounts) {
      const amount = cents(coupon.removedDiscountGross);
      if (!coupons.has(coupon.couponId) || record.allocations.filter(part => part.couponId === coupon.couponId)
        .reduce((sum, part) => sum + cents(part.gross), 0n) !== amount) conflict();
      couponReturned.set(coupon.couponId, (couponReturned.get(coupon.couponId) ?? 0n) + amount);
    }
    if (record.allocations.some(part => !record.couponAmounts.some(coupon => coupon.couponId === part.couponId))) conflict();
  }
  for (const [id, amount] of couponReturned) if (amount > snapshot.allocations.filter(part => part.couponId === id)
    .reduce((sum, part) => sum + cents(part.gross), 0n)) conflict();
}
