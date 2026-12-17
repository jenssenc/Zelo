/** 账单归集只消费原费用及有效账单；与收付款、核销和开票额度分开，负余额原样保留。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../contracts";
import { StatementChargeCapacity, type Charge, type ChargeAdjustment, type SettlementAllocation, type Statement } from "./contracts";
import type { SettlementContext } from "./context";
import { activeRefund, allocationRemaining, chargeAmounts, moneyCents, netAllocated, positiveMoney, requirePositiveAmount, settlementConflict, signedMoney } from "./ledger";
import type { SettlementRepository } from "./ports";
import type { PaymentOrder } from "./payment-orders/contracts";
import { allocationDebtHeld, paymentDebtHeld } from "./payment-orders/rules";
import type { StatementPaymentBalance } from "./statement-disputes/contracts";
import { readStatementDisputeCoverageIn } from "./statement-disputes/exposure";
import type { StatementDisputeRepository } from "./statement-disputes/ports";

export const activeStatement = (statement: Statement) => ["pending", "disputed", "confirmed"].includes(statement.state);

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
    return activeStatement(statement) && !excludedIds.includes(statement.id) ? [lines[0]] : [];
  });
  const assigned = active.reduce((sum, line) => sum + moneyCents(line.amount), 0n), available = moneyCents(amounts.gross) - assigned;
  return StatementChargeCapacity.parse({ chargeId: charge.id, confirmedGross: amounts.gross, assignedGross: positiveMoney(assigned), availableGross: signedMoney(available) });
}

const statementScopeMatches = (value: Statement, charge: Charge) => value.tenantId === charge.tenantId && value.enterpriseId === charge.enterpriseId
  && value.counterpartyId === charge.counterpartyId && value.direction === charge.direction && value.currency === charge.currency;

async function readStatementLineageIn(repository: SettlementRepository, charge: Charge) {
  const related = await repository.statementsForCharge(charge.enterpriseId, charge.id), bills = new Map(related.map(value => [value.id, value]));
  if (bills.size !== related.length || related.some(bill => !statementScopeMatches(bill, charge) || bill.lines.filter(value => value.chargeId === charge.id).length !== 1))
    return settlementConflict("付款须对应同一原账单及唯一费用行");
  const owners = new Map<string, string>();
  for (const bill of related.filter(activeStatement)) {
    const visited = new Set<string>();
    let current: Statement | undefined = bill;
    while (current) {
      if (visited.has(current.id) || !statementScopeMatches(current, charge) || current.lines.filter(value => value.chargeId === charge.id).length > 1
        || current.id !== bill.id && current.state !== "superseded") return settlementConflict("原账单替代关系与费用或主体不符");
      visited.add(current.id);
      if (current.lines.some(value => value.chargeId === charge.id)) {
        const previousOwner = owners.get(current.id);
        if (previousOwner && previousOwner !== bill.id) return settlementConflict("同一原账单费用已被多个有效版本承接");
        owners.set(current.id, bill.id);
      } else break; // 被替代账单已拆出的费用不自动继承到后来重新加入的账单。
      const previousId: string | null = current.replacesId;
      if (!previousId) break;
      current = bills.get(previousId) ?? await repository.statement(charge.enterpriseId, previousId);
      if (!current || current.id !== previousId) return settlementConflict("缺少原账单替代记录，须核原付款归属");
      bills.set(previousId, current);
    }
  }
  return { related, bills, owners };
}

/** 仅供已核实到账使用；续用同一费用在替代谱系中的唯一已双签账单，不改原债务编号。 */
export async function readReceiptStatementReplacementIn(repository: SettlementRepository, charge: Charge, original: Statement) {
  const { bills, owners } = await readStatementLineageIn(repository, charge);
  const replacement = bills.get(owners.get(original.id) ?? "");
  const party = (value: Statement["seller"]) => JSON.stringify([value.kind, value.legalName, value.registrationCode, value.enterpriseId, value.directoryPartyId]);
  if (original.state !== "superseded" || requestFingerprint(bills.get(original.id) ?? null) !== requestFingerprint(original)
    || !replacement || replacement.id === original.id || replacement.state !== "confirmed" || !replacement.ownerConfirmation || !replacement.counterpartyConfirmation
    || party(original.seller) !== party(replacement.seller) || party(original.buyer) !== party(replacement.buyer))
    return settlementConflict("原付款账单已替代，须核同一原费用的双方已确认有效账单后再关联到账");
  return replacement;
}

