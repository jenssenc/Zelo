/** 客户分票关系只读页由正式Client宿主渲染；不提供财务审批、税务执行或另一请求通道。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeRoute, financeText } from "./shared";

export function invoiceRequestSplitClientRoutes(family: ClientRoute["load"]): ClientContribution["routes"] {
  return [financeRoute("finance-invoice-split", financeText("原申请与分票子申请", "Original request and split requests"), family)];
}
