/** 当前款项资金子域贡献读取与浏览器资产；中心注册后再注入原款项详情，不新增账表、权限或独立页面。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { SETTLEMENT_MOVEMENT_FUNDING_HTTP } from "./http";
import { SettlementMovementFundingController } from "./nest";
import { createSettlementMovementFundingServices, type SettlementMovementFundingContext, type SettlementMovementFundingServices } from "./services";

export { createSettlementMovementFundingServices } from "./services";
export type { SettlementMovementFundingContext, SettlementMovementFundingServices } from "./services";
const files = ["contracts", "service", "services", "http", "nest", "module"];
export const settlementMovementFundingModule = {
  id: "finance-movement-funding", createServices: createSettlementMovementFundingServices,
  http: SETTLEMENT_MOVEMENT_FUNDING_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [SettlementMovementFundingController], providers: [], adminEntry: "admin/settlements/movement-funding.tsx",
  assets: ["admin/settlements/movement-funding.tsx", "src/settlements/movement-funding/README.md",
    ...files.flatMap(name => [`src/settlements/movement-funding/${name}.ts`, `dist/settlements/movement-funding/${name}.js`, `dist/settlements/movement-funding/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<SettlementMovementFundingContext, SettlementMovementFundingServices, typeof SETTLEMENT_MOVEMENT_FUNDING_HTTP>;
