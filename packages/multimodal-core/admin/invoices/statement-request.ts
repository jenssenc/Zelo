/** 原账单选费进入现有蓝票申请；账单归集额不代替可开额度，保存仍由原票据服务核价税和占用。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { InvoiceBasisSchema, SaveInvoiceRequest } from "../../src/invoices/contracts";
import { StatementSchema, type Statement } from "../../src/settlements/contracts";
import { destination, permit } from "./shared";

export function invoiceStatementRequestAction(enterpriseId: string, statement: Statement): CoreAdminPageAction<unknown> | undefined {
  if (statement.enterpriseId !== enterpriseId || statement.direction !== "receivable" || !["pending", "confirmed", "disputed"].includes(statement.state)) return;
  return { id: "invoice-from-statement", kind: "navigate", label: "按本账单准备开票申请", permissions: permit("invoices:prepare"),
    to: destination("invoice-form", { enterpriseId: statement.enterpriseId, action: "request-from-statement", recordId: statement.id }) };
}

export function invoiceStatementRequestSource(input: unknown, scope: { tenantId: string; enterpriseId: string; statementId: string }) {
  const statement = StatementSchema.parse(input);
  if (statement.tenantId !== scope.tenantId || statement.enterpriseId !== scope.enterpriseId || statement.id !== scope.statementId
    || statement.direction !== "receivable" || !["pending", "confirmed", "disputed"].includes(statement.state)
    || new Set(statement.lines.map(line => line.chargeId)).size !== statement.lines.length)
    throw new Error("请从当前企业未被替代的应收账单选择原费用");
  return statement;
}

export const invoiceStatementVersion = (statement: Statement) => JSON.stringify([
  statement.tenantId, statement.enterpriseId, statement.id, statement.revision, statement.state,
  statement.counterpartyId, statement.seller, statement.buyer, statement.lines
]);

export function invoiceStatementRequestLines(input: unknown, statement: Statement) {
  const lines = SaveInvoiceRequest.shape.lines.parse(input);
  if (new Set(lines.map(line => line.chargeId)).size !== lines.length || lines.some(line => line.originalAllocationId !== null
    || !statement.lines.some(original => original.chargeId === line.chargeId)))
    throw new Error("本次蓝票申请须逐行选择本账单原费用，不能重复或引入其他费用");
  return lines;
}

export async function prepareStatementInvoiceRequest(input: unknown, source: Statement, ports: {
  readStatement(): Promise<unknown>;
  readBasis(chargeId: string): Promise<unknown>;
  assertCurrent(): void;
}) {
  ports.assertCurrent();
  const current = invoiceStatementRequestSource(await ports.readStatement(), {
    tenantId: source.tenantId, enterpriseId: source.enterpriseId, statementId: source.id
  });
  if (invoiceStatementVersion(source) !== invoiceStatementVersion(current)) throw new Error("原账单已有变化，已保留填写内容，请回原账单重新核对");
  const lines = invoiceStatementRequestLines(input, current);
  const bases = await Promise.all(lines.map(async line => {
    const basis = InvoiceBasisSchema.parse(await ports.readBasis(line.chargeId));
    if (basis.tenantId !== current.tenantId || basis.enterpriseId !== current.enterpriseId || basis.chargeId !== line.chargeId
      || basis.counterpartyId !== current.counterpartyId || basis.direction !== "outgoing")
      throw new Error("本行开票依据与原账单费用及往来主体不一致");
    return basis;
  }));
  if (bases.some(basis => JSON.stringify(basis.header) !== JSON.stringify(bases[0].header)))
    throw new Error("所选费用的销购资料、票种或渠道不能合并，请分别准备申请");
  ports.assertCurrent();
  return lines;
}
