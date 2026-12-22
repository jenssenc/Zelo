/** 新货主官网的正式客户端装配。身份/准入由真实client权威注入；不提供operator或恒真后备。 */
import { createClientRuntime, createClientView, type ClientAccessPort, type ClientContribution,
  type ClientOperationStore, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import { CustomerWebsite } from "@rental-os/platform-client-web/customer";
import type { ClientShellProps } from "@rental-os/platform-client-web/customer";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createQuoteNegotiationClientPort } from "@rental-os/multimodal-core/client-quote-negotiation";
import { customerOrderItems } from "@rental-os/multimodal-core/client-customer";
import { createCustomerOrderFlowPorts, withCustomerOrderFlowResults } from "./transport/customer-order-flow";
import { createCustomerWaybillTrackingPort, customerWaybillTrackingDestination } from "./transport/waybill-tracking";
import { transportTrackingClientRoutes } from "./transport/tracking";
import { transportClientRoutes, TRANSPORT_CLIENT_ROUTES } from "./transport";
import { createCustomerDeliveryProgressPort } from "./transport/delivery-progress";
import { withCustomerDeliveryActualField } from "./transport/delivery-actual-field";
import { bookingClientRoutes } from "./transport/bookings";
import { createCustomerAftercareClientPort, withCustomerAftercareResults } from "./transport/customer-aftercare";
import { exceptionsClientRoutes } from "./transport/exceptions";
import { deliveryReceiptFileDestination } from "./transport/receipt-file";
import { createMultimodalFinanceRoutes } from "./finance/contribution";
import { refundApplicationsClientRoutes } from "./finance/refund-applications";
import { prepaidBalancesClientRoutes } from "./finance/prepaid-balances";
import { benefitReturnClientRoutes } from "./finance/benefit-returns";
import { statementDisputeClientRoutes } from "./finance/statement-disputes";
import { createStatementDisputeClientPort } from "@rental-os/multimodal-core/client-statement-disputes";
import { createInvoiceRequestSplitClientPort } from "@rental-os/multimodal-core/client-invoice-splits";
import { invoiceRequestSplitClientRoutes } from "./finance/invoice-splits";
import { createCustomerBusinessPorts, namespaceMultimodalWebsite, type InvoiceClientFiles } from "./client-business";
import { ATTACHMENT_CLIENT_ROUTES, attachmentClientRoutes } from "./attachments/routes";
import { createCustomerAttachmentSlots } from "./attachments/assembly";
import type { CustomerAttachmentServices } from "./attachments/runtime";
import { createPortalClientPort } from "@rental-os/multimodal-core/client-portal";
import { createCustomerCommunicationClientRoutes, type CustomerSupportNavigation } from "@rental-os/multimodal-core/client-communications";
import { suggestionRewardDestination } from "@rental-os/multimodal-core/client-benefits";
import { createCustomerMessagesConsumer } from "./messages/customer";
import { createMessagesPublishingContribution } from "./messages";
import { createCustomerEventWorkItemsSlots } from "./messages/work-items";
import { withCustomerInvoiceProgressSlots } from "./messages/invoice-submission-result";
import { withCustomerStatementPaymentSlots } from "./messages/statement-payments";
import { withCustomerTransferProgressSlots } from "./messages/customer-transfer-progress";
import { withCustomerInvoiceColourLinks } from "./messages/invoice-colour-links";
import { withCustomerOrderTransportProgress } from "./transport/order-progress";
import { CustomerTaskContext, withCustomerTransportTaskPanel } from "./transport/task-panel";
import type { CustomerTransportTaskFlow } from "./transport/task-flow";
import { portalClientRoutes } from "./portal/client";
import { MultimodalDualZoneWebsite } from "./portal/dual-zone";
import { useWebsiteChannel } from "./portal/channel";
import { quoteNegotiationClientRoute, withQuoteNegotiationEntry } from "./quote-negotiation";
import { createCustomerProfileContribution } from "./profile";
import "@rental-os/platform-client-web/styles.css";
/** HTTP由真实宿主按会话及Core范围提供，客户端只消费已登记的订单动作。 */
export function createMultimodalCustomerContribution(http: OrdersClientRequest, session: ClientSessionPort, files?: InvoiceClientFiles, attachments?: CustomerAttachmentServices): ClientContribution {
  const business = createCustomerBusinessPorts(http, files), { orders, bookings } = createCustomerOrderFlowPorts(http, { orderItems: customerOrderItems }), invoiceSplits = createInvoiceRequestSplitClientPort(http);
  const financeRoutes = [...createMultimodalFinanceRoutes({ ...business.settlements, ...business.benefits }, { ...business.invoices, request: invoiceSplits.withRequestSplitEntry(business.invoices.request) }),
    ...invoiceRequestSplitClientRoutes(invoiceSplits.family),
    ...refundApplicationsClientRoutes(business.refundApplications), ...prepaidBalancesClientRoutes(business.prepaidBalances),
    ...statementDisputeClientRoutes(createStatementDisputeClientPort(http)), ...benefitReturnClientRoutes(business.benefitReturns.benefitReturns)]
    .map(route => files || route.id !== "finance-invoice" ? route : { ...route, actions: [] });
  const supportNavigation: CustomerSupportNavigation = {
    suggestionRewardDestination,
    statementDestination: ({ enterpriseId, customerId, id }) => ({ routeId: "finance-statement", params: { enterpriseId, customerId, id } })
  };
  if (attachments) supportNavigation.supportAttachmentDestination = ({ caseId, fileId }) => {
    const params: Record<string, string> = fileId
      ? { attachmentScene: "support_case", attachmentTargetId: caseId, fileId }
      : { attachmentScene: "support_case", attachmentTargetId: caseId };
    return { routeId: fileId ? ATTACHMENT_CLIENT_ROUTES.file : ATTACHMENT_CLIENT_ROUTES.list, params };
  };
  return { coreId: "multimodal", version: "0.1.0", audience: "client", routes: [
    ...createCustomerMessagesConsumer(createCustomerCommunicationClientRoutes(http, supportNavigation), session).contribution.routes,
    ...createMessagesPublishingContribution(http).routes,
    ...portalClientRoutes(createPortalClientPort(http)),
    ...createCustomerProfileContribution(http, session).routes,
    ...(attachments ? attachmentClientRoutes(attachments, attachments.bridge) : []),
    ...transportClientRoutes({ ...orders, quote: withQuoteNegotiationEntry(orders.quote) }), quoteNegotiationClientRoute(createQuoteNegotiationClientPort(http)),
    ...transportTrackingClientRoutes(createCustomerWaybillTrackingPort(http)), ...bookingClientRoutes(bookings),
    ...exceptionsClientRoutes(createCustomerDeliveryProgressPort(http, createCustomerAftercareClientPort, TRANSPORT_CLIENT_ROUTES.order,
      attachments ? { deliveryReceiptFileDestination } : {})), business.financeHub, ...financeRoutes
  ] };
}
export function createMultimodalWebsite(input: {
  tenantCode?: string;
  session: ClientSessionPort; access: ClientAccessPort; operations: ClientOperationStore;
  contribution: ClientContribution;
  attachments?: CustomerAttachmentServices;
  messageWorkItems?: OrdersClientRequest;
  transportTasks?: CustomerTransportTaskFlow;
  projectTransportTasks?: CustomerTransportTaskFlow;
  projectExplanationTasks?: CustomerTransportTaskFlow;
}) {
  if (input.contribution.coreId !== "multimodal" || input.contribution.audience !== "client")
    throw new Error("多式联运官网只接受本Core的正式货主贡献");
  const registered = namespaceMultimodalWebsite(input.contribution, input.access, input.operations);
  const runtime = createClientRuntime({ surface: "customer-web", session: input.session, access: registered.access,
    contributions: [registered.contribution] });
  const view = createClientView(runtime, registered.operations);
  const attachmentSlots: Pick<ClientShellProps, "renderActionField" | "renderPageSupplement"> = input.attachments ? createCustomerAttachmentSlots(input.attachments) : {};
  const messageSlots: Pick<ClientShellProps, "renderPageSupplement"> = input.messageWorkItems ? createCustomerEventWorkItemsSlots(input.messageWorkItems) : {};
  let renderPageSupplement: NonNullable<ClientShellProps["renderPageSupplement"]> = context =>
    messageSlots.renderPageSupplement?.(context) ?? attachmentSlots.renderPageSupplement?.(context);
  if (input.messageWorkItems) {
    renderPageSupplement = withCustomerOrderFlowResults(input.messageWorkItems, renderPageSupplement);
    renderPageSupplement = withCustomerInvoiceProgressSlots(input.messageWorkItems, renderPageSupplement);
    renderPageSupplement = withCustomerStatementPaymentSlots(input.messageWorkItems, renderPageSupplement);
    renderPageSupplement = withCustomerTransferProgressSlots(input.messageWorkItems, renderPageSupplement);
    renderPageSupplement = withCustomerInvoiceColourLinks(input.messageWorkItems, renderPageSupplement);
    renderPageSupplement = withCustomerOrderTransportProgress(input.messageWorkItems, renderPageSupplement, customerWaybillTrackingDestination);
    renderPageSupplement = withCustomerAftercareResults(input.messageWorkItems, renderPageSupplement);
  }
  if (input.transportTasks) renderPageSupplement = withCustomerTransportTaskPanel(input.transportTasks, renderPageSupplement, input.projectTransportTasks, input.projectExplanationTasks);
  const slots: Pick<ClientShellProps, "renderActionField" | "renderPageSupplement"> = { ...attachmentSlots,
    renderActionField: withCustomerDeliveryActualField(attachmentSlots.renderActionField), renderPageSupplement };
  const ClientCenter = () => {
    const channel = useWebsiteChannel();
    return <CustomerWebsite view={view} brand={{ name: channel.brandName + " · 货主中心" }} initialLocale="zh-CN" {...slots} />;
  };
  const applicantTransport = input.messageWorkItems ? { http: input.messageWorkItems, session: input.session } : undefined;
  const Website = () => (
    <CustomerTaskContext.Provider value={input.transportTasks}>
    <MultimodalDualZoneWebsite
      tenantCode={input.tenantCode}
      applicantTransport={applicantTransport}
      view={view}
      registeredClientRoutes={registered.contribution.routes}
      renderClientCenter={() => <ClientCenter />}
      clientSlots={slots}
    />
    </CustomerTaskContext.Provider>
  );
  return { Website, ClientCenter, view, dispose: () => { view.dispose(); runtime.dispose(); } };
}
