/** 原子域贡献委托应收科目价税服务及普通入口；正式迁移、根收据、仓储及页面装配由中心执行。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { PROCUREMENT_RECEIVABLE_HTTP } from "./http";
import { PROCUREMENT_RECEIVABLE_SERVICE, ProcurementReceivableController } from "./nest";
import { createProcurementReceivableServices, type ProcurementReceivableModuleContext, type ProcurementReceivableModuleServices } from "./services";
const files = ["contracts", "http", "index", "integrity", "module", "mysql", "nest", "operations", "ports", "service", "services"];
export const procurementReceivableModule = {
  id: "finance-procurement-receivables", createServices: createProcurementReceivableServices, http: PROCUREMENT_RECEIVABLE_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [ProcurementReceivableController], providers: [{ provide: PROCUREMENT_RECEIVABLE_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: ProcurementReceivableModuleServices) {
      if (!service.procurementReceivable) throw new Error("原企业服务尚未装配委托应收科目与价税子域"); return service.procurementReceivable;
    } }], adminEntry: "admin/settlements/procurement-receivables.tsx",
  assets: ["admin/settlements/procurement-receivables.tsx", "src/settlements/procurement-receivables/README.md", "src/settlements/procurement-receivables/schema.sql",
    ...files.flatMap(name => [`src/settlements/procurement-receivables/${name}.ts`, `dist/settlements/procurement-receivables/${name}.js`, `dist/settlements/procurement-receivables/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<ProcurementReceivableModuleContext, ProcurementReceivableModuleServices, typeof PROCUREMENT_RECEIVABLE_HTTP>;

