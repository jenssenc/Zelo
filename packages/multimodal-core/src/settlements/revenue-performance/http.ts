/** 只读原收入费用的履约节点与当前净额；正式确认仍调用原收入命令和人工岗位。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { RevenuePerformanceParams, RevenuePerformancePreview } from "./contracts";
import type { RevenuePerformanceServices } from "./services";

export const REVENUE_PERFORMANCE_HTTP = {
  settlementRevenuePerformance: { method: "GET", audience: "operator", purpose: "business", startsNewBusiness: false,
    permission: "settlements:read", path: "enterprises/:enterpriseId/settlements/charges/:chargeId/revenue-performance",
    summary: "读取原费用实际履约节点及当前可确认净额", params: RevenuePerformanceParams, response: RevenuePerformancePreview }
} as const;
export function createRevenuePerformanceHttpHandlers(service: RevenuePerformanceServices) {
  return { settlementRevenuePerformance(principal: CorePrincipal, input: unknown) {
    const params = RevenuePerformanceParams.parse(input);
    return service.settlementRevenuePerformance.get(principal, params.enterpriseId, params.chargeId);
  } };
}
