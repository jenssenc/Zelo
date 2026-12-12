/** 将原定时参加者与普通后台HTTP合入唯一子域目录，资产和权限沿原模块。 */
import { scheduledPublishingModule } from "./portal/scheduled-publishing/module";
import { PORTAL_SCHEDULING_HTTP } from "./portal-scheduling-http";
import { PortalSchedulingController } from "./portal-scheduling-nest";
import { portalSchedulingOpenApiSchema } from "./portal-scheduling-openapi";
const rootFiles = ["portal-scheduling-context", "portal-scheduling-access", "portal-scheduling-host", "portal-scheduling-http", "portal-scheduling-nest", "portal-scheduling-module", "portal-scheduling-openapi"];
export const portalSchedulingModule = { ...scheduledPublishingModule, http: PORTAL_SCHEDULING_HTTP,
  openApiSchema: portalSchedulingOpenApiSchema,
  controllers: [PortalSchedulingController], assets: [...scheduledPublishingModule.assets, "admin/portal/schedules.tsx",
    ...rootFiles.flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`])] } as const;
