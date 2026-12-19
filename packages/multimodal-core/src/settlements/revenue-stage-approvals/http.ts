/** 普通阶段净额核准及原号回读；沿原 operator 财务权限，无客户或 Agent 金额批准入口。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import { z } from "zod";
import type { SubdomainHttpRoute } from "../../subdomains/contracts";
import { SettlementId } from "../contracts";
import { ConfirmRevenueStageApproval, RevenueStageApprovalLookup, RevenueStageApprovalReceipt, RevenueStageApprovalView } from "./contracts";
import type { RevenueStageApprovalService } from "./service";

const scope = z.object({ enterpriseId: SettlementId, chargeId: SettlementId }).strict();
const base = { audience: "operator", purpose: "business", startsNewBusiness: false } as const;
const path = "enterprises/:enterpriseId/settlements/charges/:chargeId/revenue-stage-approvals";
export const REVENUE_STAGE_APPROVAL_HTTP = {
  revenueStageApprovalView: { ...base, method: "GET", path, permission: "settlements:read",
    summary: "读取原已提供服务阶段及核准净额", params: scope, response: RevenueStageApprovalView },
  confirmRevenueStageApproval: { ...base, method: "POST", path, permission: "settlements:revenue",
    summary: "财务凭据核准原服务阶段净额", params: scope, body: ConfirmRevenueStageApproval, response: RevenueStageApprovalReceipt },
  revenueStageApprovalOperation: { ...base, method: "GET", path: `${path}/operations/:operationId`, permission: "settlements:read",
    summary: "按原号读取阶段净额核准", params: scope.extend({ operationId: SettlementId }).strict(), response: RevenueStageApprovalLookup }
} as const satisfies Readonly<Record<string, SubdomainHttpRoute>>;
export function createRevenueStageApprovalHttpHandlers(service: RevenueStageApprovalService) {
  return {
    revenueStageApprovalView(principal: CorePrincipal, input: unknown) {
      const value = scope.parse(input); return service.view(principal, value.enterpriseId, value.chargeId);
    },
    confirmRevenueStageApproval(principal: CorePrincipal, input: unknown, body: unknown) {
      const value = scope.parse(input); return service.confirm(principal, value.enterpriseId, value.chargeId, ConfirmRevenueStageApproval.parse(body));
    },
    revenueStageApprovalOperation(principal: CorePrincipal, input: unknown) {
      const value = REVENUE_STAGE_APPROVAL_HTTP.revenueStageApprovalOperation.params.parse(input);
      return service.originalReceipt(principal, value.enterpriseId, value.chargeId, value.operationId);
    }
  };
}
