/** 本人财务页面与动作适配：金额及可退额来自原服务，准备不核销、不确认到账，不执行退款。 */
import { z } from "zod";
import { STATEMENT_DISPUTE_CLIENT_ROUTE } from "./statement-disputes/client";
import { ClientError, type ClientAction, type ClientItem, type ClientOperationReference, type ClientOperationResult, type ClientPageRequest, type ClientRoute } from "@rental-os/platform-client-contracts";
import { BusinessReference } from "./contracts";
import { createPaymentOrdersClientPort, PAYMENT_CLIENT_ROUTES, paymentStateLabel } from "./payment-orders/client";
import { prepaidSurplusDestination } from "./prepaid-balances/client";
import { CreateCustomerRefundDraft, CustomerBusinessFinanceSchema, CustomerMovementSchema, CustomerRefundChoiceSchema, CustomerSettlementReceiptLookupSchema,
  CustomerSettlementReceiptSchema, CustomerStatementDecision, CustomerStatementSchema, SubmitCustomerTransfer } from "./customer-contracts";
import { chargeCollectionText, chargePaymentNeedsReview, ClientRecordId, customerPath, financeScope, financeSourceLabel, financeTarget, financeTimestamp, observedFinance, prepareFinance, readFinance,
  sameFinanceScope, type FinanceClientRequest } from "./client-shared";
