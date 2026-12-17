/** 本人建议奖励投影；审核、实发记录和当前原资产分列，不公开企业预算、内部依据或办理人。 */
import { z } from "zod";
import { BillingMoney } from "../../billing/contracts";
import { CouponDiscount, Points } from "../contracts";
const Id = z.string().uuid(), Revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Rule = z.object({ id: Id, name: z.string(), version: Revision }).strict();
const Reward = z.object({ id: Id, revision: Revision, state: z.enum(["awarded", "revoked"]),
  issuedAt: z.string().datetime(), sourceUpdatedAt: z.string().datetime() }).strict();
export const CustomerSuggestionRewardScope = z.object({ enterpriseId: Id, customerId: Id, suggestionId: Id }).strict();
export type CustomerSuggestionRewardScope = z.infer<typeof CustomerSuggestionRewardScope>;
export const CustomerSuggestionRewardSource = z.object({ id: Id, tenantId: z.string(), userId: z.string(),
  enterpriseId: Id.nullable(), customerId: Id.nullable(),
  decision: z.enum(["pending", "approved", "revoked"]), revision: Revision, sourceUpdatedAt: z.string().datetime() }).strict();
export type CustomerSuggestionRewardSource = z.infer<typeof CustomerSuggestionRewardSource>;
export const CustomerSuggestionRewards = z.object({ enterpriseId: Id, enterpriseName: z.string(), customerId: Id, userId: z.string(),
  suggestion: CustomerSuggestionRewardSource.omit({ tenantId: true, userId: true, enterpriseId: true, customerId: true }), complete: z.boolean(),
  coupon: z.object({ reward: Reward.extend({ recoverableAmount: BillingMoney }).nullable(),
    asset: z.object({ id: Id, revision: Revision, rule: Rule, discount: CouponDiscount, minimumEligibleGross: BillingMoney,
      state: z.enum(["available", "reserved", "consumed", "expired", "revoked"]), returnBlocked: z.boolean(),
      validUntil: z.string().datetime(), expiryAwaitingRecord: z.boolean(), sourceUpdatedAt: z.string().datetime() }).strict().nullable() }).strict(),
  points: z.object({ reward: Reward.extend({ recoverablePoints: Points }).nullable(),
    asset: z.object({ id: Id, revision: Revision, rule: Rule, state: z.enum(["active", "expired", "revoked"]),
      granted: Points, available: Points, usablePoints: Points, spent: Points, expired: Points, revoked: Points, recoverable: Points,
      validUntil: z.string().datetime().nullable(), expiryAwaitingRecord: z.boolean(), sourceUpdatedAt: z.string().datetime() }).strict().nullable() }).strict()
}).strict();
export type CustomerSuggestionRewards = z.infer<typeof CustomerSuggestionRewards>;
