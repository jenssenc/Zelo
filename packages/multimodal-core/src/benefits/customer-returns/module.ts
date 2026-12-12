/** 客户原权益返还子域只贡献读取和公开资产；中心负责注册原宿主与已授权订单入口。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { CUSTOMER_BENEFIT_RETURN_HTTP } from "./http";
import { CustomerBenefitReturnController } from "./nest";
import { createCustomerBenefitReturnServices, type CustomerBenefitReturnContext, type CustomerBenefitReturnServices } from "./services";
export { createCustomerBenefitReturnServices } from "./services";
export type { CustomerBenefitReturnContext, CustomerBenefitReturnServices } from "./services";
const files = ["contracts", "integrity", "service", "services", "http", "nest", "module", "client"];
export const customerBenefitReturnModule = {
  id: "benefits-customer-returns", createServices: createCustomerBenefitReturnServices,
  http: CUSTOMER_BENEFIT_RETURN_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [CustomerBenefitReturnController], providers: [], adminEntry: "admin/benefits/index.tsx",
  assets: ["src/benefits/customer-returns/README.md",
    ...files.flatMap(name => [`src/benefits/customer-returns/${name}.ts`, `dist/benefits/customer-returns/${name}.js`, `dist/benefits/customer-returns/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<CustomerBenefitReturnContext, CustomerBenefitReturnServices, typeof CUSTOMER_BENEFIT_RETURN_HTTP>;
