/** 请车服务端薄处理器；纯schema声明独立提供给浏览器，身份和Native继续由原宿主供给。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { RailwayBookingRequests } from "./service";
import { RailwayEnterpriseParams, RailwayIdParams, RailwayOperationParams, RailwayOwnedParams } from "./http-contracts";
export { MULTIMODAL_RAILWAY_REQUESTS_HTTP } from "./http-contracts";

function numbers(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const value = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof value[key] === "string" && /^\d+$/.test(value[key] as string)) value[key] = Number(value[key]); return value;
}
export function createRailwayRequestsHttpHandlers(service: RailwayBookingRequests) {
  const owned = (method: "arrival" | "internalPlan" | "submit" | "observe" | "allocation" | "loading" | "cancelRequest" | "release") =>
    (principal: CorePrincipal, params: unknown, body?: unknown) => { const value = RailwayOwnedParams.parse(params); return service[method](principal, value.enterpriseId, value.id, body); };
  return {
    railwayPrepare: (principal: CorePrincipal, params: unknown, body: unknown) => service.prepare(principal, RailwayEnterpriseParams.parse(params).enterpriseId, body),
    railwayPage: (principal: CorePrincipal, params: unknown, query: unknown) => service.page(principal, RailwayEnterpriseParams.parse(params).enterpriseId, numbers(query)),
    railwayGet: (principal: CorePrincipal, params: unknown) => { const value = RailwayOwnedParams.parse(params); return service.get(principal, value.enterpriseId, value.id); },
    railwayArrival: owned("arrival"), railwayPlan: owned("internalPlan"), railwaySubmit: owned("submit"), railwayObserve: owned("observe"),
    railwayAllocation: owned("allocation"), railwayLoading: owned("loading"), railwayCancel: owned("cancelRequest"), railwayRelease: owned("release"),
    railwayCreate: (principal: CorePrincipal, params: unknown, body: unknown) => service.create(principal, RailwayEnterpriseParams.parse(params).enterpriseId, body),
    railwayOperation: (principal: CorePrincipal, params: unknown, body: unknown) => service.observeOperation(principal, RailwayEnterpriseParams.parse(params).enterpriseId, body),
    railwayReceipt: (principal: CorePrincipal, params: unknown) => { const value = RailwayOperationParams.parse(params); return service.receipt(principal, value.enterpriseId, value.operationId); },
    customerRailwayGet: (principal: CorePrincipal, params: unknown) => service.customerGet(principal, RailwayIdParams.parse(params).id),
    customerRailwayPage: (principal: CorePrincipal, params: unknown, query: unknown) => service.customerPage(principal, RailwayIdParams.parse(params).id, numbers(query))
  };
}
