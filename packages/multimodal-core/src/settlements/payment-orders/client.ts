/** 客户付款方案与确认复用公共请求、寿命和原收据；页面确认不等于支付、到账或核销。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientOperationReference, type ClientOperationResult, type ClientRoute } from "@rental-os/platform-client-contracts";
import { BusinessReference } from "../contracts";
import { ConfirmCustomerPayment, CustomerBusinessFinanceSchema, CustomerPaymentOrderSchema, CustomerSettlementReceiptLookupSchema, CustomerSettlementReceiptSchema, PrepareCustomerPayment } from "../customer-contracts";
import { chargeCollectionText, chargePaymentNeedsReview, ClientRecordId, customerPath, financeScope, financeSourceLabel, financeTarget, financeTimestamp, observedFinance, prepareFinance, readFinance, sameFinanceScope, type FinanceClientRequest } from "../client-shared";
import { readCustomerStatementDisputeView, statementPaymentText } from "../statement-disputes/client";
import { prepaidSurplusDestination } from "../prepaid-balances/client";
export const PAYMENT_CLIENT_ROUTES = { prepare: "finance-payment-prepare", order: "finance-payment-order" } as const;
const PrepareBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, business: BusinessReference, chargeId: ClientRecordId, accountId: ClientRecordId,
  statementId: ClientRecordId.optional() }).strict();
const ConfirmBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, id: ClientRecordId, revision: z.number().int().positive(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
export const paymentStateLabel = (state: string) => ({ prepared: "待确认方案", pending: "已确认待付", processing: "处理中", succeeded: "付款已核实", failed: "已核失败", closed: "已核关闭", unknown: "结果待核，原占额保留" }[state] ?? state);
export function createPaymentOrdersClientPort(http: FinanceClientRequest) {
  const targetFor = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (!(reference.routeId === PAYMENT_CLIENT_ROUTES.prepare && reference.actionId === "prepare-payment" && target.kind === "business"
      || reference.routeId === PAYMENT_CLIENT_ROUTES.order && reference.actionId === "confirm-payment" && target.kind === "payment-order")) throw new ClientError("denied");
    return target;
  };
  const project = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = targetFor(reference), receipt = CustomerSettlementReceiptSchema.parse(raw); sameFinanceScope(receipt, target);
    if (receipt.operationId !== reference.operationKey || receipt.kind !== "payment_order"
      || target.kind === "payment-order" && receipt.recordId !== target.id
      || target.kind === "business" && (receipt.business?.id !== target.id || target.businessKind && receipt.business?.kind !== target.businessKind)
      || receipt.state !== (target.kind === "business" ? "prepared" : "pending")) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: target.kind === "business" ? "付款方案已保存，请从费用与账单核对原方案后确认。" : "付款明细已确认；各项实际付款、到账和核销分别核实。" };
  };
  const readPaymentReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = targetFor(reference), lookup = CustomerSettlementReceiptLookupSchema.parse(await readFinance(http,
      `${customerPath(target)}/finance/operations/${reference.operationKey}`, scope, lifetime));
    return lookup.status === "recorded" ? project(lookup.receipt, reference) : { status: "unknown", reference };
  };
  const paymentPreparation: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), business = BusinessReference.parse({ kind: request.params.businessKind, id: request.params.businessId });
    const view = CustomerBusinessFinanceSchema.parse(await readFinance(http, `${customerPath(target)}/finance`, scope, lifetime, business));
    sameFinanceScope(view, target);
    if (view.business.id !== business.id || view.business.kind !== business.kind) throw new ClientError("unavailable");
    const charge = view.charges.find(value => value.id === ClientRecordId.parse(request.params.chargeId));
    const account = request.params.accountId ? view.accounts.find(value => value.id === ClientRecordId.parse(request.params.accountId)) : view.accounts[0];
    const statementId = request.params.statementId ? ClientRecordId.parse(request.params.statementId) : undefined;
    if (!charge || !account || charge.business.id !== business.id || charge.business.kind !== business.kind
      || !statementId && (charge.outstandingGross.startsWith("-") || charge.outstandingGross === "0.00")) throw new ClientError("unavailable");
    const statement = statementId ? view.statements.find(value => value.id === statementId) : undefined;
    let payment;
    if (statementId) {
      if (!statement || !["pending", "confirmed", "disputed"].includes(statement.state)) throw new ClientError("unavailable");
      sameFinanceScope(statement, target);
      const lines = statement.lines.filter(line => line.chargeId === charge.id);
      if (lines.length !== 1 || lines[0].business?.id !== business.id || lines[0].business.kind !== business.kind) throw new ClientError("unavailable");
      const review = await readCustomerStatementDisputeView(http, target, statementId, scope, lifetime, 0, 1);
      if (review.statement.revision !== statement.revision || review.statement.state !== statement.state) throw new ClientError("unavailable");
      payment = review.payment?.lines.find(line => line.chargeId === charge.id);
    }
    const params = { ...target, businessKind: business.kind, businessId: business.id, chargeId: charge.id, ...(statementId ? { statementId } : {}) };
    const needsReview = chargePaymentNeedsReview(charge.collection), canPrepare = !needsReview && (!statementId || Boolean(payment && payment.availableGross !== "0.00"));
    const movement = charge.collection?.status === "verify_original" ? charge.collection.reviewMovementId : null;
    return { title: statement ? "准备本账单费用付款" : "准备本合同付款", description: needsReview && charge.collection ? chargeCollectionText(charge.collection)
      : "核对实际收款企业、账户与费用后保存方案；确认后按所选企业付款并提交凭证。", emptyText: "",
      ...(canPrepare ? { actionBasis: JSON.stringify({ ...target, business, chargeId: charge.id, accountId: account.id, ...(statementId ? { statementId } : {}) }) }
        : { availableActionIds: [] }),
      items: [{ id: charge.id, title: charge.name, detail: `${statementId ? payment ? statementPaymentText(payment) : "本账单当前付款余额待核，暂不能准备付款" : `原费用待收 ${charge.outstandingGross} 元`}；${financeSourceLabel(charge)}。实际可付额由原服务核定。` },
        ...(movement && view.movements.some(current => current.id === movement) ? [{ id: "review-movement", title: "核对原收款凭证",
          destination: { routeId: "finance-movement", params: { ...target, id: movement } } }] : []),
        ...(statement ? [{ id: "statement", title: "查看本次费用的原账单", detail: financeSourceLabel(statement),
          destination: { routeId: "finance-statement", params: { ...target, id: statement.id } } }] : []),
        { id: "account", title: `所选收款账户 · ${account.accountName}`, detail: `${account.bankName} · ${account.accountNumber}` },
        ...view.accounts.filter(value => value.id !== account.id).map(value => ({ id: value.id, title: `改选 ${value.accountName}`, detail: `${value.bankName} · ${value.accountNumber}`,
          destination: { routeId: PAYMENT_CLIENT_ROUTES.prepare, params: { ...params, accountId: value.id } } })),
        { id: "business", title: "查看本合同费用与付款记录", destination: { routeId: "finance-business", params } }] };
  };
  const paymentOrder: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    const value = CustomerPaymentOrderSchema.parse(await readFinance(http, `${customerPath(target)}/finance/payments/${id}`, scope, lifetime));
    sameFinanceScope(value, target); if (value.id !== id) throw new ClientError("unavailable");
    const items: ClientItem[] = [{ id: "total", title: `本次合计 ${value.amount} 元`, detail: `付款人 ${value.actualPayer}；${financeSourceLabel(value)}；有效期 ${value.expiresAt}`, status: paymentStateLabel(value.state) },
      { id: "channel", title: value.channelStatus === "manual" ? "逐企业人工付款" : value.channelStatus === "ready" ? "渠道已核可用" : "渠道未连接", detail: value.unavailableReason ?? "逐销售方清偿原债务，合计展示不改变合同主体。" }];
    for (const item of value.items) {
      const params = { enterpriseId: item.enterpriseId, customerId: item.customerId, businessKind: item.business.kind, businessId: item.business.id };
      const debtStatus = item.adjustedReceipt
        ? `已核销 ${item.adjustedReceipt.allocatedAmount} 元；到账关联时，本合同未核销 ${item.adjustedReceipt.unallocatedAtLink} 元`
        : item.debtApplied ? "原债务已登记清偿" : "原债务尚未登记清偿";
      items.push({ id: item.id, title: `${item.sellerName} · ${item.amount} 元`, status: paymentStateLabel(item.state),
        detail: `${item.buyerName} → ${item.sellerName}；${item.account.bankName} · ${item.account.accountNumber}；付款 ${item.paymentConfirmedAt ?? "尚未核实"}；到账 ${item.settlementRecordedAt ?? "尚未核实"}；${debtStatus}`,
        destination: { routeId: "finance-business", params } });
      if (item.adjustedReceipt && item.receiptMovementId) items.push({ id: `surplus-${item.id}`, title: "核对本合同未核销余额",
        destination: prepaidSurplusDestination(params, item.business, item.receiptMovementId) });
      if (value.channelStatus === "manual" && item.state === "pending") items.push({ id: `transfer-${item.id}`, title: `向 ${item.sellerName} 付款后提交凭证`,
        destination: { routeId: "finance-transfer", params: { ...params, accountId: item.account.id } } });
    }
    return { title: "核对付款明细", description: "逐项核对销售方、债务与金额；确认方案不会代替银行付款或到账核实。", items, emptyText: "",
      ...(value.state === "prepared" && value.channelStatus !== "not_connected" ? { actionBasis: JSON.stringify({ ...target, id, revision: value.revision, fingerprint: value.confirmationFingerprint }) } : {}) };
  };
  return { paymentPreparation, paymentOrder, readPaymentReceipt,
    preparePayment: prepareFinance(http, PAYMENT_CLIENT_ROUTES.prepare, "prepare-payment", (request, values, operationId) => {
      const target = financeScope(request), basis = observedFinance(request, PrepareBasis); sameFinanceScope(basis, target);
      if (basis.chargeId !== request.params.chargeId || basis.business.id !== request.params.businessId || basis.business.kind !== request.params.businessKind
        || request.params.accountId && basis.accountId !== request.params.accountId
        || basis.statementId !== (request.params.statementId || undefined)) throw new ClientError("unavailable");
      return { target: { ...target, kind: "business", id: basis.business.id, businessKind: basis.business.kind }, path: `${customerPath(target)}/finance/payments`, body: PrepareCustomerPayment.parse({ operationId,
        actualPayer: values.actualPayer, channelId: null, expiresAt: financeTimestamp(values.expiresAt), evidence: values.evidence,
        items: [{ ...target, business: basis.business, accountId: basis.accountId, debts: [{ chargeId: basis.chargeId, statementId: basis.statementId ?? null, amount: values.amount }] }] }) };
    }, project, readPaymentReceipt),
    preparePaymentConfirmation: prepareFinance(http, PAYMENT_CLIENT_ROUTES.order, "confirm-payment", (request, values, operationId) => {
      const target = financeScope(request), basis = observedFinance(request, ConfirmBasis); sameFinanceScope(basis, target);
      if (basis.id !== request.params.id) throw new ClientError("unavailable");
      return { target: { ...target, kind: "payment-order", id: basis.id }, path: `${customerPath(target)}/finance/payments/${basis.id}/confirmation`,
        body: ConfirmCustomerPayment.parse({ operationId, expectedRevision: basis.revision, confirmationFingerprint: basis.fingerprint, evidence: values.evidence }) };
    }, project, readPaymentReceipt) };
}
