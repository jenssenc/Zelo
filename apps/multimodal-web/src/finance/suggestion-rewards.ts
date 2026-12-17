/** 建议奖励使用原客户页面与寿命；本贡献没有发奖、撤回或资金写动作。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeRoute, financeText } from "./shared";
export function suggestionRewardClientRoutes(load: ClientRoute["load"]): ClientContribution["routes"] {
  return [financeRoute("finance-suggestion-rewards", financeText("建议奖励结果", "Suggestion rewards"), load)];
}
