/** 新按实费用留存原权益及已保存返还引用；原成交快照保持不变。 */
import { z } from "zod";
import { BillingMoney, BillingTotals } from "../billing/contracts";

const Id = z.string().uuid(), Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), Hash = z.string().regex(/^[a-f0-9]{64}$/);
export const MeasuredBenefitAllocation = z.object({ reservationId: Id, snapshotFingerprint: Hash,
  returns: z.array(z.object({ id: Id, revision: Revision, sourceId: Id, fingerprint: Hash }).strict()).max(200),
  cancelledGross: BillingMoney, removedDiscountGross: BillingMoney, remainingDiscountGross: BillingMoney,
  allocations: z.array(z.object({ couponId: Id, gross: BillingMoney }).strict()).max(20), discounted: BillingTotals }).strict();
export type MeasuredBenefitAllocation = z.infer<typeof MeasuredBenefitAllocation>;
