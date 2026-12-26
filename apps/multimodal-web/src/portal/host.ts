/** 把原公开组件接到宿主的有限导航与客户区。只转换已登记目的地，不建立 Router、登录或业务授权。 */
import { z } from "zod";
import { ClientError, type ClientDestination, type ClientRoute } from "@rental-os/platform-client-contracts";
import { PortalReference, PublicPortalSchedule } from "@rental-os/multimodal-core/portal-contracts";
import { PORTAL_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-portal";
import { PUBLISHING_CLIENT_ROUTES } from "@rental-os/multimodal-core/client-publishing";
import { CUSTOMER_COMMUNICATION_ROUTES } from "@rental-os/multimodal-core/client-communications";
import { TRANSPORT_CLIENT_ROUTES } from "../transport";
import type { PortalPublicHost, PortalPublicLocation } from "./public";
import { normalizePortalPublicLocation, portalPublicRevision, type PortalPublicUrls } from "./urls";

const id = PortalReference.shape.id, noParams = z.object({}).strict();
const version = z.string().transform(portalPublicRevision);
// 目录入口必须把企业与同一发布版本一起交给需求端口，旧版独立企业入口继续核对企业号。
const draftParams = z.union([z.object({ enterpriseId: id }).strict(),
  z.object({ targetEnterpriseId: id, contentId: id, contentRevision: version }).strict()]);
const clientParams = {
  [PORTAL_CLIENT_ROUTES.application]: z.object({ id, revision: version }).strict(),
  [PORTAL_CLIENT_ROUTES.comments]: z.object({ id, revision: version.optional() }).strict(),
  [PORTAL_CLIENT_ROUTES.comment]: z.object({ id, commentId: id, revision: version.optional() }).strict(),
  [PORTAL_CLIENT_ROUTES.preferences]: noParams,
  [TRANSPORT_CLIENT_ROUTES.transportDraft]: draftParams,
  [TRANSPORT_CLIENT_ROUTES.serviceDraft]: draftParams,
  [PUBLISHING_CLIENT_ROUTES.news]: z.object({ categoryId: id }).strict(),
  [CUSTOMER_COMMUNICATION_ROUTES.subscriptions]: noParams,
  "transport-booking-request": z.object({ id, version: version.pipe(PublicPortalSchedule.shape.version) }).strict()
};
/** registeredRoutes 必须是原唯一官网装配实际登记后的集合；缺项保持 route_missing。 */
export function createPortalClientDestinationAdapter(registeredRoutes: readonly Pick<ClientRoute, "id">[]) {
  const names = new Set(registeredRoutes.map(route => route.id));
  return (input: ClientDestination): ClientDestination => {
    if (!Object.hasOwn(clientParams, input.routeId)) throw new ClientError("route_missing");
    const routeId = `multimodal.${input.routeId}`;
    if (!names.has(routeId)) throw new ClientError("route_missing");
    const schema = clientParams[input.routeId as keyof typeof clientParams], parsed = schema.parse(input.params ?? {});
    const params = Object.freeze(Object.fromEntries(Object.entries(parsed).map(([key, value]) => [key, String(value)])));
    return Object.freeze({ routeId, ...(Object.keys(params).length ? { params } : {}) });
  };
}
export function createPortalPublicHost(input: {
  urls: PortalPublicUrls; http: PortalPublicHost["http"]; location: PortalPublicLocation;
  registeredClientRoutes: readonly Pick<ClientRoute, "id">[];
  /** 原公开挂载的寿命／站点绑定；切换页面或解绑后旧回调必须拒绝。 */
  assertCurrent(): void;
  navigate(path: string): void;
  enterClient: PortalPublicHost["enterClient"];
  renderQr: PortalPublicHost["renderQr"];
}): PortalPublicHost {
  const { urls, http, assertCurrent, navigate, enterClient, renderQr } = input;
  const location = normalizePortalPublicLocation(input.location), destination = createPortalClientDestinationAdapter(input.registeredClientRoutes);
  assertCurrent();
  return Object.freeze({ http, siteOrigin: urls.siteOrigin, location,
    navigate(next: PortalPublicLocation) { assertCurrent(); navigate(urls.href(next)); },
    enterClient(next: ClientDestination) { assertCurrent(); enterClient(destination(next)); },
    href(target: Parameters<PortalPublicHost["href"]>[0]) {
      assertCurrent();
      if (location.id && (target.id !== location.id || location.revision !== undefined && target.revision !== location.revision))
        throw new Error("原公开页面已变化");
      return urls.resource(target, location.section, location.archive);
    },
    renderQr(value: string) {
      assertCurrent();
      const route = urls.read(value);
      if (!route || route.kind === "media" || route.kind === "view" && (!route.location.id || route.location.revision === undefined))
        throw new Error("原二维码目标不可用");
      return renderQr(value);
    }
  });
}
