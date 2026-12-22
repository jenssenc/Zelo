/** 用箱办理的静态子域贡献；根装配独立仓储、收据类型及前进迁移。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { CONTAINER_USAGE_HTTP } from "./http";
import { CONTAINER_USAGE_SERVICE, ContainerUsageController } from "./nest";
import { createContainerUsageServices, type ContainerUsageModuleContext, type ContainerUsageModuleServices } from "./services";

const source = "handovers/container-usage/";
const modules = ["contracts", "ports", "service", "postgres", "http", "services", "nest", "module"];
export const containerUsageModule: SubdomainModuleContribution<ContainerUsageModuleContext, ContainerUsageModuleServices, typeof CONTAINER_USAGE_HTTP> = {
  id: "container-usage", createServices: createContainerUsageServices, http: CONTAINER_USAGE_HTTP, permissions: [],
  openApiSchema: () => undefined, controllers: [ContainerUsageController],
  providers: [{ provide: CONTAINER_USAGE_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE], useFactory(services: ContainerUsageModuleServices) {
    if (!services.containerUsage) throw new Error("原用箱服务尚未装配"); return services.containerUsage;
  } }],
  adminEntry: "admin/handovers/container-usage.tsx",
  assets: [...modules.flatMap(name => [`src/${source}${name}.ts`, `dist/${source}${name}.js`, `dist/${source}${name}.d.ts`]), "admin/handovers/container-usage.tsx"],
};
