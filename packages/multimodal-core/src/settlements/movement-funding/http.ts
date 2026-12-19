/** 一条当前资金GET沿原财务读取权限与路径主体；不接受排除退款、金额或业务执行输入。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { SettlementMovementFundingParams, SettlementMovementFundingSchema } from "./contracts";
import type { SettlementMovementFundingServices } from "./services";

export const SETTLEMENT_MOVEMENT_FUNDING_HTTP = {
  settlementMovementFunding: {
    method: "GET", audience: "operator", permission: "settlements:read", purpose: "business", startsNewBusiness: false,
    path: "enterprises/:enterpriseId/settlements/movements/:recordId/funding",
    summary: "读取原款项分配、退款及预收用途共同余额",
    params: SettlementMovementFundingParams, response: SettlementMovementFundingSchema
  }
} as const;
export function createSettlementMovementFundingHttpHandlers(services: SettlementMovementFundingServices) {
  return { settlementMovementFunding(principal: CorePrincipal, params: unknown) {
    const scope = SettlementMovementFundingParams.parse(params);
    return services.settlementMovementFunding.get(principal, scope.enterpriseId, scope.recordId);
  } };
}
