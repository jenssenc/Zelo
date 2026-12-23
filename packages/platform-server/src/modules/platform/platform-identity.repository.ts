/** 公共租户、账号角色与原签名会话的持久化仓储。
 * 登录/刷新/撤权仅访问平台表，业务空间和品类由Core适配补充。
 * 保留原角色映射与刷新事务；本仓储不创建业务绑定或授予Core使用权。 */
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnauthorizedException } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import {
  RoleScope,
  TenantStatus,
  type SystemUserRow,
  type SystemDataScope,
  type PlatformTenantSummary,
} from "@rental-os/platform-contracts";
import { hashPassword, verifyPassword } from "../../common/password";
import { getRequestIdentity, type RequestIdentity } from "../../common/request-identity";
import { PlatformPrincipalAuthority, type PlatformClientPrincipalAuthority } from "./platform-principal.authority";
import type { PlatformAuthDataStore, PlatformAuthTransaction, StoredPlatformUser,
  StoredPlatformTenant, StoredPlatformRole, StoredPlatformRoleScope, StoredPlatformDataScope, StoredTenantStatus,
  PlatformAuthSessionExtension } from "./platform-auth-data-store";
import type { NewPlatformAuthenticationSession, PlatformAuthenticationSession } from "../auth/auth-session.service";
import { isFederatedAuthSession, isPlatformClientSession } from "./platform-auth-data-store";

type CurrentPlatformUser = Omit<StoredPlatformUser, "passwordHash" | "needsTenantOnboarding">;
type PostgresIdentityRow = {
  id: string; tenantId: string; account: string; displayName: string; phone: string | null;
  organizationId: string | null; organizationRowId: string | null; organizationName: string | null; organizationType: string | null;
  isPlatformAdmin: unknown; isSaasAdmin: unknown; isActive: unknown; mustChangePassword: unknown;
  membershipSource: number | bigint | null; membershipRoleId: string | null; roleId: string | null;
  roleName: string | null; roleIsActive: unknown; roleFixedAllPermissions: unknown;
  roleScope: string | null; roleDataScope: string | null; roleButtonsJson: string | null;
  permissionCodes: (string | null)[];
};
type CurrentPrincipalRead = NonNullable<ConstructorParameters<typeof PlatformPrincipalAuthority>[2]>["read"];
type CurrentClientRead = NonNullable<ConstructorParameters<typeof PlatformClientPrincipalAuthority>[2]>["read"];
type PostgresCurrentIdentityRow = Omit<PostgresIdentityRow, "id"> & {
  id: string | null; sessionId: string; sessionUserId: string; sessionAudience: string;
  sessionWorkspaceId: string | null; sessionExpiresAt: Date; sessionRevokedAt: Date | null;
};
const invalidIdentity = () => new ForbiddenException("当前公共身份关系不可用");
const postgresBoolean = (value: unknown): boolean => {
  if (value === true || value === 1 || value === 1n) return true;
  if (value === false || value === 0 || value === 0n) return false;
  throw invalidIdentity();
};
const postgresScope = (value: string | null): StoredPlatformRoleScope => {
  if (value === "operator") return "OPERATOR";
  if (value === "car_shop") return "CAR_SHOP";
  if (value === "store") return "STORE";
  if (value === "station") return "STATION";
  throw invalidIdentity();
};
const postgresDataScope = (value: string | null): StoredPlatformDataScope => {
  if (value === "all") return "ALL";
  if (value === "organization") return "ORGANIZATION";
  if (value === "store") return "STORE";
  if (value === "own") return "OWN";
  throw invalidIdentity();
};

@Injectable()
export class PlatformIdentityRepository {
  constructor(protected readonly prisma: PlatformAuthDataStore, private readonly sessionExtension?: PlatformAuthSessionExtension) {}

  private requireSessionExtension(id: string) {
    if (isFederatedAuthSession(id) && !this.sessionExtension) throw new UnauthorizedException("原联邦会话的受信参加者尚未装配");
  }

  canResolveOperatorAccessInPostgres(): boolean {
    return !this.sessionExtension
      && typeof (this.prisma as { $queryRawUnsafe?: unknown })?.$queryRawUnsafe === "function"
      && this.getAuthSession === PlatformIdentityRepository.prototype.getAuthSession
      && this.findUserById === PlatformIdentityRepository.prototype.findUserById;
  }

