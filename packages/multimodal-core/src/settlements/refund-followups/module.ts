/** 原失败退款后继子域；统一索引、正式迁移和根消费者须由中心同版装配。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { REFUND_FOLLOWUP_HTTP } from "./http";
import { REFUND_FOLLOWUP_SERVICE, RefundFollowupController } from "./nest";
import { createRefundFollowupServices, type RefundFollowupModuleContext, type RefundFollowupModuleServices } from "./services";
const files = ["contracts", "http", "integrity", "module", "mysql", "nest", "operations", "ports", "service", "services"];
export const refundFollowupModule = {
  id: "finance-refund-followups", createServices: createRefundFollowupServices, http: REFUND_FOLLOWUP_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [RefundFollowupController], providers: [{ provide: REFUND_FOLLOWUP_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: RefundFollowupModuleServices) { if (!service.refundFollowups) throw new Error("原退款后继服务尚未装配"); return service.refundFollowups; } }],
  adminEntry: "admin/settlements/refund-followups.tsx",
  assets: ["admin/settlements/refund-followups.tsx", "src/settlements/refund-followups/README.md", "src/settlements/refund-followups/schema.sql",
    ...files.flatMap(name => [`src/settlements/refund-followups/${name}.ts`, `dist/settlements/refund-followups/${name}.js`, `dist/settlements/refund-followups/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<RefundFollowupModuleContext, RefundFollowupModuleServices, typeof REFUND_FOLLOWUP_HTTP>;
