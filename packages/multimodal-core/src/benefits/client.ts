/** 客户权益适配只采用当前公开规则和原积分余额；发行预算、核销和规则发布仍由原领域服务负责。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientOperationReference, type ClientOperationResult, type ClientRoute } from "@rental-os/platform-client-contracts";
import { ClaimCoupon, ExchangePoints } from "./contracts";
import { CustomerBenefitsReceiptSchema, CustomerCouponPage, CustomerPointsBalanceSchema } from "./receipts";
import { CustomerBenefitOffer, CustomerBenefitOffers, CustomerBenefitsReceiptLookup } from "./customer-contracts";
import { ClientRecordId, customerPath, financeScope, financeTarget, observedFinance, prepareFinance, readFinance, sameFinanceScope, type FinanceClientRequest } from "../settlements/client-shared";
import { createBenefitsLedgerClientPort } from "./customer-ledger-client";
import { createSuggestionRewardsClientPort } from "./customer-rewards/client";
export { customerSuggestionRewardItems, suggestionRewardDestination } from "./customer-rewards/client";
export const BENEFITS_CLIENT_ROUTE = "finance-benefits";
const Basis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, offer: CustomerBenefitOffer }).strict();
const state: Record<string, string> = { available: "可用", reserved: "报价占用中", consumed: "已使用", expired: "已到期", revoked: "已撤回" };
const discount = (value: z.infer<typeof CustomerBenefitOffer>["discount"]) => value.kind === "fixed" ? `减 ${value.amount} 元` : `优惠比例 ${value.rate}；上限 ${value.maximumAmount} 元`;
export function createBenefitsClientPort(http: FinanceClientRequest) {
  const targetOf = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (reference.routeId !== BENEFITS_CLIENT_ROUTE || !(reference.actionId === "claim-coupon" && target.kind === "coupon-rule"
      || reference.actionId === "exchange-points" && target.kind === "exchange" && target.relatedId)) throw new ClientError("denied"); return target;
  };
  const project = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = targetOf(reference), value = CustomerBenefitsReceiptSchema.parse(raw); sameFinanceScope(value.coupon, target);
    if (value.operationId !== reference.operationKey || value.coupon.ruleId !== target.id) throw new ClientError("unavailable");
    const exchange = value.coupon.pointsExchange;
    if (reference.actionId === "exchange-points") {
      if (!exchange) return { status: "unknown", reference };
      if (exchange.pointsRuleId !== target.relatedId) throw new ClientError("unavailable");
      return { status: "recorded", reference, message: `原兑换已记录，按当次积分规则 v${exchange.ruleVersion} 扣除 ${exchange.pointsSpent} 分。` };
    }
    if (exchange) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: "原领取或积分兑换已记录，请重新读取券及积分的当前状态。" };
  };
  const readBenefitsReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = targetOf(reference), lookup = CustomerBenefitsReceiptLookup.parse(await readFinance(http,
      `${customerPath(target)}/benefits/operations/${reference.operationKey}`, scope, lifetime));
    if (lookup.status === "recorded" && lookup.action !== (reference.actionId === "claim-coupon" ? "claim" : "exchange")) throw new ClientError("unavailable");
    return lookup.status === "recorded" ? project(lookup.receipt, reference) : { status: "unknown", reference };
  };
  const benefits: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), offset = z.number().int().min(0).max(1000000).parse(Number(request.params.offset ?? 0)),
      offerOffset = z.number().int().min(0).max(1000000).parse(Number(request.params.offerOffset ?? 0));
    const coupons = CustomerCouponPage.parse(await readFinance(http, `${customerPath(target)}/benefits/coupons`, scope, lifetime, { offset, limit: 20 }));
    const points = CustomerPointsBalanceSchema.parse(await readFinance(http, `${customerPath(target)}/benefits/points`, scope, lifetime));
    const offers = CustomerBenefitOffers.parse(await readFinance(http, `${customerPath(target)}/benefits/offers`, scope, lifetime, { offset: offerOffset, limit: 20 }));
    sameFinanceScope(offers, target);
    if (points.customerId !== target.customerId || points.userId !== scope.principal.subjectId) throw new ClientError("unavailable");
    for (const coupon of coupons.rows) sameFinanceScope(coupon, target);
    const selected = request.params.ruleId ? offers.rows.find(value => value.ruleId === request.params.ruleId && value.kind === request.params.offerKind
      && value.pointsRuleId === (request.params.pointsRuleId ?? null)) : undefined;
    if (request.params.ruleId && !selected) throw new ClientError("unavailable");
    const params = { ...target, offset: String(offset), offerOffset: String(offerOffset) }, items: ClientItem[] = [
      { id: "points", title: "当前积分", detail: `可用 ${points.available} 分；已消费待追回 ${points.recoverable} 分` },
      ...points.grants.map(grant => ({ id: `grant-${grant.id}`, title: grant.name, detail: `可用 ${grant.available} 分；${grant.validUntil ? `有效至 ${grant.validUntil}` : "按原规则长期有效"}` })),
      ...coupons.rows.map(coupon => ({ id: coupon.id, title: coupon.name, detail: `${discount(coupon.discount)}；门槛 ${coupon.minimumEligibleGross} 元；有效至 ${coupon.validUntil}${coupon.pointsExchange ? `；原兑换扣除 ${coupon.pointsExchange.pointsSpent} 分（积分规则 v${coupon.pointsExchange.ruleVersion}）` : ""}`, status: state[coupon.state] })),
      ...offers.rows.map((offer, index) => ({ id: `offer-${index}`, title: `${offer.kind === "claim" ? "领取" : `兑换（${offer.requiredPoints} 分）`} · ${offer.name}`,
        detail: `${discount(offer.discount)}；门槛 ${offer.minimumEligibleGross} 元；有效至 ${offer.validUntil}；每客户限领 ${offer.perCustomerLimit} 张；${offer.stacking === "exclusive" ? "不可叠加" : "可按规则叠加"}；${offer.routeIds.length ? `适用线路 ${offer.routeIds.length} 条` : "不限线路"}；${offer.chargeDefinitionIds.length ? `适用收费项 ${offer.chargeDefinitionIds.length} 项` : "不限收费项"}`,
        status: offer === selected ? "已选中" : "选择此规则", destination: { routeId: BENEFITS_CLIENT_ROUTE, params: { ...params, ruleId: offer.ruleId, offerKind: offer.kind,
          ...(offer.pointsRuleId ? { pointsRuleId: offer.pointsRuleId } : {}) } } }))];
    if (offset) items.push({ id: "previous-coupons", title: "上一页优惠券", destination: { routeId: BENEFITS_CLIENT_ROUTE, params: { ...params, offset: String(Math.max(0, offset - 20)) } } });
    if (offset + 20 < coupons.total) items.push({ id: "next-coupons", title: "下一页优惠券", destination: { routeId: BENEFITS_CLIENT_ROUTE, params: { ...params, offset: String(offset + 20) } } });
    if (offerOffset) items.push({ id: "previous-offers", title: "上一页领取与兑换", destination: { routeId: BENEFITS_CLIENT_ROUTE, params: { ...params, offerOffset: String(Math.max(0, offerOffset - 20)) } } });
    if (offerOffset + 20 < offers.total) items.push({ id: "next-offers", title: "下一页领取与兑换", destination: { routeId: BENEFITS_CLIENT_ROUTE, params: { ...params, offerOffset: String(offerOffset + 20) } } });
    return { title: "我的优惠与积分", description: "领取或兑换时再次核对当前规则、客户限领和发行预算。", items, emptyText: "暂无券或积分。",
      ...(selected ? { actionBasis: JSON.stringify({ ...target, offer: selected }) } : {}) };
  };
  const prepare = (kind: "claim" | "exchange") => prepareFinance(http, BENEFITS_CLIENT_ROUTE, kind === "claim" ? "claim-coupon" : "exchange-points", (request, _values, operationId) => {
    const target = financeScope(request), basis = observedFinance(request, Basis); sameFinanceScope(basis, target); const offer = basis.offer;
    if (offer.kind !== kind || request.params.offerKind !== kind || offer.ruleId !== request.params.ruleId || offer.pointsRuleId !== (request.params.pointsRuleId ?? null)) throw new ClientError("unavailable");
    return { target: { ...target, kind: kind === "claim" ? "coupon-rule" : "exchange", id: offer.ruleId, ...(offer.pointsRuleId ? { relatedId: offer.pointsRuleId } : {}) },
      path: `/enterprises/${target.enterpriseId}/benefits/${kind}`,
      body: kind === "claim" ? ClaimCoupon.parse({ operationId, customerId: target.customerId, ruleId: offer.ruleId })
        : ExchangePoints.parse({ operationId, customerId: target.customerId, couponRuleId: offer.ruleId, pointsRuleId: offer.pointsRuleId }) };
  }, project, readBenefitsReceipt);
  const ledger = createBenefitsLedgerClientPort(http), rewards = createSuggestionRewardsClientPort(http);
  return { benefits, benefitsWithLedger: ledger.withLedgerEntry(benefits), pointsLedger: ledger.pointsLedger, suggestionRewards: rewards.suggestionRewards,
    readBenefitsReceipt, prepareCouponClaim: prepare("claim"), preparePointsExchange: prepare("exchange") };
}
