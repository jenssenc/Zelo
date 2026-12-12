/** 原已提交账单到替代草稿；仅携带原双方与费用关联，金额和新确认依据由本次明确办理。 */
import type { CoreAdminPageAction } from "@rental-os/platform-admin/core";
import { StatementSchema, type Statement } from "../../src/settlements/contracts";
import { destination, permit } from "./shared";

const replaceable = (value: Statement) => ["pending", "disputed", "confirmed"].includes(value.state);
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