  /** 公共无空间operator请求的只读单次认证查询。保持原会话范围409冲突、联邦拒绝及角色/权限排序语义。 */
  async resolveOperatorAccessInPostgres(input: {
    sessionId: string;
    userId: string;
    tenantId: string;
    workspaceId: string | null;
    now: Date;
  }): Promise<{ user: SystemUserRow; workspaceId: string | null } | undefined> {
    this.requireSessionExtension(input.sessionId);
    const rows = await this.prisma.$queryRaw<PostgresCurrentIdentityRow[]>`
      WITH selected_session AS (
        SELECT "id", "userId", COALESCE("audience", 'operator') AS "audience", "currentWorkspaceId", "expiresAt", "revokedAt"
        FROM auth_sessions
        WHERE "id" = ${input.sessionId} AND "revokedAt" IS NULL AND "expiresAt" > ${input.now}
      ), valid_session AS (
        SELECT "id", "userId", "audience", "currentWorkspaceId"
        FROM selected_session
        WHERE "userId" = ${input.userId} AND "audience" = 'operator'
          AND "currentWorkspaceId" IS NOT DISTINCT FROM ${input.workspaceId}
      ), selected_user AS (
        SELECT u."id", u."tenantId", u."account", u."displayName", u."phone", u."organizationId",
          u."isPlatformAdmin", u."isSaasAdmin", u."isActive", u."mustChangePassword",
          o."id" AS "organizationRowId", o."name" AS "organizationName", o."type"::text AS "organizationType"
        FROM valid_session vs
        INNER JOIN "User" u ON u."id" = vs."userId"
        INNER JOIN "Tenant" t ON t."id" = u."tenantId"
        LEFT JOIN "OrganizationUnit" o ON o."id" = u."organizationId"
        WHERE u."tenantId" = ${input.tenantId} AND u."isActive" = TRUE AND t."status"::text = 'active'
      ), memberships AS (
        SELECT m."userId", m."roleId", 0 AS source
        FROM "UserRole" m INNER JOIN selected_user su ON su."id" = m."userId"
        UNION ALL
        SELECT u."id" AS "userId", u."roleId", 1 AS source
        FROM "User" u INNER JOIN selected_user su ON su."id" = u."id"
        WHERE u."roleId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "UserRole" existing WHERE existing."userId" = u."id" AND existing."roleId" = u."roleId")
      )
      SELECT s."id" AS "sessionId", s."userId" AS "sessionUserId", s."audience" AS "sessionAudience",
        s."currentWorkspaceId" AS "sessionWorkspaceId", s."expiresAt" AS "sessionExpiresAt", s."revokedAt" AS "sessionRevokedAt",
        u."id", u."tenantId", u."account", u."displayName", u."phone", u."organizationId",
        u."organizationRowId", u."organizationName", u."organizationType",
        u."isPlatformAdmin", u."isSaasAdmin", u."isActive", u."mustChangePassword",
        m.source AS "membershipSource", m."roleId" AS "membershipRoleId", r."id" AS "roleId", r."name" AS "roleName",
        r."isActive" AS "roleIsActive", r."fixedAllPermissions" AS "roleFixedAllPermissions",
        r."scope"::text AS "roleScope", r."dataScope"::text AS "roleDataScope", CAST(r."buttonPermissions" AS TEXT) AS "roleButtonsJson",
        ARRAY(SELECT p."code" FROM "RolePermission" rp
          LEFT JOIN "Permission" p ON p."id" = rp."permissionId"
          WHERE rp."roleId" = r."id" ORDER BY rp."permissionId") AS "permissionCodes"
      FROM selected_session s
      LEFT JOIN selected_user u ON u."id" = s."userId"
      LEFT JOIN memberships m ON m."userId" = u."id"
      LEFT JOIN "Role" r ON r."id" = m."roleId"
      ORDER BY m.source, m."roleId"`;
    if (!Array.isArray(rows) || !rows.length) return undefined;
    const first = rows[0];
    if (first.sessionUserId !== input.userId || first.sessionAudience !== "operator") return undefined;
    if ((first.sessionWorkspaceId ?? null) !== input.workspaceId)
      throw new ConflictException("原会话范围已变化，请刷新页面后核对");
    if (first.id === null) return undefined;
    if (first.tenantId !== input.tenantId) return undefined;
    const user = this.postgresUserRow(input.userId, rows);
    return user ? { user, workspaceId: first.sessionWorkspaceId ?? null } : undefined;
  }

  async findTenantByCode(code: string): Promise<PlatformTenantSummary | undefined> {
    const tenant = await this.prisma.tenant.findUnique({ where: { code } });
    return tenant ? this.toTenantIdentity(tenant) : undefined;
  }

  async getTenantIdentity(id: string): Promise<PlatformTenantSummary> {
    const tenant = await this.prisma.tenant.findUnique({ where: { id } });
    if (!tenant) throw new NotFoundException("租户不存在");
    return this.toTenantIdentity(tenant);
  }

  async findUserForLogin(tenantCode: string, account: string, password: string) {
    const tenant = await this.prisma.tenant.findUnique({ where: { code: tenantCode } });
    if (!tenant || tenant.status !== "ACTIVE") return undefined;
    const user = await this.prisma.user.findFirst({
      where: { tenantId: tenant.id, account, isActive: true },
      include: this.userInclude(),
    });
    if (!user || !verifyPassword(user.passwordHash, password)) return undefined;
    const needsTenantOnboarding = Boolean(
      user.needsTenantOnboarding && user.mustChangePassword && user.isPlatformAdmin && !user.isSaasAdmin,
    );
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    return { tenant: this.toTenantIdentity(tenant), user: this.toUserRow(user), needsTenantOnboarding,
      credentialVersion: user.tokenVersion };
  }

