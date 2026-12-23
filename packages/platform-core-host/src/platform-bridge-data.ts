/** 平台连接池上的原身份/准入与短时租约。元数据迁移必须显式锁定，不在请求期建表。
 * 签发与续签在Core事务锁外复权；Core持锁时只核公开签名/数据库时钟/本地水位。 */
import { createHash, createPublicKey, randomUUID, sign, verify, type KeyObject } from 'node:crypto';
import { sqltag as sql } from '@prisma/client/runtime/library';
import { HttpException } from '@nestjs/common';
import { CoreDataContractSchema } from '@rental-os/core-contracts';
import {
  PLATFORM_BRIDGE_PROTOCOL, PlatformBridgeError, PlatformFactRequestSchema, CoreExecutionLeaseRequestSchema,
  CoreExecutionLeaseSchema, CoreOriginalLeaseObservationSchema, platformBridgeSha256, platformBridgeValue, assertPlatformFactObservation,
  type CoreExecutionLeaseRequest, type CoreExecutionLease, type CoreOriginalLeaseObservation,
  type PlatformFactRequest, type PlatformFactObservation, type PlatformBridgePrincipalKind, type PlatformBridgePrincipalContext
} from '@rental-os/core-contracts/platform-bridge';
import type { SystemUserRow } from '@rental-os/platform-contracts';
import type { CoreHostSqlClient } from '@rental-os/core-host/postgres';
import type { CorePostgresDataPlan } from '@rental-os/core-host/postgres-deployment';
import { PlatformPrincipalAuthority } from '@rental-os/platform-server/principal';
import { PlatformClientPrincipalAuthority, type PlatformClientAuthService } from '@rental-os/platform-server/client-auth';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import type { PlatformAuthService } from '@rental-os/platform-server/auth';
import { runWithRequestIdentity, getRequestIdentity } from '@rental-os/platform-server/request-identity';
import type { PlatformCoreTransaction, PlatformCoreUsers } from './ports';
import { PlatformCoreAccess } from './platform-core-access';
import { postgresStructureFromMigrations } from './postgres-structure';
import { readPostgresPhysicalData } from './postgres-physical';
import type { PlatformBridgeBackend, PlatformBridgeReplayStore } from './platform-bridge';
import type { PlatformBridgeLeaseAuthority, PlatformBridgeAuthoritySnapshot } from './platform-bridge-authorities';
import { getPlatformBridgePrincipalContext, withPlatformBridgeAuthorization } from './platform-bridge-context';

