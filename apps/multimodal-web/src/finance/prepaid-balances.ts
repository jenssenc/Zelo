/** 余款读取、草稿与本方签名的客户页贡献；公共Client保留确认、原号和失应答恢复，财务执行仍归Core。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeAction, financeField, financeRoute, financeText } from "./shared";

export interface PrepaidBalancesClientPort {
  routes: Readonly<Record<"surplus" | "proposal" | "refund" | "records" | "record" | "confirm" | "cancel", string>>;
  actions: Readonly<Record<"prepare" | "refund" | "confirm" | "cancel", string>>;
  loadSurplus: ClientRoute["load"]; loadProposal: ClientRoute["load"]; loadRefund: ClientRoute["load"]; loadCarryovers: ClientRoute["load"];
  loadRecord: ClientRoute["load"]; loadConfirmation: ClientRoute["load"]; loadCancellation: ClientRoute["load"];
  prepareCarryover: ClientAction["prepare"]; prepareRefund: ClientAction["prepare"]; prepareConfirmation: ClientAction["prepare"]; prepareCancellation: ClientAction["prepare"];
  readCarryoverReceipt: ClientAction["readReceipt"]; readRefundReceipt: ClientAction["readReceipt"]; readConfirmationReceipt: ClientAction["readReceipt"]; readCancellationReceipt: ClientAction["readReceipt"];
}
export function prepaidBalancesClientRoutes(port: PrepaidBalancesClientPort): ClientContribution["routes"] {
  const { routes, actions } = port, evidence = financeField("evidence", "双方可见的原依据与说明", "Shared original evidence", "textarea", 2000);
  const amount = financeField("amount", "本次处置金额（元）", "Amount to dispose (CNY)", "text", 27);
  return [financeRoute(routes.surplus, financeText("本合同预收余款", "Original contract surplus"), port.loadSurplus),
    financeRoute(routes.records, financeText("本合同预收结转方案", "Original carryover proposals"), port.loadCarryovers),
    financeRoute(routes.record, financeText("原预收结转", "Original prepaid carryover"), port.loadRecord),
    financeRoute(routes.proposal, financeText("准备双签结转方案", "Prepare a carryover proposal"), port.loadProposal,
      [financeAction(routes.proposal, actions.prepare, financeText("保存双签结转方案", "Save the carryover proposal"), [amount, evidence], port.prepareCarryover, port.readCarryoverReceipt)]),
    financeRoute(routes.refund, financeText("准备原路退余款", "Prepare a surplus refund"), port.loadRefund,
      [financeAction(routes.refund, actions.refund, financeText("保存原退款草稿", "Save the original refund draft"),
        [amount, financeField("reason", "退还原因", "Refund reason", "text", 300), evidence], port.prepareRefund, port.readRefundReceipt)]),
    financeRoute(routes.confirm, financeText("确认本方结转方案", "Confirm the original proposal"), port.loadConfirmation,
      [financeAction(routes.confirm, actions.confirm, financeText("追加本方确认", "Append my confirmation"), [evidence], port.prepareConfirmation, port.readConfirmationReceipt)]),
    financeRoute(routes.cancel, financeText("撤回未执行方案", "Withdraw an unexecuted proposal"), port.loadCancellation,
      [financeAction(routes.cancel, actions.cancel, financeText("撤回原方案", "Withdraw the original proposal"), [evidence], port.prepareCancellation, port.readCancellationReceipt)])];
}
