/** 原收入履约的读取贡献及既有表单组件；无新菜单、账表、权限或迁移。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { REVENUE_PERFORMANCE_HTTP } from "./http";
import { RevenuePerformanceController } from "./nest";
import { createRevenuePerformanceServices, type RevenuePerformanceContext, type RevenuePerformanceServices } from "./services";

const files = ["contracts", "ports", "original", "service", "services", "http", "nest", "module"];
const supplierFiles = ["completion", "index", "ports", "service"];
export const revenuePerformanceModule = {
  id: "finance-revenue-performance", createServices: createRevenuePerformanceServices,
  http: REVENUE_PERFORMANCE_HTTP, serviceHttp: {}, permissions: [], openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [RevenuePerformanceController], providers: [], adminEntry: "admin/settlements/revenue-performance.tsx",
  assets: ["src/settlements/revenue-performance/README.md", "admin/settlements/revenue-performance.tsx", "src/settlements/supplier-revenue-performance/README.md",
    ...files.flatMap(name => [`src/settlements/revenue-performance/${name}.ts`, `dist/settlements/revenue-performance/${name}.js`, `dist/settlements/revenue-performance/${name}.d.ts`]),
    ...supplierFiles.flatMap(name => [`src/settlements/supplier-revenue-performance/${name}.ts`, `dist/settlements/supplier-revenue-performance/${name}.js`, `dist/settlements/supplier-revenue-performance/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<RevenuePerformanceContext, RevenuePerformanceServices, typeof REVENUE_PERFORMANCE_HTTP>;
