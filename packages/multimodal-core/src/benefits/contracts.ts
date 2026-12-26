/** 企业券与积分合同；规则版本、预算、行级分摊和奖励来源独立保存，不构成资金钱包。 */
import { z } from "zod";
import { BillingDecimal, BillingEvidence, BillingMoney, BillingTotals, BillingCalculationSchema } from "../billing/contracts";

const Id = z.string().uuid(), UserId = z.string().min(1).max(191);
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const ExpectedRevision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1);
export const Points = z.string().regex(/^(0|[1-9]\d{0,17})$/);
const stamp = { id: Id, tenantId: UserId, enterpriseId: Id, revision: Revision, createdBy: UserId, updatedBy: UserId,
  createdAt: z.string().datetime(), updatedAt: z.string().datetime() };
const fields = { code: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/), name: z.string().trim().min(1).max(160),
  validFrom: z.string().datetime(), validUntil: z.string().datetime(), evidence: BillingEvidence };
const version = { ...stamp, version: Revision, state: z.enum(["draft", "published", "retired", "deleted"]),
  publishedAt: z.string().datetime().nullable(), publishedBy: UserId.nullable() };
export const CouponDiscount = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fixed"), amount: BillingMoney }).strict(),
  z.object({ kind: z.literal("percentage"), rate: BillingDecimal, maximumAmount: BillingMoney }).strict()
]);
export const CouponRuleFields = z.object({ ...fields, kind: z.literal("coupon"), discount: CouponDiscount,
  minimumEligibleGross: BillingMoney, customerIds: z.array(Id).max(500), routeIds: z.array(Id).max(100), chargeDefinitionIds: z.array(Id).max(100),
  maximumIssues: z.number().int().min(1).max(1000000), maximumBudget: BillingMoney, perCustomerLimit: z.number().int().min(1).max(1000000),
  stacking: z.enum(["exclusive", "stackable"]), cancellationReturn: z.enum(["never", "full_unconsumed"]).nullable(),
  claimable: z.boolean() }).strict();
export const PointsRuleFields = z.object({ ...fields, kind: z.literal("points"), suggestionPoints: Points, maximumAwardPoints: Points,
  expiryDays: z.number().int().min(1).max(36500).nullable(),
  exchanges: z.array(z.object({ couponRuleId: Id, requiredPoints: Points }).strict()).max(100) }).strict();
export type BenefitRuleFields = z.infer<typeof CouponRuleFields> | z.infer<typeof PointsRuleFields>;
export const CouponRuleSchema = CouponRuleFields.extend(version).strict();
export const PointsRuleSchema = PointsRuleFields.extend(version).strict();
export const BenefitRuleSchema = z.discriminatedUnion("kind", [CouponRuleSchema, PointsRuleSchema]);
export type CouponRule = z.infer<typeof CouponRuleSchema>;
export type PointsRule = z.infer<typeof PointsRuleSchema>;
export type BenefitRule = z.infer<typeof BenefitRuleSchema>;
const command = { operationId: Id, id: Id.optional(), expectedRevision: ExpectedRevision, baseVersionId: Id.nullable() };
export const SaveBenefitRule = z.discriminatedUnion("kind", [CouponRuleFields.extend(command).strict(), PointsRuleFields.extend(command).strict()]);
export const ChangeBenefitRule = z.object({ operationId: Id, expectedRevision: Revision,
  decision: z.enum(["publish", "retire", "delete"]), evidence: BillingEvidence }).strict();

/** 兑换时锁定原积分规则版本及实扣积分；旧券缺失该快照时不能拿当前规则补齐。 */
export const PointsExchangeSnapshotSchema = z.object({ pointsRuleId: Id, ruleVersion: Revision,
  pointsSpent: z.string().regex(/^[1-9]\d{0,17}$/) }).strict();
