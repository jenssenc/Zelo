/** 客户建议奖励入口只读取原结果；审核和实发分开显示，缺原资产不显示为零或成功。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import { customerPath, readFinance, sameFinanceScope, type FinanceClientRequest } from "../../settlements/client-shared";
import { CustomerSuggestionRewards, CustomerSuggestionRewardScope } from "./contracts";
export const CUSTOMER_SUGGESTION_REWARDS_ROUTE = "finance-suggestion-rewards";
const rewardState = { awarded: "已登记实发", revoked: "奖励已撤回" };
const couponState = { available: "待使用", reserved: "原报价占用中", consumed: "已使用", expired: "已登记到期", revoked: "已撤回" };
export function suggestionRewardDestination(input: CustomerSuggestionRewardScope) {
  return { routeId: CUSTOMER_SUGGESTION_REWARDS_ROUTE, params: CustomerSuggestionRewardScope.parse(input) };
}
/** 原客服页面接入同一投影时可直接使用，不复制奖励判断或把采纳当发放。 */
export function customerSuggestionRewardItems(value: CustomerSuggestionRewards): ClientItem[] {
  const items: ClientItem[] = [{ id: "reward-issuer", title: "奖励承担企业", detail: value.enterpriseName },
    { id: "suggestion-decision", title: "当前建议审核", detail: ({ pending: "待审核", approved: "已采纳", revoked: "采纳已撤回" })[value.suggestion.decision],
      status: `版本 ${value.suggestion.revision}；来源更新 ${value.suggestion.sourceUpdatedAt}` }];
  const coupon = value.coupon, points = value.points;
  if (!coupon.reward) items.push({ id: "coupon-reward", title: "优惠券奖励", detail: "未查到本企业对该建议的实发券记录。" });
  else {
    items.push({ id: "coupon-reward", title: "优惠券奖励", status: rewardState[coupon.reward.state],
      detail: `实发登记 ${coupon.reward.issuedAt}；奖励版本 ${coupon.reward.revision}，来源更新 ${coupon.reward.sourceUpdatedAt}；已消费待追回 ${coupon.reward.recoverableAmount} 元。` });
    const asset = coupon.asset;
    items.push(!asset ? { id: "coupon-asset", title: "原奖励券", detail: "原券资料缺失，当前券额和状态尚待核实。" }
      : { id: "coupon-asset", title: `${asset.rule.name} v${asset.rule.version}`, status: asset.expiryAwaitingRecord ? "已到期，原到期记录待登记" : couponState[asset.state],
        detail: `${asset.discount.kind === "fixed" ? `定额 ${asset.discount.amount} 元` : `抵扣比例 ${asset.discount.rate}；最高抵扣 ${asset.discount.maximumAmount} 元`}；门槛 ${asset.minimumEligibleGross} 元；有效至 ${asset.validUntil}；券版本 ${asset.revision}，来源更新 ${asset.sourceUpdatedAt}${asset.returnBlocked ? "；已按原奖励禁止返还" : ""}。` });
  }
  if (!points.reward) items.push({ id: "points-reward", title: "积分奖励", detail: "未查到本企业对该建议的实发积分记录。" });
  else {
    items.push({ id: "points-reward", title: "积分奖励", status: rewardState[points.reward.state],
      detail: `实发登记 ${points.reward.issuedAt}；奖励版本 ${points.reward.revision}，来源更新 ${points.reward.sourceUpdatedAt}；已消费待追回 ${points.reward.recoverablePoints} 分。` });
    const asset = points.asset;
    items.push(!asset ? { id: "points-asset", title: "原积分批次", detail: "原积分批次缺失，实发数量和当前余额尚待核实。" }
      : { id: "points-asset", title: `${asset.rule.name} v${asset.rule.version}`, status: asset.expiryAwaitingRecord ? "已到期，原到期流水待登记" : ({ active: "有效批次", expired: "已登记到期", revoked: "已撤回" })[asset.state],
        detail: `实发 ${asset.granted} 分；当前可用 ${asset.usablePoints} 分；已使用 ${asset.spent} 分，已到期 ${asset.expired} 分，已撤回 ${asset.revoked} 分；批次版本 ${asset.revision}，来源更新 ${asset.sourceUpdatedAt}。` });
  }
  if (!value.complete) items.push({ id: "reward-incomplete", title: "奖励资料待核实", detail: "已保留原实发记录；缺失的原资产资料不能推断为零或重新发放。" });
  return items;
}
export function createSuggestionRewardsClientPort(http: FinanceClientRequest) {
  const suggestionRewards: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = CustomerSuggestionRewardScope.parse({ enterpriseId: request.params.enterpriseId, customerId: request.params.customerId,
      suggestionId: request.params.suggestionId });
    const value = CustomerSuggestionRewards.parse(await readFinance(http, `${customerPath(target)}/benefits/suggestions/${target.suggestionId}/rewards`, scope, lifetime));
    sameFinanceScope(value, target);
    if (value.userId !== scope.principal.subjectId || value.suggestion.id !== target.suggestionId) throw new ClientError("unavailable");
    const params = { enterpriseId: target.enterpriseId, customerId: target.customerId };
    return { title: "建议奖励结果", description: "建议审核、实际发放和撤回分别记录；积分与企业券不兑换现金。",
      items: [...customerSuggestionRewardItems(value), { id: "benefits", title: "查看我的优惠与积分", destination: { routeId: "finance-benefits", params } }],
      emptyText: "当前建议奖励不可读。" };
  };
  return { suggestionRewards };
}
