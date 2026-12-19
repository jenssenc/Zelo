/** 纸签文件静态子域贡献；原附件服务只装配一次，文件准备不等于签收核验。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { DELIVERY_ATTACHMENT_HTTP, type DeliveryAttachmentServices } from "./delivery-http";
import { DeliveryAttachmentController } from "./delivery-nest";

export const deliveryAttachmentModule = {
  id: "attachments-delivery-receipts",
  createServices: (context: DeliveryAttachmentServices): DeliveryAttachmentServices => ({ attachments: context.attachments }),
  http: DELIVERY_ATTACHMENT_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [DeliveryAttachmentController], providers: [], adminEntry: "admin/exceptions/index.tsx",
  assets: ["delivery", "delivery-http", "delivery-nest", "delivery-module"]
    .flatMap(name => [`src/attachments/${name}.ts`, `dist/attachments/${name}.js`, `dist/attachments/${name}.d.ts`])
} as const satisfies SubdomainModuleContribution<DeliveryAttachmentServices, DeliveryAttachmentServices, typeof DELIVERY_ATTACHMENT_HTTP>;
