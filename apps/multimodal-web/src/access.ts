/** 货主页面准入消费同一Core的本人读取器；不根据菜单、角色名或本机缓存授予业务权限。
 * 新草稿也先读原本人需求入口，恢复只读原操作。业务状态及提交点仍由原服务复核。 */
import { ClientError, type ClientAccessPort, type ClientRoute, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createQuoteNegotiationClientPort, QUOTE_NEGOTIATION_ROUTE, REQUEST_QUOTE_NEGOTIATION_ACTION } from "@rental-os/multimodal-core/client-quote-negotiation";
import { CUSTOMER_PROJECT_TRACKING_ROUTE } from "@rental-os/multimodal-core/client-tracking";
import { createCustomerWaybillTrackingPort } from "./transport/waybill-tracking";
import { createCustomerOrderFlowPorts } from "./transport/customer-order-flow";
import { createCustomerAftercareClientPort } from "./transport/customer-aftercare";
import { bookingWithCurrentActions } from "./transport/booking-continuation";
import { exceptionsClientRoutes } from "./transport/exceptions";
import { deliveryReceiptFileDestination } from "./transport/receipt-file";
import { createCustomerBusinessPorts, type InvoiceClientFiles } from "./client-business";
import { createCustomerCommunicationClientRoutes } from "@rental-os/multimodal-core/client-communications";
import { suggestionRewardDestination } from "@rental-os/multimodal-core/client-benefits";
import { createCustomerMessagesConsumer } from "./messages/customer";
import { createMessagesPublishingAccess, createMessagesPublishingContribution } from "./messages";
import { createPortalClientPort } from "@rental-os/multimodal-core/client-portal";
import { portalClientRoutes } from "./portal/client";
import { createCustomerProfileAccess, createCustomerProfileContribution } from "./profile";
import { createMultimodalFinanceRoutes } from "./finance/contribution";
import { refundApplicationsClientRoutes } from "./finance/refund-applications";
import { prepaidBalancesClientRoutes } from "./finance/prepaid-balances";
import { benefitReturnClientRoutes } from "./finance/benefit-returns";
import { createStatementDisputeClientPort } from "@rental-os/multimodal-core/client-statement-disputes";
import { statementDisputeClientRoutes } from "./finance/statement-disputes";
import { createCustomerAttachmentAccess } from "./attachments/access";
import type { CustomerAttachmentServices } from "./attachments/runtime";

