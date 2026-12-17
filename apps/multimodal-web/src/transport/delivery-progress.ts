/** 官网交付入口沿原合同及原签收读取，复用正式明细、办理和收据；不把运单到达当作实收。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { createExceptionsClientPort, EXCEPTIONS_CLIENT_ROUTES, ExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";
import type { OrdersClientRequest } from "@rental-os/multimodal-core/client-orders";

type OrderRoute = typeof import("./index").TRANSPORT_CLIENT_ROUTES.order;
type ExceptionsFactory = typeof createExceptionsClientPort;
const routes = { workspace: "transport-exceptions", record: "transport-exception", fulfillment: "transport-fulfillment",
  authority: "transport-receipt-authority" } satisfies
  Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "workspace" | "record" | "fulfillment" | "authority">;
const Id = z.string().uuid();
const deliveryEntry = (orderId: string): ClientItem => ({ id: "original-delivery-batches", title: "查看本合同分批交付与签收",
  destination: { routeId: routes.workspace, params: { id: orderId, kind: "delivery" } } });

export function orderWithDeliveryEntry(load: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await load(request, scope, lifetime); lifetime.assertCurrent();
    // 原订单仅在同次本人运输投影中提供该入口；独立服务不引入运输签收。
    const orderId = request.params.id;
    if (!page.items.some(item => item.destination?.routeId === routes.workspace && item.destination.params?.id === orderId)) return page;
    return { ...page, items: [deliveryEntry(Id.parse(orderId)), ...page.items] };
  };
}

export function trackingWithDeliveryEntry(load: ClientRoute["load"], orderRoute: OrderRoute): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await load(request, scope, lifetime); lifetime.assertCurrent();
    const orderId = Id.parse(request.params.orderId);
    return { ...page, items: [
      ...(!page.items.some(item => item.id !== "previous" && item.id !== "next") ? [{ id: "tracking-empty", title: page.emptyText }] : []),
      ...page.items, deliveryEntry(orderId),
      { id: "original-tracking-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
    ] };
  };
}

export function deliveryRecordWithBatchReturn(load: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await load(request, scope, lifetime); lifetime.assertCurrent();
    if (request.params.kind !== "delivery") return page;
    const missingAuthority = page.items.filter(item => item.id === "no-authority"),
      originalOrder = page.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
    if (missingAuthority.length && (missingAuthority.length !== 1 || originalOrder.length !== 1)) throw new ClientError("unavailable");
    // 缺授权标记和合同定位均来自原批次读取；不从请求参数推测合同，也不在此授予签收权。
    const authorityEntry: ClientItem | undefined = missingAuthority.length ? { id: "delivery-authority", title: "办理本合同收货授权",
      destination: { routeId: routes.authority, params: { id: Id.parse(originalOrder[0].destination?.params?.id) } } } : undefined;
    return { ...page, items: page.items.flatMap(item => item.id === "back" && item.destination?.routeId === routes.workspace
      ? [{ ...deliveryEntry(Id.parse(item.destination.params?.id)), id: item.id, title: "返回本合同分批交付与签收" }]
      : item.id === "no-authority" && authorityEntry ? [item, authorityEntry] : [item]) };
  };
}

// 只是已由原 workspace 解码及复权的分页中，页面需要的两个来源字段。
const BatchPresentation = z.object({ rows: z.array(z.object({ kind: z.literal("delivery"),
  value: z.object({ id: Id, waybillId: Id, occurredAt: z.string().datetime() }) })).max(20), total: z.number().int().nonnegative() });
const PendingDeliveryPresentation = z.object({ pendingDeliveryIds: z.array(Id) });

/** 复用原端口的合同分页和履约读取；不增加查询或改变原动作、准入及收据。 */
export function createCustomerDeliveryProgressPort(http: OrdersClientRequest, factory: ExceptionsFactory, orderRoute: OrderRoute,
  navigation?: Parameters<ExceptionsFactory>[1]): ExceptionsClientPort {
  const port = factory(http, navigation);
  const pageWithSource = async (kind: "workspace" | "fulfillment", orderId: string, ...args: Parameters<ClientRoute["load"]>) => {
    const expectedPath = kind === "workspace" ? "/my/transport/exceptions" : "/my/transport/fulfillment";
    let raw: unknown;
    const page = await factory({ async request(path, input, life) {
      if (path !== expectedPath || input.method !== "get" || input.query?.orderId !== orderId || kind === "workspace" && input.query.kind !== "delivery")
        throw new ClientError("denied");
      raw = await http.request(path, input, life);
      return raw;
    } })[kind](...args);
    args[2].assertCurrent();
    return { page, raw };
  };
  return { ...port, async workspace(request, scope, lifetime) {
    if (request.params.kind !== "delivery") return port.workspace(request, scope, lifetime);
    const orderId = Id.parse(request.params.id), { page, raw } = await pageWithSource("workspace", orderId, request, scope, lifetime);

    const batches = BatchPresentation.parse(raw), visible = new Map(page.items.map(item => [item.id, item]));
    if (batches.rows.length > batches.total) throw new ClientError("unavailable");
    const groups = new Map<string, number>(), listed = new Set<string>();
    const rows = batches.rows.map(({ value }) => {
      const item = visible.get(value.id), target = item?.destination;
      if (!item || target?.routeId !== routes.record || target.params?.id !== value.id || target.params.kind !== "delivery" || listed.has(value.id))
        throw new ClientError("unavailable");
      listed.add(value.id);
      const group = groups.get(value.waybillId) ?? groups.size + 1;
      groups.set(value.waybillId, group);
      return { ...item, title: `交付批次 · ${value.occurredAt}`, detail: `本页运单组 ${group}` };
    });
    const emptyText = batches.total ? "当前页没有交付批次。" : "暂未读到本合同的交付批次。";
    return { ...page, title: "本合同分批交付与签收", emptyText,
      description: "打开具体批次可核对货物、签收结果及当前可办理事项。",
      items: [...(rows.length ? rows : [{ id: "delivery-empty", title: emptyText }]),
        ...page.items.filter(item => item.id === "previous" || item.id === "next"),
        { id: "delivery-fulfillment", title: "查看本合同履约数量", destination: { routeId: routes.fulfillment, params: { id: orderId } } },
        { id: "delivery-exceptions", title: "查看合同签收与其他异常", destination: { routeId: routes.workspace, params: { id: orderId } } },
        { id: "delivery-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
      ] };
  }, async fulfillment(request, scope, lifetime) {
    const orderId = Id.parse(request.params.id), { page, raw } = await pageWithSource("fulfillment", orderId, request, scope, lifetime);
    const { pendingDeliveryIds } = PendingDeliveryPresentation.parse(raw);
    if (new Set(pendingDeliveryIds).size !== pendingDeliveryIds.length) throw new ClientError("unavailable");
    const pending = pendingDeliveryIds.slice(0, 20).map((id, index): ClientItem => ({ id: `pending-delivery-${id}`,
      title: `核对待处理交付批次 ${index + 1}`, destination: { routeId: routes.record, params: { id, kind: "delivery" } } }));
    const all = deliveryEntry(orderId);
    return { ...page, items: [...page.items.flatMap(item => item.id === "pending" ? [item, ...pending] : [item]),
      pendingDeliveryIds.length > pending.length ? { ...all, title: "查看全部交付批次与签收记录" } : all] };
  } };
}
