/** 公共管理锁定原会话、租户、账号及角色权限，同事务复验可变事实。
 * Core管理与公共管理共用此身份围栏；不写业务表、不从签名wid授予业务workspace。 */
import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { PlatformPrincipal, SystemUserRow } from "@rental-os/platform-contracts";
import { getRequestIdentity } from "../../common/request-identity";
import type { PlatformAuthTransaction } from "./platform-auth-data-store";
import { lockOperatorRoles } from "./platform-operator-roles";
import { isPlatformClientSession } from "./platform-auth-data-store";

type Principal<Audience extends "operator" | "client"> = Omit<PlatformPrincipal, "audience"> & { audience: Audience };
export interface PlatformPrincipalLease<Audience extends "operator" | "client" = "operator"> {
  readonly principal: Principal<Audience>;
  readonly user: SystemUserRow;
  revalidate(): Promise<SystemUserRow>;
}

/** 只替换本文件固定锁查询的末尾关键字；参数仍由原 tagged SQL 绑定。 */
function principalLockQuery(query: TemplateStringsArray, shared: boolean): TemplateStringsArray {
  if (!shared) return query;
  const suffix = " FOR UPDATE", last = query.length - 1;
  if (!query[last].endsWith(suffix) || !query.raw[last].endsWith(suffix))
    throw new Error("主体共享锁必须沿原固定锁定查询");
  const replace = (parts: readonly string[]) => parts.map((part, index) =>
    index === last ? part.slice(0, -suffix.length) + " FOR SHARE" : part);
  return Object.assign(replace(query), { raw: replace(query.raw) });
}

const permissionReadBatchSize = 128;

function taggedInQuery(prefix: string, count: number, suffix: string): TemplateStringsArray {
  const parts = [prefix, ...Array.from({ length: count - 1 }, () => ", "), suffix];
  return Object.assign(parts, { raw: [...parts] });
}

async function lockPlatformPermissionRows(
  permissionIds: ReadonlySet<string>,
  queryIn: (query: TemplateStringsArray, ...values: string[]) => PromiseLike<unknown>,
  shared: boolean,
): Promise<void> {
  const ids = [...permissionIds].sort();
  const lockMode = shared ? "FOR SHARE" : "FOR UPDATE";
  for (let start = 0; start < ids.length; start += permissionReadBatchSize) {
    const batch = ids.slice(start, start + permissionReadBatchSize);
    // Reuse the caller's original transaction query port. Only SQL separator
    // count varies; permission IDs are always driver parameters.
    await queryIn(taggedInQuery('SELECT "id" FROM "Permission" WHERE "id" IN (', batch.length, `) ORDER BY "id" ${lockMode}`), ...batch);
  }
}

/** The caller already holds the original RolePermission rows. Lock the same
 * Permission primary keys for a read, using bound parameters and bounded batches. */
export async function lockPlatformPermissionRowsForRead(
  permissionIds: ReadonlySet<string>,
  queryIn: (query: TemplateStringsArray, ...values: string[]) => PromiseLike<unknown>
): Promise<void> {
  return lockPlatformPermissionRows(permissionIds, queryIn, true);
}

class TenantSessionPrincipalAuthority<Tx extends PlatformAuthTransaction, Audience extends "operator" | "client"> {
  constructor(private readonly audience: Audience,
    private readonly users: { findUserById(id: string, transaction?: Tx): Promise<SystemUserRow | undefined> },
    private readonly clock: () => number = Date.now,
    /** Explicit server participant. Each call reads both original facts on the
     * supplied Native; a same-named users method does not select this path. */
    private readonly currentIdentity?: {
      read(transaction: Tx, input: { sessionId: string; userId: string; tenantId: string;
        audience: Audience; workspaceId: string | null; now: Date }): Promise<{
        session: { id: string; userId: string; audience: string; currentWorkspaceId: string | null;
          expiresAt: Date; revokedAt: Date | null } | null;
        user: SystemUserRow | undefined;
      }>;
    }) {}

  current(): Principal<Audience> {
    const identity = getRequestIdentity();
    if (!identity?.tenantId || !identity.userId || identity.audience !== this.audience || !identity.accessSession)
      throw new UnauthorizedException("缺少原公共管理会话身份");
    if (this.audience === "client" && (!isPlatformClientSession(identity.accessSession.sessionId)
      || identity.accessSession.workspaceId != null || identity.workspaceId != null || identity.isSaasAdmin))
      throw new UnauthorizedException("缺少原公共客户会话身份");
    return { tenantId: identity.tenantId, subjectId: identity.userId, audience: this.audience };
  }