  protected toTenantIdentity(tenant: StoredPlatformTenant): PlatformTenantSummary {
    return {
      tenantId: tenant.id,
      tenantCode: tenant.code,
      tenantName: tenant.name,
      operatorShortName: tenant.operatorShortName ?? undefined,
      tenantStatus: this.toTenantStatus(tenant.status),
      // 使用权目录由Core宿主读取；租户存在不蕴含已开通任何业务。
      enabledBusinessLines: [],
    };
  }

  async findUserById(id: string, transaction?: PlatformAuthTransaction): Promise<SystemUserRow | undefined> {
    const user = await (transaction ?? this.prisma).user.findFirst({
      where: { id, isActive: true, tenant: { status: "ACTIVE" } },
      include: this.userInclude(),
    });
    return user ? this.toUserRow(user) : undefined;
  }

  /** 显式PostgreSQL宿主的当前身份读口。原主体围栏仍负责锁序、会话及逐次复权；
   * 每次在传入Native执行完整关系查询，不缓存身份，也不改变默认ORM消费者。 */
  async findUserByIdInPostgresTransaction(id: string, transaction: PlatformAuthTransaction): Promise<SystemUserRow | undefined> {
    if (!transaction || transaction === this.prisma || "$transaction" in transaction
      || typeof transaction.$queryRaw !== "function") throw invalidIdentity();
    // 每个角色一行，按 permissionId 读取完整权限数组。LEFT JOIN 保留失联的权限以便拒绝。
    // UserRole按原复合主键顺序在前，旧roleId在后，同一toUserRow仍拥有去重/首角色语义。
    // 成员关系直接按原账号键读取，避免UNION重复展开租户/组织关联；外层活跃账号仍是唯一入口。
    const rows = await transaction.$queryRaw<PostgresIdentityRow[]>`
      WITH selected_user AS (
        SELECT u."id", u."tenantId", u."account", u."displayName", u."phone", u."organizationId",
          u."isPlatformAdmin", u."isSaasAdmin", u."isActive", u."mustChangePassword",
          o."id" AS "organizationRowId", o."name" AS "organizationName", o."type"::text AS "organizationType"
        FROM "User" u INNER JOIN "Tenant" t ON t."id" = u."tenantId"
        LEFT JOIN "OrganizationUnit" o ON o."id" = u."organizationId"
        WHERE u."id" = ${id} AND u."isActive" = TRUE AND t."status"::text = 'active'
      ), memberships AS (
        SELECT "userId", "roleId", 0 AS source FROM "UserRole" WHERE "userId" = ${id}
        UNION ALL
        SELECT "id" AS "userId", "roleId", 1 AS source FROM "User" WHERE "id" = ${id} AND "roleId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "UserRole" existing
            WHERE existing."userId" = "User"."id" AND existing."roleId" = "User"."roleId")
      )
      SELECT u."id", u."tenantId", u."account", u."displayName", u."phone", u."organizationId",
        u."organizationRowId", u."organizationName", u."organizationType",
        u."isPlatformAdmin", u."isSaasAdmin", u."isActive", u."mustChangePassword",
        m.source AS "membershipSource", m."roleId" AS "membershipRoleId", r."id" AS "roleId", r."name" AS "roleName",
        r."isActive" AS "roleIsActive", r."fixedAllPermissions" AS "roleFixedAllPermissions",
        r."scope"::text AS "roleScope", r."dataScope"::text AS "roleDataScope", CAST(r."buttonPermissions" AS TEXT) AS "roleButtonsJson",
        ARRAY(SELECT p."code" FROM "RolePermission" rp
          LEFT JOIN "Permission" p ON p."id" = rp."permissionId"
          WHERE rp."roleId" = r."id" ORDER BY rp."permissionId") AS "permissionCodes"
      FROM selected_user u LEFT JOIN memberships m ON m."userId" = u."id"
      LEFT JOIN "Role" r ON r."id" = m."roleId"
      ORDER BY m.source, m."roleId"`;
    return this.postgresUserRow(id, rows);
  }

  /** 原主体锁已由调用方按既有顺序取得。每次复验以一条参数化读取观察
   * 当前会话与完整身份；只减少往返，不缓存事实、不读取认证密文。 */
  async readCurrentIdentityInPostgresTransaction(transaction: PlatformAuthTransaction,
    input: Parameters<CurrentPrincipalRead>[1]): ReturnType<CurrentPrincipalRead> {
    if (input.audience !== "operator") throw invalidIdentity();
    return this.readSessionIdentity(transaction, input);
  }

  /** 客户只接受公共客户会话和空空间。原主体围栏仍逐次核实账号与客户身份。 */
  async readCurrentClientIdentityInPostgresTransaction(transaction: PlatformAuthTransaction,
    input: Parameters<CurrentClientRead>[1]): ReturnType<CurrentClientRead> {
    if (input.audience !== "client" || input.workspaceId !== null || !isPlatformClientSession(input.sessionId))
      throw invalidIdentity();
    return this.readSessionIdentity(transaction, input);
  }

