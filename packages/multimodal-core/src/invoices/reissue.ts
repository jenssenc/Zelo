/** 从同一票据事务已核明的实际红票追到原蓝票和费用；只确定来源，额度仍由普通蓝票申请核算。 */
import { MultimodalError } from "../contracts";
import type { InvoiceContext } from "./context";
import { InvoiceReissueSource, type InvoiceBook, type InvoiceDocument, type InvoiceRequest } from "./contracts";
import { invoiceBookDocument, invoiceBookMatchAt } from "./documents";
import { invoiceConflict, sameInvoiceAmounts, sumInvoiceAmounts } from "./ledger";
import { matchingHeader } from "./matching";
import type { InvoiceSources } from "./ports";
import { readInvoiceChargesIn } from "./read-authority";

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
type ReissueContext = { context: InvoiceContext; red: InvoiceBook; document: InvoiceDocument };
function ownBook({ context, red }: ReissueContext, book: InvoiceBook | undefined, documentId?: string): book is InvoiceBook {
  return Boolean(book && book.tenantId === context.access.tenantId && book.enterpriseId === context.enterprise.id
    && book.direction === "outgoing" && book.counterpartyId === red.counterpartyId && (!documentId || book.documentId === documentId));
}
async function resolved({ context }: ReissueContext, book: InvoiceBook) {
  const { invoices } = context.store;
  return !await invoices.documentVoided(book.documentId)
    && !(await invoices.documentObservations(book.enterpriseId, book.documentId)).some(value => value.state === "pending");
}
async function matchingSource(input: ReissueContext) {
  const { context, red, document } = input, { invoices } = context.store;
  const match = await invoiceBookMatchAt(invoices, red);
  if (!match) return;
  const chargeIds = new Set<string>(), blueBooks = new Map<string, InvoiceBook>();
  const originals = new Map<string, InvoiceDocument>();
  for (const allocation of match.allocations) {
    const line = document.lines.find(value => value.lineId === allocation.documentLineId);
    const original = allocation.originalAllocationId ? await invoices.allocation(red.enterpriseId, allocation.originalAllocationId) : undefined;
    if (allocation.colour !== "red" || !red.affectedChargeIds.includes(allocation.chargeId) || !line || !original || original.id !== allocation.originalAllocationId
      || original.colour !== "blue" || original.tenantId !== red.tenantId || original.enterpriseId !== red.enterpriseId
      || original.chargeId !== allocation.chargeId || original.documentId !== line.originalDocumentId || original.documentLineId !== line.originalLineId) return;
    let blue = blueBooks.get(original.bookId);
    if (!blue) {
      blue = await invoices.book(red.enterpriseId, original.bookId);
      if (!ownBook(input, blue, original.documentId) || blue.id !== original.bookId || !await resolved(input, blue)) return;
      const originalDocument = await invoiceBookDocument(invoices, blue);
      if (originalDocument.colour !== "blue" || !matchingHeader(originalDocument.header, document.header)) return;
      blueBooks.set(blue.id, blue); originals.set(blue.id, originalDocument);
    }
    if (blue.documentId !== original.documentId || blue.state !== "matched" || blue.activeMatchId !== original.matchId
      || !blue.affectedChargeIds.includes(original.chargeId) || !originals.get(blue.id)?.lines.some(value => value.lineId === original.documentLineId)) return;
    chargeIds.add(allocation.chargeId);
  }
  if (document.lines.some(line => !sameInvoiceAmounts(line.amounts,
    sumInvoiceAmounts(match.allocations.filter(value => value.documentLineId === line.lineId).map(value => value.amounts))))) return;
  return { fact: { kind: "match" as const, id: match.id }, chargeIds, blueBooks: [...blueBooks.values()] };
}
async function correctedSource(input: ReissueContext) {
  const { context, red, document } = input, { invoices } = context.store;
  const facts = (await invoices.corrections(red.enterpriseId, red.id)).filter(value => value.redBookId === red.id);
  if (facts.length !== 1) return;
  const [fact] = facts, blue = await invoices.book(red.enterpriseId, fact.blueBookId);
  if (fact.tenantId !== red.tenantId || fact.enterpriseId !== red.enterpriseId || fact.redDocumentId !== document.id
    || !ownBook(input, blue, fact.blueDocumentId) || blue.id !== fact.blueBookId || blue.state !== "corrected" || blue.activeMatchId || !await resolved(input, blue)) return;
  const original = await invoiceBookDocument(invoices, blue);
  if (original.colour !== "blue" || !matchingHeader(original.header, document.header)) return;
  const lines = new Map(fact.lines.map(line => [line.originalLineId, line.amounts]));
  if (lines.size !== fact.lines.length || document.lines.some(line => line.originalDocumentId !== original.id || !line.originalLineId || !lines.has(line.originalLineId))
    || fact.lines.some(line => !original.lines.some(value => value.lineId === line.originalLineId) || !sameInvoiceAmounts(line.amounts,
      sumInvoiceAmounts(document.lines.filter(value => value.originalLineId === line.originalLineId).map(value => value.amounts))))) return;
  const chargeIds = new Set<string>();
  const request = async (book: InvoiceBook) => {
    const value = book.requestId ? await invoices.request(book.enterpriseId, book.requestId) : undefined;
    return value && value.id === book.requestId && value.tenantId === book.tenantId && value.enterpriseId === book.enterpriseId
      && value.counterpartyId === book.counterpartyId && value.documentId === book.documentId && value.state === "completed" ? value : undefined;
  };
  const correction = await request(red);
  if (correction?.purpose === "correction" && correction.colour === "red" && matchingHeader(correction.header, document.header)) {
    for (const { chargeId, rawOriginal } of correction.lines) {
      if (rawOriginal?.registeredEnterpriseId === blue.enterpriseId && rawOriginal.bookId === blue.id && rawOriginal.documentId === original.id
        && blue.affectedChargeIds.includes(chargeId) && red.affectedChargeIds.includes(chargeId) && lines.has(rawOriginal.line.lineId)
        && original.lines.some(line => same(line, rawOriginal.line))) chargeIds.add(chargeId);
    }
  }
  // 隔离票没有费用分配。仅在单行原申请与原蓝票完全对应时，允许从该原申请证明费用。
  if (!chargeIds.size && original.lines.length === 1) {
    const application = await request(blue), [line] = original.lines, selected = application?.lines[0], basis = selected?.basis;
    if (application?.purpose === "business" && application.colour === "blue" && application.lines.length === 1 && selected && basis
      && !selected.originalAllocationId && !selected.rawOriginal && basis.chargeId === selected.chargeId && matchingHeader(application.header, original.header)
      && sameInvoiceAmounts(selected.amounts, line.amounts) && line.serviceName === basis.serviceName && line.unit === basis.unit && same(line.tax, basis.tax)
      && blue.affectedChargeIds.includes(selected.chargeId) && red.affectedChargeIds.includes(selected.chargeId)) chargeIds.add(selected.chargeId);
  }
  return { fact: { kind: "correction" as const, id: fact.id }, chargeIds, blueBooks: [blue] };
}

