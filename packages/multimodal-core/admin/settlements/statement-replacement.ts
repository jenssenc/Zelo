/** 原已提交账单到替代草稿；仅携带原双方与费用关联，金额和新确认依据由本次明确办理。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { StatementFields, StatementSchema, type Statement } from "../../src/settlements/contracts";
import { StatementDisputeView } from "../../src/settlements/statement-disputes/contracts";
import { destination, permit } from "./shared";

const replaceable = (value: Pick<Statement, "state">) => ["pending", "disputed", "confirmed"].includes(value.state);
export function statementReplacementAction(enterpriseId: string, value: Statement): CoreAdminPageAction<unknown> | undefined {
  if (value.enterpriseId !== enterpriseId || !replaceable(value)) return;
  return { id: "replace-statement", kind: "navigate", label: "编制关联替代账单", permissions: permit("settlements:reconcile"),
    to: destination("settlement-form", { enterpriseId: value.enterpriseId, action: "replace-statement", recordId: value.id }) };
}
export function statementReplacementSource(input: unknown, scope: { tenantId: string; enterpriseId: string; statementId: string }) {
  const source = StatementSchema.parse(input);
  if (source.tenantId !== scope.tenantId || source.enterpriseId !== scope.enterpriseId || source.id !== scope.statementId || !replaceable(source)
    || new Set(source.lines.map(line => line.chargeId)).size !== source.lines.length)
    throw new Error("请读取本企业当前有效的原账单，草稿或已替代账单不能作为新替代来源");
  return { source, fields: { counterpartyId: source.counterpartyId, direction: source.direction, currency: source.currency,
    replacesId: source.id, lines: source.lines.map(line => ({ chargeId: line.chargeId })) } };
}

export function acceptedReplacementLines(view: StatementDisputeView) {
  const { statement, record } = view;
  if (!record || record.state !== "agreed" || !record.counterpartyConfirmation || record.acceptedSourceFingerprint !== view.sourceFingerprint
    || view.resolutionSource || !replaceable(statement) || record.id !== statement.id || record.tenantId !== statement.tenantId
    || record.enterpriseId !== statement.enterpriseId || record.counterpartyId !== statement.counterpartyId || record.direction !== statement.direction
    || record.currency !== statement.currency || record.lines.length !== statement.lines.length) return;
  const agreed = new Map(record.lines.map(row => [row.chargeId, row]));
  if (agreed.size !== record.lines.length || new Set(statement.lines.map(row => row.chargeId)).size !== statement.lines.length
    || statement.lines.some(row => {
      const line = agreed.get(row.chargeId);
      return !line || line.originalAmount !== row.amount || line.currentAmount !== line.acceptedAmount || line.disputedAmount !== "0.00";
    })) return;
  const lines = record.lines.filter(row => row.acceptedAmount !== "0.00").map(({ chargeId, name, acceptedAmount }) => ({ chargeId, name, amount: acceptedAmount }));
  return lines.length ? lines : undefined;
}

export function statementReplacementFromAcceptance(input: unknown, reviewInput: unknown, scope: Parameters<typeof statementReplacementSource>[1]) {
  const { source, fields } = statementReplacementSource(input, scope);
  const review = StatementDisputeView.parse(reviewInput), chosen = acceptedReplacementLines(review);
  if (!chosen || review.statement.id !== source.id || review.statement.tenantId !== source.tenantId || review.statement.enterpriseId !== source.enterpriseId
    || review.statement.revision !== source.revision || review.statement.state !== source.state || review.statement.counterpartyId !== source.counterpartyId
    || review.statement.direction !== source.direction || review.statement.currency !== source.currency || review.statement.amount !== source.amount
    || JSON.stringify(review.statement.lines) !== JSON.stringify(source.lines)) throw new Error("原账单与本次逐行认可已变化，请重新核对双方确认的金额");
  const lines = StatementFields.shape.lines.parse(chosen.map(({ chargeId, amount }) => ({ chargeId, amount })));
  return { source, fields: { ...fields, lines }, acceptance: { key: JSON.stringify([source.revision, review.record!.revision, review.sourceFingerprint, lines]), lines: chosen } };
}
