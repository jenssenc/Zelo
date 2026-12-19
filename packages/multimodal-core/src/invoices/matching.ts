/** 普通匹配与红冲后配对共用真实票行、主体及价税校验；额度转换由调用方在原事务内完成。 */
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { InvoiceAllocationFields, InvoiceAllocationSchema, InvoiceMatchSchema, type InvoiceAllocation, type InvoiceBook, type InvoiceDocument } from "./contracts";
import type { InvoiceContext, InvoiceContextRunner } from "./context";
import type { InvoiceRepository } from "./ports";
import { invoiceConflict, sameInvoiceAmounts, sumInvoiceAmounts, validateInvoiceAmounts } from "./ledger";
const partyKey = (value: InvoiceDocument["header"]["seller"]) => JSON.stringify([value.kind, value.legalName, value.taxId]);
export const matchingHeader = (left: InvoiceDocument["header"], right: InvoiceDocument["header"]) => partyKey(left.seller) === partyKey(right.seller)
  && partyKey(left.buyer) === partyKey(right.buyer) && left.currency === right.currency && left.invoiceType === right.invoiceType && left.channel === right.channel;
export async function assertInvoiceOriginalResolved(repository: Pick<InvoiceRepository, "documentObservations">, enterpriseId: string, documentId: string) {
  if ((await repository.documentObservations(enterpriseId, documentId)).some(value => value.state === "pending"))
    invoiceConflict("原票仍有未核明的同号内容差异，须先核实原文，不能通过匹配或作废释放额度");
}
export async function buildInvoiceMatch(runner: InvoiceContextRunner, context: InvoiceContext, book: InvoiceBook, document: InvoiceDocument,
  lines: z.infer<typeof InvoiceAllocationFields>[], evidence: string, originals?: ReadonlyMap<string, InvoiceAllocation>) {
  const matchId = randomUUID(), allocations: InvoiceAllocation[] = [], repository = context.store.invoices;
  if (book.tenantId !== context.access.tenantId || book.enterpriseId !== context.enterprise.id || book.documentId !== document.id || document.tenantId !== context.access.tenantId)
    invoiceConflict("原票据及账簿不属于当前企业范围");
  // 红冲额度只计算金额；须另核蓝红原文，避免待核同号差异绕过额度冻结。
  await assertInvoiceOriginalResolved(repository, context.enterprise.id, document.id);
  const verifiedDocuments = new Set([document.id]);
  const keys = lines.map(line => `${line.documentLineId}:${line.chargeId}:${line.originalAllocationId ?? "blue"}`);
  if (new Set(keys).size !== keys.length) invoiceConflict("同一票据、费用及原蓝票分配不能重复");
  for (const line of lines) {
    const actual = document.lines.find(value => value.lineId === line.documentLineId);
    if (!actual) invoiceConflict("匹配必须关联真实票据原行");
    const charge = await runner.charge(context, line.chargeId);
    if ((charge.direction === "receivable" ? "outgoing" : "incoming") !== book.direction || charge.counterpartyId !== book.counterpartyId)
      invoiceConflict("匹配费用与原账簿对方和方向不符");
    let basis;
    if (document.colour === "red") {
      const original = line.originalAllocationId ? originals?.get(line.originalAllocationId) ?? await repository.allocation(context.enterprise.id, line.originalAllocationId) : undefined;
      if (!original || original.colour !== "blue" || original.chargeId !== line.chargeId || original.documentId !== actual!.originalDocumentId
        || original.documentLineId !== actual!.originalLineId || original.tenantId !== context.access.tenantId || original.enterpriseId !== context.enterprise.id)
        invoiceConflict("红票必须对应原蓝票同费用分配及真实原票行");
      if (!verifiedDocuments.has(original!.documentId)) {
        await assertInvoiceOriginalResolved(repository, context.enterprise.id, original!.documentId);
        verifiedDocuments.add(original!.documentId);
      }
      basis = original!.basis;
    } else {
      if (line.originalAllocationId || actual!.originalDocumentId || actual!.originalLineId) invoiceConflict("蓝票不能携带红冲原票关联");
      basis = await runner.basis(context, line.chargeId);
    }
    if (!matchingHeader(document.header, basis.header) || actual!.serviceName !== basis.serviceName || actual!.unit !== basis.unit
      || JSON.stringify(actual!.tax) !== JSON.stringify(basis.tax)) invoiceConflict("真实票据的主体、服务或计税口径与原费用不符，保留待核事实，不覆盖费用");
    validateInvoiceAmounts(line.amounts, actual!.tax, true);
    allocations.push(InvoiceAllocationSchema.parse({ ...line, id: randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
      documentId: document.id, bookId: book.id, matchId, colour: document.colour, basis }));
  }
  for (const line of document.lines) if (!sameInvoiceAmounts(sumInvoiceAmounts(allocations.filter(value => value.documentLineId === line.lineId).map(value => value.amounts)), line.amounts))
    invoiceConflict("每一真实票据行的匹配价税须完整守恒");
  if (!sameInvoiceAmounts(sumInvoiceAmounts(allocations.map(value => value.amounts)), document.amounts)) invoiceConflict("真实票据总价税与行分配不平");
  return InvoiceMatchSchema.parse({ ...runner.stamp(context), id: matchId, bookId: book.id, documentId: document.id,
    replacesMatchId: book.activeMatchId, allocations, evidence });
}