  async lock(transaction: Tx, actor: Omit<PlatformPrincipal, "audience"> & { audience: "operator" | "staff" | "client" }, tenantId: string, memberId?: string,
    enabling = true): Promise<PlatformPrincipalLease<Audience>> {
    return this.lockFacts(transaction, actor, tenantId, memberId, enabling, false);
  }

  /** 同租户的纯读取共持主体事实；撤权、刷新及管理写入仍须等待这些行的排他锁。
   * 只由已登记读取器选择，不能在此事务内升级为管理写入或跨外部/Core回调持锁。 */
  async lockRead(transaction: Tx, actor: Principal<Audience>): Promise<PlatformPrincipalLease<Audience>> {
    return this.lockFacts(transaction, actor, actor.tenantId, undefined, true, true);
  }

  private async lockFacts(transaction: Tx, actor: Omit<PlatformPrincipal, "audience"> & { audience: "operator" | "staff" | "client" },
    tenantId: string, memberId: string | undefined, enabling: boolean, shared: boolean): Promise<PlatformPrincipalLease<Audience>> {
    const locked = <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) =>
      transaction.$queryRaw<T>(principalLockQuery(query, shared), ...values);
    const hasBatchSql = typeof (transaction as { $queryRawUnsafe?: unknown }).$queryRawUnsafe === "function";
    const principal = this.current(), identity = getRequestIdentity()!;
    if (actor.tenantId !== principal.tenantId || actor.subjectId !== principal.subjectId || actor.audience !== principal.audience)
      throw new ForbiddenException("管理请求与原签名主体不一致");
    if (this.audience === "client" && (tenantId !== principal.tenantId || memberId && memberId !== principal.subjectId))
      throw new ForbiddenException("客户身份只能锁定本租户本人");
    if (memberId === principal.subjectId && tenantId !== principal.tenantId)
      throw new ForbiddenException("目标成员不属于指定租户");
    const sessionId = identity.accessSession!.sessionId, expiresAt = identity.accessSession!.expiresAt;
    // 原Guard仍使用业务workspace；新公共Guard保留签名范围证据但清空业务workspace。
    const workspaceId = identity.accessSession!.workspaceId === undefined ? identity.workspaceId ?? null : identity.accessSession!.workspaceId;
    const validTime = () => {
      if (!Number.isSafeInteger(expiresAt) || expiresAt <= this.clock() / 1000)
        throw new UnauthorizedException("原管理访问令牌已到期");
    };
    validTime();
    const tenantIds = [...new Set([principal.tenantId, tenantId])].sort();
    const requireTenant = (id: string, rawStatus: string | undefined) => {
      const status = rawStatus?.toLowerCase();
      if (status === "active") return;
      if (id !== principal.tenantId && !enabling && (status === "frozen" || status === "disabled")) return;
      throw new ForbiddenException("当前管理租户已不可用");
    };
    if (hasBatchSql && tenantIds.length > 1) {
      const rows = await locked<Array<{ id: string; status: string }>>(
        taggedInQuery('SELECT "id", "status"::text AS "status" FROM "Tenant" WHERE "id" IN (', tenantIds.length, ') ORDER BY "id" FOR UPDATE'),
        ...tenantIds,
      );
      // 按数据库排序加锁，按原 ID 核对。ICU 排序与 JavaScript 的字符串顺序可能不同。
      if (rows.length !== tenantIds.length) throw new ForbiddenException("当前管理租户已不可用");
      const statuses = new Map(rows.map(row => [row.id, row.status]));
      for (const id of tenantIds) requireTenant(id, statuses.get(id));
    } else {
      for (const id of tenantIds) {
        const rows = await locked<Array<{ id: string; status: string }>>`
          SELECT "id", "status"::text AS "status" FROM "Tenant" WHERE "id" = ${id} FOR UPDATE`;
        requireTenant(id, rows.length === 1 ? rows[0].status : undefined);
      }
    }
    const targets = [{ tenantId: principal.tenantId, userId: principal.subjectId },
      ...(memberId ? [{ tenantId, userId: memberId }] : [])].sort((a, b) => a.userId.localeCompare(b.userId));
    const roleIds = new Set<string>(), lockedUsers = new Set<string>();
    for (const target of targets) {
      if (lockedUsers.has(target.userId)) continue;
      lockedUsers.add(target.userId);
      const rows = await locked<Array<{ roleId: string | null; isActive: number | boolean; isSaasAdmin: number | boolean }>>`
        SELECT "roleId", "isActive", "isSaasAdmin" FROM "User" WHERE "id" = ${target.userId} AND "tenantId" = ${target.tenantId} FOR UPDATE`;
      if (rows.length !== 1) throw new ForbiddenException("管理账号或目标成员不存在");
      if (target.userId === principal.subjectId) {
        if (rows[0].roleId) roleIds.add(rows[0].roleId);
      } else if (rows[0].isSaasAdmin === 1 || rows[0].isSaasAdmin === true
        || enabling && rows[0].isActive !== 1 && rows[0].isActive !== true)
        throw new ForbiddenException("目标成员不符合当前管理条件");
    }
    await locked`SELECT "id" FROM auth_sessions WHERE "id" = ${sessionId} AND "userId" = ${principal.subjectId} FOR UPDATE`;
    const assignments = await locked<Array<{ roleId: string }>>`
      SELECT "roleId" FROM "UserRole" WHERE "userId" = ${principal.subjectId} ORDER BY "roleId" FOR UPDATE`;
    assignments.forEach(row => roleIds.add(row.roleId));
    const permissionIds = new Set<string>();
    const sortedRoleIds = [...roleIds].sort();
    if (hasBatchSql && sortedRoleIds.length > 0) {
      const roleQuery = Object.assign(
        ['SELECT "id" FROM "Role" WHERE "id" IN (', ...Array.from({ length: sortedRoleIds.length - 1 }, () => ", "), ') AND "tenantId" = ', ' ORDER BY "id" FOR UPDATE'],
        { raw: ['SELECT "id" FROM "Role" WHERE "id" IN (', ...Array.from({ length: sortedRoleIds.length - 1 }, () => ", "), ') AND "tenantId" = ', ' ORDER BY "id" FOR UPDATE'] },
      );
      const roles = await locked<Array<{ id: string }>>(roleQuery, ...sortedRoleIds, principal.tenantId);
      if (roles.length !== sortedRoleIds.length) throw new ForbiddenException("管理角色归属已变化");
      const permissions = await locked<Array<{ permissionId: string }>>(
        taggedInQuery('SELECT "permissionId" FROM "RolePermission" WHERE "roleId" IN (', sortedRoleIds.length, ') ORDER BY "roleId", "permissionId" FOR UPDATE'),
        ...sortedRoleIds,
      );
      permissions.forEach(row => permissionIds.add(row.permissionId));
    } else {
      for (const roleId of sortedRoleIds) {
        const roles = await locked<Array<{ id: string }>>`
          SELECT "id" FROM "Role" WHERE "id" = ${roleId} AND "tenantId" = ${principal.tenantId} FOR UPDATE`;
        if (roles.length !== 1) throw new ForbiddenException("管理角色归属已变化");
        const permissions = await locked<Array<{ permissionId: string }>>`
          SELECT "permissionId" FROM "RolePermission" WHERE "roleId" = ${roleId} ORDER BY "permissionId" FOR UPDATE`;
        permissions.forEach(row => permissionIds.add(row.permissionId));
      }
    }
    if (hasBatchSql || (shared && this.audience === "operator")) await lockPlatformPermissionRows(permissionIds,
      (query, ...values) => transaction.$queryRaw(query, ...values), shared);
    else for (const id of [...permissionIds].sort()) await locked`SELECT "id" FROM "Permission" WHERE "id" = ${id} FOR UPDATE`;
    const read = async () => {
      validTime();
      const at = new Date(this.clock());
      const observed = this.currentIdentity ? await this.currentIdentity.read(transaction, {
        sessionId, userId: principal.subjectId, tenantId: principal.tenantId, audience: this.audience, workspaceId, now: at
      }) : undefined;
      const session = this.currentIdentity ? observed?.session : await transaction.authSession.findFirst({
        where: { id: sessionId, userId: principal.subjectId, audience: this.audience, revokedAt: null, expiresAt: { gt: at } } });
      if (!session || session.userId !== principal.subjectId || session.currentWorkspaceId !== workspaceId
        || (session.audience ?? "operator") !== this.audience
        || this.currentIdentity && (session.id !== sessionId || session.revokedAt !== null
          || !(session.expiresAt instanceof Date) || !Number.isFinite(session.expiresAt.getTime()) || session.expiresAt <= at))
        throw new UnauthorizedException("原管理会话已经撤销或切换");
      const user = this.currentIdentity ? observed?.user : await this.users.findUserById(principal.subjectId, transaction);
      if (!user || user.id !== principal.subjectId || user.tenantId !== principal.tenantId || !user.isActive || user.mustChangePassword
        || this.audience === "client" && user.isSaasAdmin)
        throw new ForbiddenException("当前管理账号已不可用");
      validTime();
      if (session.expiresAt.getTime() <= this.clock()) throw new UnauthorizedException("原管理会话已到期");
      return user;
    };
    return { principal, user: await read(), revalidate: read };
  }
}

