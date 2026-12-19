/** 采购账单只定位本次来票的原费用；票面按真实外票录入，登记与匹配、付款分别办理。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { RegisterExternalInvoice } from "../../src/invoices/contracts";
import { StatementSchema, type Statement } from "../../src/settlements/contracts";
import { invoicePayableRegistration } from "./payable-registration";
import { destination, permit } from "./shared";

const eligible = (enterpriseId: string, value: Statement) => value.enterpriseId === enterpriseId && value.direction === "payable"
  && ["pending", "confirmed", "disputed"].includes(value.state) && value.buyer.enterpriseId === enterpriseId
  && value.seller.directoryPartyId === value.counterpartyId;

export function invoiceStatementRegistrationAction(enterpriseId: string, value: Statement): CoreAdminPageAction<unknown> | undefined {
  if (!eligible(enterpriseId, value)) return;
  return { id: "register-from-payable-statement", kind: "navigate", label: "按本账单登记供应商来票", permissions: permit("invoices:register"),
    to: destination("invoice-form", { enterpriseId: value.enterpriseId, action: "register-from-payable-statement", recordId: value.id }) };
}

export function invoiceStatementRegistrationSource(input: unknown, scope: { tenantId: string; enterpriseId: string; statementId: string }) {
  const statement = StatementSchema.parse(input);
  if (!eligible(scope.enterpriseId, statement) || statement.tenantId !== scope.tenantId || statement.id !== scope.statementId
    || new Set(statement.lines.map(line => line.chargeId)).size !== statement.lines.length)
    throw new Error("请从当前企业未被替代的采购应付账单登记来票");
  const party = (value: Statement["seller"]) => ({ kind: value.kind, legalName: value.legalName, taxId: null, addressAndPhone: "", bankDetails: "" });
  return { statement, fields: { colour: "blue" as const, direction: "incoming" as const, counterpartyId: statement.counterpartyId,
    requestId: null, affectedChargeIds: [] as string[], attachments: [], lines: [],
    header: { currency: "CNY" as const, agencyEvidence: null, seller: party(statement.seller), buyer: party(statement.buyer) } } };
}

export const invoiceStatementRegistrationVersion = (value: Statement) => JSON.stringify(value);

export async function prepareStatementInvoiceRegistration(input: unknown, source: Statement, ports: {
  readStatement(): Promise<unknown>;
  readCharge(chargeId: string): Promise<unknown>;
  assertCurrent(): void;
}) {
  ports.assertCurrent();
  const { statement } = invoiceStatementRegistrationSource(await ports.readStatement(), {
    tenantId: source.tenantId, enterpriseId: source.enterpriseId, statementId: source.id
  });
  if (invoiceStatementRegistrationVersion(statement) !== invoiceStatementRegistrationVersion(source))
    throw new Error("原采购账单已有变化，已保留填写内容，请返回原账单核对");
  const ids = RegisterExternalInvoice.shape.affectedChargeIds.parse(input);
  if (new Set(ids).size !== ids.length || ids.some(id => !statement.lines.some(line => line.chargeId === id)))
    throw new Error("本次来票只能选择本账单的原费用，每笔费用选择一次");
  await Promise.all(ids.map(async chargeId => {
    const { detail } = invoicePayableRegistration(await ports.readCharge(chargeId), {
      tenantId: statement.tenantId, enterpriseId: statement.enterpriseId, chargeId
    });
    if (detail.charge.counterpartyId !== statement.counterpartyId
      || JSON.stringify(detail.charge.seller) !== JSON.stringify(statement.seller)
      || JSON.stringify(detail.charge.buyer) !== JSON.stringify(statement.buyer))
      throw new Error("所选原应付费用与账单的销购主体不一致，请先核实原账");
  }));
  ports.assertCurrent();
  return ids;
}
