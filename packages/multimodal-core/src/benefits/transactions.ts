/** 报价权益事务参加者。由MM05在原提交/接受/取消事务内调用，不能注册独立接受或核销HTTP。 */
import { Id, MultimodalError } from "../contracts";
import { BillingMoney } from "../billing/contracts";
import { BenefitReservationSchema, BenefitReturnSchema, CouponIssueSchema, PreviewBenefits, SuggestionRewardSchema, type BenefitReservation, type BenefitReturn } from "./contracts";
import { benefitQuoteFingerprint, calculateBenefits, cents, fromCents } from "./calculation";
import { authorizeBenefitCustomer, authorizeBenefits, benefitConflict, benefitCustomer, benefitStamp, requireNewBenefits, type BenefitsContext } from "./context";
import type { BenefitQuoteFacts, BenefitsAccess, BenefitsEnterpriseReader, BenefitsSources, BenefitsStore } from "./ports";

export class BenefitsTransactions {
  constructor(private readonly visible: BenefitsEnterpriseReader, private readonly sources: Partial<BenefitsSources>, private readonly clock: () => Date) {}
  private async context(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string) {
    Id.parse(enterpriseId);
    const enterprise = access.benefitsPermissions?.includes("benefits:preview") ? await this.visible(store, enterpriseId, access) : await store.find(enterpriseId);
    if (!enterprise || enterprise.tenantId !== access.tenantId) throw new MultimodalError("not_found", "企业不存在或不可见");
    return { store, access, enterprise };
  }
  private async quote(context: BenefitsContext, quoteId: string, writing = false, newBusiness = true) {
    Id.parse(quoteId);
    if (writing && context.access.supervisionRead) throw new MultimodalError("denied", "政府监管身份不能代企业占用、核销或返还权益");
    if (!this.sources.quote) benefitConflict("尚未接入原报价事实，不能试算或占用权益");
    const quote = await this.sources.quote!(context.store, context.access, context.enterprise.id, quoteId);
    if (!quote || quote.tenantId !== context.access.tenantId || quote.enterpriseId !== context.enterprise.id || quote.quoteId !== quoteId)
      throw new MultimodalError("not_found", "报价不存在或不可见");
    if (context.access.benefitsPermissions?.includes("benefits:preview")) {
      await authorizeBenefits(context, "benefits:preview");
      if (writing && !(await context.store.members(context.enterprise.id)).some(member => member.active && member.userId === context.access.userId
        && ["administrator", "finance", "business"].includes(member.role))) throw new MultimodalError("denied", "监管读取不能代企业占用、核销或返还权益");
    }
    else {
      await authorizeBenefitCustomer(context, quote.customerId, newBusiness);
      if (quote.customerUserId !== context.access.userId) throw new MultimodalError("denied", "不能办理其他获奖人的券");
    }
    await benefitCustomer(context, quote.customerId, newBusiness ? quote.customerUserId : undefined, newBusiness);
    return quote;
  }
  private async previewIn(context: BenefitsContext, quote: BenefitQuoteFacts, couponIds: string[]) {
    requireNewBenefits(context);
    if (!["draft", "under_review", "approved"].includes(quote.state) || !Number.isFinite(Date.parse(quote.validUntil)) || Date.parse(quote.validUntil) <= this.clock().getTime())
      benefitConflict("报价已失效或不再接受新优惠");
    const coupons = await Promise.all(couponIds.map(async id => {
      const value = await context.store.benefits.coupon(context.enterprise.id, id);
      if (!value) throw new MultimodalError("not_found", "券不存在或不可见"); return value;
    }));
    return calculateBenefits(quote, coupons, this.clock());
  }
  async preview(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, input: unknown) {
    const parsed = PreviewBenefits.parse(input), context = await this.context(store, access, enterpriseId);
    return this.previewIn(context, await this.quote(context, parsed.quoteId), parsed.couponIds);
  }
  async reserveForQuote(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, input: unknown, evidence: string): Promise<BenefitReservation> {
    const parsed = PreviewBenefits.parse(input), context = await this.context(store, access, enterpriseId), quote = await this.quote(context, parsed.quoteId, true);
    const prior = await store.benefits.quoteReservation(enterpriseId, parsed.quoteId);
    if (prior) {
      const actual = prior.snapshot.couponSnapshots.map(value => value.id).sort();
      if (prior.state !== "reserved" || prior.snapshot.basisFingerprint !== benefitQuoteFingerprint(quote) || JSON.stringify(actual) !== JSON.stringify([...parsed.couponIds].sort()))
        benefitConflict("该报价已有不同权益占用，变更须生成新报价版本并释放原占用");
      if (Date.parse(prior.validUntil) <= this.clock().getTime()) benefitConflict("原权益占用已过期，不能恢复占用继续接受");
      return prior;
    }
    if (quote.state !== "draft") benefitConflict("仅正式提交报价审核时可创建权益占用");
    const snapshot = await this.previewIn(context, quote, parsed.couponIds), now = this.clock();
    const validUntil = new Date(Math.min(Date.parse(quote.validUntil), ...snapshot.couponSnapshots.map(value => Date.parse(value.validUntil)))).toISOString();
    const reservation = BenefitReservationSchema.parse({ ...benefitStamp(context, now), quoteId: quote.quoteId, quoteRevision: quote.revision,
      customerId: quote.customerId, state: "reserved", validUntil, snapshot, orderId: null, orderKind: null, evidence });
    await store.benefits.saveReservation(reservation, 0);
    for (const issue of snapshot.couponSnapshots) await store.benefits.saveCoupon(CouponIssueSchema.parse({ ...issue, ...benefitStamp(context, now, issue),
      state: "reserved", reservationId: reservation.id }), issue.revision);
    return reservation;
  }
  async acceptForOrder(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, quoteId: string): Promise<BenefitReservation> {
    const context = await this.context(store, access, enterpriseId), quote = await this.quote(context, quoteId, true);
    if (!this.sources.acceptance) benefitConflict("尚未接入原订单接受事实");
    const accepted = await this.sources.acceptance!(store, access, enterpriseId, quoteId);
    if (!accepted || accepted.tenantId !== access.tenantId || accepted.enterpriseId !== enterpriseId || accepted.quoteId !== quoteId
      || accepted.quoteRevision !== quote.revision || accepted.customerId !== quote.customerId) benefitConflict("订单接受事实与原报价不符");
    const reservation = await store.benefits.quoteReservation(enterpriseId, quoteId);
    if (!reservation) benefitConflict("原报价权益占用缺失，不能接受时补造优惠");
    if (reservation!.state === "consumed") {
      if (reservation!.orderId !== accepted!.orderId || reservation!.orderKind !== accepted!.orderKind) benefitConflict("原权益已用于其他订单"); return reservation!;
    }
    requireNewBenefits(context);
    if (!["approved", "accepted"].includes(quote.state) || reservation!.state !== "reserved" || reservation!.snapshot.basisFingerprint !== benefitQuoteFingerprint(quote)
      || Date.parse(reservation!.validUntil) <= this.clock().getTime()) benefitConflict("报价审核、版本或原权益占用已不满足接受条件");
    const now = this.clock();
    for (const original of reservation!.snapshot.couponSnapshots) {
      const issue = await store.benefits.coupon(enterpriseId, original.id);
      if (!issue || issue.state !== "reserved" || issue.reservationId !== reservation!.id) benefitConflict("原券占用已变化");
      const amount = reservation!.snapshot.allocations.filter(value => value.couponId === original.id).reduce((sum, value) => sum + cents(value.gross), 0n);
      await store.benefits.saveCoupon(CouponIssueSchema.parse({ ...issue!, ...benefitStamp(context, now, issue!), state: "consumed",
        budgetAmount: original.rule.cancellationReturn === "full_unconsumed" ? issue!.budgetAmount : fromCents(amount) }), issue!.revision);
    }
    const result = BenefitReservationSchema.parse({ ...reservation!, ...benefitStamp(context, now, reservation!), state: "consumed",
      orderId: accepted!.orderId, orderKind: accepted!.orderKind, evidence: accepted!.evidence });
    await store.benefits.saveReservation(result, reservation!.revision); return result;
  }
  async releaseForQuote(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, quoteId: string, evidence: string) {
    const context = await this.context(store, access, enterpriseId), quote = await this.quote(context, quoteId, true, false);
    const prior = await store.benefits.quoteReservation(enterpriseId, quoteId);
    if (!prior || prior.state === "released") return prior;
    if (prior.state === "consumed") benefitConflict("已成交权益须按原订单取消规则处理");
    const now = this.clock();
    if (!["expired", "rejected", "superseded"].includes(quote.state) && now.getTime() < Date.parse(prior.validUntil))
      benefitConflict("未取得报价失效事实，不能释放仍有效的占用");
    return this.releaseExpiredOrRejected(context, prior, now, evidence);
  }
  async expireReservation(context: BenefitsContext, reservationId: string) {
    const prior = await context.store.benefits.reservation(context.enterprise.id, reservationId);
    if (!prior || prior.state !== "reserved") benefitConflict("原券对应占用不存在或已成交");
    if (Date.parse(prior!.validUntil) > this.clock().getTime()) benefitConflict("原报价权益尚未到期");
    return this.releaseExpiredOrRejected(context, prior!, this.clock(), "原报价权益有效期已结束");
  }
  private async releaseExpiredOrRejected(context: BenefitsContext, prior: BenefitReservation, now: Date, evidence: string) {
    if (prior.state !== "reserved") benefitConflict("原权益不是待成交占用");
    for (const original of prior.snapshot.couponSnapshots) {
      const issue = await context.store.benefits.coupon(context.enterprise.id, original.id);
      if (!issue || issue.state !== "reserved" || issue.reservationId !== prior.id) benefitConflict("原券占用不一致");
      const expired = Date.parse(issue!.validUntil) <= now.getTime();
      await context.store.benefits.saveCoupon(CouponIssueSchema.parse({ ...issue!, ...benefitStamp(context, now, issue!), state: expired ? "expired" : "available",
        reservationId: null, budgetAmount: expired ? "0.00" : issue!.budgetAmount, evidence }), issue!.revision);
    }
    const result = BenefitReservationSchema.parse({ ...prior, ...benefitStamp(context, now, prior), state: "released", evidence });
    await context.store.benefits.saveReservation(result, prior.revision); return result;
  }
  async returnForCancellation(store: BenefitsStore, access: BenefitsAccess, enterpriseId: string, reservationId: string, sourceId: string): Promise<BenefitReturn> {
    Id.parse(reservationId); Id.parse(sourceId);
    const context = await this.context(store, access, enterpriseId), reservation = await store.benefits.reservation(enterpriseId, reservationId);
    if (!reservation || reservation.state !== "consumed") benefitConflict("须引用原订单已成交权益");
    await this.quote(context, reservation!.quoteId, true, false);
    const prior = await store.benefits.returns(enterpriseId, reservationId), existing = prior.find(value => value.sourceId === sourceId);
    if (existing) return existing;
    if (!this.sources.cancellation) benefitConflict("尚未接入原订单确认取消或减量事实");
    const cancelled = await this.sources.cancellation!(store, access, enterpriseId, sourceId);
    if (!cancelled || cancelled.tenantId !== access.tenantId || cancelled.enterpriseId !== enterpriseId || cancelled.sourceId !== sourceId
      || cancelled.state !== "confirmed" || cancelled.orderId !== reservation!.orderId || cancelled.customerId !== reservation!.customerId) benefitConflict("取消事实与原成交权益不符");
    if (!cancelled!.lines.length || new Set(cancelled!.lines.map(line => line.lineId)).size !== cancelled!.lines.length) benefitConflict("取消费用行为空或重复");
    const couponTotals = new Map<string, bigint>(), now = this.clock(), returnedAllocations: BenefitReturn["allocations"] = [];
    const lines = cancelled!.lines.map(line => {
      BillingMoney.parse(line.cancelledGross);
      const original = reservation!.snapshot.lines.find(value => value.lineId === line.lineId);
      if (!original) return benefitConflict("取消行未关联原优惠分摊");
      const previousGross = prior.flatMap(value => value.lines).filter(value => value.lineId === line.lineId).reduce((sum, value) => sum + cents(value.cancelledGross), 0n);
      const previousDiscount = prior.flatMap(value => value.lines).filter(value => value.lineId === line.lineId).reduce((sum, value) => sum + cents(value.removedDiscountGross), 0n);
      const cumulative = previousGross + cents(line.cancelledGross), gross = cents(original.original.gross), discount = cents(original.discountGross);
      if (cents(line.cancelledGross) <= 0n || cumulative > gross || gross === 0n) benefitConflict("取消金额超过原行可减量范围");
      const target = cumulative === gross ? discount : discount * cumulative / gross;
      const delta = target - previousDiscount;
      const allocations = reservation!.snapshot.allocations.filter(value => value.lineId === line.lineId);
      let unassigned = target;
      const perCoupon = new Map([...allocations].sort((left, right) => left.couponId.localeCompare(right.couponId, "en")).map(value => {
        const amount = cents(value.gross) < unassigned ? cents(value.gross) : unassigned;
        unassigned -= amount; return [value.couponId, amount] as const;
      }));
      for (const [couponId, cumulativeAmount] of perCoupon) {
        const already = prior.flatMap(value => value.allocations).filter(value => value.couponId === couponId && value.lineId === line.lineId)
          .reduce((sum, value) => sum + cents(value.gross), 0n);
        const amount = cumulativeAmount - already;
        if (amount < 0n) benefitConflict("原优惠累计分摊不一致");
        couponTotals.set(couponId, (couponTotals.get(couponId) ?? 0n) + amount);
        if (amount > 0n) returnedAllocations.push({ couponId, lineId: line.lineId, gross: fromCents(amount) });
      }
      return { lineId: line.lineId, cancelledGross: line.cancelledGross, removedDiscountGross: fromCents(delta), refundBaseGross: fromCents(cents(line.cancelledGross) - delta) };
    });
    const originalGross = cents(reservation!.snapshot.original.gross), cancelledGross = lines.reduce((sum, line) => sum + cents(line.cancelledGross), 0n);
    const restoredCouponIds: string[] = [];
    for (const original of reservation!.snapshot.couponSnapshots) {
      const issue = await store.benefits.coupon(enterpriseId, original.id), removed = couponTotals.get(original.id) ?? 0n;
      if (!issue || issue.state !== "consumed" || issue.reservationId !== reservationId) benefitConflict("原已用券状态不一致，不能重复返还");
      if (removed > cents(issue!.budgetAmount)) benefitConflict("优惠返还超过原券分摊余额");
      const restore = !issue!.returnBlocked && prior.length === 0 && cancelled!.fullyUnconsumed && cancelledGross === originalGross
        && original.rule.cancellationReturn === "full_unconsumed" && now.getTime() < Date.parse(original.validUntil);
      const totalDiscount = reservation!.snapshot.allocations.filter(value => value.couponId === original.id).reduce((sum, value) => sum + cents(value.gross), 0n);
      const previousRemoved = prior.flatMap(value => value.couponAmounts).filter(value => value.couponId === original.id).reduce((sum, value) => sum + cents(value.removedDiscountGross), 0n);
      if (restore) restoredCouponIds.push(issue!.id);
      await store.benefits.saveCoupon(CouponIssueSchema.parse({ ...issue!, ...benefitStamp(context, now, issue!), state: restore ? "available" : "consumed",
        reservationId: restore ? null : reservationId, budgetAmount: restore ? original.budgetAmount : fromCents(totalDiscount - previousRemoved - removed), evidence: cancelled!.evidence }), issue!.revision);
      if (issue!.returnBlocked && issue!.source === "suggestion") {
        const reward = await store.benefits.suggestionReward(enterpriseId, issue!.sourceId, "coupon");
        if (!reward || reward.state !== "revoked" || reward.assetId !== issue!.id) benefitConflict("原奖励撤回依据缺失");
        await store.benefits.saveReward(SuggestionRewardSchema.parse({ ...reward!, ...benefitStamp(context, now, reward!),
          recoverableAmount: fromCents(totalDiscount - previousRemoved - removed) }), reward!.revision);
      }
    }
    const result = BenefitReturnSchema.parse({ ...benefitStamp(context, now), reservationId, orderId: reservation!.orderId, sourceId, lines,
      couponAmounts: [...couponTotals].map(([couponId, amount]) => ({ couponId, removedDiscountGross: fromCents(amount) })), allocations: returnedAllocations, restoredCouponIds, evidence: cancelled!.evidence });
    await store.benefits.saveReturn(result); return result;
  }
}
