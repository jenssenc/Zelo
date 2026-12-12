/** 客户轨迹入口由原订单页传orderId；公共宿主负责身份、请求寿命和渲染。 */
import type { ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { CUSTOMER_PROJECT_TRACKING_ROUTE } from "@rental-os/multimodal-core/client-tracking";
import { route, text, TRANSPORT_CLIENT_ROUTES } from "./index";
import { trackingWithDeliveryEntry } from "./delivery-progress";
export function transportTrackingClientRoutes(port: { tracking: ClientRoute["load"]; projectTracking: ClientRoute["load"] }): ClientContribution["routes"] {
  return [route("transport-tracking", text("本单货物轨迹", "Cargo tracking"), trackingWithDeliveryEntry(port.tracking, TRANSPORT_CLIENT_ROUTES.order)),
    route(CUSTOMER_PROJECT_TRACKING_ROUTE, text("项目运踪", "Project tracking"), port.projectTracking)];
}

/** 先由原订单读取器取得本人可见结果，再提供该订单的轨迹导航。 */
export function orderWithTracking(load: ClientRoute["load"]): ClientRoute["load"] {
  return async (request, scope, lifetime) => {
    const page = await load(request, scope, lifetime); lifetime.assertCurrent();
    return { ...page, items: [...page.items, { id: "cargo-tracking", title: "查看本单货物轨迹",
      destination: { routeId: "transport-tracking", params: { orderId: request.params.id } } }] };
  };
}
