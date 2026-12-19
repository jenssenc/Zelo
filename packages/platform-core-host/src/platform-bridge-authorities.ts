/** 平台池事务中的 client/service/automation 原主体复权；operator 由原平台权威处理。
 * 原访问证明、服务连接与已保存调用分别进入正式 SDK，不创建 User/会话或从请求声明授权。
 * 本模块不签名租约、不查员工 assignment，也不执行 Core 业务；返回前保留原函数复验。 */
import { HttpException } from "@nestjs/common";
import { CoreExecutionLeaseRequestSchema, PlatformBridgeError, platformBridgeSha256,
  type CoreExecutionLeaseRequest, type PlatformBridgeAudience, type PlatformBridgePrincipalKind } from "@rental-os/core-contracts/platform-bridge";
import type { AutomationActor, CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import type { CoreServiceOperationTarget, ServiceIdentityLease, ServiceOperationTarget, ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { PlatformAuthTransaction } from "@rental-os/platform-server/auth-store";
import { PlatformClientAuthService, PlatformClientPrincipalAuthority } from "@rental-os/platform-server/client-auth";
import { ServiceIdentitiesApplication, type ServiceIdentityTransaction } from "@rental-os/platform-server/service-identities";
import { assertCoreAutomationDelegation, type AutomationIdentityReader, type AutomationIdentityTransaction,
  type CoreAutomationDelegation, type CoreAutomationDelegateRequest } from "@rental-os/platform-server/automation";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { runWithRequestIdentity } from "@rental-os/platform-server/request-identity";
import { getPlatformBridgeAuthorization, getPlatformBridgePrincipalContext } from "./platform-bridge-context";

export interface PlatformBridgeAuthoritySnapshot {
  readonly tenantId: string;
  readonly subjectId: string;
  readonly principalKind: PlatformBridgePrincipalKind;
  readonly audience: PlatformBridgeAudience;
  readonly authorityRevision: string;
  readonly bindingRevision: number;
  readonly expiresAt?: string;
}
export interface PlatformBridgeLeaseAuthority<Tx> {
  withCurrent<T>(tx: Tx, request: CoreExecutionLeaseRequest, permissionCodes: readonly string[],
    work: (snapshot: PlatformBridgeAuthoritySnapshot, originalUser?: SystemUserRow) => Promise<T>): Promise<T>;
}
type BindingRevisionIn<Tx, Principal> = (tx: Tx, request: CoreExecutionLeaseRequest, principal: Principal) => Promise<number | undefined>;
type ClientPrincipal<Tx extends PlatformAuthTransaction> = Awaited<ReturnType<PlatformClientPrincipalAuthority<Tx>["lock"]>>["principal"];
const denied = () => new PlatformBridgeError("denied", "当前原主体、调用或绑定不可核定");
const changed = () => new PlatformBridgeError("version_conflict", "原主体权限、绑定或调用在办理期间变化");
function authorityError(error: unknown): never {
  if (error instanceof PlatformBridgeError) throw error;
  if (error instanceof HttpException && [400, 401, 403].includes(error.getStatus())) throw denied();
  if (error instanceof HttpException && error.getStatus() === 409) throw changed();
  throw new PlatformBridgeError("unavailable", "原主体权威当前不可用");
}
function boundRequest(tx: unknown, value: CoreExecutionLeaseRequest, kind: PlatformBridgePrincipalKind,
  permissionCodes: readonly string[]): CoreExecutionLeaseRequest {
  if (!tx || typeof tx !== "object" || "$transaction" in tx) throw denied();
  let request: CoreExecutionLeaseRequest;
  try { request = CoreExecutionLeaseRequestSchema.parse(value); } catch { throw denied(); }
  const context = getPlatformBridgePrincipalContext();
  if (request.principalKind !== kind || context && (context.principalKind !== kind || context.audience !== request.audience)
    || !permissionCodes.length || new Set(permissionCodes).size !== permissionCodes.length
    || permissionCodes.some(code => typeof code !== "string" || !code.startsWith(request.coreId + ":"))) throw denied();
  return request;
}
async function bindingRevision<Tx, Principal>(input: BindingRevisionIn<Tx, Principal>, tx: Tx,
  request: CoreExecutionLeaseRequest, principal: Principal): Promise<number> {
  if (typeof input !== "function") throw denied();
  const value = await input(tx, request, principal);
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw denied(); return value;
}
function userRevision(user: SystemUserRow): string {
  // 权限代次属于主体，不含本次 operation、对象/容器、会话令牌或 lease 的定位。
  return platformBridgeSha256({ tenantId: user.tenantId, subjectId: user.id,
    isActive: user.isActive === true, isSaasAdmin: user.isSaasAdmin === true,
    mustChangePassword: user.mustChangePassword === true, isPlatformAdmin: user.isPlatformAdmin === true,
    roleIds: [...user.roleIds].sort(), permissions: [...user.permissions].sort(), scope: user.scope, dataScope: user.dataScope,
    organizationId: user.organizationId ?? null,
    locationScope: user.locationScope ? { mode: user.locationScope.mode, locationIds: [...user.locationScope.locationIds].sort() } : null });
}
function assertUser(user: SystemUserRow | undefined, request: CoreExecutionLeaseRequest, permissions: readonly string[]): asserts user is SystemUserRow {
  if (!user || user.id !== request.subjectId || user.tenantId !== request.tenantId || !user.isActive || user.isSaasAdmin
    || user.mustChangePassword || permissions.some(code => !hasEffectivePermission(user.permissions, code))) throw denied();
}
function proof(provider?: () => string | undefined): string | undefined {
  const value = provider ? provider() : getPlatformBridgeAuthorization();
  if (value !== undefined && (typeof value !== "string" || !value.trim())) throw denied(); return value;
}

export function createPlatformBridgeClientAuthority<Tx extends PlatformAuthTransaction>(input: {
  auth: PlatformClientAuthService;
  principals: PlatformClientPrincipalAuthority<Tx>;
  authorization?: () => string | undefined;
  bindingRevisionIn: BindingRevisionIn<Tx, ClientPrincipal<Tx>>;
}): PlatformBridgeLeaseAuthority<Tx> {
  return { async withCurrent<T>(tx: Tx, value: CoreExecutionLeaseRequest, permissionCodes: readonly string[],
    work: (snapshot: PlatformBridgeAuthoritySnapshot, originalUser?: SystemUserRow) => Promise<T>): Promise<T> {
    const request = boundRequest(tx, value, "client", permissionCodes);
    try {
      const authorization = proof(input.authorization); if (!authorization) throw denied();
      const context = await input.auth.resolveAccessContext(authorization, { audience: "client" });
      if (!context?.accessSession || context.workspaceId !== undefined || context.accessSession.workspaceId != null
        || !Number.isSafeInteger(context.accessSession.expiresAt)) throw denied();
      assertUser(context.user, request, permissionCodes);
      // 只采用原 client Auth 实际返回的会话，不从私有 ALS 或客户端字段构造人类身份。
      return await runWithRequestIdentity({ tenantId: context.user.tenantId, userId: context.user.id, audience: "client",
        isSaasAdmin: false, accessSession: context.accessSession, permissions: context.user.permissions,
        dataScope: context.user.dataScope, isPlatformAdmin: context.user.isPlatformAdmin }, async () => {
        const principal = input.principals.current();
        if (principal.tenantId !== request.tenantId || principal.subjectId !== request.subjectId || principal.audience !== request.audience) throw denied();
        const lease = await input.principals.lock(tx, principal, principal.tenantId);
        assertUser(lease.user, request, permissionCodes);
        const originalRevision = userRevision(lease.user), originalBinding = await bindingRevision(input.bindingRevisionIn, tx, request, principal);
        const expiresAt = async () => {
          const now = new Date(), session = await tx.authSession.findFirst({ where: { id: context.accessSession.sessionId,
            userId: principal.subjectId, audience: "client", revokedAt: null, expiresAt: { gt: now } } });
          if (!session || !(session.expiresAt instanceof Date) || !Number.isFinite(session.expiresAt.getTime())) throw denied();
          const at = Math.min(session.expiresAt.getTime(), context.accessSession.expiresAt * 1000);
          if (at <= now.getTime()) throw denied(); return new Date(at).toISOString();
        };
        const expiration = await expiresAt(), snapshot = Object.freeze({ tenantId: principal.tenantId, subjectId: principal.subjectId,
          principalKind: "client" as const, audience: "client" as const, authorityRevision: originalRevision,
          bindingRevision: originalBinding, expiresAt: expiration });
        const result = await work(snapshot, lease.user), current = await lease.revalidate();
        assertUser(current, request, permissionCodes);
        if (userRevision(current) !== originalRevision || await bindingRevision(input.bindingRevisionIn, tx, request, principal) !== originalBinding
          || await expiresAt() !== expiration) throw changed();
        return result;
      });
    } catch (error) { authorityError(error); }
  } };
}

export interface PlatformBridgeServiceConnection<Tx> {
  readonly input: { readonly tenantId: string; readonly serviceId: string; readonly connectionId: string; readonly version: number };
  /** 由原持久连接参加者提供，在同一平台事务复读服务/连接归属及版本。 */
  assertBinding(tx: Tx): Promise<void>;
}
export function createPlatformBridgeServiceAuthority<Tx extends ServiceIdentityTransaction>(input: {
  services: ServiceIdentitiesApplication<Tx>;
  serviceTargetFor(request: CoreExecutionLeaseRequest): ServiceOperationTarget | undefined;
  authorization?: () => string | undefined;
  connectionFor?(tx: Tx, request: CoreExecutionLeaseRequest, target: CoreServiceOperationTarget): Promise<PlatformBridgeServiceConnection<Tx> | undefined>;
  bindingRevisionIn: BindingRevisionIn<Tx, ServicePrincipal>;
}): PlatformBridgeLeaseAuthority<Tx> {
  return { async withCurrent<T>(tx: Tx, value: CoreExecutionLeaseRequest, permissionCodes: readonly string[],
    work: (snapshot: PlatformBridgeAuthoritySnapshot, originalUser?: SystemUserRow) => Promise<T>): Promise<T> {
    const request = boundRequest(tx, value, "service", permissionCodes);
    try {
      const selected = input.serviceTargetFor(request);
      if (!selected || !("coreId" in selected) || selected.coreId !== request.coreId || selected.operation !== request.kind
        || selected.objectId !== (request.object?.objectId ?? null) || request.startsNewBusiness && selected.purpose !== "business") throw denied();
      const target = structuredClone(selected);
      const consume = async (lease: ServiceIdentityLease): Promise<T> => {
        const principal = lease.principal;
        if (principal.kind !== "service" || principal.audience !== request.audience || principal.serviceId !== request.subjectId
          || principal.tenantId !== request.tenantId || !Number.isSafeInteger(principal.revision) || principal.revision < 1) throw denied();
        const originalBinding = await bindingRevision(input.bindingRevisionIn, tx, request, principal);
        const snapshot = Object.freeze({ tenantId: principal.tenantId, subjectId: principal.serviceId, principalKind: "service" as const,
          audience: "service" as const, authorityRevision: platformBridgeSha256({ tenantId: principal.tenantId, subjectId: principal.serviceId,
            ownerUserId: principal.ownerUserId, revision: principal.revision }), bindingRevision: originalBinding, expiresAt: principal.expiresAt });
        const result = await work(snapshot);
        await lease.revalidate();
        if (await bindingRevision(input.bindingRevisionIn, tx, request, principal) !== originalBinding) throw changed();
        return result;
      };
      // 显式连接源可用于无 Bearer 的原入站/出站连接；错误凭据不能降级到连接路径。
      const authorization = input.authorization || getPlatformBridgePrincipalContext() || !input.connectionFor ? proof(input.authorization) : undefined;
      if (authorization) return await input.services.withCredential(tx, authorization, request.tenantId, target, consume);
      if (!input.connectionFor) throw denied();
      const connection = await input.connectionFor(tx, request, target);
      if (!connection || connection.input.tenantId !== request.tenantId || connection.input.serviceId !== request.subjectId
        || typeof connection.assertBinding !== "function") throw denied();
      return await input.services.withConnection(tx, connection.input, target, connection.assertBinding.bind(connection), consume);
    } catch (error) { authorityError(error); }
  } };
}

export function createPlatformBridgeAutomationAuthority<Tx extends AutomationIdentityTransaction>(input: {
  delegation: CoreAutomationDelegation<Tx>;
  actions: CoreAutomationRegistry;
  users: AutomationIdentityReader<Tx>;
  readInvocationIn(tx: Tx, request: CoreExecutionLeaseRequest): Promise<{ request: CoreAutomationDelegateRequest; payloadHash: string } | undefined>;
  bindingRevisionIn: BindingRevisionIn<Tx, AutomationActor>;
}): PlatformBridgeLeaseAuthority<Tx> {
  // CoreDelegation 有原工厂的私有来源标记；同形对象不能取得执行权。
  try { assertCoreAutomationDelegation(input.delegation, input.actions); } catch { throw denied(); }
  return { async withCurrent<T>(tx: Tx, value: CoreExecutionLeaseRequest, permissionCodes: readonly string[],
    work: (snapshot: PlatformBridgeAuthoritySnapshot, originalUser?: SystemUserRow) => Promise<T>): Promise<T> {
    const request = boundRequest(tx, value, "automation", permissionCodes);
    try {
      const stored = await input.readInvocationIn(tx, request);
      if (!stored?.request || stored.payloadHash !== request.payloadHash) throw denied();
      const original = stored.request, invocation = original.invocation, actor = invocation?.actor;
      if (!actor || !original.action || actor.tenantId !== request.tenantId || actor.userId !== request.subjectId || actor.audience !== request.audience
        || original.action.coreId !== request.coreId || original.action.id !== request.kind
        || original.action.coreId !== input.delegation.coreId || original.action.id !== input.delegation.actionId
        || original.action.version !== input.delegation.version || invocation.actionVersion !== original.action.version
        || invocation.actionKey !== request.operationId || request.startsNewBusiness && original.purpose !== "business") throw denied();
      const invocationRevision = platformBridgeSha256(original);
      return await input.delegation.withDelegate(tx, input.users, original, async user => {
        assertUser(user, request, permissionCodes);
        const originalRevision = userRevision(user), originalBinding = await bindingRevision(input.bindingRevisionIn, tx, request, actor);
        const snapshot = Object.freeze({ tenantId: actor.tenantId, subjectId: actor.userId, principalKind: "automation" as const,
          audience: actor.audience, authorityRevision: originalRevision, bindingRevision: originalBinding });
        const result = await work(snapshot, user), current = await input.users.findUserByIdInPostgresTransaction(actor.userId, tx);
        assertUser(current, request, permissionCodes);
        await input.delegation.assertCurrent(tx, current, actor, original.purpose);
        const reread = await input.readInvocationIn(tx, request);
        if (userRevision(current) !== originalRevision || await bindingRevision(input.bindingRevisionIn, tx, request, actor) !== originalBinding
          || !reread || reread.payloadHash !== stored.payloadHash || platformBridgeSha256(reread.request) !== invocationRevision) throw changed();
        return result;
      });
    } catch (error) { authorityError(error); }
  } };
}
