/** 原成团失败条件的静态贡献；复用原订单实例与后台，不新建调度器、退款账或事务。 */
import type { MultimodalService } from "../service";
import type { SubdomainModuleContribution } from "../subdomains/contracts";
import { MULTIMODAL_TRUNK_FAILURE_HTTP } from "./trunk-failure-http";
import { TrunkFailureController } from "./trunk-failure-nest";
import { trunkFailureOpenApiSchema } from "./trunk-failure-openapi";

type Context = Pick<MultimodalService, "orders">;
const files = ["contracts", "http", "receipts", "release", "share", "nest", "module", "openapi"].map(name => `orders/trunk-failure-${name}`);
export const trunkFailureModule = {
  id: "orders-trunk-failure", createServices: (context: Context): Context => ({ orders: context.orders }),
  http: MULTIMODAL_TRUNK_FAILURE_HTTP, serviceHttp: {}, permissions: [], openApiSchema: trunkFailureOpenApiSchema,
  controllers: [TrunkFailureController], providers: [], adminEntry: "admin/orders/index.tsx",
  assets: [...files, "waybills/trunk-failure-release"].flatMap(name => [`src/${name}.ts`, `dist/${name}.js`, `dist/${name}.d.ts`])
} as const satisfies SubdomainModuleContribution<Context, Context, typeof MULTIMODAL_TRUNK_FAILURE_HTTP>;
