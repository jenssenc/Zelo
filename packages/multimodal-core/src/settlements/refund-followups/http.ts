/** 原退款后继普通办理与原号恢复；身份由原Guard提供，读接口不要求仍有退款写权。 */
import { z } from "zod";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ConfirmRefundFollowup, PrepareRefundFollowup, RefundFollowupLookup, RefundFollowupPreparation, RefundFollowupReceipt, RefundFollowupView } from "./contracts";
import type { RefundFollowupService } from "./service";
const scope = z.object({ enterpriseId: SettlementId, refundId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
export const REFUND_FOLLOWUP_HTTP = {
  refundFollowup: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/refunds/:refundId/followup", permission: "settlements:read",
    summary: "读取原失败退款及准确后继", params: scope, response: RefundFollowupView },
  prepareRefundFollowup: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/refunds/:refundId/followup/prepare", permission: "settlements:refund",
    summary: "核对两次原退款，不写资金", params: scope, body: PrepareRefundFollowup, response: RefundFollowupPreparation },
  confirmRefundFollowup: { ...base, method: "POST", path: "enterprises/:enterpriseId/settlements/refunds/:refundId/followup", permission: "settlements:refund",
    summary: "确认失败退款的原后继关联", params: scope, body: ConfirmRefundFollowup, response: RefundFollowupReceipt },
  refundFollowupOperation: { ...base, method: "GET", path: "enterprises/:enterpriseId/settlements/refunds/:refundId/followup/operations/:operationId", permission: "settlements:read",
    summary: "按原号读取退款后继关联结果", params: scope.extend({ operationId: SettlementId }), response: RefundFollowupLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createRefundFollowupHttpHandlers(service: RefundFollowupService) {
  return {
    refundFollowup(principal: CorePrincipal, params: unknown) { const v = scope.parse(params); return service.get(principal, v.enterpriseId, v.refundId); },
    prepareRefundFollowup(principal: CorePrincipal, params: unknown, body: unknown) { const v = scope.parse(params), command = PrepareRefundFollowup.parse(body);
      return service.prepare(principal, v.enterpriseId, v.refundId, command.successorId); },
    confirmRefundFollowup(principal: CorePrincipal, params: unknown, body: unknown) { const v = scope.parse(params);
      return service.confirm(principal, v.enterpriseId, v.refundId, ConfirmRefundFollowup.parse(body)); },
    refundFollowupOperation(principal: CorePrincipal, params: unknown) { const v = REFUND_FOLLOWUP_HTTP.refundFollowupOperation.params.parse(params);
      return service.originalReceipt(principal, v.enterpriseId, v.refundId, v.operationId); }
  };
}
