/** 红冲待办唯一工厂；构造、原动作钩子、结清接点及迁移边界见本目录README。 */
import { InvoiceRedCorrectionTaskService } from "./service";
import type { InvoiceRedTaskOptions } from "./ports";
export function createInvoiceRedCorrectionTasks<Native extends object>(options: InvoiceRedTaskOptions<Native>) {
  return new InvoiceRedCorrectionTaskService(options);
}
export * from "./contracts";
export type { InvoiceRedTaskRepository, InvoiceRedTaskOptions, InvoiceRedTaskRepositories } from "./ports";
export { PostgresInvoiceRedTaskRepository } from "./postgres";
export { INVOICE_RED_CORRECTION_TASK_HTTP } from "./http";
