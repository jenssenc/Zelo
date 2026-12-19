/** 取消费用沿原行和逐券分摊余额追加返还；复用原尾分算法，不重算现行优惠或改历史退款。 */
import { MultimodalError } from "../contracts";
import { allocateDiscount, cents, fromCents } from "./calculation";
import type { BenefitPreview, BenefitReturn } from "./contracts";
import type { BenefitCancellationFacts } from "./ports";

const conflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function calculateBenefitCancellation(snapshot: BenefitPreview, previous: BenefitReturn[], selected: BenefitCancellationFacts["lines"]) {
  if (!selected.length || new Set(selected.map(line => line.lineId)).size !== selected.length) conflict("取消费用行为空或重复");
  const couponIds = new Set(snapshot.couponSnapshots.map(coupon => coupon.id)), couponTotals = new Map<string, bigint>();
  const lineIds = new Set(snapshot.lines.map(line => line.lineId));
  if (couponIds.size !== snapshot.couponSnapshots.length || lineIds.size !== snapshot.lines.length) conflict("原成交券或费用行重复");
  for (const value of previous) {
    if (new Set(value.lines.map(line => line.lineId)).size !== value.lines.length || value.lines.some(line => !lineIds.has(line.lineId))
      || new Set(value.couponAmounts.map(coupon => coupon.couponId)).size !== value.couponAmounts.length
      || value.couponAmounts.some(coupon => !couponIds.has(coupon.couponId))) conflict("原返还记录的费用或券引用不符");
    for (const couponId of couponIds) {
      const declared = value.couponAmounts.filter(coupon => coupon.couponId === couponId).reduce((sum, coupon) => sum + cents(coupon.removedDiscountGross), 0n);
      const allocated = value.allocations.filter(part => part.couponId === couponId).reduce((sum, part) => sum + cents(part.gross), 0n);
      if (declared !== allocated) conflict("原券累计返还汇总与费用分摊不符");
    }
    if (value.allocations.some(part => !couponIds.has(part.couponId) || !value.lines.some(line => line.lineId === part.lineId))) conflict("原返还分摊越出原成交范围");
  }
  const allocations: BenefitReturn["allocations"] = [];
  const lines = selected.map(line => {
    const original = snapshot.lines.find(value => value.lineId === line.lineId);
    if (!original) return conflict("取消行未关联原优惠分摊");
    const gross = cents(original.original.gross), discount = cents(original.discountGross), cancelled = cents(line.cancelledGross);
    const oldLines = previous.flatMap(value => value.lines).filter(value => value.lineId === line.lineId);
    const oldGross = oldLines.reduce((sum, value) => sum + cents(value.cancelledGross), 0n), oldDiscount = oldLines.reduce((sum, value) => sum + cents(value.removedDiscountGross), 0n);
    if (cancelled <= 0n || gross === 0n || oldGross + cancelled > gross || discount > gross
      || oldDiscount !== discount * oldGross / gross || oldLines.some(value => cents(value.removedDiscountGross) + cents(value.refundBaseGross) !== cents(value.cancelledGross)))
      return conflict("取消金额或原累计返还与成交行不符");
    const originalParts = snapshot.allocations.filter(value => value.lineId === line.lineId), oldParts = previous.flatMap(value => value.allocations).filter(value => value.lineId === line.lineId);
    const keys = new Set(originalParts.map(value => value.couponId));
    if (keys.size !== originalParts.length || originalParts.some(value => !couponIds.has(value.couponId)) || oldParts.some(value => !keys.has(value.couponId))
      || originalParts.reduce((sum, value) => sum + cents(value.gross), 0n) !== discount || oldParts.reduce((sum, value) => sum + cents(value.gross), 0n) !== oldDiscount)
      return conflict("原行逐券分摊与已返还记录不守恒");
    const remaining = originalParts.map(value => {
      const already = oldParts.filter(part => part.couponId === value.couponId).reduce((sum, part) => sum + cents(part.gross), 0n), weight = cents(value.gross) - already;
      if (weight < 0n) return conflict("单券原行累计返还超过成交分摊");
      return { key: value.couponId, weight };
    });
    const cumulative = oldGross + cancelled, target = discount * cumulative / gross, delta = target - oldDiscount;
    // 只分本次增量，避免尾分排序变化倒减已经生效的原券返还；旧偏斜记录也只从剩余份额继续。
    const parts = allocateDiscount(delta, remaining);
    for (const [couponId, amount] of parts) {
      couponTotals.set(couponId, (couponTotals.get(couponId) ?? 0n) + amount);
      if (amount > 0n) allocations.push({ couponId, lineId: line.lineId, gross: fromCents(amount) });
    }
    return { lineId: line.lineId, cancelledGross: line.cancelledGross, removedDiscountGross: fromCents(delta), refundBaseGross: fromCents(cancelled - delta) };
  });
  return { lines, allocations, couponTotals };
}
