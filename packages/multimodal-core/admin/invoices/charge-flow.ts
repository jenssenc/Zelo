/** 原费用到开票的页面定位；只带原编号，目标页重新读取依据与额度，不由导航授予权限或金额。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import type { Charge } from "../../src/settlements/contracts";
import { InvoiceBasisSchema, InvoiceId } from "../../src/invoices/contracts";
import { destination, permit } from "./shared";

export function invoiceBasisAction(enterpriseId: string, charge: Charge): CoreAdminPageAction<unknown> | undefined {
  if (charge.enterpriseId !== enterpriseId || charge.state !== "confirmed" || charge.source.kind === "claim") return;
  return { id: "invoice-basis", kind: "navigate", label: "核实开票依据", permissions: permit("invoices:read"),
    to: destination("invoice-basis", { enterpriseId: charge.enterpriseId, recordId: charge.id }) };
}

export const invoiceChargeRequestDestination = (enterpriseId: string, chargeId: string) =>
  destination("invoice-form", { enterpriseId: InvoiceId.parse(enterpriseId), action: "request-from-charge", recordId: InvoiceId.parse(chargeId) });

export function invoiceChargeRequestBasis(input: unknown, scope: { tenantId: string; enterpriseId: string; chargeId: string }) {
  const value = InvoiceBasisSchema.parse(input);
  if (value.tenantId !== scope.tenantId || value.enterpriseId !== scope.enterpriseId || value.chargeId !== scope.chargeId || value.direction !== "outgoing")
    throw new Error("开票依据与当前企业的原销售费用不一致，采购费用须登记真实来票");
  return value;
}
