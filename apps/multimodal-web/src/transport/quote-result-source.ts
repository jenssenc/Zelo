/** 原接受报价收据到当前成交合同；只读原号及本人合同，不重发接受、不推断合同生效或资金结果。 */
import { z } from "zod";
import { ClientError, type ClientLifetime, type ClientOperationReference, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientOptions, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

export type AcceptedQuoteClientFactory = typeof createOrdersClientPort;
type Order = Parameters<NonNullable<OrdersClientOptions["orderItems"]>>[0];
export const acceptedQuoteResultAction = "accept-quote";
export const acceptedQuoteResultRoutes = { quote: "transport-quote", order: "transport-order" } satisfies
  Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "quote" | "order">;
const Id = z.string().uuid(), Revision = z.number().int().positive();
const local = (route: string) => route.startsWith("multimodal.") ? route.slice("multimodal.".length) : route;
// 完整收据已由原客户端解码；此投影仅提取本次成交的不可变定位。
const Location = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(),
  enterpriseId: Id, requesterUserId: z.string(), action: z.literal("accept_quote"),
  records: z.array(z.object({ kind: z.enum(["order", "quote", "share", "demand"]), id: Id,
    revision: Revision, state: z.string() })).length(4) }) });

export async function readAcceptedQuoteResult(http: OrdersClientRequest, factory: AcceptedQuoteClientFactory,
  request: ClientPageRequest, reference: ClientOperationReference, scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client" || reference.coreId !== "multimodal"
    || local(reference.routeId) !== acceptedQuoteResultRoutes.quote || reference.actionId !== acceptedQuoteResultAction)
    throw new ClientError("denied");
  const quoteId = Id.parse(request.params.id), operationId = Id.parse(reference.operationKey);
  if (reference.targetId !== quoteId) throw new ClientError("denied");
  let raw: unknown, calls = 0;
  const result = await factory({ async request(path, input, life) {
    lifetime.assertCurrent();
    if (life !== lifetime || path !== `/my/transport/operations/${operationId}` || input.method !== "get" || ++calls !== 1)
      throw new ClientError("denied");
    raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
  } }).readReceipt({ ...reference, routeId: acceptedQuoteResultRoutes.quote }, scope, lifetime);
  lifetime.assertCurrent();
  if (calls !== 1) throw new ClientError("unavailable");
  if (result.status === "unknown") return { status: "unknown" } as const;
  if (result.status !== "recorded") throw new ClientError("unavailable");
  const { receipt } = Location.parse(raw), refs = receipt.records;
  const savedOrder = refs.find(value => value.kind === "order"), savedQuote = refs.find(value => value.kind === "quote"),
    savedShare = refs.find(value => value.kind === "share"), savedDemand = refs.find(value => value.kind === "demand");
  if (receipt.operationId !== operationId || receipt.tenantId !== scope.principal.tenantId || receipt.requesterUserId !== scope.principal.subjectId
    || !savedOrder || !savedQuote || !savedShare || !savedDemand || savedQuote.id !== quoteId || savedQuote.state !== "accepted"
    || savedOrder.state !== "customer_confirmed" || savedShare.state !== "accepted"
    || !["accepted", "partially_accepted"].includes(savedDemand.state)) throw new ClientError("unavailable");
  let order: Order | undefined;
  await factory(http, { orderItems(value, currentScope) {
    lifetime.assertCurrent();
    if (order || currentScope !== scope) throw new ClientError("unavailable");
    order = value; return [];
  } }).order({ params: { id: savedOrder.id }, search: "" }, scope, lifetime);
  lifetime.assertCurrent();
  if (!order || order.id !== savedOrder.id || order.tenantId !== receipt.tenantId || order.customerUserId !== receipt.requesterUserId
    || order.enterpriseId !== receipt.enterpriseId || order.demandId !== savedDemand.id || order.shareId !== savedShare.id
    || order.quoteId !== quoteId || order.revision < savedOrder.revision
    || order.revision === savedOrder.revision && order.state !== savedOrder.state
    || order.acceptedQuote?.id !== quoteId || order.acceptedQuote.revision !== savedQuote.revision
    || order.quoteVersion !== order.acceptedQuote.version || order.acceptedQuote.enterpriseId !== order.enterpriseId
    || order.acceptedQuote.customerId !== order.customerId || order.acceptedQuote.demandId !== savedDemand.id
    || order.acceptedQuote.shareId !== savedShare.id) throw new ClientError("unavailable");
  // 合同后来取消仍打开其当前原记录；历史成交不表示当前可履行、已付款或已发运。
  return { status: "recorded", destination: { routeId: acceptedQuoteResultRoutes.order, params: { id: order.id } } } as const;
}
