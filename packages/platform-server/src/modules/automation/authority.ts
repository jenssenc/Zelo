/** 自动化管理沿原会话主体围栏；后台委托只复用原账号/角色事实，不制造登录会话或管理员身份。
 * Core参加者仍须在自己的原执行/读结果事务内核同一委托、Core/对象/字段和批准。 */
import { ForbiddenException } from "@nestjs/common";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import { AutomationRuleDefinitionSchema, type AutomationActor, type AutomationAuthorityRequest,
  type AutomationObservationPurpose, type CoreAutomationRegistry } from "@rental-os/core-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { hasEffectivePermission } from "../../permission-match";
import type { PlatformAuthTransaction } from "../platform/platform-auth-data-store";
import { PlatformPrincipalAuthority } from "../platform/platform-principal.authority";
import { lockAutomationTenant, parseAutomationJson, readAutomationExecution, readAutomationVersion,
  type AutomationTransaction, type StoredAutomationRule } from "./store";

export type AutomationIdentityTransaction = AutomationTransaction & PlatformAuthTransaction;
export interface AutomationIdentityReader<Tx extends AutomationIdentityTransaction> {
  findUserById(id: string, transaction?: Tx): Promise<SystemUserRow | undefined>;
  findUserByIdInPostgresTransaction(id: string, transaction: Tx): Promise<SystemUserRow | undefined>;
}
export interface AutomationManagementAuthority<Tx extends AutomationTransaction> {
  current(): AutomationActor;
  withCurrent<T>(transaction: Tx, work: (user: SystemUserRow) => Promise<T>): Promise<T>;
  /** 仅原disable动作可选用本人规则的减权检查；其他方法仍走withCurrent。 */
  withDisable?<T>(transaction: Tx, ruleId: string, work: (user: SystemUserRow) => Promise<T>): Promise<T>;
}
export interface CoreAutomationDelegateRequest {
  readonly action: { readonly coreId: string; readonly id: string; readonly version: number };
  readonly invocation: AutomationAuthorityRequest;
  readonly purpose: AutomationObservationPurpose;
}
/** 原权威签发的静态Core范围；只能管理该Core自己的受控入口，通用自动化HTTP仍核原管理权限。 */
export interface CoreAutomationDelegation<Tx extends AutomationIdentityTransaction> {
  readonly coreId: string; readonly actionId: string; readonly version: number;
  assertCurrent(transaction: Tx, user: SystemUserRow | undefined, actor: AutomationActor,
    purpose: AutomationObservationPurpose): Promise<void>;
  assertDisableCurrent(transaction: Tx, user: SystemUserRow | undefined, actor: AutomationActor, ruleId: string): Promise<void>;
  management(principals: PlatformPrincipalAuthority<Tx>): PlatformAutomationManagementAuthority<Tx>;
  withDelegate<T>(transaction: Tx, users: AutomationIdentityReader<Tx>, request: CoreAutomationDelegateRequest,
    work: (user: SystemUserRow) => Promise<T>): Promise<T>;
}
type CoreDelegationState = { actionFingerprint: string };
const coreDelegations = new WeakMap<object, CoreDelegationState>();
function delegationState(value: object): CoreDelegationState {
  const state = coreDelegations.get(value);
  if (!state) throw new ForbiddenException("Core委托范围不是原自动化权威签发");
  return state;
}
function assertAutomationIdentity(user: SystemUserRow | undefined, actor: AutomationActor): asserts user is SystemUserRow {
  if (actor.audience !== "operator" || !user || user.id !== actor.userId || user.tenantId !== actor.tenantId
    || !user.isActive || user.mustChangePassword || user.isSaasAdmin)
    throw new ForbiddenException("自动化委托主体或当前权限已失效");
}
export function assertAutomationUser(user: SystemUserRow | undefined, actor: AutomationActor): asserts user is SystemUserRow {
  assertAutomationIdentity(user, actor);
  if (!hasEffectivePermission(user.permissions, PLATFORM_AUTOMATION_PERMISSION))
    throw new ForbiddenException("自动化委托主体或当前权限已失效");
}
export class PlatformAutomationManagementAuthority<Tx extends AutomationIdentityTransaction> implements AutomationManagementAuthority<Tx> {
  constructor(private readonly principals: PlatformPrincipalAuthority<Tx>, private readonly delegation?: CoreAutomationDelegation<Tx>) {
    if (delegation) delegationState(delegation);
  }
  current(): AutomationActor {
    const actor = this.principals.current();
    return { tenantId: actor.tenantId, userId: actor.subjectId, audience: "operator" };
  }
  private async withPrincipal<T>(transaction: Tx, work: (user: SystemUserRow) => Promise<T>,
    assertCurrent: (user: SystemUserRow, actor: AutomationActor) => Promise<void>): Promise<T> {
    const principal = this.principals.current(), actor = this.current();
    const lease = await this.principals.lock(transaction, principal, principal.tenantId);
    await assertCurrent(lease.user, actor);
    const result = await work(lease.user);
    assertAutomationIdentity(lease.user, actor);
    await assertCurrent(await lease.revalidate(), actor);
    assertAutomationIdentity(lease.user, actor);
    return result;
  }
  withCurrent<T>(transaction: Tx, work: (user: SystemUserRow) => Promise<T>): Promise<T> {
    return this.withPrincipal(transaction, work, async (user, actor) => {
      if (this.delegation) await this.delegation.assertCurrent(transaction, user, actor, "business");
      else assertAutomationUser(user, actor);
    });
  }
  withDisable<T>(transaction: Tx, ruleId: string, work: (user: SystemUserRow) => Promise<T>): Promise<T> {
    return this.withPrincipal(transaction, work, async (user, actor) => {
      if (this.delegation) await this.delegation.assertDisableCurrent(transaction, user, actor, ruleId);
      else assertAutomationUser(user, actor);
    });
  }
}

