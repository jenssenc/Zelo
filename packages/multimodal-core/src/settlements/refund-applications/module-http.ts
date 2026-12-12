/** 子域普通/客户HTTP映射；路径范围与正文必须一致，身份、事务和申请规则仍由原服务核验。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { REFUND_APPLICATION_HTTP as HTTP } from "./http";
import type { RefundApplicationService } from "./service";

export const MULTIMODAL_REFUND_APPLICATION_HTTP = {
  refundDraftMaterial: { ...HTTP.refundDraftMaterial, summary: "读取原退款草稿及申请依据" },
  refundApplicationReceipt: { ...HTTP.refundApplicationReceipt, summary: "只读本人原退款申请操作结果" },
  refundApplications: { ...HTTP.refundApplications, summary: "按当前财务范围读取退款申请队列" },
  refundApplication: { ...HTTP.refundApplication, summary: "读取原申请与历史草稿" },
  prepareRefundApplication: { ...HTTP.prepareRefundApplication, summary: "核对原退款草稿并准备待审申请" },
  submitRefundApplication: { ...HTTP.submitRefundApplication, summary: "提交原退款草稿的待审申请" },
  reviewRefundApplication: { ...HTTP.reviewRefundApplication, summary: "退回申请或关联原退款实际办理" },
  withdrawRefundApplication: { ...HTTP.withdrawRefundApplication, summary: "撤回本人未进入资金办理的原申请" },
  customerRefundApplications: { ...HTTP.customerRefundApplications, summary: "读取本人受权业务的退款申请记录" },
  customerRefundDraftMaterial: { ...HTTP.customerRefundDraftMaterial, summary: "读取本人原退款草稿的申请依据" },
  customerRefundApplicationReceipt: { ...HTTP.customerRefundApplicationReceipt, summary: "只查本人原退款申请操作号" },
  customerRefundApplication: { ...HTTP.customerRefundApplication, summary: "读取本人原申请及办理说明" },
  prepareCustomerRefundApplication: { ...HTTP.prepareCustomerRefundApplication, summary: "准备本人原退款待审申请" },
  submitCustomerRefundApplication: { ...HTTP.submitCustomerRefundApplication, summary: "向责任企业提交本人退款申请" },
  withdrawCustomerRefundApplication: { ...HTTP.withdrawCustomerRefundApplication, summary: "撤回本人尚可撤回的原退款申请" }
} as const;

function numericQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key])) query[key] = Number(query[key]);
  return query;
}
function assertSelection(scope: { enterpriseId: string; customerId?: string }, command: { enterpriseId: string; customerId: string | null }) {
  if (command.enterpriseId !== scope.enterpriseId || command.customerId !== (scope.customerId ?? null))
    throw new MultimodalError("denied", "申请正文与原企业或客户路径不一致");
}
export function createRefundApplicationHttpHandlers(service: RefundApplicationService) {
  return {
    refundDraftMaterial(who: CorePrincipal, raw: unknown) { const p = HTTP.refundDraftMaterial.params.parse(raw); return service.draft(who, p.enterpriseId, null, p.recordId); },
    refundApplicationReceipt(who: CorePrincipal, raw: unknown) { const p = HTTP.refundApplicationReceipt.params.parse(raw); return service.originalReceipt(who, p.enterpriseId, null, p.operationId); },
    refundApplications(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.refundApplications.params.parse(raw); return service.page(who, p.enterpriseId, null, HTTP.refundApplications.query.parse(numericQuery(input))); },
    refundApplication(who: CorePrincipal, raw: unknown) { const p = HTTP.refundApplication.params.parse(raw); return service.get(who, p.enterpriseId, null, p.recordId); },
    prepareRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.prepareRefundApplication.params.parse(raw), command = HTTP.prepareRefundApplication.body.parse(input); assertSelection(p, command); return service.prepare(who, command); },
    submitRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.submitRefundApplication.params.parse(raw), command = HTTP.submitRefundApplication.body.parse(input); assertSelection(p, command); return service.submit(who, command); },
    reviewRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.reviewRefundApplication.params.parse(raw); return service.review(who, p.enterpriseId, p.recordId, HTTP.reviewRefundApplication.body.parse(input)); },
    withdrawRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.withdrawRefundApplication.params.parse(raw); return service.withdraw(who, p.enterpriseId, null, p.recordId, HTTP.withdrawRefundApplication.body.parse(input)); },
    customerRefundApplications(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.customerRefundApplications.params.parse(raw); return service.page(who, p.enterpriseId, p.customerId, HTTP.customerRefundApplications.query.parse(numericQuery(input))); },
    customerRefundDraftMaterial(who: CorePrincipal, raw: unknown) { const p = HTTP.customerRefundDraftMaterial.params.parse(raw); return service.draft(who, p.enterpriseId, p.customerId, p.recordId); },
    customerRefundApplicationReceipt(who: CorePrincipal, raw: unknown) { const p = HTTP.customerRefundApplicationReceipt.params.parse(raw); return service.originalReceipt(who, p.enterpriseId, p.customerId, p.operationId); },
    customerRefundApplication(who: CorePrincipal, raw: unknown) { const p = HTTP.customerRefundApplication.params.parse(raw); return service.get(who, p.enterpriseId, p.customerId, p.recordId); },
    prepareCustomerRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.prepareCustomerRefundApplication.params.parse(raw), command = HTTP.prepareCustomerRefundApplication.body.parse(input); assertSelection(p, command); return service.prepare(who, command); },
    submitCustomerRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.submitCustomerRefundApplication.params.parse(raw), command = HTTP.submitCustomerRefundApplication.body.parse(input); assertSelection(p, command); return service.submit(who, command); },
    withdrawCustomerRefundApplication(who: CorePrincipal, raw: unknown, input: unknown) { const p = HTTP.withdrawCustomerRefundApplication.params.parse(raw); return service.withdraw(who, p.enterpriseId, p.customerId, p.recordId, HTTP.withdrawCustomerRefundApplication.body.parse(input)); }
  };
}