const delegatedReads = new WeakMap<PlatformPrincipalLease, PlatformAuthTransaction>();
export function isDelegatedOperatorRead(tx: PlatformAuthTransaction, lease: PlatformPrincipalLease) {
  return delegatedReads.get(lease) === tx;
}

/** 原后台委托的只读主体。只核在职账号与角色，不签发会话或执行权。
 * 调用者在同一事务锁住原授权，另行检查用途、期限、范围、业务和对象权限。 */
export async function lockDelegatedOperatorRead<Tx extends PlatformAuthTransaction>(transaction: Tx,
  users: { findUserByIdInPostgresTransaction(id: string, tx: Tx): Promise<SystemUserRow | undefined> },
  actor: Principal<"operator">): Promise<PlatformPrincipalLease> {
  const principal = Object.freeze({ ...actor });
  const { tenantId, subjectId } = principal;
  if (principal.audience !== "operator" || !tenantId || !subjectId || "$transaction" in transaction)
    throw new ForbiddenException("缺少原委托主体或事务");
  const tenants = await transaction.$queryRaw<{ id: string }[]>
    `SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} AND "status" = 'active' FOR UPDATE`;
  const accounts = await transaction.$queryRaw<{ roleId: string | null }[]>
    `SELECT "roleId" FROM "User" WHERE "id" = ${subjectId} AND "tenantId" = ${tenantId} FOR SHARE`;
  if (tenants.length !== 1 || accounts.length !== 1) throw new ForbiddenException("原委托主体已停用");
  const shared = { $queryRaw: <T = unknown>(query: TemplateStringsArray, ...values: unknown[]) =>
    transaction.$queryRaw<T>(principalLockQuery(query, true), ...values) };
  if (!await lockOperatorRoles(shared, tenantId, subjectId, accounts[0].roleId))
    throw new ForbiddenException("委托角色已变化");
  async function revalidate() {
    const user = await users.findUserByIdInPostgresTransaction(subjectId, transaction);
    if (!user || user.tenantId !== tenantId || user.id !== subjectId || user.isSaasAdmin || !user.isActive || user.mustChangePassword)
      throw new ForbiddenException("原委托主体已失效");
    return user;
  }
  const lease = Object.freeze({ principal, user: await revalidate(), revalidate });
  delegatedReads.set(lease, transaction);
  return lease;
}

/** 公共管理权威固定operator；不会因客户适配装配而放宽任何管理入口。 */
export class PlatformPrincipalAuthority<Tx extends PlatformAuthTransaction = PlatformAuthTransaction>
  extends TenantSessionPrincipalAuthority<Tx, "operator"> {
  constructor(users: { findUserById(id: string, transaction?: Tx): Promise<SystemUserRow | undefined> }, clock: () => number = Date.now,
    currentIdentity?: ConstructorParameters<typeof TenantSessionPrincipalAuthority<Tx, "operator">>[3]) {
    super("operator", users, clock, currentIdentity);
  }
}

/** 显式公共客户会话在调用方原事务复权；不授Core、客户组织或对象权限。 */
export class PlatformClientPrincipalAuthority<Tx extends PlatformAuthTransaction = PlatformAuthTransaction>
  extends TenantSessionPrincipalAuthority<Tx, "client"> {
  constructor(users: { findUserById(id: string, transaction?: Tx): Promise<SystemUserRow | undefined> }, clock: () => number = Date.now,
    currentIdentity?: ConstructorParameters<typeof TenantSessionPrincipalAuthority<Tx, "client">>[3]) {
    super("client", users, clock, currentIdentity);
  }
}
