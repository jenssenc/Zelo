/** 原根客服草稿实例的静态贡献；不重复创建领域服务、发送参加者、事务、权限或后台组件。 */
import type { z } from "zod";
import type { MultimodalService } from "../../service";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP } from "./module-http";
import { SupportReplyDraftController } from "./nest";

export type SupportReplyDraftModuleContext = Pick<MultimodalService, "supportReplyDrafts">;
const modules = ["module-http", "nest", "module"];
export const supportReplyDraftModule = {
  id: "communications-support-reply-drafts",
  createServices: (context: SupportReplyDraftModuleContext): SupportReplyDraftModuleContext => ({ supportReplyDrafts: context.supportReplyDrafts }),
  http: MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP,
  serviceHttp: {},
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [SupportReplyDraftController],
  providers: [],
  adminEntry: "admin/communications/drafts/index.tsx",
  assets: ["src/communications/support-drafts/README.md",
    ...modules.flatMap(name => [`src/communications/support-drafts/${name}.ts`, `dist/communications/support-drafts/${name}.js`, `dist/communications/support-drafts/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<SupportReplyDraftModuleContext, SupportReplyDraftModuleContext, typeof MULTIMODAL_SUPPORT_REPLY_DRAFT_HTTP>;
