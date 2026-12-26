/** 货主业务适配共享同一正式会话请求；原文件能力缺失时明确不可用，不伪造下载完成。 */
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createSettlementsClientPort } from "@rental-os/multimodal-core/client-settlements";
import { createRefundApplicationsClientPort } from "@rental-os/multimodal-core/client-refund-applications";
import { createPrepaidBalancesClientPort } from "@rental-os/multimodal-core/client-prepaid-balances";
import { createBenefitsClientPort } from "@rental-os/multimodal-core/client-benefits";
import { createCustomerBenefitReturnClientPort } from "@rental-os/multimodal-core/client-benefit-returns";
import { createInvoicesClientPort, type InvoiceClientFiles } from "@rental-os/multimodal-core/client-invoices";
import { createCustomerFinanceHub, customerContainerUsageClientRoutes, deliveredUnpackingClientRoutes } from "@rental-os/multimodal-core/client-customer";
import { createCustomerEvaluationClientPort, CUSTOMER_EVALUATION_ROUTES } from "@rental-os/multimodal-core/client-service-evaluations";
import { EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import { TRANSPORT_CLIENT_ROUTES } from "./transport";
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

// 原历史页即使没有评价也会提供办理入口。回链只取同次已核权的交付定位，目标页再按当前身份读取。
function withEvaluationSource(route: ClientRoute): ClientRoute {
  if (route.id !== CUSTOMER_EVALUATION_ROUTES.history) return route;
  return { ...route, async load(request, scope, life) {
    const page = await route.load(request, scope, life);
    life.assertCurrent();
    const source = page.items.find(item => item.destination?.routeId === CUSTOMER_EVALUATION_ROUTES.create)?.destination?.params;
    if (!source?.deliveryId || !source.orderId || (source.kind !== "service" && source.kind !== "transport")) return page;
    const links: ClientItem[] = [source.kind === "service"
      ? { id: "original-delivery", title: "查看原服务回执", destination: { routeId: TRANSPORT_CLIENT_ROUTES.delivery, params: { id: source.deliveryId } } }
      : { id: "original-delivery", title: "查看原交付批次与签收", destination: { routeId: EXCEPTIONS_CLIENT_ROUTES.record, params: { kind: "delivery", id: source.deliveryId } } },
      { id: "original-order", title: "查看原合同", destination: { routeId: TRANSPORT_CLIENT_ROUTES.order, params: { id: source.orderId } } }];
    const empty = !page.items.some(item => item.destination?.routeId === CUSTOMER_EVALUATION_ROUTES.record);
    const notice = empty ? [{ id: "no-evaluations", title: request.params.offset && request.params.offset !== "0" ? "当前页没有评价记录" : page.emptyText }] : [];
    return { ...page, items: [...notice, ...page.items, ...links] };
  } };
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
    ...createCustomerEvaluationClientPort(http).routes.map(withEvaluationSource),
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
