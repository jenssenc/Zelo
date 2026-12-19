/** 复用公共账号投影与service-identities持久行；负责人只核委托资格，不成为调用主体。 */
import { ServiceOperationScopeSchema, type CoreServiceOperationScope } from "@rental-os/core-contracts/service-identities";
import { assertIntegrationManagementUser, serviceClock, serviceIdentityRow, serviceScopes } from "@rental-os/platform-server/service-identities";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { EnterpriseMemberSchema } from "../../contracts";
import { EnterpriseSchema } from "../../enterprise-contracts";
import type { CarrierContext } from "../carriers/ports";
import { fail } from "../carriers/rules";
import type { CarrierSourceNative, CarrierSourceOptions } from "./ports";

export const carrierPermission = (user: SystemUserRow, permission: string) => hasEffectivePermission(user.permissions, `multimodal:${permission}`);
export function createCarrierIdentitySource<Native extends CarrierSourceNative>(options: CarrierSourceOptions<Native>) {
  const userIn = async (context: CarrierContext<Native>, id: string) => {
    if (!context.native || "$transaction" in context.native) return fail("denied", "须参加原Native身份复权");
    const user = await options.authentication.findUserByIdInPostgresTransaction(id, context.native);
    if (!user || user.id !== id || user.tenantId !== context.tenantId || !user.isActive || user.isSaasAdmin || user.mustChangePassword
      || user.dataScope === "store" || user.locationScope?.mode === "selected") return fail("denied", "当前账号或范围不能委托承运商业务");
    return user;
  };
  const memberIn = async (context: CarrierContext<Native>, enterpriseId: string, id: string, permission: string, manage = false) => {
    const user = await userIn(context, id), raw = await context.store.find(enterpriseId);
    if (!raw) return fail("not_found", "原企业不存在或不可见");
    const enterprise = EnterpriseSchema.parse(raw);
    if (enterprise.tenantId !== context.tenantId || !["active", "suspended"].includes(enterprise.state)
      || !carrierPermission(user, permission) || carrierPermission(user, "supervision:read")) return fail("denied", "当前企业或岗位不能委托承运商业务");
    const scope = user.dataScope === "all" || user.dataScope === "own" && enterprise.createdBy === id
      || user.dataScope === "organization" && Boolean(user.organizationId) && user.organizationId === enterprise.organizationId;
    const members = (await context.store.members(enterpriseId)).map(value => EnterpriseMemberSchema.parse(value));
    const member = members.find(value => value.enterpriseId === enterpriseId && value.userId === id && value.active);
    if (!scope || !member || manage && !["administrator", "dispatch"].includes(member.role)) return fail("denied", "当前企业成员、岗位或数据范围不足");
    return { user, enterprise, member };
  };
  const identityIn = async (context: CarrierContext<Native>, id: string) => {
    const row = await serviceIdentityRow(context.native, context.tenantId, id), now = await serviceClock(context.native);
    if (row.id !== id || row.tenantId !== context.tenantId || row.revokedAt !== null || !(row.expiresAt instanceof Date)
      || row.expiresAt <= now || !Number.isSafeInteger(row.revision) || row.revision < 1) return fail("denied", "原服务身份已撤回、过期或版本无效");
    const scopes = serviceScopes(row).map(value => ServiceOperationScopeSchema.parse(value));
    return { row, scopes, now };
  };
  return { userIn, memberIn, identityIn,
    async managerIn(context: CarrierContext<Native>, id: string) { const user = await userIn(context, id); assertIntegrationManagementUser(user); return user; },
    async ownerIn(context: CarrierContext<Native>, enterpriseId: string, id: string) { await memberIn(context, enterpriseId, id, "carrier-integrations:manage", true); }
  };
}
export type CarrierIdentitySource<Native extends CarrierSourceNative> = ReturnType<typeof createCarrierIdentitySource<Native>>;
export function coversConnection(scope: CoreServiceOperationScope, id: string, operation: string, fields: readonly string[]) {
  return scope.coreId === "multimodal" && scope.version === 1 && scope.operation === operation
    && scope.objects.mode === "selected" && scope.objects.ids.includes(id) && fields.every(field => scope.fields.includes(field));
}