  private async readSessionIdentity(transaction: PlatformAuthTransaction,
    input: Parameters<CurrentPrincipalRead | CurrentClientRead>[1]): ReturnType<CurrentPrincipalRead> {
    if (!transaction || transaction === this.prisma || "$transaction" in transaction
      || typeof transaction.$queryRaw !== "function"
      || !(input.now instanceof Date) || !Number.isFinite(input.now.getTime())) throw invalidIdentity();
    this.requireSessionExtension(input.sessionId);
    const rows = await transaction.$queryRaw<PostgresCurrentIdentityRow[]>`
      WITH selected_session AS (
        SELECT "id", "userId", "audience", "currentWorkspaceId", "expiresAt", "revokedAt"
        FROM auth_sessions
        WHERE "id" = ${input.sessionId} AND "userId" = ${input.userId} AND "audience" = ${input.audience}
          AND "currentWorkspaceId" IS NOT DISTINCT FROM ${input.workspaceId} AND "revokedAt" IS NULL AND "expiresAt" > ${input.now}
      ), selected_user AS (
        SELECT u."id", u."tenantId", u."account", u."displayName", u."phone", u."organizationId",
          u."isPlatformAdmin", u."isSaasAdmin", u."isActive", u."mustChangePassword",
          o."id" AS "organizationRowId", o."name" AS "organizationName", o."type"::text AS "organizationType"
        FROM "User" u INNER JOIN "Tenant" t ON t."id" = u."tenantId"
        LEFT JOIN "OrganizationUnit" o ON o."id" = u."organizationId"
        WHERE u."id" = ${input.userId} AND u."tenantId" = ${input.tenantId} AND u."isActive" = TRUE AND t."status"::text = 'active'
      ), memberships AS (
        SELECT "userId", "roleId", 0 AS source FROM "UserRole" WHERE "userId" = ${input.userId}
        UNION ALL
        SELECT "id" AS "userId", "roleId", 1 AS source FROM "User" WHERE "id" = ${input.userId} AND "roleId" IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM "UserRole" existing
            WHERE existing."userId" = "User"."id" AND existing."roleId" = "User"."roleId")
      )
      SELECT s."id" AS "sessionId", s."userId" AS "sessionUserId", s."audience" AS "sessionAudience",
        s."currentWorkspaceId" AS "sessionWorkspaceId", s."expiresAt" AS "sessionExpiresAt", s."revokedAt" AS "sessionRevokedAt",
        u."id", u."tenantId", u."account", u."displayName", u."phone", u."organizationId",
        u."organizationRowId", u."organizationName", u."organizationType",
        u."isPlatformAdmin", u."isSaasAdmin", u."isActive", u."mustChangePassword",
        m.source AS "membershipSource", m."roleId" AS "membershipRoleId", r."id" AS "roleId", r."name" AS "roleName",
        r."isActive" AS "roleIsActive", r."fixedAllPermissions" AS "roleFixedAllPermissions",
        r."scope"::text AS "roleScope", r."dataScope"::text AS "roleDataScope", CAST(r."buttonPermissions" AS TEXT) AS "roleButtonsJson",
        ARRAY(SELECT p."code" FROM "RolePermission" rp
          LEFT JOIN "Permission" p ON p."id" = rp."permissionId"
          WHERE rp."roleId" = r."id" ORDER BY rp."permissionId") AS "permissionCodes"
      FROM selected_session s LEFT JOIN selected_user u ON u."id" = s."userId"
      LEFT JOIN memberships m ON m."userId" = u."id"
      LEFT JOIN "Role" r ON r."id" = m."roleId"
      ORDER BY m.source, m."roleId"`;
    if (!Array.isArray(rows)) throw invalidIdentity();
    if (!rows.length) return { session: null, user: undefined };
    const first = rows[0];
    if (first.sessionId !== input.sessionId || first.sessionUserId !== input.userId
      || first.sessionAudience !== input.audience || first.sessionWorkspaceId !== input.workspaceId
      || first.sessionRevokedAt !== null || !(first.sessionExpiresAt instanceof Date)
      || !Number.isFinite(first.sessionExpiresAt.getTime()) || first.sessionExpiresAt <= input.now) throw invalidIdentity();
    const session = { id: first.sessionId, userId: first.sessionUserId, audience: first.sessionAudience,
      currentWorkspaceId: first.sessionWorkspaceId, expiresAt: first.sessionExpiresAt, revokedAt: first.sessionRevokedAt };
    if (this.sessionExtension) await this.sessionExtension.assertSession(transaction, session);
    for (const row of rows) if (row.sessionId !== session.id || row.sessionUserId !== session.userId
      || row.sessionAudience !== session.audience || row.sessionWorkspaceId !== session.currentWorkspaceId
      || row.sessionRevokedAt !== null || !(row.sessionExpiresAt instanceof Date)
      || row.sessionExpiresAt.getTime() !== session.expiresAt.getTime()) throw invalidIdentity();
    // A live session with an unavailable account is distinct from no session;
    // the original principal authority retains that refusal after this read.
    if (first.id === null) {
      if (rows.length !== 1) throw invalidIdentity();
      return { session, user: undefined };
    }
    // postgresUserRow checks every joined row against this account and tenant.
    if (first.tenantId !== input.tenantId) throw invalidIdentity();
    return { session, user: this.postgresUserRow(input.userId, rows) };
  }

