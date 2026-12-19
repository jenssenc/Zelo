/** 作为静态子域挂载。根配置独立授权仓储、原操作号类型、正式迁移和前后台入口。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { DELIVERED_UNPACKING_HTTP } from "./http";
import { DELIVERED_UNPACKING_SERVICE, DeliveredUnpackingController } from "./nest";
import { createDeliveredUnpackingServices, type DeliveredUnpackingModuleContext, type DeliveredUnpackingModuleServices } from "./services";

const source = "handovers/delivered-unpacking/";
const files = ["contracts", "ports", "facts", "service", "postgres", "http", "services", "nest", "module", "client"];
export const deliveredUnpackingModule: SubdomainModuleContribution<DeliveredUnpackingModuleContext, DeliveredUnpackingModuleServices, typeof DELIVERED_UNPACKING_HTTP> = {
  id: "delivered-unpacking", createServices: createDeliveredUnpackingServices, http: DELIVERED_UNPACKING_HTTP, permissions: [], openApiSchema: () => undefined,
  controllers: [DeliveredUnpackingController], providers: [{ provide: DELIVERED_UNPACKING_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(services: DeliveredUnpackingModuleServices) {
      if (!services.deliveredUnpacking) throw new Error("原开箱授权服务尚未装配"); return services.deliveredUnpacking;
    } }],
  adminEntry: "admin/handovers/delivered-unpacking.tsx",
  assets: [...files.flatMap(name => [`src/${source}${name}.ts`, `dist/${source}${name}.js`, `dist/${source}${name}.d.ts`]), "admin/handovers/delivered-unpacking.tsx"],
};
