/** 原权益占用和返还详情按历史关联复权；当前订单权威只决定是否可读，不替换原优惠、费用或退款依据。 */
import { MultimodalError } from "../contracts";
import { BenefitReservationSchema, BenefitReturnSchema, type BenefitReservation } from "./contracts";
import type { BenefitsContext } from "./context";
import type { BenefitsSources } from "./ports";

export async function readBenefitReservationIn(context: BenefitsContext, sources: Partial<BenefitsSources>, id: string) {
  const raw = await context.store.benefits.reservation(context.enterprise.id, id);
  if (!raw) throw new MultimodalError("not_found", "原权益占用不存在或不可见");
  const value = BenefitReservationSchema.parse(raw), { snapshot } = value;
  const deny = (): never => { throw new MultimodalError("denied", "原权益占用或返还不属于当前获权业务"); };
  if (value.id !== id || value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id
    || snapshot.tenantId !== value.tenantId || snapshot.enterpriseId !== value.enterpriseId || snapshot.quoteId !== value.quoteId
    || snapshot.customerId !== value.customerId || snapshot.quoteRevision !== value.quoteRevision
    || snapshot.calculation.tenantId !== value.tenantId || snapshot.calculation.enterpriseId !== value.enterpriseId
    || snapshot.calculation.direction !== "sales" || snapshot.couponSnapshots.some(coupon => coupon.tenantId !== value.tenantId
      || coupon.enterpriseId !== value.enterpriseId || coupon.customerId !== value.customerId)) return deny();
  const reference: Pick<BenefitReservation, "quoteId" | "customerId" | "orderId" | "orderKind"> = {
    quoteId: value.quoteId, customerId: value.customerId, orderId: value.orderId, orderKind: value.orderKind };
  const fact = await sources.reservation?.(context.store, context.access, context.enterprise.id, reference);
  if (!fact || fact.tenantId !== value.tenantId || fact.enterpriseId !== value.enterpriseId || fact.quoteId !== value.quoteId
    || fact.customerId !== value.customerId || fact.orderId !== value.orderId || fact.orderKind !== value.orderKind) return deny();
  const returns = (await context.store.benefits.returns(context.enterprise.id, id)).map(record => BenefitReturnSchema.parse(record));
  if (returns.some(record => record.tenantId !== value.tenantId || record.enterpriseId !== value.enterpriseId
    || record.reservationId !== id || record.orderId !== value.orderId)) return deny();
  return { reservation: value, returns };
}
