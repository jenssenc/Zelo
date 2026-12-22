/** 原公共身份的单目标只读参加者；公共管理读权和MM02关系相交，不授予/撤销权限。 */
import { MemberCoreAssignmentSchema } from "@rental-os/core-contracts";
import type { PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformIdentityRepository } from "@rental-os/platform-server/identity";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../src/contracts";
import { PermissionChangeInput, PermissionIdentitySnapshot } from "../common/contracts";
import type { CommonIdentityPermissionSources } from "../common/ports";
import { denied, same, withIdentityReadScopeIn, type IdentitySourceBinding } from "./boundary";
import { readPermissionRelation } from "./permission-relations";

export interface PermissionIdentityBinding<Tx extends PlatformCoreTransaction> extends IdentitySourceBinding<Tx> {
  maxMemberRows: number;
  /** 必须是原公共实例；只经原 PostgreSQL 事务读取目标账号，不带根连接或调用listUsers。 */
  identities: Pick<PlatformIdentityRepository, "findUserByIdInPostgresTransaction" | "assertTenantManagementPermission">;
  principals: Pick<PlatformPrincipalAuthority<Tx>, "current" | "lockRead">;
}
type Snapshot = ReturnType<typeof PermissionIdentitySnapshot.parse>;
export async function withPermissionIdentitySourceIn<Tx extends PlatformCoreTransaction, T>(input: PermissionIdentityBinding<Tx>,
  work: (source: { read(raw: unknown): Promise<Snapshot | null>; identity: CommonIdentityPermissionSources }) => Promise<T>): Promise<T> {
  if (input.principal.audience !== "operator" || !Number.isSafeInteger(input.maxMemberRows) || input.maxMemberRows < 1 || input.maxMemberRows > 50) denied();
  return withIdentityReadScopeIn(input, async scope => {
    async function read(raw: unknown): Promise<Snapshot | null> {
      const query = PermissionChangeInput.parse(raw), { add, remove } = query.permissions;
      const asked = [...add, ...remove];
      if (asked.length > 20 || new Set(asked).size !== asked.length) throw new MultimodalError("state_conflict", "本次只准备至多20项不重复的明确权限");
      asked.sort(); scope.assertCurrent();
      const actor = input.principals.current();
      if (!same(actor, { tenantId: scope.principal.tenantId, subjectId: scope.principal.subjectId, audience: "operator" })) denied();
      const lease = await input.principals.lockRead(scope.native, actor);
      const checkPublic = async () => {
        scope.assertCurrent();
        const user = await lease.revalidate();
        if (user.id !== actor.subjectId || user.tenantId !== actor.tenantId || user.isSaasAdmin || !user.isActive || user.mustChangePassword) denied();
        // 使用原公共租户管理读权，不从模型的desired、企业管理员或政府读权推导账号查看权。
        const manager = await input.identities.assertTenantManagementPermission(actor.tenantId, actor.subjectId, "system:user:manage", scope.native);
        if (manager.id !== user.id || manager.tenantId !== user.tenantId || manager.isSaasAdmin) denied();
        scope.assertCurrent();
      };
      await checkPublic();
      return scope.read(query.scope === "enterprise_member" ? "members:read" : "customer-members:read", async () => {
        const relation = await readPermissionRelation(input, query, input.maxMemberRows);
        async function snapshot(): Promise<Snapshot | null> {
          scope.assertCurrent();
          // 先用tenant+单个原ID定位；不存在/别租户目标不进入带账号资料的公共身份读取。
          const matches = await scope.native.$queryRaw<Array<{ id: string }>>`
            SELECT id FROM \`User\` WHERE tenantId=${actor.tenantId} AND id=${query.targetUserId} AND isSaasAdmin=FALSE LIMIT 1`;
          if (!matches.length) return null;
          if (matches.length !== 1 || matches[0].id !== query.targetUserId) denied();
          const target = await input.identities.findUserByIdInPostgresTransaction(query.targetUserId, scope.native);
          if (!target) return null; // 原公开读取不返回已停用账号，不能据此伪报其权限为空。
          if (target.id !== query.targetUserId || target.tenantId !== actor.tenantId || target.isSaasAdmin || !target.isActive
            || target.roleIds.length > 20 || new Set(target.roleIds).size !== target.roleIds.length) denied();
          const assignments = await scope.native.$queryRaw<Array<{ state: string; revision: bigint | number; operationId: string }>>`
            SELECT state,revision,operation_id AS operationId FROM platform_member_core_assignments
            WHERE tenant_id=${actor.tenantId} AND core_id='multimodal' AND user_id=${query.targetUserId} LIMIT 1`;
          if (assignments.length > 1) denied();
          const row = assignments[0], assignment = row ? MemberCoreAssignmentSchema.parse({ ...row, revision: Number(row.revision),
            tenantId: actor.tenantId, coreId: "multimodal", userId: query.targetUserId }) : null;
          const value = { tenantId: actor.tenantId, userId: target.id, audience: query.scope === "customer_member" ? "client" as const : "operator" as const,
            active: target.isActive, mustChangePassword: target.mustChangePassword, coreAssigned: assignment?.state === "assigned",
            roleIds: [...target.roleIds].sort(), inspectedPermissions: asked,
            effectivePermissions: asked.filter(code => hasEffectivePermission(target.permissions, code)),
            managementEntries: ["/tenant/accounts", "/tenant/roles"] };
          // 派生版本来自本次原事实，不写公共身份版本或另一权限账；不包含联系方式或未询权限。
          return PermissionIdentitySnapshot.parse({ ...value, sourceRevision: requestFingerprint({ version: "multimodal-permission-identity-1", value, assignment, relation }) });
        }
        const before = await snapshot();
        await checkPublic();
        const afterRelation = await readPermissionRelation(input, query, input.maxMemberRows), after = await snapshot();
        if (!same(relation, afterRelation) || !same(before, after)) throw new MultimodalError("revision_conflict", "当前目标身份、角色或原业务关系已变化");
        await checkPublic(); return after;
      });
    }
    // 原Task影响读取尚无受限公开源，保留optional缺失；不以空数组声明没有受影响任务。
    return work({ read, identity: { readIn: (call, query) => scope.tool(call, () => read(query)) } });
  });
}
