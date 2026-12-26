/** 权益参加原EnterpriseExecution；报价、取消和建议事实由原责任模块在同一事务提供，不从HTTP金额建立事实。 */
import type { Enterprise } from "../contracts";
import type { EnterpriseAccess, EnterpriseRepository, ExecutionRequest, StoredReceipt } from "../service";
import type { BillingCalculation } from "../billing/contracts";
import type { BillingRepository } from "../billing/ports";
import type { BenefitReservation, BenefitReturn, BenefitRule, BenefitsPermission, BenefitsQuery, BenefitsResult,
  CouponIssue, PointsGrant, PointsLedger, RewardCandidate, RewardCandidateQuery, SuggestionReward } from "./contracts";

export interface BenefitsRepository {
  rules(enterpriseId: string, query: BenefitsQuery): Promise<{ rows: BenefitRule[]; total: number }>;
  publishedRules(enterpriseId: string): Promise<BenefitRule[]>;
  rule(enterpriseId: string, id: string): Promise<BenefitRule | undefined>;
  /** releasedAt只用于已发布／停用版本的发行选择；未来版本不提前替代，已生效后继停用也不恢复旧发行。 */
  latestRule(enterpriseId: string, code: string, releasedOnly?: boolean, releasedAt?: Date): Promise<BenefitRule | undefined>;
  saveRule(value: BenefitRule, expectedRevision: number): Promise<void>;
  coupons(enterpriseId: string, query: BenefitsQuery, recipientId?: string): Promise<{ rows: CouponIssue[]; total: number }>;
  coupon(enterpriseId: string, id: string): Promise<CouponIssue | undefined>;
  saveCoupon(value: CouponIssue, expectedRevision: number): Promise<void>;
  couponUsage(enterpriseId: string, ruleCode: string, customerId: string | null, at: string): Promise<{ count: number; budget: string }>;
  reservation(enterpriseId: string, id: string): Promise<BenefitReservation | undefined>;
  quoteReservation(enterpriseId: string, quoteId: string): Promise<BenefitReservation | undefined>;
  saveReservation(value: BenefitReservation, expectedRevision: number): Promise<void>;
  returns(enterpriseId: string, reservationId: string): Promise<BenefitReturn[]>;
  saveReturn(value: BenefitReturn): Promise<void>;
  grants(enterpriseId: string, customerId: string, userId: string): Promise<PointsGrant[]>;
  grant(enterpriseId: string, id: string): Promise<PointsGrant | undefined>;
  saveGrant(value: PointsGrant, expectedRevision: number): Promise<void>;
  awardedPoints(enterpriseId: string, ruleCode: string): Promise<string>;
  appendPoints(value: PointsLedger): Promise<void>;
  ledger(enterpriseId: string, query: BenefitsQuery, userId?: string): Promise<{ rows: PointsLedger[]; total: number }>;
  reward(enterpriseId: string, id: string): Promise<SuggestionReward | undefined>;
  suggestionReward(enterpriseId: string, suggestionId: string, kind: SuggestionReward["kind"]): Promise<SuggestionReward | undefined>;
  rewards(enterpriseId: string, query: BenefitsQuery): Promise<{ rows: SuggestionReward[]; total: number }>;
  rewardCandidates(enterpriseId: string, query: RewardCandidateQuery): Promise<{ rows: RewardCandidate[]; total: number }>;
  saveReward(value: SuggestionReward, expectedRevision: number): Promise<void>;
  expiredCoupons(enterpriseId: string, at: string, limit: number): Promise<CouponIssue[]>;
  expiredReservations(enterpriseId: string, at: string, limit: number): Promise<BenefitReservation[]>;
  expiredGrants(enterpriseId: string, at: string, limit: number): Promise<PointsGrant[]>;
}
export type BenefitsAccess = EnterpriseAccess & { benefitsPermissions?: readonly BenefitsPermission[] };
export type BenefitsStoredReceipt = StoredReceipt & { benefits?: BenefitsResult };
export interface BenefitsStore extends EnterpriseRepository {
  benefits: BenefitsRepository;
  billing: Pick<BillingRepository, "charge">;
  receipt(operationId: string): Promise<BenefitsStoredReceipt | undefined>;
  saveReceipt(receipt: BenefitsStoredReceipt): Promise<void>;
}
export interface BenefitsExecution {
  run<T>(request: Omit<ExecutionRequest, "permission"> & { permission: BenefitsPermission }, work: (store: BenefitsStore, access: BenefitsAccess) => Promise<T>): Promise<T>;
}
export type BenefitsEnterpriseReader = (store: EnterpriseRepository, id: string, access: EnterpriseAccess) => Promise<Enterprise>;
export interface BenefitQuoteFacts {
  tenantId: string; enterpriseId: string; quoteId: string; revision: number; customerId: string; customerUserId: string;
  state: "draft" | "under_review" | "approved" | "accepted" | "rejected" | "expired" | "superseded";
  validUntil: string; calculation: BillingCalculation;
  lineRoutes: Array<{ lineId: string; routeIds: string[] }>;
}
export interface BenefitAcceptanceFacts {
  tenantId: string; enterpriseId: string; quoteId: string; quoteRevision: number; customerId: string;
  orderId: string; orderKind: "transport" | "service"; evidence: string;
}
export interface BenefitCancellationFacts {
  tenantId: string; enterpriseId: string; sourceId: string; orderId: string; customerId: string;
  state: "confirmed"; fullyUnconsumed: boolean; lines: Array<{ lineId: string; cancelledGross: string }>; evidence: string;
}
export interface BenefitSuggestionFacts {
  tenantId: string; enterpriseId: string; suggestionId: string; customerId: string; userId: string;
  state: "approved" | "revoked"; evidence: string; revision: number;
}
export interface BenefitsSources {
  /** 原报价和已成交订单的当前读取权威；只核原身份关联，不重算历史金额或要求仍可新增业务。 */
  reservation(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string,
    reference: Pick<BenefitReservation, "quoteId" | "customerId" | "orderId" | "orderKind">): Promise<{
      tenantId: string; enterpriseId: string; quoteId: string; customerId: string; orderId: string | null; orderKind: BenefitReservation["orderKind"]
    } | undefined>;
  eligibleRoute(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, routeId: string): Promise<boolean>;
  /** retirement 只供同事务释放已失效报价的原占用，不用于客户读取、试算或接受。 */
  quote(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, quoteId: string, purpose?: "retirement"): Promise<BenefitQuoteFacts | undefined>;
  acceptance(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, quoteId: string): Promise<BenefitAcceptanceFacts | undefined>;
  cancellation(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, sourceId: string): Promise<BenefitCancellationFacts | undefined>;
  suggestion(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, suggestionId: string): Promise<BenefitSuggestionFacts | undefined>;
}
