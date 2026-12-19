/** 附加费普通准备、确认、历史和本人原号读取；费用、收付与税票动作仍沿原接口。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { AdditionalChargeHistory, AdditionalChargeHistoryQuery, AdditionalChargeList, AdditionalChargeListQuery, AdditionalChargePreparation, AdditionalChargeReceipt,
  AdditionalChargeReceiptLookup, ConfirmAdditionalCharge, PrepareAdditionalCharge } from "./contracts";
import type { AdditionalChargeBasisService } from "./service";
const enterprise = z.object({ enterpriseId: SettlementId }).strict(), basis = enterprise.extend({ basisId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
function pageQuery(input: unknown) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return input;
  const query: Record<string, unknown> = { ...input };
  for (const key of ["offset", "limit"] as const) {
    const value = query[key];
    if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))) query[key] = Number(value);
  }
  return query;
}
export const ADDITIONAL_CHARGE_HTTP = {
  additionalChargeList: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/additional-charge-bases",
    permission: "settlements:read", summary: "按原合同读取本账簿附加费核准依据及入账状态", params: enterprise, query: AdditionalChargeListQuery, response: AdditionalChargeList },
  prepareAdditionalCharge: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/additional-charge-bases/prepare",
    permission: "settlements:confirm", summary: "核对原合同附加费条件、本方科目及实际价税", params: enterprise, body: PrepareAdditionalCharge, response: AdditionalChargePreparation },
  confirmAdditionalCharge: { ...base, startsNewBusiness: true, method: "POST", path: "enterprises/:enterpriseId/settlements/additional-charge-bases",
    permission: "settlements:confirm", summary: "财务确认附加或迟来费用，保存不可变依据", params: enterprise, body: ConfirmAdditionalCharge, response: AdditionalChargeReceipt },
  additionalChargeHistory: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/additional-charge-bases/:basisId",
    permission: "settlements:read", summary: "读取原附加费核准及准确历史", params: basis, query: AdditionalChargeHistoryQuery, response: AdditionalChargeHistory },
  additionalChargeReceipt: { ...base, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/settlements/additional-charge-bases/operations/:operationId",
    permission: "settlements:read", summary: "只读本人附加费确认原收据", params: enterprise.extend({ operationId: SettlementId }).strict(), response: AdditionalChargeReceiptLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createAdditionalChargeHttpHandlers(service: AdditionalChargeBasisService) {
  return {
    additionalChargeList(principal: CorePrincipal, params: unknown, query: unknown) { const value = enterprise.parse(params); return service.list(principal, value.enterpriseId, AdditionalChargeListQuery.parse(pageQuery(query))); },
    prepareAdditionalCharge(principal: CorePrincipal, params: unknown, body: unknown) { const value = enterprise.parse(params); return service.prepare(principal, value.enterpriseId, PrepareAdditionalCharge.parse(body)); },
    confirmAdditionalCharge(principal: CorePrincipal, params: unknown, body: unknown) { const value = enterprise.parse(params); return service.confirm(principal, value.enterpriseId, ConfirmAdditionalCharge.parse(body)); },
    additionalChargeHistory(principal: CorePrincipal, params: unknown, query: unknown) { const value = basis.parse(params); return service.history(principal, value.enterpriseId, value.basisId, AdditionalChargeHistoryQuery.parse(pageQuery(query))); },
    additionalChargeReceipt(principal: CorePrincipal, params: unknown) { const value = ADDITIONAL_CHARGE_HTTP.additionalChargeReceipt.params.parse(params); return service.originalReceipt(principal, value.enterpriseId, value.operationId); }
  };
}
