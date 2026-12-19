/** Core 本地的签名租约水位；原操作按 operationId/itemKey 分项围栏。
 * 锁外 prepare 只同步平台已签材料；checkIn 仅验签与本地 SQL。
 * 无 RPC、身份表、业务结果账或默认允许；本地水位不是平台当前权限的替代来源。 */
import { createHash, KeyObject, verify } from 'node:crypto';
import { sqltag as sql } from '@prisma/client/runtime/library';
import { CoreIdSchema } from '@rental-os/core-contracts';
import { CoreExecutionLeaseRequestSchema, CoreExecutionLeaseSchema, CoreOriginalLeaseObservationSchema,
  PlatformBridgeError, platformBridgeSha256, type CoreExecutionLeaseRequest, type CoreExecutionLease,
  type CoreOriginalLeaseObservation } from '@rental-os/core-contracts/platform-bridge';
import type { CoreHostSqlTransaction } from '@rental-os/core-host/postgres';
import type { PostgresCoreOutboxDatabase } from '@rental-os/core-host/postgres-outbox';

export interface PlatformLocalLeaseVerifier<Tx extends CoreHostSqlTransaction> {
  /** Must run before the caller enters its business transaction; no platform call is made here. */
  prepare(lease: CoreExecutionLease): Promise<void>;
  /** Uses only this Core's active transaction and database clock. Never initializes missing watermarks. */
  checkIn(tx: Tx, request: CoreExecutionLeaseRequest, lease: CoreExecutionLease): Promise<void>;
}

function names(coreId: string) {
  CoreIdSchema.parse(coreId);
  const stem = 'core_' + coreId.replaceAll('-', '_').slice(0, 20) + '_'
    + createHash('sha256').update(coreId).digest('hex').slice(0, 12);
  return { stem, authority: stem + '_lease_auth', binding: stem + '_lease_binding', operation: stem + '_lease_ops' };
}

/** Only Core-owned control watermarks, with bounded deterministic identifiers and explicitly named constraints. */
export function postgresCoreLeaseWatermarkMigration(coreId: string): string {
  const table = names(coreId), principal = `"principalKind" IN ('operator','client','service','automation') AND
    (("principalKind"='operator' AND "audience" IN ('operator','staff')) OR
     ("principalKind"='client' AND "audience"='client') OR
     ("principalKind"='service' AND "audience"='service') OR
     ("principalKind"='automation' AND "audience" IN ('operator','service')))`;
  return `CREATE TABLE "${table.authority}" (
  "tenantId" VARCHAR(191) NOT NULL, "subjectId" VARCHAR(191) NOT NULL,
  "principalKind" VARCHAR(16) NOT NULL, "audience" VARCHAR(16) NOT NULL,
  "authorityEpoch" BIGINT NOT NULL,
  CONSTRAINT "${table.stem}_la_pk" PRIMARY KEY ("tenantId","subjectId","principalKind","audience"),
  CONSTRAINT "${table.stem}_la_principal_ck" CHECK (${principal}),
  CONSTRAINT "${table.stem}_la_epoch_ck" CHECK ("authorityEpoch" BETWEEN 1 AND 9007199254740991)
);
CREATE TABLE "${table.binding}" (
  "tenantId" VARCHAR(191) NOT NULL, "scopeSha256" VARCHAR(64) NOT NULL, "bindingRevision" BIGINT NOT NULL,
  CONSTRAINT "${table.stem}_lb_pk" PRIMARY KEY ("tenantId","scopeSha256"),
  CONSTRAINT "${table.stem}_lb_revision_ck" CHECK ("bindingRevision" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "${table.stem}_lb_hash_ck" CHECK ("scopeSha256" ~ '^[a-f0-9]{64}$')
);
CREATE TABLE "${table.operation}" (
  "tenantId" VARCHAR(191) NOT NULL, "subjectId" VARCHAR(191) NOT NULL,
  "principalKind" VARCHAR(16) NOT NULL, "audience" VARCHAR(16) NOT NULL, "operationId" VARCHAR(191) NOT NULL,
  "itemKey" VARCHAR(191) NOT NULL,
  "requestSha256" VARCHAR(64) NOT NULL, "scopeSha256" VARCHAR(64) NOT NULL,
  "fencingToken" BIGINT NOT NULL, "leaseSha256" VARCHAR(64) NOT NULL,
  CONSTRAINT "${table.stem}_lo_pk" PRIMARY KEY ("tenantId","subjectId","principalKind","audience","operationId","itemKey"),
  CONSTRAINT "${table.stem}_lo_principal_ck" CHECK (${principal}),
  CONSTRAINT "${table.stem}_lo_fence_ck" CHECK ("fencingToken" BETWEEN 1 AND 9007199254740991),
  CONSTRAINT "${table.stem}_lo_hash_ck" CHECK ("requestSha256" ~ '^[a-f0-9]{64}$' AND
    "scopeSha256" ~ '^[a-f0-9]{64}$' AND "leaseSha256" ~ '^[a-f0-9]{64}$')
);\n`;
}

