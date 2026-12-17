/** 已有草稿的人工确认入口；原客户动作组件负责确认、寿命和同号恢复。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeAction, financeField, financeRoute, financeText } from "./shared";
export interface InvoiceDraftSubmissionClientPort { load: ClientRoute["load"]; prepare: ClientAction["prepare"]; readReceipt: ClientAction["readReceipt"] }
export function invoiceDraftSubmissionClientRoutes(port: InvoiceDraftSubmissionClientPort): ClientContribution["routes"] {
  const id = "finance-invoice-draft-submit";
  return [financeRoute(id, financeText("提交开票草稿", "Submit invoice draft"), port.load, [financeAction(id, "submit-existing-invoice", financeText("提交企业审核", "Submit for enterprise review"),
    [financeField("evidence", "申请依据与说明", "Application evidence", "textarea", 2000)], port.prepare, port.readReceipt)])];
}