/** 共享原Tenant、账号和角色锁，Core范围也必须使用同一身份读取及末次复权。 */
async function withLockedAutomationUser<Tx extends AutomationIdentityTransaction, T>(transaction: Tx,
  users: AutomationIdentityReader<Tx>, actor: AutomationActor,
  assertCurrent: (user: SystemUserRow | undefined) => Promise<void>, work: (user: SystemUserRow) => Promise<T>): Promise<T> {
  if (actor.audience !== "operator") throw new ForbiddenException("自动化仅使用已登记的运营委托");
  const actorFingerprint = requestFingerprint(actor), target = Object.freeze({ ...actor });
  const assertBound = (user: SystemUserRow | undefined) => {
    if (requestFingerprint(actor) !== actorFingerprint) throw new ForbiddenException("原自动化委托主体在办理期间变化");
    assertAutomationIdentity(user, target);
  };
  await lockAutomationTenant(transaction, target.tenantId);
  const rows = await transaction.$queryRaw<Array<{ roleId: string | null }>>`
    SELECT "roleId" FROM "User" WHERE "tenantId" = ${target.tenantId} AND "id" = ${target.userId} FOR UPDATE`;
  if (rows.length !== 1) throw new ForbiddenException("自动化委托账号不可用");
  const assignments = await transaction.$queryRaw<Array<{ roleId: string }>>`
    SELECT "roleId" FROM "UserRole" WHERE "userId" = ${target.userId} ORDER BY "roleId" FOR UPDATE`;
  const roles = new Set(assignments.map(row => row.roleId));
  if (rows[0].roleId) roles.add(rows[0].roleId);
  const permissions = new Set<string>();
  for (const roleId of [...roles].sort()) {
    const role = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id" FROM "Role" WHERE "tenantId" = ${target.tenantId} AND "id" = ${roleId} FOR UPDATE`;
    if (role.length !== 1) throw new ForbiddenException("自动化委托角色已变化");
    const allowed = await transaction.$queryRaw<Array<{ permissionId: string }>>`
      SELECT "permissionId" FROM "RolePermission" WHERE "roleId" = ${roleId} ORDER BY "permissionId" FOR UPDATE`;
    allowed.forEach(row => permissions.add(row.permissionId));
  }
  for (const id of [...permissions].sort()) await transaction.$queryRaw`SELECT "id" FROM "Permission" WHERE "id" = ${id} FOR UPDATE`;
  const user = await users.findUserByIdInPostgresTransaction(target.userId, transaction);
  assertBound(user); await assertCurrent(user); assertBound(user);
  if (!user) throw new ForbiddenException("原自动化委托账号不可用");
  const result = await work(user);
  assertBound(user);
  const currentUser = await users.findUserByIdInPostgresTransaction(target.userId, transaction);
  await assertCurrent(currentUser); assertBound(currentUser); assertBound(user);
  return result;
}