// Updated together with the immutable optional material; drift is refused before observation or deployment.
const migrationSha256 = 'e2fc45cbdebf0def7dbb5725e605fc22351225d2ed48368dbaeec6124de4061f';
const migrationSql = `-- Optional platform-owned authority metadata. Apply only through an explicitly pinned forward migration.
CREATE TABLE "platform_execution_leases" (
  "leaseId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "principalKind" TEXT NOT NULL,
  "audience" TEXT NOT NULL,
  "coreId" TEXT NOT NULL,
  "operationId" TEXT NOT NULL,
  "itemKey" TEXT NOT NULL,
  "requestSha256" TEXT NOT NULL,
  "fencingToken" BIGINT NOT NULL,
  "request" JSONB NOT NULL,
  "lease" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_execution_leases_pkey" PRIMARY KEY ("leaseId"),
  CONSTRAINT "platform_execution_leases_operation_key" UNIQUE ("tenantId", "subjectId", "principalKind", "audience", "coreId", "operationId", "itemKey"),
  CONSTRAINT "platform_execution_leases_fencing_key" UNIQUE ("tenantId", "coreId", "fencingToken"),
  CONSTRAINT "platform_execution_leases_fencing_check" CHECK ("fencingToken" > 0),
  CONSTRAINT "platform_execution_leases_request_check" CHECK (jsonb_typeof("request") = 'object'),
  CONSTRAINT "platform_execution_leases_lease_check" CHECK (jsonb_typeof("lease") = 'object'),
  CONSTRAINT "platform_execution_leases_size_check" CHECK (OCTET_LENGTH(CAST("request" AS TEXT)) <= 16384 AND OCTET_LENGTH(CAST("lease" AS TEXT)) <= 16384)
);
CREATE INDEX "platform_execution_leases_expires_idx" ON "platform_execution_leases" ("expiresAt");

CREATE TABLE "platform_authority_epochs" (
  "tenantId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "principalKind" TEXT NOT NULL,
  "audience" TEXT NOT NULL,
  "coreId" TEXT NOT NULL,
  "authorityRevision" TEXT NOT NULL,
  "authorityEpoch" BIGINT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT (CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC'),
  CONSTRAINT "platform_authority_epochs_pkey" PRIMARY KEY ("tenantId", "subjectId", "principalKind", "audience", "coreId"),
  CONSTRAINT "platform_authority_epochs_positive_check" CHECK ("authorityEpoch" > 0)
);

CREATE TABLE "platform_bridge_nonces" (
  "nodeId" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "platform_bridge_nonces_pkey" PRIMARY KEY ("nodeId", "requestId")
);
CREATE INDEX "platform_bridge_nonces_expires_idx" ON "platform_bridge_nonces" ("expiresAt");
`;
export function readPlatformBridgeMigration() {
  const bytes = Buffer.from(migrationSql, 'utf8');
  if (createHash('sha256').update(bytes).digest('hex') !== migrationSha256) throw new Error('platform_bridge_migration_changed');
  return { id: 'platform-bridge.initial', file: 'migrations/001-platform-bridge.sql', sha256: migrationSha256, sql: bytes };
}
export function createPlatformBridgeDataPlan(): CorePostgresDataPlan {
  const migration = readPlatformBridgeMigration(), expected = postgresStructureFromMigrations([migration.sql.toString('utf8')]);
  const data = CoreDataContractSchema.parse({ version: '0.1.0', readable: { minInclusive: '0.1.0', maxExclusive: '0.2.0' },
    migrations: [{ id: migration.id, file: migration.file, sha256: migration.sha256 }] });
  return { data, migrationNames: ['platform-capability.' + migration.id],
    readPhysical: database => readPostgresPhysicalData(database, expected, data.version) };
}
export interface RegisteredPlatformBridgeFact<Tx> {
  coreId: string; targetVersion: string; fact: string; permissionCodes: readonly string[];
  /** Original receipt permission does not reopen current business admission or require a disabled Core to recover. */
  purpose?: 'business' | 'original_receipt';
  /** Only fixed platform reads while platform authority rows are locked. */
  read(transaction: Tx, request: PlatformFactRequest, user: SystemUserRow): Promise<unknown>;
  /** Core/remote reads run AFTER releasing platform locks, followed by a fresh native fact/authority check. */
  enrich?(request: PlatformFactRequest, nativeValue: unknown, user: SystemUserRow): Promise<unknown>;
}
export interface RegisteredPlatformBridgeOperation<Tx> {
  coreId: string; targetVersion: string; kind: string; permissionCodes: readonly string[];
  /** Additional approval requires the original human actor from the selected authority. */
  authorizeIn?(transaction: Tx, request: CoreExecutionLeaseRequest, user: SystemUserRow): Promise<void>;
}
type LeaseRow = { request: unknown; lease: unknown; requestSha256: string };
const bound = (parts: readonly string[], ...values: unknown[]) => sql(Object.assign([...parts], { raw: [...parts] }), ...values);
function publicUser(user: SystemUserRow) {
  // The original identity row may contain a temporary password; it never enters a bridge projection or lease.
  return { id: user.id, tenantId: user.tenantId, account: user.account, displayName: user.displayName,
    roleIds: [...user.roleIds].sort(), scope: user.scope, isPlatformAdmin: user.isPlatformAdmin,
    isSaasAdmin: user.isSaasAdmin === true, isActive: user.isActive, mustChangePassword: user.mustChangePassword === true,
    permissions: [...user.permissions].sort(), dataScope: user.dataScope,
    ...(user.organizationId ? { organizationId: user.organizationId } : {}),
    ...(user.locationScope ? { locationScope: { mode: user.locationScope.mode, locationIds: [...user.locationScope.locationIds].sort() } } : {}) };
}
function leaseSignature(value: Omit<CoreExecutionLease, 'signature'>, key: KeyObject) {
  return sign(null, Buffer.from(platformBridgeSha256(value), 'ascii'), key).toString('hex');
}

