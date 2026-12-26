/** 货主财务页面贡献；读取、准备、稳定操作号与收据均由原业务适配注入，不实现身份、HTTP或资金确认。 */
import type { ClientAction, ClientContribution, ClientRoute } from "@rental-os/platform-client-contracts";
import { financeAction as action, financeField as field, financeRoute as route, financeText as text } from "./shared";
export * from "./invoices";
export const FINANCE_CLIENT_ROUTES = { business: "finance-business", statement: "finance-statement", movement: "finance-movement",
  transfer: "finance-transfer", refund: "finance-refund-draft", benefits: "finance-benefits", paymentPrepare: "finance-payment-prepare", paymentOrder: "finance-payment-order" } as const;
export interface MultimodalFinanceClientPort {
  business: ClientRoute["load"];
  statement: ClientRoute["load"];
  movement: ClientRoute["load"];
  transfer: ClientRoute["load"];
  refund: ClientRoute["load"];
  benefits: ClientRoute["load"];
  prepareTransfer: ClientAction["prepare"];
  prepareRefundDraft: ClientAction["prepare"];
  prepareStatementConfirmation: ClientAction["prepare"];
  prepareStatementDispute: ClientAction["prepare"];
  prepareCouponClaim: ClientAction["prepare"];
  preparePointsExchange: ClientAction["prepare"];
  readSettlementReceipt: ClientAction["readReceipt"];
  readBenefitsReceipt: ClientAction["readReceipt"];
  paymentPreparation: ClientRoute["load"];
  paymentOrder: ClientRoute["load"];
  preparePayment: ClientAction["prepare"];
  preparePaymentConfirmation: ClientAction["prepare"];
  readPaymentReceipt: ClientAction["readReceipt"];
}
const evidence = field("evidence", "办理依据与说明", "Evidence and explanation", "textarea", 2000);
export function financeClientRoutes(port: MultimodalFinanceClientPort): ClientContribution["routes"] {
  return [
    route(FINANCE_CLIENT_ROUTES.business, text("费用与账单", "Charges and statements"), port.business),
    route(FINANCE_CLIENT_ROUTES.paymentPrepare, text("准备合同付款", "Prepare contract payment"), port.paymentPreparation, [
      action(FINANCE_CLIENT_ROUTES.paymentPrepare, "prepare-payment", text("保存付款方案", "Save payment plan"), [
        field("amount", "本次付款金额（元）", "Payment amount (CNY)", "text", 27), field("actualPayer", "实际付款人", "Actual payer", "text", 160),
        field("expiresAt", "方案有效期截止（含时区）", "Plan expires at with timezone", "text", 40), evidence
      ], port.preparePayment, port.readPaymentReceipt)
    ]),
    route(FINANCE_CLIENT_ROUTES.paymentOrder, text("核对付款明细", "Review payment items"), async (...args) => {
      const page = await port.paymentOrder(...args);
      // 原付款端口只为可确认的当前方案提供依据。没有依据时仍展示实际付款与核销进度。
      return page.actionBasis ? page : { ...page, availableActionIds: [] };
    }, [
      action(FINANCE_CLIENT_ROUTES.paymentOrder, "confirm-payment", text("确认逐项收款人与金额", "Confirm payees and amounts"), [evidence], port.preparePaymentConfirmation, port.readPaymentReceipt)
    ]),
    route(FINANCE_CLIENT_ROUTES.statement, text("核对账单", "Review statement"), port.statement, [
      action(FINANCE_CLIENT_ROUTES.statement, "confirm-statement", text("确认本方账单", "Confirm statement"), [evidence], port.prepareStatementConfirmation, port.readSettlementReceipt),
      action(FINANCE_CLIENT_ROUTES.statement, "dispute-statement", text("提出账单异议", "Dispute statement"), [evidence], port.prepareStatementDispute, port.readSettlementReceipt)
    ]),
    route(FINANCE_CLIENT_ROUTES.movement, text("款项与退款进度", "Payment and refund progress"), port.movement),
    route(FINANCE_CLIENT_ROUTES.transfer, text("提交转账凭证", "Submit transfer evidence"), port.transfer, [
      action(FINANCE_CLIENT_ROUTES.transfer, "submit-transfer", text("提交待核实凭证", "Submit for verification"), [
        field("amount", "转账金额（元）", "Amount (CNY)", "text", 27),
        field("actualPayer", "实际付款人", "Actual payer", "text", 160), field("occurredAt", "银行凭证发生时间（含时区）", "Bank transfer time with timezone", "text", 40),
        field("voucherEvidence", "原转账凭证引用与说明", "Original transfer evidence", "textarea", 2000)
      ], port.prepareTransfer, port.readSettlementReceipt)
    ]),
    route(FINANCE_CLIENT_ROUTES.refund, text("申请退款", "Request a refund"), port.refund, [
      action(FINANCE_CLIENT_ROUTES.refund, "create-refund-draft", text("保存退款草稿", "Save refund draft"), [
        field("amount", "所选原款项退款金额（元）", "Refund from the selected original payment (CNY)", "text", 27),
        field("reason", "退款原因", "Refund reason", "textarea", 300), evidence
      ], port.prepareRefundDraft, port.readSettlementReceipt)
    ]),
    route(FINANCE_CLIENT_ROUTES.benefits, text("我的优惠与积分", "My coupons and points"), async (request, scope, life) => {
      const page = await port.benefits(request, scope, life);
      // 原端口按企业、客户、券规则和积分规则匹配后才会给出所选方案。
      const action = request.params.offerKind === "claim" ? "claim-coupon"
        : request.params.offerKind === "exchange" ? "exchange-points" : undefined;
      return { ...page, availableActionIds: page.actionBasis && action && page.availableActionIds?.includes(action) !== false ? [action] : [] };
    }, [
      action(FINANCE_CLIENT_ROUTES.benefits, "claim-coupon", text("领取所选优惠券", "Claim selected coupon"), [], port.prepareCouponClaim, port.readBenefitsReceipt),
      action(FINANCE_CLIENT_ROUTES.benefits, "exchange-points", text("积分兑换所选优惠券", "Exchange points for selected coupon"), [], port.preparePointsExchange, port.readBenefitsReceipt)
    ])
  ];
}
