/** 成本依据普通子域贡献；正式迁移、根独立收据分派及原directCost绑定由中心装配。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { DIRECT_COST_BASIS_HTTP } from "./http";
import { DIRECT_COST_BASIS_SERVICE, DirectCostBasisController } from "./nest";
import { createDirectCostBasisServices, type DirectCostBasisModuleContext, type DirectCostBasisModuleServices } from "./services";
const files = ["contracts", "http", "index", "integrity", "module", "mysql", "nest", "operations", "ports", "service", "services"];
export const directCostBasisModule = {
  id: "finance-direct-cost-basis", createServices: createDirectCostBasisServices, http: DIRECT_COST_BASIS_HTTP,
  serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [DirectCostBasisController], providers: [{ provide: DIRECT_COST_BASIS_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: DirectCostBasisModuleServices) {
      if (!service.directCostBasis) throw new Error("原企业服务尚未装配核准成本依据"); return service.directCostBasis;
    } }], adminEntry: "admin/settlements/direct-cost-basis.tsx",
  assets: ["admin/settlements/direct-cost-basis.tsx", "src/settlements/direct-cost-basis/README.md", "src/settlements/direct-cost-basis/schema.sql",
    ...files.flatMap(name => [`src/settlements/direct-cost-basis/${name}.ts`, `dist/settlements/direct-cost-basis/${name}.js`, `dist/settlements/direct-cost-basis/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<DirectCostBasisModuleContext, DirectCostBasisModuleServices, typeof DIRECT_COST_BASIS_HTTP>;