export type { FinanceClientRequest } from "./client-shared";
export const SETTLEMENT_CLIENT_ROUTES = { business: "finance-business", statement: "finance-statement", movement: "finance-movement", transfer: "finance-transfer", refund: "finance-refund-draft" } as const;
const routes = SETTLEMENT_CLIENT_ROUTES;
const state: Record<string, string> = { pending: "待核实", unknown: "结果待核", confirmed: "已确认", rejected: "已拒绝", draft: "草稿", reserved: "已占用待退款", succeeded: "已退款", failed: "确定失败", cancelled: "已取消", issued: "待双方确认", disputed: "存在异议", superseded: "已替代" };
const TargetBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, recordId: ClientRecordId, revision: z.number().int().positive() }).strict();
const TransferBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, business: BusinessReference, accountId: ClientRecordId }).strict();
const RefundBasis = CustomerRefundChoiceSchema.extend({ enterpriseId: ClientRecordId, customerId: ClientRecordId, movementId: ClientRecordId }).strict();
const businessReference = (request: ClientPageRequest) => BusinessReference.parse({ kind: request.params.businessKind, id: request.params.businessId });
const money = (value: string) => `${value} 元`;
export function createSettlementsClientPort(http: FinanceClientRequest) {
  const finance = async (request: ClientPageRequest, scope: Parameters<ClientRoute["load"]>[1], lifetime: Parameters<ClientRoute["load"]>[2]) => {
    const target = financeScope(request), business = businessReference(request);
    const value = CustomerBusinessFinanceSchema.parse(await readFinance(http, `${customerPath(target)}/finance`, scope, lifetime, business));
    sameFinanceScope(value, target);
    if (value.business.kind !== business.kind || value.business.id !== business.id) throw new ClientError("unavailable"); return value;
  };
  const movement = async (request: ClientPageRequest, scope: Parameters<ClientRoute["load"]>[1], lifetime: Parameters<ClientRoute["load"]>[2]) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    const value = CustomerMovementSchema.parse(await readFinance(http, `${customerPath(target)}/finance/movements/${id}`, scope, lifetime));
    if (value.id !== id) throw new ClientError("unavailable"); return value;
  };
  const referenceTarget = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    const allowed = reference.routeId === routes.statement && ["confirm-statement", "dispute-statement"].includes(reference.actionId) && target.kind === "statement"
      || reference.routeId === routes.transfer && reference.actionId === "submit-transfer" && target.kind === "business"
      || reference.routeId === routes.refund && reference.actionId === "create-refund-draft" && target.kind === "movement";
    if (!allowed) throw new ClientError("denied"); return target;
  };
  const project = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = referenceTarget(reference), receipt = CustomerSettlementReceiptSchema.parse(raw); sameFinanceScope(receipt, target);
    const kind = target.kind === "statement" ? "statement" : target.kind === "business" ? "movement" : "refund";
    if (receipt.operationId !== reference.operationKey || receipt.kind !== kind || kind === "statement" && receipt.recordId !== target.id
      || kind === "movement" && (receipt.business?.id !== target.id || target.businessKind && receipt.business?.kind !== target.businessKind)
      || kind === "refund" && receipt.movementId !== target.id) throw new ClientError("unavailable");
    const matchesAction = reference.actionId === "confirm-statement" ? ["pending", "confirmed"].includes(receipt.state) && receipt.customerConfirmed
      : reference.actionId === "dispute-statement" ? receipt.state === "disputed"
      : reference.actionId === "submit-transfer" ? receipt.state === "pending" : receipt.state === "draft";
    if (!matchesAction) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: kind === "refund" ? "退款草稿已保存，可提交企业审核。" : kind === "movement" ? "转账凭证已提交，实际到账仍须原财务核实。" : "本方对账办理结果已记录。" };
  };
  const readSettlementReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = referenceTarget(reference), lookup = CustomerSettlementReceiptLookupSchema.parse(await readFinance(http,
      `${customerPath(target)}/finance/operations/${reference.operationKey}`, scope, lifetime));
    return lookup.status === "recorded" ? project(lookup.receipt, reference) : { status: "unknown", reference };
  };
  const statement: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), id = ClientRecordId.parse(request.params.id);
    const value = CustomerStatementSchema.parse(await readFinance(http, `${customerPath(target)}/finance/statements/${id}`, scope, lifetime));
    sameFinanceScope(value, target); if (value.id !== id) throw new ClientError("unavailable");
    return { title: "核对账单", description: `${value.sellerName} → ${value.buyerName}；账单金额 ${money(value.amount)}`,
      actionBasis: JSON.stringify({ ...target, recordId: id, revision: value.revision }), emptyText: "账单暂无费用。",
      items: [{ id: "line-review", title: "核对付款余额与逐行异议", destination: { routeId: STATEMENT_DISPUTE_CLIENT_ROUTE, params: { ...target, id } } },
        { id: "state", title: "当前状态", detail: state[value.state] ?? value.state },
        { id: "source", title: "账单资料", detail: financeSourceLabel(value) },
        { id: "owner", title: "企业确认", detail: value.ownerConfirmation ? `${value.ownerConfirmation.name} · ${value.ownerConfirmation.at}` : "尚未确认" },
        { id: "customer", title: "本方确认", detail: value.customerConfirmation ? `${value.customerConfirmation.name} · ${value.customerConfirmation.at}` : "尚未确认" },
        ...(value.dispute ? [{ id: "dispute", title: "原账单异议", detail: value.dispute }] : []),
        ...value.lines.map(line => ({ id: line.chargeId, title: line.chargeName ?? "费用名称未记录",
          detail: `${money(line.amount)}；${line.chargeRevision === null ? "原费用依据未记录" : `费用依据${financeSourceLabel({ revision: line.chargeRevision, sourceUpdatedAt: line.chargeSourceUpdatedAt })}`}`,
          ...(line.business ? { destination: { routeId: routes.business,
            params: { ...target, businessKind: line.business.kind, businessId: line.business.id } } } : {}) }))] };
  };
  const business: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await finance(request, scope, lifetime), target = financeScope(request), params = { ...target, businessKind: value.business.kind, businessId: value.business.id };
    const items: ClientItem[] = value.charges.map(line => {
      const movement = line.collection?.status === "verify_original" ? line.collection.reviewMovementId : null;
      return { id: line.id, title: line.name, detail: `含税 ${money(line.amounts.gross)}；已核销 ${money(line.settledGross)}；待收 ${money(line.outstandingGross)}；${line.dueAt ? `到期 ${line.dueAt}` : "到期日待核实"}；费用${financeSourceLabel(line)}；余额来源更新 ${line.balanceSource.sourceUpdatedAt ?? "未记录"}`,
        ...(line.collection ? { status: chargeCollectionText(line.collection) } : {}),
        ...(movement && value.movements.some(current => current.id === movement) ? { destination: { routeId: routes.movement, params: { ...target, id: movement } } } : {}) };
    });
    items.push(...value.charges.filter(line => !line.outstandingGross.startsWith("-") && line.outstandingGross !== "0.00"
      && !chargePaymentNeedsReview(line.collection)).map(line => ({ id: `pay-${line.id}`, title: `准备付款 · ${line.name}`,
      destination: { routeId: PAYMENT_CLIENT_ROUTES.prepare, params: { ...params, chargeId: line.id } } })),
    ...value.paymentItems.map(line => ({ id: `payment-${line.id}`, title: `付款方案 · ${line.sellerName}`, detail: `${money(line.amount)}；${financeSourceLabel(line)}；到账 ${line.settlementRecordedAt ?? "尚未核实"}`, status: paymentStateLabel(line.state),
      ...(line.ownerCustomerId ? { destination: { routeId: PAYMENT_CLIENT_ROUTES.order, params: { enterpriseId: line.ownerEnterpriseId, customerId: line.ownerCustomerId, id: line.orderId } } } : {}) })),
    ...value.statements.map(line => ({ id: `statement-${line.id}`, title: "费用对账单", detail: `${money(line.amount)}；${financeSourceLabel(line)}`, status: state[line.state] ?? line.state,
      destination: { routeId: routes.statement, params: { ...target, id: line.id } } })),
    ...value.movements.map(line => ({ id: `movement-${line.id}`, title: "原收款及退款", detail: `${money(line.amount)}；${financeSourceLabel(line)}`, status: state[line.state] ?? line.state,
      destination: { routeId: routes.movement, params: { ...target, id: line.id } } })),
    ...value.refunds.map(line => ({ id: `refund-${line.id}`, title: "退款申请", detail: `${money(line.amount)}；${line.reason}；${financeSourceLabel(line)}`, status: state[line.state] ?? line.state })),
    ...value.accounts.map(account => ({ id: `account-${account.id}`, title: `提交转账凭证 · ${account.accountName}`, detail: `${account.bankName} · ${account.accountNumber}`,
      destination: { routeId: routes.transfer, params: { ...params, accountId: account.id } } })),
    { id: "invoices", title: "本业务发票", destination: { routeId: "finance-invoices", params } },
    { id: "benefits", title: "本客户优惠与积分", destination: { routeId: "finance-benefits", params: target } });
    return { title: "费用与账单", items, emptyText: "尚无已确认费用或款项；这不表示业务金额为零。" };
  };
  const loadMovement: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await movement(request, scope, lifetime), target = financeScope(request), items: ClientItem[] = [
      { id: "payment", title: "原款项", detail: `${money(value.amount)} · ${value.actualPayer} → ${value.actualPayee} · ${value.occurredAt}`, status: state[value.state] ?? value.state },
      { id: "source", title: "款项资料", detail: financeSourceLabel(value) },
      { id: "balance", title: "原账余额", detail: `未核销可用 ${value.availableAmount === null ? "待核" : money(value.availableAmount)}；已退 ${money(value.refundedAmount)}；退款占用 ${money(value.reservedRefundAmount)}；来源更新 ${value.balanceSource.sourceUpdatedAt ?? "未记录"}` },
      { id: "funding", title: "退款资金", detail: `资金上限 ${value.state === "confirmed" ? money(value.funding.availableForRefund) : "待核"}；来源更新 ${value.funding.sourceUpdatedAt ?? "未记录"}` }];
    for (const line of value.allocations) items.push({ id: line.id, title: line.kind === "allocate" ? "费用核销" : "原核销冲回", detail: `${money(line.amount)}；${financeSourceLabel(line)}` });
    if (value.state === "confirmed") {
      const choices = value.refundChoices ?? [];
      for (const choice of choices) items.push({ id: `refund-basis-${choice.sourceId}`, title: choice.allocationId ? "按已核准依据申请费用退款" : "按已核准依据申请未核销款项退款",
        detail: `可申请 ${money(choice.maximumAmount)}；财务核准 ${choice.confirmedAt}`, destination: { routeId: routes.refund,
          params: { ...target, id: value.id, sourceId: choice.sourceId, ...(choice.allocationId ? { allocationId: choice.allocationId } : {}) } } });
      if (!choices.length && value.funding.availableForRefund !== "0.00") items.push({ id: "refund-awaiting-basis", title: "暂无可申请的退款依据",
        detail: "请联系原收款企业财务核对本合同的变更和可退金额。" });
      if (value.business && value.funding.availableForRefund !== "0.00") items.push({ id: "prepaid-surplus", title: "核对本合同预收余款",
        destination: prepaidSurplusDestination(target, value.business, value.id) });
    }
    return { title: "款项与退款进度", items, emptyText: "暂无核销。" };
  };
  const transfer: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await finance(request, scope, lifetime), target = financeScope(request), accountId = ClientRecordId.parse(request.params.accountId), account = value.accounts.find(item => item.id === accountId);
    if (!account) throw new ClientError("unavailable");
    return { title: "提交转账凭证", description: "请核对所选原收款账户；提交凭证后由企业核实实际到账。", emptyText: "", actionBasis: JSON.stringify({ ...target, business: value.business, accountId }),
      items: [{ id: accountId, title: account.accountName, detail: `${account.bankName} · ${account.accountNumber} · 人民币` }] };
  };
  const refund: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await movement(request, scope, lifetime), target = financeScope(request), allocationId = request.params.allocationId ? ClientRecordId.parse(request.params.allocationId) : null;
    const sourceId = ClientRecordId.parse(request.params.sourceId);
    const choice = value.refundChoices?.find(line => line.sourceId === sourceId && line.allocationId === allocationId);
    if (value.state !== "confirmed" || !choice || choice.maximumAmount === "0.00") throw new ClientError("unavailable");
    return { title: "申请退款", description: "保存后可提交企业审核。", emptyText: "", actionBasis: JSON.stringify({ ...target, movementId: value.id, ...choice }),
      items: [{ id: value.id, title: allocationId ? "所选费用当前可申请金额" : "所选未核销款项当前可申请金额", detail: money(choice.maximumAmount) },
        { id: "basis-confirmed", title: "财务核准时间", detail: choice.confirmedAt }] };
  };
  const decision = (actionId: "confirm-statement" | "dispute-statement", suffix: string) => prepareFinance(http, routes.statement, actionId, (request, values, operationId) => {
    const target = financeScope(request), basis = observedFinance(request, TargetBasis); sameFinanceScope(basis, target);
    if (basis.recordId !== request.params.id) throw new ClientError("unavailable");
    return { target: { ...target, kind: "statement", id: basis.recordId }, path: `${customerPath(target)}/finance/statements/${basis.recordId}/${suffix}`,
      body: CustomerStatementDecision.parse({ operationId, expectedRevision: basis.revision, evidence: values.evidence }) };
  }, project, readSettlementReceipt);
  return { ...createPaymentOrdersClientPort(http), business, statement, movement: loadMovement, transfer, refund, readSettlementReceipt,
    prepareStatementConfirmation: decision("confirm-statement", "confirmation"), prepareStatementDispute: decision("dispute-statement", "dispute"),
    prepareTransfer: prepareFinance(http, routes.transfer, "submit-transfer", (request, values, operationId) => {
      const target = financeScope(request), basis = observedFinance(request, TransferBasis); sameFinanceScope(basis, target);
      const business = businessReference(request);
      if (basis.accountId !== request.params.accountId || basis.business.id !== business.id || basis.business.kind !== business.kind) throw new ClientError("unavailable");
      return { target: { ...target, kind: "business", id: business.id, businessKind: business.kind }, path: `${customerPath(target)}/finance/transfers`,
        body: SubmitCustomerTransfer.parse({ operationId, business, accountId: basis.accountId, amount: values.amount, actualPayer: values.actualPayer,
          occurredAt: financeTimestamp(values.occurredAt), voucherEvidence: values.voucherEvidence }) };
    }, project, readSettlementReceipt),
    prepareRefundDraft: prepareFinance(http, routes.refund, "create-refund-draft", (request, values, operationId) => {
      const target = financeScope(request), basis = observedFinance(request, RefundBasis); sameFinanceScope(basis, target);
      if (basis.movementId !== request.params.id || basis.sourceId !== request.params.sourceId || basis.allocationId !== (request.params.allocationId ?? null)) throw new ClientError("unavailable");
      const input = values.amount?.trim() ?? "";
      if (!/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/.test(input)) throw new Error("请填写有效金额，最多两位小数");
      const [whole, fraction = ""] = input.split("."), amount = `${whole}.${fraction.padEnd(2, "0")}`;
      if (amount === "0.00") throw new Error("退款金额须大于零");
      return { target: { ...target, kind: "movement", id: basis.movementId }, path: `${customerPath(target)}/finance/refund-drafts`,
        body: CreateCustomerRefundDraft.parse({ operationId, movementId: basis.movementId, allocations: basis.allocationId ? [{ allocationId: basis.allocationId, amount }] : [],
          unallocatedAmount: basis.allocationId ? "0.00" : amount, changeSourceId: basis.sourceId, reason: values.reason, evidence: values.evidence }) };
    }, project, readSettlementReceipt) };
}
