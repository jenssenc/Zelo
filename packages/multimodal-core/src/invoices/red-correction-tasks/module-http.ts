/** 普通读入口沿原当前主体和票据范围；HTTP只转换数字分页，不新增红冲或资金动作。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { MultimodalSqlTransaction } from "../../postgres";
import type { InvoiceRedCorrectionTaskService } from "./service";
import { INVOICE_RED_CORRECTION_TASK_HTTP as HTTP } from "./http";

function numericQuery(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return input;
  const query = { ...input } as Record<string, unknown>;
  for (const key of ["offset", "limit"]) if (typeof query[key] === "string" && /^\d+$/.test(query[key])) query[key] = Number(query[key]);
  return query;
}
export function createInvoiceRedCorrectionHttpHandlers(service: InvoiceRedCorrectionTaskService<MultimodalSqlTransaction>) {
  return {
    invoiceRedCorrectionTasks(who: CorePrincipal, params: unknown, input: unknown) {
      const scope = HTTP.invoiceRedCorrectionTasks.params.parse(params);
      return service.page(who, scope.enterpriseId, HTTP.invoiceRedCorrectionTasks.query.parse(numericQuery(input)));
    },
    invoiceRedCorrectionTask(who: CorePrincipal, params: unknown) {
      const scope = HTTP.invoiceRedCorrectionTask.params.parse(params); return service.get(who, scope.enterpriseId, scope.recordId);
    },
    invoiceRedCorrectionTaskHistory(who: CorePrincipal, params: unknown) {
      const scope = HTTP.invoiceRedCorrectionTaskHistory.params.parse(params); return service.history(who, scope.enterpriseId, scope.recordId);
    }
  };
}
