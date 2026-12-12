/** 客户原申请动作共用确认、寿命和原号恢复；金额仅规范十进制输入，额度和税务计算仍由原票据服务执行。 */
import { z } from "zod";
import { ClientError, type ClientAction, type ClientOperationReference, type ClientOperationResult } from "@rental-os/platform-client-contracts";
import { CustomerFinanceTarget } from "../settlements/customer-contracts";
import { customerPath, financeScope, financeTarget, observedFinance, prepareFinance, readFinance, sameFinanceScope, type FinanceClientRequest } from "../settlements/client-shared";
import { CustomerInvoiceReceiptLookupSchema, CustomerInvoiceReceiptSchema, CustomerInvoiceRequestSchema, DecideCustomerInvoiceRequest, ReviseCustomerInvoiceRequest } from "./customer-contracts";
export const InvoiceRequestActionBasis = CustomerFinanceTarget.extend({ request: CustomerInvoiceRequestSchema }).strict();
const states = { "revise-invoice-request": "draft", "submit-invoice-request": "submitted", "withdraw-invoice-request": "withdrawn" } as const;
type Action = keyof typeof states;
export const invoiceAmountInput = (value: string | undefined, original: string) => {
  const text = value?.trim(); if (!text) return original;
  const parsed = z.string().regex(/^(0|[1-9]\d{0,23})(\.\d{1,2})?$/, "金额请填写至多两位小数").parse(text), [whole, fraction = ""] = parsed.split(".");
  return `${whole}.${fraction.padEnd(2, "0")}`;
};
export function createInvoiceRequestClientActions(http: FinanceClientRequest, routeId: string) {
  const targetFor = (reference: ClientOperationReference) => {
    const target = financeTarget(reference);
    if (reference.routeId !== routeId || !Object.prototype.hasOwnProperty.call(states, reference.actionId) || target.kind !== "invoice-charge" || !target.relatedId) throw new ClientError("denied");
    return target;
  };
  const project = (raw: unknown, reference: ClientOperationReference): ClientOperationResult => {
    const target = targetFor(reference), receipt = CustomerInvoiceReceiptSchema.parse(raw); sameFinanceScope(receipt, target);
    if (receipt.operationId !== reference.operationKey || receipt.kind !== "request" || receipt.recordId !== target.relatedId
      || receipt.state !== states[reference.actionId as Action] || !receipt.chargeIds.includes(target.id)) throw new ClientError("unavailable");
    return { status: "recorded", reference, message: receipt.state === "draft" ? "原申请已修订为草稿，请核对后重新提交审核。"
      : receipt.state === "submitted" ? "原申请已提交企业审核，尚未开具发票。" : "原申请已撤回，真实票据和退款仍分别按原流程处理。" };
  };
  const readRequestReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = targetFor(reference), value = CustomerInvoiceReceiptLookupSchema.parse(await readFinance(http, `${customerPath(target)}/invoices/operations/${reference.operationKey}`, scope, lifetime));
    return value.status === "recorded" ? project(value.receipt, reference) : { status: "unknown", reference };
  };
  const prepareRevision = prepareFinance(http, routeId, "revise-invoice-request", (request, values, operationId) => {
    const target = financeScope(request), basis = observedFinance(request, InvoiceRequestActionBasis); sameFinanceScope(basis, target);
    if (basis.request.id !== request.params.id || !["draft", "returned"].includes(basis.request.state)) throw new ClientError("unavailable");
    const selected = z.number().int().min(0).max(basis.request.lines.length - 1).parse(Number(request.params.line));
    const lines = basis.request.lines.map((line, index) => ({ chargeId: line.chargeId, originalAllocationId: line.originalAllocationId, amounts: index !== selected ? line.amounts : {
      net: invoiceAmountInput(values.net, line.amounts.net), tax: invoiceAmountInput(values.tax, line.amounts.tax), gross: invoiceAmountInput(values.gross, line.amounts.gross) } }));
    return { target: { ...target, kind: "invoice-charge", id: lines[selected].chargeId, relatedId: basis.request.id },
      path: `${customerPath(target)}/invoices/requests/${basis.request.id}/revision`, body: ReviseCustomerInvoiceRequest.parse({ operationId,
        expectedRevision: basis.request.revision, lines, evidence: values.evidence }) };
  }, project, readRequestReceipt);
  const decision = (decision: "submit" | "withdraw", action: Action) => prepareFinance(http, routeId, action, (request, values, operationId) => {
    const target = financeScope(request), basis = observedFinance(request, InvoiceRequestActionBasis); sameFinanceScope(basis, target);
    if (basis.request.id !== request.params.id || !basis.request.lines[0]
      || !(decision === "submit" ? ["draft"] : ["draft", "returned", "submitted", "approved"]).includes(basis.request.state)) throw new ClientError("unavailable");
    return { target: { ...target, kind: "invoice-charge", id: basis.request.lines[0].chargeId, relatedId: basis.request.id },
      path: `${customerPath(target)}/invoices/requests/${basis.request.id}/decision`, body: DecideCustomerInvoiceRequest.parse({ operationId,
        expectedRevision: basis.request.revision, decision, evidence: values.evidence }) };
  }, project, readRequestReceipt);
  return { prepareRevision, prepareRequestSubmit: decision("submit", "submit-invoice-request"), prepareWithdrawal: decision("withdraw", "withdraw-invoice-request"), readRequestReceipt };
}
