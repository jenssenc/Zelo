/** 本方逐行账单反馈贡献；沿公共客户表单、原请求寿命与同号收据恢复，不新增执行渠道。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeAction, financeField, financeRoute, financeText } from "./shared";
export interface StatementDisputeClientPort { load: ClientRoute["load"]; loadDecision: ClientRoute["load"]; prepare: ClientAction["prepare"]; readReceipt: ClientAction["readReceipt"] }
export function statementDisputeClientRoutes(port: StatementDisputeClientPort): ClientContribution["routes"] {
  const review = "finance-statement-line-review", decision = "finance-statement-line-decision";
  return [financeRoute(review, financeText("账单认可与异议", "Statement review"), port.load),
    financeRoute(decision, financeText("逐行反馈账单", "Review statement lines"), port.loadDecision, [
      financeAction(decision, "decide-statement-lines", financeText("保存本次认可与异议", "Save this review"), [
        financeField("lines", "逐行认可金额与说明", "Line number, accepted amount and explanation", "textarea", 420000),
        financeField("evidence", "本次反馈依据", "Evidence for this review", "textarea", 2000)
      ], port.prepare, port.readReceipt)
    ])];
}
