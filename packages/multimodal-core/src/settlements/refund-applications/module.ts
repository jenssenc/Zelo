/** 退款申请子域声明；原财务上下文、资金动作与客户权威由宿主提供，本模块只静态贡献入口。 */
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import type { z } from "zod";
import { MULTIMODAL_REFUND_APPLICATION_HTTP } from "./module-http";
import { RefundApplicationController } from "./nest";
import { createRefundApplicationServices, type RefundApplicationModuleContext, type RefundApplicationModuleServices } from "./services";

const modules = ["change-basis", "client", "closure", "contracts", "http", "index", "list-scope", "module", "module-http", "postgres", "nest", "operations", "ports", "receipts", "service", "services"];
export const refundApplicationModule = {
  id: "finance-refund-applications",
  createServices: createRefundApplicationServices,
  http: MULTIMODAL_REFUND_APPLICATION_HTTP,
  serviceHttp: {},
  // 沿既有settlements:read/prepare/self，不新增资金或跨企业经营权限。
  permissions: [],
  openApiSchema: (_schema: z.ZodTypeAny) => undefined,
  controllers: [RefundApplicationController],
  providers: [],
  adminEntry: "admin/settlements/refund-applications.tsx",
  assets: ["admin/settlements/refund-applications.tsx", "src/settlements/refund-applications/README.md",
    ...modules.flatMap(name => [`src/settlements/refund-applications/${name}.ts`, `dist/settlements/refund-applications/${name}.js`, `dist/settlements/refund-applications/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<RefundApplicationModuleContext, RefundApplicationModuleServices, typeof MULTIMODAL_REFUND_APPLICATION_HTTP>;
