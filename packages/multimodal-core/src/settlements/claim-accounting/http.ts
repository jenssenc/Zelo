/** 原理赔下的科目价税办理路由；只登记现有财务权限，不自授权或外发款项。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ClaimAccountingHistory, ClaimAccountingHistoryQuery, ClaimAccountingPreparation, ClaimAccountingReceipt,
  ClaimAccountingReceiptLookup, ConfirmClaimAccounting, PrepareClaimAccounting } from "./contracts";
import type { ClaimAccountingService } from "./service";
const enterprise = z.object({ enterpriseId: SettlementId }).strict(), claim = enterprise.extend({ claimId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
function historyQuery(input: unknown) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return ClaimAccountingHistoryQuery.parse(input);
  const query: Record<string, unknown> = { ...input };
  // GET传递字符串；只接规范整数表示，其余原值交原严格合同拒绝，空值不变成0。
  for (const key of ["offset", "limit"] as const) {
    const value = query[key];
    if (typeof value === "string" && /^(0|[1-9]\d*)$/u.test(value)) {
      const number = Number(value);
      if (Number.isSafeInteger(number)) query[key] = number;
    }
  }
  return ClaimAccountingHistoryQuery.parse(query);
}
export const CLAIM_ACCOUNTING_HTTP = {
  prepareClaimAccounting: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/claims/:claimId/accounting/prepare",
    permission: "settlements:confirm", summary: "准备原理赔的发布赔付科目及实际价税依据", params: claim,
    body: PrepareClaimAccounting, response: ClaimAccountingPreparation },
  confirmClaimAccounting: { ...base, startsNewBusiness: true, method: "POST", path: "enterprises/:enterpriseId/settlements/claims/:claimId/accounting",
    permission: "settlements:confirm", summary: "财务确认本笔理赔科目及价税，追加不可变依据", params: claim,
    body: ConfirmClaimAccounting, response: ClaimAccountingReceipt },
  claimAccountingHistory: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/claims/:claimId/accounting",
    permission: "settlements:read", summary: "读取原理赔财务依据及准确历史分页", params: claim,
    query: ClaimAccountingHistoryQuery, response: ClaimAccountingHistory },
  claimAccountingReceipt: { ...base, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/settlements/claim-accounting/operations/:operationId",
    permission: "settlements:read", summary: "只读本人理赔财务确认原收据", params: enterprise.extend({ operationId: SettlementId }).strict(),
    response: ClaimAccountingReceiptLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createClaimAccountingHttpHandlers(service: ClaimAccountingService) {
  return {
    prepareClaimAccounting(principal: CorePrincipal, params: unknown, body: unknown) { const value = claim.parse(params);
      return service.prepare(principal, value.enterpriseId, value.claimId, PrepareClaimAccounting.parse(body)); },
    confirmClaimAccounting(principal: CorePrincipal, params: unknown, body: unknown) { const value = claim.parse(params);
      return service.confirm(principal, value.enterpriseId, value.claimId, ConfirmClaimAccounting.parse(body)); },
    claimAccountingHistory(principal: CorePrincipal, params: unknown, query: unknown) { const value = claim.parse(params);
      return service.history(principal, value.enterpriseId, value.claimId, historyQuery(query)); },
    claimAccountingReceipt(principal: CorePrincipal, params: unknown) { const value = CLAIM_ACCOUNTING_HTTP.claimAccountingReceipt.params.parse(params);
      return service.originalReceipt(principal, value.enterpriseId, value.operationId); }
  };
}
