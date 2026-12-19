/** 原成本普通归零入口；是既有财务处置，权限与金额仍由原同事务服务核定。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { SettlementReceiptSchema } from "../receipt-contracts";
import { CostReversalPreparation, CostReversalView, PrepareCostReversal, ReverseCost } from "./contracts";
import type { CostReversalService } from "./service";
const scope = z.object({ enterpriseId: SettlementId, costId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
export const COST_REVERSAL_HTTP = {
  costReversal: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/costs/:costId/reversal",
    permission: "settlements:read", summary: "读取原成本及当前替代版本", params: scope, response: CostReversalView },
  prepareCostReversal: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/costs/:costId/reversal/prepare",
    permission: "settlements:cost", summary: "准备原成本完整归零，尚不入账", params: scope, body: PrepareCostReversal, response: CostReversalPreparation },
  reverseCost: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/costs/:costId/reversal",
    permission: "settlements:cost", summary: "财务核准原成本归零，追加原账替代版本", params: scope, body: ReverseCost, response: SettlementReceiptSchema }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createCostReversalHttpHandlers(service: CostReversalService) {
  return {
    costReversal(principal: CorePrincipal, params: unknown) { const value = scope.parse(params); return service.get(principal, value.enterpriseId, value.costId); },
    prepareCostReversal(principal: CorePrincipal, params: unknown, body: unknown) { const value = scope.parse(params); PrepareCostReversal.parse(body);
      return service.prepare(principal, value.enterpriseId, value.costId); },
    reverseCost(principal: CorePrincipal, params: unknown, body: unknown) { const value = scope.parse(params);
      return service.reverse(principal, value.enterpriseId, value.costId, ReverseCost.parse(body)); }
  };
}
