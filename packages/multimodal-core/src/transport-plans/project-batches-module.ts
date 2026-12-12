/** 项目批次子域静态贡献；复用既有项目页和收据，根只登记声明、工厂、控制器与资产。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import { RestructureProjectCargo } from "./project-contracts";
import { MULTIMODAL_PROJECT_BATCHES_HTTP } from "./project-batches-http";
import { PROJECT_BATCHES_SERVICE, ProjectBatchesController } from "./project-batches-nest";
import { createProjectBatchesServices, type ProjectBatchesContext, type ProjectBatchesServices } from "./project-batches-services";
export { createProjectBatchesServices, type ProjectBatchesContext, type ProjectBatchesServices } from "./project-batches-services";
const files = ["project-batches", "project-batches-services", "project-batches-http", "project-batches-nest", "project-batches-module"];
export const projectBatchesModule: SubdomainModuleContribution<ProjectBatchesContext, ProjectBatchesServices, typeof MULTIMODAL_PROJECT_BATCHES_HTTP> = {
  id: "project-batches", createServices: createProjectBatchesServices, http: MULTIMODAL_PROJECT_BATCHES_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: schema => schema === RestructureProjectCargo ? coreOpenApiSchema(schema) : undefined,
  controllers: [ProjectBatchesController], providers: [{ provide: PROJECT_BATCHES_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: ProjectBatchesServices) { if (!service.projectBatches) throw new Error("原项目批次服务尚未装配"); return service.projectBatches; } }],
  adminEntry: "admin/transport-plans/project.tsx",
  assets: [...files.flatMap(name => ["src/transport-plans/" + name + ".ts", "dist/transport-plans/" + name + ".js", "dist/transport-plans/" + name + ".d.ts"]),
    "admin/transport-plans/project-batches.tsx"]
};
