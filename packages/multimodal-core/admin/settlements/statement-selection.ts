/** 对账准备只选择同一原收付关系的账单和费用；金额建议、资金占额及正式核销仍由原服务决定。 */
import { StatementPage, StatementSchema, SaveReconciliationDraft, type MoneyMovement, type Statement } from "../../src/settlements/contracts";

const sameParty = (value: Statement, movement: MoneyMovement) => value.tenantId === movement.tenantId && value.enterpriseId === movement.enterpriseId
  && value.counterpartyId === movement.counterpartyId && value.currency === movement.currency
  && value.direction === (movement.kind === "receipt" ? "receivable" : "payable");

export function reconciliationStatementPage(input: unknown, movement: MoneyMovement) {
  const page = StatementPage.parse(input);
  if (page.rows.some(value => !sameParty(value, movement))) throw new Error("原账单列表与所选款项的往来主体或方向不一致");
  return { ...page, rows: page.rows.filter(value => value.state !== "superseded") };
}
export function reconciliationStatementSource(input: unknown, movement: MoneyMovement, statementId: string) {
  const value = StatementSchema.parse(input);
  if (!sameParty(value, movement) || value.id !== statementId || value.state === "superseded"
    || new Set(value.lines.map(line => line.chargeId)).size !== value.lines.length)
    throw new Error("请重新选择当前款项同主体、同方向的未替代账单");
  return value;
}
export function reconciliationStatementCharges(input: unknown, statement: Statement) {
  const ids = SaveReconciliationDraft.shape.chargeIds.parse(input);
  if (new Set(ids).size !== ids.length || ids.some(id => !statement.lines.some(line => line.chargeId === id)))
    throw new Error("本次对账候选须从所选原账单逐行选择，原有其他费用请先核对后移除");
  return ids;
}
