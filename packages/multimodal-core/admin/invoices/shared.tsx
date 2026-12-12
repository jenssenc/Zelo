/** 票据页面使用正式后台组件、请求和导航；文件仍由原公共文件服务接入。 */
import type { z } from "zod";
import { DataTableStatus } from "@rental-os/platform-admin/ui";
import { InvoiceAttachment } from "../../src/invoices/contracts";
export { at } from "../billing/shared";
export { destination, options, permit, useDirectoryNavigation as useInvoiceNavigation } from "../directory-shared";
export interface InvoiceAdminFiles {
  upload(file: File, context: { enterpriseId: string; signal: AbortSignal }): Promise<z.infer<typeof InvoiceAttachment>>;
  download(attachment: z.infer<typeof InvoiceAttachment>, context: { enterpriseId: string; signal: AbortSignal }): Promise<void>;
}
export const invoicePath = (enterpriseId: string, suffix: string) => `/enterprises/${encodeURIComponent(enterpriseId)}/invoices/${suffix}`;
export const invoiceStateLabels: Record<string, string> = { draft: "草稿", submitted: "已提交", returned: "已退回", approved: "已审核待开", issuing: "外部开具中",
  unknown: "原结果待核", completed: "已登记真实结果", failed: "已核明失败", withdrawn: "未外发已撤回", quarantined: "真实票据待核差异", matched: "已匹配业务", corrected: "原票已完成红字更正", voided: "依法作废", pending: "同号差异待核", resolved: "同号差异已核实" };
export function InvoiceStatus({ state }: { state: string }) {
  return <DataTableStatus variant="soft" tone={state === "matched" || state === "completed" ? "success" : state === "quarantined" || state === "unknown" ? "error" : ["draft", "submitted", "approved", "issuing"].includes(state) ? "warning" : "neutral"}>{invoiceStateLabels[state] ?? state}</DataTableStatus>;
}
