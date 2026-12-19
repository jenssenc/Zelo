'use strict';
/** 原生 PG 备份边界的离线行为验证；子进程只使用合成响应，不连接数据库或读取环境文件。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createHash } = require('node:crypto');
const ROOT = path.resolve(__dirname, '..');
const dumpText = '-- PostgreSQL database dump\n-- Dumped from database version 17.12\n-- PostgreSQL database dump complete\n';

function nativeClient(settings = {}) {
  const calls = [], locks = [];
  function answer(input) {
    if (input.includes('server_version_num')) return settings.server ?? '170012\n';
    if (input.includes('SELECT current_schema();')) return settings.schema ?? 'public';
    if (input.includes("c.relkind='r'")) return (settings.tables ?? ['Tenant']).join('\n');
    if (input.includes("c.relkind='S'")) return '';
    if (input.includes('pg_catalog.pg_type')) return String(settings.extraObjects ?? 0);
    if (input.includes('to_jsonb(t)::text')) return (settings.rows ?? ['{"id": "one"}']).slice().sort().join('\n') + '\n';
    return '0\n';
  }
  const childProcess = {
    execFile(command, args, options, callback) {
      const record = { command: path.basename(command), args, options, input: '' }; calls.push(record);
      const stdin = new EventEmitter();
      const complete = result => queueMicrotask(() => callback(settings.failCommand ? Error('synthetic-private-detail') : null,
        options.encoding === 'buffer' ? Buffer.from(result) : result));
      stdin.end = input => { record.input = String(input ?? ''); complete(record.command === 'pg_dump' ? settings.dump ?? dumpText : answer(record.input)); };
      if (args.includes('--version')) queueMicrotask(() => callback(null, record.command + ' (PostgreSQL) ' + (settings.clientVersion ?? '17.12') + '\n'));
      return { stdin };
    },
    spawn(command, args, options) {
      const child = new EventEmitter();
      child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.stdin = new EventEmitter();
      const record = { command: path.basename(command), args, options, input: '', ended: '', closed: false }; locks.push(record);
      const close = () => { record.closed = true; child.emit('close', 0); child.stdout.end(); child.stderr.end(); };
      child.stdin.write = input => { record.input += input;
        queueMicrotask(() => settings.lockUnavailable ? child.emit('error', Error('synthetic-lock-detail'))
          : child.stdout.write('ZELO_PG_BACKUP_LOCK:00000003-00000007-1\n')); };
      child.stdin.end = input => { record.ended = input; queueMicrotask(close); };
      child.kill = close;
      return child;
    }
  };
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'scripts/ops/platform-backup-postgres.cjs'), 'utf8'), {
    module, exports: module.exports, Buffer, URL, setTimeout, clearTimeout,
    process: { env: { PATH: '/unit/bin', POSTGRES_BIN_DIR: '/unit/pg17' }, platform: 'linux', versions: { node: '24.24.0' }, cwd: () => ROOT },
    require: name => name === 'node:child_process' ? childProcess : name === './dedicated-env.cjs'
      ? require(path.join(ROOT, 'scripts/ops/dedicated-env.cjs')) : require(name)
  }, { filename: 'platform-backup-postgres.cjs' });
  return { api: module.exports, calls, locks };
}
const config = api => api.configuration('postgresql://unit:synthetic-password@127.0.0.1:5432/zelo_e2e');

test('原生 URL、63 字符标识符和同源回环端点保护', () => {
  const { api } = nativeClient();
  const a = api.configuration('postgres://unit:p@localhost/zelo_e2e');
  const b = api.configuration('postgresql://unit:p@127.0.0.1:5432/zelo_e2e');
  assert.equal(a.identity, b.identity); assert.equal(a.port, '5432');
  assert.throws(() => api.configuration('sqlite://unit:p@localhost/zelo_e2e'), /PostgreSQL/u);
  assert.throws(() => api.configuration('postgresql://unit:p@localhost/' + 'a'.repeat(64)), /configuration/u);
  assert.equal(api.configuration('postgresql://unit:p@localhost/zelo_e2e?schema=core_ops_verify').schema, 'core_ops_verify');
  assert.throws(() => api.configuration('postgresql://unit:p@localhost/zelo_e2e?schema=private-invalid'), /Schema|configuration/u);
  assert.throws(() => api.configuration('postgresql://unit:p@localhost/zelo_e2e?sslmode=invalid'), /configuration/u);
  assert.throws(() => api.run(config(api), 'psql', ['--dbname=postgres'], 'SELECT 1;'), /arguments_invalid/u);
});

test('客户端与服务端都必须为 PG 17，拒绝在错误主版本上导出', async () => {
  for (const settings of [{ clientVersion: '18.1' }, { server: '160012' }]) {
    const { api, calls } = nativeClient(settings);
    await assert.rejects(api.dump(config(api)), /version_unsupported/u);
    assert.equal(calls.some(call => call.command === 'pg_dump' && !call.args.includes('--version')), false);
  }
});

test('pg_dump 仅导出 plain SQL，口令经环境传入，空和截断产物拒绝', async () => {
  const { api, calls } = nativeClient();
  assert.equal((await api.dump(config(api))).toString('utf8'), dumpText);
  const call = calls.find(value => value.command === 'pg_dump' && !value.args.includes('--version'));
  assert.ok(call.args.includes('--format=plain')); assert.ok(call.args.includes('--no-owner'));
  assert.ok(call.args.includes('--no-privileges')); assert.equal(call.args.includes('--create'), false);
  assert.equal(call.args.join(' ').includes('synthetic-password'), false);
  assert.equal(call.options.env.PGPASSWORD, 'synthetic-password');
  assert.equal(Object.hasOwn(call.options.env, 'DATABASE_URL'), false);
  for (const dump of ['', '-- PostgreSQL database dump\n-- Dumped from database version 17.12\n', Buffer.concat([Buffer.from(dumpText), Buffer.from([255])])]) {
    const other = nativeClient({ dump }); await assert.rejects(other.api.dump(config(other.api)), /dump_incomplete/u);
  }
});

test('客户端失败只暴露 unknown 分类，不泄露原始错误或自动重试', async () => {
  const { api, calls } = nativeClient({ failCommand: true });
  await assert.rejects(api.query(config(api), 'SELECT 1;'), error => {
    assert.equal(error.message, 'postgres_command_unconfirmed'); return true;
  });
  assert.equal(calls.length, 1);
});

test('快照读取绑定只读事务，dump 绑定原快照并拒绝无效快照', async () => {
  const { api, calls } = nativeClient(), selected = { ...config(api), snapshot: '00000003-00000007-1' };
  await api.query(selected, 'SELECT 1;'); await api.dump(selected);
  const read = calls.find(call => call.input.includes('SELECT 1;'));
  assert.match(read.input, /BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY/u);
  assert.match(read.input, /SET TRANSACTION SNAPSHOT '00000003-00000007-1'/u);
  const exported = calls.find(call => call.command === 'pg_dump' && !call.args.includes('--version'));
  assert.ok(exported.args.includes('--snapshot=00000003-00000007-1'));
  await assert.rejects(api.query({ ...selected, snapshot: "invalid'; COMMIT;" }, 'SELECT 1;'), /snapshot_invalid/u);
});

test('表锁连接在成功与工作失败后均关闭，锁丢失不换连接重做', async () => {
  for (const fail of [false, true]) {
    const { api, locks } = nativeClient();
    const work = api.withReadLock(config(api), ['Tenant'], async selected => {
      assert.equal(selected.snapshot, '00000003-00000007-1');
      if (fail) throw Error('unit-work-failed'); return 'completed';
    });
    if (fail) await assert.rejects(work, /unit-work-failed/u); else assert.equal(await work, 'completed');
    assert.equal(locks.length, 1); assert.equal(locks[0].closed, true);
    assert.match(locks[0].input, /LOCK TABLE "Tenant" IN SHARE MODE/u);
    assert.equal(locks[0].ended, 'ROLLBACK;\n');
  }
  const unavailable = nativeClient({ lockUnavailable: true });
  await assert.rejects(unavailable.api.withReadLock(config(unavailable.api), ['Tenant'], async () => assert.fail('不可派发')), /read_lock_unavailable/u);
  assert.equal(unavailable.locks.length, 1);
});

test('空目标判定包含无表但残留枚举的部分恢复，数据指纹保留行数变化', async () => {
  const empty = nativeClient({ tables: [] }); await empty.api.requireEmpty(config(empty.api));
  const leftover = nativeClient({ tables: [], extraObjects: 1 });
  await assert.rejects(leftover.api.requireEmpty(config(leftover.api)), /restore_target_not_empty/u);
  const a = nativeClient({ rows: ['{"id": "one"}'] });
  const b = nativeClient({ rows: ['{"id": "one"}', '{"id": "one"}'] });
  assert.notEqual(await a.api.dataFingerprint(config(a.api)), await b.api.dataFingerprint(config(b.api)));
});

test('恢复隔离使用 UTC、当前原表和原字段，缺配不补成功', () => {
  const { api } = nativeClient();
  assert.throws(() => api.restoreIsolationPlan([]), /restore_sessions_missing/u);
  assert.throws(() => api.restoreIsolationPlan(['auth_sessions', 'federation_providers']), /restore_federation_incomplete/u);
  const plan = api.restoreIsolationPlan(['auth_sessions', 'automation_tenants', 'federation_providers', 'federation_flows', 'webhook_connections']);
  assert.match(plan.sql, /"revokedAt"=COALESCE/u); assert.match(plan.sql, /CURRENT_TIMESTAMP\(3\) AT TIME ZONE 'UTC'/u);
  assert.match(plan.sql, /"paused"=TRUE/u); assert.match(plan.sql, /"enabled"=FALSE/u);
  assert.equal(plan.state.sessions, 'revoked'); assert.equal(plan.state.webhooks, 'connections_disabled');
});

test('加密备份只接受 PG 17 原生身份，认证失败不释放 SQL', () => {
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'scripts/ops/platform-backup.cjs'), 'utf8'), {
    module, exports: module.exports, Buffer, URL, performance, process,
    require: name => name === './platform-doctor-runtime.cjs' ? { readInstallation: () => assert.fail('离线密封测试不读安装') }
      : name === './restore-core.cjs' ? {} : name.startsWith('./') ? require(path.join(ROOT, 'scripts/ops', name)) : require(name)
  }, { filename: 'platform-backup.cjs' });
  const api = module.exports, sql = Buffer.from(dumpText), secret = Buffer.alloc(32, 7);
  const payload = { format: 'zelo-consistent-backup-1', engine: 'postgresql', serverMajor: 17, sourceSchema: 'public', source: { profile: 'platform-only' },
    files: [], tables: ['Tenant'], dataSha256: 'a'.repeat(64), migrationsSha256: 'b'.repeat(64),
    pointInTime: '2026-12-19T00:00:00.000Z', expiresAt: '2026-12-20T00:00:00.000Z', maintenanceReference: 'unit-test',
    dispatch: 'stopped_by_maintainer', consistency: 'postgres_snapshot_and_stable_files',
    sql: sql.toString('base64'), sqlSha256: createHash('sha256').update(sql).digest('hex') };
  const sealed = api.seal(payload, secret); assert.equal(api.unseal(sealed, secret).engine, 'postgresql');
  assert.throws(() => api.unseal(api.seal({ ...payload, serverMajor: 16 }, secret), secret), /backup_payload/u);
  const damaged = Buffer.from(sealed); damaged[damaged.length - 1] ^= 1;
  assert.throws(() => api.unseal(damaged, secret));
});

function runtimeClient(fail = false) {
  const calls = [], module = { exports: {} };
  const childProcess = { spawnSync(program, args, options = {}) {
    const record = { program: path.basename(program), args, options }; calls.push(record);
    if (args.includes('--version')) return { status: 0, stdout: record.program + ' (PostgreSQL) 17.12\n' };
    if (String(options.input).includes('SHOW server_version_num')) return { status: 0, stdout: '170012\n' };
    if (String(options.input).includes('SELECT current_schema();')) return { status: 0, stdout: 'public\n' };
    return fail ? { status: 1, stderr: 'synthetic-private-db-output' } : { status: 0, stdout: '1\n' };
  } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'scripts/ops/runtime.cjs'), 'utf8'), {
    module, exports: module.exports, Buffer, URL, console, __dirname: path.join(ROOT, 'scripts/ops'),
    process: { env: { POSTGRES_BIN_DIR: '/unit/pg17' }, platform: 'linux', cwd: () => ROOT },
    require: name => name === 'node:child_process' ? childProcess : name.startsWith('.') ? require(path.join(ROOT, 'scripts/ops', name)) : require(name)
  }, { filename: 'runtime.cjs' });
  return { api: module.exports, calls };
}

test('运维运行器固定端点、隔离管理身份且口令仅经子进程环境传入', () => {
  const { api, calls } = runtimeClient(), target = { host: '127.0.0.1', port: 5432, database: 'zelo_e2e', user: 'unit', password: 'synthetic-password' };
  assert.equal(api.sql(target, 'SELECT 1;'), '1');
  assert.ok(calls.every(call => !call.args.join(' ').includes(target.password)));
  assert.ok(calls.some(call => call.options.env?.PGPASSWORD === target.password));
  assert.throws(() => api.runPostgres('psql', target, ['--dbname=postgres']), /不得覆盖/u);
  assert.throws(() => api.requireAdminTarget(target, undefined, {}), /独立管理凭据/u);
  assert.throws(() => api.requireAdminTarget(target, undefined, { OPS_ADMIN_USER: target.user, OPS_ADMIN_PASSWORD: 'synthetic-admin' }), /独立管理凭据/u);
});

test('运维运行器的 SQL 失败不输出底层数据库正文', () => {
  const { api } = runtimeClient(true), target = { host: '127.0.0.1', port: 5432, database: 'zelo_e2e', user: 'unit', password: 'synthetic-password' };
  assert.throws(() => api.sql(target, 'SELECT 1;'), error => {
    assert.equal(error.name, 'OpsTargetError');
    assert.match(error.message, /SQL 执行失败/u);
    assert.equal(error.message.includes('synthetic-private-db-output'), false);
    assert.equal(error.message.includes(target.password), false); return true;
  });
});

test('诊断原生 PG 上下文核精确库/schema、主版本及 schema 读取权', () => {
  const api = require(path.join(ROOT, 'scripts/ops/platform-doctor-runtime.cjs'));
  const url = api.postgresDatabaseUrl('postgres://unit:p@127.0.0.1/zelo_platform_e2e');
  assert.equal(url.protocol, 'postgresql:');
  const row = { database: 'zelo_platform_e2e', schema: 'public', schemaUsage: true, serverVersion: 170012 };
  assert.equal(api.assertPostgresDatabaseContext([row], url).majorVersion, 17);
  assert.throws(() => api.assertPostgresDatabaseContext([{ ...row, serverVersion: 160012 }], url), /postgres_version/u);
  assert.throws(() => api.assertPostgresDatabaseContext([{ ...row, schemaUsage: false }], url), /postgres_schema_permission/u);
  assert.throws(() => api.assertPostgresDatabaseContext([{ ...row, database: 'other' }], url), /postgres_context/u);
});

// 显式选择本地 PG 17 才创建合成临时库；普通运维单测始终离线。
if (process.env.ZELO_OPS_PG_SMOKE === '1') test('PG 17 原生快照、dump、独立恢复与访问隔离实库冒烟', async t => {
  const { execFileSync } = require('node:child_process');
  const { randomBytes, randomUUID } = require('node:crypto');
  const user = process.env.ZELO_OPS_PG_USER || require('node:os').userInfo().username;
  const directory = process.env.POSTGRES_BIN_DIR || '/Applications/Postgres.app/Contents/Versions/17/bin';
  assert.ok(path.isAbsolute(directory));
  const psql = path.join(directory, 'psql'), stem = 'zelo_pg_pm_ops_e2e_' + randomBytes(6).toString('hex');
  const environment = { PATH: process.env.PATH, LANG: 'C', PGCLIENTENCODING: 'UTF8', PGPASSWORD: '',
    PGPASSFILE: '/nonexistent-zelo-pg-test-pass', PGSERVICEFILE: '/nonexistent-zelo-pg-test-service', PGCONNECT_TIMEOUT: '5',
    PGOPTIONS: '-c timezone=UTC -c standard_conforming_strings=on' };
  const administrative = sql => execFileSync(psql, ['--no-psqlrc', '--no-password', '--quiet', '--tuples-only', '--no-align',
    '--set=ON_ERROR_STOP=1', '--host=127.0.0.1', '--port=5432', '--username=' + user, '--dbname=postgres'],
  { env: environment, input: sql, timeout: 15000, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
  const exists = database => administrative("SELECT count(*) FROM pg_catalog.pg_database WHERE datname='" + database + "';");
  const readDatabase = database => {
    const value = administrative("SELECT json_build_object('oid',oid::text,'owner',pg_get_userbyid(datdba),"
      + "'marker',shobj_description(oid,'pg_database'))::text FROM pg_catalog.pg_database WHERE datname='" + database + "';");
    return value ? JSON.parse(value) : null;
  };
  const ownDatabase = (record, row) => row?.owner === user && row.marker === record.marker;
  const native = require(path.join(ROOT, 'scripts/ops/platform-backup-postgres.cjs'));
  const restoration = require(path.join(ROOT, 'scripts/ops/restore-core.cjs'));
  for (const schema of ['public', 'core_ops_verify']) {
  const suffix = schema === 'public' ? '_base' : '_scoped';
  const sourceDatabase = stem + suffix + '_source', targetDatabase = stem + suffix + '_restore', attempted = [];
  try {
    assert.match(administrative("SHOW server_version_num;"), /^17[0-9]{4}$/u);
    for (const database of [sourceDatabase, targetDatabase]) {
      assert.match(database, /^zelo_pg_pm_ops_e2e_[a-f0-9]{12}_(?:base|scoped)_(?:source|restore)$/u);
      assert.ok(Buffer.byteLength(database) <= 63); assert.equal(exists(database), '0');
      const record = { database, marker: 'ops-platform-backup:' + randomUUID(), claimed: false }; attempted.push(record);
      let failure;
      try {
        // ON_ERROR_STOP stops a duplicate CREATE before COMMENT. A missing reply
        // is observed by this same key and marker, never retried or assumed owned.
        administrative('CREATE DATABASE "' + database + '" TEMPLATE template0 ENCODING \'UTF8\';\n'
          + 'COMMENT ON DATABASE "' + database + '" IS \'' + record.marker + '\';');
      } catch (error) { failure = error; }
      const observed = readDatabase(database); record.claimed = ownDatabase(record, observed);
      if (failure || !record.claimed) throw Error('PG smoke CREATE 未确认：' + database);
    }
    const url = database => 'postgresql://' + encodeURIComponent(user) + '@127.0.0.1:5432/' + database + '?schema=' + schema;
    const source = native.configuration(url(sourceDatabase)), target = native.configuration(url(targetDatabase));
    if (schema !== 'public') {
      for (const selected of [source, target]) await native.run({ ...selected, schema: 'public' }, 'psql', [], 'CREATE SCHEMA \"' + schema + '\";');
    }
    await native.run(source, 'psql', ['--single-transaction'], [
      'CREATE TYPE "UnitState" AS ENUM (\'ready\',\'done\');',
      'CREATE SEQUENCE "UnitSequence";',
      'CREATE TABLE "Tenant" ("id" TEXT PRIMARY KEY,"state" "UnitState","payload" JSONB,"createdAt" TIMESTAMP(3));',
      'CREATE TABLE "auth_sessions" ("id" TEXT PRIMARY KEY,"revokedAt" TIMESTAMP(3));',
      'CREATE TABLE "automation_tenants" ("id" TEXT PRIMARY KEY,"paused" BOOLEAN);',
      'CREATE TABLE "_prisma_migrations" ("id" TEXT PRIMARY KEY,"migration_name" TEXT,"checksum" TEXT,"finished_at" TIMESTAMP(3),"rolled_back_at" TIMESTAMP(3),"applied_steps_count" INTEGER,"logs" TEXT,"started_at" TIMESTAMP(3));',
      'INSERT INTO "Tenant" VALUES (\'one\',\'ready\',\'{"text":"中文 CREATE DATABASE inert;","nullable":null,"amount":12.340}\'::jsonb,\'2026-12-19 00:00:00\');',
      'INSERT INTO "auth_sessions" VALUES (\'synthetic-session\',NULL);',
      'INSERT INTO "automation_tenants" VALUES (\'unit\',FALSE);',
      'INSERT INTO "_prisma_migrations" VALUES (\'unit\',\'initial_pg\',\'synthetic-checksum\',\'2026-12-19 00:00:00\',NULL,1,NULL,\'2026-12-19 00:00:00\');',
      'SELECT pg_catalog.setval(\'"UnitSequence"\',42,TRUE);'
    ].join('\n'));
    const tables = await native.inventory(source);
    const original = await native.withReadLock(source, tables, async selected => ({
      data: await native.dataFingerprint(selected), migrations: await native.migrationFingerprint(selected), sql: await native.dump(selected)
    }));
    await native.requireEmpty(target);
    const sql = restoration.rewriteBackupForTarget(restoration.assertPostgresDump(original.sql), sourceDatabase, targetDatabase);
    await native.restoreDump(target, sql);
    assert.equal(await native.dataFingerprint(target), original.data);
    assert.equal(await native.migrationFingerprint(target), original.migrations);
    const isolation = await native.isolateRestoredAccess(target, tables);
    assert.equal(isolation.sessions, 'revoked'); assert.equal(isolation.automation, 'paused');
    assert.equal(await native.query(target, 'SELECT COUNT(*) FROM "auth_sessions" WHERE "revokedAt" IS NULL;'), '0');
    assert.equal(await native.migrationFingerprint(target), original.migrations);
    await assert.rejects(native.requireEmpty(target), /restore_target_not_empty/u);
    assert.equal(await native.query(source, 'SELECT COUNT(*) FROM "auth_sessions" WHERE "revokedAt" IS NULL;'), '1');
    assert.equal(await native.dataFingerprint(source), original.data);
    t.diagnostic(JSON.stringify({ schema, sourceDatabase, targetDatabase, tables: tables.length,
      dataSha256: original.data, migrationsSha256: original.migrations,
      restoredDataMatched: true, isolationOnlyOnTarget: true, nonemptyTargetRejected: true }));
  } finally {
    const failures = [];
    for (const record of attempted.reverse()) {
      const database = record.database;
      try {
        const before = readDatabase(database);
        if (ownDatabase(record, before)) record.claimed = true;
        if (record.claimed && before) {
          assert.ok(ownDatabase(record, before), '原临时库身份已变化，不能删除：' + database);
          administrative('DROP DATABASE "' + database + '";');
        }
      } catch { failures.push(Error('临时库 DROP 未确认：' + database)); }
      // DROP 失败也必须独立复查；无原 marker 的库只观察，不凭 OS 账号删除。
      try {
        const remaining = exists(database); assert.equal(remaining, '0', '原临时库仍存在：' + database);
        t.diagnostic(JSON.stringify({ database, originalMarker: record.marker, claimed: record.claimed, cleanupCount: remaining }));
      } catch { failures.push(Error('临时库清理复查未确认：' + database)); }
    }
    if (failures.length) throw new AggregateError(failures, 'PG 17 临时库清理受阻');
  }
  }
});
