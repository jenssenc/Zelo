/** 新货主官网的正式客户端装配。身份/准入由真实client权威注入；不提供operator或恒真后备。 */
import { createClientRuntime, createClientView, type ClientAccessPort, type ClientContribution,
  type ClientOperationStore, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { CustomerWebsite } from "@rental-os/platform-client-web/customer";
import { createOrdersClientPort, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createBookingsClientPort } from "@rental-os/multimodal-core/client-bookings";
import { createTransportTrackingClientPort } from "@rental-os/multimodal-core/client-tracking";
import { transportTrackingClientRoutes, orderWithTracking } from "./transport/tracking";
import { transportClientRoutes } from "./transport";
import { bookingClientRoutes } from "./transport/bookings";
import { createMultimodalFinanceRoutes } from "./finance/contribution";
import { createCustomerBusinessPorts, type InvoiceClientFiles } from "./client-business";
import { createPortalClientPort } from "@rental-os/multimodal-core/client-portal";
import { createCustomerCommunicationClientRoutes } from "@rental-os/multimodal-core/client-communications";
import { createCustomerMessagesConsumer } from "./messages/customer";
import { createMessagesPublishingContribution } from "./messages";
import { portalClientRoutes } from "./portal/client";
import { createCustomerProfileContribution } from "./profile";
import "@rental-os/platform-client-web/styles.css";
/** HTTP由真实宿主按会话及Core范围提供，客户端只消费已登记的订单动作。 */
export function createMultimodalCustomerContribution(http: OrdersClientRequest, session: ClientSessionPort, files?: InvoiceClientFiles): ClientContribution {
  const business = createCustomerBusinessPorts(http, files), orders = createOrdersClientPort(http);
  const financeRoutes = createMultimodalFinanceRoutes({ ...business.settlements, ...business.benefits }, business.invoices)
    .map(route => files || route.id !== "finance-invoice" ? route : { ...route, actions: [] });
  return { coreId: "multimodal", version: "0.1.0", audience: "client", routes: [
    ...createCustomerMessagesConsumer(createCustomerCommunicationClientRoutes(http), session).contribution.routes,
    ...createMessagesPublishingContribution(http).routes,
    ...portalClientRoutes(createPortalClientPort(http)),
    ...createCustomerProfileContribution(http, session).routes,
    ...transportClientRoutes({ ...orders, order: orderWithTracking(orders.order) }), ...transportTrackingClientRoutes(createTransportTrackingClientPort(http)), ...bookingClientRoutes(createBookingsClientPort(http)), business.financeHub, ...financeRoutes
  ] };
}
export function createMultimodalWebsite(input: {
  session: ClientSessionPort; access: ClientAccessPort; operations: ClientOperationStore;
  contribution: ClientContribution;
}) {
  if (input.contribution.coreId !== "multimodal" || input.contribution.audience !== "client")
    throw new Error("多式联运官网只接受本Core的正式货主贡献");
  const runtime = createClientRuntime({ surface: "customer-web", session: input.session, access: input.access,
    contributions: [input.contribution] });
  const view = createClientView(runtime, input.operations);
  const Website = () => <CustomerWebsite view={view} brand={{ name: "多式联运 · 货主中心" }} initialLocale="zh-CN" />;
  return { Website, view, dispose: () => { view.dispose(); runtime.dispose(); } };
}