type AuthorityRow = { authorityEpoch: bigint | number | string };
type BindingRow = { bindingRevision: bigint | number | string };
type OperationRow = { itemKey: string; requestSha256: string; scopeSha256: string; fencingToken: bigint | number | string; leaseSha256: string };
const OPTIONS = { isolationLevel: 'Serializable' as const, maxWait: 2500 as const, timeout: 5000 as const };
function integer(value: bigint | number | string): number {
  if (!['bigint', 'number', 'string'].includes(typeof value)
    || typeof value === 'string' && !/^[1-9][0-9]*$/u.test(value))
    throw new PlatformBridgeError('unknown', '本地租约水位无法核定');
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 1) throw new PlatformBridgeError('unknown', '本地租约水位无法核定');
  return result;
}
function one<T>(rows: T[]): T {
  if (!Array.isArray(rows) || rows.length !== 1) throw new PlatformBridgeError('unknown', 'Core 本地原租约水位缺失或不唯一');
  return rows[0];
}

export function createPlatformLocalLeaseVerifier<Tx extends CoreHostSqlTransaction>(input: {
  coreId: string; verificationKeys: ReadonlyMap<string, KeyObject>;
  database: Pick<PostgresCoreOutboxDatabase<Tx>, '$transaction'>;
}): PlatformLocalLeaseVerifier<Tx> {
  const table = names(input.coreId), keys = new Map(input.verificationKeys);
  if (!keys.size || !input.database || typeof input.database.$transaction !== 'function'
    || [...keys].some(([id, key]) => typeof id !== 'string' || !id || id.length > 191
      || !(key instanceof KeyObject) || key.type !== 'public' || key.asymmetricKeyType !== 'ed25519'))
    throw new Error('platform_local_lease_configuration_invalid');
  const transaction = input.database.$transaction.bind(input.database);
  const signed = (value: CoreExecutionLease): CoreExecutionLease => {
    const lease = CoreExecutionLeaseSchema.parse(value), key = keys.get(lease.keyId), { signature, ...unsigned } = lease;
    if (lease.coreId !== input.coreId || !key || !verify(null,
      Buffer.from(platformBridgeSha256(unsigned), 'ascii'), key, Buffer.from(signature, 'hex')))
      throw new PlatformBridgeError('denied', 'Core 本地租约签名或目标不匹配');
    return lease;
  };
  const query = <T>(tx: Tx, template: TemplateStringsArray, ...values: unknown[]): Promise<T> => {
    // Identifiers come only from the verified Core ID. All lease material remains driver parameters.
    const parts = template.map(part => part.replaceAll('__LEASE_AUTH__', '"' + table.authority + '"')
      .replaceAll('__LEASE_BINDING__', '"' + table.binding + '"').replaceAll('__LEASE_OPS__', '"' + table.operation + '"'));
    return tx.$queryRaw<T>(sql(Object.assign(parts, { raw: [...parts] }), ...values));
  };
  const execute = (tx: Tx, template: TemplateStringsArray, ...values: unknown[]) => {
    const parts = template.map(part => part.replaceAll('__LEASE_AUTH__', '"' + table.authority + '"')
      .replaceAll('__LEASE_BINDING__', '"' + table.binding + '"').replaceAll('__LEASE_OPS__', '"' + table.operation + '"'));
    return tx.$executeRaw(sql(Object.assign(parts, { raw: [...parts] }), ...values));
  };
  const liveIn = async (tx: Tx, lease: CoreExecutionLease) => {
    const current = one(await query<{ valid: boolean }[]>(tx,
      Object.assign(['SELECT clock_timestamp() < CAST(', ' AS TIMESTAMPTZ) AS valid'],
        { raw: ['SELECT clock_timestamp() < CAST(', ' AS TIMESTAMPTZ) AS valid'] }), lease.expiresAt));
    if (current.valid !== true) throw new PlatformBridgeError('lease_expired', 'Core 数据库时钟确认原租约已到期');
  };
  const authorityIn = async (tx: Tx, lease: CoreExecutionLease, writing: boolean) => one(await query<AuthorityRow[]>(tx,
    Object.assign(['SELECT "authorityEpoch" FROM __LEASE_AUTH__ WHERE "tenantId"=',
      ' AND "subjectId"=', ' AND "principalKind"=', ' AND "audience"=', writing ? ' FOR UPDATE' : ' FOR SHARE'],
    { raw: [] }), lease.tenantId, lease.subjectId, lease.principalKind, lease.audience));
  const bindingIn = async (tx: Tx, lease: CoreExecutionLease, writing: boolean) => one(await query<BindingRow[]>(tx,
    Object.assign(['SELECT "bindingRevision" FROM __LEASE_BINDING__ WHERE "tenantId"=', ' AND "scopeSha256"=',
      writing ? ' FOR UPDATE' : ' FOR SHARE'], { raw: [] }), lease.tenantId, lease.scopeSha256));
  const operationIn = async (tx: Tx, lease: CoreExecutionLease, writing: boolean) => one(await query<OperationRow[]>(tx,
    Object.assign(['SELECT "itemKey","requestSha256","scopeSha256","fencingToken","leaseSha256" FROM __LEASE_OPS__ WHERE "tenantId"=',
      ' AND "subjectId"=', ' AND "principalKind"=', ' AND "audience"=', ' AND "operationId"=', ' AND "itemKey"=',
      writing ? ' FOR UPDATE' : ' FOR SHARE'], { raw: [] }), lease.tenantId, lease.subjectId, lease.principalKind, lease.audience, lease.operationId, lease.itemKey));
  return {
    async prepare(value) {
      const lease = signed(value), leaseSha256 = platformBridgeSha256(lease);
      await transaction(async tx => {
        await liveIn(tx, lease);
        await execute(tx, Object.assign(['INSERT INTO __LEASE_AUTH__ ("tenantId","subjectId","principalKind","audience","authorityEpoch") VALUES (',
          ',', ',', ',', ',', ') ON CONFLICT ("tenantId","subjectId","principalKind","audience") DO NOTHING'], { raw: [] }),
          lease.tenantId, lease.subjectId, lease.principalKind, lease.audience, lease.authorityEpoch);
        const authority = await authorityIn(tx, lease, true), epoch = integer(authority.authorityEpoch);
        if (epoch > lease.authorityEpoch)
          throw new PlatformBridgeError('version_conflict', '原租约早于 Core 本地主体水位');
        if (epoch < lease.authorityEpoch) await execute(tx,
          Object.assign(['UPDATE __LEASE_AUTH__ SET "authorityEpoch"=', ' WHERE "tenantId"=',
            ' AND "subjectId"=', ' AND "principalKind"=', ' AND "audience"=', ''], { raw: [] }),
          lease.authorityEpoch, lease.tenantId, lease.subjectId, lease.principalKind, lease.audience);
        await execute(tx, Object.assign(['INSERT INTO __LEASE_BINDING__ ("tenantId","scopeSha256","bindingRevision") VALUES (',
          ',', ',', ') ON CONFLICT ("tenantId","scopeSha256") DO NOTHING'], { raw: [] }), lease.tenantId, lease.scopeSha256, lease.bindingRevision);
        const binding = integer((await bindingIn(tx, lease, true)).bindingRevision);
        if (binding > lease.bindingRevision) throw new PlatformBridgeError('version_conflict', '原租约早于 Core 本地绑定水位');
        if (binding < lease.bindingRevision) await execute(tx,
          Object.assign(['UPDATE __LEASE_BINDING__ SET "bindingRevision"=', ' WHERE "tenantId"=', ' AND "scopeSha256"=', ''], { raw: [] }),
          lease.bindingRevision, lease.tenantId, lease.scopeSha256);
        await execute(tx, Object.assign(['INSERT INTO __LEASE_OPS__ ("tenantId","subjectId","principalKind","audience","operationId","itemKey","requestSha256","scopeSha256","fencingToken","leaseSha256") VALUES (',
          ',', ',', ',', ',', ',', ',', ',', ',', ',', ') ON CONFLICT ("tenantId","subjectId","principalKind","audience","operationId","itemKey") DO NOTHING'], { raw: [] }),
          lease.tenantId, lease.subjectId, lease.principalKind, lease.audience, lease.operationId, lease.itemKey, lease.requestSha256,
          lease.scopeSha256, lease.fencingToken, leaseSha256);
        const original = await operationIn(tx, lease, true), fencing = integer(original.fencingToken);
        if (original.itemKey !== lease.itemKey || original.requestSha256 !== lease.requestSha256 || original.scopeSha256 !== lease.scopeSha256)
          throw new PlatformBridgeError('operation_conflict', '原 operationId/itemKey 不能改变请求或范围材料');
        if (fencing > lease.fencingToken || fencing === lease.fencingToken && original.leaseSha256 !== leaseSha256)
          throw new PlatformBridgeError('version_conflict', '原操作租约早于本地围栏或同代签名材料冲突');
        if (fencing < lease.fencingToken) await execute(tx,
          Object.assign(['UPDATE __LEASE_OPS__ SET "fencingToken"=', ',"leaseSha256"=', ' WHERE "tenantId"=',
            ' AND "subjectId"=', ' AND "principalKind"=', ' AND "audience"=', ' AND "operationId"=', ' AND "itemKey"=', ''], { raw: [] }),
          lease.fencingToken, leaseSha256, lease.tenantId, lease.subjectId, lease.principalKind, lease.audience, lease.operationId, lease.itemKey);
        await liveIn(tx, lease);
      }, OPTIONS);
    },
    async checkIn(tx, value, original) {
      const request = CoreExecutionLeaseRequestSchema.parse(value), lease = signed(original);
      if (lease.requestSha256 !== platformBridgeSha256(request) || lease.scopeSha256 !== platformBridgeSha256(request.scope)
        || ['tenantId','subjectId','principalKind','audience','coreId','operationId','itemKey','kind','targetVersion','payloadHash']
          .some(key => lease[key as keyof CoreExecutionLease] !== request[key as keyof CoreExecutionLeaseRequest]))
        throw new PlatformBridgeError('operation_conflict', '原签租约与本次主体、范围或请求材料不一致');
      const authority = await authorityIn(tx, lease, false), binding = await bindingIn(tx, lease, false), operation = await operationIn(tx, lease, false);
      if (integer(authority.authorityEpoch) !== lease.authorityEpoch
        || integer(binding.bindingRevision) !== lease.bindingRevision || integer(operation.fencingToken) !== lease.fencingToken)
        throw new PlatformBridgeError('version_conflict', '原租约不满足 Core 本地单调水位');
      if (operation.itemKey !== lease.itemKey || operation.requestSha256 !== lease.requestSha256 || operation.scopeSha256 !== lease.scopeSha256
        || operation.leaseSha256 !== platformBridgeSha256(lease))
        throw new PlatformBridgeError('operation_conflict', 'Core 原操作的材料或租约签名已变化');
      await liveIn(tx, lease);
    }
  };
}

