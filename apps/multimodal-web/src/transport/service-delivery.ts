/** 本人独立服务回执的当前结果与合同回链；业务确认、数量和原号仍由原订单客户端及服务决定。 */
import { z } from "zod";
import { customerEvaluationHistoryDestination } from "@rental-os/multimodal-core/client-service-evaluations";
import { ClientError, type ClientLifetime, type ClientPageRequest, type ClientScope } from "@rental-os/platform-client-contracts";
import type { createOrdersClientPort, OrdersClientOptions } from "@rental-os/multimodal-core/client-orders";

type OrdersFactory = typeof createOrdersClientPort;
type Order = Parameters<NonNullable<OrdersClientOptions["orderItems"]>>[0];
const Id = z.string().uuid(), Revision = z.number().int().positive();
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
// 完整回执由原客户端先解码，这里只取当前展示及父合同核对所需的同源字段。
const DeliverySource = z.object({ kind: z.literal("delivery"), value: z.object({ id: Id, tenantId: z.string(), revision: Revision,
  orderId: Id, enterpriseId: Id, customerId: Id, state: z.enum(["submitted", "accepted", "disputed"]),
  lines: z.array(z.object({ lineId: Id, quantity: z.string(), unit: z.string() })),
  customerEvidence: z.string().nullable(), confirmedAt: z.string().datetime().nullable() }) });
const Basis = z.object({ id: Id, revision: Revision }).strict();

export function withCustomerServiceDelivery(factory: OrdersFactory): OrdersFactory {
  return (http, options) => {
    const port = factory(http, options);
    async function read(request: ClientPageRequest, scope: ClientScope, lifetime: ClientLifetime) {
      lifetime.assertCurrent();
      if (scope.principal.audience !== "client") throw new ClientError("denied");
      const id = Id.parse(request.params.id);
      let raw: unknown, calls = 0;
      const page = await factory({ async request(path, input, life) {
        lifetime.assertCurrent();
        if (life !== lifetime || path !== `/my/transport/records/delivery/${id}` || input.method !== "get" || ++calls !== 1)
          throw new ClientError("denied");
        raw = await http.request(path, input, life); lifetime.assertCurrent(); return raw;
      } }, options).delivery(request, scope, lifetime);
      lifetime.assertCurrent();
      if (calls !== 1) throw new ClientError("unavailable");
      const { value } = DeliverySource.parse(raw);
      let rawBasis: unknown;
      try { rawBasis = JSON.parse(page.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
      const basis = Basis.parse(rawBasis);
      if (value.id !== id || value.tenantId !== scope.principal.tenantId || basis.id !== value.id || basis.revision !== value.revision
        || new Set(value.lines.map(line => line.lineId)).size !== value.lines.length) throw new ClientError("unavailable");
      return { page, value };
    }
    return { ...port, async delivery(request, scope, lifetime) {
      const { page, value } = await read(request, scope, lifetime);
      let order: Order | undefined;
      await factory(http, { orderItems(current) { order = current; return []; } })
        .order({ params: { id: value.orderId }, search: "" }, scope, lifetime);
      lifetime.assertCurrent();
      if (!order || order.kind !== "service" || order.payload.kind !== "service" || order.id !== value.orderId
        || order.tenantId !== value.tenantId || order.enterpriseId !== value.enterpriseId || order.customerId !== value.customerId
        || order.customerUserId !== scope.principal.subjectId) throw new ClientError("unavailable");
      const services = order.payload.services;
      for (const line of value.lines) {
        const original = services.find(service => service.lineId === line.lineId);
        if (!original || original.unit !== line.unit || !order.allocations.some(allocation => allocation.lineId === line.lineId))
          throw new ClientError("unavailable");
      }
      // 原合同读取期间回执变化或撤权时，不能继续展示旧完成量让用户确认。
      const after = (await read(request, scope, lifetime)).value;
      if (JSON.stringify(value) !== JSON.stringify(after)) throw new ClientError("stale");
      lifetime.assertCurrent();
      const actions = value.state === "submitted" ? ["confirm-service", "dispute-service"] : [];
      return { ...page,
        description: value.state === "submitted" ? "逐行核对本次服务完成量后确认或提出争议。"
          : "本次确认或争议已记录；原合同履行及资金结果分别核对。",
        availableActionIds: actions.filter(id => page.availableActionIds?.includes(id) !== false),
        // 保留原回执修订依据供已登记投诉回链复核；旧动作由availableActionIds收起，原服务仍独立核状态和版本。
        items: [...page.items.map(item => {
          const line = value.lines.find(line => line.lineId === item.id), service = line && services.find(service => service.lineId === line.lineId);
          return service ? { ...item, title: `${service.title} · 本次服务完成量` } : item;
        }), ...(value.state === "submitted" ? [] : [{ id: "service-response-time", title: value.state === "accepted" ? "原客户确认时间" : "原争议登记时间",
          detail: value.confirmedAt ?? "原记录未提供办理时间" }]),
          ...(value.state === "accepted" && value.confirmedAt ? [{ id: "evaluate-service", title: "评价本次服务或查看原评价",
            destination: customerEvaluationHistoryDestination({ kind: "service", orderId: order.id, deliveryId: value.id }) }] : []),
          { id: "service-original-order", title: "返回原服务合同与其他回执", destination: { routeId: orderRoute, params: { id: order.id } } }]
      };
    } };
  };
}
