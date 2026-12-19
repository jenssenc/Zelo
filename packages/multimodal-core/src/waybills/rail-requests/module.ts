/** 请车静态子域贡献；复用原运输服务实例，根聚合Guard、controller及资产，不复制办理／恢复实现。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { waybillsOpenApiSchema } from "../openapi";
import { MULTIMODAL_RAILWAY_REQUESTS_HTTP } from "./http-contracts";
import { RAILWAY_REQUESTS_SERVICE, RailwayRequestsController } from "./nest";
import { createRailwayRequestsServices, type RailwayRequestsModuleContext, type RailwayRequestsModuleServices } from "./services";
export { createRailwayRequestsServices, type RailwayRequestsModuleContext, type RailwayRequestsModuleServices } from "./services";
const files = ["capacity", "cargo", "contracts", "facts", "failures", "gates", "http-contracts", "http", "index", "loading", "module", "nest", "persistence", "ports", "receipts", "service", "services", "source"];
export const railwayRequestsModule: SubdomainModuleContribution<RailwayRequestsModuleContext, RailwayRequestsModuleServices,
  typeof MULTIMODAL_RAILWAY_REQUESTS_HTTP> = {
  id: "railway-requests", createServices: createRailwayRequestsServices, http: MULTIMODAL_RAILWAY_REQUESTS_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: waybillsOpenApiSchema, controllers: [RailwayRequestsController],
  providers: [{ provide: RAILWAY_REQUESTS_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE], useFactory(service: RailwayRequestsModuleServices) {
    if (!service.railwayRequests) throw new Error("原铁路请车子域尚未装配"); return service.railwayRequests;
  } }],
  adminEntry: "admin/waybills/index.tsx",
  assets: ["src/waybills/rail-requests/README.md", ...files.flatMap(name => [`src/waybills/rail-requests/${name}.ts`, `dist/waybills/rail-requests/${name}.js`, `dist/waybills/rail-requests/${name}.d.ts`]),
    "src/transport-plans/booking-reservations.ts", "dist/transport-plans/booking-reservations.js", "dist/transport-plans/booking-reservations.d.ts",
    "admin/waybills/railway-requests.tsx", "admin/waybills/railway-request-forms.tsx", "admin/waybills/railway-request-facts.tsx", "admin/waybills/railway-request-operations.ts",
    "admin/waybills/railway-commission-origin.ts", "admin/waybills/railway-execution-origin.ts", "admin/waybills/railway-tracking-correction.ts", "admin/waybills/railway-tracking.tsx"]
};
