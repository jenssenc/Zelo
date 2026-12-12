/** 双磅静态子域贡献；从原交接服务取得实例，根只聚合原Guard、薄控制器与资产。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { MULTIMODAL_HANDOVER_WEIGHING_HTTP } from "./http-contracts";
import { HANDOVER_WEIGHING_SERVICE, HandoverWeighingController } from "./nest";
import { handoverWeighingOpenApiSchema } from "./openapi";

import { createHandoverWeighingServices, type HandoverWeighingModuleContext, type HandoverWeighingModuleServices } from "./services";
export { createHandoverWeighingServices, type HandoverWeighingModuleContext, type HandoverWeighingModuleServices } from "./services";
const files = ["contracts", "http-contracts", "http", "index", "module", "nest", "openapi", "ports", "preview-contracts", "rules", "service", "services"];
export const handoverWeighingModule: SubdomainModuleContribution<HandoverWeighingModuleContext, HandoverWeighingModuleServices,
  typeof MULTIMODAL_HANDOVER_WEIGHING_HTTP> = {
  id: "handover-weighing", createServices: createHandoverWeighingServices, http: MULTIMODAL_HANDOVER_WEIGHING_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: handoverWeighingOpenApiSchema,
  controllers: [HandoverWeighingController], providers: [{ provide: HANDOVER_WEIGHING_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: HandoverWeighingModuleServices) { if (!service.handoverWeighing) throw new Error("原交接双磅实例尚未装配"); return service.handoverWeighing; } }],
  adminEntry: "admin/handovers/index.tsx",
  assets: ["src/handovers/weighing/README.md", ...files.flatMap(name => [`src/handovers/weighing/${name}.ts`, `dist/handovers/weighing/${name}.js`, `dist/handovers/weighing/${name}.d.ts`]),
    "admin/handovers/weighing/fields.tsx", "admin/handovers/weighing/facts.tsx", "admin/handovers/weighing/preview.tsx",
    ...["measurement-tolerance-contracts", "measurement-tolerances"].flatMap(name => [`src/orders/${name}.ts`, `dist/orders/${name}.js`, `dist/orders/${name}.d.ts`])]
};
