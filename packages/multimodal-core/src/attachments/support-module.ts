/** 原客服附件静态贡献；复用唯一附件应用及公共受控运输。 */
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { SUPPORT_ATTACHMENT_HTTP, type SupportAttachmentServices } from "./support-http";
import { SupportAttachmentController } from "./support-nest";

export const supportAttachmentModule: SubdomainModuleContribution<SupportAttachmentServices, SupportAttachmentServices, typeof SUPPORT_ATTACHMENT_HTTP>
  & { readonly id: "attachments-support-cases" } = {
  id: "attachments-support-cases", createServices: (context: SupportAttachmentServices): SupportAttachmentServices => ({ attachments: context.attachments }),
  http: SUPPORT_ATTACHMENT_HTTP, serviceHttp: {}, permissions: [], openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [SupportAttachmentController], providers: [], adminEntry: "admin/communications/index.tsx",
  assets: ["support", "support-http", "support-nest", "support-module"].flatMap(name => [`src/attachments/${name}.ts`, `dist/attachments/${name}.js`, `dist/attachments/${name}.d.ts`])
} as const satisfies SubdomainModuleContribution<SupportAttachmentServices, SupportAttachmentServices, typeof SUPPORT_ATTACHMENT_HTTP>;
