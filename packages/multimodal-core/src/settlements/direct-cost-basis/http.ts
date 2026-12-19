/** 普通成本依据准备、确认、原文及历史读取；沿原财务权限，不把核准依据当已入账成本。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ConfirmDirectCostBasis, DirectCostBasisHistory, DirectCostBasisHistoryQuery, DirectCostBasisPreparation,
  DirectCostBasisReceipt, DirectCostBasisReceiptLookup, DirectCostBasisView, PrepareDirectCostBasis } from "./contracts";
import type { DirectCostBasisService } from "./service";
const enterprise = z.object({ enterpriseId: SettlementId }).strict(), basis = enterprise.extend({ basisId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
function historyQuery(input: unknown) {
  if (input === undefined) return DirectCostBasisHistoryQuery.parse({});
  if (!input || typeof input !== "object" || Array.isArray(input) || input instanceof Date) return DirectCostBasisHistoryQuery.parse(input);
  const query: Record<string, unknown> = { ...input };
  for (const key of ["offset", "limit"] as const) {
    const value = query[key];
    if (typeof value === "string" && /^(0|[1-9]\d*)$/u.test(value) && Number.isSafeInteger(Number(value))) query[key] = Number(value);
  }
  return DirectCostBasisHistoryQuery.parse(query);
}
export const DIRECT_COST_BASIS_HTTP = {
  prepareDirectCostBasis: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/direct-cost-bases/prepare",
    permission: "settlements:cost", summary: "准备核准外部直接成本及原分摊依据，尚不入账", params: enterprise,
    body: PrepareDirectCostBasis, response: DirectCostBasisPreparation },
  confirmDirectCostBasis: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/direct-cost-bases/:basisId/confirm",
    permission: "settlements:cost", summary: "财务确认原费用与税务依据，保存不可变版本", params: basis,
    body: ConfirmDirectCostBasis, response: DirectCostBasisReceipt },
  directCostBasis: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/direct-cost-bases/:basisId",
    permission: "settlements:read", summary: "读取当前成本依据及原成本入账定位", params: basis, response: DirectCostBasisView },
  directCostBasisSource: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/direct-cost-basis-sources/:sourceId",
    permission: "settlements:read", summary: "按已读原成本来源读取对应的核准费用依据", params: enterprise.extend({ sourceId: SettlementId }).strict(),
    response: DirectCostBasisView },
  directCostBasisHistory: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/direct-cost-bases/:basisId/history",
    permission: "settlements:read", summary: "读取原费用依据不可变历史及同范围总数", params: basis,
    query: DirectCostBasisHistoryQuery, response: DirectCostBasisHistory },
  directCostBasisReceipt: { ...base, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/settlements/direct-cost-basis/operations/:operationId",
    permission: "settlements:read", summary: "按当前读取权只读本人成本依据确认原收据", params: enterprise.extend({ operationId: SettlementId }).strict(),
    response: DirectCostBasisReceiptLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createDirectCostBasisHttpHandlers(service: DirectCostBasisService) {
  return {
    prepareDirectCostBasis(principal: CorePrincipal, params: unknown, body: unknown) { const value = enterprise.parse(params);
      return service.prepare(principal, value.enterpriseId, PrepareDirectCostBasis.parse(body)); },
    confirmDirectCostBasis(principal: CorePrincipal, params: unknown, body: unknown) { const value = basis.parse(params);
      return service.confirm(principal, value.enterpriseId, value.basisId, ConfirmDirectCostBasis.parse(body)); },
    directCostBasis(principal: CorePrincipal, params: unknown) { const value = basis.parse(params); return service.get(principal, value.enterpriseId, value.basisId); },
    directCostBasisSource(principal: CorePrincipal, params: unknown) { const value = DIRECT_COST_BASIS_HTTP.directCostBasisSource.params.parse(params);
      return service.bySource(principal, value.enterpriseId, value.sourceId); },
    directCostBasisHistory(principal: CorePrincipal, params: unknown, query: unknown) { const value = basis.parse(params);
      return service.history(principal, value.enterpriseId, value.basisId, historyQuery(query)); },
    directCostBasisReceipt(principal: CorePrincipal, params: unknown) { const value = DIRECT_COST_BASIS_HTTP.directCostBasisReceipt.params.parse(params);
      return service.originalReceipt(principal, value.enterpriseId, value.operationId); }
  };
}
