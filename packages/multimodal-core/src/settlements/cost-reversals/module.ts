/** 原成本归零子域；读消费者与正式CHECK须由中心同片固定后注册，未执行schema-delta。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { COST_REVERSAL_HTTP } from "./http";
import { COST_REVERSAL_SERVICE, CostReversalController } from "./nest";
import { createCostReversalServices, type CostReversalModuleContext, type CostReversalModuleServices } from "./services";
const files = ["contracts", "history", "http", "index", "module", "nest", "service", "services", "zero"];
export const costReversalModule = {
  id: "finance-cost-reversals", createServices: createCostReversalServices, http: COST_REVERSAL_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [CostReversalController], providers: [{ provide: COST_REVERSAL_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: CostReversalModuleServices) { if (!service.costReversals) throw new Error("原成本归零服务尚未装配"); return service.costReversals; } }],
  adminEntry: "admin/settlements/cost-reversals.tsx",
  assets: ["admin/settlements/cost-reversals.tsx", "src/settlements/cost-reversals/README.md", "src/settlements/cost-reversals/schema-delta.sql",
    ...files.flatMap(name => [`src/settlements/cost-reversals/${name}.ts`, `dist/settlements/cost-reversals/${name}.js`, `dist/settlements/cost-reversals/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<CostReversalModuleContext, CostReversalModuleServices, typeof COST_REVERSAL_HTTP>;
