/** 原银行凭证模块的根声明贡献；领域方法仍由原模块持有，不增加账表、权限或后台页面。 */
import type { z } from "zod";
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { PreviewMovementImport } from "../settlements/movement-import/contracts";
import type { SubdomainModuleContribution } from "./contracts";
import { SETTLEMENT_MOVEMENT_IMPORT_HTTP } from "./movement-import-http";
import { SettlementMovementImportController } from "./movement-import-nest";
import { createSettlementMovementImportServices, type SettlementMovementImportContext,
  type SettlementMovementImportServices } from "./movement-import-services";

const domainFiles = ["contracts", "service", "http", "index"];
const rootFiles = ["movement-import-services", "movement-import-http", "movement-import-nest", "movement-import-module"];
export const settlementMovementImportModule = {
  id: "finance-bank-voucher-import", createServices: createSettlementMovementImportServices,
  http: SETTLEMENT_MOVEMENT_IMPORT_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
    if (schema !== PreviewMovementImport) return;
    // 预检允许保留格式错误的原始行；保存仍使用原严格单行合同，不改公共转换器。
    const result = coreOpenApiSchema(PreviewMovementImport.omit({ rows: true })), rows = PreviewMovementImport.shape.rows;
    (result.properties as Record<string, unknown>).rows = { type: "array", items: {},
      minItems: rows._def.minLength?.value, maxItems: rows._def.maxLength?.value };
    result.required = [...((result.required as string[] | undefined) ?? []), "rows"];
    return result;
  },
  controllers: [SettlementMovementImportController], providers: [], adminEntry: "admin/settlements/movement-import.tsx",
  assets: ["src/settlements/movement-import/README.md", "admin/settlements/movement-import.tsx",
    "admin/settlements/movement-import-csv.ts", "admin/settlements/movement-import-save.ts", "admin/settlements/movement-import-recovery.ts",
    ...domainFiles.flatMap(name => [`src/settlements/movement-import/${name}.ts`, `dist/settlements/movement-import/${name}.js`, `dist/settlements/movement-import/${name}.d.ts`]),
    ...rootFiles.flatMap(name => [`src/subdomains/${name}.ts`, `dist/subdomains/${name}.js`, `dist/subdomains/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<SettlementMovementImportContext, SettlementMovementImportServices, typeof SETTLEMENT_MOVEMENT_IMPORT_HTTP>;
