/** 原子域贡献理赔科目价税服务及普通入口；正式迁移、根收据、仓储及页面装配由中心执行。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { CLAIM_ACCOUNTING_HTTP } from "./http";
import { CLAIM_ACCOUNTING_SERVICE, ClaimAccountingController } from "./nest";
import { createClaimAccountingServices, type ClaimAccountingModuleContext, type ClaimAccountingModuleServices } from "./services";
const files = ["contracts", "http", "index", "integrity", "module", "mysql", "nest", "operations", "ports", "service", "services"];
export const claimAccountingModule = {
  id: "finance-claim-accounting", createServices: createClaimAccountingServices, http: CLAIM_ACCOUNTING_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [ClaimAccountingController], providers: [{ provide: CLAIM_ACCOUNTING_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: ClaimAccountingModuleServices) {
      if (!service.claimAccounting) throw new Error("原企业服务尚未装配理赔科目与价税子域"); return service.claimAccounting;
    } }], adminEntry: "admin/settlements/claim-accounting.tsx",
  assets: ["admin/settlements/claim-accounting.tsx", "src/settlements/claim-accounting/README.md", "src/settlements/claim-accounting/schema.sql",
    ...files.flatMap(name => [`src/settlements/claim-accounting/${name}.ts`, `dist/settlements/claim-accounting/${name}.js`, `dist/settlements/claim-accounting/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<ClaimAccountingModuleContext, ClaimAccountingModuleServices, typeof CLAIM_ACCOUNTING_HTTP>;