export type CoreLeaseOriginalRenewalProof = CoreOriginalLeaseObservation;

/** 可信 Core 原结果读口提供明确的负观察，不能把空数组/undefined 或 TTL 当成未执行。
 * readOriginalIn 的 not_recorded 表示原 operations 可读且水位恢复对账已完成；恢复未就绪须返回 unknown。
 * 已有 operationId/itemKey 水位以 NOWAIT 排除活跃旧 writer；无行只有在表可读且数据库确认旧租约过期时才可形成负证明。
 * 平台仍须另行验原签名、当前权威并决定是否续签；unknown 的节点时间不充当数据库证明。 */
export async function observeCoreLeaseOriginalForRenewal<Tx extends CoreHostSqlTransaction>(input: {
  database: Pick<PostgresCoreOutboxDatabase<Tx>, '$transaction'>;
  request: CoreExecutionLeaseRequest; lease: CoreExecutionLease;
  readOriginalIn(tx: Tx, request: CoreExecutionLeaseRequest, lease: CoreExecutionLease): Promise<CoreOriginalLeaseObservation | undefined>;
}): Promise<CoreOriginalLeaseObservation> {
  const request = CoreExecutionLeaseRequestSchema.parse(input.request), lease = CoreExecutionLeaseSchema.parse(input.lease);
  const identity = { tenantId: request.tenantId, subjectId: request.subjectId, principalKind: request.principalKind,
    audience: request.audience, coreId: request.coreId, operationId: request.operationId, itemKey: request.itemKey,
    requestSha256: platformBridgeSha256(request), scopeSha256: platformBridgeSha256(request.scope), fencingToken: lease.fencingToken };
  const unknown = (observedAt = new Date().toISOString()): CoreOriginalLeaseObservation => ({ ...identity, state: 'unknown', observedAt });
  if (lease.requestSha256 !== platformBridgeSha256(request) || lease.scopeSha256 !== platformBridgeSha256(request.scope)
    || ['tenantId','subjectId','principalKind','audience','coreId','operationId','itemKey','kind','targetVersion','payloadHash']
      .some(key => lease[key as keyof CoreExecutionLease] !== request[key as keyof CoreExecutionLeaseRequest])
    || typeof input.readOriginalIn !== 'function') return unknown();
  const operation = '"' + names(request.coreId).operation + '"';
  try {
    return await input.database.$transaction(async tx => {
      const prefix = `SELECT "itemKey","requestSha256","scopeSha256","fencingToken","leaseSha256" FROM ${operation} WHERE "tenantId"=`;
      const rows = await tx.$queryRaw<OperationRow[]>(sql(Object.assign([prefix, ' AND "subjectId"=',
        ' AND "principalKind"=', ' AND "audience"=', ' AND "operationId"=', ' AND "itemKey"=', ' FOR UPDATE NOWAIT'], { raw: [] }),
        lease.tenantId, lease.subjectId, lease.principalKind, lease.audience, lease.operationId, lease.itemKey));
      if (!Array.isArray(rows) || rows.length > 1) return unknown();
      const watermark = rows[0];
      if (watermark && (watermark.itemKey !== lease.itemKey || watermark.requestSha256 !== lease.requestSha256 || watermark.scopeSha256 !== lease.scopeSha256
        || integer(watermark.fencingToken) !== lease.fencingToken || watermark.leaseSha256 !== platformBridgeSha256(lease)))
        return unknown();
      // A readable empty watermark set differs from a missing table. An expired lease cannot subsequently
      // prepare or pass checkIn; the original source must also explicitly certify its complete lifecycle.
      const original = CoreOriginalLeaseObservationSchema.safeParse(await input.readOriginalIn(tx, request, lease));
      if (!original.success || original.data.state === 'unknown'
        || Object.entries(identity).some(([key, value]) => original.data[key as keyof CoreOriginalLeaseObservation] !== value))
        return unknown();
      const clock = one(await tx.$queryRaw<{ expired: boolean; observedAt: Date | string }[]>(sql`SELECT
        at >= CAST(${lease.expiresAt} AS TIMESTAMPTZ) AS expired, at AS "observedAt"
        FROM (SELECT clock_timestamp() AS at) AS observed`));
      const at = (clock.observedAt instanceof Date ? clock.observedAt : new Date(clock.observedAt)).toISOString();
      if (original.data.state === 'recorded') return { ...identity, state: 'recorded', observedAt: at };
      return clock.expired === true ? { ...identity, state: 'not_recorded', observedAt: at } : unknown(at);
    }, OPTIONS);
  } catch { return unknown(); }
}
