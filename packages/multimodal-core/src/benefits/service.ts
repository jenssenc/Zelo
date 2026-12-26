/** 券发行、积分和建议奖励使用原事务及操作收据。报价占用由事务参加者办理；R3动作不提供Agent执行器。 */
import { createHash, randomUUID } from "node:crypto";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { Id, MultimodalError } from "../contracts";
import { AwardSuggestion, BenefitRuleSchema, BenefitsQuery, ChangeBenefitRule, ClaimCoupon, CouponIssueSchema,
  CouponRuleFields, ExchangePoints, ExpireBenefits, IssueCoupon, Points, PointsGrantSchema, PointsLedgerSchema, PointsRuleFields,
  RevokeCoupon, RevokeSuggestionReward, RewardCandidatePage, RewardCandidateQuery, SaveBenefitRule, SuggestionRewardSchema,
  type BenefitReservation, type BenefitRule, type BenefitsPermission, type BenefitsResult, type CouponIssue, type PointsExchangeSnapshot, type PointsGrant, type PointsLedger } from "./contracts";
import { cents, fromCents, validateBenefitRule } from "./calculation";
import { authorizeBenefitCustomer, authorizeBenefits, benefitConflict, benefitCustomer, benefitStamp, expectedBenefitRevision, requireNewBenefits, type BenefitsContext } from "./context";
import type { BenefitsAccess, BenefitsEnterpriseReader, BenefitsExecution, BenefitsSources, BenefitsStore, BenefitsStoredReceipt } from "./ports";
import { BenefitsReceiptSchema, CustomerPointsBalanceSchema, customerBenefitsReceipt, customerCoupon, decodeBenefitsResult, type BenefitsReceipt } from "./receipts";
import { BenefitsTransactions } from "./transactions";
import { CustomerBenefitOffer, CustomerBenefitOffers } from "./customer-contracts";
import { readBenefitReservationIn } from "./read-authority";
import { CustomerBenefitsLedgerService } from "./customer-ledger";

