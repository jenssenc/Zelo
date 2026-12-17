import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { RoutePreferenceLookup, RoutePreferenceReceipt, SaveRoutePreference } from "./route-preference-contracts";
import type { MultimodalRoutePreferenceService } from "./route-preference-service";
const params = z.object({ enterpriseId: z.string().uuid() }).strict(), base = { path: "enterprises/:enterpriseId/route-preferences", params, purpose: "business", startsNewBusiness: false } as const;
export const MULTIMODAL_ROUTE_PREFERENCE_HTTP = {
  routePreferenceGet: { ...base, method: "GET", response: RoutePreferenceLookup, permission: "optimization:read", summary: "读取企业当前线路排序默认配置" },
  routePreferenceSave: { ...base, method: "POST", body: SaveRoutePreference, response: RoutePreferenceReceipt, permission: "optimization:policy-manage", summary: "有权企业人员确认线路排序默认配置" }
} as const;
export function createRoutePreferenceHandlers(service: MultimodalRoutePreferenceService) { return {
  routePreferenceGet: (principal: CorePrincipal, input: unknown) => service.get(principal, params.parse(input).enterpriseId),
  routePreferenceSave: (principal: CorePrincipal, input: unknown, body: unknown) => service.save(principal, params.parse(input).enterpriseId, body)
}; }