export async function readInvoiceReissueIn(context: InvoiceContext, sources: Partial<InvoiceSources>, red: InvoiceBook): Promise<InvoiceReissueSource | undefined> {
  if (red.direction !== "outgoing" || red.tenantId !== context.access.tenantId || red.enterpriseId !== context.enterprise.id
    || !(red.state === "matched" && red.activeMatchId || red.state === "corrected" && !red.activeMatchId)) return;
  const principal = context.access.principal;
  if (!principal || principal.subjectId !== context.access.userId || principal.tenantId !== context.access.tenantId
    || !["operator", "client"].includes(principal.audience)) return;
  const document = await invoiceBookDocument(context.store.invoices, red), input = { context, red, document };
  if (document.colour !== "red" || !await resolved(input, red)) return;
  const operator = principal.audience === "operator";
  const redCharges = operator ? await readInvoiceChargesIn(context, sources, red) : [];
  const result = red.state === "matched" ? await matchingSource(input) : await correctedSource(input);
  if (!result?.chargeIds.size) return;
  for (const book of result.blueBooks) if (operator) await readInvoiceChargesIn(context, sources, book);
  const charges: InvoiceReissueSource["charges"] = [];
  for (const id of [...result.chargeIds].sort()) {
    // 客户仅从已存在的本人申请内核验原引用；仍由原客户入口逐费用复权，从不返回此企业投影。
    const charge = operator ? redCharges.find(value => value.id === id) : await context.store.settlements.charge(red.enterpriseId, id);
    if (charge?.id === id && charge.tenantId === red.tenantId && charge.enterpriseId === red.enterpriseId
      && charge.counterpartyId === red.counterpartyId && charge.direction === "receivable" && charge.state === "confirmed")
      charges.push({ id, name: charge.chargeName });
  }
  if (!charges.length) return;
  return InvoiceReissueSource.parse({ reference: { redBookId: red.id, redDocumentId: red.documentId, fact: result.fact,
    blueBooks: result.blueBooks.map(book => ({ bookId: book.id, documentId: book.documentId })).sort((a, b) => a.bookId.localeCompare(b.bookId)) }, charges });
}

export async function invoiceReissueOptionIn(context: InvoiceContext, sources: Partial<InvoiceSources>, red: InvoiceBook) {
  if (context.access.operationsRead || context.access.supervisionRead || !context.access.invoicePermissions?.includes("invoices:prepare")) return;
  try { return await readInvoiceReissueIn(context, sources, red); }
  catch (error) {
    // 无权读取其他关联账簿或缺确证时不提供新办理入口，原红票仍可沿自身权限查看。
    if (error instanceof MultimodalError && ["denied", "not_found", "state_conflict"].includes(error.code)) return;
    throw error;
  }
}

export function assertInvoiceReissueMatch(request: InvoiceRequest | undefined, chargeIds: readonly string[]) {
  if (request?.reissue && chargeIds.some(id => !request.lines.some(line => line.chargeId === id)))
    invoiceConflict("真实重开票不能用差异说明转为原申请未选入的费用，请沿原票核对本次结果");
}
