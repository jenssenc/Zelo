/** 保留原账单、逐行金额与历史；财务答复只引用已经落原账的冲减，不以答复生成减款。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { Statement } from "../contracts";
import { moneyCents } from "../ledger";
import { StatementDisputeRecord, type StatementDisputeAction, type StoredStatementDisputeReceipt } from "./contracts";

export function disputeConflict(message: string): never { throw new MultimodalError("state_conflict", message); }
export const statementResolutionLines = (record: StatementDisputeRecord) => record.lines.filter(line => line.currentAmount !== "0.00")
  .map(line => ({ chargeId: line.chargeId, amount: line.currentAmount }));
export function statementResolutionMatches(value: Statement["lines"], expected: Statement["lines"]) {
  const amounts = new Map(expected.map(line => [line.chargeId, line.amount]));
  return amounts.size === expected.length && value.length === expected.length && new Set(value.map(line => line.chargeId)).size === expected.length
    && value.every(line => amounts.get(line.chargeId) === line.amount);
}
export function assertStatementDispute(input: StatementDisputeRecord): StatementDisputeRecord {
  const value = StatementDisputeRecord.parse(input), basis = value.basis;
  if (value.id !== basis.id || value.tenantId !== basis.tenantId || value.enterpriseId !== basis.enterpriseId
    || value.lines.length !== basis.lines.length || new Set(value.lines.map(line => line.chargeId)).size !== value.lines.length)
    disputeConflict("逐行对账与原账单范围或费用集合不一致");
  const credits = new Set<string>();
  for (const line of value.lines) {
    const original = basis.lines.find(item => item.chargeId === line.chargeId);
    if (!original || original.amount !== line.originalAmount) disputeConflict("逐行对账改动了原账单行金额");
    for (const credit of line.credits) {
      if (credits.has(credit.id) || credit.chargeId !== line.chargeId || credit.tenantId !== value.tenantId
        || credit.enterpriseId !== value.enterpriseId || credit.kind !== "credit" || moneyCents(credit.amounts.gross) <= 0n)
        disputeConflict("逐行冲减须为唯一原费用的真实正额冲减");
      credits.add(credit.id);
    }
    const reduction = line.credits.reduce((sum, item) => sum + moneyCents(item.amounts.gross), 0n);
    if (moneyCents(line.currentAmount) + reduction !== moneyCents(line.originalAmount)
      || moneyCents(line.acceptedAmount) + moneyCents(line.disputedAmount) !== moneyCents(line.currentAmount))
      disputeConflict("原额、已冲减、认可额及争议额不平");
    if (line.decisionBy.method === "member" || line.response && (line.response.actor.method !== "member"
      || new Set(line.response.adjustmentIds).size !== line.response.adjustmentIds.length
      || line.response.adjustmentIds.some(id => !line.credits.some(item => item.id === id))
      || (line.response.kind === "uphold") !== (line.response.adjustmentIds.length === 0)
      || line.response.kind === "withdraw" && line.currentAmount !== "0.00"))
      disputeConflict("认可方、实际处理人或冲减答复不一致");
  }
  const total = basis.lines.reduce((sum, line) => sum + moneyCents(line.amount), 0n);
  if (total !== moneyCents(basis.amount)) disputeConflict("原账单合计与行金额不一致");
  const agreed = value.lines.every(line => line.disputedAmount === "0.00");
  if ((value.state === "agreed" || value.state === "applied") !== (value.counterpartyConfirmation !== null)
    || (value.counterpartyConfirmation !== null) !== (value.acceptedSourceFingerprint !== null)
    || value.counterpartyConfirmation?.method === "member" || value.counterpartyConfirmation && !agreed
    || (value.state === "applied") !== (value.result !== null)) disputeConflict("逐行认可或正式替代结果缺少准确双方依据");
  if (value.result) {
    const { original, replacement, handledBy } = value.result;
    if (handledBy.method !== "member" || handledBy.actorId !== value.updatedBy || handledBy.at !== value.updatedAt)
      disputeConflict("原账处理结果缺少当次责任财务及发生时间");
    if (original.id !== basis.id || !["superseded", "confirmed"].includes(original.state) || original.tenantId !== value.tenantId
      || original.enterpriseId !== value.enterpriseId || requestFingerprint(original.lines) !== requestFingerprint(basis.lines))
      disputeConflict("原账单替代结果改变了原行或范围");
    const expected = statementResolutionLines(value);
    if (replacement ? replacement.replacesId !== basis.id || replacement.state !== "confirmed" || !replacement.ownerConfirmation
      || !replacement.counterpartyConfirmation || replacement.tenantId !== value.tenantId || replacement.enterpriseId !== value.enterpriseId
      || replacement.counterpartyId !== basis.counterpartyId || replacement.direction !== basis.direction
      || original.state !== "superseded" || !statementResolutionMatches(replacement.lines, expected)
      : original.state === "confirmed" ? !original.ownerConfirmation || !original.counterpartyConfirmation
        || !statementResolutionMatches(original.lines, expected) : expected.length !== 0)
      disputeConflict("替代账单与双方认可的实际费用行不一致");
  }
  return value;
}
export function assertStatementDisputeTransition(previous: StatementDisputeRecord | undefined, input: StatementDisputeRecord, action: StatementDisputeAction) {
  const value = assertStatementDispute(input);
  if (!previous) { if (action !== "decide" || value.revision !== 1 || value.result) disputeConflict("逐行对账先保存本次明确认可及异议"); return; }
  assertStatementDispute(previous);
  if (previous.state === "applied" || value.revision !== previous.revision + 1 || value.id !== previous.id
    || value.createdBy !== previous.createdBy || value.createdAt !== previous.createdAt
    || requestFingerprint(value.basis) !== requestFingerprint(previous.basis)) disputeConflict("原逐行对账及历史不可覆盖");
  for (const line of previous.lines) {
    const next = value.lines.find(item => item.chargeId === line.chargeId)!;
    if (requestFingerprint(next.credits.slice(0, line.credits.length)) !== requestFingerprint(line.credits)
      || action !== "respond" && next.credits.length !== line.credits.length) disputeConflict("已落原账的冲减关联不能移除或另作认可调整");
  }
  if (action === "apply" && (previous.state !== "agreed" || value.state !== "applied"
    || requestFingerprint(value.lines) !== requestFingerprint(previous.lines))) disputeConflict("只有已获对方明确认可的准确结果可以替代原账单");
}
export function assertStatementDisputeReceipt(input: StoredStatementDisputeReceipt) {
  const value = assertStatementDispute(input.record);
  if (input.operationId !== value.lastOperationId || input.actorId !== value.updatedBy || input.enterpriseId !== value.enterpriseId
    || input.tenantId !== value.tenantId || input.enterprise.id !== value.enterpriseId || input.enterprise.tenantId !== value.tenantId
    || input.action !== "decide" && input.audience !== "operator" || input.action === "apply" && value.state !== "applied")
    disputeConflict("原逐行对账收据、办理人及真实企业快照不一致");
  return value;
}
