/** 从原消息和原订单读口提取导航定位；详情仍由各业务路由核权。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientLifetime, type ClientPageData, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import { createBookingsClientPort } from "@rental-os/multimodal-core/client-bookings";
import { CUSTOMER_COMMUNICATION_ROUTES, createCustomerCommunicationClientRoutes } from "@rental-os/multimodal-core/client-communications";
import { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-exceptions";
import { createOrdersClientPort, type OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import { createPortalClientPort, PORTAL_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-portal";
import { createSettlementsClientPort, SETTLEMENT_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-settlements";

const Id = z.string().uuid();
const Revision = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1);
// 只取正式读口已解码的数据中的导航字段，不使用消息正文、外链或登录号作业务定位。
const MessageLocator = z.object({ id: Id, state: z.enum(["available", "withdrawn", "expired"]).optional(), source: z.object({ id: Id, kind: z.string(), revision: Revision }) });
const WaybillNoticeLocator = z.object({ topic: z.enum(["departure", "arrival"]), enterpriseId: Id,
  source: z.object({ kind: z.literal("waybill"), orderId: Id }) });
const BookingLocator = z.object({ id: Id, tenantId: z.string(), requesterUserId: z.string(), enterpriseId: Id, revision: Revision,
  contractSource: z.object({ orderId: Id, orderRevision: Revision }).optional(),
  railwayRequest: z.object({ bookingId: Id, revision: Revision, orderId: Id }).optional() });
const ExceptionLocator = z.object({ kind: z.string(), value: z.object({ id: Id, revision: Revision, tenantId: z.string(),
  enterpriseId: Id, customerUserId: z.string(), orderId: Id }) });
const OrderLocator = z.object({ kind: z.literal("order"), value: z.object({ id: Id, kind: z.enum(["transport", "service"]), tenantId: z.string(),
  enterpriseId: Id, customerId: Id, customerUserId: z.string(), revision: Revision }) });
const direct = {
  demand: { routeId: "transport-demand", title: "查看原需求" },
  quote: { routeId: "transport-quote", title: "查看原报价" },
  delivery: { routeId: "service-delivery", title: "查看原服务回执" }
} as const;
const exceptionOrigins = {
  exception_delivery: { kind: "delivery", title: "核对本批签收" },
  exception_incident: { kind: "incident", title: "查看原运输异常" },
  exception_disposition: { kind: "disposition", title: "核对原货物处置" },
  exception_change_request: { kind: "change_request", title: "查看原运输变更" },
  exception_policy: { kind: "policy", title: "查看原保单" },
  exception_claim: { kind: "claim", title: "查看原索赔" },
  exception_emergency: { kind: "emergency", title: "查看原应急保全" }
} as const;
const needsOrder = new Set(["handover", "pickup_handover", "commission", "plan", "reverse_plan", "project_plan"]);

async function observePage(http: OrdersClientRequest, observedPath: string, load: (reader: OrdersClientRequest) => Promise<ClientPageData>) {
  let response: unknown, count = 0;
  const page = await load({ async request(path, input, lifetime) {
    lifetime.assertCurrent();
    if (input.method !== "get") throw new ClientError("denied");
    const result = await http.request(path, input, lifetime); lifetime.assertCurrent();
    if (path === observedPath) { response = result; ++count; }
    return result;
  } });
  if (count !== 1) throw new ClientError("unavailable");
  return { page, response };
}

async function waybillOrigins(http: OrdersClientRequest, response: unknown, scope: ClientScope, lifetime: ClientLifetime): Promise<ClientItem[]> {
  // response 已经过原消息详情的完整解码；这里只取服务端已核权的合同定位。
  const located = WaybillNoticeLocator.safeParse(response);
  if (!located.success) return [{ id: "original-order-unavailable", title: "该通知暂不能直达原订单", detail: "请从我的合同订单核对原运输记录。" }];
  const { enterpriseId, source: { orderId } } = located.data;
  try {
    const order = await observePage(http, `/my/transport/records/order/${orderId}`,
      reader => createOrdersClientPort(reader).order({ params: { id: orderId }, search: "" }, scope, lifetime));
    lifetime.assertCurrent();
    const { value } = OrderLocator.parse(order.response);
    if (value.id !== orderId || value.kind !== "transport" || value.tenantId !== scope.principal.tenantId
      || value.enterpriseId !== enterpriseId || value.customerUserId !== scope.principal.subjectId) throw new ClientError("denied");
    return [{ id: "original-waybill-order", title: "查看原运输合同", destination: { routeId: "transport-order", params: { id: orderId } } },
      { id: "original-waybill-tracking", title: "查看本合同货物轨迹", destination: { routeId: "transport-tracking", params: { orderId } } }];
  } catch (error) {
    lifetime.assertCurrent();
    if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
    return [{ id: "original-waybill-order-unavailable", title: "暂时无法查看原运输合同" }];
  }
}

async function bookingOrigins(http: OrdersClientRequest, source: { id: string; revision: number }, scope: ClientScope, lifetime: ClientLifetime): Promise<ClientItem[]> {
  const items: ClientItem[] = [];
  try {
    const params = { id: source.id };
    const { response } = await observePage(http, `/my/transport/bookings/${source.id}`, reader => createBookingsClientPort(reader).booking({ params, search: "" }, scope, lifetime));
    lifetime.assertCurrent();
    const booking = BookingLocator.parse(response), rail = booking.railwayRequest, contract = booking.contractSource;
    if (booking.id !== source.id || booking.revision < source.revision || booking.tenantId !== scope.principal.tenantId
      || booking.requesterUserId !== scope.principal.subjectId
      || rail && (rail.bookingId !== booking.id || rail.revision !== booking.revision || contract && contract.orderId !== rail.orderId)) throw new ClientError("unavailable");
    items.push({ id: "original-business", title: rail ? "查看原铁路请车进度" : "查看原班期申请", destination: { routeId: "transport-booking", params } });
    // 只有原申请保存的合同关系能定位父单；独立预订或单个分派运单号不能反推合同。
    const orderId = (rail ?? contract)?.orderId;
    if (!orderId) return items;
    const order = await observePage(http, `/my/transport/records/order/${orderId}`, reader => createOrdersClientPort(reader).order({ params: { id: orderId }, search: "" }, scope, lifetime));
    lifetime.assertCurrent();
    const { value } = OrderLocator.parse(order.response);
    // 大宗铁路的 booking 企业是实际办理方，可以与原运输合同卖方不同。
    if (value.id !== orderId || value.kind !== "transport" || value.tenantId !== scope.principal.tenantId
      || value.customerUserId !== booking.requesterUserId || !rail && value.enterpriseId !== booking.enterpriseId
      || contract && value.revision < contract.orderRevision) throw new ClientError("denied");
    items.push({ id: "original-booking-order", title: "查看原运输合同", destination: { routeId: "transport-order", params: { id: orderId } } },
      { id: "original-booking-tracking", title: "查看本合同货物轨迹", destination: { routeId: "transport-tracking", params: { orderId } } });
  } catch (error) {
    lifetime.assertCurrent();
    if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
    items.push(items.length ? { id: "original-booking-order-unavailable", title: "暂时无法查看原运输合同" }
      : { id: "original-booking-unavailable", title: "暂时无法查看原运输申请", detail: "请从我的订舱与请车核对当前可读记录。" });
  }
  return items;
}

export async function readCustomerMessageOrigins(http: OrdersClientRequest, request: ClientPageRequest, page: ClientPageData, scope: ClientScope,
  lifetime: ClientLifetime): Promise<ClientItem[]> {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const id = Id.parse(request.params.id);
  const message = await observePage(http, `/my/messages/inbox/${id}`, async reader => {
    const route = createCustomerCommunicationClientRoutes(reader).find(route => route.id === CUSTOMER_COMMUNICATION_ROUTES.message);
    if (!route) throw new ClientError("unavailable");
    return route.load(request, scope, lifetime);
  });
  lifetime.assertCurrent();
  const origin = MessageLocator.parse(message.response);
  if (origin.id !== id || !page.actionBasis || page.actionBasis !== message.page.actionBasis) throw new ClientError("stale");
  if (origin.state === "withdrawn" || origin.state === "expired") return [];
  const { kind, id: sourceId } = origin.source;
  if (kind === "waybill") return waybillOrigins(http, message.response, scope, lifetime);
  if (kind === "booking") return bookingOrigins(http, origin.source, scope, lifetime);
  if (Object.hasOwn(direct, kind)) {
    const { routeId, title } = direct[kind as keyof typeof direct];
    return [{ id: "original-business", title, destination: { routeId, params: { id: sourceId } } }];
  }
  if (kind === "cooperation") {
    const params = { id: sourceId };
    try {
      await createPortalClientPort(http).cooperation({ params, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      return [{ id: "original-cooperation", title: "查看原合作申请与实施进度", destination: { routeId: PORTAL_CLIENT_ROUTES.cooperation, params } }];
    } catch (error) {
      lifetime.assertCurrent();
      if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
      return [{ id: "original-cooperation-unavailable", title: "暂时无法打开原合作申请", detail: "请从我的合作申请核对当前状态。" }];
    }
  }
  if (Object.hasOwn(exceptionOrigins, kind)) {
    const target = exceptionOrigins[kind as keyof typeof exceptionOrigins];
    const params = { kind: target.kind, id: sourceId };
    const items: ClientItem[] = [];
    try {
      const { response } = await observePage(http, `/my/transport/exceptions/${target.kind}/${sourceId}`,
        reader => createExceptionsClientPort(reader).record({ params, search: "" }, scope, lifetime));
      lifetime.assertCurrent();
      const record = ExceptionLocator.parse(response), value = record.value;
      if (record.kind !== target.kind || value.id !== sourceId || value.revision < origin.source.revision
        || value.tenantId !== scope.principal.tenantId || value.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
      items.push({ id: "original-exception", title: target.title, destination: { routeId: EXCEPTIONS_CLIENT_ROUTES.record, params } });
      // 原合同号来自已核权的异常记录；再次读原订单，不能用消息正文或实际办理企业代替合同关系。
      const { orderId } = value;
      const order = await observePage(http, `/my/transport/records/order/${orderId}`,
        reader => createOrdersClientPort(reader).order({ params: { id: orderId }, search: "" }, scope, lifetime));
      lifetime.assertCurrent();
      const parent = OrderLocator.parse(order.response).value;
      if (parent.id !== orderId || parent.kind !== "transport" || parent.tenantId !== value.tenantId
        || parent.enterpriseId !== value.enterpriseId || parent.customerUserId !== value.customerUserId) throw new ClientError("denied");
      items.push({ id: "original-exception-order", title: "查看原运输合同", destination: { routeId: "transport-order", params: { id: orderId } } },
        { id: "original-exception-tracking", title: "查看本合同货物轨迹", destination: { routeId: "transport-tracking", params: { orderId } } });
    } catch (error) {
      lifetime.assertCurrent();
      if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
      items.push(items.length ? { id: "original-exception-order-unavailable", title: "暂时无法查看原运输合同" }
        : { id: "original-exception-unavailable", title: "暂时无法打开原运输事项", detail: "请按当前权限从本人合同核对。" });
    }
    return items;
  }
  if (needsOrder.has(kind)) return [{ id: "original-order-unavailable", title: "该通知暂不能直达原订单", detail: "请从我的合同订单核对原运输记录。" }];
  if (kind !== "order") return [];

  const order = await observePage(http, `/my/transport/records/order/${sourceId}`, reader => createOrdersClientPort(reader).order({ params: { id: sourceId }, search: "" }, scope, lifetime));
  lifetime.assertCurrent();
  const { value } = OrderLocator.parse(order.response);
  if (value.id !== sourceId || value.tenantId !== scope.principal.tenantId) throw new ClientError("denied");
  const items: ClientItem[] = value.kind === "transport" ? [{ id: "original-tracking", title: "查看本单货物轨迹",
    destination: { routeId: "transport-tracking", params: { orderId: value.id } } }] : [];
  const params = { enterpriseId: value.enterpriseId, customerId: value.customerId, businessKind: value.kind, businessId: value.id };
  try {
    const finance = await createSettlementsClientPort(http).business({ params, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    items.push({ id: "original-finance", title: "查看本单费用与账单", destination: { routeId: SETTLEMENT_CLIENT_ROUTES.business, params } });
    const statementIds = new Set<string>();
    for (const item of finance.items) {
      const link = item.destination;
      if (link?.routeId !== SETTLEMENT_CLIENT_ROUTES.statement || link.params?.enterpriseId !== params.enterpriseId
        || link.params.customerId !== params.customerId || Object.keys(link.params).length !== 3) continue;
      const statementId = Id.safeParse(link.params.id);
      if (!statementId.success || statementIds.has(statementId.data)) continue;
      statementIds.add(statementId.data);
      items.push({ id: `original-statement-${statementId.data}`, title: `核对本单账单${statementIds.size === 1 ? "" : ` ${statementIds.size}`}`,
        destination: { routeId: SETTLEMENT_CLIENT_ROUTES.statement, params: { enterpriseId: params.enterpriseId, customerId: params.customerId, id: statementId.data } } });
      if (statementIds.size === 5) break;
    }
  } catch (error) {
    lifetime.assertCurrent();
    if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
    items.push({ id: "original-finance-unavailable", title: "暂时无法读取本单费用与账单" });
  }
  return items;
}