export function createMultimodalClientAccess(http: OrdersClientRequest, session: ClientSessionPort, files?: InvoiceClientFiles,
  attachments?: CustomerAttachmentServices): ClientAccessPort {
  const customerMessages = createCustomerMessagesConsumer(createCustomerCommunicationClientRoutes(http, { suggestionRewardDestination }), session),
    customerMessageRoutes = new Set(customerMessages.contribution.routes.map(route => route.id));
  const profile = createCustomerProfileAccess(http, session), profileRoutes = new Set(createCustomerProfileContribution(http, session).routes.map(route => route.id));
  const { orders, bookings } = createCustomerOrderFlowPorts(http);
  const tracking = createCustomerWaybillTrackingPort(http);
  const negotiation = createQuoteNegotiationClientPort(http);
  const { settlements, refundApplications, prepaidBalances, benefits, benefitReturns, invoices, financeHub } = createCustomerBusinessPorts(http, files);
  type Policy = { read: ClientRoute["load"]; actions: readonly string[]; receipt: typeof orders.readReceipt };
  const order = (read: Policy["read"], actions: string[] = []): Policy => ({ read, actions, receipt: orders.readReceipt });
  const booking = (read: Policy["read"], actions: string[] = []): Policy => ({ read, actions, receipt: bookings.readReceipt });
  const policies: Readonly<Record<string, Policy>> = {
    "transport-tracking": order(tracking.tracking),
    [CUSTOMER_PROJECT_TRACKING_ROUTE]: order(tracking.projectTracking),
    "customer-finance": order(financeHub.load),
    "finance-business": { read: settlements.business, actions: [], receipt: settlements.readSettlementReceipt },
    "finance-statement": { read: settlements.statement, actions: ["confirm-statement", "dispute-statement"], receipt: settlements.readSettlementReceipt },
    "finance-movement": { read: settlements.movement, actions: [], receipt: settlements.readSettlementReceipt },
    "finance-transfer": { read: settlements.transfer, actions: ["submit-transfer"], receipt: settlements.readSettlementReceipt },
    "finance-refund-draft": { read: settlements.refund, actions: ["create-refund-draft"], receipt: settlements.readSettlementReceipt },
    "finance-benefits": { read: benefits.benefits, actions: ["claim-coupon", "exchange-points"], receipt: benefits.readBenefitsReceipt },
    "finance-invoices": { read: invoices.business, actions: [], receipt: invoices.readReceipt },
    "finance-invoice": { read: invoices.book, actions: files ? ["download-original"] : [], receipt: invoices.readReceipt },
    "finance-invoice-request": { read: invoices.request, actions: [], receipt: invoices.readReceipt },
    "finance-invoice-submit": { read: invoices.submit, actions: ["submit-invoice"], receipt: invoices.readReceipt },
    "transport-demands": order(orders.demands), "transport-quotes": order(orders.quotes), "transport-orders": order(orders.orders),
    "transport-recurring": order(orders.recurring),
    "transport-project": order(orders.project),
    "transport-project-routes": order(orders.projectRoutes),
    "transport-project-confirm": order(orders.projectConfirm, ["configure-single-lead", "configure-multi-direct"]),
    "transport-project-coordinator": order(orders.projectCoordinator, ["authorize-project-coordinator", "revoke-project-coordinator"]),
    "transport-address-books": order(orders.addressBooks),
    "transport-address-choices": order(orders.addressChoices),
    "transport-demand-lines": order(orders.demandLines, ["save-demand-lines"]),
    "transport-demand-addresses": order(orders.demandAddresses, ["save-demand-addresses"]),
    "transport-demand": order(orders.demand, ["submit-demand", "withdraw-demand"]),
    "transport-quote": order(orders.quote, ["accept-quote"]),
    [QUOTE_NEGOTIATION_ROUTE]: { read: negotiation.load, actions: [REQUEST_QUOTE_NEGOTIATION_ACTION], receipt: negotiation.readReceipt },
    "transport-order": order(orders.order, ["register-customer-signature"]),
    "service-delivery": order(orders.delivery, ["confirm-service", "dispute-service"]),
    // 草稿页本身不取业务数据，准入必须走原受控读取而非本地空表单。
    "transport-draft": order(orders.demands, ["save-transport-draft"]),
    "service-draft": order(orders.demands, ["save-service-draft"]),
    "transport-bookings": booking(bookings.bookings),
    "transport-booking": booking(bookingWithCurrentActions(bookings.booking), ["accept-booking", "decline-booking", "cancel-booking"]),
    "transport-booking-request": booking(bookings.request, ["request-booking"])
  };
  const messages = createMessagesPublishingAccess(http, session), messageRoutes = new Set(createMessagesPublishingContribution(http).routes.map(route => route.id));
  const portal = createPortalClientPort(http);
  for (const route of portalClientRoutes(portal)) (policies as Record<string, Policy>)[route.id] = { read: route.load, actions: route.actions?.map(action => action.id) ?? [], receipt: portal.readReceipt };
  // 动作与原收据沿实际财务贡献，避免字段装配和已登记动作在两张手写表中漂移。
  for (const route of [...createMultimodalFinanceRoutes({ ...settlements, ...benefits }, invoices), ...refundApplicationsClientRoutes(refundApplications), ...prepaidBalancesClientRoutes(prepaidBalances), ...benefitReturnClientRoutes(benefitReturns.benefitReturns), ...statementDisputeClientRoutes(createStatementDisputeClientPort(http))]) (policies as Record<string, Policy>)[route.id] = {
    read: route.load, actions: route.actions?.map(action => action.id) ?? [], receipt: (reference, scope, life) => {
      const action = route.actions?.find(value => value.id === reference.actionId); if (!action) throw new ClientError("denied");
      return action.readReceipt(reference, scope, life);
    } };
  const exceptions = createCustomerAftercareClientPort(http, attachments ? { deliveryReceiptFileDestination } : {});
  for (const route of exceptionsClientRoutes(exceptions)) (policies as Record<string, Policy>)[route.id] = {
    read: route.load, actions: route.actions?.map(action => action.id) ?? [], receipt: exceptions.readReceipt
  };
  const attachmentAccess = attachments && createCustomerAttachmentAccess(attachments, (routeId, request, scope, life) => {
    const policy = policies[routeId]; if (!policy) throw new ClientError("denied"); return policy.read(request, scope, life);
  });
  return { async authorize(request, lifetime) {
    if (customerMessageRoutes.has(request.routeId)) return customerMessages.access.authorize(request, lifetime);
    if (messageRoutes.has(request.routeId)) return messages.authorize(request, lifetime);
    if (profileRoutes.has(request.routeId)) return profile.authorize(request, lifetime);
    lifetime.assertCurrent();
    const active = session.getSnapshot(), policy = policies[request.routeId];
    if (request.coreId !== "multimodal" || request.scope.principal.audience !== "client"
      || active.status !== "authenticated" || active.scope.principal.audience !== "client"
      || active.scope.principal.tenantId !== request.scope.principal.tenantId || active.scope.principal.subjectId !== request.scope.principal.subjectId
      || active.scope.sessionRevision !== request.scope.sessionRevision || active.scope.authorizationRevision !== request.scope.authorizationRevision
      || request.scope.workspaceId !== active.scope.workspaceId || request.scope.locationId !== active.scope.locationId)
      return { status: "denied" };
    try {
      if (attachmentAccess && await attachmentAccess(request, lifetime) === "allowed") return { status: "allowed" };
      if (!policy || request.actionId && !policy.actions.includes(request.actionId)) return { status: "denied" };
      if (request.purpose === "original_receipt") {
        const ref = request.reference;
        if (!ref || ref.coreId !== request.coreId || ref.routeId !== request.routeId || ref.actionId !== request.actionId) return { status: "denied" };
        await policy.receipt(ref, request.scope, lifetime);
      } else {
        if (request.purpose !== "page" && !request.actionId) return { status: "denied" };
        const page = request.request ?? { params: {}, search: "" };
        if (["transport-draft", "service-draft"].includes(request.routeId) && page.params.id) return { status: "denied" };
        const currentPage = await policy.read(page, request.scope, lifetime);
        if (request.purpose === "action" && !request.reference && request.actionId
          && currentPage.availableActionIds?.includes(request.actionId) === false) return { status: "unavailable" };
      }
      lifetime.assertCurrent();
      return { status: "allowed" };
    } catch (error) {
      lifetime.assertCurrent();
      if (error instanceof ClientError && error.code === "stale") throw error;
      return { status: error instanceof ClientError && ["anonymous", "denied"].includes(error.code) ? "denied" : "unavailable" };
    }
  } };
}
