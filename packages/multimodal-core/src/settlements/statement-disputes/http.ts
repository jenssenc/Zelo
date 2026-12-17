/** 原账单下集中逐行往返与原收据；客户只有本方决定入口，路径不能扩大服务端授权。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementExportSchema, SettlementId } from "../contracts";
import { ApplyStatementResolution, DecideStatementLines, RespondStatementLines, StatementDisputeHistoryQuery,
  StatementDisputePublicReceipt, StatementDisputeReceiptLookup, StatementDisputeView, StatementVersionExportQuery } from "./contracts";
import type { StatementDisputeService } from "./service";
const enterprise = z.object({ enterpriseId: SettlementId }).strict(), record = enterprise.extend({ recordId: SettlementId }).strict();
const customer = record.extend({ customerId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
const self = { ...base, audience: "client", permission: "settlements:self" } as const;
export const STATEMENT_DISPUTE_HTTP = {
  statementLineReview: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/statements/:recordId/line-review", permission: "settlements:read",
    summary: "读取原账单逐行认可、异议及往返历史，可带当前付款余额", params: record, query: StatementDisputeHistoryQuery, response: StatementDisputeView },
  statementVersionExport: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/statements/:recordId/line-review/export", permission: "settlements:read",
    summary: "导出指定原账单版本、观察截止及本账单付款余额", params: record, query: StatementVersionExportQuery, response: SettlementExportSchema },
  decideStatementLines: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/statements/:recordId/line-review/decisions", permission: "settlements:reconcile",
    summary: "按原外部凭据逐行登记对方认可及异议", params: record, body: DecideStatementLines, response: StatementDisputePublicReceipt },
  respondStatementLines: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/statements/:recordId/line-review/responses", permission: "settlements:reconcile",
    summary: "责任财务逐行维持解释或关联原账真实冲减", params: record, body: RespondStatementLines, response: StatementDisputePublicReceipt },
  applyStatementResolution: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/statements/:recordId/line-review/resolution", permission: "settlements:confirm",
    summary: "核准原双方确认账单处理结果或真实零额撤回", params: record, body: ApplyStatementResolution, response: StatementDisputePublicReceipt },
  statementLineReviewReceipt: { ...base, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/settlements/statement-reviews/operations/:operationId", permission: "settlements:read",
    summary: "只读本人当次逐行对账原收据", params: enterprise.extend({ operationId: SettlementId }).strict(), response: StatementDisputeReceiptLookup },
  customerStatementLineReview: { ...self, method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId/line-review",
    summary: "读取本方原账单逐行金额及财务答复，可带当前付款余额", params: customer, query: StatementDisputeHistoryQuery, response: StatementDisputeView },
  decideCustomerStatementLines: { ...self, method: "POST", path: "enterprises/:enterpriseId/customers/:customerId/finance/statements/:recordId/line-review/decisions",
    summary: "当前客户财务逐行认可或再次提出真实异议", params: customer, body: DecideStatementLines, response: StatementDisputePublicReceipt },
  customerStatementLineReviewReceipt: { ...self, purpose: "original_receipt", method: "GET", path: "enterprises/:enterpriseId/customers/:customerId/finance/statement-reviews/operations/:operationId",
    summary: "只读本人当次逐行对账原收据", params: enterprise.extend({ customerId: SettlementId, operationId: SettlementId }).strict(), response: StatementDisputeReceiptLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
function numericQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const result = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit", "expectedRevision"]) if (typeof result[key] === "string" && /^\d+$/u.test(result[key])) result[key] = Number(result[key]);
  return result;
}
export function createStatementDisputeHttpHandlers(service: StatementDisputeService) {
  return {
    statementLineReview(who: CorePrincipal, params: unknown, query: unknown) { const p = record.parse(params); return service.view(who, p.enterpriseId, p.recordId, null, numericQuery(query)); },
    statementVersionExport(who: CorePrincipal, params: unknown, query: unknown) { const p = record.parse(params); return service.exportStatement(who, p.enterpriseId, p.recordId, numericQuery(query)); },
    decideStatementLines(who: CorePrincipal, params: unknown, body: unknown) { const p = record.parse(params); return service.decide(who, p.enterpriseId, p.recordId, body); },
    respondStatementLines(who: CorePrincipal, params: unknown, body: unknown) { const p = record.parse(params); return service.respond(who, p.enterpriseId, p.recordId, body); },
    applyStatementResolution(who: CorePrincipal, params: unknown, body: unknown) { const p = record.parse(params); return service.apply(who, p.enterpriseId, p.recordId, body); },
    statementLineReviewReceipt(who: CorePrincipal, params: unknown) { const p = STATEMENT_DISPUTE_HTTP.statementLineReviewReceipt.params.parse(params); return service.originalReceipt(who, p.enterpriseId, p.operationId); },
    customerStatementLineReview(who: CorePrincipal, params: unknown, query: unknown) { const p = customer.parse(params); return service.view(who, p.enterpriseId, p.recordId, p.customerId, numericQuery(query)); },
    decideCustomerStatementLines(who: CorePrincipal, params: unknown, body: unknown) { const p = customer.parse(params); return service.decide(who, p.enterpriseId, p.recordId, body, p.customerId); },
    customerStatementLineReviewReceipt(who: CorePrincipal, params: unknown) { const p = STATEMENT_DISPUTE_HTTP.customerStatementLineReviewReceipt.params.parse(params); return service.originalReceipt(who, p.enterpriseId, p.operationId, p.customerId); }
  };
}
