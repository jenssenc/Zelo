/** 从原结果穷尽受影响费用；保留更正前后账簿及原申请，不扫描其他企业或按页裁剪。 */
import { randomUUID } from "node:crypto";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { Charge } from "../../settlements/contracts";
import { InvoiceId, InvoiceRequestSchema, SaveInvoiceRequest, type InvoiceBook, type InvoiceResult } from "../contracts";
import type { InvoiceContext, InvoiceContextRunner } from "../context";
import { readInvoiceChargeIn } from "../read-authority";
import type { InvoiceSources } from "../ports";
import { hasInvoiceExternalFactIn } from "../requests";

export async function previousInvoiceChargeIds(context: InvoiceContext, action: string, input: unknown): Promise<readonly string[]> {
  if (action !== "invoice-request-save") return [];
  const command = SaveInvoiceRequest.parse(input);
  if (!command.id) return [];
  const request = await context.store.invoices.request(context.enterprise.id, command.id);
  if (!request || request.tenantId !== context.access.tenantId || request.enterpriseId !== context.enterprise.id)
    throw new MultimodalError("denied", "原申请改版缺少本企业前驱费用范围");
  return request.lines.map(line => line.chargeId);
}

export async function invoiceChangedChargeIds(context: InvoiceContext, result: InvoiceResult, previous: readonly string[] = []) {
  const ids = new Set<string>(previous), books: InvoiceBook[] = [], requestIds = new Set<string>();
  const addBook = (book: InvoiceBook) => { books.push(book); book.affectedChargeIds.forEach(id => ids.add(id)); if (book.requestId) requestIds.add(book.requestId); };
  if (result.kind === "basis") ids.add(result.value.chargeId);
  if (result.kind === "request") { result.value.lines.forEach(line => ids.add(line.chargeId)); requestIds.add(result.value.id); }
  if (result.kind === "book") {
    addBook(result.value); result.match?.allocations.forEach(line => ids.add(line.chargeId));
    for (const item of result.relatedMatches ?? []) { addBook(item.book); item.match.allocations.forEach(line => ids.add(line.chargeId)); }
  }
  if (result.kind === "event") addBook(result.book);
  if (result.kind === "correction") { addBook(result.blue); addBook(result.red); }
  if (result.kind === "observation") {
    result.value.registration.affectedChargeIds.forEach(id => ids.add(id));
    if (result.value.registration.requestId) requestIds.add(result.value.registration.requestId);
    if (result.value.bookId) {
      const book = await context.store.invoices.book(context.enterprise.id, result.value.bookId);
      if (!book || book.documentId !== result.value.documentId) throw new MultimodalError("denied", "原差异缺少准确本方账簿");
      addBook(book);
    }
  }
  for (const original of books) {
    const current = await context.store.invoices.book(context.enterprise.id, original.id);
    if (!current || current.tenantId !== context.access.tenantId || current.enterpriseId !== context.enterprise.id
      || current.documentId !== original.documentId || current.counterpartyId !== original.counterpartyId || current.direction !== original.direction)
      throw new MultimodalError("denied", "原票据变化缺少完整当前本方范围");
    current.affectedChargeIds.forEach(id => ids.add(id)); if (current.requestId) requestIds.add(current.requestId);
  }
  for (const id of requestIds) {
    const request = await context.store.invoices.request(context.enterprise.id, id);
    if (!request || request.tenantId !== context.access.tenantId || request.enterpriseId !== context.enterprise.id)
      throw new MultimodalError("denied", "原票据变化缺少完整原申请范围");
    request.lines.forEach(line => ids.add(line.chargeId));
  }
  return [...ids].map(id => InvoiceId.parse(id)).sort();
}

export async function confirmedSalesChargeIds(context: InvoiceContext, sources: Partial<InvoiceSources>, ids: readonly string[]) {
  const selected: string[] = [];
  for (const id of [...new Set(ids)].sort()) {
    const charge = await readInvoiceChargeIn(context, sources, id);
    if (charge.state === "confirmed" && charge.direction === "receivable") selected.push(id);
  }
  return selected;
}

/** 只能由已核的新销售费用调减调用；在原租户写事务内退回整份申请，不产生对外动作。 */
export async function returnUnsentBlueRequestsIn(runner: InvoiceContextRunner, context: InvoiceContext, charge: Charge,
  adjustmentId: string, originOperationId: string) {
  const { invoices } = context.store, enterpriseId = context.enterprise.id;
  const requests = await invoices.chargeRequests(enterpriseId, charge.id);
  const seen = new Set<string>();
  for (const previous of requests.sort((a, b) => a.id.localeCompare(b.id))) {
    const lines = previous.lines.filter(line => line.chargeId === charge.id);
    if (seen.has(previous.id) || previous.tenantId !== context.access.tenantId || previous.enterpriseId !== enterpriseId
      || previous.counterpartyId !== charge.counterpartyId || !lines.length)
      throw new MultimodalError("state_conflict", "调减关联的原票据申请范围不一致");
    seen.add(previous.id);
    if (previous.colour !== "blue" || previous.purpose !== "business" || !["submitted", "approved"].includes(previous.state)
      || await hasInvoiceExternalFactIn(context, previous)) continue;
    if (lines.some(line => line.originalAllocationId !== null || line.rawOriginal || line.basis && (
      line.basis.tenantId !== charge.tenantId || line.basis.enterpriseId !== enterpriseId || line.basis.chargeId !== charge.id
      || line.basis.direction !== "outgoing" || line.basis.counterpartyId !== charge.counterpartyId || line.basis.tradeId !== charge.tradeId
      || line.basis.business.kind !== charge.business.kind || line.basis.business.id !== charge.business.id || line.basis.chargeRevision >= charge.revision)))
      throw new MultimodalError("state_conflict", "调减与申请保存的原费用修订或交易关系不符");
    const value = InvoiceRequestSchema.parse({ ...previous, ...runner.stamp(context, previous), state: "returned",
      resultEvidence: `原费用调减，系统退回开票申请重审。费用调整编号：${adjustmentId}；原财务操作号：${originOperationId}。请按最新费用和开票依据重新提交。` });
    await invoices.saveRequest(value, previous.revision);
    // 单独留下退回的原响应；费用收据及此前批准收据均保持原样。
    await context.store.saveReceipt({ operationId: randomUUID(), enterprise: context.enterprise, invoice: { kind: "request", value },
      actorId: context.access.userId, fingerprint: requestFingerprint(["invoice-return-on-charge-credit-v1", originOperationId, adjustmentId, previous.id, previous.revision]) });
  }
}
