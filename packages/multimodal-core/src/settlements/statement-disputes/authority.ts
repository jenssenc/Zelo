/** 当前财务或本方客户逐业务复权；历史原文不按当前金额重算，也不借客户关系取得采购读权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { CorePrincipal } from "@rental-os/core-contracts";
import { MultimodalError } from "../../contracts";
import { StatementSchema, type Charge, type SettlementPermission, type Statement } from "../contracts";
import { chargeAmounts } from "../ledger";
import { assertSettlementReceiptAuthority } from "../receipt-authority";
import type { SettlementAccess, SettlementStore } from "../ports";
import type { StatementDisputeContext, StatementDisputeOptions } from "./ports";

export const disputeDenied = (): never => { throw new MultimodalError("denied", "当前身份无权读取或办理该原账单的逐行对账"); };
export async function statementDisputeContext(options: StatementDisputeOptions, principal: CorePrincipal, store: SettlementStore,
  access: SettlementAccess, enterpriseId: string, customerId: string | null): Promise<StatementDisputeContext> {
  if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || !["operator", "client"].includes(principal.audience)) return disputeDenied();
  if (principal.audience === "operator") {
    if (customerId) return disputeDenied();
    const context = await options.runner.context(store, access, enterpriseId);
    await options.runner.authorize(context, "settlements:read"); return { ...context, principal, customerId };
  }
  if (!customerId || !access.settlementPermissions?.includes("settlements:self")) return disputeDenied();
  const enterprise = await store.find(enterpriseId), customer = await store.directory.party(enterpriseId, customerId);
  const member = (await store.directory.customerMembers(enterpriseId, customerId)).find(item => item.active && item.userId === access.userId);
  if (!enterprise || enterprise.tenantId !== access.tenantId || !customer || customer.kind !== "customer" || customer.state === "deleted" || !member) return disputeDenied();
  return { store, access, enterprise, principal, customerId };
}
export async function assertStatementDisputeWrite(context: StatementDisputeContext, options: StatementDisputeOptions, permission: SettlementPermission) {
  if (!["active", "suspended"].includes(context.enterprise.state)) return disputeDenied();
  if (context.principal.audience === "operator") return options.runner.authorize(context, permission, true);
  if (permission !== "settlements:reconcile" || !context.customerId) return disputeDenied();
  const member = (await context.store.directory.customerMembers(context.enterprise.id, context.customerId))
    .find(item => item.active && item.userId === context.access.userId);
  if (!member || !["administrator", "finance"].includes(member.role)) return disputeDenied();
}
export async function assertDisputeStatement(context: StatementDisputeContext, options: StatementDisputeOptions, input: Statement) {
  const value = StatementSchema.parse(input);
  if (value.tenantId !== context.access.tenantId || value.enterpriseId !== context.enterprise.id) return disputeDenied();
  if (context.principal.audience === "operator") {
    await assertSettlementReceiptAuthority(context, options.runner.sources, { kind: "statement", value, evidence: value.evidence }); return value;
  }
  if (value.direction !== "receivable" || value.counterpartyId !== context.customerId) return disputeDenied();
  const business = async (reference: Charge["business"]) => {
    const fact = await options.runner.sources.customerBusiness?.(context.store, context.access, context.enterprise.id, context.customerId!, reference);
    if (!fact || fact.tenantId !== context.access.tenantId || fact.enterpriseId !== context.enterprise.id || fact.userId !== context.access.userId
      || fact.customerId !== context.customerId || fact.business.kind !== reference.kind || fact.business.id !== reference.id) return disputeDenied();
  };
  for (const line of value.lines) {
    const charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId);
    if (!charge || charge.id !== line.chargeId || charge.tenantId !== context.access.tenantId || charge.enterpriseId !== context.enterprise.id
      || charge.direction !== value.direction || charge.counterpartyId !== context.customerId) return disputeDenied();
    await business(charge.business);
    const original = value.chargeSnapshots.find(item => item.chargeId === line.chargeId); if (original) await business(original.business);
  }
  return value;
}
export async function disputeFinancialSource(context: StatementDisputeContext, options: StatementDisputeOptions, statement: Statement) {
  await assertDisputeStatement(context, options, statement);
  const charges: Charge[] = [], facts = [], times = [statement.createdAt];
  for (const line of statement.lines) {
    const charge = await context.store.settlements.charge(context.enterprise.id, line.chargeId); if (!charge) return disputeDenied();
    const adjustments = await context.store.settlements.adjustments(context.enterprise.id, line.chargeId);
    if (adjustments.some(item => item.tenantId !== context.access.tenantId || item.enterpriseId !== context.enterprise.id || item.chargeId !== charge.id)) return disputeDenied();
    charges.push(charge); facts.push({ charge, adjustments: [...adjustments].sort((a, b) => a.id.localeCompare(b.id)), amounts: chargeAmounts(charge, adjustments) });
    times.push(charge.updatedAt, ...adjustments.map(item => item.updatedAt));
  }
  // 状态／双方点确认不会改变计费依据；原额、历史主体和全部当前调整参与指纹，收款不参与重新定价。
  const fingerprint = requestFingerprint({ statementId: statement.id, tenantId: statement.tenantId, enterpriseId: statement.enterpriseId,
    lines: statement.lines, seller: statement.seller, buyer: statement.buyer, counterpartyId: statement.counterpartyId, direction: statement.direction, facts });
  return { charges, facts, fingerprint, sourceUpdatedAt: times.reduce((latest, value) => Date.parse(value) > Date.parse(latest) ? value : latest) };
}
