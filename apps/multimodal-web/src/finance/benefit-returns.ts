/** 原客户页面展示获权合同的历史优惠及取消返还，不提供资金或权益写动作。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeRoute, financeText } from "./shared";
export function benefitReturnClientRoutes(load: ClientRoute["load"]): ClientContribution["routes"] {
  return [financeRoute("finance-benefit-returns", financeText("原优惠与取消返还", "Original benefits and cancellation returns"), load)];
}
