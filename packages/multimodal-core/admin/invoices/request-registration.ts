/** 原申请只提供外票登记关联和待核抬头；真实号码、日期、明细、价税及文件仍按官方原票录入。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { InvoiceRequestSchema, type InvoiceRequest } from "../../src/invoices/contracts";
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
