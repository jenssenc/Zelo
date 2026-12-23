/** 原会话下读取本人Core使用权及当前租户管理候选；角色和授权仍来自原锁定事实。 */
import type { CoreHostSqlClient } from "@rental-os/core-host/postgres";
import type { PlatformCoreTransaction, PlatformCoreUsers } from "./ports";
import { CoreSessionContextSchema, CoreSessionSummarySchema, MemberCoreAssignmentSchema, TenantCoreGrantSchema,
  corePermissionCode, type CoreSessionContext } from "@rental-os/core-contracts";
import type { CoreDeployedCatalogue } from "@rental-os/core-host";
import { createPostgresCoreDeploymentAdmission } from "@rental-os/core-host/postgres-deployment-admission";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";

type AccessRow = { coreId: string; state: string; revision: bigint | number; operationId: string };

function canManageMembers(user: SystemUserRow): boolean {
  return user.isSaasAdmin !== true && (user.isPlatformAdmin === true
    || user.dataScope === "all" && hasEffectivePermission(user.permissions, "system:user:manage"));
}

/** 受控宿主只投影一个 Core 的精确权限；原租户身份、其他 Core 和公共管理权不经过此投影。
 * 两次读取均在原身份事务内，结果只能与该 Core 清单及首次权限集合取交集，不解释通配码。 */
export interface PlatformCoreSessionPermissionProjection<Tx extends PlatformCoreTransaction> {
  readonly coreId: string;
  project(transaction: Tx, currentUser: SystemUserRow): Promise<readonly string[]>;
}

export function composePlatformCoreSessionReader<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>;
  users: PlatformCoreUsers<Tx>;
  catalogue: CoreDeployedCatalogue;
  permissionProjection?: PlatformCoreSessionPermissionProjection<Tx>;
}) {
  const principals = new PlatformPrincipalAuthority<Tx>(input.users, Date.now, input.users.currentIdentity);
  // 每次装配对应一份固定部署。只留会话所需的公开字段与声明码，避免每次复制整份发行清单。
  const registered = new Map(Array.from(input.catalogue.registrations, ([id, { manifest }]) => {
    if (manifest.id !== id) throw new Error("Core 会话目录与部署清单的标识不一致");
    const { name, description, version, scope } = manifest;
    const core = CoreSessionSummarySchema.parse({ id, name, description, version, scope });
    const codes = manifest.permissions.map(permission => corePermissionCode(id, permission));
    return [id, { core, codes }] as const;
  }));
  const projection = input.permissionProjection;
  if (projection && (!registered.has(projection.coreId) || typeof projection.project !== "function"))
    throw new Error("Core 会话权限投影必须属于已登记的 Core 并提供真实读取器");
  const projectedCoreId = projection?.coreId, project = projection?.project.bind(projection);
  return () => input.database.$transaction(async (transaction: Tx) => {
    const actor = principals.current(), lease = await principals.lockRead(transaction, actor);
    const user = lease.user;
    // 业务身份锁仍先于 Core 授权/成员分配锁。两次读取各自建立索引，投影只认精确码。
    const permissionsFor = async (current: SystemUserRow) => {
      const granted = new Set(current.permissions);
      const all = granted.has("*");
      const codes = project ? await project(transaction, current) : [];
      if (!Array.isArray(codes) || codes.some(code => typeof code !== "string"))
        throw new Error("Core 会话权限投影必须返回精确权限集合");
      const projected = new Set(codes);
      return (coreId: string, code: string) => coreId === projectedCoreId ? projected.has(code) : all || granted.has(code);
    };
    const initiallyAllowed = await permissionsFor(user);
    const context: CoreSessionContext = { tenantId: actor.tenantId, subjectId: actor.subjectId, tenantHasRegisteredGrant: false,
      canManageMembers: canManageMembers(user), cores: [], assignable: [] };
    // 无Core组合不依赖行业表或Core授权存储，公共会话仍可返回合法空目录。
    if (registered.size) {
      const grants = await transaction.$queryRaw<AccessRow[]>`
        SELECT core_id AS "coreId", state, revision, operation_id AS "operationId" FROM platform_tenant_core_grants
        WHERE tenant_id = ${actor.tenantId} AND state = 'enabled' ORDER BY core_id FOR SHARE`;
      const assignments = await transaction.$queryRaw<AccessRow[]>`
        SELECT core_id AS "coreId", state, revision, operation_id AS "operationId" FROM platform_member_core_assignments
        WHERE tenant_id = ${actor.tenantId} AND user_id = ${actor.subjectId} ORDER BY core_id FOR SHARE`;
      const byCore = new Map(assignments.map(row => [row.coreId, row]));
      const assignedIds: string[] = [];
      for (const row of grants) {
        if (registered.has(row.coreId) && byCore.get(row.coreId)?.state === "assigned") {
          assignedIds.push(row.coreId);
        }
      }
      const admissionReader = createPostgresCoreDeploymentAdmission(transaction);
      const admissionsByCore = assignedIds.length > 0 && admissionReader.readManyCurrent
        ? await admissionReader.readManyCurrent(assignedIds)
        : undefined;
      for (const row of grants) {
        const registration = registered.get(row.coreId);
        if (!registration) continue;
        context.tenantHasRegisteredGrant = true;
        const { core, codes } = registration;
        const id = core.id;
        if (context.canManageMembers) context.assignable.push(core);
        const assigned = byCore.get(id);
        if (assigned?.state !== "assigned") continue;
        context.cores.push({ core,
          admission: admissionsByCore?.get(id) ?? await admissionReader.readCurrent(id),
          grant: TenantCoreGrantSchema.parse({ ...row, revision: Number(row.revision), tenantId: actor.tenantId }),
          assignment: MemberCoreAssignmentSchema.parse({ ...assigned, revision: Number(assigned.revision), tenantId: actor.tenantId, userId: actor.subjectId }),
          permissions: codes.filter(code => initiallyAllowed(id, code)) });
      }
    }
    // 等待授权查询期间角色或权限也可能变化；用返回前的原主体投影过滤精确权限。
    const current = await lease.revalidate();
    const currentlyAllowed = await permissionsFor(current);
    context.canManageMembers = context.canManageMembers && canManageMembers(current);
    if (!context.canManageMembers) context.assignable = [];
    for (const entry of context.cores) {
      entry.permissions = entry.permissions.filter(code => currentlyAllowed(entry.core.id, code));
    }
    return CoreSessionContextSchema.parse(context);
  }, { isolationLevel: "ReadCommitted" });
}
