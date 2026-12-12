/** 权益逐对象复权，消费MM02当前企业成员与客户成员；不创建身份、角色或独立授权账。 */
import { randomUUID } from "node:crypto";
import { Id, MultimodalError, type Enterprise } from "../contracts";
import type { BenefitsPermission } from "./contracts";
import type { BenefitsAccess, BenefitsStore } from "./ports";

export interface BenefitsContext { store: BenefitsStore; access: BenefitsAccess; enterprise: Enterprise }
export const benefitConflict = (message: string): never => { throw new MultimodalError("state_conflict", message); };
export function expectedBenefitRevision(previous: { revision: number } | undefined, expected: number) {
  if ((previous?.revision ?? 0) !== expected) throw new MultimodalError("revision_conflict", "权益资料已变化，请重新读取");
  if (expected >= Number.MAX_SAFE_INTEGER) benefitConflict("权益修订已达上限");
}
export function benefitStamp(context: BenefitsContext, at: Date, previous?: { id: string; revision: number; createdBy: string; createdAt: string }) {
  expectedBenefitRevision(previous, previous?.revision ?? 0);
  return { id: previous?.id ?? randomUUID(), tenantId: context.access.tenantId, enterpriseId: context.enterprise.id,
    revision: (previous?.revision ?? 0) + 1, createdBy: previous?.createdBy ?? context.access.userId, updatedBy: context.access.userId,
    createdAt: previous?.createdAt ?? at.toISOString(), updatedAt: at.toISOString() };
}
export async function authorizeBenefits(context: BenefitsContext, permission: BenefitsPermission, write = false) {
  const { enterprise, access, store } = context;
  if (enterprise.tenantId !== access.tenantId || !access.benefitsPermissions?.includes(permission) || !access.benefitsPermissions.includes("benefits:read"))
    throw new MultimodalError("denied", "缺少当前企业权益业务权限");
  if (write && access.supervisionRead) throw new MultimodalError("denied", "政府监管身份不能代企业办理权益业务");
  if (!write && access.supervisionRead) return;
  const member = (await store.members(enterprise.id)).find(value => value.userId === access.userId && value.active);
  if (!member || !(write ? ["administrator", "finance"] : ["administrator", "finance", "business"]).includes(member.role))
    throw new MultimodalError("denied", "当前企业岗位不能办理权益业务");
}
export async function benefitCustomer(context: BenefitsContext, customerId: string, userId?: string, active = true) {
  Id.parse(customerId);
  const party = await context.store.directory.party(context.enterprise.id, customerId);
  if (!party || party.kind !== "customer" || party.state === "deleted" || active && party.state !== "active")
    throw new MultimodalError("not_found", "客户不存在或当前不可办理新业务");
  if (userId && !(await context.store.directory.customerMembers(context.enterprise.id, customerId)).some(member => member.userId === userId && member.active))
    throw new MultimodalError("denied", "当前客户成员关系未生效");
  return party;
}
export async function authorizeBenefitCustomer(context: BenefitsContext, customerId: string, active = true) {
  if (!context.access.benefitsPermissions?.includes("benefits:self") || context.enterprise.tenantId !== context.access.tenantId)
    throw new MultimodalError("denied", "缺少本人权益读取或办理权限");
  await benefitCustomer(context, customerId, context.access.userId, active);
}
export function requireNewBenefits(context: BenefitsContext) {
  if (context.enterprise.state !== "active") benefitConflict("企业尚未开通或已暂停新增权益业务");
}
