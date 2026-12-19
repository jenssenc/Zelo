/** 原双磅文件静态贡献；复用唯一附件应用及公开原件运输。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { WEIGHING_ATTACHMENT_HTTP, type WeighingAttachmentServices } from "./weighing-http";
import { WeighingAttachmentController } from "./weighing-nest";
export const weighingAttachmentModule: SubdomainModuleContribution<WeighingAttachmentServices, WeighingAttachmentServices, typeof WEIGHING_ATTACHMENT_HTTP>
  & { readonly id: "attachments-handover-weighing" } = {
  id: "attachments-handover-weighing", createServices: (context: WeighingAttachmentServices): WeighingAttachmentServices => ({ attachments: context.attachments }),
  http: WEIGHING_ATTACHMENT_HTTP, serviceHttp: {}, permissions: [], openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [WeighingAttachmentController], providers: [], adminEntry: "admin/handovers/index.tsx",
  assets: ["weighing", "weighing-http", "weighing-nest", "weighing-module"].flatMap(name => [`src/attachments/${name}.ts`, `dist/attachments/${name}.js`, `dist/attachments/${name}.d.ts`])
} as const satisfies SubdomainModuleContribution<WeighingAttachmentServices, WeighingAttachmentServices, typeof WEIGHING_ATTACHMENT_HTTP>;
