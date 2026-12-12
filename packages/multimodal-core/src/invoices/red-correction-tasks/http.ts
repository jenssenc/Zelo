/** 待办HTTP只有原财务/监管/运营读取；自动登记参加原费用和票据动作，没有模型或HTTP红冲执行器。 */
import { z } from "zod";
import { InvoiceId } from "../contracts";
import { InvoiceRedCorrectionTask, RedTaskHistory, RedTaskPage, RedTaskQuery } from "./contracts";
const scope = z.object({ enterpriseId: InvoiceId }).strict(), record = scope.extend({ recordId: InvoiceId });
const base = { purpose: "business", startsNewBusiness: false, audience: "operator", permission: "invoices:read", method: "GET" } as const;
export const INVOICE_RED_CORRECTION_TASK_HTTP = {
  invoiceRedCorrectionTasks: { ...base, path: "enterprises/:enterpriseId/invoices/red-correction-tasks", params: scope,
    query: RedTaskQuery.omit({ business: true }), response: RedTaskPage, summary: "读取原销售费用的红冲待办及可见总数" },
  invoiceRedCorrectionTask: { ...base, path: "enterprises/:enterpriseId/invoices/red-correction-tasks/:recordId", params: record,
    response: InvoiceRedCorrectionTask, summary: "读取原红冲差额、当前额度和蓝红票引用" },
  invoiceRedCorrectionTaskHistory: { ...base, path: "enterprises/:enterpriseId/invoices/red-correction-tasks/:recordId/history", params: record,
    response: RedTaskHistory, summary: "读取红冲待办不可变版本和原操作引用" }
} as const;
