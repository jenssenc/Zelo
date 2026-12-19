/** 客户查询只参加原只读企业事务；不发奖、不登记到期，不从建议采纳推断实发或撤回。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import { authorizeBenefitCustomer } from "../context";
import { CouponIssueSchema, PointsGrantSchema, SuggestionRewardSchema } from "../contracts";
import type { BenefitsAccess, BenefitsExecution, BenefitsStore } from "../ports";
import { CustomerSuggestionRewards, CustomerSuggestionRewardScope, CustomerSuggestionRewardSource } from "./contracts";
import type { CustomerSuggestionRewardAuthority } from "./source";
const denied = (): never => { throw new MultimodalError("denied", "当前原客户、建议或奖励不在本人可读范围"); };
export class CustomerSuggestionRewardService {
  constructor(private readonly execution: BenefitsExecution, private readonly authority: CustomerSuggestionRewardAuthority,
    private readonly clock: () => Date = () => new Date()) {}
  async getIn(principal: CorePrincipal, store: BenefitsStore, access: BenefitsAccess, input: unknown) {
    const scope = CustomerSuggestionRewardScope.parse(input), { enterpriseId, customerId, suggestionId } = scope;
    const authorize = async () => {
      if (principal.audience !== "client" || principal.tenantId !== access.tenantId || principal.subjectId !== access.userId) return denied();
      const enterprise = await store.find(enterpriseId);
      if (!enterprise || enterprise.tenantId !== access.tenantId) return denied();
      await authorizeBenefitCustomer({ store, access, enterprise }, customerId, false);
      const source = CustomerSuggestionRewardSource.parse(await this.authority.readIn({ principal, store, access }, suggestionId));
      if (source.id !== suggestionId || source.tenantId !== access.tenantId || source.userId !== access.userId) return denied();
      return { enterprise, source };
    };
    const { enterprise, source } = await authorize(), now = this.clock().getTime();
    const result: CustomerSuggestionRewards = { enterpriseId, enterpriseName: enterprise.legalName, customerId, userId: access.userId,
      suggestion: { id: source.id, decision: source.decision, revision: source.revision, sourceUpdatedAt: source.sourceUpdatedAt },
      complete: true, coupon: { reward: null, asset: null }, points: { reward: null, asset: null } };
    for (const kind of ["coupon", "points"] as const) {
      const raw = await store.benefits.suggestionReward(enterpriseId, suggestionId, kind);
      if (!raw) continue;
      const reward = SuggestionRewardSchema.parse(raw);
      if (reward.tenantId !== access.tenantId || reward.enterpriseId !== enterpriseId || reward.customerId !== customerId
        || reward.userId !== access.userId || reward.suggestionId !== suggestionId || reward.kind !== kind) return denied();
      const record = { id: reward.id, revision: reward.revision, state: reward.state, issuedAt: reward.createdAt, sourceUpdatedAt: reward.updatedAt };
      if (kind === "coupon") {
        result.coupon.reward = { ...record, recoverableAmount: reward.recoverableAmount };
        const asset = await store.benefits.coupon(enterpriseId, reward.assetId);
        if (!asset) { result.complete = false; continue; }
        const value = CouponIssueSchema.parse(asset);
        if (value.id !== reward.assetId || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.customerId !== customerId
          || value.recipientId !== access.userId || value.source !== "suggestion" || value.sourceId !== suggestionId || value.ruleId !== reward.ruleId
          || value.rule.id !== value.ruleId || value.rule.code !== value.ruleCode || value.rule.tenantId !== access.tenantId || value.rule.enterpriseId !== enterpriseId) return denied();
        result.coupon.asset = { id: value.id, revision: value.revision, rule: { id: value.ruleId, name: value.rule.name, version: value.rule.version },
          discount: value.rule.discount, minimumEligibleGross: value.rule.minimumEligibleGross, state: value.state, returnBlocked: value.returnBlocked,
          validUntil: value.validUntil, expiryAwaitingRecord: ["available", "reserved"].includes(value.state) && Date.parse(value.validUntil) <= now,
          sourceUpdatedAt: value.updatedAt };
      } else {
        result.points.reward = { ...record, recoverablePoints: reward.recoverablePoints };
        const asset = await store.benefits.grant(enterpriseId, reward.assetId);
        if (!asset) { result.complete = false; continue; }
        const value = PointsGrantSchema.parse(asset);
        if (value.id !== reward.assetId || value.tenantId !== access.tenantId || value.enterpriseId !== enterpriseId || value.customerId !== customerId
          || value.userId !== access.userId || value.suggestionId !== suggestionId || value.ruleId !== reward.ruleId || value.rule.id !== value.ruleId
          || value.rule.code !== value.ruleCode || value.rule.tenantId !== access.tenantId || value.rule.enterpriseId !== enterpriseId) return denied();
        const expired = value.validUntil !== null && Date.parse(value.validUntil) <= now;
        result.points.asset = { id: value.id, revision: value.revision, rule: { id: value.ruleId, name: value.rule.name, version: value.rule.version },
          state: value.state, granted: value.granted, available: value.available, usablePoints: value.state === "active" && !expired ? value.available : "0",
          spent: value.spent, expired: value.expired, revoked: value.revoked, recoverable: value.recoverable, validUntil: value.validUntil,
          expiryAwaitingRecord: value.state === "active" && expired, sourceUpdatedAt: value.updatedAt };
      }
    }
    // 转派后的原奖励仍归原发行方；没有原奖励关联时，不能用任意客户范围把别的建议解释成已查空。
    if (!result.coupon.reward && !result.points.reward && (source.enterpriseId !== enterpriseId || source.customerId !== customerId)) return denied();
    const current = await authorize();
    if (requestFingerprint(source) !== requestFingerprint(current.source))
      throw new MultimodalError("revision_conflict", "原建议审核已变化，请重新读取奖励结果");
    return CustomerSuggestionRewards.parse(result);
  }
  get(principal: CorePrincipal, input: unknown) {
    return this.execution.run({ principal, permission: "benefits:self", purpose: "business", targetAudience: "client" },
      (store, access) => this.getIn(principal, store, access, input));
  }
}