export type PointsExchangeSnapshot = z.infer<typeof PointsExchangeSnapshotSchema>;
export const CouponIssueSchema = z.object({ ...stamp, ruleId: Id, ruleCode: fields.code, rule: CouponRuleSchema, customerId: Id,
  recipientId: UserId.nullable(), state: z.enum(["available", "reserved", "consumed", "expired", "revoked"]),
  validUntil: z.string().datetime(), reservationId: Id.nullable(), budgetAmount: BillingMoney, returnBlocked: z.boolean(), source: z.enum(["manual", "claim", "exchange", "suggestion"]),
  sourceId: Id, pointsExchange: PointsExchangeSnapshotSchema.nullable().optional(), evidence: BillingEvidence }).strict();
export type CouponIssue = z.infer<typeof CouponIssueSchema>;
export const IssueCoupon = z.object({ operationId: Id, ruleId: Id, customerId: Id, recipientId: UserId.nullable(), evidence: BillingEvidence }).strict();
export const ClaimCoupon = z.object({ operationId: Id, ruleId: Id, customerId: Id }).strict();
export const RevokeCoupon = z.object({ operationId: Id, expectedRevision: Revision, evidence: BillingEvidence }).strict();

export const BenefitAllocation = z.object({ couponId: Id, lineId: z.string().min(1).max(80), gross: BillingMoney }).strict();
export const BenefitPreviewSchema = z.object({ tenantId: UserId, enterpriseId: Id, quoteId: Id, quoteRevision: Revision, customerId: Id,
  basisFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  calculation: BillingCalculationSchema, couponSnapshots: z.array(CouponIssueSchema).max(20), allocations: z.array(BenefitAllocation).max(2000),
  lines: z.array(z.object({ lineId: z.string(), original: BillingTotals, discountGross: BillingMoney, discounted: BillingTotals }).strict()).max(100),
  original: BillingTotals, discountGross: BillingMoney, discounted: BillingTotals }).strict();
export type BenefitPreview = z.infer<typeof BenefitPreviewSchema>;
export const PreviewBenefits = z.object({ quoteId: Id, couponIds: z.array(Id).max(20) }).strict();
export const BenefitReservationSchema = z.object({ ...stamp, quoteId: Id, quoteRevision: Revision, customerId: Id,
  state: z.enum(["reserved", "consumed", "released"]), validUntil: z.string().datetime(), snapshot: BenefitPreviewSchema,
  orderId: Id.nullable(), orderKind: z.enum(["transport", "service"]).nullable(), evidence: BillingEvidence }).strict();
export type BenefitReservation = z.infer<typeof BenefitReservationSchema>;
export const BenefitReturnSchema = z.object({ ...stamp, reservationId: Id, orderId: Id, sourceId: Id,
  lines: z.array(z.object({ lineId: z.string(), cancelledGross: BillingMoney, removedDiscountGross: BillingMoney, refundBaseGross: BillingMoney }).strict()).min(1).max(100),
  couponAmounts: z.array(z.object({ couponId: Id, removedDiscountGross: BillingMoney }).strict()).max(20),
  allocations: z.array(BenefitAllocation).max(2000),
  restoredCouponIds: z.array(Id).max(20), evidence: BillingEvidence }).strict();
export type BenefitReturn = z.infer<typeof BenefitReturnSchema>;
export const BenefitReservationViewSchema = z.object({ reservation: BenefitReservationSchema, returns: z.array(BenefitReturnSchema) }).strict();

export const PointsGrantSchema = z.object({ ...stamp, ruleId: Id, ruleCode: fields.code, rule: PointsRuleSchema, customerId: Id, userId: UserId,
  suggestionId: Id, granted: Points, available: Points, spent: Points, expired: Points, revoked: Points, recoverable: Points,
  validUntil: z.string().datetime().nullable(), state: z.enum(["active", "expired", "revoked"]) }).strict();
export type PointsGrant = z.infer<typeof PointsGrantSchema>;
export const PointsLedgerSchema = z.object({ id: Id, tenantId: UserId, enterpriseId: Id, customerId: Id, userId: UserId, grantId: Id,
  operationId: Id, kind: z.enum(["earn", "exchange", "expire", "revoke"]), points: Points, availableAfter: Points,
  sourceId: Id, evidence: BillingEvidence, createdBy: UserId, createdAt: z.string().datetime() }).strict();