export class MultimodalBenefitsService {
  readonly transactions: BenefitsTransactions;
  readonly customerLedger: CustomerBenefitsLedgerService;
  constructor(private readonly execution: BenefitsExecution, private readonly visible: BenefitsEnterpriseReader,
    private readonly sources: Partial<BenefitsSources> = {}, private readonly clock: () => Date = () => new Date()) {
    this.transactions = new BenefitsTransactions(visible, sources, clock);
    this.customerLedger = new CustomerBenefitsLedgerService(execution, clock);
  }
  private async context(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, customerId?: string) {
    Id.parse(enterpriseId);
    const enterprise = customerId ? await store.find(enterpriseId) : await this.visible(store, enterpriseId, access);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    return { store, access, enterprise };
  }
  private read<T>(principal: CorePrincipal, enterpriseId: string, permission: BenefitsPermission, work: (context: BenefitsContext) => Promise<T>, customerId?: string) {
    if (principal.audience !== (customerId ? "client" : "operator")) throw new MultimodalError("denied", "当前受众不能使用该权益入口");
    return this.execution.run({ principal, permission, purpose: "business" }, async (store, access) => {
      const authorized = async () => {
        const context = await this.context(store, access, enterpriseId, customerId);
        if (customerId) await authorizeBenefitCustomer(context, customerId, false);
        else {
          // 候选仅供当前能代表企业发奖的岗位选择，普通查询和监管读权不开放此名单。
          const awarding = permission === "benefits:reward";
          await authorizeBenefits(context, permission, awarding);
          if (awarding) requireNewBenefits(context);
        }
        return context;
      };
      const result = await work(await authorized());
      await authorized();
      return result;
    });
  }
  private change<Input extends { operationId: string }>(principal: CorePrincipal, enterpriseId: string, permission: BenefitsPermission, action: string,
    input: Input, startsNewBusiness: boolean, work: (context: BenefitsContext) => Promise<BenefitsResult>, customerId?: string): Promise<BenefitsReceipt> {
    if (principal.audience !== (customerId ? "client" : "operator")) throw new MultimodalError("denied", "当前受众不能办理该权益动作");
    const fingerprint = createHash("sha256").update(JSON.stringify([principal.subjectId, enterpriseId, permission, action, input])).digest("hex");
    return this.execution.run({ principal, permission, purpose: "business", write: true, startsNewBusiness }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId);
      if (customerId) await authorizeBenefitCustomer(context, customerId, false); else await authorizeBenefits(context, permission);
      const prior = await store.receipt(input.operationId);
      if (prior) {
        if (prior.actorId !== access.userId || prior.fingerprint !== fingerprint || !prior.benefits) throw new MultimodalError("operation_conflict", "操作号已用于其他请求");
        await this.assertReceipt(store, access, prior, principal.audience);
        return BenefitsReceiptSchema.parse({ operationId: prior.operationId, enterprise: prior.enterprise, benefits: decodeBenefitsResult(prior.benefits, access.tenantId, enterpriseId) });
      }
      // 先恢复获权原收据；首次办理才要求当前写入岗位、有效客户及新增业务资格。
      if (customerId) await authorizeBenefitCustomer(context, customerId); else await authorizeBenefits(context, permission, true);
      if (startsNewBusiness) requireNewBenefits(context);
      const receipt = BenefitsReceiptSchema.parse({ operationId: input.operationId, enterprise: context.enterprise, benefits: await work(context) });
      await store.saveReceipt({ ...receipt, actorId: access.userId, fingerprint });
      // 业务与收据仍在原写Native内；结束复权失败须整体回滚，旧原号不进入新办理资格。
      const current = await this.context(store, access, enterpriseId, customerId);
      if (customerId) await authorizeBenefitCustomer(current, customerId); else await authorizeBenefits(current, permission, true);
      if (startsNewBusiness) requireNewBenefits(current);
      return receipt;
    });
  }
  async assertReceipt(store: BenefitsStore, access: BenefitsAccess, receipt: BenefitsStoredReceipt, audience: CorePrincipal["audience"] = "operator") {
    const result = decodeBenefitsResult(receipt.benefits, access.tenantId, receipt.enterprise.id);
    if (!result) return;
    if (audience === "client") {
      if (result.kind !== "coupon" || result.value.recipientId !== access.userId || !["claim", "exchange"].includes(result.action)) throw new MultimodalError("denied", "不能读取其他权益收据");
      const context = await this.context(store, access, receipt.enterprise.id, result.value.customerId);
      await authorizeBenefitCustomer(context, result.value.customerId, false);
    } else await authorizeBenefits(await this.context(store, access, receipt.enterprise.id), "benefits:read");
  }
  rules(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BenefitsQuery.parse(input); return this.read(principal, enterpriseId, "benefits:read", ({ store }) => store.benefits.rules(enterpriseId, query));
  }
  private async rule(context: BenefitsContext, id: string) {
    Id.parse(id); const value = await context.store.benefits.rule(context.enterprise.id, id);
    if (!value || value.state === "deleted") throw new MultimodalError("not_found", "权益规则不存在或不可见"); return value;
  }
  getRule(principal: CorePrincipal, enterpriseId: string, id: string) { return this.read(principal, enterpriseId, "benefits:read", context => this.rule(context, id)); }
  saveRule(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = SaveBenefitRule.parse(input);
    return this.change(principal, enterpriseId, "benefits:manage", "rule-save", parsed, true, async context => {
      const previous = parsed.id ? await this.rule(context, parsed.id) : undefined;
      expectedBenefitRevision(previous, parsed.expectedRevision);
      if (previous && (previous.state !== "draft" || previous.code !== parsed.code || previous.kind !== parsed.kind || parsed.baseVersionId !== null)) benefitConflict("已发布权益规则不能覆盖，请建立后继版本");
      const errors = validateBenefitRule(parsed); if (errors.length) benefitConflict(errors.join("；"));
      const latest = await context.store.benefits.latestRule(enterpriseId, parsed.code);
      if (!previous && (latest ? latest.kind !== parsed.kind || latest.state === "draft" || parsed.baseVersionId !== latest.id : parsed.baseVersionId !== null)) benefitConflict("请依据最新同类版本创建后继，已有草稿继续编辑");
      if (!previous && (latest?.version ?? 0) >= Number.MAX_SAFE_INTEGER) benefitConflict("权益版本序号已达上限");
      const fields = parsed.kind === "coupon" ? CouponRuleFields.strip().parse(parsed) : PointsRuleFields.strip().parse(parsed);
      const value = BenefitRuleSchema.parse({ ...fields, ...benefitStamp(context, this.clock(), previous), version: previous?.version ?? (latest?.version ?? 0) + 1,
        state: "draft", publishedAt: null, publishedBy: null });
      await context.store.benefits.saveRule(value, parsed.expectedRevision); return { kind: "rule", action: "save", value, evidence: parsed.evidence };
    });
  }
  changeRule(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = ChangeBenefitRule.parse(input);
    return this.change(principal, enterpriseId, "benefits:publish", `rule-${parsed.decision}:${id}`, parsed, parsed.decision === "publish", async context => {
      const previous = await this.rule(context, id); expectedBenefitRevision(previous, parsed.expectedRevision);
      if (parsed.decision === "retire" ? previous.state !== "published" : previous.state !== "draft") benefitConflict("当前规则不能执行此状态变化");
      if (parsed.decision === "publish") {
        const errors = validateBenefitRule(previous); if (errors.length) benefitConflict(errors.join("；"));
        if (Date.parse(previous.validUntil) <= this.clock().getTime()) benefitConflict("规则已过期");
        if (previous.kind === "coupon") {
          for (const customerId of previous.customerIds) await benefitCustomer(context, customerId);
          for (const chargeId of previous.chargeDefinitionIds) {
            const charge = await context.store.billing.charge(enterpriseId, chargeId);
            if (!charge || charge.state !== "active") benefitConflict("适用收费项尚未启用");
          }
          for (const routeId of previous.routeIds) if (!this.sources.eligibleRoute || !await this.sources.eligibleRoute(context.store, context.access, enterpriseId, routeId)) benefitConflict("适用线路尚未取得原线路模块的有效依据");
          const usage = await context.store.benefits.couponUsage(enterpriseId, previous.code, null, this.clock().toISOString());
          if (usage.count > previous.maximumIssues || cents(usage.budget) > cents(previous.maximumBudget)) benefitConflict("新规则预算或数量不能低于原发行及占用");
        } else {
          if (BigInt(await context.store.benefits.awardedPoints(enterpriseId, previous.code)) > BigInt(previous.maximumAwardPoints)) benefitConflict("新积分预算低于原累计发行");
          for (const exchange of previous.exchanges) {
            const coupon = await this.rule(context, exchange.couponRuleId);
            if (coupon.kind !== "coupon" || coupon.state !== "published") benefitConflict("兑换须关联本企业已发布券规则");
          }
        }
      }
      const value = BenefitRuleSchema.parse({ ...previous, ...benefitStamp(context, this.clock(), previous),
        state: parsed.decision === "publish" ? "published" : parsed.decision === "retire" ? "retired" : "deleted",
        publishedAt: parsed.decision === "publish" ? this.clock().toISOString() : previous.publishedAt,
        publishedBy: parsed.decision === "publish" ? context.access.userId : previous.publishedBy });
      await context.store.benefits.saveRule(value, previous.revision); return { kind: "rule", action: parsed.decision, value, evidence: parsed.evidence };
    });
  }
  private async published(context: BenefitsContext, id: string, now = this.clock()) {
    const rule = await this.rule(context, id);
    if (rule.state !== "published" || Date.parse(rule.validFrom) > now.getTime() || Date.parse(rule.validUntil) <= now.getTime()) benefitConflict("权益规则尚未生效或已停止新发行");
    const latest = await context.store.benefits.latestRule(context.enterprise.id, rule.code, true, now);
    if (latest?.id !== rule.id) benefitConflict("已有后继发布版本，请使用当前发行规则");
    return rule;
  }
  private async issue(context: BenefitsContext, ruleId: string, customerId: string, recipientId: string | null, source: CouponIssue["source"], sourceId: string, evidence: string,
    pointsExchange?: PointsExchangeSnapshot) {
    if ((source === "exchange") !== Boolean(pointsExchange)) benefitConflict("积分兑换须保留当次规则版本和扣分依据");
    const now = this.clock(), rule = await this.published(context, ruleId, now); if (rule.kind !== "coupon") return benefitConflict("须选择优惠券规则");
    await benefitCustomer(context, customerId, recipientId ?? undefined);
    if (source === "claim" && !rule.claimable) benefitConflict("此券不开放自助领取");
    if (rule.customerIds.length && !rule.customerIds.includes(customerId)) benefitConflict("客户不在发行范围");
    const budget = rule.discount.kind === "fixed" ? rule.discount.amount : rule.discount.maximumAmount;
    const usage = await context.store.benefits.couponUsage(context.enterprise.id, rule.code, null, now.toISOString());
    const customer = await context.store.benefits.couponUsage(context.enterprise.id, rule.code, customerId, now.toISOString());
    if (usage.count >= rule.maximumIssues || customer.count >= rule.perCustomerLimit || cents(usage.budget) + cents(budget) > cents(rule.maximumBudget)) benefitConflict("发行数量、客户限领或预算不足");
    const value = CouponIssueSchema.parse({ ...benefitStamp(context, now), ruleId, ruleCode: rule.code, rule, customerId, recipientId,
      state: "available", validUntil: rule.validUntil, reservationId: null, budgetAmount: budget, returnBlocked: false, source, sourceId,
      ...(pointsExchange ? { pointsExchange } : {}), evidence });
    await context.store.benefits.saveCoupon(value, 0); return value;
  }
  issueCoupon(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = IssueCoupon.parse(input);
    return this.change(principal, enterpriseId, "benefits:issue", "coupon-issue", parsed, true, async context => ({ kind: "coupon", action: "issue",
      value: await this.issue(context, parsed.ruleId, parsed.customerId, parsed.recipientId, "manual", parsed.operationId, parsed.evidence) }));
  }
  async claimCoupon(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ClaimCoupon.parse(input);
    const receipt = await this.change(principal, enterpriseId, "benefits:self", "coupon-claim", parsed, true, async context => ({ kind: "coupon", action: "claim",
      value: await this.issue(context, parsed.ruleId, parsed.customerId, context.access.userId, "claim", parsed.operationId, "客户按已发布规则领取") }), parsed.customerId);
    return customerBenefitsReceipt(receipt, principal.subjectId, parsed.customerId, this.clock());
  }
  reservation(principal: CorePrincipal, enterpriseId: string, id: string) {
    Id.parse(id); return this.read(principal, enterpriseId, "benefits:read", context => readBenefitReservationIn(context, this.sources, id));
  }
  coupons(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BenefitsQuery.parse(input); return this.read(principal, enterpriseId, "benefits:read", ({ store }) => store.benefits.coupons(enterpriseId, query));
  }
  selfCoupons(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const query = BenefitsQuery.parse(input);
    return this.read(principal, enterpriseId, "benefits:self", async ({ store, access }) => {
      const page = await store.benefits.coupons(enterpriseId, { ...query, customerId }, access.userId);
      return { ...page, rows: page.rows.map(value => customerCoupon(value, this.clock())) };
    }, customerId);
  }
  selfOffers(principal: CorePrincipal, enterpriseId: string, customerId: string, input: unknown) {
    const query = BenefitsQuery.parse(input);
    return this.read(principal, enterpriseId, "benefits:self", async context => {
      const customer = await benefitCustomer(context, customerId, context.access.userId, false);
      if (context.enterprise.state !== "active" || customer.state !== "active") return CustomerBenefitOffers.parse({ enterpriseId, customerId, rows: [], total: 0 });
      const at = this.clock(), now = at.getTime(), current: BenefitRule[] = [];
      for (const rule of await context.store.benefits.publishedRules(enterpriseId)) {
        if (rule.tenantId !== context.access.tenantId || rule.enterpriseId !== enterpriseId || rule.state !== "published"
          || Date.parse(rule.validFrom) > now || Date.parse(rule.validUntil) <= now) continue;
        if ((await context.store.benefits.latestRule(enterpriseId, rule.code, true, at))?.id === rule.id) current.push(rule);
      }
      const coupons = current.filter((rule): rule is Extract<BenefitRule, { kind: "coupon" }> => rule.kind === "coupon" && (!rule.customerIds.length || rule.customerIds.includes(customerId)));
      const rows = [];
      const offer = (coupon: typeof coupons[number], pointsRuleId: string | null, requiredPoints: string | null) => CustomerBenefitOffer.parse({
        kind: pointsRuleId ? "exchange" : "claim", ruleId: coupon.id, pointsRuleId, requiredPoints, name: coupon.name, version: coupon.version,
        discount: coupon.discount, minimumEligibleGross: coupon.minimumEligibleGross, stacking: coupon.stacking, cancellationReturn: coupon.cancellationReturn,
        routeIds: coupon.routeIds, chargeDefinitionIds: coupon.chargeDefinitionIds, perCustomerLimit: coupon.perCustomerLimit,
        validFrom: coupon.validFrom, validUntil: coupon.validUntil });
      for (const coupon of coupons) if (coupon.claimable) rows.push(offer(coupon, null, null));
      for (const points of current) if (points.kind === "points") for (const exchange of points.exchanges) {
        const coupon = coupons.find(value => value.id === exchange.couponRuleId); if (coupon) rows.push(offer(coupon, points.id, exchange.requiredPoints));
      }
      const filtered = rows.filter(value => !query.search || value.name.includes(query.search));
      return CustomerBenefitOffers.parse({ enterpriseId, customerId, rows: filtered.slice(query.offset, query.offset + query.limit), total: filtered.length });
    }, customerId);
  }
  selfReceipt(principal: CorePrincipal, enterpriseId: string, customerId: string, operationId: string) {
    Id.parse(operationId); Id.parse(customerId);
    if (principal.audience !== "client") throw new MultimodalError("denied", "须由原客户身份读取权益结果");
    return this.execution.run({ principal, permission: "benefits:self", purpose: "original_receipt" }, async (store, access) => {
      const context = await this.context(store, access, enterpriseId, customerId); await authorizeBenefitCustomer(context, customerId, false);
      const prior = await store.receipt(operationId);
      if (!prior || prior.actorId !== access.userId) return { status: "unavailable" } as const;
      if (!prior.benefits) throw new MultimodalError("operation_conflict", "该操作号属于其他原办理结果");
      if (prior.enterprise.id !== enterpriseId || prior.enterprise.tenantId !== access.tenantId) throw new MultimodalError("denied", "原权益结果不属于当前范围");
      const receipt = BenefitsReceiptSchema.parse({ operationId: prior.operationId, enterprise: prior.enterprise, benefits: decodeBenefitsResult(prior.benefits, access.tenantId, enterpriseId) });
      const projected = customerBenefitsReceipt(receipt, access.userId, customerId, this.clock());
      await this.assertReceipt(store, access, prior, principal.audience);
      return { status: "recorded", action: receipt.benefits.kind === "coupon" && receipt.benefits.action === "exchange" ? "exchange" : "claim", receipt: projected } as const;
    });
  }
  revokeCoupon(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RevokeCoupon.parse(input);
    return this.change(principal, enterpriseId, "benefits:issue", `coupon-revoke:${id}`, parsed, false, async context => {
      const previous = await context.store.benefits.coupon(enterpriseId, id); expectedBenefitRevision(previous, parsed.expectedRevision);
      if (!previous || previous.state !== "available") return benefitConflict("只有尚未占用的券可撤回，已成交优惠不能直接删除");
      if (previous.source === "suggestion") return benefitConflict("请从建议奖励撤回这张券，以便同时更新原奖励记录");
      const value = CouponIssueSchema.parse({ ...previous, ...benefitStamp(context, this.clock(), previous), state: "revoked", budgetAmount: "0.00", evidence: parsed.evidence });
      await context.store.benefits.saveCoupon(value, previous.revision); return { kind: "coupon", action: "revoke", value };
    });
  }
  private async appendPoints(context: BenefitsContext, grant: PointsGrant, kind: PointsLedger["kind"], amount: string, operationId: string, sourceId: string, evidence: string) {
    await context.store.benefits.appendPoints(PointsLedgerSchema.parse({ id: randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
      customerId: grant.customerId, userId: grant.userId, grantId: grant.id, operationId, kind, points: amount, availableAfter: grant.available,
      sourceId, evidence, createdBy: context.access.userId, createdAt: this.clock().toISOString() }));
  }
  private async expireGrant(context: BenefitsContext, previous: PointsGrant, operationId: string) {
    if (previous.state !== "active" || previous.validUntil === null || Date.parse(previous.validUntil) > this.clock().getTime()) return previous;
    const value = PointsGrantSchema.parse({ ...previous, ...benefitStamp(context, this.clock(), previous), state: "expired", available: "0",
      expired: Points.parse(String(BigInt(previous.expired) + BigInt(previous.available))) });
    await context.store.benefits.saveGrant(value, previous.revision);
    await this.appendPoints(context, value, "expire", previous.available, operationId, previous.id, "积分按原规则有效期到期"); return value;
  }
  private async customerGrants(context: BenefitsContext, customerId: string) {
    const rows = await context.store.benefits.grants(context.enterprise.id, customerId, context.access.userId);
    if (!Array.isArray(rows)) return benefitConflict("本人积分批次来源不完整");
    const seen = new Set<string>();
    return rows.map(raw => {
      const grant = PointsGrantSchema.parse(raw);
      if (grant.tenantId !== context.access.tenantId || grant.enterpriseId !== context.enterprise.id
        || grant.customerId !== customerId || grant.userId !== context.access.userId || grant.rule.id !== grant.ruleId
        || grant.rule.code !== grant.ruleCode || grant.rule.tenantId !== context.access.tenantId || grant.rule.enterpriseId !== context.enterprise.id)
        throw new MultimodalError("denied", "原积分批次或规则快照不属于当前客户成员");
      // 完整批次先核完再进入到期或兑换；不能用重复行或不平的旧余额扩大可用积分。
      if (seen.has(grant.id) || BigInt(grant.available) + BigInt(grant.spent) + BigInt(grant.expired) + BigInt(grant.revoked) !== BigInt(grant.granted)
        || BigInt(grant.recoverable) > BigInt(grant.spent)) return benefitConflict("本人积分批次重复或原积分守恒不符");
      seen.add(grant.id); return grant;
    });
  }
  async exchangePoints(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ExchangePoints.parse(input);
    const receipt = await this.change(principal, enterpriseId, "benefits:self", "points-exchange", parsed, true, async context => {
      const rule = await this.published(context, parsed.pointsRuleId);
      if (rule.kind !== "points") return benefitConflict("须选择本企业积分规则");
      const exchange = rule.exchanges.find(value => value.couponRuleId === parsed.couponRuleId);
      if (!exchange) return benefitConflict("此券未列入当前积分兑换规则");
      const grants: PointsGrant[] = [];
      for (const grant of await this.customerGrants(context, parsed.customerId)) grants.push(await this.expireGrant(context, grant, parsed.operationId));
      let remaining = BigInt(exchange.requiredPoints);
      if (grants.filter(grant => grant.state === "active").reduce((sum, grant) => sum + BigInt(grant.available), 0n) < remaining) benefitConflict("当前有效积分不足");
      const coupon = await this.issue(context, parsed.couponRuleId, parsed.customerId, context.access.userId, "exchange", parsed.operationId, `按积分规则${rule.code} v${rule.version}兑换`,
        { pointsRuleId: rule.id, ruleVersion: rule.version, pointsSpent: exchange.requiredPoints });
      grants.sort((left, right) => (left.validUntil ?? "9999").localeCompare(right.validUntil ?? "9999") || left.id.localeCompare(right.id));
      for (const grant of grants) {
        if (remaining === 0n) break;
        if (grant.state !== "active" || grant.available === "0") continue;
        const spend = BigInt(grant.available) < remaining ? BigInt(grant.available) : remaining; remaining -= spend;
        const value = PointsGrantSchema.parse({ ...grant, ...benefitStamp(context, this.clock(), grant), available: String(BigInt(grant.available) - spend), spent: String(BigInt(grant.spent) + spend) });
        await context.store.benefits.saveGrant(value, grant.revision); await this.appendPoints(context, value, "exchange", String(spend), parsed.operationId, coupon.id, coupon.evidence);
      }
      return { kind: "coupon", action: "exchange", value: coupon };
    }, parsed.customerId);
    return customerBenefitsReceipt(receipt, principal.subjectId, parsed.customerId, this.clock());
  }
  selfBalance(principal: CorePrincipal, enterpriseId: string, customerId: string) {
    return this.read(principal, enterpriseId, "benefits:self", async context => {
      const { access } = context, grants = await this.customerGrants(context, customerId), now = this.clock().getTime();
      const available = (grant: PointsGrant) => grant.state === "active" && (grant.validUntil === null || Date.parse(grant.validUntil) > now) ? grant.available : "0";
      return CustomerPointsBalanceSchema.parse({ customerId, userId: access.userId, available: String(grants.reduce((sum, grant) => sum + BigInt(available(grant)), 0n)),
        recoverable: String(grants.reduce((sum, grant) => sum + BigInt(grant.recoverable), 0n)), grants: grants.map(grant => ({ id: grant.id, ruleId: grant.ruleId,
          ruleVersion: grant.rule.version, name: grant.rule.name, available: available(grant), validUntil: grant.validUntil, exchanges: grant.rule.exchanges })) });
    }, customerId);
  }
  ledger(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BenefitsQuery.parse(input); return this.read(principal, enterpriseId, "benefits:read", ({ store }) => store.benefits.ledger(enterpriseId, query));
  }
  rewards(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = BenefitsQuery.parse(input); return this.read(principal, enterpriseId, "benefits:read", ({ store }) => store.benefits.rewards(enterpriseId, query));
  }
  rewardCandidates(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const query = RewardCandidateQuery.parse(input);
    return this.read(principal, enterpriseId, "benefits:reward", async ({ store, access }) => {
      const page = await store.benefits.rewardCandidates(enterpriseId, query);
      return RewardCandidatePage.parse({ tenantId: access.tenantId, enterpriseId, kind: query.kind, rows: page.rows, total: page.total });
    });
  }
  awardSuggestion(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = AwardSuggestion.parse(input);
    return this.change(principal, enterpriseId, "benefits:reward", "suggestion-award", parsed, true, async context => {
      if (!this.sources.suggestion) return benefitConflict("尚未接入原建议审核事实，不能发放奖励");
      const suggestion = await this.sources.suggestion(context.store, context.access, enterpriseId, parsed.suggestionId);
      if (!suggestion || suggestion.tenantId !== context.access.tenantId || suggestion.enterpriseId !== enterpriseId || suggestion.suggestionId !== parsed.suggestionId || suggestion.state !== "approved")
        return benefitConflict("未取得本企业可承担的已审核建议事实");
      if (parsed.expectedSuggestionRevision !== undefined && parsed.expectedSuggestionRevision !== suggestion.revision)
        throw new MultimodalError("revision_conflict", "建议已变化，请重新选择当前采纳记录");
      const rule = await this.published(context, parsed.ruleId);
      await benefitCustomer(context, suggestion.customerId, suggestion.userId);
      const existing = await context.store.benefits.suggestionReward(enterpriseId, parsed.suggestionId, rule.kind);
      if (existing) {
        if (existing.state === "revoked") return benefitConflict("该建议的同类奖励已撤回，请核对原发放记录");
        if (existing.ruleId !== rule.id || existing.customerId !== suggestion.customerId || existing.userId !== suggestion.userId) benefitConflict("该建议奖励已按不同依据办理");
        return { kind: "reward", action: "award", value: existing };
      }
      let assetId: string;
      if (rule.kind === "coupon") assetId = (await this.issue(context, rule.id, suggestion.customerId, suggestion.userId, "suggestion", parsed.suggestionId, parsed.evidence)).id;
      else {
        const already = BigInt(await context.store.benefits.awardedPoints(enterpriseId, rule.code));
        if (already + BigInt(rule.suggestionPoints) > BigInt(rule.maximumAwardPoints)) benefitConflict("积分奖励预算不足");
        const now = this.clock(), value = PointsGrantSchema.parse({ ...benefitStamp(context, now), ruleId: rule.id, ruleCode: rule.code, rule,
          customerId: suggestion.customerId, userId: suggestion.userId, suggestionId: parsed.suggestionId, granted: rule.suggestionPoints,
          available: rule.suggestionPoints, spent: "0", expired: "0", revoked: "0", recoverable: "0", state: "active",
          validUntil: rule.expiryDays === null ? null : new Date(now.getTime() + rule.expiryDays * 86400000).toISOString() });
        await context.store.benefits.saveGrant(value, 0); assetId = value.id;
        await this.appendPoints(context, value, "earn", value.granted, parsed.operationId, parsed.suggestionId, parsed.evidence);
      }
      const value = SuggestionRewardSchema.parse({ ...benefitStamp(context, this.clock()), suggestionId: parsed.suggestionId, customerId: suggestion.customerId,
        userId: suggestion.userId, ruleId: rule.id, kind: rule.kind, assetId, state: "awarded", recoverablePoints: "0", recoverableAmount: "0.00", evidence: parsed.evidence });
      await context.store.benefits.saveReward(value, 0); return { kind: "reward", action: "award", value };
    });
  }
  revokeReward(principal: CorePrincipal, enterpriseId: string, id: string, input: unknown) {
    Id.parse(id); const parsed = RevokeSuggestionReward.parse(input);
    return this.change(principal, enterpriseId, "benefits:reward", `suggestion-revoke:${id}`, parsed, false, async context => {
      const previous = await context.store.benefits.reward(enterpriseId, id); expectedBenefitRevision(previous, parsed.expectedRevision);
      if (!previous || previous.state !== "awarded") return benefitConflict("奖励不存在或已撤回");
      let recoverablePoints = "0", recoverableAmount = "0.00";
      if (previous.kind === "points") {
        const original = await context.store.benefits.grant(enterpriseId, previous.assetId);
        if (!original || original.state === "revoked" || original.id !== previous.assetId || original.suggestionId !== previous.suggestionId
          || original.customerId !== previous.customerId || original.userId !== previous.userId || original.ruleId !== previous.ruleId)
          return benefitConflict("原积分奖励账不一致");
        const grant = await this.expireGrant(context, original, parsed.operationId);
        const value = PointsGrantSchema.parse({ ...grant, ...benefitStamp(context, this.clock(), grant), state: "revoked", available: "0",
          revoked: String(BigInt(grant.revoked) + BigInt(grant.available)), recoverable: grant.spent });
        await context.store.benefits.saveGrant(value, grant.revision); recoverablePoints = value.recoverable;
        await this.appendPoints(context, value, "revoke", grant.available, parsed.operationId, id, parsed.evidence);
      } else {
        const issue = await context.store.benefits.coupon(enterpriseId, previous.assetId);
        if (!issue || issue.id !== previous.assetId || issue.source !== "suggestion" || issue.sourceId !== previous.suggestionId
          || issue.customerId !== previous.customerId || issue.recipientId !== previous.userId || issue.ruleId !== previous.ruleId)
          return benefitConflict("原奖励券与建议或获奖人不一致");
        if (issue.state === "reserved") benefitConflict("原奖励券仍被有效报价占用，请先按原报价处理");
        if (issue.state === "consumed") {
          const reservation = issue.reservationId ? await context.store.benefits.reservation(enterpriseId, issue.reservationId) : undefined;
          if (!reservation) return benefitConflict("已用奖励券的原分摊缺失");
          const applied = reservation.snapshot.allocations.filter(value => value.couponId === issue.id).reduce((sum, value) => sum + cents(value.gross), 0n);
          const returned = (await context.store.benefits.returns(enterpriseId, reservation.id)).flatMap(value => value.couponAmounts)
            .filter(value => value.couponId === issue.id).reduce((sum, value) => sum + cents(value.removedDiscountGross), 0n);
          recoverableAmount = fromCents(applied - returned);
          await context.store.benefits.saveCoupon(CouponIssueSchema.parse({ ...issue, ...benefitStamp(context, this.clock(), issue), returnBlocked: true, evidence: parsed.evidence }), issue.revision);
        } else if (issue.state !== "revoked") {
          // 旧版允许单独撤券。补办奖励撤回时保留当时的撤券依据与修订。
          const value = CouponIssueSchema.parse({ ...issue, ...benefitStamp(context, this.clock(), issue), state: "revoked", budgetAmount: "0.00", evidence: parsed.evidence });
          await context.store.benefits.saveCoupon(value, issue.revision);
        }
      }
      const value = SuggestionRewardSchema.parse({ ...previous, ...benefitStamp(context, this.clock(), previous), state: "revoked", recoverablePoints, recoverableAmount, evidence: parsed.evidence });
      await context.store.benefits.saveReward(value, previous.revision); return { kind: "reward", action: "revoke", value };
    });
  }
  expire(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    const parsed = ExpireBenefits.parse(input);
    return this.change(principal, enterpriseId, "benefits:manage", "benefits-expire", parsed, false, async context => {
      const now = this.clock(), couponIds = new Set<string>(), grantIds: string[] = [], reservationIds: string[] = [], handled = new Set<string>();
      const release = async (original: BenefitReservation) => {
        if (handled.has(original.id)) return true;
        const ids = original.snapshot.couponSnapshots.map(coupon => coupon.id);
        // 一个报价占用必须整组释放；原收据容纳不了时留待下一批，不能先变更再漏报。
        if (reservationIds.length >= parsed.limit || new Set([...couponIds, ...ids]).size > 200) return false;
        await this.transactions.expireReservation(context, original.id);
        handled.add(original.id); reservationIds.push(original.id); ids.forEach(id => couponIds.add(id)); return true;
      };
      for (const original of await context.store.benefits.expiredReservations(enterpriseId, now.toISOString(), parsed.limit)) await release(original);
      for (const original of await context.store.benefits.expiredCoupons(enterpriseId, now.toISOString(), parsed.limit)) {
        if (original.state === "reserved") {
          if (!original.reservationId) benefitConflict("已占用券缺少原报价引用");
          const reservation = await context.store.benefits.reservation(enterpriseId, original.reservationId!);
          if (!reservation || !reservation.snapshot.couponSnapshots.some(coupon => coupon.id === original.id)) return benefitConflict("已占用券与原报价快照不一致");
          await release(reservation);
        } else {
          if (couponIds.size >= 200) break;
          await context.store.benefits.saveCoupon(CouponIssueSchema.parse({ ...original, ...benefitStamp(context, now, original), state: "expired", budgetAmount: "0.00", evidence: "原券有效期已结束" }), original.revision);
          couponIds.add(original.id);
        }
      }
      for (const original of await context.store.benefits.expiredGrants(enterpriseId, now.toISOString(), parsed.limit)) {
        await this.expireGrant(context, original, parsed.operationId); grantIds.push(original.id);
      }
      return { kind: "expiry", action: "expire", couponIds: [...couponIds], grantIds, reservationIds, at: now.toISOString() };
    });
  }
  preview(principal: CorePrincipal, enterpriseId: string, input: unknown) {
    return this.read(principal, enterpriseId, "benefits:preview", ({ store, access }) => this.transactions.preview(store, access, enterpriseId, input));
  }
}