/** 脱离HTTP会话只使用本人已发布的原规则委托；默认路径仍要求原通用自动化管理权限。 */
export function withAutomationDelegate<Tx extends AutomationIdentityTransaction, T>(transaction: Tx,
  users: AutomationIdentityReader<Tx>, actor: AutomationActor, work: (user: SystemUserRow) => Promise<T>): Promise<T> {
  return withLockedAutomationUser(transaction, users, actor, async user => { assertAutomationUser(user, actor); }, work);
}

/** 以正式静态动作签发Core范围；当前Core准入/成员/对象由原宿主继续核对，不生成身份或另一份授权表。 */
export function createCoreAutomationDelegation<Tx extends AutomationIdentityTransaction>(input: {
  actions: CoreAutomationRegistry; coreId: string; actionId: string; version: number;
  originalResultPermissionCodes: readonly string[];
  /** 本人的原规则停用权限；省略时保持动作全部权限，不授发布或执行权。 */
  disablePermissionCodes?: readonly string[];
  authorizeCurrent(transaction: Tx, user: SystemUserRow, purpose: AutomationObservationPurpose): Promise<void>;
}): CoreAutomationDelegation<Tx> {
  const action = input.actions.resolve(input.coreId, input.actionId, input.version);
  const readPermissions = [...input.originalResultPermissionCodes];
  const disablePermissions = [...(input.disablePermissionCodes ?? action?.permissionCodes ?? [])];
  if (!action || [readPermissions, disablePermissions].some(codes => !codes.length || new Set(codes).size !== codes.length
    || codes.some(code => !action.permissionCodes.includes(code))) || typeof input.authorizeCurrent !== "function")
    throw new Error("automation_core_delegation_registration_invalid");
  const authorizeCurrent = input.authorizeCurrent.bind(input);
  const assertPermissions = async (transaction: Tx, user: SystemUserRow | undefined, actor: AutomationActor,
    purpose: AutomationObservationPurpose, permissions: readonly string[]) => {
    const fingerprint = requestFingerprint(actor);
    const assertIdentity = () => {
      if (requestFingerprint(actor) !== fingerprint) throw new ForbiddenException("原Core委托主体已变化");
      assertAutomationIdentity(user, actor);
      if (permissions.some(code => !hasEffectivePermission(user.permissions, code)))
        throw new ForbiddenException("当前Core动作或原结果读取权限已失效");
    };
    assertIdentity();
    if (!user) throw new ForbiddenException("原Core委托账号不可用");
    await authorizeCurrent(transaction, user, purpose);
    assertIdentity();
  };
  const assertCurrent = (transaction: Tx, user: SystemUserRow | undefined, actor: AutomationActor, purpose: AutomationObservationPurpose) => {
    if (!["business", "original_receipt"].includes(purpose)) throw new ForbiddenException("Core委托用途不符");
    return assertPermissions(transaction, user, actor, purpose, purpose === "original_receipt" ? readPermissions : action.permissionCodes);
  };
  const assertDisableCurrent = async (transaction: Tx, user: SystemUserRow | undefined, actor: AutomationActor, ruleId: string) => {
    const actorFingerprint = requestFingerprint(actor), target = Object.freeze({ ...actor });
    await assertPermissions(transaction, user, actor, "business", disablePermissions);
    const rows = await transaction.$queryRaw<StoredAutomationRule[]>`
      SELECT * FROM automation_rules WHERE "tenantId" = ${target.tenantId} AND "id" = ${ruleId} FOR UPDATE`;
    const rule = rows[0];
    if (rows.length !== 1 || rule.id !== ruleId || rule.tenantId !== target.tenantId || rule.createdBy !== target.userId || rule.publishedVersion === null)
      throw new ForbiddenException("Core停用只允许本人的原发布规则");
    const version = await readAutomationVersion(transaction, target.tenantId, ruleId, rule.publishedVersion);
    const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition)), selected = definition.action;
    if (version.delegateUserId !== target.userId || version.definitionHash !== requestFingerprint(definition) || selected.kind !== "core"
      || selected.coreId !== action.coreId || selected.id !== action.id || selected.version !== action.version)
      throw new ForbiddenException("原规则不属于已登记的Core停用范围");
    if (requestFingerprint(actor) !== actorFingerprint) throw new ForbiddenException("原Core停用主体已变化");
    assertAutomationIdentity(user, target);
  };
  const delegation: CoreAutomationDelegation<Tx> = Object.freeze({ coreId: action.coreId, actionId: action.id, version: action.version,
    assertCurrent, assertDisableCurrent,
    management: (principals: PlatformPrincipalAuthority<Tx>) => new PlatformAutomationManagementAuthority(principals, delegation),
    withDelegate<T>(transaction: Tx, users: AutomationIdentityReader<Tx>, request: CoreAutomationDelegateRequest,
      work: (user: SystemUserRow) => Promise<T>): Promise<T> {
      const fingerprint = requestFingerprint(request), invocation = request.invocation, actor = invocation.actor, purpose = request.purpose;
      const assertRequest = () => {
        if (requestFingerprint(request) !== fingerprint || request.invocation !== invocation || invocation.actor !== actor
          || request.action.coreId !== action.coreId || request.action.id !== action.id || request.action.version !== action.version
          || invocation.actionVersion !== action.version)
          throw new ForbiddenException("Core委托动作或原调用已变化");
      };
      const assertOriginal = async () => {
        assertRequest();
        const execution = await readAutomationExecution(transaction, actor.tenantId, invocation.executionId, true);
        if (!execution || execution.tenantId !== actor.tenantId || execution.actionKey !== invocation.actionKey
          || execution.ruleId !== invocation.ruleId || execution.ruleVersion !== invocation.ruleVersion || execution.attempt !== invocation.attempt
          || purpose === "original_receipt" && !execution.dispatchedAt)
          throw new ForbiddenException("Core委托缺少匹配的原执行与派发");
        const version = await readAutomationVersion(transaction, actor.tenantId, invocation.ruleId, invocation.ruleVersion);
        const definition = AutomationRuleDefinitionSchema.parse(parseAutomationJson(version.definition)), selected = definition.action;
        if (version.delegateUserId !== actor.userId || version.definitionHash !== invocation.ruleHash
          || requestFingerprint(definition) !== version.definitionHash || selected.kind !== "core"
          || selected.coreId !== action.coreId || selected.id !== action.id || selected.version !== action.version)
          throw new ForbiddenException("Core委托不是本人的原发布动作");
        assertRequest();
      };
      return withLockedAutomationUser(transaction, users, actor,
        user => { assertRequest(); return assertCurrent(transaction, user, actor, purpose); }, async user => {
          await assertOriginal();
          try { return await work(user); }
          finally { await assertOriginal(); }
        });
    }
  });
  coreDelegations.set(delegation, { actionFingerprint: requestFingerprint(action) });
  return delegation;
}

/** 一次宿主装配只接受原工厂签发且与同版动作目录相同的范围，拒绝客户端同形对象。 */
export function assertCoreAutomationDelegation<Tx extends AutomationIdentityTransaction>(delegation: CoreAutomationDelegation<Tx>, actions: CoreAutomationRegistry): void {
  const state = delegationState(delegation), action = actions.resolve(delegation.coreId, delegation.actionId, delegation.version);
  if (!action || requestFingerprint(action) !== state.actionFingerprint) throw new Error("automation_core_delegation_source_invalid");
}
