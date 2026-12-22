/** 原申请只提供外票登记关联和待核抬头；真实号码、日期、明细、价税及文件仍按官方原票录入。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { InvoiceBookPage, InvoiceRequestSchema, type InvoiceBook, type InvoiceRequest } from "../../src/invoices/contracts";
import { destination, permit } from "./shared";

const pendingExternal = (value: InvoiceRequest) => ["approved", "issuing", "unknown"].includes(value.state) && !value.documentId;
export function invoiceRequestRegistrationAction(enterpriseId: string, value: InvoiceRequest): CoreAdminPageAction<unknown> | undefined {
  if (value.enterpriseId !== enterpriseId || !pendingExternal(value)) return;
  return { id: "register-from-request", kind: "navigate", label: "登记本申请真实外票", permissions: permit("invoices:register"),
    to: destination("invoice-form", { enterpriseId: value.enterpriseId, action: "register-from-request", recordId: value.id }) };
}

export function invoiceRequestRegistration(input: unknown, scope: { tenantId: string; enterpriseId: string; requestId: string }) {
  const request = InvoiceRequestSchema.parse(input);
  if (request.tenantId !== scope.tenantId || request.enterpriseId !== scope.enterpriseId || request.id !== scope.requestId || !pendingExternal(request))
    throw new Error("原申请尚未审核、已结束或不属于当前企业，请回原申请核对");
  return { request, fields: { colour: request.colour, direction: "outgoing" as const, counterpartyId: request.counterpartyId,
    requestId: request.id, affectedChargeIds: [...new Set(request.lines.map(line => line.chargeId))],
    header: { ...request.header, seller: { ...request.header.seller }, buyer: { ...request.header.buyer } }, attachments: [], lines: [] } };
}

export function invoiceBookForRequest(input: unknown, request: InvoiceRequest) {
  const page = InvoiceBookPage.parse(input), [book] = page.rows;
  if (page.total === 0 && !book) return null;
  if (page.total !== 1 || page.rows.length !== 1 || !request.documentId || book.tenantId !== request.tenantId || book.enterpriseId !== request.enterpriseId
    || book.requestId !== request.id || book.documentId !== request.documentId || book.direction !== "outgoing" || book.counterpartyId !== request.counterpartyId)
    throw new Error("原申请与本企业真票账簿不一致，请核实原登记");
  return book;
}

export function invoiceRequestForBlueMatch(input: unknown, book: InvoiceBook) {
  const request = InvoiceRequestSchema.parse(input);
  if (request.tenantId !== book.tenantId || request.enterpriseId !== book.enterpriseId || request.id !== book.requestId
    || request.documentId !== book.documentId || request.counterpartyId !== book.counterpartyId || book.direction !== "outgoing"
    || request.purpose !== "business" || request.colour !== "blue" || !["approved", "issuing", "unknown", "completed"].includes(request.state))
    throw new Error("原申请没有可核对的蓝票占用，或与本企业真实票据不一致");
  return request;
}
