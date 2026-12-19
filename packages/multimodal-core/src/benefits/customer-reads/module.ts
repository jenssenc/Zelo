/** 本人权益静态贡献原读口和资产；工厂由中心调用一次，本模块只保留同一服务引用。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP } from "./module-http";
import { BenefitCustomerReadController } from "./nest";
import type { BenefitCustomerReadServices } from "./services";

export { createBenefitCustomerReadServices } from "./services";
export type { BenefitCustomerReadContext, BenefitCustomerReadServices } from "./services";
const modules = ["customer-reads/module", "customer-reads/module-http", "customer-reads/nest", "customer-reads/services",
  "customer-ledger", "customer-ledger-contracts", "customer-ledger-http", "customer-ledger-client",
  "customer-rewards/contracts", "customer-rewards/http", "customer-rewards/index", "customer-rewards/service",
  "customer-rewards/source", "customer-rewards/client"];
export const benefitCustomerReadModule = {
  id: "benefits-customer-reads",
  createServices: (context: BenefitCustomerReadServices): BenefitCustomerReadServices => ({
    customerBenefitPointsLedger: context.customerBenefitPointsLedger, customerSuggestionRewards: context.customerSuggestionRewards
  }),
  http: MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP,
  serviceHttp: {}, permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [BenefitCustomerReadController], providers: [],
  adminEntry: "admin/benefits/index.tsx",
  assets: ["src/benefits/customer-rewards/README.md",
    ...modules.flatMap(name => [`src/benefits/${name}.ts`, `dist/benefits/${name}.js`, `dist/benefits/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<BenefitCustomerReadServices, BenefitCustomerReadServices, typeof MULTIMODAL_BENEFIT_CUSTOMER_READ_HTTP>;
