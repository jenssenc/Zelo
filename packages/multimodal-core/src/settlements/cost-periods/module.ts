/** 采购成本期间核准贡献，沿原财务权限、事务与报表读取。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { COST_PERIOD_HTTP } from "./http";
import { COST_PERIOD_SERVICE, CostPeriodController } from "./nest";
import { createCostPeriodServices, type CostPeriodModuleContext, type CostPeriodModuleServices } from "./services";

const files = ["contracts", "http", "integrity", "module", "mysql", "nest", "operations", "ports", "reporting", "service", "services"];
export const costPeriodModule = {
  id: "finance-cost-periods",
  createServices: createCostPeriodServices,
  http: COST_PERIOD_HTTP,
  permissions: [],
  openApiSchema: () => undefined,
  controllers: [CostPeriodController],
  providers: [{ provide: COST_PERIOD_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: CostPeriodModuleServices) { return service.costPeriods; } }],
  adminEntry: "admin/settlements/cost-periods.tsx",
  assets: ["admin/settlements/cost-periods.tsx", "src/settlements/cost-periods/schema.sql", "src/settlements/cost-periods/README.md",
    ...files.flatMap(name => [`src/settlements/cost-periods/${name}.ts`, `dist/settlements/cost-periods/${name}.js`, `dist/settlements/cost-periods/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<CostPeriodModuleContext, CostPeriodModuleServices, typeof COST_PERIOD_HTTP>;
