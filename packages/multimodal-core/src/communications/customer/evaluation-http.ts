/** 客户评价的同源 HTTP 合同；认证主体由宿主提供，保存及原号查询仅委托原评价参加者。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { CustomerEvaluation, CustomerEvaluationHistory, CustomerEvaluationHistoryQuery, CustomerEvaluationLookup, CustomerEvaluationPreparation, CustomerEvaluationReceipt,
  CustomerEvaluationSourceInput, SubmitCustomerEvaluation } from "./evaluation-contracts";
import type { CustomerEvaluationService } from "./evaluation-service";

const business = { permission: "orders:self", purpose: "business", audience: "client", targetAudience: "client", startsNewBusiness: false } as const;
const record = z.object({ id: z.string().uuid() }).strict();
const operation = z.object({ operationId: z.string().uuid() }).strict();
export const CUSTOMER_EVALUATION_HTTP = {
  customerEvaluationHistory: { ...business, method: "GET", path: "my/service-evaluations", query: CustomerEvaluationHistoryQuery,
    response: CustomerEvaluationHistory, summary: "查看本人原交付的评价记录" },
  customerEvaluationPreparation: { ...business, method: "GET", path: "my/service-evaluation-preparation", query: CustomerEvaluationSourceInput,
    response: CustomerEvaluationPreparation, summary: "核对本人已交付服务的评价依据" },
  customerEvaluationSubmit: { ...business, method: "POST", path: "my/service-evaluations", body: SubmitCustomerEvaluation,
    response: CustomerEvaluationReceipt, summary: "记录本人已交付服务评价" },
  customerEvaluation: { ...business, method: "GET", path: "my/service-evaluations/:id", params: record,
    response: CustomerEvaluation, summary: "回看本人原评价及准确交付版本" },
  customerEvaluationOperation: { ...business, purpose: "original_receipt", method: "GET", path: "my/service-evaluation-operations/:operationId",
    params: operation, response: CustomerEvaluationLookup, summary: "只查原号恢复本人评价结果" }
} as const;
function sourceQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return CustomerEvaluationSourceInput.parse(input);
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["orderRevision", "deliveryRevision"]) {
    if (typeof query[key] === "string" && /^[1-9]\d*$/u.test(query[key] as string)) query[key] = Number(query[key]);
  }
  return CustomerEvaluationSourceInput.parse(query);
}
function historyQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return CustomerEvaluationHistoryQuery.parse(input);
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/u.test(query[key] as string)) query[key] = Number(query[key]);
  return CustomerEvaluationHistoryQuery.parse(query);
}
export function createCustomerEvaluationHttpHandlers(service: CustomerEvaluationService) {
  return {
    customerEvaluationHistory: (principal: CorePrincipal, query: unknown) => service.history(principal, historyQuery(query)),
    customerEvaluationPreparation: (principal: CorePrincipal, query: unknown) => service.prepare(principal, sourceQuery(query)),
    customerEvaluationSubmit: (principal: CorePrincipal, input: unknown) => service.submit(principal, input),
    customerEvaluation: (principal: CorePrincipal, params: unknown) => service.get(principal, record.parse(params).id),
    customerEvaluationOperation: (principal: CorePrincipal, params: unknown) => service.receipt(principal, operation.parse(params).operationId)
  };
}
