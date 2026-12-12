/** 已获权原费用的对账差额投影；保留认可部分、替代链及已开票占用，不重算税额或最终收费义务。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { z } from "zod";
import { BillingMoney } from "../../billing/contracts";
import { SettlementId, SignedSettlementMoney, StatementSchema, type Charge } from "../contracts";
import { chargeAmounts, moneyCents, positiveMoney, signedMoney } from "../ledger";
import type { SettlementContext } from "../context";
import { assertStatementDispute, disputeConflict } from "./integrity";
import type { StatementDisputeRepository } from "./ports";

export const StatementDisputeExposure = z.object({ chargeId: SettlementId, disputedGross: BillingMoney, uncontestedGross: BillingMoney,
  resolutionPending: z.boolean(), sourceFingerprint: z.string().regex(/^[a-f0-9]{64}$/u) }).strict();
export type StatementDisputeExposure = z.infer<typeof StatementDisputeExposure>;
export const StatementDisputeInvoiceLimit = StatementDisputeExposure.extend({ eligibleGross: BillingMoney,
  maximumInvoiceGross: BillingMoney, availableGross: SignedSettlementMoney }).strict();
export type StatementDisputeInvoiceLimit = z.infer<typeof StatementDisputeInvoiceLimit>;

/** 调用者先沿原业务源核该费用；本函数只参加相同store，不创建读取权限或事务。 */
export async function readStatementDisputeCoverageIn(context: SettlementContext, disputes: Pick<StatementDisputeRepository, "chargeRecords">, input: Charge, statementId?: string) {
  const { store, access, enterprise } = context, charge = input;
  if (charge.tenantId !== access.tenantId || charge.enterpriseId !== enterprise.id) disputeConflict("逐行对账差额越出原费用范围");
  const adjustments = await store.settlements.adjustments(enterprise.id, charge.id);
  if (new Set(adjustments.map(value => value.id)).size !== adjustments.length || adjustments.some(value => value.tenantId !== access.tenantId
    || value.enterpriseId !== enterprise.id || value.chargeId !== charge.id)) disputeConflict("原对账差额缺少唯一同范围费用调整");
  const amounts = chargeAmounts(charge, adjustments);
  const rawStatements = await store.settlements.statementsForCharge(enterprise.id, charge.id), records = await disputes.chargeRecords(enterprise.id, charge.id);
  const statements = new Map(rawStatements.map(raw => { const value = StatementSchema.parse(raw);
    if (value.tenantId !== access.tenantId || value.enterpriseId !== enterprise.id || value.counterpartyId !== charge.counterpartyId
      || value.direction !== charge.direction || !value.lines.some(line => line.chargeId === charge.id)) disputeConflict("原对账差额缺少一致的账单费用关系");
    return [value.id, value] as const; }));
  if (statements.size !== rawStatements.length || new Set(records.map(record => record.id)).size !== records.length) disputeConflict("原对账差额来源重复");
  // 后继账单可能新增费用，原前驱并不包含该行；沿准确replacesId补读谱系，不能假定费用索引已包含全部前驱。
  for (const statement of statements.values()) if (statement.replacesId && !statements.has(statement.replacesId)) {
    const raw = await store.settlements.statement(enterprise.id, statement.replacesId);
    if (!raw) disputeConflict("原账单替代链缺少历史来源");
    const previous = StatementSchema.parse(raw);
    if (previous.id !== statement.replacesId || previous.tenantId !== access.tenantId || previous.enterpriseId !== enterprise.id
      || previous.counterpartyId !== charge.counterpartyId || previous.direction !== charge.direction) disputeConflict("原账单替代链越出准确交易双方");
    statements.set(previous.id, previous);
  }
  const rootFor = (id: string) => {
    const seen = new Set<string>(); let current = statements.get(id);
    while (current?.replacesId) {
      if (seen.has(current.id)) disputeConflict("原账单替代链循环"); seen.add(current.id);
      current = statements.get(current.replacesId); if (!current) disputeConflict("原账单替代链缺少同一费用的历史来源");
    }
    if (!current) disputeConflict("原对账差额缺少原账单"); return current!.id;
  };
  type Group = { amount: bigint; accepted: bigint; open: boolean; evidence: unknown[] };
  const groups = new Map<string, Group>(); let resolutionPending = false;
  const groupFor = (id: string) => { const root = rootFor(id); let value = groups.get(root);
    if (!value) { value = { amount: 0n, accepted: 0n, open: false, evidence: [] }; groups.set(root, value); } return value; };
  for (const statement of statements.values()) if (["pending", "disputed", "confirmed"].includes(statement.state)) {
    const line = statement.lines.find(item => item.chargeId === charge.id); if (!line) continue;
    const group = groupFor(statement.id), amount = moneyCents(line.amount);
    // 一条替代链只有一个当前有效账单；出现并行有效后继时缺少可证明的完整归集，不能相加放大额度。
    if (group.evidence.length) disputeConflict("同一原费用账单替代链存在多个有效后继");
    group.amount = amount; group.accepted = statement.state === "disputed" ? 0n : amount;
    group.open = statement.state === "disputed"; resolutionPending ||= group.open; group.evidence.push(statement);
  }
  for (const raw of records) {
    const record = assertStatementDispute(raw), line = record.lines.find(item => item.chargeId === charge.id);
    if (record.tenantId !== access.tenantId || record.enterpriseId !== enterprise.id || !line || !statements.has(record.id)
      || record.basis.counterpartyId !== charge.counterpartyId || record.basis.direction !== charge.direction) disputeConflict("逐行对账记录越出原费用及交易双方");
    for (const credit of line!.credits) if (!adjustments.some(item => item.id === credit.id && requestFingerprint(item) === requestFingerprint(credit)))
      disputeConflict("原对账冲减缺少不可变原账记录");
    if (record.state === "applied") continue;
    const group = groupFor(record.id), current = moneyCents(line!.currentAmount), accepted = moneyCents(line!.acceptedAmount);
    // 显式逐行认可替换旧整单异议的粗粒度零额；尚未核收的前后继认可取较小值，不能用替代抹掉旧异议。
    const hasReview = group.evidence.some(value => (value as { review?: boolean }).review === true);
    group.accepted = hasReview && group.accepted < accepted ? group.accepted : accepted;
    if (current > group.amount) group.amount = current;
    group.open = true; resolutionPending = true; group.evidence.push({ review: true, record });
  }
  const gross = moneyCents(amounts.gross), assigned = [...groups.values()].reduce((sum, group) => sum + group.amount, 0n);
  const agreed = [...groups.values()].reduce((sum, group) => sum + group.accepted, 0n), unbilled = gross > assigned ? gross - assigned : 0n;
  const uncontested = agreed + unbilled < gross ? agreed + unbilled : gross;
  const exposure = StatementDisputeExposure.parse({ chargeId: charge.id, disputedGross: positiveMoney(gross - uncontested),
    uncontestedGross: positiveMoney(uncontested), resolutionPending,
    sourceFingerprint: requestFingerprint({ charge, adjustments, statements: [...statements.values()].sort((a, b) => a.id.localeCompare(b.id)),
      records: [...records].sort((a, b) => a.id.localeCompare(b.id)) }) });
  const statement = statementId ? statements.get(statementId) : undefined, line = statement?.lines.find(value => value.chargeId === charge.id);
  const accepted = statement && line && ["pending", "confirmed", "disputed"].includes(statement.state) ? groupFor(statement.id).accepted : null;
  const statementAcceptedGross = accepted === null || !line ? null : positiveMoney(accepted < moneyCents(line.amount) ? accepted : moneyCents(line.amount));
  const sourceUpdatedAt = [...statements.values(), ...records].reduce((latest, value) => Date.parse(value.updatedAt) > Date.parse(latest) ? value.updatedAt : latest, charge.updatedAt);
  return { exposure, statementAcceptedGross, sourceUpdatedAt };
}
export async function readStatementDisputeExposureIn(context: SettlementContext, disputes: StatementDisputeRepository, input: Charge): Promise<StatementDisputeExposure> {
  return (await readStatementDisputeCoverageIn(context, disputes, input)).exposure;
}
export function statementDisputeInvoiceLimit(exposure: StatementDisputeExposure, eligibleGross: string, usedGross: bigint): StatementDisputeInvoiceLimit {
  if (usedGross < 0n) disputeConflict("原蓝红票及在途占用来源不平，不能凭负占用增加额度");
  const eligible = moneyCents(eligibleGross), uncontested = moneyCents(exposure.uncontestedGross), maximum = eligible < uncontested ? eligible : uncontested;
  return StatementDisputeInvoiceLimit.parse({ ...exposure, eligibleGross, maximumInvoiceGross: positiveMoney(maximum), availableGross: signedMoney(maximum - usedGross) });
}
