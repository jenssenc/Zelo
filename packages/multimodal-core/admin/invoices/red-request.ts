/** 原销项蓝票到红冲草稿的页面关联；只选择原有效分配，不推算价税、占额或生成税务结果。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { InvoiceDetailSchema, InvoiceRequestSelection, type InvoiceAllocation } from "../../src/invoices/contracts";
import type { z } from "zod";
import { destination, permit } from "./shared";

function allocations(detail: z.infer<typeof InvoiceDetailSchema>, enterpriseId: string): InvoiceAllocation[] | undefined {
  const { book, document } = detail;
  if (book.enterpriseId !== enterpriseId || book.direction !== "outgoing" || !["matched", "corrected"].includes(book.state)
    || document.colour !== "blue" || detail.legallyVoided || document.id !== book.documentId || document.tenantId !== book.tenantId || !book.activeMatchId) return;
  const active = detail.matches.filter(value => value.id === book.activeMatchId);
  if (active.length !== 1) return;
  const match = active[0];
  if (match.tenantId !== book.tenantId || match.enterpriseId !== enterpriseId || match.bookId !== book.id || match.documentId !== document.id
    || !match.allocations.length || new Set(match.allocations.map(value => value.id)).size !== match.allocations.length) return;
  if (match.allocations.some(value => value.tenantId !== book.tenantId || value.enterpriseId !== enterpriseId || value.bookId !== book.id
    || value.documentId !== document.id || value.matchId !== match.id || value.colour !== "blue" || value.originalAllocationId !== null
    || !book.affectedChargeIds.includes(value.chargeId) || !document.lines.some(line => line.lineId === value.documentLineId)
    || value.basis.tenantId !== book.tenantId || value.basis.enterpriseId !== enterpriseId || value.basis.chargeId !== value.chargeId
    || value.basis.counterpartyId !== book.counterpartyId || value.basis.direction !== "outgoing")) return;
  return match.allocations;
}

export function invoiceRedRequestAction(enterpriseId: string, detail: z.infer<typeof InvoiceDetailSchema>): CoreAdminPageAction<unknown> | undefined {
  if (!allocations(detail, enterpriseId)) return;
  return { id: "red-from-book", kind: "navigate", label: "准备本票红冲申请", permissions: permit("invoices:prepare"),
    to: destination("invoice-form", { enterpriseId: detail.book.enterpriseId, action: "red-from-book", recordId: detail.book.id }) };
}

export function invoiceRedRequestSource(input: unknown, scope: { tenantId: string; enterpriseId: string; bookId: string }) {
  const detail = InvoiceDetailSchema.parse(input), original = allocations(detail, scope.enterpriseId);
  if (detail.book.tenantId !== scope.tenantId || detail.book.id !== scope.bookId || !original)
    throw new Error("请读取本企业已匹配的原销项蓝票；隔离原票须沿原票更正办理");
  return { book: detail.book, document: detail.document, allocations: original };
}
export type InvoiceRedRequestSource = ReturnType<typeof invoiceRedRequestSource>;

export function invoiceRedRequestLines(input: unknown, source: InvoiceRedRequestSource) {
  const lines = InvoiceRequestSelection.array().min(1).max(100).parse(input);
  if (new Set(lines.map(value => value.originalAllocationId)).size !== lines.length || lines.some(value =>
    !source.allocations.some(original => original.id === value.originalAllocationId && original.chargeId === value.chargeId)))
    throw new Error("红冲行须逐项选择本票原有效蓝票分配，不能重复或替换原费用");
  return lines;
}