/** 按原账单归属扣已核销及在途金额。没有确切归属的历史款项不能算给其他账单来腾出可付额。 */
export async function readStatementPaymentBasisIn(repository: SettlementRepository, charge: Charge, statement: Statement,
  allocations: SettlementAllocation[], orders: PaymentOrder[], otherHeld = 0n, excludingOrderId?: string) {
  const { related, bills, owners } = await readStatementLineageIn(repository, charge);
  const line = statement.lines.find(value => value.chargeId === charge.id);
  if (!line || !statementScopeMatches(statement, charge) || !activeStatement(statement)
    || requestFingerprint(bills.get(statement.id) ?? null) !== requestFingerprint(statement))
    return settlementConflict("付款须对应同一原有效账单及费用行");
  const ownerOf = (id: string | null | undefined) => id ? owners.get(id) : undefined;
  const applies = (id: string | null | undefined) => !ownerOf(id) || ownerOf(id) === statement.id;
  let assigned = 0n, unattributed = 0n;
  const assignedAllocations: { allocation: SettlementAllocation; remaining: bigint }[] = [];
  const attributed: Array<{ id: string; statementId: string | null; amount: string }> = [];
  const drafts = new Map<string, Awaited<ReturnType<SettlementRepository["reconciliationDraft"]>>>();
  for (const allocation of allocations.filter(value => value.kind === "allocate")) {
    if (allocation.tenantId !== charge.tenantId || allocation.enterpriseId !== charge.enterpriseId || allocation.chargeId !== charge.id)
      return settlementConflict("原核销与账单费用范围不符");
    let originalId = allocation.statementId ?? null;
    if (allocation.reconciliationId) {
      const id = allocation.reconciliationId;
      if (!drafts.has(id)) drafts.set(id, await repository.reconciliationDraft(charge.enterpriseId, id));
      const draft = drafts.get(id);
      if (draft && (draft.id !== id || draft.tenantId !== charge.tenantId || draft.enterpriseId !== charge.enterpriseId
        || draft.movementId !== allocation.movementId || draft.counterpartyId !== charge.counterpartyId || draft.direction !== charge.direction
        || draft.movementState !== "confirmed" || draft.currency !== charge.currency
        || !draft.candidates.some(value => value.chargeId === charge.id && moneyCents(value.proposedAmount) >= moneyCents(allocation.amount))
        || originalId !== null && originalId !== draft.statementId)) return settlementConflict("核销与原账单建议或原款项不符");
      originalId = draft?.statementId ?? originalId;
    }
    const amount = allocationRemaining(allocation, allocations);
    const owner = ownerOf(originalId);
    if (!owner) unattributed += amount;
    else if (owner === statement.id) { assigned += amount; assignedAllocations.push({ allocation, remaining: amount }); }
    attributed.push({ id: allocation.id, statementId: originalId, amount: positiveMoney(amount) });
  }
  const held = paymentDebtHeld(orders, charge.enterpriseId, charge.business.id, charge.id, excludingOrderId, applies) + otherHeld;
  const used = assigned + unattributed + held, remaining = moneyCents(line.amount) - used;
  const activeGross = related.filter(activeStatement).reduce((sum, bill) => sum
    + moneyCents(bill.lines.find(value => value.chargeId === charge.id)!.amount), 0n);
  return { used, available: remaining > 0n ? remaining : 0n, assigned, unattributed, held, activeGross, assignedAllocations,
    sourceFingerprint: requestFingerprint({ statementId: statement.id,
    owners: [...owners].sort(([left], [right]) => left.localeCompare(right)), attributed: attributed.sort((a, b) => a.id.localeCompare(b.id)), held: held.toString() }) };
}

