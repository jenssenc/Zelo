/** 物流材料静态子域贡献；根只聚合原服务、Guard声明和资产，不在根平铺办理或恢复实现。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import { MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP } from "./http-contracts";
import { transportEventDraftOpenApiSchema } from "./openapi";
import { TRANSPORT_EVENT_DRAFT_SERVICE, TransportEventDraftController } from "./nest";
import { createTransportEventDraftServices, type TransportEventDraftModuleContext, type TransportEventDraftModuleServices } from "./services";

const files = ["contracts", "http", "http-contracts", "index", "module", "mysql", "nest", "openapi", "ports", "rules", "service", "services", "submission"];
export const transportEventDraftModule: SubdomainModuleContribution<TransportEventDraftModuleContext, TransportEventDraftModuleServices,
  typeof MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP> = {
  id: "transport-event-drafts", createServices: createTransportEventDraftServices,
  http: MULTIMODAL_TRANSPORT_EVENT_DRAFT_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: transportEventDraftOpenApiSchema, controllers: [TransportEventDraftController],
  providers: [{ provide: TRANSPORT_EVENT_DRAFT_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: TransportEventDraftModuleServices) {
      if (!service.transportEventDrafts || !service.transportEventSubmissions) throw new Error("原物流材料子域服务尚未装配");
      return service.transportEventDrafts;
    } }],
  adminEntry: "admin/waybills/index.tsx",
  assets: ["src/waybills/event-drafts/schema.sql", "admin/waybills/event-drafts.tsx", "admin/waybills/event-draft-facts.tsx", "admin/waybills/event-operations.ts",
    ...files.flatMap(name => [`src/waybills/event-drafts/${name}.ts`, `dist/waybills/event-drafts/${name}.js`, `dist/waybills/event-drafts/${name}.d.ts`])]
};
