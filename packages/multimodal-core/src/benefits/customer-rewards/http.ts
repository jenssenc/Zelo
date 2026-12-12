/** 只读本人建议的实发奖励；同时消费当前客服与权益权威，由中心统一HTTP/Nest登记。 */
import { CustomerSuggestionRewards, CustomerSuggestionRewardScope } from "./contracts";
export const MULTIMODAL_CUSTOMER_SUGGESTION_REWARD_HTTP = {
  selfSuggestionRewards: { purpose: "business", startsNewBusiness: false, audience: "client", method: "GET",
    path: "enterprises/:enterpriseId/customers/:customerId/benefits/suggestions/:suggestionId/rewards", permission: "benefits:self",
    summary: "读取本人建议的实际券积分奖励及撤回结果", params: CustomerSuggestionRewardScope, response: CustomerSuggestionRewards }
} as const;
