/** 客户只读原成交权益与取消返还投影；不公开发行预算、内部人员、计价快照或其他客户资产。 */
import { z } from "zod";
import { BillingMoney, BillingTotals } from "../../billing/contracts";
import { BenefitReservationSchema } from "../contracts";
const Id = z.string().uuid(), Revision = z.number().int().positive(), At = z.string().datetime();
export const CustomerBenefitReturnScope = z.object({ enterpriseId: Id, customerId: Id, reservationId: Id }).strict();
export type CustomerBenefitReturnScope = z.infer<typeof CustomerBenefitReturnScope>;
export const CustomerBenefitReturnQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0),
  limit: z.number().int().min(1).max(100).default(20) }).strict();
export const CustomerBenefitReturnPage = CustomerBenefitReturnScope.extend({
  reservation: z.object({ quoteId: Id, orderId: Id.nullable(), orderKind: z.enum(["transport", "service"]).nullable(),
    revision: Revision, sourceUpdatedAt: At, state: BenefitReservationSchema.shape.state,
    original: BillingTotals, discountGross: BillingMoney, discounted: BillingTotals }).strict(),
  rows: z.array(z.object({ id: Id, revision: Revision, sourceUpdatedAt: At, occurredAt: At,
    lines: z.array(z.object({ lineId: z.string(), name: z.string().nullable(), cancelledGross: BillingMoney,
      removedDiscountGross: BillingMoney, refundBaseGross: BillingMoney }).strict()).min(1).max(100),
    coupons: z.array(z.object({ name: z.string(), ruleVersion: Revision, removedDiscountGross: BillingMoney,
      restoredAtCancellation: z.boolean() }).strict()).max(20) }).strict()).max(100),
  total: z.number().int().min(0), offset: z.number().int().min(0), limit: z.number().int().min(1).max(100),
  sourceFingerprint: z.string().regex(/^[0-9a-f]{64}$/)
}).strict();
export type CustomerBenefitReturnPage = z.infer<typeof CustomerBenefitReturnPage>;