  private postgresUserRow(id: string, rows: readonly (PostgresIdentityRow | PostgresCurrentIdentityRow)[]): SystemUserRow | undefined {
    if (!Array.isArray(rows)) throw invalidIdentity();
    if (!rows.length) return undefined;
    const first = rows[0];
    if (first.id !== id || typeof first.tenantId !== "string"
      || first.organizationId !== first.organizationRowId
      || first.organizationRowId !== null && typeof first.organizationName !== "string") throw invalidIdentity();
    const user: CurrentPlatformUser = {
      id: first.id, tenantId: first.tenantId, account: first.account, displayName: first.displayName,
      phone: first.phone, organizationId: first.organizationId,
      organization: first.organizationRowId === null ? null : {
        name: first.organizationName!, type: postgresScope(first.organizationType)
      },
      isPlatformAdmin: postgresBoolean(first.isPlatformAdmin), isSaasAdmin: postgresBoolean(first.isSaasAdmin),
      isActive: postgresBoolean(first.isActive), mustChangePassword: postgresBoolean(first.mustChangePassword),
      role: null, roleAssignments: []
    };
    if (!user.isActive) throw invalidIdentity();
    for (const row of rows) {
      if (row.id !== id || row.tenantId !== user.tenantId || row.membershipRoleId !== row.roleId
        || !Array.isArray(row.permissionCodes)) throw invalidIdentity();
      if (row.roleId === null) {
        if (row.membershipSource !== null || row.permissionCodes.length) throw invalidIdentity();
        continue;
      }
      if (typeof row.roleName !== "string") throw invalidIdentity();
      let buttons: unknown;
      try { buttons = row.roleButtonsJson === null ? null : JSON.parse(row.roleButtonsJson); }
      catch { throw invalidIdentity(); }
      const role: StoredPlatformRole = {
        id: row.roleId, name: row.roleName, isActive: postgresBoolean(row.roleIsActive),
        fixedAllPermissions: postgresBoolean(row.roleFixedAllPermissions), scope: postgresScope(row.roleScope),
        dataScope: postgresDataScope(row.roleDataScope), buttonPermissions: buttons,
        permissions: row.permissionCodes.map((code: string | null) => {
          if (typeof code !== "string") throw invalidIdentity();
          return { permission: { code } };
        })
      };
      if (row.membershipSource === 0 || row.membershipSource === 0n) user.roleAssignments.push({ role });
      else if ((row.membershipSource === 1 || row.membershipSource === 1n) && !user.role) user.role = role;
      else throw invalidIdentity();
    }
    return this.toUserRow(user);
  }

  /** 租户共享管理只读基础账号角色；公开邀请接受时也按原邀请人当前权限复验。
   * 业务空间覆盖、签名字段和历史JSON都不能增加这里的管理权。 */
  async assertTenantManagementPermission(tenantId: string, actorUserId: string | undefined, permission: string,
    transaction: PlatformAuthTransaction = this.prisma): Promise<SystemUserRow> {
    if (actorUserId && transaction !== this.prisma && !("$transaction" in transaction)
      && typeof (transaction as { $queryRawUnsafe?: unknown }).$queryRawUnsafe === "function") {
      const user = await this.findUserByIdInPostgresTransaction(actorUserId, transaction);
      if (!user || user.tenantId !== tenantId || user.isSaasAdmin) throw new ForbiddenException("缺少当前租户管理身份");
      if (!user.isPlatformAdmin && (user.dataScope !== "all" || !user.permissions.includes(permission))) {
        throw new ForbiddenException(`租户管理操作需要完整租户范围及权限：${permission}`);
      }
      return user;
    }
    const actor = actorUserId
      ? await transaction.user.findFirst({ where: { id: actorUserId, tenantId, isActive: true }, include: this.userInclude() })
      : null;
    if (!actor || actor.isSaasAdmin) throw new ForbiddenException("缺少当前租户管理身份");
    const user = this.toUserRow(actor);
    if (!user.isPlatformAdmin && (user.dataScope !== "all" || !user.permissions.includes(permission))) {
      throw new ForbiddenException(`租户管理操作需要完整租户范围及权限：${permission}`);
    }
    return user;
  }

