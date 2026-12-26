/** 待收按原费用归集，预收按原到账流水单列。账单只作来源，不能重复构成应收。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { Charge, MoneyMovement, SettlementAllocation, Statement } from "../settlements/contracts";
import { moneyCents, movementBalance, positiveMoney, settlementConflict, signedMoney } from "../settlements/ledger";
import type { SettlementRepository, SettlementStore } from "../settlements/ports";
import type { ReceivableBreakdown, ReportQuery, ReportRow } from "./contracts";
import { pages } from "./history";
import type { ReportingStore } from "./ports";
import { businessKey, knownBy, matchesBusiness, reportReference, reportRow, signedCents } from "./rules";
import type { ReportingDataset } from "./sources";

export async function receivableAtCutoff(repository: SettlementRepository, current: Charge, cutoff: string) {
  let charge = current;
  while (!knownBy(charge.updatedAt, cutoff) || charge.confirmedAt && !knownBy(charge.confirmedAt, cutoff)) {
    const revision = charge.revision - 1;
    if (!revision || !repository.receivableRevision) return;
    const previous = await repository.receivableRevision(current.enterpriseId, current.id, revision);
    if (!previous) return;
    if (previous.tenantId !== current.tenantId || previous.enterpriseId !== current.enterpriseId || previous.id !== current.id
      || previous.createdAt !== current.createdAt || previous.revision !== revision || previous.direction !== "receivable"
      || !knownBy(previous.updatedAt, charge.updatedAt) || requestFingerprint(previous.source) !== requestFingerprint(current.source))
      return settlementConflict("原应收修订顺序或范围不一致");
    charge = previous;
  }
  return charge;
}

// 退款反向核销和资金结果在同一事务中依次登记。截止点落在两次登记之间时整笔退款尚未生效。
export async function allocationsAtCutoff(repository: SettlementRepository, entries: SettlementAllocation[], cutoff: string) {
  const selected: SettlementAllocation[] = [];
  for (const entry of entries) {
    if (!knownBy(entry.createdAt, cutoff)) continue;
    if (entry.kind === "refund") {
      const refund = entry.refundId && await repository.refund(entry.enterpriseId, entry.refundId);
      if (!refund || refund.tenantId !== entry.tenantId || refund.enterpriseId !== entry.enterpriseId || refund.id !== entry.refundId
        || refund.movementId !== entry.movementId || refund.state !== "succeeded" || !refund.resultAt
        || !refund.allocations.some(line => line.allocationId === entry.originalId && line.amount === entry.amount))
        return settlementConflict("退款反向核销缺少同一原款项、原核销和实际退款结果");
      if (!knownBy(refund.updatedAt, cutoff) || !knownBy(refund.resultAt, cutoff)) continue;
    }
    selected.push(entry);
  }
  return selected;
}

// 已出账后可以确认、异议或被替代。原提交收据固定当时的金额与行，避免引用后续状态。
export async function submittedStatement(store: Pick<SettlementStore, "receipt">, current: Statement, operationId: string) {
  const receipt = await store.receipt(operationId);
  const result = receipt?.settlement;
  if (!receipt || receipt.operationId !== operationId || receipt.enterprise.tenantId !== current.tenantId
    || receipt.enterprise.id !== current.enterpriseId || result?.kind !== "statement") return settlementConflict("账单原提交收据与所属企业不一致");
  const original = result.value;
  const basis = (value: Statement) => requestFingerprint([value.tenantId, value.enterpriseId, value.id, value.createdAt, value.direction,
    value.counterpartyId, value.currency, value.amount, value.replacesId, value.lines, value.chargeSnapshots, value.buyer, value.seller]);
  if (original.state !== "pending" || original.ownerConfirmation || original.counterpartyConfirmation || original.revision > current.revision
    || !knownBy(original.updatedAt, current.updatedAt) || basis(original) !== basis(current)) return settlementConflict("原提交账单与当期费用行不一致");
  if (new Set(original.lines.map(line => line.chargeId)).size !== original.lines.length
    || original.lines.reduce((sum, line) => sum + moneyCents(line.amount), 0n) !== moneyCents(original.amount)) settlementConflict("原账单费用重复或合计不符");
  return original;
}

async function linkStatements(store: ReportingStore, enterpriseId: string, cutoff: string, rows: ReportRow[], missing: Set<string>) {
  const charges = new Map(rows.filter(row => row.references[0].enterpriseId === enterpriseId).map(row => [row.key, row]));
  if (!charges.size) return;
  const repository = store.settlements;
  for await (const page of pages((offset, limit) => repository.statements(enterpriseId, { offset, limit, direction: "receivable" }), row => row.id)) {
    const related = page.filter(bill => bill.state !== "draft" && knownBy(bill.createdAt, cutoff)
      && !(bill.state === "superseded" && knownBy(bill.updatedAt, cutoff)) && bill.lines.some(line => charges.has(line.chargeId)));
    if (!related.length) continue;
    const submissions = await repository.statementSubmissions?.(enterpriseId, related.map(bill => bill.id));
    for (const current of related) {
      const operationId = submissions?.get(current.id);
      if (!operationId) {
        missing.add("部分账单缺少原提交版本，按费用原账核对待收");
        continue;
      }
      const bill = await submittedStatement(store, current, operationId);
      if (!knownBy(bill.updatedAt, cutoff)) continue;
      for (const line of bill.lines) {
        const row = charges.get(line.chargeId);
        if (!row) continue;
        if (bill.direction !== "receivable" || bill.counterpartyId !== row.receivable?.counterpartyId) settlementConflict("账单与费用的往来方或方向不一致");
        row.references.push(reportReference(enterpriseId, "statement", bill.id, bill.revision));
        row.facts.push({ label: "原账单 " + bill.id.slice(0, 8) + " 归集额（元）", value: line.amount });
      }
    }
  }
}

async function advanceRow(repository: SettlementRepository, movement: MoneyMovement, cutoff: string) {
  const { enterpriseId, id } = movement;
  const entries = await repository.allocations(enterpriseId, { movementId: id });
  const allocations = await allocationsAtCutoff(repository, entries, cutoff);
  const refunds = await repository.movementRefunds(enterpriseId, id);
  if (new Set(refunds.map(row => row.id)).size !== refunds.length || refunds.some(row => row.tenantId !== movement.tenantId
    || row.enterpriseId !== enterpriseId || row.movementId !== id || row.state === "succeeded" && !row.resultAt))
    return settlementConflict("预收原退款范围或结果不完整");
  // 只列已到账尚未核销的账面资金。退款在途和预收用途会限制可用额，不能当作已退款减掉。
  const succeeded = refunds.filter(row => row.state === "succeeded" && knownBy(row.updatedAt, cutoff) && knownBy(row.resultAt!, cutoff));
  const balance = movementBalance(movement, allocations, succeeded);
  if (balance.availableAmount === "0.00") return;
  const row = reportRow("advance:" + id, "未分配预收", balance.availableAmount, "CNY", reportReference(enterpriseId, "movement", id, movement.revision),
    movement.verifiedAt, null, [{ label: "原到账（元）", value: movement.amount }, { label: "已退款（元）", value: balance.refundedAmount },
      { label: "已净核销（元）", value: balance.allocatedAmount }]);
  row.receivable = { category: "advance", counterpartyId: movement.counterpartyId };
  for (const entry of allocations) row.references.push(reportReference(enterpriseId, "allocation", entry.id, entry.revision));
  return row;
}

export async function receivableBreakdown(store: ReportingStore, dataset: ReportingDataset, query: ReportQuery,
  rows: ReportRow[], drafts: ReportRow[], draftComplete: boolean, balance: string | null): Promise<ReceivableBreakdown> {
  const missing = new Set<string>();
  const businesses = new Map(dataset.businesses.map(item => [businessKey(item.enterpriseId, item.business), item]));
  const separateRows = [...drafts];
  let advance = 0n, complete = true, outstanding = 0n, excess = 0n;
  for (const row of rows) {
    const amount = signedCents(row.value!);
    if (amount < 0n) excess -= amount;
    else outstanding += amount;
  }
  if (balance !== null && signedMoney(outstanding - excess) !== balance) settlementConflict("待收正负明细与总账不一致");
  const { filter, cutoff } = query;
  for (const enterpriseId of dataset.enterpriseIds) {
    await linkStatements(store, enterpriseId, cutoff, rows, missing);
    for await (const page of pages((offset, limit) => store.settlements.movements(enterpriseId,
      { offset, limit, direction: "receivable", counterpartyId: filter.customerId }), row => row.id)) {
      for (const movement of page) {
        if (movement.kind !== "receipt" || filter.customerId && movement.counterpartyId !== filter.customerId)
          return settlementConflict("原收款与查询客户或方向不符");
        if (movement.claim || movement.state !== "confirmed" || !knownBy(movement.createdAt, cutoff) || !knownBy(movement.updatedAt, cutoff)) continue;
        if (movement.business) {
          const business = businesses.get(businessKey(enterpriseId, movement.business));
          if (!business || business.customerId !== movement.counterpartyId) { complete = false; continue; }
          if (!matchesBusiness(business, query)) continue;
        } else if (filter.mode || filter.region || filter.routeId) continue;
        if (!movement.verifiedAt || !movement.bankReference || !movement.verificationEvidence || !movement.verifiedBy) { complete = false; continue; }
        if (!knownBy(movement.verifiedAt, cutoff) || !knownBy(movement.occurredAt, cutoff)) continue;
        const row = await advanceRow(store.settlements, movement, cutoff);
        if (!row) continue;
        separateRows.push(row);
        advance += moneyCents(row.value!);
      }
    }
  }
  if (!complete) missing.add("部分收款缺少到账依据或合同归属，未分配预收待核");
  if (!draftComplete) missing.add("部分费用缺少截止时的原修订或业务归属，未确认费用待核");
  return { outstanding: balance === null ? null : positiveMoney(outstanding), excess: balance === null ? null : positiveMoney(excess),
    advance: complete ? positiveMoney(advance) : null,
    draft: draftComplete ? positiveMoney(drafts.reduce((sum, row) => sum + moneyCents(row.value!), 0n)) : null,
    separateRows, missing: [...missing] };
}
