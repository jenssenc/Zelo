/** 企业ETA独立登记，不挂载其他仍待核收的优化模块；原服务及原号回读共用根实例。 */
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_PLAN_ETA_HTTP } from "./eta-http";
import { PLAN_ETA_SERVICE, PlanEtaController } from "./eta-nest";
import { createPlanEtaServices, type PlanEtaModuleContext, type PlanEtaModuleServices } from "./eta-services";
const files = ["authority", "eta-http", "eta-module", "eta-mysql", "eta-nest", "eta-operations", "eta-services"];
export const planEtaModule = {
  id: "plan-eta", createServices: createPlanEtaServices, http: MULTIMODAL_PLAN_ETA_HTTP,
  serviceHttp: {}, permissions: [
    { resource: "optimization", action: "read", name: "读取获权运输计划的预计到达" },
    { resource: "optimization", action: "manage", name: "保存原运输计划的到达观察" }
  ], openApiSchema: () => undefined,
  controllers: [PlanEtaController], providers: [{ provide: PLAN_ETA_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: PlanEtaModuleServices) {
      if (!service.planEtas) throw new Error("原计划ETA服务尚未装配"); return service.planEtas;
    } }],
  adminEntry: "admin/optimization/eta-pages.tsx",
  assets: ["admin/optimization/eta-pages.tsx", "admin/optimization/eta-editor.tsx", "admin/optimization/eta-shared.tsx",
    "src/optimization/README.md", "src/optimization/eta-schema.sql",
    ...files.flatMap(name => [`src/optimization/${name}.ts`, `dist/optimization/${name}.js`, `dist/optimization/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<PlanEtaModuleContext, PlanEtaModuleServices, typeof MULTIMODAL_PLAN_ETA_HTTP>;
