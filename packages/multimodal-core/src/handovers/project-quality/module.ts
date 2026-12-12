/** 项目质检只读子域贡献；原Quality仍是唯一检验动作，根仅聚合来源路由、页面和资产。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { ProjectQualitySourcesPage } from "./contracts";
import { MULTIMODAL_PROJECT_QUALITY_HTTP } from "./http-contracts";
import { PROJECT_QUALITY_SOURCES_SERVICE, ProjectQualityController } from "./nest";
import { createProjectQualityServices, type ProjectQualityModuleContext, type ProjectQualityModuleServices } from "./services";
export { createProjectQualityServices, type ProjectQualityModuleContext, type ProjectQualityModuleServices } from "./services";
const files = ["contracts", "http-contracts", "http", "index", "ledger", "module", "nest", "service", "services", "source"];
export const projectQualityModule: SubdomainModuleContribution<ProjectQualityModuleContext, ProjectQualityModuleServices, typeof MULTIMODAL_PROJECT_QUALITY_HTTP> = {
  id: "project-quality", createServices: createProjectQualityServices, http: MULTIMODAL_PROJECT_QUALITY_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: schema => schema === ProjectQualitySourcesPage ? coreOpenApiSchema(schema) : undefined,
  controllers: [ProjectQualityController], providers: [{ provide: PROJECT_QUALITY_SOURCES_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: ProjectQualityModuleServices) { if (!service.projectQualitySources) throw new Error("原项目质检来源尚未装配"); return service.projectQualitySources; } }],
  adminEntry: "admin/handovers/project-quality/index.tsx",
  assets: ["src/handovers/project-quality/README.md", ...files.flatMap(name => [`src/handovers/project-quality/${name}.ts`, `dist/handovers/project-quality/${name}.js`, `dist/handovers/project-quality/${name}.d.ts`]),
    "admin/handovers/project-quality/index.tsx", "admin/handovers/project-quality/page.tsx"]
};
