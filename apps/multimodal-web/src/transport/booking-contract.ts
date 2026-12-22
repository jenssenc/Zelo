/** 本人班期申请回原合同及轨迹；来源沿原收据与本人合同复权，不从班次或分派运单反推合同。 */
import { z } from "zod";
import { ClientError, type ClientItem } from "@rental-os/platform-client-contracts";
import type { createBookingsClientPort } from "@rental-os/multimodal-core/client-bookings";
import { createOrdersClientPort, type OrdersClientOptions } from "@rental-os/multimodal-core/client-orders";

type BookingsFactory = typeof createBookingsClientPort;
type Order = Parameters<NonNullable<OrdersClientOptions["orderItems"]>>[0];
const Id = z.string().uuid(), Revision = z.number().int().positive();
const routes = { order: "transport-order" } satisfies Pick<typeof import("./index").TRANSPORT_CLIENT_ROUTES, "order">;
// 完整预订及收据已由原客户端解码；这里只取导航定位，不持有业务正文或另立预订状态。
const BookingLocation = z.object({ id: Id, tenantId: z.string(), enterpriseId: Id, requesterUserId: z.string(), revision: Revision,
  contractSource: z.object({ orderId: Id, orderRevision: Revision, requestOperationId: Id }).optional(), railwayRequest: z.unknown().optional() });
const ReceiptLocation = z.object({ status: z.literal("recorded"), receipt: z.object({ operationId: Id, tenantId: z.string(), enterpriseId: Id,
  requesterUserId: z.string(), action: z.literal("request_booking"),
  records: z.array(z.object({ kind: z.literal("booking"), id: Id, revision: z.literal(1), state: z.literal("submitted") })).length(1) }) });
const Basis = z.object({ id: Id, revision: Revision });

export function withCustomerBookingContract(factory: BookingsFactory): BookingsFactory {
  return http => {
    const port = factory(http);
    return { ...port, async booking(request, scope, lifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id);
      async function currentBooking() {
        let raw: unknown, calls = 0;
        const page = await factory({ async request(path, input, life) {
          lifetime.assertCurrent();
          if (life !== lifetime || input.method !== "get" || path !== `/my/transport/bookings/${id}` || ++calls !== 1)
            throw new ClientError("denied");
          raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
        } }).booking(request, scope, lifetime);
        lifetime.assertCurrent();
        const value = BookingLocation.parse(raw), basis = Basis.parse(JSON.parse(page.actionBasis ?? "null"));
        if (calls !== 1 || value.id !== id || value.tenantId !== scope.principal.tenantId || value.requesterUserId !== scope.principal.subjectId
          || basis.id !== id || basis.revision !== value.revision) throw new ClientError("unavailable");
        return { page, value };
      }
      const { page, value } = await currentBooking();
      // 铁路请车保留其原合同入口；普通独立申请不能用运单号补造合同关系。
      if (value.railwayRequest != null) return page;
      const source = value.contractSource;
      if (!source) return { ...page, items: [...page.items, { id: "booking-contract-unbound", title: "独立班期申请",
        detail: "本申请未关联干线合同；原申请进度与本人的其他合同分别查看。" }] };
      try {
        let rawReceipt: unknown, receiptCalls = 0;
        const result = await factory({ async request(path, input, life) {
          lifetime.assertCurrent();
          if (life !== lifetime || input.method !== "get" || path !== `/my/transport/booking-operations/${source.requestOperationId}` || ++receiptCalls !== 1)
            throw new ClientError("denied");
          rawReceipt = await http.request(path, input, life); lifetime.assertCurrent(); return rawReceipt;
        } }).readReceipt({ coreId: "multimodal", routeId: "transport-booking-request", actionId: "request-booking",
          targetId: "new-booking", operationKey: source.requestOperationId }, scope, lifetime);
        lifetime.assertCurrent();
        if (receiptCalls !== 1 || result.status !== "recorded") throw new ClientError("unavailable");
        const { receipt } = ReceiptLocation.parse(rawReceipt);
        if (receipt.operationId !== source.requestOperationId || receipt.tenantId !== value.tenantId || receipt.enterpriseId !== value.enterpriseId
          || receipt.requesterUserId !== value.requesterUserId || receipt.records[0].id !== id) throw new ClientError("unavailable");
        let order: Order | undefined;
        await createOrdersClientPort(http, { orderItems(current, currentScope) {
          lifetime.assertCurrent();
          if (order || currentScope !== scope) throw new ClientError("unavailable");
          order = current; return [];
        } }).order({ params: { id: source.orderId }, search: "" }, scope, lifetime);
        lifetime.assertCurrent();
        if (!order || order.id !== source.orderId || order.kind !== "transport" || order.tenantId !== value.tenantId
          || order.enterpriseId !== value.enterpriseId || order.customerUserId !== value.requesterUserId || order.revision < source.orderRevision)
          throw new ClientError("unavailable");
        const latest = await currentBooking();
        if (JSON.stringify(latest.value) !== JSON.stringify(value) || latest.page.actionBasis !== page.actionBasis) throw new ClientError("stale");
        const links: ClientItem[] = [
          { id: "booking-original-contract", title: "查看原运输合同与进度", destination: { routeId: routes.order, params: { id: order.id } } },
          { id: "booking-original-tracking", title: "查看本合同货物轨迹", destination: { routeId: "transport-tracking", params: { orderId: order.id } } }
        ];
        return { ...page, items: [...page.items, ...links] };
      } catch (error) {
        lifetime.assertCurrent();
        if (error instanceof ClientError && error.code === "stale" || error instanceof Error && error.name === "AbortError") throw error;
        return { ...page, items: [...page.items, { id: "booking-contract-unavailable", title: "暂时无法核对原合同入口",
          detail: "原申请与合同来源或当前读权暂不可核，请刷新后再查看；本申请的原办理记录保留。" }] };
      }
    } };
  };
}
