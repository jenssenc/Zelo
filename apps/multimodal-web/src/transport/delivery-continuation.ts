/** 签收表单按原批次当前可办入口续接；状态变化后展示原详情，不推定本次操作结果。 */
import { z } from "zod";
import { ClientError, type ClientItem, type ClientRoute } from "@rental-os/platform-client-contracts";
import type { EXCEPTIONS_CLIENT_ROUTES, ExceptionsClientPort } from "@rental-os/multimodal-core/client-exceptions";

const routes = { record: "transport-exception", workspace: "transport-exceptions", confirm: "transport-delivery-confirm",
  proxyVerify: "transport-delivery-proxy-verify" } satisfies Pick<typeof EXCEPTIONS_CLIENT_ROUTES, "record" | "workspace" | "confirm" | "proxyVerify">;
const orderRoute: typeof import("./index").TRANSPORT_CLIENT_ROUTES.order = "transport-order";
const Id = z.string().uuid();
// 只核原表单已解码的页面定位；货物、授权和状态仍由原客户端口读取。
const FormSource = z.object({ id: Id, orderId: Id, kind: z.literal("delivery"), revision: z.number().int().positive() });
type DeliveryReads = Pick<ExceptionsClientPort, "record" | "confirm" | "proxyVerify">;

export function deliveryContinuation(port: DeliveryReads, kind: "confirm" | "proxyVerify"): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    lifetime.assertCurrent();
    if (scope.principal.audience !== "client") throw new ClientError("denied");
    const id = Id.parse(request.params.id);
    const record = await port.record({ params: { id, kind: "delivery" }, search: "" }, scope, lifetime);
    lifetime.assertCurrent();
    const returns = record.items.filter(item => item.id === "back" && item.destination?.routeId === routes.workspace);
    if (returns.length !== 1) throw new ClientError("unavailable");
    const orderId = Id.parse(returns[0].destination?.params?.id);
    const continuation = record.items.find(item => item.destination?.routeId === routes[kind]
      && item.destination.params?.id === id && (kind !== "confirm" || item.destination.params.authorityId === request.params.authorityId));
    const links: ClientItem[] = [
      { id: "delivery-current-record", title: "查看本批交付与签收详情", destination: { routeId: routes.record, params: { id, kind: "delivery" } } },
      { id: "delivery-current-order", title: "返回本运输合同", destination: { routeId: orderRoute, params: { id: orderId } } }
    ];
    if (!continuation) {
      // 公共页面在记录原结果后会重读。同批已签、已撤回或原授权不再可用时，仍沿原读权展示当前结果。
      // 没有可办入口不证明刚才的操作成功；unknown 的核对继续由原 readReceipt 处理。
      return { ...record, description: "当前批次已不适用此办理入口。请核对下方原记录；本次操作结果不明时，只查询原操作。",
        actionBasis: undefined, availableActionIds: [], items: [...record.items, ...links] };
    }
    const form = await port[kind](request, scope, lifetime);
    lifetime.assertCurrent();
    let source: unknown;
    try { source = JSON.parse(form.actionBasis ?? "null"); } catch { throw new ClientError("unavailable"); }
    const basis = FormSource.safeParse(source);
    if (!basis.success || basis.data.id !== id || basis.data.orderId !== orderId) throw new ClientError("unavailable");
    return { ...form, items: [...form.items, ...links] };
  };
}
