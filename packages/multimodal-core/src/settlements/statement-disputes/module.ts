/** 静态贡献逐行对账服务、集中路由与原后台页面；正式迁移、仓储登记及宿主组合由中心提供。 */
import { MULTIMODAL_HTTP_SERVICE } from "../../subdomains/http-runtime";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { STATEMENT_DISPUTE_HTTP } from "./http";
import { STATEMENT_DISPUTE_SERVICE, StatementDisputeController } from "./nest";
import { createStatementDisputeServices, type StatementDisputeModuleContext, type StatementDisputeModuleServices } from "./services";
const files = ["authority", "client", "contracts", "exposure", "http", "index", "integrity", "invoice-changes", "line-decisions", "module", "mysql", "nest", "operations", "ports", "service", "services"];
export const statementDisputeModule = {
  id: "finance-statement-disputes", createServices: createStatementDisputeServices,
  http: STATEMENT_DISPUTE_HTTP as typeof STATEMENT_DISPUTE_HTTP, serviceHttp: {}, permissions: [], openApiSchema: () => undefined,
  controllers: [StatementDisputeController], providers: [{ provide: STATEMENT_DISPUTE_SERVICE, inject: [MULTIMODAL_HTTP_SERVICE],
    useFactory(service: StatementDisputeModuleServices) {
      if (!service.statementDisputes) throw new Error("原企业服务尚未装配逐行对账子域"); return service.statementDisputes;
    } }],
  adminEntry: "admin/settlements/statement-disputes.tsx",
  assets: ["admin/settlements/statement-disputes.tsx", "src/settlements/statement-disputes/README.md", "src/settlements/statement-disputes/schema.sql",
    ...files.flatMap(name => [`src/settlements/statement-disputes/${name}.ts`, `dist/settlements/statement-disputes/${name}.js`, `dist/settlements/statement-disputes/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<StatementDisputeModuleContext, StatementDisputeModuleServices, typeof STATEMENT_DISPUTE_HTTP>;
