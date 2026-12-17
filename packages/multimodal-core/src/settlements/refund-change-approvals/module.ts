/** 原财务人工退款核准子域；普通入口和原号回读消费同一个服务及原授权。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { REFUND_CHANGE_APPROVAL_HTTP } from "./http";
import { refundChangeApprovalOpenApiSchema } from "./openapi";
import { REFUND_CHANGE_APPROVAL_SERVICE, RefundChangeApprovalController } from "./nest";
import { createRefundChangeApprovalServices, type RefundChangeApprovalModuleContext, type RefundChangeApprovalModuleServices } from "./services";
const files = ["contracts", "fee-credit", "http", "index", "module", "mysql", "nest", "openapi", "operations", "ports", "service", "services", "supplier-basis"];
export const refundChangeApprovalModule = {
  id: "finance-refund-change-approvals", createServices: createRefundChangeApprovalServices, http: REFUND_CHANGE_APPROVAL_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: refundChangeApprovalOpenApiSchema,
  controllers: [RefundChangeApprovalController], providers: [{ provide: REFUND_CHANGE_APPROVAL_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: RefundChangeApprovalModuleServices) {
      if (!service.refundChangeApprovals) throw new Error("原退款核准服务尚未装配"); return service.refundChangeApprovals;
    } }],
  adminEntry: "admin/settlements/refund-change-approvals.tsx",
  assets: ["admin/settlements/refund-change-approvals.tsx", "admin/settlements/refund-approval-selection.ts", "src/settlements/refund-change-approvals/README.md", "src/settlements/refund-change-approvals/schema.sql",
    ...files.flatMap(name => [`src/settlements/refund-change-approvals/${name}.ts`, `dist/settlements/refund-change-approvals/${name}.js`, `dist/settlements/refund-change-approvals/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<RefundChangeApprovalModuleContext, RefundChangeApprovalModuleServices, typeof REFUND_CHANGE_APPROVAL_HTTP>;
