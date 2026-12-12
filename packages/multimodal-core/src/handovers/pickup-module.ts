/** 接回节点交接静态子域贡献；根只聚合声明、服务、控制器及资产，正式前进 SQL 由根核收。 */
import { handoversOpenApiSchema } from "./openapi";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../subdomains/http-runtime";
import { PickupHandoverPreparationQuery, PickupHandoverPreparation, PickupHandoverSuccessors, PickupHandoverSchema, SavePickupHandover, ConfirmPickupHandover } from "./contracts";
import { MULTIMODAL_PICKUP_HANDOVERS_HTTP } from "./pickup-http";
import { PICKUP_HANDOVERS_SERVICE, PickupHandoversController } from "./pickup-nest";
import { createPickupHandoverServices, type PickupHandoverModuleContext, type PickupHandoverModuleServices } from "./pickup-services";
export { createPickupHandoverServices, type PickupHandoverModuleContext, type PickupHandoverModuleServices } from "./pickup-services";
const files = ["project-pickup", "project-pickup-context", "project-pickup-ledger", "pickup-corrections", "pickup", "pickup-context", "pickup-ledger", "pickup-history", "pickup-http", "pickup-services", "pickup-nest", "pickup-module"];
export const pickupHandoversModule: SubdomainModuleContribution<PickupHandoverModuleContext, PickupHandoverModuleServices, typeof MULTIMODAL_PICKUP_HANDOVERS_HTTP> = {
  id: "pickup-handovers", createServices: createPickupHandoverServices, http: MULTIMODAL_PICKUP_HANDOVERS_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: schema => handoversOpenApiSchema(schema) ?? ([PickupHandoverPreparationQuery, PickupHandoverPreparation, PickupHandoverSuccessors, PickupHandoverSchema, SavePickupHandover, ConfirmPickupHandover].some(item => item === schema) ? coreOpenApiSchema(schema) : undefined),
  controllers: [PickupHandoversController], providers: [{ provide: PICKUP_HANDOVERS_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: PickupHandoverModuleServices) { if (!service.pickupHandovers) throw new Error("原节点交接服务尚未装配"); return service.pickupHandovers; } }],
  adminEntry: "admin/handovers/index.tsx",
  assets: [...files.flatMap(name => ["src/handovers/" + name + ".ts", "dist/handovers/" + name + ".js", "dist/handovers/" + name + ".d.ts"]), "admin/handovers/pickup-editor.tsx", "admin/handovers/pickup-successors.tsx"]
};
