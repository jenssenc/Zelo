/** 原发布服务的增量读口贡献；不创建领域实例、权限、仓储、事务或作业，根宿主负责静态登记与去重。 */
import type { z } from "zod";
import type { MultimodalService } from "../../service";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_PUBLISHING_READ_HTTP } from "./module-http";
import { PublishingReadController } from "./nest";

export type PublishingReadModuleContext = Pick<MultimodalService, "publishing">;
const modules = ["module-http", "nest", "module"];
export const publishingReadModule = {
  id: "communications-publishing-reads",
  createServices: (context: PublishingReadModuleContext): PublishingReadModuleContext => ({ publishing: context.publishing }),
  http: MULTIMODAL_PUBLISHING_READ_HTTP,
  serviceHttp: {},
  permissions: [],
  // 原根转换器已处理NotificationContent等同源约束；这里保留schema身份，不另作投影。
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [PublishingReadController],
  providers: [],
  adminEntry: "admin/communications/publishing/index.tsx",
  assets: ["src/communications/publishing/README.md",
    ...modules.flatMap(name => [`src/communications/publishing/${name}.ts`, `dist/communications/publishing/${name}.js`, `dist/communications/publishing/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<PublishingReadModuleContext, PublishingReadModuleContext, typeof MULTIMODAL_PUBLISHING_READ_HTTP>;
