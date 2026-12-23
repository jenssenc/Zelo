/** 货主业务适配共享同一正式会话请求；原文件能力缺失时明确不可用，不伪造下载完成。 */
import { ClientError, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort } from "@rental-os/multimodal-core/client-settlements";
import { createRefundApplicationsClientPort } from "@rental-os/multimodal-core/client-refund-applications";
import { createPrepaidBalancesClientPort } from "@rental-os/multimodal-core/client-prepaid-balances";
import { createBenefitsClientPort } from "@rental-os/multimodal-core/client-benefits";
import { createCustomerBenefitReturnClientPort } from "@rental-os/multimodal-core/client-benefit-returns";
import { createInvoicesClientPort, type InvoiceClientFiles } from "@rental-os/multimodal-core/client-invoices";
import { createCustomerFinanceHub, customerContainerUsageClientRoutes, deliveredUnpackingClientRoutes } from "@rental-os/multimodal-core/client-customer";
import { createCustomerEvaluationClientPort } from "@rental-os/multimodal-core/client-service-evaluations";
import { createMultimodalFinanceRoutes } from "./finance/contribution";
import { refundApplicationsClientRoutes } from "./finance/refund-applications";
import { prepaidBalancesClientRoutes } from "./finance/prepaid-balances";
import { benefitReturnClientRoutes } from "./finance/benefit-returns";
import { statementDisputeClientRoutes } from "./finance/statement-disputes";
import { createStatementDisputeClientPort } from "@rental-os/multimodal-core/client-statement-disputes";
import { createInvoiceRequestSplitClientPort } from "@rental-os/multimodal-core/client-invoice-splits";
import { invoiceRequestSplitClientRoutes } from "./finance/invoice-splits";
export type { InvoiceClientFiles } from "@rental-os/multimodal-core/client-invoices";

export function createCustomerBusinessPorts(http: OrdersClientRequest, files?: InvoiceClientFiles) {
  const invoices = createInvoicesClientPort(http, files ?? { async prepare() { throw new ClientError("unavailable"); } });
  return { settlements: createSettlementsClientPort(http), refundApplications: createRefundApplicationsClientPort(http), prepaidBalances: createPrepaidBalancesClientPort(http),
    benefits: createBenefitsClientPort(http), benefitReturns: createCustomerBenefitReturnClientPort(http), invoices, financeHub: createCustomerFinanceHub(http) };
}

/** 货主页面和准入共用同一组读取、动作和原号回查，缺少下载能力时同时收起入口与授权。 */
export function createCustomerBusinessRoutes(http: OrdersClientRequest, files?: InvoiceClientFiles): ClientRoute[] {
  const business = createCustomerBusinessPorts(http, files);
  const splits = createInvoiceRequestSplitClientPort(http);
  const invoices = { ...business.invoices, request: splits.withRequestSplitEntry(business.invoices.request) };
  const finance = createMultimodalFinanceRoutes({ ...business.settlements, ...business.benefits }, invoices);
  return [
    ...customerContainerUsageClientRoutes(http),
    ...deliveredUnpackingClientRoutes(http),
    ...createCustomerEvaluationClientPort(http).routes,
    business.financeHub,
    ...finance.map(route => files || route.id !== "finance-invoice" ? route : { ...route, actions: [] }),
    ...invoiceRequestSplitClientRoutes(splits.family),
    ...refundApplicationsClientRoutes(business.refundApplications),
    ...prepaidBalancesClientRoutes(business.prepaidBalances),
    ...statementDisputeClientRoutes(createStatementDisputeClientPort(http)),
    ...benefitReturnClientRoutes(business.benefitReturns.benefitReturns)
  ];
}
export { namespaceMultimodalWebsite } from "./route-registration";