  /** 敏感读取在审计及资料读取结束后，用原会话/主体围栏复验；外部等待不占持数据库锁。 */
  async revalidateTenantManagementRead(identity: Readonly<Partial<RequestIdentity>>, permission: string): Promise<void> {
    const assertSameIdentity = () => {
      if (!isDeepStrictEqual(identity, getRequestIdentity())) throw new ForbiddenException("读取期间身份或范围已变化");
    };
    assertSameIdentity();
    const hasPostgresRaw = typeof (this.prisma as { $queryRawUnsafe?: unknown })?.$queryRawUnsafe === "function";
    const authority = new PlatformPrincipalAuthority(
      this,
      Date.now,
      hasPostgresRaw ? { read: (tx, input) => this.readCurrentIdentityInPostgresTransaction(tx, input) } : undefined,
    );
    const principal = authority.current();
    await this.prisma.$transaction(async transaction => {
      const lease = await authority.lock(transaction, principal, principal.tenantId);
      if (lease.user.isSaasAdmin) throw new ForbiddenException("需要当前租户管理身份");
      if (!lease.user.isPlatformAdmin && (lease.user.dataScope !== "all" || !lease.user.permissions.includes(permission))) {
        throw new ForbiddenException(`租户管理操作需要完整租户范围及权限：${permission}`);
      }
      await lease.revalidate();
      assertSameIdentity();
    });
    assertSameIdentity();
  }

  /** 改密回执的版本须在会话创建事务的用户行锁内核对，防止重置后继续签发。 */
  async createAuthSession(input: NewPlatformAuthenticationSession, expectedVersion?: number, passwordMode: "login" | "recovery" = "login") {
    if (isFederatedAuthSession(input.id)) throw new UnauthorizedException("普通登录不能创建联邦会话");
    if (isPlatformClientSession(input.id) !== (input.audience === "client")
      || input.audience === "client" && input.currentWorkspaceId != null)
      throw new UnauthorizedException("公共客户会话来源或范围不匹配");
    if (input.audience === "client" && (!Number.isSafeInteger(expectedVersion) || expectedVersion! < 0))
      throw new UnauthorizedException("公共客户会话缺少原密码版本证据");
    if (expectedVersion === undefined && !this.sessionExtension && passwordMode === "login") return this.prisma.authSession.create({ data: input });
    return this.prisma.$transaction(async transaction => {
      if (passwordMode === "recovery" && !this.sessionExtension) throw new ForbiddenException("联邦恢复入口尚未装配");
      if (this.sessionExtension) await this.sessionExtension.assertPassword(transaction, input.userId, input.audience ?? "operator", passwordMode);
      if (expectedVersion !== undefined) {
        const users = await transaction.$queryRaw<Array<{ tokenVersion: number }>>`
          SELECT "tokenVersion" FROM "User" WHERE "id" = ${input.userId} FOR UPDATE`;
        if (users.length !== 1 || users[0].tokenVersion !== expectedVersion) throw new ConflictException("密码已变化，请重新登录");
      }
      return transaction.authSession.create({ data: input });
    });
  }

  async createFederatedAuthSession(ticket: string, input: Omit<NewPlatformAuthenticationSession, "userId">) {
    const extension = this.sessionExtension;
    if (!extension || !isFederatedAuthSession(input.id) || input.audience !== "operator" || input.currentWorkspaceId != null)
      throw new ForbiddenException("当前宿主未装配租户成员联邦登录");
    return this.prisma.$transaction(async tx => {
      const grant = await extension.consumeTicket(tx, ticket);
      const user = await this.findUserByIdInPostgresTransaction(grant.userId, tx);
      if (!user || user.tenantId !== grant.tenantId || !user.isActive || user.isSaasAdmin || user.mustChangePassword)
        throw new UnauthorizedException("联邦绑定的租户成员已不可用");
      const tenants = await tx.$queryRaw<Array<StoredPlatformTenant & { status: string }>>`
        SELECT "id", "code", "name", "operatorShortName", "status"::text AS "status" FROM "Tenant" WHERE "id" = ${grant.tenantId} FOR UPDATE`;
      if (tenants.length !== 1 || String(tenants[0].status).toLowerCase() !== "active")
        throw new UnauthorizedException("联邦绑定租户已不可用");
      const expiresAt = new Date(Math.min(input.expiresAt.getTime(), grant.expiresAt.getTime()));
      if (expiresAt <= new Date()) throw new UnauthorizedException("联邦认证已到期");
      const session = await tx.authSession.create({ data: { ...input, userId: grant.userId, expiresAt } });
      await extension.associate(tx, grant, session);
      await extension.assertSession(tx, session);
      return { session, user, tenant: this.toTenantIdentity({ ...tenants[0], status: "ACTIVE" }) };
    });
  }

