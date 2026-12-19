/** 费用导入子域只贡献原服务、普通路由与既有工作台面板；不建账表、迁移或另一套费用算法。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import type { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { PreviewChargeImport } from "./contracts";
import { SETTLEMENT_CHARGE_IMPORT_HTTP } from "./module-http";
import { SettlementChargeImportController } from "./nest";
import { createSettlementChargeImportServices, type SettlementChargeImportContext, type SettlementChargeImportServices } from "./services";

const files = ["contracts", "service", "http", "index", "services", "module-http", "handlers", "nest", "module"];
export const settlementChargeImportModule = {
  id: "finance-charge-source-import", createServices: createSettlementChargeImportServices,
  http: SETTLEMENT_CHARGE_IMPORT_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
    if (schema !== PreviewChargeImport) return;
    // 预检须逐行返回原格式错误；保存仍用严格行合同，未知输入不代表可入账。
    const result = coreOpenApiSchema(PreviewChargeImport.omit({ rows: true })), rows = PreviewChargeImport.shape.rows;
    (result.properties as Record<string, unknown>).rows = { type: "array", items: {},
      minItems: rows._def.minLength?.value, maxItems: rows._def.maxLength?.value };
    result.required = [...((result.required as string[] | undefined) ?? []), "rows"];
    return result;
  },
  controllers: [SettlementChargeImportController], providers: [], adminEntry: "admin/settlements/charge-import.tsx",
  assets: ["src/settlements/charge-import/README.md", "admin/settlements/charge-import.tsx",
    "admin/settlements/charge-import-csv.ts", "admin/settlements/charge-import-save.ts",
    ...files.flatMap(name => [`src/settlements/charge-import/${name}.ts`, `dist/settlements/charge-import/${name}.js`, `dist/settlements/charge-import/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<SettlementChargeImportContext, SettlementChargeImportServices, typeof SETTLEMENT_CHARGE_IMPORT_HTTP>;
