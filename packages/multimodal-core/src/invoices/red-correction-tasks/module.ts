/** 红冲待办静态贡献普通读、后台与标准包资产；原动作及Native由中心提供。 */
import { coreOpenApiSchema } from "@rental-os/core-contracts";
import { z } from "zod";
import type { SubdomainModuleContribution } from "../../subdomains/contracts";
import { InvoiceRedCorrectionTask, InvoiceRedCorrectionTaskEvent, RedTaskHistory, RedTaskPage } from "./contracts";
import { INVOICE_RED_CORRECTION_TASK_HTTP } from "./http";
import { InvoiceRedCorrectionTaskController } from "./nest";
import { createInvoiceRedCorrectionServices, type InvoiceRedCorrectionModuleContext, type InvoiceRedCorrectionModuleServices } from "./services";

const modules = ["assessment", "changes", "contracts", "http", "index", "module", "module-http", "postgres", "nest", "ports", "service", "services"];
function invoiceRedCorrectionOpenApiSchema(schema: z.ZodTypeAny): Record<string, unknown> | undefined {
  // 只投影本域已登记的跨字段约束；业务读取仍使用含原superRefine的合同，未知effect仍交公共转换器拒绝。
  const task = () => ({ ...coreOpenApiSchema(InvoiceRedCorrectionTask.innerType()),
    description: "费用、租户和企业与首次及当前来源一致；首次来源须有红冲差额。pending等同当前阻断；resolved须核对完整且有核平时间。运行时仍校验原跨字段合同。",
    "x-multimodal-red-task-consistency": true });
  if (schema === InvoiceRedCorrectionTask) return task();
  if (schema === RedTaskPage) {
    const rows = new z.ZodArray({ ...RedTaskPage.shape.rows._def, type: InvoiceRedCorrectionTask.innerType() });
    const result = coreOpenApiSchema(RedTaskPage.extend({ rows }));
    (result.properties as Record<string, { items: Record<string, unknown> }>).rows.items = task();
    return result;
  }
  if (schema === RedTaskHistory) {
    const event = InvoiceRedCorrectionTaskEvent.extend({ record: InvoiceRedCorrectionTask.innerType() });
    const result = coreOpenApiSchema(new z.ZodArray({ ...RedTaskHistory._def, type: event }));
    (result.items as { properties: Record<string, unknown> }).properties.record = task();
    return result;
  }
  return undefined;
}
export const invoiceRedCorrectionModule = {
  id: "finance-invoice-red-correction-tasks", createServices: createInvoiceRedCorrectionServices,
  http: INVOICE_RED_CORRECTION_TASK_HTTP, serviceHttp: {}, permissions: [],
  openApiSchema: invoiceRedCorrectionOpenApiSchema,
  controllers: [InvoiceRedCorrectionTaskController], providers: [], adminEntry: "admin/invoices/red-correction-tasks.tsx",
  assets: ["admin/invoices/red-correction-tasks.tsx", "src/invoices/red-correction-tasks/README.md",
    ...modules.flatMap(name => [`src/invoices/red-correction-tasks/${name}.ts`, `dist/invoices/red-correction-tasks/${name}.js`, `dist/invoices/red-correction-tasks/${name}.d.ts`])]
} as const satisfies SubdomainModuleContribution<InvoiceRedCorrectionModuleContext, InvoiceRedCorrectionModuleServices, typeof INVOICE_RED_CORRECTION_TASK_HTTP>;
