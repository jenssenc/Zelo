/* PG17 全基线及原仓储验证；只创建本进程独占库，退出总是断开并 DROP。
 * 固定提供方物理观察可以由测试参数选择；不补假类型、假授权或业务事实。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const Module = require('node:module');
const root = path.resolve(__dirname, '../../..');
const task = path.join(root, 'output/.tmp/pg-05-mm');
const temporary = path.join(task, 'tests');
const psql = process.env.MM_POSTGRES_PSQL_BIN || (process.platform === 'darwin' ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
const username = os.userInfo().username;
const database = 'zelo_pg_pm_mm_test_' + process.pid;
const baseline = fs.readFileSync(path.join(__dirname, '../migrations/001-postgres-baseline.sql'), 'utf8');
const origin = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/postgres-origin.json'), 'utf8'));
const originalResolve = Module._resolveFilename;
const inside = file => file === root || file.startsWith(root + path.sep);
// 缺本树依赖时直接失败，不上寻主仓库的旧声明或运行产物。
Module._resolveFilename = function (...args) {
  const resolved = originalResolve.apply(this, args);
  if (path.isAbsolute(resolved) && !inside(resolved)) throw new Error('依赖越出本树：' + resolved);
  return resolved;
};
const { sqltag: sql, join } = require('@prisma/client/runtime/library');
const { PrismaClient } = require(path.join(root, 'apps/platform-api/generated/client'));
const selected = process.env.MM_POSTGRES_PHYSICAL_MODULE;
if (selected && !path.resolve(selected).startsWith(task + path.sep)) throw new Error('固定依赖须位于本任务目录');
const structure = require(selected ? path.join(path.dirname(selected), 'postgres-structure.js') : '@rental-os/platform-core-host/postgres-structure');
const physical = require(selected || '@rental-os/platform-core-host/postgres-physical');
const query = (name, statement) => cp.execFileSync(psql, ['-X', '-h', '127.0.0.1', '-p', '5432', '-U', username,
  '-d', name, '-v', 'ON_ERROR_STOP=1', '-At'], { input: statement, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  env: { PATH: process.env.PATH, PGOPTIONS: '-c timezone=UTC', PGCONNECT_TIMEOUT: '10' } }).trim();
const connection = schema => 'postgresql://' + encodeURIComponent(username) + '@127.0.0.1:5432/' + database
  + '?schema=' + schema + '&connection_limit=2&pool_timeout=10&connect_timeout=5';
const escaped = text => "'" + text.replaceAll("'", "''") + "'";
const checksum = text => crypto.createHash('sha256').update(text).digest('hex');
const expected = structure.postgresStructureFromMigrations([baseline]);

test('MM PostgreSQL 17 完整基线、JSONB 与原仓储', { timeout: 120000 }, async suite => {
  const clients = [];
  let created = false;
  let createdTemporary = false;
  let failure;
  const cleanup = async () => {
    const errors = []; let absent = false;
    try {
      for (const result of await Promise.allSettled(clients.map(client => client.$disconnect()))) if (result.status === 'rejected') errors.push(result.reason);
    } finally {
      try { if (created) query('postgres', 'DROP DATABASE IF EXISTS "' + database + '" WITH (FORCE)'); } catch (error) { errors.push(error); }
      finally {
        try { absent = query('postgres', "SELECT datname FROM pg_database WHERE datname=" + escaped(database)) === ''; assert.equal(absent, true); } catch (error) { errors.push(error); }
        try { if (createdTemporary && fs.existsSync(temporary)) { assert.equal(fs.realpathSync(temporary), temporary); assert.equal(fs.lstatSync(temporary).isSymbolicLink(), false); fs.rmSync(temporary, {recursive: true, force: true}); } assert.equal(fs.existsSync(temporary), false); } catch (error) { errors.push(error); }
        finally { Module._resolveFilename = originalResolve; }
      }
    }
    console.log(JSON.stringify({database, databaseDropped: absent,
      testTemporaryRemoved: !fs.existsSync(temporary), resolverRestored: Module._resolveFilename === originalResolve, cleanupErrors: errors.length}));
    if (errors.length) throw new AggregateError(errors, '全部独占 PG 验证资源已逐项尝试释放');
  };
  try {
    assert.equal(fs.existsSync(temporary), false); fs.mkdirSync(temporary, {recursive: true}); createdTemporary = true;
    assert.equal(query('postgres', "SELECT datname FROM pg_database WHERE datname=" + escaped(database)), '');
    const version = Number(query('postgres', "SELECT current_setting('server_version_num')"));
    assert.ok(version >= 170000 && version < 180000);
    query('postgres', 'CREATE DATABASE "' + database + '"');
    created = true;
    const platform = fs.readFileSync(path.join(root, 'apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql'), 'utf8');
    query(database, platform + '\n' + baseline);
    query(database, 'CREATE SCHEMA core_multimodal; SET search_path TO core_multimodal;\n' + baseline);
    assert.equal(checksum(baseline), origin.baselineSha256);
    assert.equal(expected.length, origin.final.tables);
    assert.equal(expected.reduce((sum, table) => sum + table.columns.length, 0), origin.final.columns);
    assert.equal(expected.reduce((sum, table) => sum + table.checks.length, 0), origin.final.checks);
    assert.equal(expected.reduce((sum, table) => sum + table.indexes.length, 0), origin.final.indexes);
    assert.equal(expected.reduce((sum, table) => sum + table.foreignKeys.length, 0), origin.final.foreignKeys);
    assert.equal(origin.migrations.length, 59);
    assert.equal(origin.sourceSqlAssets.length, 26);
    for (const table of expected) {
      for (const name of [table.name, ...table.columns.map(row => row.name), ...table.indexes.map(row => row.name),
        ...table.checks.map(row => row.name), ...table.foreignKeys.map(row => row.name)]) assert.ok(Buffer.byteLength(name) <= 63, name);
      for (const key of table.foreignKeys) {
        assert.ok(key.targetTable.startsWith('multimodal_'));
        assert.ok(table.indexes.some(index => key.columns.every((name, at) => index.columns[at] === name)), key.name);
      }
    }
    for (const schema of ['public', 'core_multimodal']) {
      const queries = [];
      const client = new PrismaClient({ datasources: { db: { url: connection(schema) } }, log: [{level: 'query', emit: 'event'}] });
      client.$on('query', event => queries.push(event.query));
      clients.push(client);
      await suite.test(schema + '：全部 CHECK 验证与 JSON NULL 原义', async () => {
        const checks = await client.$queryRaw(sql(["SELECT c.conname AS name,c.convalidated AS validated FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND c.contype='c' AND t.relname LIKE 'multimodal_%'"]));
        assert.equal(checks.length, origin.final.checks);
        assert.ok(checks.every(row => row.validated === true));
        const counterparts = await client.$queryRaw(sql(["SELECT t.relname AS table_name,c.conname AS name,pg_get_constraintdef(c.oid) AS clause FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname=current_schema() AND c.conname IN ('multimodal_operation_index_enterprise','multimodal_merchant_version_body') ORDER BY c.conname"]));
        assert.equal(counterparts.length, 2);
        assert.ok(counterparts.every(row => structure.postgresCheckShape(row.clause)));
        console.log(JSON.stringify({schema, checkCounterparts: counterparts}));
        const values = [
          ['sql_null', null, null], ['missing', '{}', null], ['json_null', '{"v":null}', 'null'],
          ['string', '{"v":"原始文本"}', '原始文本'], ['null_string', '{"v":"null"}', 'null'],
          ['integer', '{"v":42}', '42'], ['decimal', '{"v":1.5}', '1.5'],
          ['boolean_true', '{"v":true}', 'true'], ['boolean_false', '{"v":false}', 'false'],
          ['object', '{"v":{"bb":2,"a":1}}', '{"a": 1, "bb": 2}'], ['array', '{"v":[1,"x",null]}', '[1, "x", null]']
        ];
        for (const [label, input, output] of values) {
          const rows = await client.$queryRaw(sql(["SELECT COALESCE(j #>> '{v}',jsonb_typeof(j #> '{v}')) AS value FROM (SELECT CAST(", " AS JSONB) AS j) source"], input));
          assert.equal(rows[0].value, output, label);
        }
        const tenant = 'pg17-mm-check', actor = 'pg17-mm-actor', fingerprint = '1'.repeat(64);
        for (const input of ['null', '42', 'true', 'false', '"文本"', '{}', '[]']) {
          await assert.rejects(client.$executeRaw(sql([
            'INSERT INTO "multimodal_operation_index" (tenant_id,operation_id,storage_kind,actor_id,request_sha256,enterprise_id,enterprise_snapshot) VALUES (',
            ',', ",'legacy',", ',', ',NULL,CAST(', ' AS JSONB))'
          ], tenant, crypto.randomUUID(), actor, fingerprint, input)), error => error.code === 'P2010' && error.meta?.code === '23514', input);
        }
        assert.equal(await client.$executeRaw(sql([
          'INSERT INTO "multimodal_operation_index" (tenant_id,operation_id,storage_kind,actor_id,request_sha256,enterprise_id,enterprise_snapshot) VALUES (',
          ',', ",'legacy',", ',', ',NULL,CAST(', ' AS JSONB))'
        ], tenant, crypto.randomUUID(), actor, fingerprint, null)), 1);
      });
      await suite.test(schema + '：官方物理观察与完整 SHA256', async () => {
        const observed = await physical.readPostgresPhysicalData(client, expected, '0.2.0');
        assert.match(observed?.sha256 ?? '', /^[a-f0-9]{64}$/);
        assert.equal(observed.version, '0.2.0');
        console.log(JSON.stringify({schema, physicalSha256: observed.sha256, provider: selected ? origin.physicalProvider : 'installed-public-package'}));
      });
      const tenantId = 'pg17-mm-repository', userId = 'pg17-mm-user';
      const enterpriseId = crypto.randomUUID();
      await suite.test(schema + '：仓储 JSONB/布尔/非UTC读取、原号及缺审计回滚', async () => {
        const { createPostgresMultimodalRepository, multimodalSql, multimodalSqlArguments } = require('../dist/postgres.js');
        const { EnterpriseSchema } = require('../dist/enterprise-contracts.js');
        const make = id => EnterpriseSchema.parse({ tenantId, id, legalName: '星川物流', creditCode: '91330100MA00000001',
          contactName: '林川', contactPhone: '18000000001', evidence: '仅本进程独占库的仓储回归输入', createdBy: userId,
          organizationId: null, state: 'submitted', revision: 1, reviewNote: null, reviewedBy: null, reviewedAt: null,
          administratorId: null, createdAt: '2026-12-19T00:00:00.000Z', updatedAt: '2026-12-19T00:00:00.000Z' });
        const value = make(enterpriseId);
        await client.$transaction(async native => {
          const repository = createPostgresMultimodalRepository(native, tenantId, true);
          await repository.insert(value);
          assert.deepEqual(await repository.find(value.id), value);
          await repository.setMember({ enterpriseId: value.id, userId, role: 'administrator', active: true,
            evidence: '仅仓储布尔参数验证', revision: 1, updatedAt: value.updatedAt }, 0);
          assert.equal((await repository.members(value.id))[0].active, true);
        }, {isolationLevel: 'ReadCommitted'});
        const index = snapshot => client.$executeRaw(sql([
          'INSERT INTO "multimodal_operation_index" (tenant_id,operation_id,storage_kind,actor_id,request_sha256,enterprise_id,enterprise_snapshot) VALUES (',
          ',', ",'legacy',", ',', ',', ',CAST(', ' AS JSONB))'
        ], tenantId, crypto.randomUUID(), userId, '3'.repeat(64), value.id, JSON.stringify(snapshot)));
        assert.equal(await index(value), 1);
        for (const snapshot of [
          {...value, id: null}, {...value, tenantId: null}, {...value, id: true}, {...value, id: 42},
          {...value, id: {id: value.id}}, {...value, id: [value.id]}
        ]) await assert.rejects(index(snapshot), error => error.code === 'P2010' && error.meta?.code === '23514');
        const writesBefore = queries.filter(query => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(query)).length;
        const missing = await client.$transaction(native => createPostgresMultimodalRepository(native, tenantId).operationReceipt(crypto.randomUUID()), {isolationLevel: 'ReadCommitted'});
        assert.equal(missing, undefined);
        assert.equal(queries.filter(query => /\b(?:INSERT|UPDATE|DELETE)\b/i.test(query)).length, writesBefore);
        const rejected = {...make(crypto.randomUUID()), creditCode: '91330100MA00000002'};
        await assert.rejects(client.$transaction(async native => {
          const repository = createPostgresMultimodalRepository(native, tenantId, true);
          await repository.insert(rejected);
          await repository.saveReceipt({enterprise: rejected, operationId: crypto.randomUUID(), actorId: userId, fingerprint: '2'.repeat(64)});
        }, {isolationLevel: 'ReadCommitted'}), /原审计参加者未装配/);
        const after = await client.$transaction(native => createPostgresMultimodalRepository(native, tenantId).find(rejected.id), {isolationLevel: 'ReadCommitted'});
        assert.equal(after, undefined);
        await client.$transaction(async native => {
          await native.$executeRaw(sql(["SET LOCAL TIME ZONE 'Asia/Shanghai'"]));
          const at = new Date('2026-12-18T15:16:17.123Z');
          const [control] = await native.$queryRaw(sql([
            "SELECT current_setting('TimeZone') AS zone,pg_typeof(", ")::text AS source_type,CAST(", ' AS TIMESTAMP(3)) AS direct'
          ], at, at));
          assert.equal(control.zone, 'Asia/Shanghai');
          assert.equal(control.source_type, 'timestamp with time zone');
          assert.equal(control.direct.toISOString(), '2026-12-18T23:16:17.123Z');
          const utc = {...make(crypto.randomUUID()), creditCode: '91330100MA00000003', createdAt: at.toISOString(), updatedAt: at.toISOString()};
          const repository = createPostgresMultimodalRepository(native, tenantId, true);
          await repository.insert(utc);
          assert.deepEqual(await repository.find(utc.id), utc);
          const matched = await native.$queryRaw(...multimodalSqlArguments(multimodalSql([
            'SELECT id FROM "multimodal_enterprises" WHERE tenant_id=', ' AND id=', ' AND created_at>=', ' AND created_at<', ''
          ], tenantId, utc.id, at, new Date(at.getTime() + 1))));
          assert.deepEqual(matched, [{id: utc.id}]);
          const [nullable] = await native.$queryRaw(multimodalSql(['SELECT CAST(', ' AS TIMESTAMP(3)) AS value'], null));
          assert.equal(nullable.value, null);
          console.log(JSON.stringify({schema, nonUtcDate: {zone: control.zone, sourceType: control.source_type,
            direct: control.direct.toISOString(), stored: (await repository.find(utc.id)).createdAt, predicateMatched: matched.length}}));
        }, {isolationLevel: 'ReadCommitted'});
        const payload = {fixture: '仅 SQL 参数回归，不代表业务事实', values: [1, true, null]};
        await assert.rejects(client.$transaction(async native => {
          await native.$executeRaw(sql(['CREATE TEMP TABLE "multimodal_pg_parameter_probe" (body JSONB) ON COMMIT DROP']));
          await native.$executeRaw(sql(['INSERT INTO "multimodal_pg_parameter_probe" (body) VALUES (', ')'], JSON.stringify(payload)));
        }), error => error.code === 'P2010' && error.meta?.code === '42804');
        await client.$transaction(async native => {
          await native.$executeRaw(sql(["SET LOCAL TIME ZONE 'Asia/Shanghai'"]));
          await native.$executeRaw(sql(['CREATE TEMP TABLE "multimodal_pg_parameter_probe" (created_at TIMESTAMP(3),updated_at TIMESTAMP(3),body JSONB,bytes BYTEA,amount BIGINT,nullable_at TIMESTAMP(3)) ON COMMIT DROP']));
          const at = new Date('2026-12-18T15:16:17.123Z'), bytes = Buffer.from([0, 128, 255]), large = 9007199254740993n;
          const nested = join([at, sql(['', ''], at), sql(['CAST(', ' AS JSONB)'], JSON.stringify(payload)), bytes, large, null]);
          await native.$executeRaw(multimodalSql(['INSERT INTO "multimodal_pg_parameter_probe" VALUES (', ')'], nested));
          const [row] = await native.$queryRaw(multimodalSql(['SELECT * FROM "multimodal_pg_parameter_probe"']));
          assert.equal(row.created_at.toISOString(), at.toISOString()); assert.equal(row.updated_at.toISOString(), at.toISOString());
          assert.deepEqual(row.body, payload); assert.deepEqual(Buffer.from(row.bytes), bytes); assert.equal(row.amount, large); assert.equal(row.nullable_at, null);
          const [matched] = await native.$queryRaw(...multimodalSqlArguments(sql([
            'SELECT COUNT(*)::int AS matched FROM "multimodal_pg_parameter_probe" WHERE created_at=', ' AND updated_at=', ''
          ], sql(['', ''], at), at)));
          assert.equal(matched.matched, 1);
          const fragments = ['SELECT ', ',', ',', ',', ''], values = [join([bytes, large]), null, sql(['CAST(', ' AS JSONB)'], JSON.stringify(payload)), false];
          const original = sql(fragments, ...values), converted = multimodalSql(fragments, ...values);
          for (const key of ['strings', 'values', 'sql', 'text', 'statement']) assert.deepEqual(converted[key], original[key], key);
          console.log(JSON.stringify({schema, nestedUtcInsert: row.created_at.toISOString(), nestedUtcUpdated: row.updated_at.toISOString(),
            nestedUtcPredicateMatched: matched.matched, bareJsonRejected: '42804', explicitJsonb: true, byteaBigintNullPreserved: true, nonDateSqlShapeEqual: true}));
        });
        const { ReportSubscription } = require('../dist/communications/publishing/contracts');
        const { assertRecordedReportConfirmation } = require('../dist/communications/publishing/events');
        const subscription = ReportSubscription.parse({id: crypto.randomUUID(), tenantId, userId, audience: 'operator', revision: 1,
          criteria: {enterpriseId: value.id, kind: 'overview', period: 'daily', timeZone: 'Asia/Shanghai', templateId: 'multimodal.previous-period.v1', filter: {}, channel: 'in_app'},
          state: 'active', job: {kind: 'automation', ruleId: crypto.randomUUID(), revision: 1}, operationId: crypto.randomUUID(), createdAt: value.createdAt, updatedAt: value.updatedAt});
        await assert.rejects(client.$transaction(async native => assertRecordedReportConfirmation(createPostgresMultimodalRepository(native, tenantId).publishing, subscription)), error => error.code === 'operation_conflict');
        const failedAt = queries.length;
        await assert.rejects(client.$transaction(async native => {
          await native.$executeRaw(sql(['DROP TABLE "multimodal_operation_index" CASCADE']));
          await assertRecordedReportConfirmation(createPostgresMultimodalRepository(native, tenantId).publishing, subscription);
        }), error => error.code === 'P2010' && error.meta?.code === '42P01');
        const failedQueries = queries.slice(failedAt), failedQuery = failedQueries.findIndex(statement => statement.includes('FROM "multimodal_operation_index"'));
        assert.ok(failedQuery >= 0); assert.deepEqual(failedQueries.slice(failedQuery + 1), ['ROLLBACK']);
        const [restored] = await client.$queryRaw(sql(['SELECT COUNT(*)::int AS present FROM pg_tables WHERE schemaname=current_schema() AND tablename=\'multimodal_operation_index\'']));
        assert.equal(restored.present, 1);
        console.log(JSON.stringify({schema, originalSqlFailure: '42P01', sameNativeAfterFailure: 'ROLLBACK_only', schemaFaultRolledBack: true, missingOriginalStillRejected: true}));
        const { OrdersQuery } = require('../dist/orders/contracts.js');
        const { PortalPageQuery } = require('../dist/portal/contracts.js');
        await client.$transaction(async native => {
          const repository = createPostgresMultimodalRepository(native, tenantId);
          for (const kind of ['demand', 'share']) assert.deepEqual(await repository.orders.page(OrdersQuery.parse({kind}),
            {kind: 'enterprise', enterpriseId: value.id}), {rows: [], total: 0});
          assert.deepEqual(await repository.portal.page('content', PortalPageQuery.parse({year: 2026, month: 12}),
            {kind: 'admin'}), {rows: [], total: 0, reads: {}});
        }, {isolationLevel: 'ReadCommitted'});
        assert.ok(queries.some(query => query.includes("CASE WHEN c.kind='demand'")));
        assert.ok(queries.some(query => query.includes('EXTRACT(YEAR FROM v.publish_at)') && query.includes('EXTRACT(MONTH FROM v.publish_at)')));
      });
      await suite.test(schema + '：带数据升级，核对内部索引、原企业和新版仓储', async () => {
        const {multimodalStructure, readMultimodalPhysicalData} = require('../dist/data.js');
        const {createPostgresMultimodalRepository} = require('../dist/postgres.js');
        const {MULTIMODAL_MIGRATIONS} = require('../dist/migrations.js');
        const tables = multimodalStructure();
        assert.equal(tables.length, 200);
        const names = new Set(tables.map(table => table.name));
        for (const table of tables) {
          for (const item of [table, ...table.columns, ...table.indexes, ...table.checks, ...table.foreignKeys]) {
            assert.match(item.name, /^[A-Za-z_][A-Za-z0-9_]{0,62}$/);
          }
          for (const key of table.foreignKeys) {
            assert.ok(names.has(key.targetTable), key.name);
            assert.ok(table.indexes.some(index => key.columns.every((name, i) => index.columns[i] === name)), key.name);
          }
        }
        const upgrade = fs.readFileSync(path.resolve(__dirname, '..', MULTIMODAL_MIGRATIONS[1].file), 'utf8');
        query(database, 'BEGIN; SET LOCAL search_path TO "' + schema + '";\n' + upgrade + '\nCOMMIT;');
        const observed = await readMultimodalPhysicalData(client);
        assert.equal(observed?.version, '0.2.1');
        assert.equal(observed.sha256, 'f1cb2939ad7bc6397702b6ada47632836c54cd45237b7dcb450c589536749f4c');
        await client.$transaction(async native => {
          await native.$executeRaw(sql(["SET LOCAL TIME ZONE 'Asia/Shanghai'"]));
          const repo = createPostgresMultimodalRepository(native, tenantId, true);
          assert.equal((await repo.find(enterpriseId)).createdBy, userId);
          assert.equal((await repo.members(enterpriseId))[0].userId, userId);
          const preference = {tenantId, enterpriseId, id: enterpriseId, revision: 1,
            definition: {sort: 'earliest_arrival', weights: null, maxLegs: 4, bufferMinutes: 30},
            confirmedAt: '2026-12-19T23:17:42.123Z', confirmedBy: userId, evidence: '本库原版本核对'};
          await repo.routePreferences.save(preference, 0);
          await repo.routePreferences.save({...preference, revision: 2}, 1);
          assert.deepEqual(await repo.routePreferences.version(enterpriseId, 1), preference);
          assert.equal((await repo.routePreferences.get(enterpriseId)).revision, 2);
          assert.deepEqual(await repo.containerUsage.page(enterpriseId, {}), {rows: [], total: 0});
          assert.deepEqual(await repo.deliveredUnpacking.list(crypto.randomUUID()), []);
          assert.equal(await repo.costPeriods.records.latest(enterpriseId, crypto.randomUUID(), preference.confirmedAt), undefined);
        });
      });
    }
  } catch (error) { failure = error; }
  finally { try { await cleanup(); } catch (error) { failure = failure ? new AggregateError([failure, error], '验证与独占资源清理均有错误') : error; } }
  if (failure) throw failure;
});
