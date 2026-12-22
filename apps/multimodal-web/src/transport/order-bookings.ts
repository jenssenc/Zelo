/** 本人合同进入原订舱／请车列表；沿原服务端合同筛选与分页，不从班次或运单反推归属。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientItem, type ClientLifetime, type ClientPageRequest,
  type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientOptions, OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";
import type { createBookingsClientPort } from "@rental-os/multimodal-core/client-bookings";

type OrdersFactory = typeof createOrdersClientPort;
type BookingsFactory = typeof createBookingsClientPort;
type Order = Parameters<NonNullable<OrdersClientOptions["orderItems"]>>[0];
const Id = z.string().uuid(), Revision = z.number().int().positive(), Offset = z.number().int().min(0).max(1000000);
const routes = { bookings: "transport-bookings", booking: "transport-booking", order: "transport-order" } as const;
// 完整列表由原客户端解码，这里仅核合同定位；铁路办理企业可以与原销售企业不同。
const PageLocations = z.object({ total: z.number().int().min(0), rows: z.array(z.object({ id: Id, revision: Revision,
  tenantId: z.string(), requesterUserId: z.string(), enterpriseId: Id,
  contractSource: z.object({ orderId: Id, orderRevision: Revision }).optional(),
  railwayRequest: z.object({ bookingId: Id, revision: Revision, orderId: Id }).optional() })).max(20) });
const Basis = z.object({ id: Id, revision: Revision });

function current(scope: ClientScope, lifetime: ClientLifetime) {
  lifetime.assertCurrent();
  if (scope.principal.audience !== "client") throw new ClientError("denied");
}
async function readOrder(factory: OrdersFactory, http: OrdersClientRequest, request: ClientPageRequest, scope: ClientScope,
  lifetime: ClientLifetime, options?: OrdersClientOptions) {
  current(scope, lifetime);
  const id = Id.parse(request.params.id);
  let order: Order | undefined;
  const page = await factory(http, { ...options, orderItems(value, observedScope) {
    current(scope, lifetime);
    if (order || observedScope !== scope) throw new ClientError("unavailable");
    order = value; return options?.orderItems?.(value, observedScope) ?? [];
  } }).order(request, scope, lifetime);
  current(scope, lifetime);
  const basis = Basis.parse(JSON.parse(page.actionBasis ?? "null"));
  if (!order || order.id !== id || order.tenantId !== scope.principal.tenantId || order.customerUserId !== scope.principal.subjectId
    || basis.id !== id || basis.revision !== order.revision) throw new ClientError("unavailable");
  return { order, page };
}
function destination(order: Pick<Order, "id" | "revision">, offset = 0): ClientDestination {
  return { routeId: routes.bookings, params: { orderId: Id.parse(order.id), orderRevision: String(Revision.parse(order.revision)),
    offset: String(Offset.parse(offset)) } };
}

/** 同次已获权合同产生定位，目标页仍重新核当前合同与申请范围。 */
export function withCustomerOrderBookings(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    return { ...port, async order(request, scope, lifetime) {
      const { order, page } = await readOrder(factory, http, request, scope, lifetime, options);
      if (order.kind !== "transport") return page;
      const item: ClientItem = { id: "order-booking-records", title: "查看本合同订舱与请车记录",
        detail: "按原合同查看已关联申请，申请、外部确认和运输结果分别核对。", destination: destination(order) };
      return { ...page, items: [...page.items, item] };
    } };
  };
}

/** 无合同定位沿原全部本人列表；有定位时只向已登记GET追加原orderId筛选，分页始终保留同一合同版本。 */
export function withCustomerBookingsForOrder(factory: BookingsFactory, orders: OrdersFactory): BookingsFactory {
  return http => {
    const port = factory(http);
    return { ...port, async bookings(request, scope, lifetime) {
      current(scope, lifetime);
      if (request.params.orderId === undefined) {
        if (request.params.orderRevision !== undefined) throw new ClientError("unavailable");
        return port.bookings(request, scope, lifetime);
      }
      const id = Id.parse(request.params.orderId), revision = Revision.parse(Number(request.params.orderRevision)),
        offset = Offset.parse(Number(request.params.offset ?? 0));
      const original = await readOrder(orders, http, { params: { id }, search: "" }, scope, lifetime);
      if (original.order.kind !== "transport" || original.order.revision !== revision) throw new ClientError("stale");
      let raw: unknown, calls = 0;
      const page = await factory({ async request(path, input, life) {
        current(scope, lifetime);
        if (life !== lifetime || path !== "/my/transport/bookings" || input.method !== "get" || ++calls !== 1
          || input.query?.offset !== offset || input.query.limit !== 20) throw new ClientError("denied");
        raw = await http.request(path, { ...input, query: { ...input.query, orderId: id } }, life);
        current(scope, lifetime); return raw;
      } }).bookings(request, scope, lifetime);
      current(scope, lifetime);
      const locations = PageLocations.parse(raw);
      if (calls !== 1 || new Set(locations.rows.map(row => row.id)).size !== locations.rows.length) throw new ClientError("unavailable");
      for (const row of locations.rows) {
        const rail = row.railwayRequest, source = row.contractSource;
        if (row.tenantId !== original.order.tenantId || row.requesterUserId !== original.order.customerUserId
          || (source && (source.orderId !== id || source.orderRevision > revision))
          || (rail ? rail.bookingId !== row.id || rail.revision !== row.revision || rail.orderId !== id
            : !source || row.enterpriseId !== original.order.enterpriseId)) throw new ClientError("unavailable");
      }
      // 不把服务端返回的其他合同申请静默过滤为空，也不在读权变化后交出旧列表。
      const after = (await readOrder(orders, http, { params: { id }, search: "" }, scope, lifetime)).order;
      if (after.kind !== "transport" || after.revision !== revision || after.enterpriseId !== original.order.enterpriseId
        || after.customerId !== original.order.customerId) throw new ClientError("stale");
      const items = page.items.map(item => {
        if (item.id === "previous" || item.id === "next") {
          if (item.destination?.routeId !== routes.bookings) throw new ClientError("unavailable");
          return { ...item, destination: destination(after, Offset.parse(Number(item.destination.params?.offset))) };
        }
        const row = locations.rows.find(row => row.id === item.id);
        if (!row || item.destination?.routeId !== routes.booking || item.destination.params?.id !== row.id) throw new ClientError("unavailable");
        return item;
      });
      return { ...page, title: "本合同订舱与请车", description: "仅列原申请已关联本合同的记录；订舱、请车、运输和签收分别核对。",
        emptyText: "本页没有与此合同关联的本人申请。独立申请仍在全部本人记录中查看。", items: [...items,
          ...(locations.rows.length ? [] : [{ id: "booking-page-empty", title: locations.total ? "当前页没有关联申请" : "本合同尚无已关联申请",
            detail: "独立申请仍在全部本人记录中查看；没有关联记录不代表外部未办理。" }]),
          { id: "booking-return-contract", title: "返回本合同与运输进度", destination: { routeId: routes.order, params: { id } } },
          { id: "booking-all-records", title: "查看全部本人订舱与请车", destination: { routeId: routes.bookings } }] };
    } };
  };
}