/** 共用原付款上限的当前只读投影。调用者须先复权整张账单；不回填旧账单或原收据。 */
export async function readStatementPaymentIn(context: SettlementContext, disputes: Pick<StatementDisputeRepository, "chargeRecords">,
  statement: Statement, charges: readonly Charge[]): Promise<StatementPaymentBalance | null> {
  if (!activeStatement(statement)) return null;
  const repo = context.store.settlements, { tenantId } = context.access, enterpriseId = context.enterprise.id;
  const refunds = new Map<string, Awaited<ReturnType<SettlementRepository["movementRefunds"]>>>();
  let assigned = 0n, unattributed = 0n, held = 0n, reservedRefund = 0n, available = 0n, remaining = 0n, complete = true;
  const lines: StatementPaymentBalance["lines"] = [];
  for (const line of statement.lines) {
    const charge = charges.find(value => value.id === line.chargeId);
    if (!charge || charge.tenantId !== tenantId || charge.enterpriseId !== enterpriseId
      || charge.direction !== statement.direction || charge.counterpartyId !== statement.counterpartyId || charge.currency !== statement.currency)
      return settlementConflict("原账单缺少一致的费用付款来源");
    const [adjustments, allocations, orders, plans, coverage] = await Promise.all([
      repo.adjustments(enterpriseId, charge.id), repo.allocations(enterpriseId, { chargeId: charge.id }),
      charge.direction === "receivable" ? repo.paymentOrders.debtOrders(enterpriseId, charge.business.id, charge.id) : [],
      charge.direction === "payable" ? repo.paymentOrders.debtPlans(enterpriseId, charge.id) : [],
      readStatementDisputeCoverageIn(context, disputes, charge, statement.id)
    ]);
    if (allocations.some(value => value.tenantId !== tenantId || value.enterpriseId !== enterpriseId || value.chargeId !== charge.id)
      || orders.some(value => value.tenantId !== tenantId) || plans.some(value => value.tenantId !== tenantId || value.enterpriseId !== enterpriseId)
      || coverage.statementAcceptedGross === null) return settlementConflict("付款、核销或认可范围与原账单不符");
    const planHeld = allocationDebtHeld(plans, charge.id), allHeld = planHeld + paymentDebtHeld(orders, enterpriseId, charge.business.id, charge.id);
    const bill = await readStatementPaymentBasisIn(repo, charge, statement, allocations, orders, planHeld);
    const gross = moneyCents(chargeAmounts(charge, adjustments).gross), allUsed = netAllocated(allocations) + allHeld;
    const original = moneyCents(line.amount), accepted = moneyCents(coverage.statementAcceptedGross);
    let canPay = bill.available;
    const limits = [gross - allUsed];
    if (coverage.exposure.resolutionPending) limits.push(moneyCents(coverage.exposure.uncontestedGross) - allUsed, accepted - bill.used);
    for (const limit of limits) if (limit < canPay) canPay = limit;
    if (canPay < 0n || charge.state !== "confirmed") canPay = 0n;

    // 只有费用及账单义务仍一致、原款项可准确归属时，才发布确定的未清金额。
    const lineRemaining = charge.state === "confirmed" && !bill.unattributed && bill.activeGross <= gross
      && allUsed - allHeld <= gross && bill.assigned <= original && accepted === original ? original - bill.assigned : null;
    let lineRefund = 0n;
    for (const { allocation, remaining } of bill.assignedAllocations) {
      const { movementId } = allocation;
      if (!refunds.has(movementId)) {
        const rows = await repo.movementRefunds(enterpriseId, movementId);
        if (new Set(rows.map(row => row.id)).size !== rows.length || rows.some(row => row.tenantId !== tenantId
          || row.enterpriseId !== enterpriseId || row.movementId !== movementId)) return settlementConflict("原退款占额与核销款项不符");
        refunds.set(movementId, rows);
      }
      const pending = refunds.get(movementId)!.filter(activeRefund).flatMap(row => row.allocations)
        .filter(row => row.allocationId === allocation.id).reduce((sum, row) => sum + moneyCents(row.amount), 0n);
      if (pending > remaining) return settlementConflict("原退款占额超过本账单的净核销");
      lineRefund += pending;
    }
    lines.push({ chargeId: charge.id, assignedGross: positiveMoney(bill.assigned), unattributedGross: positiveMoney(bill.unattributed),
      heldGross: positiveMoney(bill.held), reservedRefundGross: positiveMoney(lineRefund), availableGross: positiveMoney(canPay),
      remainingGross: lineRemaining === null ? null : positiveMoney(lineRemaining) });
    if (lineRemaining === null) complete = false; else remaining += lineRemaining;
    assigned += bill.assigned; unattributed += bill.unattributed; held += bill.held; reservedRefund += lineRefund; available += canPay;
  }
  return { status: !complete ? "needs_review" : remaining === 0n ? "settled" : assigned > 0n ? "partial" : "unpaid",
    assignedGross: positiveMoney(assigned), unattributedGross: positiveMoney(unattributed), heldGross: positiveMoney(held),
    reservedRefundGross: positiveMoney(reservedRefund), availableGross: positiveMoney(available), remainingGross: complete ? positiveMoney(remaining) : null, lines };
}

/** 供已复权的当前账单页面和文件复用；历史版本或缺少原付款依据时不返回合成余额。 */
export async function readObservedStatementPaymentIn(context: SettlementContext, statement: Statement,
  disputes?: Pick<StatementDisputeRepository, "chargeRecords">, charges?: readonly Charge[]) {
  if (!activeStatement(statement) || !disputes) return null;
  if (!charges) {
    const originals: Charge[] = [];
    for (const line of statement.lines) {
      const charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId);
      if (!charge || charge.id !== line.chargeId) return null;
      originals.push(charge);
    }
    charges = originals;
  }
  try { return await readStatementPaymentIn(context, disputes, statement, charges); }
  catch (error) {
    if (!(error instanceof MultimodalError) || error.code !== "state_conflict") throw error;
    return null;
  }
}
