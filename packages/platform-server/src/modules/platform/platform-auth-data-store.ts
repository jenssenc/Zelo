/** 认证私有存储端口，仅包含真实公共身份操作；ORM及业务模型不穿过此边界。 */
import type { AuthAudience, NewPlatformAuthenticationSession, PlatformAuthenticationSession } from "../auth/auth-session.service";

/** 原会话ID中的持久来源标记；关闭选装不能把已签发联邦会话当作普通密码会话。 */
export const FEDERATED_AUTH_SESSION_PREFIX = "zf1.";
export const isFederatedAuthSession = (id: string) => id.startsWith(FEDERATED_AUTH_SESSION_PREFIX);
/** 公共客户会话与运营及各Core既有客户会话保留独立来源；不据此前缀授予身份。 */
export const CLIENT_AUTH_SESSION_PREFIX = "zc1.";
export const isPlatformClientSession = (id: string) => id.startsWith(CLIENT_AUTH_SESSION_PREFIX);

export type StoredPlatformRoleScope = "OPERATOR" | "CAR_SHOP" | "STORE" | "STATION";
export type StoredPlatformDataScope = "ALL" | "ORGANIZATION" | "STORE" | "OWN";
export type StoredTenantStatus = "ACTIVE" | "FROZEN" | "DISABLED";
export type PlatformJsonValue = null | boolean | number | string | PlatformJsonValue[] | {
  [key: string]: PlatformJsonValue | undefined;
};
export interface StoredPlatformTenant {
  id: string; code: string; name: string; operatorShortName: string | null; status: StoredTenantStatus;
}
export interface StoredPlatformRole {
  id: string; name: string; isActive: boolean; fixedAllPermissions: boolean;
  scope: StoredPlatformRoleScope; dataScope: StoredPlatformDataScope;
  buttonPermissions: unknown; permissions: Array<{ permission: { code: string } }>;
}
export interface StoredPlatformUser {
  id: string; tenantId: string; account: string; displayName: string; phone: string | null;
  organizationId: string | null; organization: { name: string; type: StoredPlatformRoleScope } | null;
  isPlatformAdmin: boolean; isSaasAdmin: boolean; isActive: boolean; mustChangePassword: boolean;
  needsTenantOnboarding: boolean; passwordHash: string;
  tokenVersion?: number;
  role: StoredPlatformRole | null; roleAssignments: Array<{ role: StoredPlatformRole }>;
}
type UserRolesInclude = {
  organization: true;
  role: { include: { permissions: { orderBy?: { permissionId: "asc" }; include: { permission: true } } } };
  roleAssignments: { orderBy?: { roleId: "asc" }; include: { role: { include: { permissions: { orderBy?: { permissionId: "asc" }; include: { permission: true } } } } } };
};
type StoredUserWrite = { lastLoginAt?: Date; passwordHash?: string; mustChangePassword?: boolean;
  needsTenantOnboarding?: boolean; passwordChangedAt?: Date; tokenVersion?: { increment: number } };
export interface PlatformUserStore {
  findFirst(query: { where: { id?: string; tenantId?: string; account?: string; isActive?: boolean;
    tenant?: { status: StoredTenantStatus } }; include: UserRolesInclude }): PromiseLike<StoredPlatformUser | null>;
  findUnique(query: { where: { id: string } }): PromiseLike<{ passwordHash: string; tokenVersion: number } | null>;
  findUniqueOrThrow(query: { where: { id: string }; include: UserRolesInclude }): PromiseLike<StoredPlatformUser>;
  update(query: { where: { id: string }; data: StoredUserWrite }): PromiseLike<unknown>;
  updateMany(query: { where: { id: string; passwordHash: string; tokenVersion: number };
    data: StoredUserWrite }): PromiseLike<{ count: number }>;
}
export interface PlatformSessionStore {
  create(query: { data: NewPlatformAuthenticationSession }): PromiseLike<PlatformAuthenticationSession>;
  findFirst(query: { where: { id?: string; userId?: string; audience?: string; refreshTokenHash?: string; revokedAt: null; expiresAt: { gt: Date } };
    include?: { user: { include: { tenant: true } } } }): PromiseLike<PlatformAuthenticationSession | null>;
  updateMany(query: { where: { id?: string; userId?: string; audience?: string; revokedAt: null; expiresAt?: { gt: Date } };
    data: { revokedAt: Date } }): PromiseLike<{ count: number }>;
}
interface LoginFailureRecord {
  loginKeyHash: string; failureCount: number; firstFailedAt: Date; lockedUntil: Date | null; expiresAt: Date; revision: number;
}
export interface PlatformLoginFailureStore {
  findUnique(query: { where: { loginKeyHash: string } }): PromiseLike<LoginFailureRecord | null>;
  create(query: { data: LoginFailureRecord }): PromiseLike<unknown>;
  updateMany(query: { where: { loginKeyHash: string; revision: number }; data: {
    failureCount: number; firstFailedAt: Date; lockedUntil: Date | null; expiresAt: Date; revision: { increment: number }
  } }): PromiseLike<{ count: number }>;
  deleteMany(query: { where: { loginKeyHash?: string | { in: string[] }; revision?: number; expiresAt?: { lt: Date } } }): PromiseLike<{ count: number }>;
}
export interface PlatformAuthTransaction {
  user: PlatformUserStore;
  authSession: PlatformSessionStore;
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): PromiseLike<T>;
}
/** 选装联邦身份只参加原会话事务，不另行签发JWT或拆开refresh消费与新会话创建。 */
export interface PlatformFederatedSessionGrant {
  tenantId: string; userId: string; bindingId: string; bindingRevision: number;
  providerId: string; providerVersion: number; expiresAt: Date;
}
export interface PlatformAuthSessionExtension {
  assertPassword(transaction: PlatformAuthTransaction, userId: string,
    audience: AuthAudience, mode: "login" | "recovery"): Promise<void>;
  consumeTicket(transaction: PlatformAuthTransaction, ticket: string): Promise<PlatformFederatedSessionGrant>;
  associate(transaction: PlatformAuthTransaction, grant: PlatformFederatedSessionGrant,
    session: PlatformAuthenticationSession): Promise<void>;
  assertSession(transaction: PlatformAuthTransaction, session: Omit<PlatformAuthenticationSession, "refreshTokenHash">): Promise<void>;
  /** 只准备有界新会话；associate在原新会话创建后、同一事务提交前调用。 */
  rotate(transaction: PlatformAuthTransaction, previous: PlatformAuthenticationSession,
    next: NewPlatformAuthenticationSession): Promise<{ input: NewPlatformAuthenticationSession;
      associate(session: PlatformAuthenticationSession): Promise<void> }>;
}
export interface PlatformAuthDataStore extends PlatformAuthTransaction {
  tenant: { findUnique(query: { where: { id?: string; code?: string } }): PromiseLike<StoredPlatformTenant | null> };
  authLoginFailure: PlatformLoginFailureStore;
  systemParameterSet: { findFirst(query: { where: { tenantId: string; module: string; status: "EFFECTIVE" };
    orderBy: { versionNo: "desc" } }): PromiseLike<{ content: PlatformJsonValue } | null> };
  operationLog: { create(query: { data: { tenantId: string; action: string; detail: { [key: string]: PlatformJsonValue | undefined } } }): PromiseLike<unknown> };
  $transaction<T>(work: (transaction: PlatformAuthTransaction) => Promise<T>): Promise<T>;
}

export const PLATFORM_AUTH_DATA_STORE = Symbol("platform.auth.data-store");
