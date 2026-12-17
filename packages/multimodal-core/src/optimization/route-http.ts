/** 路线组合只读受控入口，中心注册后沿原Guard/ALS访问。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { PreviewRouteSearch, RouteSearchPreview, RouteSearchObservation, RouteSearchPage, RouteSearchQuery, RouteSearchReceipt, SaveRouteSearch } from "./route-contracts";
import type { MultimodalRouteSearchService } from "./route-service";
const enterprise = z.object({ enterpriseId: z.string().uuid() }).strict();
const owned = enterprise.extend({ id: z.string().uuid() }).strict(), root = "enterprises/:enterpriseId/route-search";
const base = { purpose: "business", startsNewBusiness: false } as const;
export const MULTIMODAL_ROUTE_SEARCH_HTTP = {
  routeSearchGet: { ...base, method: "GET", path: `${root}/:id`, params: owned, response: RouteSearchObservation, permission: "optimization:read", summary: "读取原线路组合观察" },
  routeSearchPage: { ...base, method: "GET", path: root, params: enterprise, query: RouteSearchQuery, response: RouteSearchPage, permission: "optimization:read", summary: "当前获权合同的历史线路观察" },
  routeSearchSave: { ...base, method: "POST", path: root, params: enterprise, body: SaveRouteSearch, response: RouteSearchReceipt, permission: "optimization:manage", summary: "重核来源保存线路观察，不占用或采用" },
  routeSearchPreview: { method: "POST", path: "enterprises/:enterpriseId/route-search/preview", params: enterprise, body: PreviewRouteSearch, response: RouteSearchPreview,
    permission: "optimization:read", purpose: "business", startsNewBusiness: false, summary: "按原合同范围组合线路并核对真实运输来源" }
} as const;
export function createRouteSearchHandlers(service: MultimodalRouteSearchService) {
  return { routeSearchPreview: (principal: CorePrincipal, params: unknown, input: unknown) => service.preview(principal, enterprise.parse(params).enterpriseId, input),
    routeSearchGet: (principal: CorePrincipal, params: unknown) => { const value = owned.parse(params); return service.get(principal, value.enterpriseId, value.id); },
    routeSearchSave: (principal: CorePrincipal, params: unknown, input: unknown) => service.save(principal, enterprise.parse(params).enterpriseId, input),
    routeSearchPage: (principal: CorePrincipal, params: unknown, input?: unknown) => {
      const value = enterprise.parse(params);
      if (input !== undefined && (!input || typeof input !== "object" || Array.isArray(input))) return service.page(principal, value.enterpriseId, input);
      const query = { ...input as Record<string, unknown> | undefined };
      for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key] as string)) query[key] = Number(query[key]);
      return service.page(principal, value.enterpriseId, query);
    } };
}
