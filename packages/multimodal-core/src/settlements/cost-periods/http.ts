/** 成本期间普通财务入口；只读源、凭据确认和原号恢复分别授权。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ConfirmCostPeriods, CostPeriodView, CostPeriodReceipt, CostPeriodLookup } from "./contracts";
import type { CostPeriodService } from "./service";
const scope = z.object({ enterpriseId: SettlementId, chargeId: SettlementId }).strict();
const path = "enterprises/:enterpriseId/settlements/charges/:chargeId/cost-periods";
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
export const COST_PERIOD_HTTP = {
  costPeriodView: { ...base, method: "GET", path, permission: "settlements:read", summary: "读取原成本和期间归属依据", params: scope, response: CostPeriodView },
  confirmCostPeriods: { ...base, method: "POST", path, permission: "settlements:cost", summary: "财务凭据确认完整成本期间", params: scope, body: ConfirmCostPeriods, response: CostPeriodReceipt },
  costPeriodOperation: { ...base, purpose: "original_receipt", method: "GET", path: `${path}/operations/:operationId`, permission: "settlements:read", summary: "按原号读取成本期间确认", params: scope.extend({ operationId: SettlementId }).strict(), response: CostPeriodLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createCostPeriodHttpHandlers(service: CostPeriodService) {
  return {
    costPeriodView(principal: CorePrincipal, input: unknown) { const p = scope.parse(input); return service.view(principal, p.enterpriseId, p.chargeId); },
    confirmCostPeriods(principal: CorePrincipal, input: unknown, body: unknown) { const p = scope.parse(input); return service.confirm(principal, p.enterpriseId, p.chargeId, body); },
    costPeriodOperation(principal: CorePrincipal, input: unknown) { const p = COST_PERIOD_HTTP.costPeriodOperation.params.parse(input); return service.originalReceipt(principal, p.enterpriseId, p.chargeId, p.operationId); }
  };
}
