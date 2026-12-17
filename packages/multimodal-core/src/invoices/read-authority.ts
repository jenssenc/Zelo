/** 票据沿原费用及当前业务权威复权；只核可读范围，不重算或改写历史价税、匹配和占用。 */
import { Id, MultimodalError } from "../contracts";
import type { Charge } from "../settlements/contracts";
import type { InvoiceBasis, InvoiceBook, InvoiceRequest, InvoiceResult } from "./contracts";
import type { InvoiceContext } from "./context";
import type { InvoiceSources } from "./ports";
type Reference = Pick<InvoiceBook, "affectedChargeIds" | "counterpartyId" | "direction">;
const deny = (): never => { throw new MultimodalError("denied", "当前身份不可读取票据关联的全部原业务"); };
export async function readInvoiceChargeIn(context: InvoiceContext, sources: Partial<InvoiceSources>, chargeId: string): Promise<Charge> {
  const charge = await context.store.settlements.charge(context.enterprise.id, Id.parse(chargeId));
  if (!charge) return deny();
  const [current] = await readInvoiceChargesIn(context, sources, { affectedChargeIds: [chargeId], counterpartyId: charge.counterpartyId,
    direction: charge.direction === "receivable" ? "outgoing" : "incoming" });
  return current;
}
export async function readInvoiceChargesIn(context: InvoiceContext, sources: Partial<InvoiceSources>, reference: Reference): Promise<Charge[]> {
  const { store, access, enterprise } = context, charges: Charge[] = [];
  if (!access.principal || access.principal.audience !== "operator" || access.principal.tenantId !== access.tenantId
    || access.principal.subjectId !== access.userId || enterprise.tenantId !== access.tenantId) return deny();
  for (const chargeId of new Set(reference.affectedChargeIds)) {
    const charge = await store.settlements.charge(enterprise.id, chargeId);
    if (!charge || charge.id !== chargeId || charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id
      || (charge.direction === "receivable" ? "outgoing" : "incoming") !== reference.direction || charge.counterpartyId !== reference.counterpartyId) return deny();
    const current = await sources.business?.(store, access, enterprise.id, charge.business,
      { counterpartyId: charge.counterpartyId, direction: charge.direction });
    if (!current || current.tenantId !== access.tenantId || current.enterpriseId !== enterprise.id || current.business.kind !== charge.business.kind
      || current.business.id !== charge.business.id || current.counterpartyId !== charge.counterpartyId || current.direction !== charge.direction) return deny();
    charges.push(charge);
  }
  return charges;
}
export async function assertInvoiceReceiptAuthority(context: InvoiceContext, sources: Partial<InvoiceSources>, result: InvoiceResult) {
  if (result.value.tenantId !== context.access.tenantId || result.value.enterpriseId !== context.enterprise.id) return deny();
  const references: Reference[] = [], bases: InvoiceBasis[] = [], books: InvoiceBook[] = [];
  const requestReferences = new Map<string, string>();
  const addBasis = (basis: InvoiceBasis) => {
    bases.push(basis); references.push({ affectedChargeIds: [basis.chargeId], counterpartyId: basis.counterpartyId, direction: basis.direction });
  };
  const addBook = (book: InvoiceBook) => {
    if (book.tenantId !== context.access.tenantId || book.enterpriseId !== context.enterprise.id) return deny();
    books.push(book); references.push(book);
    if (book.requestId) requestReferences.set(book.requestId, book.counterpartyId);
  };
  const checkedReissues = new Set<string>();
  const addReissue = async (request: InvoiceRequest) => {
    const source = request.reissue;
    if (!source) return;
    if (request.colour !== "blue" || request.purpose !== "business") return deny();
    const key = JSON.stringify([request.counterpartyId, source]);
    if (checkedReissues.has(key)) return;
    checkedReissues.add(key);
    const repository = context.store.invoices, { id: enterpriseId } = context.enterprise;
    const scopes = [{ bookId: source.redBookId, documentId: source.redDocumentId }, ...source.blueBooks];
    for (const scope of scopes) {
      const book = await repository.book(enterpriseId, scope.bookId);
      if (!book || book.id !== scope.bookId || book.documentId !== scope.documentId || book.tenantId !== context.access.tenantId
        || book.enterpriseId !== enterpriseId || book.direction !== "outgoing" || book.counterpartyId !== request.counterpartyId) return deny();
      references.push(book);
    }
    // 原收据核不可变依据仍属本方；不以当前活动匹配或可开余额重做历史重开。
    const recorded = source.fact.kind === "match"
      ? (await repository.matches(enterpriseId, source.redBookId)).some(item => item.id === source.fact.id && item.tenantId === request.tenantId
        && item.enterpriseId === enterpriseId && item.bookId === source.redBookId && item.documentId === source.redDocumentId)
      : (await repository.corrections(enterpriseId, source.redBookId)).some(item => item.id === source.fact.id && item.tenantId === request.tenantId
        && item.enterpriseId === enterpriseId && item.redBookId === source.redBookId && item.redDocumentId === source.redDocumentId
        && source.blueBooks.length === 1 && source.blueBooks[0].bookId === item.blueBookId && source.blueBooks[0].documentId === item.blueDocumentId);
    if (!recorded) return deny();
  };
  if (result.kind === "basis") addBasis(result.value.basis);
  if (result.kind === "request") {
    references.push({ affectedChargeIds: result.value.lines.map(line => line.chargeId), counterpartyId: result.value.counterpartyId, direction: "outgoing" });
    for (const line of result.value.lines) if (line.basis) addBasis(line.basis);
    requestReferences.set(result.value.id, result.value.counterpartyId);
    await addReissue(result.value);
  }
  if (result.kind === "book") {
    addBook(result.value);
    for (const line of result.match?.allocations ?? []) addBasis(line.basis);
    for (const item of result.relatedMatches ?? []) { addBook(item.book); for (const line of item.match.allocations) addBasis(line.basis); }
  }
  if (result.kind === "event") addBook(result.book);
  if (result.kind === "correction") { addBook(result.blue); addBook(result.red); }
  if (result.kind === "observation") {
    references.push(result.value.registration);
    if (result.value.registration.requestId) requestReferences.set(result.value.registration.requestId, result.value.counterpartyId);
    if (result.value.bookId) {
      const book = await context.store.invoices.book(context.enterprise.id, result.value.bookId);
      if (!book || book.id !== result.value.bookId || book.documentId !== result.value.documentId
        || book.counterpartyId !== result.value.registration.counterpartyId || book.direction !== result.value.registration.direction) return deny();
      addBook(book);
    }
  }
  // 原票后来可能匹配了其他费用；读取历史也须保留当前账簿和历史全部关联的范围。
  for (const book of books) {
    const current = await context.store.invoices.book(context.enterprise.id, book.id);
    if (!current || current.id !== book.id || current.tenantId !== context.access.tenantId || current.enterpriseId !== context.enterprise.id
      || current.documentId !== book.documentId || current.counterpartyId !== book.counterpartyId || current.direction !== book.direction) return deny();
    references.push(current);
    if (current.requestId) requestReferences.set(current.requestId, current.counterpartyId);
  }
  for (const [id, counterpartyId] of requestReferences) {
    const request = await context.store.invoices.request(context.enterprise.id, id);
    if (!request || request.id !== id || request.tenantId !== context.access.tenantId || request.enterpriseId !== context.enterprise.id
      || request.counterpartyId !== counterpartyId) return deny();
    references.push({ affectedChargeIds: request.lines.map(line => line.chargeId), counterpartyId, direction: "outgoing" });
    for (const line of request.lines) if (line.basis) addBasis(line.basis);
    await addReissue(request);
  }
  const grouped = new Map<string, Reference>(), charges = new Map<string, Charge>();
  for (const reference of references) {
    const key = JSON.stringify([reference.counterpartyId, reference.direction]), group = grouped.get(key);
    if (group) group.affectedChargeIds.push(...reference.affectedChargeIds);
    else grouped.set(key, { ...reference, affectedChargeIds: [...reference.affectedChargeIds] });
  }
  for (const reference of grouped.values()) for (const charge of await readInvoiceChargesIn(context, sources, reference)) charges.set(charge.id, charge);
  for (const basis of bases) {
    const charge = charges.get(basis.chargeId);
    if (basis.tenantId !== context.access.tenantId || basis.enterpriseId !== context.enterprise.id || !charge
      || basis.business.kind !== charge.business.kind || basis.business.id !== charge.business.id) return deny();
  }
}