  /** 单次刷新令牌的消费和新会话创建必须同事务完成，避免旧令牌已作废却没有替代会话。 */
  async rotateAuthSession(
    previousSessionId: string,
    input: NewPlatformAuthenticationSession,
  ): Promise<boolean> {
    this.requireSessionExtension(previousSessionId);
    if (isFederatedAuthSession(previousSessionId) !== isFederatedAuthSession(input.id))
      throw new UnauthorizedException("刷新不能改变原会话认证来源");
    if (isPlatformClientSession(previousSessionId) !== isPlatformClientSession(input.id)
      || isPlatformClientSession(input.id) !== (input.audience === "client")
      || input.audience === "client" && input.currentWorkspaceId != null)
      throw new UnauthorizedException("刷新不能改变公共客户会话来源或范围");
    return this.prisma.$transaction(async (tx) => {
      let next = input;
      let associate: ((session: PlatformAuthenticationSession) => Promise<void>) | undefined;
      if (this.sessionExtension) {
        const previous = await tx.authSession.findFirst({ where: { id: previousSessionId, userId: input.userId,
          revokedAt: null, expiresAt: { gt: new Date() } } });
        if (!previous) return false;
        await this.sessionExtension.assertSession(tx, previous);
        const rotation = await this.sessionExtension.rotate(tx, previous, input);
        next = rotation.input; associate = rotation.associate;
      }
      const revoked = await tx.authSession.updateMany({
        where: { id: previousSessionId, userId: input.userId, ...(input.audience === "client" ? { audience: "client" } : {}),
          revokedAt: null, expiresAt: { gt: new Date() } },
        data: { revokedAt: new Date() },
      });
      if (revoked.count !== 1) return false;
      const session = await tx.authSession.create({ data: next });
      if (associate) await associate(session);
      return true;
    });
  }

  async getAuthSession(id: string, transaction?: PlatformAuthTransaction): Promise<PlatformAuthenticationSession | null> {
    this.requireSessionExtension(id);
    // 自建事务只读取会话；不能把可信浏览器调用方的排他围栏带到每个并行Guard。
    if (!transaction && this.sessionExtension) return this.prisma.$transaction(tx => this.readAuthSession(id, tx, true));
    return this.readAuthSession(id, transaction, false);
  }

  private async readAuthSession(id: string, transaction: PlatformAuthTransaction | undefined, sharedRead: boolean): Promise<PlatformAuthenticationSession | null> {
    if (transaction && this.sessionExtension) {
      const before = await transaction.authSession.findFirst({ where: { id, revokedAt: null, expiresAt: { gt: new Date() } } });
      if (!before) return null;
      // 联邦tenant/provider/binding先锁，随后沿原session锁和末次复读，避免与停用路径反向加锁。
      await this.sessionExtension.assertSession(transaction, before);
    }
    // 调用方事务仍持原X锁；本仓储自建的完整只读事务才取S锁，撤销/刷新仍等待其结束。
    let locked: Omit<PlatformAuthenticationSession, "refreshTokenHash"> | undefined;
    if (transaction) {
      if (!transaction.authSession || typeof transaction.$queryRaw !== "function")
        throw new ForbiddenException("浏览器身份事务未就绪");
      if (sharedRead) {
        const rows = await transaction.$queryRaw<Array<Omit<PlatformAuthenticationSession, "refreshTokenHash">>>`
          SELECT "id", "userId", "audience", "currentWorkspaceId", "expiresAt", "revokedAt" FROM auth_sessions
          WHERE "id" = ${id} FOR SHARE`;
        locked = rows[0];
        if (rows.length !== 1 || !locked || locked.revokedAt || locked.expiresAt <= new Date()) return null;
      } else {
        await transaction.$queryRaw`SELECT "id" FROM auth_sessions WHERE "id" = ${id} FOR UPDATE`;
      }
    }
    // 会话只提供定位。账号和租户仍由调用方按当前状态独立复验。
    const session = await (transaction ?? this.prisma).authSession.findFirst({
      where: { id, revokedAt: null, expiresAt: { gt: new Date() } }
    });
    // 等锁前可能已经建立RR快照；不能把其旧空间/期限冒充锁定读取得的当前会话。
    if (session && locked && (session.id !== locked.id || session.userId !== locked.userId
      || (session.audience ?? null) !== (locked.audience ?? null)
      || (session.currentWorkspaceId ?? null) !== (locked.currentWorkspaceId ?? null)
      || session.expiresAt.getTime() !== locked.expiresAt.getTime() || session.revokedAt))
      throw new ConflictException("原会话状态已变化，请刷新页面后核对");
    if (session && this.sessionExtension) await this.sessionExtension.assertSession(transaction!, session);
    if (sharedRead && session && session.expiresAt <= new Date()) return null;
    return session;
  }

  async getAuthSessionByRefreshHash(refreshTokenHash: string) {
    if (this.sessionExtension) return this.prisma.$transaction(async tx => {
      const session = await tx.authSession.findFirst({ where: { refreshTokenHash, revokedAt: null, expiresAt: { gt: new Date() } } });
      if (session) await this.sessionExtension!.assertSession(tx, session);
      return session;
    });
    const session = await this.prisma.authSession.findFirst({
      where: { refreshTokenHash, revokedAt: null, expiresAt: { gt: new Date() } }
    });
    if (session) this.requireSessionExtension(session.id);
    return session;
  }

