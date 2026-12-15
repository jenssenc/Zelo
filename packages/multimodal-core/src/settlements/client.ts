/** 本人财务页面与动作适配：金额及可退额来自原服务，准备不核销、不确认到账，不执行退款。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientItem, type ClientOperationReference, type ClientOperationResult, type ClientPageRequest, type ClientRoute } from "@rental-os/platform-client-contracts";
import { BusinessReference } from "./contracts";
import { createPaymentOrdersClientPort, PAYMENT_CLIENT_ROUTES, paymentStateLabel } from "./payment-orders/client";
import { CreateCustomerRefundDraft, CustomerBusinessFinanceSchema, CustomerMovementSchema, CustomerSettlementReceiptLookupSchema,
  CustomerSettlementReceiptSchema, CustomerStatementDecision, CustomerStatementSchema, SubmitCustomerTransfer } from "./customer-contracts";
import { ClientRecordId, customerPath, financeScope, financeSourceLabel, financeTarget, financeTimestamp, observedFinance, prepareFinance, readFinance,
  sameFinanceScope, type FinanceClientRequest } from "./client-shared";
export type { FinanceClientRequest } from "./client-shared";
export const SETTLEMENT_CLIENT_ROUTES = { business: "finance-business", statement: "finance-statement", movement: "finance-movement", transfer: "finance-transfer", refund: "finance-refund-draft" } as const;
const routes = SETTLEMENT_CLIENT_ROUTES;
const state: Record<string, string> = { pending: "待核实", unknown: "结果待核", confirmed: "已确认", rejected: "已拒绝", draft: "草稿", reserved: "已占用待退款", succeeded: "已退款", failed: "确定失败", cancelled: "已取消", issued: "待双方确认", disputed: "存在异议", superseded: "已替代" };
const TargetBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, recordId: ClientRecordId, revision: z.number().int().positive() }).strict();
const TransferBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, business: BusinessReference, accountId: ClientRecordId }).strict();
const RefundBasis = z.object({ enterpriseId: ClientRecordId, customerId: ClientRecordId, movementId: ClientRecordId, allocationId: ClientRecordId.nullable() }).strict();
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
      || kind === "movement" && receipt.business?.id !== target.id || kind === "refund" && receipt.movementId !== target.id) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: kind === "refund" ? "退款申请已保存；未占用额度、未执行退款。" : kind === "movement" ? "转账凭证已提交，实际到账仍须原财务核实。" : "本方对账办理结果已记录。" };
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
      items: [{ id: "state", title: "当前状态", detail: state[value.state] ?? value.state },
        { id: "source", title: "账单资料", detail: financeSourceLabel(value) },
        { id: "owner", title: "企业确认", detail: value.ownerConfirmation ? `${value.ownerConfirmation.name} · ${value.ownerConfirmation.at}` : "尚未确认" },
        { id: "customer", title: "本方确认", detail: value.customerConfirmation ? `${value.customerConfirmation.name} · ${value.customerConfirmation.at}` : "尚未确认" },
        ...value.lines.map(line => ({ id: line.chargeId, title: line.chargeName, detail: money(line.amount), destination: { routeId: routes.business,
          params: { ...target, businessKind: line.business.kind, businessId: line.business.id } } }))] };
  };
  const business: ClientRoute["load"] = async (request, scope, lifetime) => {
    const value = await finance(request, scope, lifetime), target = financeScope(request), params = { ...target, businessKind: value.business.kind, businessId: value.business.id };
    const items: ClientItem[] = value.charges.map(line => ({ id: line.id, title: line.name, detail: `含税 ${money(line.amounts.gross)}；已核销 ${money(line.settledGross)}；待收 ${money(line.outstandingGross)}；到期 ${line.dueAt}；费用${financeSourceLabel(line)}；余额来源更新 ${line.balanceSource.sourceUpdatedAt ?? "未记录"}` }));
    items.push(...value.charges.filter(line => !line.outstandingGross.startsWith("-") && line.outstandingGross !== "0.00").map(line => ({ id: `pay-${line.id}`, title: `准备付款 · ${line.name}`,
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
      { id: "funding", title: "退款资金", detail: `当前可退 ${value.state === "confirmed" ? money(value.funding.availableForRefund) : "待核"}；来源更新 ${value.funding.sourceUpdatedAt ?? "未记录"}` }];
    if (value.state === "confirmed" && value.refundableUnallocatedAmount && value.refundableUnallocatedAmount !== "0.00") items.push({ id: "unallocated", title: "申请退还未核销款项", detail: money(value.refundableUnallocatedAmount),
      destination: { routeId: routes.refund, params: { ...target, id: value.id } } });
    for (const line of value.allocations) items.push({ id: line.id, title: line.kind === "allocate" ? "费用核销" : "原核销冲回", detail: `${money(line.amount)}；${financeSourceLabel(line)}`,
      ...(line.availableRefundAmount && line.availableRefundAmount !== "0.00" ? { destination: { routeId: routes.refund, params: { ...target, id: value.id, allocationId: line.id } } } : {}) });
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
    const available = allocationId ? value.allocations.find(line => line.id === allocationId)?.availableRefundAmount : value.refundableUnallocatedAmount;
    if (value.state !== "confirmed" || !available || available === "0.00") throw new ClientError("unavailable");
    return { title: "申请退款", description: "此申请保存为待处理草稿；正式退款仍须核对原变更依据。", emptyText: "", actionBasis: JSON.stringify({ ...target, movementId: value.id, allocationId }),
      items: [{ id: value.id, title: allocationId ? "所选核销可退金额" : "原款项未核销可退金额", detail: money(available) }] };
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
      return { target: { ...target, kind: "business", id: business.id }, path: `${customerPath(target)}/finance/transfers`,
        body: SubmitCustomerTransfer.parse({ operationId, business, accountId: basis.accountId, amount: values.amount, actualPayer: values.actualPayer,
          occurredAt: financeTimestamp(values.occurredAt), voucherEvidence: values.voucherEvidence }) };
    }, project, readSettlementReceipt),
    prepareRefundDraft: prepareFinance(http, routes.refund, "create-refund-draft", (request, values, operationId) => {
      const target = financeScope(request), basis = observedFinance(request, RefundBasis); sameFinanceScope(basis, target);
      if (basis.movementId !== request.params.id || basis.allocationId !== (request.params.allocationId ?? null)) throw new ClientError("unavailable");
      return { target: { ...target, kind: "movement", id: basis.movementId }, path: `${customerPath(target)}/finance/refund-drafts`,
        body: CreateCustomerRefundDraft.parse({ operationId, movementId: basis.movementId, allocations: basis.allocationId ? [{ allocationId: basis.allocationId, amount: values.amount }] : [],
          unallocatedAmount: basis.allocationId ? "0.00" : values.amount, changeSourceId: values.changeSourceId, reason: values.reason, evidence: values.evidence }) };
    }, project, readSettlementReceipt) };
}