export function createPlatformBridgeDataSource<Tx extends PlatformCoreTransaction>(input: {
  database: CoreHostSqlClient<Tx>; users: PlatformCoreUsers<Tx>; access: PlatformCoreAccess<Tx>;
  facts: readonly RegisteredPlatformBridgeFact<Tx>[]; operations: readonly RegisteredPlatformBridgeOperation<Tx>[];
  leaseKeys: ReadonlyMap<string, KeyObject>; signingKeyId: string; now?: () => number; leaseMs?: number;
  authorities?: Partial<Record<PlatformBridgePrincipalKind, PlatformBridgeLeaseAuthority<Tx>>>;
  /** Trusted exact Core receipt reader, including local writer fencing; called outside every platform transaction. */
  originalReceipt?(request: CoreExecutionLeaseRequest, previous: CoreExecutionLease): Promise<CoreOriginalLeaseObservation>;
}): PlatformBridgeBackend {
  const now = input.now ?? Date.now, leaseMs = input.leaseMs ?? 5000;
  const keys = new Map(input.leaseKeys), signingKey = keys.get(input.signingKeyId);
  if (!signingKey || [...keys].some(([id, key]) => !id || id.length > 191 || /[\x00-\x1f\x7f]/u.test(id)
      || key.type !== 'private' || key.asymmetricKeyType !== 'ed25519')
    || !Number.isSafeInteger(leaseMs) || leaseMs < 100 || leaseMs > 30000 || !input.signingKeyId)
    throw new Error('platform_execution_lease_configuration_invalid');
  const facts = new Map(input.facts.map(value => [value.coreId + ':' + value.fact, value]));
  const operations = new Map(input.operations.map(value => [value.coreId + ':' + value.kind, value]));
  if (facts.size !== input.facts.length || operations.size !== input.operations.length
    || [...input.facts, ...input.operations].some(value => !value.permissionCodes.length
      || value.permissionCodes.some(code => !code.startsWith(value.coreId + ':'))))
    throw new Error('platform_bridge_registry_invalid');
  const principals = new PlatformPrincipalAuthority<Tx>(input.users, now, input.users.currentIdentity);
  const clientPrincipals = new PlatformClientPrincipalAuthority<Tx>(input.users, now, input.users.currentClientIdentity);
  const inPlatform = async <T>(work: (tx: Tx) => Promise<T>): Promise<T> => {
    try { return await input.database.$transaction(work, { isolationLevel: 'ReadCommitted', timeout: 10000 }); }
    catch (error) {
      if (error instanceof PlatformBridgeError) throw error;
      if (error instanceof HttpException && [401, 403].includes(error.getStatus()))
        throw new PlatformBridgeError('denied', '当前原身份或权限已失效');
      throw new PlatformBridgeError('unavailable', '平台当前事实不可核定');
    }
  };
  const authorize = async (tx: Tx, request: { tenantId: string; coreId: string }, permissions: readonly string[], writing: boolean,
    purpose: 'business' | 'original_receipt' = 'business') => {
    const kind = (request as Partial<CoreExecutionLeaseRequest>).principalKind ?? getPlatformBridgePrincipalContext()?.principalKind
      ?? (getRequestIdentity()?.audience === 'client' ? 'client' : 'operator');
    if (kind !== 'operator' && kind !== 'client') throw new PlatformBridgeError('denied', '该事实须使用已登记的主体专属读口');
    // Keep each original audience paired with its own authority and typed principal.
    const original = await (async () => {
      if (kind === 'client') {
        const actor = clientPrincipals.current();
        if (actor.tenantId !== request.tenantId) throw new PlatformBridgeError('denied', '平台事实不属于当前经办人租户');
        return writing ? clientPrincipals.lock(tx, actor, actor.tenantId) : clientPrincipals.lockRead(tx, actor);
      }
      const actor = principals.current();
      if (actor.tenantId !== request.tenantId) throw new PlatformBridgeError('denied', '平台事实不属于当前经办人租户');
      return writing ? principals.lock(tx, actor, actor.tenantId) : principals.lockRead(tx, actor);
    })();
    if (original.user.isSaasAdmin || permissions.some(code => !hasEffectivePermission(original.user.permissions, code)))
      throw new PlatformBridgeError('denied', '当前经办人缺少登记操作权限');
    if (purpose !== 'original_receipt') {
      if (kind === 'operator') {
        if (writing) await input.access.requireMember(tx, original.user, request.coreId);
        else await input.access.requireMemberRead(tx, original.user, request.coreId);
      }
      const grants = await tx.$queryRaw<Array<{ state: string }>>(bound([
        'SELECT state FROM "platform_tenant_core_grants" WHERE tenant_id=', ' AND core_id=', ' FOR SHARE'], request.tenantId, request.coreId));
      if (grants.length !== 1 || grants[0].state !== 'enabled') throw new PlatformBridgeError('denied', '原租户Core开通已失效');
      await input.access.requireBusinessAdmission(tx, request.coreId);
    }
    return original;
  };
  const humanAuthority = async (tx: Tx, request: CoreExecutionLeaseRequest): Promise<PlatformBridgeAuthoritySnapshot> => {
    const operation = operations.get(request.coreId + ':' + request.kind);
    if (!operation || operation.targetVersion !== request.targetVersion)
      throw new PlatformBridgeError('version_conflict', '操作或目标版本未在当前宿主登记');
    const original = await authorize(tx, request, operation.permissionCodes, true);
    if (original.principal.subjectId !== request.subjectId) throw new PlatformBridgeError('denied', '执行租约的经办人不符');
    if (request.startsNewBusiness) await input.access.requireNewBusiness(tx, request.tenantId);
    await operation.authorizeIn?.(tx, request, original.user);
    const binding = await input.access.binding(tx, request.scope);
    if (!binding) throw new PlatformBridgeError('denied', '原Core范围未绑定');
    const grants = request.principalKind === 'client' ? await tx.$queryRaw<unknown[]>(bound([
      'SELECT state, revision FROM "platform_tenant_core_grants" WHERE tenant_id=', ' AND core_id=', ''], request.tenantId, request.coreId))
      : await tx.$queryRaw<unknown[]>(bound([
      'SELECT g.state, g.revision AS "grantRevision", a.state AS "memberState", a.revision AS "memberRevision" FROM "platform_tenant_core_grants" g JOIN "platform_member_core_assignments" a ON a.tenant_id=g.tenant_id AND a.core_id=g.core_id WHERE g.tenant_id=',
      ' AND g.core_id=', ' AND a.user_id=', ''], request.tenantId, request.coreId, request.subjectId));
    if (grants.length !== 1) throw new PlatformBridgeError('denied', '原Core授权或成员代次不能唯一核定');
    const user = await original.revalidate();
    if (operation.permissionCodes.some(code => !hasEffectivePermission(user.permissions, code)))
      throw new PlatformBridgeError('denied', '返回前原角色权限变化');
    const identity = getRequestIdentity();
    return { tenantId: request.tenantId, subjectId: request.subjectId, principalKind: request.principalKind, audience: request.audience,
      bindingRevision: binding.revision, authorityRevision: platformBridgeSha256({ user: publicUser(user), grants }),
      ...(identity?.accessSession ? { expiresAt: new Date(identity.accessSession.expiresAt * 1000).toISOString() } : {}) };
  };
  const validateSignature = (lease: CoreExecutionLease, active = true) => {
    const key = keys.get(lease.keyId), { signature, ...unsigned } = lease;
    if (!key || signature.length !== 128 || !verify(null, Buffer.from(platformBridgeSha256(unsigned), 'ascii'), createPublicKey(key), Buffer.from(signature, 'hex')))
      throw new PlatformBridgeError('denied', '原平台租约签名不可核定');
    if (active && (Date.parse(lease.issuedAt) > now() || Date.parse(lease.expiresAt) <= now()))
      throw new PlatformBridgeError('lease_expired', '原执行租约已到期');
  };
  const withCurrentAuthority = async <T>(tx: Tx, request: CoreExecutionLeaseRequest,
    work: (current: PlatformBridgeAuthoritySnapshot) => Promise<T>): Promise<T> => {
    const operation = operations.get(request.coreId + ':' + request.kind), context = getPlatformBridgePrincipalContext();
    const authority = input.authorities?.[request.principalKind];
    if (!operation || operation.targetVersion !== request.targetVersion)
      throw new PlatformBridgeError('version_conflict', '原操作或目标版本未登记');
    if (context && (context.principalKind !== request.principalKind || context.audience !== request.audience))
      throw new PlatformBridgeError('denied', '原访问证明与请求分面不符');
    const validate = async (current: PlatformBridgeAuthoritySnapshot, originalUser?: SystemUserRow) => {
      if (current.tenantId !== request.tenantId || current.subjectId !== request.subjectId || current.principalKind !== request.principalKind
        || current.audience !== request.audience || !/^[a-f0-9]{64}$/.test(current.authorityRevision)
        || !Number.isSafeInteger(current.bindingRevision) || current.bindingRevision < 1)
        throw new PlatformBridgeError('denied', '原主体权威或绑定范围不符');
      const grants = await tx.$queryRaw<Array<{ state: string }>>(bound([
        'SELECT state FROM "platform_tenant_core_grants" WHERE tenant_id=', ' AND core_id=', ' FOR SHARE'], request.tenantId, request.coreId));
      if (grants.length !== 1 || grants[0].state !== 'enabled') throw new PlatformBridgeError('denied', '原租户Core开通已失效');
      await input.access.requireBusinessAdmission(tx, request.coreId);
      if (request.startsNewBusiness) await input.access.requireNewBusiness(tx, request.tenantId);
      // The built-in human path checks this in humanAuthority. Custom authorities
      // must supply their actual subject rather than substituting a service owner.
      if (authority && operation.authorizeIn) {
        if (request.principalKind === 'service' || !originalUser || originalUser.id !== request.subjectId
          || originalUser.tenantId !== request.tenantId || !originalUser.isActive || originalUser.isSaasAdmin || originalUser.mustChangePassword
          || operation.permissionCodes.some(code => !hasEffectivePermission(originalUser.permissions, code)))
          throw new PlatformBridgeError('denied', '操作审批缺少原用户权威');
        await operation.authorizeIn(tx, request, originalUser);
      }
      return work(current);
    };
    if (authority) return authority.withCurrent(tx, request, operation.permissionCodes, validate);
    if (request.principalKind !== 'operator' && request.principalKind !== 'client')
      throw new PlatformBridgeError('denied', '该主体必须装配原服务或自动化权威');
    const current = await humanAuthority(tx, request), result = await validate(current);
    const after = await humanAuthority(tx, request);
    if (after.authorityRevision !== current.authorityRevision || after.bindingRevision !== current.bindingRevision)
      throw new PlatformBridgeError('version_conflict', '签发期间原主体或绑定变化');
    return result;
  };
  const lockIssuer = async (tx: Tx, request: CoreExecutionLeaseRequest) => {
    const lock = await tx.$queryRaw<Array<{ locked: boolean }>>(bound([
      'SELECT pg_try_advisory_xact_lock(hashtextextended(', ', 0)) AS locked'],
      JSON.stringify(['platform.execution.lease', request.tenantId, request.coreId])));
    if (lock.length !== 1 || lock[0].locked !== true) throw new PlatformBridgeError('unavailable', '原租约代次正在签发');
  };
  const storedLease = async (tx: Tx, request: CoreExecutionLeaseRequest): Promise<CoreExecutionLease | undefined> => {
    const rows = await tx.$queryRaw<LeaseRow[]>(bound([
      'SELECT request, lease, "requestSha256" FROM "platform_execution_leases" WHERE "tenantId"=', ' AND "subjectId"=',
      ' AND "principalKind"=', ' AND "audience"=', ' AND "coreId"=', ' AND "operationId"=', ' AND "itemKey"=', ' FOR UPDATE'],
      request.tenantId, request.subjectId, request.principalKind, request.audience, request.coreId, request.operationId, request.itemKey));
    if (rows.length > 1) throw new PlatformBridgeError('operation_conflict', '原执行租约不唯一');
    if (!rows[0]) return;
    if (rows[0].requestSha256 !== platformBridgeSha256(request)) throw new PlatformBridgeError('operation_conflict', '原操作不能改变请求材料');
    const lease = CoreExecutionLeaseSchema.parse(rows[0].lease); validateSignature(lease, false);
    if (lease.requestSha256 !== rows[0].requestSha256 || lease.scopeSha256 !== platformBridgeSha256(request.scope)
      || ['tenantId','subjectId','principalKind','audience','coreId','operationId','kind','itemKey','targetVersion','payloadHash']
        .some(key => lease[key as keyof CoreExecutionLease] !== request[key as keyof CoreExecutionLeaseRequest])
      || platformBridgeSha256(CoreExecutionLeaseRequestSchema.parse(rows[0].request)) !== lease.requestSha256)
      throw new PlatformBridgeError('operation_conflict', '原租约记录、项目或签名材料不匹配');
    return lease;
  };
  const writeLease = async (tx: Tx, request: CoreExecutionLeaseRequest, current: PlatformBridgeAuthoritySnapshot, previous?: CoreExecutionLease) => {
    const epoch = await tx.$queryRaw<Array<{ authorityEpoch: bigint | number }>>(bound([
      'INSERT INTO "platform_authority_epochs" ("tenantId","subjectId","principalKind","audience","coreId","authorityRevision","authorityEpoch") VALUES (',
      ',', ',', ',', ',', ',', ',1) ON CONFLICT ("tenantId","subjectId","principalKind","audience","coreId") DO UPDATE SET "authorityEpoch" = CASE WHEN "platform_authority_epochs"."authorityRevision"=EXCLUDED."authorityRevision" THEN "platform_authority_epochs"."authorityEpoch" ELSE "platform_authority_epochs"."authorityEpoch"+1 END,"authorityRevision"=EXCLUDED."authorityRevision","updatedAt"=(CURRENT_TIMESTAMP(3) AT TIME ZONE \'UTC\') RETURNING "authorityEpoch"'],
      request.tenantId, request.subjectId, request.principalKind, request.audience, request.coreId, current.authorityRevision));
    const authorityEpoch = Number(epoch[0]?.authorityEpoch);
    const tokens = await tx.$queryRaw<Array<{ fencingToken: bigint | number }>>(bound([
      'SELECT "fencingToken" FROM "platform_execution_leases" WHERE "tenantId"=', ' AND "coreId"=', ' ORDER BY "fencingToken" DESC LIMIT 1'], request.tenantId, request.coreId));
    const fencingToken = Number(tokens[0]?.fencingToken ?? 0) + 1;
    if (!Number.isSafeInteger(authorityEpoch) || authorityEpoch < 1 || !Number.isSafeInteger(fencingToken) || fencingToken < 1)
      throw new PlatformBridgeError('unavailable', '原授权或租约代次超限');
    const at = now(), expires = Math.min(at + leaseMs, current.expiresAt ? Date.parse(current.expiresAt) : Infinity);
    if (!Number.isFinite(expires) || expires <= at) throw new PlatformBridgeError('lease_expired', '原主体授权已到期');
    const unsigned = { leaseId: randomUUID(), tenantId: request.tenantId, subjectId: request.subjectId,
      principalKind: request.principalKind, audience: request.audience, coreId: request.coreId, operationId: request.operationId, itemKey: request.itemKey,
      kind: request.kind, authorityRevision: current.authorityRevision, authorityEpoch, bindingRevision: current.bindingRevision,
      scopeSha256: platformBridgeSha256(request.scope), targetVersion: request.targetVersion, payloadHash: request.payloadHash,
      requestSha256: platformBridgeSha256(request), issuedAt: new Date(at).toISOString(), expiresAt: new Date(expires).toISOString(),
      fencingToken, keyId: input.signingKeyId };
    const lease = CoreExecutionLeaseSchema.parse({ ...unsigned, signature: leaseSignature(unsigned, signingKey) });
    if (previous) {
      const changed = await tx.$executeRaw(bound([
        'UPDATE "platform_execution_leases" SET "leaseId"=', ',"fencingToken"=', ',"lease"=CAST(', ' AS JSONB),"expiresAt"=',
        ' WHERE "leaseId"=', ' AND "requestSha256"=', ' AND "fencingToken"=', ''], lease.leaseId, fencingToken,
        JSON.stringify(lease), new Date(lease.expiresAt), previous.leaseId, lease.requestSha256, previous.fencingToken));
      if (changed !== 1) throw new PlatformBridgeError('operation_conflict', '原租约续签代次变化');
    } else await tx.$executeRaw(bound([
      'INSERT INTO "platform_execution_leases" ("leaseId","tenantId","subjectId","principalKind","audience","coreId","operationId","itemKey","requestSha256","fencingToken","request","lease","expiresAt") VALUES (',
      ',', ',', ',', ',', ',', ',', ',', ',', ',', ',CAST(', ' AS JSONB),CAST(', ' AS JSONB),', ')'], lease.leaseId,
      request.tenantId, request.subjectId, request.principalKind, request.audience, request.coreId, request.operationId, request.itemKey,
      lease.requestSha256, fencingToken, JSON.stringify(request), JSON.stringify(lease), new Date(lease.expiresAt)));
    return lease;
  };
  const read: PlatformBridgeBackend['read'] = async <T>(request: PlatformFactRequest) => {
    const parsed = PlatformFactRequestSchema.parse(request), fact = facts.get(parsed.coreId + ':' + parsed.fact);
    if (!fact || fact.targetVersion !== parsed.targetVersion) throw new PlatformBridgeError('version_conflict', '平台事实或目标版本未登记');
    const captured = await inPlatform(async tx => {
      const original = await authorize(tx, parsed, fact.permissionCodes, false, fact.purpose);
      const value = platformBridgeValue(await fact.read(tx, parsed, original.user));
      const current = await original.revalidate();
      if (fact.permissionCodes.some(code => !hasEffectivePermission(current.permissions, code)))
        throw new PlatformBridgeError('denied', '事实返回前原权限变化');
      return { value, user: current, userSha256: platformBridgeSha256(publicUser(current)) };
    });
    let value = captured.value;
    if (fact.enrich) {
      try { value = platformBridgeValue(await fact.enrich(parsed, captured.value, captured.user)); }
      catch (error) { if (error instanceof PlatformBridgeError) throw error;
        throw new PlatformBridgeError('unavailable', '来源Core当前事实不可核定'); }
      await inPlatform(async tx => {
        const original = await authorize(tx, parsed, fact.permissionCodes, false, fact.purpose);
        const native = platformBridgeValue(await fact.read(tx, parsed, original.user));
        if (platformBridgeSha256(native) !== platformBridgeSha256(captured.value)
          || platformBridgeSha256(publicUser(await original.revalidate())) !== captured.userSha256)
          throw new PlatformBridgeError('version_conflict', '跨来源读取期间原平台事实或权限变化');
      });
    }
    return { protocol: PLATFORM_BRIDGE_PROTOCOL, targetVersion: parsed.targetVersion,
      requestSha256: platformBridgeSha256(parsed), sha256: platformBridgeSha256(value), observedAt: new Date(now()).toISOString(), value: value as T };
  };
  return { read,
    async revalidate(request, observation) {
      assertPlatformFactObservation(request, observation);
      const current = await read(request);
      if (current.sha256 !== observation.sha256) throw new PlatformBridgeError('version_conflict', '平台事实在本地读取期间变化');
    },
    async issueLease(request) {
      const parsed = CoreExecutionLeaseRequestSchema.parse(request);
      const first = await inPlatform(tx => withCurrentAuthority(tx, parsed, async current => {
        await lockIssuer(tx, parsed);
        const previous = await storedLease(tx, parsed);
        if (!previous) return writeLease(tx, parsed, current);
        if (Date.parse(previous.expiresAt) <= now()) return { expired: previous };
        validateSignature(previous);
        if (previous.authorityRevision !== current.authorityRevision || previous.bindingRevision !== current.bindingRevision)
          throw new PlatformBridgeError('version_conflict', '原租约的授权或绑定代次变化');
        return previous;
      }));
      if (!('expired' in first)) return first;
      // Never hold the platform transaction/authority locks while contacting the Core receipt source.
      const previous = first.expired;
      let observation: CoreOriginalLeaseObservation;
      try {
        if (!input.originalReceipt) throw new PlatformBridgeError('unknown', '原Core收据来源缺失');
        observation = CoreOriginalLeaseObservationSchema.parse(await input.originalReceipt(parsed, previous));
      } catch { throw new PlatformBridgeError('unknown', '原Core收据未核定，保留原操作键'); }
      if (observation.state !== 'not_recorded' || observation.tenantId !== parsed.tenantId || observation.subjectId !== parsed.subjectId
        || observation.principalKind !== parsed.principalKind || observation.audience !== parsed.audience
        || observation.coreId !== parsed.coreId || observation.operationId !== parsed.operationId || observation.itemKey !== parsed.itemKey
        || observation.requestSha256 !== previous.requestSha256 || observation.scopeSha256 !== previous.scopeSha256
        || observation.fencingToken !== previous.fencingToken || Date.parse(observation.observedAt) < Date.parse(previous.expiresAt))
        throw new PlatformBridgeError(observation.state === 'recorded' ? 'operation_conflict' : 'unknown', '原Core操作已记录或负观察不完整，先读取原收据');
      return inPlatform(tx => withCurrentAuthority(tx, parsed, async current => {
        await lockIssuer(tx, parsed);
        const original = await storedLease(tx, parsed);
        if (!original) throw new PlatformBridgeError('unknown', '原租约记录缺失');
        if (original.leaseId !== previous.leaseId || original.fencingToken !== previous.fencingToken) {
          validateSignature(original);
          if (original.authorityRevision !== current.authorityRevision || original.bindingRevision !== current.bindingRevision)
            throw new PlatformBridgeError('version_conflict', '并行续签后的原授权变化');
          return original;
        }
        if (Date.parse(original.expiresAt) > now()) throw new PlatformBridgeError('operation_conflict', '原租约尚未过期');
        return writeLease(tx, parsed, current, original);
      }));
    },
    async revalidateLease(value) {
      const lease = CoreExecutionLeaseSchema.parse(value); validateSignature(lease);
      await inPlatform(async tx => {
        const rows = await tx.$queryRaw<LeaseRow[]>(bound([
          'SELECT request, lease, "requestSha256" FROM "platform_execution_leases" WHERE "leaseId"=', ''], lease.leaseId));
        if (rows.length !== 1 || rows[0].requestSha256 !== lease.requestSha256
          || platformBridgeSha256(rows[0].lease) !== platformBridgeSha256(lease))
          throw new PlatformBridgeError('denied', '原执行租约收据或代次不匹配');
        const request = CoreExecutionLeaseRequestSchema.parse(rows[0].request);
        if (platformBridgeSha256(request) !== lease.requestSha256 || platformBridgeSha256(request.scope) !== lease.scopeSha256
          || ['tenantId','subjectId','principalKind','audience','coreId','operationId','kind','itemKey','targetVersion','payloadHash']
            .some(key => lease[key as keyof CoreExecutionLease] !== request[key as keyof CoreExecutionLeaseRequest]))
          throw new PlatformBridgeError('operation_conflict', '原签租约与所存请求材料不匹配');
        await withCurrentAuthority(tx, request, async current => {
          if (current.authorityRevision !== lease.authorityRevision || current.bindingRevision !== lease.bindingRevision)
            throw new PlatformBridgeError('version_conflict', '原权限或绑定代次变化');
          validateSignature(lease);
        });
      });
    }
  };
}

