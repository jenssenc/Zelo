/** 货主业务适配共享同一正式会话请求；原文件能力缺失时明确不可用，不伪造下载完成。 */
import { ClientError } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort } from "@rental-os/multimodal-core/client-settlements";
import { createRefundApplicationsClientPort } from "@rental-os/multimodal-core/client-refund-applications";
import { createPrepaidBalancesClientPort } from "@rental-os/multimodal-core/client-prepaid-balances";
import { createBenefitsClientPort } from "@rental-os/multimodal-core/client-benefits";
import { createCustomerBenefitReturnClientPort } from "@rental-os/multimodal-core/client-benefit-returns";
import { createInvoicesClientPort, type InvoiceClientFiles } from "@rental-os/multimodal-core/client-invoices";
import { createCustomerFinanceHub } from "@rental-os/multimodal-core/client-customer";
export type { InvoiceClientFiles } from "@rental-os/multimodal-core/client-invoices";

export function createCustomerBusinessPorts(http: OrdersClientRequest, files?: InvoiceClientFiles) {
  const invoices = createInvoicesClientPort(http, files ?? { async prepare() { throw new ClientError("unavailable"); } });
  return { settlements: createSettlementsClientPort(http), refundApplications: createRefundApplicationsClientPort(http), prepaidBalances: createPrepaidBalancesClientPort(http),
    benefits: createBenefitsClientPort(http), benefitReturns: createCustomerBenefitReturnClientPort(http), invoices, financeHub: createCustomerFinanceHub(http) };
}
export { namespaceMultimodalWebsite } from "./route-registration";
