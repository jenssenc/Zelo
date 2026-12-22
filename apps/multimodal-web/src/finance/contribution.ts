/** 财务路由的集中装配口；原请求、文件下载与鉴权由宿主提供，不创建网络或会话。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeClientRoutes, type MultimodalFinanceClientPort } from "./index";
import { invoiceClientRoutes, type MultimodalInvoiceClientPort } from "./invoices";
import { pointsLedgerClientRoutes } from "./points-ledger";
import { suggestionRewardClientRoutes } from "./suggestion-rewards";
export interface BenefitCustomerReadClientPort {
  pointsLedger: ClientRoute["load"];
  suggestionRewards: ClientRoute["load"];
  benefitsWithLedger: ClientRoute["load"];
}
export function createMultimodalFinanceRoutes(finance: MultimodalFinanceClientPort & Partial<BenefitCustomerReadClientPort>, invoices: MultimodalInvoiceClientPort): ClientContribution["routes"] {
  // 原调用方未提供流水读取器时保留原权益页；入口链接只能与对应已登记页同时成立。
  const selected = finance.pointsLedger && finance.benefitsWithLedger ? { ...finance, benefits: finance.benefitsWithLedger } : finance;
  return [...financeClientRoutes(selected), ...invoiceClientRoutes(invoices),
    ...(finance.pointsLedger ? pointsLedgerClientRoutes(finance.pointsLedger) : []),
    ...(finance.suggestionRewards ? suggestionRewardClientRoutes(finance.suggestionRewards) : [])];
}