export type PointsLedger = z.infer<typeof PointsLedgerSchema>;
export const SuggestionRewardSchema = z.object({ ...stamp, suggestionId: Id, customerId: Id, userId: UserId, ruleId: Id,
  kind: z.enum(["coupon", "points"]), assetId: Id, state: z.enum(["awarded", "revoked"]), recoverablePoints: Points, recoverableAmount: BillingMoney,
  evidence: BillingEvidence }).strict();
export type SuggestionReward = z.infer<typeof SuggestionRewardSchema>;
export const AwardSuggestion = z.object({ operationId: Id, suggestionId: Id, expectedSuggestionRevision: Revision.optional(),
  ruleId: Id, evidence: BillingEvidence }).strict();
export const RevokeSuggestionReward = z.object({ operationId: Id, expectedRevision: Revision, evidence: BillingEvidence }).strict();
export const ExchangePoints = z.object({ operationId: Id, customerId: Id, pointsRuleId: Id, couponRuleId: Id }).strict();
export const ExpireBenefits = z.object({ operationId: Id, limit: z.number().int().min(1).max(200).default(100) }).strict();
export const BenefitsQuery = z.object({ offset: z.number().int().min(0).max(1000000).default(0), limit: z.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(160).optional(), kind: z.enum(["coupon", "points"]).optional(), customerId: Id.optional() }).strict();
export type BenefitsQuery = z.infer<typeof BenefitsQuery>;
export const RewardCandidateQuery = BenefitsQuery.pick({ offset: true, limit: true, search: true })
  .extend({ kind: SuggestionRewardSchema.shape.kind }).strict();
export type RewardCandidateQuery = z.infer<typeof RewardCandidateQuery>;
export const RewardCandidate = z.object({ suggestionId: Id, revision: Revision, customerId: Id, createdAt: z.string().datetime() }).strict();
export type RewardCandidate = z.infer<typeof RewardCandidate>;
export const RewardCandidatePage = z.object({ tenantId: UserId, enterpriseId: Id, kind: SuggestionRewardSchema.shape.kind,
  rows: z.array(RewardCandidate).max(100), total: z.number().int().min(0) }).strict();
export const BenefitRulePage = z.object({ rows: z.array(BenefitRuleSchema), total: z.number().int().min(0) }).strict();
export const CouponIssuePage = z.object({ rows: z.array(CouponIssueSchema), total: z.number().int().min(0) }).strict();
export const PointsLedgerPage = z.object({ rows: z.array(PointsLedgerSchema), total: z.number().int().min(0) }).strict();
export const SuggestionRewardPage = z.object({ rows: z.array(SuggestionRewardSchema), total: z.number().int().min(0) }).strict();
export const BenefitsBalanceSchema = z.object({ customerId: Id, userId: UserId, available: Points, recoverable: Points,
  grants: z.array(PointsGrantSchema) }).strict();
export const BenefitsResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("rule"), action: z.enum(["save", "publish", "retire", "delete"]), value: BenefitRuleSchema, evidence: BillingEvidence }).strict(),
  z.object({ kind: z.literal("coupon"), action: z.enum(["issue", "claim", "exchange", "revoke"]), value: CouponIssueSchema }).strict(),
  z.object({ kind: z.literal("reward"), action: z.enum(["award", "revoke"]), value: SuggestionRewardSchema }).strict(),
  z.object({ kind: z.literal("expiry"), action: z.literal("expire"), couponIds: z.array(Id).max(200), grantIds: z.array(Id).max(200), reservationIds: z.array(Id).max(200), at: z.string().datetime() }).strict()
]);
export type BenefitsResult = z.infer<typeof BenefitsResultSchema>;
export const BENEFITS_PERMISSIONS = ["benefits:read", "benefits:manage", "benefits:publish", "benefits:issue", "benefits:reward", "benefits:preview", "benefits:self"] as const;
export type BenefitsPermission = typeof BENEFITS_PERMISSIONS[number];
