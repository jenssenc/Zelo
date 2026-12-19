/** 普通待办贡献根已有实例、只读路由和固定资产；不发布Agent或增加消息、Task与权限。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import type { MultimodalEventConsumerService } from "./service";
import { MULTIMODAL_EVENT_WORK_ITEMS_HTTP } from "./http";
import { EventWorkItemsController } from "./nest";

export interface EventWorkItemsModuleContext { readonly eventConsumers: MultimodalEventConsumerService }
const modules = ["contracts", "identifiers", "ports", "service", "postgres", "natives", "receipt-sources", "orders", "governance", "supervision", "services", "http", "nest", "module", "index"];
export const eventWorkItemsModule = {
  id: "communications-work-items",
  createServices: (context: EventWorkItemsModuleContext): EventWorkItemsModuleContext => ({ eventConsumers: context.eventConsumers }),
  http: MULTIMODAL_EVENT_WORK_ITEMS_HTTP,
  serviceHttp: {},
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [EventWorkItemsController],
  providers: [],
  adminEntry: "admin/communications/index.tsx",
  assets: ["src/communications/work-items/README.md",
    ...modules.flatMap(name => [`src/communications/work-items/${name}.ts`, `dist/communications/work-items/${name}.js`, `dist/communications/work-items/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<EventWorkItemsModuleContext, EventWorkItemsModuleContext, typeof MULTIMODAL_EVENT_WORK_ITEMS_HTTP>;
