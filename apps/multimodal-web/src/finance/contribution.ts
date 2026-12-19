/** 财务路由的集中装配口；原请求、文件下载与鉴权由宿主提供，不创建网络或会话。 */
import type { ClientContribution } from "@rental-os/platform-client-contracts";
import { financeClientRoutes, type MultimodalFinanceClientPort } from "./index";
import { invoiceClientRoutes, type MultimodalInvoiceClientPort } from "./invoices";
export function createMultimodalFinanceRoutes(finance: MultimodalFinanceClientPort, invoices: MultimodalInvoiceClientPort): ClientContribution["routes"] {
  return [...financeClientRoutes(finance), ...invoiceClientRoutes(invoices)];
}
