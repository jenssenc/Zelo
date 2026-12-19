'use strict';
/** 显式 PG17 本地水位实证：真实 Ed25519、原 SQL/行锁/数据库时钟，无平台 RPC 或业务授权替身。
 * 只创建 marker 核定的 zelo_pg_pm_* 独占库与 local-leases 临目录，finally DROP 并删除。
 * 不证明主平台撤权推送、Core 业务授权或 L2/L3 整体就绪。 */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { execFileSync } = require('node:child_process');
const { generateKeyPairSync, randomBytes, randomUUID, sign } = require('node:crypto');
const { sqltag: sql } = require('@prisma/client/runtime/library');
const { CoreExecutionLeaseRequestSchema, CoreExecutionLeaseSchema, CoreOriginalLeaseObservationSchema,
  platformBridgeSha256: sha } = require('@rental-os/core-contracts/platform-bridge');
const { createPlatformLocalLeaseVerifier, postgresCoreLeaseWatermarkMigration,
  observeCoreLeaseOriginalForRenewal } = require('@rental-os/platform-core-host/platform-bridge');
const { createNativeSqlDatabase } = require('../../../tests/helpers/mcp-native-sql.cjs');
const root = path.resolve(__dirname, '../../..'), temporary = path.join(root, `output/.tmp/pg10-local-leases-${process.pid}`);
const databaseName = 'zelo_pg_pm_local_leases_' + process.pid + '_' + randomBytes(5).toString('hex');
const defaultMacPsql = '/Applications/Postgres.app/Contents/Versions/17/bin/psql';
const marker = 'local-lease-test:' + randomUUID();
const psql = process.env.ZELO_PG_TEST_PSQL ?? (fs.existsSync(defaultMacPsql) ? defaultMacPsql : 'psql');
const role = process.env.ZELO_PG_TEST_USER ?? process.env.PGUSER ?? process.env.USER ?? 'postgres';
const pgHost = process.env.ZELO_PG_TEST_HOST ?? '127.0.0.1', pgPort = process.env.ZELO_PG_TEST_PORT ?? '5432';
const args = ['-X','-w','-h',pgHost,'-p',pgPort,'-U',role,'-v','ON_ERROR_STOP=1','-q','-A','-t'];
const environment = { ...process.env, PGHOST: pgHost, PGPORT: pgPort, PGUSER: role,
  PGPASSWORD: process.env.ZELO_PG_TEST_PASSWORD ?? '', PGPASSFILE: path.join(temporary, 'no-password'), PGSERVICEFILE: path.join(temporary, 'no-service'),
  PGCONNECT_TIMEOUT: '2', PGOPTIONS: '', PGSSLMODE: 'disable' };
