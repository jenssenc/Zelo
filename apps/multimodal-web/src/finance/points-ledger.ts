/** 原客户组件承载本人积分流水；没有经营写动作、余额计算或独立网络。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeRoute, financeText } from "./shared";
export function pointsLedgerClientRoutes(load: ClientRoute["load"]): ClientContribution["routes"] {
  return [financeRoute("finance-points-ledger", financeText("我的积分流水", "My points history"), load)];
}
