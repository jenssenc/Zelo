/** 普通后台查看、核准与原号恢复；原全域 Guard 供给实际办理身份。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { z } from "zod";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ConfirmRefundChangeApproval, RefundChangeApprovalLookup, RefundChangeApprovalReceipt, RefundChangeApprovalView } from "./contracts";
import type { RefundChangeApprovalService } from "./service";

const scope = z.object({ enterpriseId: SettlementId, movementId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
const path = "enterprises/:enterpriseId/settlements/movements/:movementId/refund-approvals";
export const REFUND_CHANGE_APPROVAL_HTTP = {
  refundChangeApprovalView: { ...base, method: "GET", path, permission: "settlements:read",
    summary: "读取原收付核销及客户退款或供应商退回核准", params: scope, response: RefundChangeApprovalView },
  confirmRefundChangeApproval: { ...base, method: "POST", path, permission: "settlements:refund",
    summary: "凭原业务决定确认指定核销行的退款金额依据", params: scope, body: ConfirmRefundChangeApproval, response: RefundChangeApprovalReceipt },
  refundChangeApprovalOperation: { ...base, method: "GET", path: `${path}/operations/:operationId`, permission: "settlements:read",
    summary: "按原号读取退款核准", params: scope.extend({ operationId: SettlementId }), response: RefundChangeApprovalLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;

export function createRefundChangeApprovalHttpHandlers(service: RefundChangeApprovalService) {
  return {
    refundChangeApprovalView(principal: CorePrincipal, params: unknown) {
      const value = scope.parse(params); return service.view(principal, value.enterpriseId, value.movementId);
    },
    confirmRefundChangeApproval(principal: CorePrincipal, params: unknown, body: unknown) {
      const value = scope.parse(params); return service.confirm(principal, value.enterpriseId, value.movementId, ConfirmRefundChangeApproval.parse(body));
    },
    refundChangeApprovalOperation(principal: CorePrincipal, params: unknown) {
      const value = REFUND_CHANGE_APPROVAL_HTTP.refundChangeApprovalOperation.params.parse(params);
      return service.originalReceipt(principal, value.enterpriseId, value.movementId, value.operationId);
    }
  };
}
