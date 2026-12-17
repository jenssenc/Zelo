/** 普通阶段收入核准子域；原收入 API 和金额账不新增，中心装配独立依据及收据。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { REVENUE_STAGE_APPROVAL_HTTP } from "./http";
import { REVENUE_STAGE_APPROVAL_SERVICE, RevenueStageApprovalController } from "./nest";
import { createRevenueStageApprovalServices, type RevenueStageApprovalModuleContext, type RevenueStageApprovalModuleServices } from "./services";

const files = ["contracts", "http", "index", "module", "mysql", "nest", "operations", "original", "ports", "service", "services"];
export const revenueStageApprovalModule = {
  id: "finance-revenue-stage-approvals", createServices: createRevenueStageApprovalServices, http: REVENUE_STAGE_APPROVAL_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [RevenueStageApprovalController], providers: [{ provide: REVENUE_STAGE_APPROVAL_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: RevenueStageApprovalModuleServices) {
      if (!service.revenueStageApprovals) throw new Error("原阶段收入核准服务尚未装配"); return service.revenueStageApprovals;
    } }],
  adminEntry: "admin/settlements/revenue-stage-approvals.tsx",
  assets: ["admin/settlements/revenue-stage-approvals.tsx", "admin/settlements/revenue-stage-picker.tsx",
    "src/settlements/revenue-stage-approvals/README.md", "src/settlements/revenue-stage-approvals/schema.sql",
    ...files.flatMap(name => [`src/settlements/revenue-stage-approvals/${name}.ts`, `dist/settlements/revenue-stage-approvals/${name}.js`, `dist/settlements/revenue-stage-approvals/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<RevenueStageApprovalModuleContext, RevenueStageApprovalModuleServices, typeof REVENUE_STAGE_APPROVAL_HTTP>;
