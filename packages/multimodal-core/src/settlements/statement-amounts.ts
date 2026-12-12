/** 账单归集只消费原费用及有效账单；与收付款、核销和开票额度分开，负余额原样保留。 */
import { StatementChargeCapacity, type Charge, type ChargeAdjustment, type Statement } from "./contracts";
import { chargeAmounts, moneyCents, positiveMoney, requirePositiveAmount, settlementConflict, signedMoney } from "./ledger";

export function statementChargeCapacity(charge: Charge, adjustments: ChargeAdjustment[], statements: Statement[], excludedIds: readonly string[] = []) {
  const amounts = chargeAmounts(charge, adjustments), ids = new Set<string>();
  const active = statements.flatMap(statement => {
    if (ids.has(statement.id)) settlementConflict("原费用关联账单重复");
    ids.add(statement.id);
    if (statement.tenantId !== charge.tenantId || statement.enterpriseId !== charge.enterpriseId
      || statement.counterpartyId !== charge.counterpartyId || statement.direction !== charge.direction || statement.currency !== charge.currency)
      settlementConflict("原费用与账单归集主体不一致");
    const lines = statement.lines.filter(line => line.chargeId === charge.id);
    if (lines.length !== 1) settlementConflict("原账单须保留唯一费用归集行");
    requirePositiveAmount(lines[0].amount);
    return ["pending", "disputed", "confirmed"].includes(statement.state) && !excludedIds.includes(statement.id) ? [lines[0]] : [];
  });
  const assigned = active.reduce((sum, line) => sum + moneyCents(line.amount), 0n), available = moneyCents(amounts.gross) - assigned;
  return StatementChargeCapacity.parse({ chargeId: charge.id, confirmedGross: amounts.gross, assignedGross: positiveMoney(assigned), availableGross: signedMoney(available) });
}
