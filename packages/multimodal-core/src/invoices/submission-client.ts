/** 客户提交所见原草稿；复用原请求寿命与客户票据收据，不新建重复申请。 */
import { ClientError, type ClientAction, type ClientOperationReference, type ClientOperationResult, type ClientRoute } from "@rental-os/platform-client-contracts";
import { customerPath, financeScope, financeTarget, observedFinance, prepareFinance, readFinance, sameFinanceScope, type FinanceClientRequest } from "../settlements/client-shared";
import { CustomerInvoiceReceiptLookupSchema } from "./customer-contracts";
import { InvoiceSubmissionMaterial, InvoiceSubmissionResult, SubmitExistingInvoiceDraft } from "./submission-contracts";
export const INVOICE_DRAFT_SUBMIT_ROUTE = "finance-invoice-draft-submit";
export function createInvoiceDraftSubmissionClientPort(http: FinanceClientRequest) {
  const targetFor = (reference: ClientOperationReference) => { const target = financeTarget(reference);
    if (reference.routeId !== INVOICE_DRAFT_SUBMIT_ROUTE || reference.actionId !== "submit-existing-invoice" || target.kind !== "invoice-charge" || !target.relatedId) throw new ClientError("denied"); return target; };
  const recorded = (reference: ClientOperationReference): ClientOperationResult => ({ status: "recorded", reference, message: "原开票申请已提交企业审核；尚未占用正式开票额度或开出发票。" });
  const readReceipt: ClientAction["readReceipt"] = async (reference, scope, lifetime) => {
    const target = targetFor(reference), value = CustomerInvoiceReceiptLookupSchema.parse(await readFinance(http, `${customerPath(target)}/invoices/operations/${reference.operationKey}`, scope, lifetime));
    if (value.status === "unavailable") return { status: "unknown", reference };
    sameFinanceScope(value.receipt, target);
    if (value.receipt.operationId !== reference.operationKey || value.receipt.kind !== "request" || value.receipt.recordId !== target.relatedId || value.receipt.state !== "submitted") throw new ClientError("unavailable");
    return recorded(reference);
  };
  const load: ClientRoute["load"] = async (request, scope, lifetime) => {
    const target = financeScope(request), id = SubmitExistingInvoiceDraft.shape.requestId.parse(request.params.id), value = InvoiceSubmissionMaterial.parse(await readFinance(http,
      `${customerPath(target)}/invoices/request-drafts/${id}`, scope, lifetime));
    if (value.customerId === null) throw new ClientError("denied"); sameFinanceScope({ ...value, customerId: value.customerId }, target);
    if (value.preview.id !== id || value.preview.counterpartyId !== target.customerId) throw new ClientError("unavailable");
    return { title: "提交已有开票草稿", description: "核对原抬头、费用及价税后提交企业审核。", emptyText: "", actionBasis: JSON.stringify(value), items: [
      { id, title: value.preview.header.buyer.legalName, detail: `${value.preview.header.seller.legalName} · 含税 ${value.preview.amounts.gross} 元（未税 ${value.preview.amounts.net}，税额 ${value.preview.amounts.tax}）；版本 ${value.preview.revision}；来源 ${value.preview.updatedAt}` },
      ...value.preview.lines.map((line, i) => ({ id: `${line.chargeId}:${i}`, title: `原费用 ${line.chargeId}`, detail: `申请含税 ${line.amounts.gross} 元（未税 ${line.amounts.net}，税额 ${line.amounts.tax}）` }))] };
  };
  return { load, readReceipt, prepare: prepareFinance(http, INVOICE_DRAFT_SUBMIT_ROUTE, "submit-existing-invoice", (request, values, operationId) => {
    const target = financeScope(request), material = observedFinance(request, InvoiceSubmissionMaterial), value = material.preview;
    if (material.customerId === null) throw new ClientError("denied"); sameFinanceScope({ ...material, customerId: material.customerId }, target);
    if (value.id !== request.params.id || !value.lines[0]) throw new ClientError("unavailable");
    return { target: { ...target, kind: "invoice-charge", id: value.lines[0].chargeId, relatedId: value.id }, path: `${customerPath(target)}/invoices/request-draft-submissions`,
      body: SubmitExistingInvoiceDraft.parse({ operationId, ...target, requestId: value.id, expectedRevision: value.revision, draftHash: value.draftHash, evidence: values.evidence }) };
  }, (raw, reference) => { const target = targetFor(reference), value = InvoiceSubmissionResult.parse(raw);
    if (value.operationId !== reference.operationKey || value.enterpriseId !== target.enterpriseId || value.customerId !== target.customerId || value.requestId !== target.relatedId) throw new ClientError("unavailable");
    return recorded(reference); }, readReceipt) };
}