  async revokeAuthSession(id: string): Promise<boolean> {
    const result = await this.prisma.authSession.updateMany({
      where: { id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return result.count === 1;
  }

  async revokeUserSessions(userId: string) {
    await this.prisma.authSession.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async changeUserPassword(userId: string, currentPassword: string, nextPassword: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !verifyPassword(user.passwordHash, currentPassword)) {
      throw new BadRequestException("当前密码不正确");
    }
    if (!Number.isSafeInteger(user.tokenVersion)) throw new ConflictException("密码版本不可用，请重新登录");
    return this.prisma.$transaction(async transaction => {
      // 旧密码在事务外校验，写入仍须匹配该次哈希和版本，防止并发旧校验覆盖。
      const changed = await transaction.user.updateMany({
        where: { id: userId, passwordHash: user.passwordHash, tokenVersion: user.tokenVersion },
        data: {
          passwordHash: hashPassword(nextPassword),
          mustChangePassword: false,
          needsTenantOnboarding: false,
          passwordChangedAt: new Date(),
          tokenVersion: { increment: 1 },
        },
      });
      if (changed.count !== 1) throw new ConflictException("密码已变化，请重新登录后重试");
      await transaction.authSession.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return user.tokenVersion + 1;
    });
  }

  protected async findUserWithRoles(id: string) {
    return this.prisma.user.findUniqueOrThrow({
      where: { id },
      include: this.userInclude(),
    });
  }

  protected userInclude() {
    return {
      organization: true,
      role: {
        include: {
          permissions: {
            orderBy: { permissionId: "asc" },
            include: { permission: true },
          },
        },
      },
      roleAssignments: {
        orderBy: { roleId: "asc" },
        include: {
          role: {
            include: {
              permissions: {
                orderBy: { permissionId: "asc" },
                include: { permission: true },
              },
            },
          },
        },
      },
    } as const;
  }

  protected toUserRow(
    user: CurrentPlatformUser,
  ): SystemUserRow {
    // 分配角色优先于旧主角色，同一编号保留首次出现的位置和内容。
    const byId = new Map<string, StoredPlatformRole>();
    for (const { role } of user.roleAssignments) if (!byId.has(role.id)) byId.set(role.id, role);
    if (user.role && !byId.has(user.role.id)) byId.set(user.role.id, user.role);
    const roles = [...byId.values()];
    const activeRoles = roles.filter((role) => role.isActive);
    const isPlatformAdmin = user.isPlatformAdmin || activeRoles.some((role) => role.fixedAllPermissions);
    const permissions = new Set<string>();
    if (isPlatformAdmin) permissions.add("*");
    else for (const role of activeRoles) {
      for (const item of role.permissions) permissions.add(item.permission.code);
      for (const code of (role.buttonPermissions as string[] | null) ?? []) permissions.add(code);
    }

    return {
      id: user.id,
      tenantId: user.tenantId,
      account: user.account,
      displayName: user.displayName,
      phone: user.phone ?? undefined,
      organizationId: user.organizationId ?? undefined,
      organizationName: user.organization?.name,
      roleIds: [...byId.keys()],
      roleNames: roles.map((role) => (role.isActive ? role.name : `${role.name}（停用）`)),
      scope:
        roles[0]?.scope !== undefined
          ? this.toSharedRoleScope(roles[0].scope)
          : user.organization
            ? this.toSharedRoleScope(user.organization.type)
            : RoleScope.Operator,
      isPlatformAdmin,
      isSaasAdmin: user.isSaasAdmin,
      mustChangePassword: user.mustChangePassword,
      isActive: user.isActive,
      permissions: [...permissions],
      dataScope: isPlatformAdmin ? "all" : this.resolveUserDataScope(activeRoles),
    };
  }

  protected toTenantStatus(status: StoredTenantStatus) {
    if (status === "FROZEN") {
      return TenantStatus.Frozen;
    }
    if (status === "DISABLED") {
      return TenantStatus.Disabled;
    }
    return TenantStatus.Active;
  }

  protected toSharedRoleScope(scope: StoredPlatformRoleScope): RoleScope {
    const value = String(scope);
    if (value === "CAR_SHOP") {
      return RoleScope.CarShop;
    }
    if (value === "STORE") {
      return RoleScope.Store;
    }
    if (value === "STATION") {
      return RoleScope.Station;
    }
    return RoleScope.Operator;
  }

  protected toSharedDataScope(scope?: StoredPlatformDataScope | SystemDataScope): SystemDataScope {
    if (scope === "ALL" || scope === "all") {
      return "all";
    }
    if (scope === "ORGANIZATION" || scope === "organization") {
      return "organization";
    }
    if (scope === "OWN" || scope === "own") {
      return "own";
    }
    return "store";
  }

  protected resolveUserDataScope(roles: Array<{ dataScope: StoredPlatformDataScope }>) {
    const order: SystemDataScope[] = ["own", "store", "organization", "all"];
    let widest = 0;
    for (const role of roles) {
      widest = Math.max(widest, order.indexOf(this.toSharedDataScope(role.dataScope)));
      if (widest === order.length - 1) break;
    }
    return order[widest];
  }
}
