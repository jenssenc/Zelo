/** 附加费子域提供核准依据与查询；实际费用沿原财务账和全域操作号办理。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { ADDITIONAL_CHARGE_HTTP } from "./http";
import { ADDITIONAL_CHARGE_SERVICE, AdditionalChargeController } from "./nest";
import { createAdditionalChargeServices, type AdditionalChargeModuleContext, type AdditionalChargeModuleServices } from "./services";
const files = ["contracts", "http", "index", "integrity", "module", "mysql", "nest", "operations", "original", "ports", "service", "services"];
export const additionalChargeModule = {
  id: "finance-additional-charge-bases", createServices: createAdditionalChargeServices, http: ADDITIONAL_CHARGE_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [AdditionalChargeController], providers: [{ provide: ADDITIONAL_CHARGE_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: AdditionalChargeModuleServices) {
      if (!service.additionalChargeBases) throw new Error("原企业服务尚未装配附加费用依据子域"); return service.additionalChargeBases;
    } }], adminEntry: "admin/settlements/additional-charge-bases.tsx",
  assets: ["admin/settlements/additional-charge-bases.tsx", "src/settlements/additional-charge-bases/README.md", "src/settlements/additional-charge-bases/schema.sql",
    ...files.flatMap(name => [`src/settlements/additional-charge-bases/${name}.ts`, `dist/settlements/additional-charge-bases/${name}.js`, `dist/settlements/additional-charge-bases/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<AdditionalChargeModuleContext, AdditionalChargeModuleServices, typeof ADDITIONAL_CHARGE_HTTP>;
