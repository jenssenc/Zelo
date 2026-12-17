/** 从已读隔离销项蓝票准备纠错申请；只绑定原对象与行，不核准金额或推定红冲余额。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { InvoiceDetailSchema, SaveInvoiceCorrectionRequest } from "../../src/invoices/contracts";
import type { z } from "zod";
import { destination, permit } from "./shared";

function original(detail: z.infer<typeof InvoiceDetailSchema>, enterpriseId: string) {
  const { book, document } = detail;
  return book.enterpriseId === enterpriseId && book.direction === "outgoing" && book.state === "quarantined" && !book.activeMatchId
    && document.colour === "blue" && document.id === book.documentId && document.tenantId === book.tenantId && !detail.legallyVoided;
}

export function invoiceCorrectionFromBookAction(enterpriseId: string, detail: z.infer<typeof InvoiceDetailSchema>): CoreAdminPageAction<unknown> | undefined {
  if (!original(detail, enterpriseId)) return;
  return { id: "correction-from-book", kind: "navigate", label: "准备本票红冲纠错申请", permissions: permit("invoices:prepare"),
    to: destination("invoice-form", { enterpriseId: detail.book.enterpriseId, action: "correction-from-book", recordId: detail.book.id }) };
}

export function invoiceCorrectionRequestSource(input: unknown, scope: { tenantId: string; enterpriseId: string; bookId: string }) {
  const detail = InvoiceDetailSchema.parse(input);
  if (detail.book.tenantId !== scope.tenantId || detail.book.id !== scope.bookId || !original(detail, scope.enterpriseId))
    throw new Error("请读取本企业未匹配、未依法作废的原销项蓝票；供应商来票须登记其真实更正结果");
  return detail;
}
export type InvoiceCorrectionRequestSource = ReturnType<typeof invoiceCorrectionRequestSource>;

export function invoiceCorrectionRequestLines(input: unknown, source: InvoiceCorrectionRequestSource) {
  const lines = SaveInvoiceCorrectionRequest.shape.lines.parse(input);
  if (new Set(lines.map(line => line.documentLineId)).size !== lines.length || lines.some(line =>
    !source.book.affectedChargeIds.includes(line.chargeId) || !source.document.lines.some(original => original.lineId === line.documentLineId)))
    throw new Error("纠错申请须逐项选择本票真实原行和原登记费用，不能重复或替换来源");
  return lines;
}
