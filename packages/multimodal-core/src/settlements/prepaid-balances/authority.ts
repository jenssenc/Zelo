/** 当前双方身份及原业务范围；确认方由原audience决定，客户端不能填写卖方确认。 */
import { MultimodalError } from "../../contracts";
import type { SettlementContextRunner } from "../context";
import type { SettlementPermission } from "../contracts";
import type { PrepaidContext } from "./ports";
import type { PrepaidCarryover, PrepaidSelection } from "./contracts";

export const prepaidDenied = (): never => { throw new MultimodalError("denied", "当前身份无权办理或读取该原预收余款"); };
export const samePrepaidBusiness = (a: PrepaidSelection["business"] | null, b: PrepaidSelection["business"]) => a?.kind === b.kind && a.id === b.id;
// 同一办理上下文的首读与回读必须仍指向同一成员版本，不能在另一岗位下完成前一岗位的请求。
const membership = new WeakMap<PrepaidContext, Map<string, number>>();
export async function prepaidMember(context: PrepaidContext, customerId: string) {
  const { store, enterprise, access, principal } = context;
  if (principal.audience !== "client" || principal.subjectId !== access.userId || principal.tenantId !== access.tenantId
    || enterprise.tenantId !== access.tenantId) return prepaidDenied();
  const matches = (await store.directory.customerMembers(enterprise.id, customerId)).filter(value => value.userId === access.userId);
  const current = matches[0], versions = membership.get(context) ?? new Map<string, number>();
  if (matches.length !== 1 || !current.active || current.enterpriseId !== enterprise.id || current.partyId !== customerId
    || versions.has(customerId) && versions.get(customerId) !== current.revision) return prepaidDenied();
  versions.set(customerId, current.revision);
  membership.set(context, versions);
  return current;
}
export async function assertPrepaidActor(context: PrepaidContext, runner: SettlementContextRunner, write = false, permission: SettlementPermission = "settlements:prepare") {
  const { principal, access, enterprise, store } = context;
  if (principal.tenantId !== access.tenantId || principal.subjectId !== access.userId || enterprise.tenantId !== access.tenantId
    || !["operator", "client"].includes(principal.audience)) return prepaidDenied();
  if (principal.audience === "operator") {
    if (access.supervisionRead || access.operationsRead) return prepaidDenied();
    await runner.authorize(context, write ? permission : "settlements:read", write);
  } else if (!access.settlementPermissions?.includes("settlements:self")) return prepaidDenied();
  const current = await store.find(enterprise.id);
  if (!current || current.id !== enterprise.id || current.tenantId !== access.tenantId) return prepaidDenied();
  if (write && !["active", "suspended"].includes(current.state)) throw new MultimodalError("state_conflict", "企业尚未开通预收余款办理");
  for (const customerId of membership.get(context)?.keys() ?? []) await prepaidMember(context, customerId);
}
export async function assertPrepaidBusiness(context: PrepaidContext, runner: SettlementContextRunner,
  customerId: string, business: PrepaidSelection["business"], write = false) {
  const { store, access, enterprise, principal } = context;
  const customer = await store.directory.party(enterprise.id, customerId);
  if (!customer || customer.tenantId !== access.tenantId || customer.enterpriseId !== enterprise.id || customer.id !== customerId
    || customer.kind !== "customer" || customer.state === "deleted") return prepaidDenied();
  if (principal.audience === "client") {
    const member = await prepaidMember(context, customerId);
    if (write && !["administrator", "finance"].includes(member.role)) return prepaidDenied();
    const fact = await runner.sources.customerBusiness?.(store, access, enterprise.id, customerId, business);
    if (!fact || fact.tenantId !== access.tenantId || fact.enterpriseId !== enterprise.id || fact.customerId !== customerId
      || fact.userId !== access.userId || !samePrepaidBusiness(fact.business, business)) return prepaidDenied();
  } else {
    const fact = await runner.sources.business?.(store, access, enterprise.id, business, { counterpartyId: customerId, direction: "receivable" });
    if (!fact || fact.tenantId !== access.tenantId || fact.enterpriseId !== enterprise.id || fact.counterpartyId !== customerId
      || fact.direction !== "receivable" || !samePrepaidBusiness(fact.business, business)) return prepaidDenied();
  }
}
export async function assertPrepaidRecord(context: PrepaidContext, runner: SettlementContextRunner, record: PrepaidCarryover) {
  if (record.tenantId !== context.access.tenantId || record.enterpriseId !== context.enterprise.id
    || record.plan.enterpriseId !== record.enterpriseId || record.plan.customerId !== record.customerId) return prepaidDenied();
  await assertPrepaidBusiness(context, runner, record.customerId, record.plan.business);
  const movement = await context.store.settlements.movement(record.enterpriseId, record.plan.movementId);
  if (!movement || movement.id !== record.plan.movementId || movement.tenantId !== record.tenantId || movement.enterpriseId !== record.enterpriseId
    || movement.kind !== "receipt" || movement.counterpartyId !== record.customerId || !samePrepaidBusiness(movement.business, record.plan.business)) return prepaidDenied();
  for (const use of record.uses) {
    await assertPrepaidBusiness(context, runner, record.customerId, use.business);
    const charge = await context.store.settlements.charge(record.enterpriseId, use.chargeId);
    if (!charge || charge.id !== use.chargeId || charge.tenantId !== record.tenantId || charge.enterpriseId !== record.enterpriseId
      || charge.counterpartyId !== record.customerId || charge.direction !== "receivable" || !samePrepaidBusiness(charge.business, use.business)) return prepaidDenied();
  }
  for (const correction of record.plan.corrections) {
    const original = await context.store.settlements.allocation(record.enterpriseId, correction.allocationId);
    const charge = await context.store.settlements.charge(record.enterpriseId, correction.chargeId);
    if (!original || original.id !== correction.allocationId || original.tenantId !== record.tenantId || original.enterpriseId !== record.enterpriseId
      || original.kind !== "allocate" || original.movementId !== movement.id || original.chargeId !== correction.chargeId
      || !charge || charge.tenantId !== record.tenantId || charge.enterpriseId !== record.enterpriseId || charge.counterpartyId !== record.customerId
      || charge.direction !== "receivable" || !samePrepaidBusiness(charge.business, record.plan.business)) return prepaidDenied();
  }
}
