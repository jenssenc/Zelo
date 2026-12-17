/** 集中退款申请页贡献；原公共client办理与收据恢复组件负责确认和错误状态。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeAction, financeField, financeRoute, financeText } from "./shared";
export interface RefundApplicationsClientPort { load: ClientRoute["load"]; prepare: ClientAction["prepare"]; readReceipt: ClientAction["readReceipt"];
  loadApplication: ClientRoute["load"]; prepareWithdrawal: ClientAction["prepare"]; readWithdrawalReceipt: ClientAction["readReceipt"] }
export function refundApplicationsClientRoutes(port: RefundApplicationsClientPort): ClientContribution["routes"] {
  const id = "finance-refund-applications";
  return [financeRoute(id, financeText("退款申请", "Refund application"), port.load, [financeAction(id, "submit-refund-application", financeText("提交企业审核", "Submit for enterprise review"),
    [financeField("evidence", "申请依据与说明", "Application evidence", "textarea", 2000)], port.prepare, port.readReceipt)]),
    financeRoute("finance-refund-application", financeText("原退款申请", "Original refund application"), port.loadApplication,
      [financeAction("finance-refund-application", "withdraw-refund-application", financeText("撤回本人申请", "Withdraw my application"),
        [financeField("evidence", "撤回依据与说明", "Withdrawal evidence", "textarea", 2000)], port.prepareWithdrawal, port.readWithdrawalReceipt)])];
}