/** 节点重放元数据只归平台池；任意数据库错误直接拒绝，不用进程 Map 充当持久重放账。 */
export function createPostgresPlatformBridgeReplayStore(database: Pick<PlatformCoreTransaction, '$queryRaw'>): PlatformBridgeReplayStore {
  return { async consume(input) {
    const rows = await database.$queryRaw<Array<{ requestId: string }>>(bound([
      'INSERT INTO "platform_bridge_nonces" ("nodeId","requestId","expiresAt") VALUES (', ',', ',',
      ') ON CONFLICT ("nodeId","requestId") DO NOTHING RETURNING "requestId"'], input.nodeId, input.requestId, input.expiresAt));
    return rows.length === 1 && rows[0].requestId === input.requestId;
  } };
}

/** 复用原 JWT/会话解析，绝不从内部 x-user-id 或请求材料建立人类身份。 */
export function createPlatformBridgeAuthorization(input: Pick<PlatformAuthService, 'resolveAccessContext'> | {
  operator: Pick<PlatformAuthService, 'resolveAccessContext'>; client?: PlatformClientAuthService;
  staff?: Pick<PlatformAuthService, 'resolveAccessContext'>; machineKinds?: ReadonlySet<'service' | 'automation'>;
}) {
  const sources = 'resolveAccessContext' in input ? { operator: input } : input;
  return async <T>(authorization: string, work: () => Promise<T>,
    principal: PlatformBridgePrincipalContext = { principalKind: 'operator', audience: 'operator' }): Promise<T> => {
    if (principal.principalKind === 'service' || principal.principalKind === 'automation') {
      if (!('machineKinds' in sources) || !sources.machineKinds?.has(principal.principalKind))
        throw new PlatformBridgeError('denied', '原机器或自动化权威未装配');
      // This only preserves the verified node proof. The backend MUST call the original credential/delegation authority.
      return withPlatformBridgeAuthorization({ ...principal, authorization }, work);
    }
    const auth = principal.principalKind === 'client' ? ('client' in sources ? sources.client : undefined)
      : principal.audience === 'staff' ? ('staff' in sources ? sources.staff : undefined) : sources.operator;
    if (!auth) throw new PlatformBridgeError('denied', '原人类主体权威未装配');
    const audience = principal.principalKind === 'client' ? 'client' : principal.audience === 'staff' ? 'staff' : 'operator';
    let context;
    try { context = await auth.resolveAccessContext(authorization, { audience }); }
    catch (error) {
      if (error instanceof HttpException && [401, 403, 409].includes(error.getStatus()))
        throw new PlatformBridgeError('denied', '原Auth访问证明已失效');
      throw new PlatformBridgeError('unavailable', '原Auth当前事实不可核定');
    }
    if (!context?.accessSession || !context.user.isActive || context.user.mustChangePassword)
      throw new PlatformBridgeError('denied', '原Auth访问证明已失效');
    return withPlatformBridgeAuthorization({ ...principal, authorization }, () => runWithRequestIdentity({
      tenantId: context.user.tenantId, userId: context.user.id, audience: principal.audience === 'client' ? 'client'
        : principal.audience === 'staff' ? 'staff' : 'operator',
      isSaasAdmin: context.user.isSaasAdmin === true, accessSession: context.accessSession,
      permissions: context.user.permissions, dataScope: context.user.dataScope, isPlatformAdmin: context.user.isPlatformAdmin }, work));
  };
}
