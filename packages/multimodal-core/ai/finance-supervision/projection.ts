/** 工具只输出单个受限明细集合及原汇总，分页不重新计算金额，完整原文仍从人工入口读取。 */
import type { InvoiceRequest } from "../../src/invoices/contracts";
export function financeSourcePage<Value>(rows: readonly Value[], offset: number, limit: number) {
  const page = rows.slice(offset, offset + limit);
  return { rows: page, total: rows.length, offset, limit, nextOffset: offset + page.length < rows.length ? offset + page.length : null,
    complete: offset === 0 && page.length === rows.length };
}
export const requestSummary = (value: InvoiceRequest) => ({ id: value.id, revision: value.revision, colour: value.colour, purpose: value.purpose, state: value.state,
  sellerName: value.header.seller.legalName, buyerName: value.header.buyer.legalName, currency: value.header.currency, invoiceType: value.header.invoiceType,
  amounts: value.amounts, lineCount: value.lines.length, redConfirmation: value.redConfirmation, documentId: value.documentId,
  externalOperationId: value.externalOperationId, externalReference: value.externalReference, sourceUpdatedAt: value.updatedAt });
export const requestLine = (line: InvoiceRequest["lines"][number]) => ({ chargeId: line.chargeId, amounts: line.amounts, originalAllocationId: line.originalAllocationId,
  serviceName: line.basis?.serviceName ?? line.rawOriginal?.line.serviceName, quantity: line.basis?.quantity ?? line.rawOriginal?.line.quantity,
  unit: line.basis?.unit ?? line.rawOriginal?.line.unit, tax: line.basis?.tax ?? line.rawOriginal?.line.tax,
  basisVersion: line.basis?.sourceVersion ?? null, originalDocumentId: line.rawOriginal?.documentId ?? null, originalLineId: line.rawOriginal?.line.lineId ?? null });