delete environment.PGSERVICE;
const options = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 };
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
function execute(sql, database = 'postgres') {
  return execFileSync(psql, [...args, '-d', database], { input: sql, env: environment, cwd: root,
    encoding: 'utf8', timeout: 15000, stdio: ['pipe','pipe','pipe'] }).trim();
}
function proof(extra = {}) {
  const request = CoreExecutionLeaseRequestSchema.parse({ tenantId: 'tenant-one', subjectId: 'subject-one', coreId: 'probe',
    principalKind: 'operator', audience: 'operator', operationId: 'operation-one', itemKey: 'default', kind: 'probe.update', targetVersion: '1.0.0',
    payloadHash: sha('payload'), scope: { tenantId: 'tenant-one', coreId: 'probe' }, startsNewBusiness: true, ...extra.request });
  const at = Date.now(), unsigned = { leaseId: randomUUID(), tenantId: request.tenantId, subjectId: request.subjectId,
    coreId: request.coreId, principalKind: request.principalKind, audience: request.audience, operationId: request.operationId, itemKey: request.itemKey,
    kind: request.kind, targetVersion: request.targetVersion, payloadHash: request.payloadHash,
    authorityEpoch: 1, authorityRevision: sha({ operationId: request.operationId }), bindingRevision: 1,
    scopeSha256: sha(request.scope), requestSha256: sha(request), issuedAt: new Date(at - 1).toISOString(),
    expiresAt: new Date(at + 20000).toISOString(), fencingToken: 1, keyId: 'test-key', ...extra.lease };
  return { request, lease: CoreExecutionLeaseSchema.parse({ ...unsigned,
    signature: sign(null, Buffer.from(sha(unsigned), 'ascii'), privateKey).toString('hex') }) };
}
async function run() {
  let allocationStarted = false, allocated = false, owned = false, databaseOid, created, failure, result;
  try {
    assert.match(databaseName, /^zelo_pg_pm_local_leases_[0-9]+_[a-f0-9]{10}$/u); assert(Buffer.byteLength(databaseName) <= 63);
    assert.equal(execute(`SELECT COUNT(*) FROM pg_catalog.pg_database WHERE datname=${quote(databaseName)};`), '0');
    const version = execute("SELECT current_setting('server_version');"); assert.match(version, /^17\./u);
    assert(!fs.existsSync(temporary));
    for (let at = path.dirname(temporary); ; at = path.dirname(at)) {
      if (fs.existsSync(at)) assert(fs.lstatSync(at).isDirectory() && !fs.lstatSync(at).isSymbolicLink());
      if (path.dirname(at) === at) break;
    }
    fs.mkdirSync(temporary, { recursive: true }); created = fs.lstatSync(temporary);
    allocationStarted = true; execute(`CREATE DATABASE "${databaseName}" TEMPLATE template0;`); allocated = true;
    databaseOid = execute(`SELECT oid FROM pg_catalog.pg_database WHERE datname=${quote(databaseName)};`);
    assert.match(databaseOid, /^[1-9][0-9]*$/u);
    execute(`COMMENT ON DATABASE "${databaseName}" IS ${quote(marker)};`);
    const readMarker = () => execute(`SELECT COALESCE(pg_catalog.shobj_description(oid,'pg_database'),'') FROM pg_catalog.pg_database WHERE datname=${quote(databaseName)};`);
    owned = readMarker() === marker; assert(owned);
    const ddl = postgresCoreLeaseWatermarkMigration('probe'); execute(ddl, databaseName);
    const tables = JSON.parse(execute("SELECT json_agg(c.relname ORDER BY c.relname) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n "
      + "ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND c.relkind='r';", databaseName));
    assert.equal(tables.length, 3); assert(tables.every(name => name.startsWith('core_probe_lease_') || name.startsWith('core_probe_')));
    const database = () => {
      const native = createNativeSqlDatabase({ executable: psql, args: [...args, '-d', databaseName], env: environment, cwd: root,
        assertOwned() { assert(owned && fs.existsSync(temporary)); } });
      // Convert the actual Prisma Sql transport to native PREPARE without rewriting SQL, predicates or parameters.
      const query = (tx, method, value, args) => {
        if (Array.isArray(value)) return tx[method](value, ...args);
        assert(Array.isArray(value.strings) && Array.isArray(value.values) && !args.length);
        return tx[method](Object.assign([...value.strings], { raw: [...value.strings] }), ...value.values);
      };
      return { $transaction: (work, options) => native.$transaction(tx => work({
        $queryRaw: (value, ...args) => query(tx, '$queryRaw', value, args),
        $executeRaw: (value, ...args) => query(tx, '$executeRaw', value, args) }), options), stats: native.stats };
    };
    const firstDatabase = database(), secondDatabase = database(), keys = new Map([['test-key', publicKey]]);
    const first = createPlatformLocalLeaseVerifier({ coreId: 'probe', verificationKeys: keys, database: firstDatabase });
    const second = createPlatformLocalLeaseVerifier({ coreId: 'probe', verificationKeys: keys, database: secondDatabase });
    const check = (database, verifier, value) => database.$transaction(tx => verifier.checkIn(tx, value.request, value.lease), options);
    execute(`CREATE TABLE "probe_original_operations" (
      "tenantId" TEXT NOT NULL, "subjectId" TEXT NOT NULL, "principalKind" TEXT NOT NULL, "audience" TEXT NOT NULL,
      "operationId" TEXT NOT NULL, "itemKey" TEXT NOT NULL, "requestSha256" TEXT NOT NULL, "scopeSha256" TEXT NOT NULL,
      "fencingToken" BIGINT NOT NULL, "receiptReference" TEXT NOT NULL,
      CONSTRAINT "probe_original_operations_pkey" PRIMARY KEY ("tenantId","subjectId","principalKind","audience","operationId","itemKey")
    );`, databaseName);
    let sourceReady = true;
    const readOriginalIn = async (tx, request, lease) => {
      const observation = state => CoreOriginalLeaseObservationSchema.parse({ state, tenantId: request.tenantId,
        subjectId: request.subjectId, principalKind: request.principalKind, audience: request.audience,
        coreId: request.coreId, operationId: request.operationId, itemKey: request.itemKey, requestSha256: sha(request), scopeSha256: sha(request.scope),
        fencingToken: lease.fencingToken, observedAt: new Date().toISOString() });
      if (!sourceReady) return observation('unknown');
      const rows = await tx.$queryRaw(sql`SELECT "requestSha256","scopeSha256","fencingToken","receiptReference"
        FROM "probe_original_operations" WHERE "tenantId"=${request.tenantId} AND "subjectId"=${request.subjectId}
        AND "principalKind"=${request.principalKind} AND "audience"=${request.audience}
        AND "operationId"=${request.operationId} AND "itemKey"=${request.itemKey} FOR SHARE`);
      if (!rows.length) return observation('not_recorded');
      if (rows.length !== 1 || rows[0].requestSha256 !== sha(request) || rows[0].scopeSha256 !== sha(request.scope)
        || Number(rows[0].fencingToken) !== lease.fencingToken || !rows[0].receiptReference) return observation('unknown');
      return observation('recorded');
    };
    const observe = value => observeCoreLeaseOriginalForRenewal({ database: secondDatabase,
      request: value.request, lease: value.lease, readOriginalIn });
    const original = proof(), other = proof({ request: { operationId: 'operation-two' }, lease: { fencingToken: 100 } });
    await first.prepare(original.lease); await second.prepare(other.lease);
    await check(secondDatabase, second, original); await check(firstDatabase, first, other);
    const renewed = proof({ lease: { fencingToken: 2 } }); await second.prepare(renewed.lease);
    await assert.rejects(check(firstDatabase, first, original), error => error.code === 'version_conflict');
    await check(firstDatabase, first, renewed);
    const itemOne = proof({ request: { operationId: 'shared-operation', itemKey: 'mapping-one:step.one' }, lease: { fencingToken: 101 } }),
      itemTwo = proof({ request: { operationId: 'shared-operation', itemKey: 'mapping-two:step.one', payloadHash: sha('second-target') },
        lease: { fencingToken: 102 } });
    assert.equal(itemOne.request.operationId, itemTwo.request.operationId); assert.notEqual(itemOne.lease.requestSha256, itemTwo.lease.requestSha256);
    await first.prepare(itemOne.lease); await second.prepare(itemTwo.lease);
    await check(secondDatabase, second, itemOne); await check(firstDatabase, first, itemTwo);
    const renewedItem = proof({ request: { operationId: itemOne.request.operationId, itemKey: itemOne.request.itemKey }, lease: { fencingToken: 103 } });
    await second.prepare(renewedItem.lease);
    await assert.rejects(check(firstDatabase, first, itemOne), error => error.code === 'version_conflict');
    await check(firstDatabase, first, renewedItem); await check(secondDatabase, second, itemTwo);
    await assert.rejects(check(firstDatabase, first, { request: { ...renewedItem.request, itemKey: itemTwo.request.itemKey },
      lease: renewedItem.lease }), error => error.code === 'operation_conflict');
    const authority = proof({ request: { operationId: 'authority-change' }, lease: { authorityEpoch: 2 } }); await first.prepare(authority.lease);
    await assert.rejects(check(secondDatabase, second, renewed), error => error.code === 'version_conflict');
    const binding = proof({ request: { operationId: 'binding-change' }, lease: { authorityEpoch: 2, bindingRevision: 2 } }); await first.prepare(binding.lease);
    await assert.rejects(check(secondDatabase, second, authority), error => error.code === 'version_conflict');
    await assert.rejects(first.prepare(authority.lease), error => error.code === 'version_conflict');
    await check(secondDatabase, second, binding);
    const changed = proof({ request: { operationId: 'binding-change', payloadHash: sha('changed') },
      lease: { authorityEpoch: 2, bindingRevision: 2, fencingToken: 2 } });
    await assert.rejects(second.prepare(changed.lease), error => error.code === 'operation_conflict');
    await check(firstDatabase, first, binding);
    const expiring = proof({ request: { operationId: 'expires' }, lease: { authorityEpoch: 2, bindingRevision: 2,
      expiresAt: new Date(Date.now() + 2500).toISOString() } });
    await first.prepare(expiring.lease);
    await assert.rejects(secondDatabase.$transaction(async tx => {
      await tx.$queryRaw(Object.assign(['SELECT pg_sleep(2.6) AS slept'], { raw: ['SELECT pg_sleep(2.6) AS slept'] }));
      await second.checkIn(tx, expiring.request, expiring.lease);
    }, options), error => error.code === 'lease_expired');
    assert.equal((await observe(expiring)).state, 'not_recorded');
    assert.equal((await observeCoreLeaseOriginalForRenewal({ database: secondDatabase, request: expiring.request, lease: expiring.lease,
      readOriginalIn: async (tx, request, lease) => ({ ...await readOriginalIn(tx, request, lease), itemKey: 'other-item' }) })).state, 'unknown');
    const at = Date.now(), unprepared = proof({ request: { operationId: 'never-prepared' }, lease: { authorityEpoch: 2, bindingRevision: 2,
      issuedAt: new Date(at - 3000).toISOString(), expiresAt: new Date(at - 1000).toISOString() } });
    assert.equal((await observe(unprepared)).state, 'not_recorded');
    await assert.rejects(first.prepare(unprepared.lease), error => error.code === 'lease_expired');
    sourceReady = false; assert.equal((await observe(unprepared)).state, 'unknown'); sourceReady = true;
    const operationTable = [...ddl.matchAll(/CREATE TABLE "([^"]+)"/gu)].at(-1)[1];
    await firstDatabase.$transaction(async tx => {
      await tx.$queryRaw(Object.assign([`SELECT "fencingToken" FROM "${operationTable}" WHERE "tenantId"=`,
        ' AND "subjectId"=', ' AND "principalKind"=', ' AND "audience"=', ' AND "operationId"=', ' AND "itemKey"=', ' FOR SHARE'], { raw: [] }),
      expiring.lease.tenantId, expiring.lease.subjectId, expiring.lease.principalKind, expiring.lease.audience, expiring.lease.operationId, expiring.lease.itemKey);
      assert.equal((await observe(expiring)).state, 'unknown');
    }, options);
    await firstDatabase.$transaction(tx => tx.$executeRaw(sql`INSERT INTO "probe_original_operations"
      ("tenantId","subjectId","principalKind","audience","operationId","itemKey","requestSha256","scopeSha256","fencingToken","receiptReference")
      VALUES (${expiring.request.tenantId},${expiring.request.subjectId},${expiring.request.principalKind},${expiring.request.audience},
        ${expiring.request.operationId},${expiring.request.itemKey},${sha(expiring.request)},${sha(expiring.request.scope)},${expiring.lease.fencingToken},${'original-receipt'})`), options);
    assert.equal((await observe(expiring)).state, 'recorded');
    result = { postgres: version, coreTables: tables, states: ['same-epoch-operations-independent','renewal-fenced',
      'same-operation-items-independent','renew-one-item-only-fences-it','wrong-item-request-and-negative-proof-rejected',
      'authority-and-binding-monotonic','request-material-immutable','database-clock-expired',
      'expired-unprepared-original-not-recorded','source-not-ready-unknown','busy-local-writer-unknown','original-recorded'],
      transactions: firstDatabase.stats().transactions + secondDatabase.stats().transactions };
  } catch (error) { failure = error; }
  finally {
    const errors = [];
    if (allocationStarted) try {
      const currentText = execute(`SELECT json_build_object('oid',oid,'owner',pg_catalog.pg_get_userbyid(datdba),
        'marker',COALESCE(pg_catalog.shobj_description(oid,'pg_database'),'')) FROM pg_catalog.pg_database WHERE datname=${quote(databaseName)};`);
      if (currentText) {
        // CREATE acknowledgement or COMMENT can be lost. The exact random name was absent before this attempt;
        // still require the expected owner, captured OID and unclaimed/own marker before removing it.
        const current = JSON.parse(currentText);
        if (databaseOid) assert.equal(String(current.oid), databaseOid); assert.equal(current.owner, role);
        assert(owned ? current.marker === marker : ['', marker].includes(current.marker));
        execute(`DROP DATABASE "${databaseName}";`);
      } else assert(!allocated, 'allocated lease test database disappeared before cleanup');
      assert.equal(execute(`SELECT COUNT(*) FROM pg_catalog.pg_database WHERE datname=${quote(databaseName)};`), '0');
    } catch (error) { errors.push(error); }
    if (created) try {
      const current = fs.lstatSync(temporary); assert(!current.isSymbolicLink() && current.dev === created.dev && current.ino === created.ino);
      fs.rmSync(temporary, { recursive: true }); assert(!fs.existsSync(temporary));
      for (const dir of [path.dirname(temporary), path.dirname(path.dirname(temporary))]) {
        if (dir !== root && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
      }
    } catch (error) { errors.push(error); }
    if (errors.length) throw new AggregateError([...(failure ? [failure] : []), ...errors], 'local lease PG cleanup incomplete');
  }
  if (failure) throw failure;
  console.log(JSON.stringify({ ...result, cleanup: 'owned database dropped; local-leases directory removed' }));
}
run().catch(error => { console.error(error); process.exitCode = 1; });
