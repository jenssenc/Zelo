/** 客户轨迹入口由原订单页传orderId；公共宿主负责身份、请求寿命和渲染。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { route, text } from "./index";
export function transportTrackingClientRoutes(port: { tracking: ClientRoute["load"] }): ClientContribution["routes"] {
  return [route("transport-tracking", text("本单货物轨迹", "Cargo tracking"), port.tracking, false)];
}

/** 先由原订单读取器取得本人可见结果，再提供该订单的轨迹导航。 */
export function orderWithTracking(load: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await load(request, scope, lifetime); lifetime.assertCurrent();
    return { ...page, items: [...page.items, { id: "cargo-tracking", title: "查看本单货物轨迹",
      destination: { routeId: "transport-tracking", params: { orderId: request.params.id } } }] };
  };
}
