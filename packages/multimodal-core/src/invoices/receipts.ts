/** 票据审计与原收据投影仅扩展唯一multimodal_operations。 */
import { z } from "zod";
import { EnterpriseSchema, Id, MultimodalError } from "../contracts";
import { InvoiceResultSchema, type InvoiceBook, type InvoiceMatch, type InvoiceRequest } from "./contracts";
import { assertVerifiedInvoiceBasis } from "./basis-scope";
export const InvoiceReceiptSchema = z.object({ operationId: Id, enterprise: EnterpriseSchema, invoice: InvoiceResultSchema }).strict();
export function decodeInvoiceResult(raw: unknown, tenantId: string, enterpriseId: string) {
  if (raw === null || raw === undefined) return;
  const result = InvoiceResultSchema.parse(raw);
  const deny = () => { throw new MultimodalError("denied", "票据原收据不属于当前企业或原对象范围"); };
  const scoped = (value: { tenantId: string; enterpriseId: string }) => { if (value.tenantId !== tenantId || value.enterpriseId !== enterpriseId) deny(); };
  const match = (value: InvoiceMatch, book: InvoiceBook) => {
    scoped(value); scoped(book);
    if (value.bookId !== book.id || value.documentId !== book.documentId || book.activeMatchId !== value.id) deny();
    for (const allocation of value.allocations) {
      scoped(allocation); scoped(allocation.basis);
      if (allocation.bookId !== book.id || allocation.matchId !== value.id || allocation.documentId !== book.documentId
        || allocation.basis.chargeId !== allocation.chargeId || allocation.basis.counterpartyId !== book.counterpartyId || allocation.basis.direction !== book.direction) deny();
    }
  };
  const request = (value: InvoiceRequest) => {
    for (const line of value.lines) {
      if (line.basis) { scoped(line.basis); if (line.basis.chargeId !== line.chargeId || line.basis.counterpartyId !== value.counterpartyId) deny(); }
      if (value.purpose === "correction" ? value.colour !== "red" || !line.rawOriginal || line.basis !== null || line.originalAllocationId !== null
        : line.rawOriginal !== null || line.basis === null) deny();
    }
  };
  scoped(result.value);
  if (result.kind === "basis") assertVerifiedInvoiceBasis(result.value, tenantId, enterpriseId, result.value.chargeId);
  if (result.kind === "request") request(result.value);
  if (result.kind === "book") {
    if (result.document.tenantId !== tenantId || result.value.documentId !== result.document.id) deny();
    if (result.match) match(result.match, result.value);
    for (const related of result.relatedMatches ?? []) {
      match(related.match, related.book);
      if (related.book.counterpartyId !== result.value.counterpartyId || related.book.direction !== result.value.direction
        || related.match.allocations.some(value => value.colour !== "red" || !result.match?.allocations.some(original => original.id === value.originalAllocationId
          && original.chargeId === value.chargeId && original.colour === "blue"))) deny();
    }
  }
  if (result.kind === "event") {
    scoped(result.book); if (result.book.id !== result.value.bookId || result.book.documentId !== result.value.documentId) deny();
  }
  if (result.kind === "correction") {
    scoped(result.blue); scoped(result.red);
    if (result.blue.id !== result.value.blueBookId || result.red.id !== result.value.redBookId || result.blue.documentId !== result.value.blueDocumentId
      || result.red.documentId !== result.value.redDocumentId || result.blue.counterpartyId !== result.red.counterpartyId || result.blue.direction !== result.red.direction) deny();
  }
  if (result.kind === "observation" && (result.value.counterpartyId !== result.value.registration.counterpartyId
    || result.value.bookId !== null && result.value.resolution && result.value.resolution.bookId !== result.value.bookId)) deny();
  return result;
}
export function invoiceAuditProjection(receipt: Pick<z.infer<typeof InvoiceReceiptSchema>, "enterprise"> & Partial<Pick<z.infer<typeof InvoiceReceiptSchema>, "invoice">>) {
  const result = decodeInvoiceResult(receipt.invoice, receipt.enterprise.tenantId, receipt.enterprise.id);
  return result && { targetType: `multimodal-invoice-${result.kind}`, targetId: result.value.id, revision: result.value.revision,
    state: "state" in result.value ? result.value.state : "outcome" in result.value ? result.value.outcome : "confirmed" };
}
