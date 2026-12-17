/** 优化静态子域贡献；根只装配原服务、Guard与资产，普通查询和办理由原运输域执行。 */
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import { MULTIMODAL_OPTIMIZATION_MODULE_HTTP } from "./http-contracts";
import { OPTIMIZATION_MODULE_SERVICES, OptimizationController } from "./nest";
import { createOptimizationModuleServices, type OptimizationModuleContext, type OptimizationModuleServices } from "./services";
export { createOptimizationModuleServices, type OptimizationModuleContext, type OptimizationModuleServices } from "./services";

const files = ["capacity-contracts","capacity-http","capacity-service","contracts","eta-contracts","eta-http","eta-mysql","eta-observe","eta-ports","eta-prepare","eta-service","eta-source","forecast-bookings","forecast-capacity-source","forecast-contracts","forecast-demand-source","forecast-http","forecast-mysql","forecast-numbers","forecast-outcome","forecast-ports","forecast-railway","forecast-rules","forecast-scope","forecast-service","forecast-source-access","forecast-source-mysql","forecast-source-ports","forecast-source-utils","forecast-sources","http","http-contracts","index","module","module-http","mysql","nest","observe","policy-contracts","policy-http","policy-intervention-contracts","policy-intervention-http","policy-intervention-mysql","policy-interventions","policy-mysql","policy-ports","policy-rules","policy-service","ports","receipts","route-contracts","route-http","route-leg","route-mysql","route-observe","route-plan-contracts","route-plan-http","route-plan-mysql","route-plan-ports","route-plan-prepare","route-plan-service","route-ports","route-preference-contracts","route-preference-http","route-preference-mysql","route-preference-ports","route-preference-service","route-ranking","route-service","route-sources","rules","service","services"];
export const optimizationModule: SubdomainModuleContribution<OptimizationModuleContext, OptimizationModuleServices,
  typeof MULTIMODAL_OPTIMIZATION_MODULE_HTTP> = {
  id: "optimization", createServices: createOptimizationModuleServices, http: MULTIMODAL_OPTIMIZATION_MODULE_HTTP, serviceHttp: {},
  permissions: [
    { resource: "optimization", action: "read", name: "读取运输优化与观察" },
    { resource: "optimization", action: "manage", name: "保存运输优化与观察" },
    { resource: "optimization", action: "adopt", name: "采用原运输优化结果" },
    { resource: "optimization", action: "policy-read", name: "读取企业有限政策" },
    { resource: "optimization", action: "policy-manage", name: "管理企业有限政策" },
    { resource: "optimization", action: "policy-approve", name: "批准企业有限政策" },
    { resource: "optimization", action: "policy-pause", name: "暂停企业有限政策" }
  ],
  openApiSchema: () => undefined, controllers: [OptimizationController],
  providers: [{ provide: OPTIMIZATION_MODULE_SERVICES, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: OptimizationModuleServices) {
      if (!service.optimization || !service.carrierPolicies || !service.routeSearches || !service.routePlans
        || !service.routePreferences || !service.planEtas || !service.capacityForecasts || !service.capacityObservations)
        throw new Error("原优化子域服务尚未完整装配");
      return service;
    } }],
  adminEntry: "admin/optimization/module.tsx",
  assets: ["src/optimization/README.md",
    ...files.flatMap(name => [`src/optimization/${name}.ts`, `dist/optimization/${name}.js`, `dist/optimization/${name}.d.ts`]),
    ...["eta-schema.sql","forecast-schema.sql","policy-schema.sql","route-plan-schema.sql","route-preference-schema.sql","route-schema.sql","schema.sql"].map(name => `src/optimization/${name}`),
    ...["assignment.tsx","capacity.tsx","detail.tsx","eta-editor.tsx","eta-pages.tsx","eta-shared.tsx","forecast-closure.tsx","forecast-detail.tsx","forecast-editor.tsx","forecast-shared.tsx","forecasts.tsx","index.tsx","module.tsx","policies.tsx","policy-detail.tsx","policy-editor.tsx","policy-fields.tsx","policy-interventions.tsx","policy-shared.tsx","prepare.tsx","route-editor.tsx","route-pages.tsx","route-plan.tsx","route-preferences.tsx","route-shared.tsx","shared.tsx"].map(name => `admin/optimization/${name}`)]
};
