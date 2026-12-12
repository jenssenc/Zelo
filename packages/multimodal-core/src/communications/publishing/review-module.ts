/** 通知审核的增量子域仅引用根已创建服务；不创建另一服务、事务、权限或操作账。 */
import type { z } from "zod";
import type { MultimodalService } from "../../service";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { MULTIMODAL_NOTIFICATION_REVIEW_HTTP } from "./review-http";
import { NotificationReviewController } from "./review-nest";

export type NotificationReviewModuleContext = Pick<MultimodalService, "publishing">;
const modules = ["review-http", "review-nest", "review-module"];
export const notificationReviewModule = {
  id: "communications-notification-review",
  createServices: (context: NotificationReviewModuleContext): NotificationReviewModuleContext => ({ publishing: context.publishing }),
  http: MULTIMODAL_NOTIFICATION_REVIEW_HTTP,
  serviceHttp: {},
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [NotificationReviewController],
  providers: [],
  adminEntry: "admin/communications/publishing/index.tsx",
  assets: ["src/communications/publishing/README.md",
    ...modules.flatMap(name => [`src/communications/publishing/${name}.ts`, `dist/communications/publishing/${name}.js`, `dist/communications/publishing/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<NotificationReviewModuleContext, NotificationReviewModuleContext, typeof MULTIMODAL_NOTIFICATION_REVIEW_HTTP>;
