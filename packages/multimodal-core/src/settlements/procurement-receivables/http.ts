/** 原委托行下的应收核准入口；复用原财务权限，GET数字查询只归一规范整数。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ProcurementReceivableHistory, ProcurementReceivableHistoryQuery, ProcurementReceivablePreparation, ProcurementReceivableReceipt,
  ProcurementReceivableReceiptLookup, ConfirmProcurementReceivable, PrepareProcurementReceivable, ProcurementReceivableSource } from "./contracts";
import type { ProcurementReceivableService } from "./service";
const enterprise = z.object({ enterpriseId: SettlementId }).strict();
const line = enterprise.extend({ commissionId: SettlementId, lineId: ProcurementReceivableSource.shape.source.shape.lineId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
const path = "enterprises/:enterpriseId/settlements/commissions/:commissionId/receivables/:lineId";
function historyQuery(input: unknown) {
  if (input === null || typeof input !== "object" || Array.isArray(input)) return ProcurementReceivableHistoryQuery.parse(input);
  const query: Record<string, unknown> = { ...input };
  for (const key of ["offset", "limit"] as const) {
    const value = query[key];
    if (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) && Number.isSafeInteger(Number(value))) query[key] = Number(value);
  }
  return ProcurementReceivableHistoryQuery.parse(query);
}
export const PROCUREMENT_RECEIVABLE_HTTP = {
  prepareProcurementReceivable: { ...base, method: "POST", path: path + "/prepare",
    permission: "settlements:confirm", summary: "准备原委托行、本企业收费项及价税映射", params: line,
    body: PrepareProcurementReceivable, response: ProcurementReceivablePreparation },
  confirmProcurementReceivable: { ...base, startsNewBusiness: true, method: "POST", path,
    permission: "settlements:confirm", summary: "核准供应商原委托应收映射并追加不可变依据", params: line,
    body: ConfirmProcurementReceivable, response: ProcurementReceivableReceipt },
  procurementReceivableHistory: { ...base, method: "GET", path,
    permission: "settlements:read", summary: "读取原委托行的核准依据历史", params: line,
    query: ProcurementReceivableHistoryQuery, response: ProcurementReceivableHistory },
  procurementReceivableReceipt: { ...base, purpose: "original_receipt", method: "GET",
    path: "enterprises/:enterpriseId/settlements/procurement-receivables/operations/:operationId",
    permission: "settlements:read", summary: "读取本人应收映射核准原收据", params: enterprise.extend({ operationId: SettlementId }).strict(),
    response: ProcurementReceivableReceiptLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createProcurementReceivableHttpHandlers(service: ProcurementReceivableService) {
  return {
    prepareProcurementReceivable(principal: CorePrincipal, params: unknown, body: unknown) { const value = line.parse(params);
      return service.prepare(principal, value.enterpriseId, value.commissionId, value.lineId, PrepareProcurementReceivable.parse(body)); },
    confirmProcurementReceivable(principal: CorePrincipal, params: unknown, body: unknown) { const value = line.parse(params);
      return service.confirm(principal, value.enterpriseId, value.commissionId, value.lineId, ConfirmProcurementReceivable.parse(body)); },
    procurementReceivableHistory(principal: CorePrincipal, params: unknown, query: unknown) { const value = line.parse(params);
      return service.history(principal, value.enterpriseId, value.commissionId, value.lineId, historyQuery(query)); },
    procurementReceivableReceipt(principal: CorePrincipal, params: unknown) { const value = PROCUREMENT_RECEIVABLE_HTTP.procurementReceivableReceipt.params.parse(params);
      return service.originalReceipt(principal, value.enterpriseId, value.operationId); }
  };
}

