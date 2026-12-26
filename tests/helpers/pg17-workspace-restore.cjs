'use strict';
/** 仅核对当前源码的 PG17 迁移、初始化数据、合成在途样本与独占新库恢复。没有生产输入、外发或原库覆盖入口。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomBytes } = require('node:crypto');
const { startTestPostgres } = require('../fixtures/isolated-pg17.cjs');
const postgres = require('../../scripts/ops/platform-backup-postgres.cjs');
const { assertPostgresDump, rewriteBackupForTarget } = require('../../scripts/ops/restore-core.cjs');
const root = path.resolve(__dirname, '../..');
const prepared = path.join(root, 'apps/rental-api/prisma-development');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

function ledger(pg, db) {
  const rows = pg.sql(db, 'SELECT migration_name,checksum,finished_at IS NOT NULL AND rolled_back_at IS NULL FROM _prisma_migrations ORDER BY migration_name COLLATE "C"');
  return rows.split('\n');
}

function fingerprint(pg, db) {
  // 隔离环境无其他写入者。每表按整行排序再汇总，不向测试输出写入账号、口令摘要或原始数据。
  const tables = pg.sql(db, "SELECT format('%I', tablename) FROM pg_tables WHERE schemaname='public' ORDER BY tablename COLLATE \"C\"").split('\n');
  const all = tables.map(table => 'SELECT count(*),encode(sha256(convert_to(coalesce(string_agg(row_to_json(t)::text,chr(10) ORDER BY row_to_json(t)::text COLLATE "C"),\'\'),\'UTF8\')),\'hex\') FROM public.' + table + ' AS t;');
  return { tables, rows: pg.sql(db, all.join('\n')).split('\n') };
}

async function verifyRecoveredHost(database, password, temp, rentalDirectory) {
  const { once } = require('node:events');
  const reservation = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = String(reservation.address().port);
  await new Promise(resolve => reservation.close(resolve));
  const lock = path.join(rentalDirectory || prepared, 'core.deployment.lock.json');
  const env = { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, NODE_ENV: 'development',
    AUTH_TOKEN_SECRET: randomBytes(32).toString('hex'), INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
    DATABASE_URL: database, DATABASE_CONNECT_ON_START: 'true', RENTAL_DUE_JOBS_DISABLED: 'true', FILE_UPLOAD_CLEANUP_DISABLED: 'true',
    API_PORT: port, API_HOST: '127.0.0.1', CORE_DEPLOYMENT_LOCK: lock, RENTAL_DEPLOYMENT_LOCK: lock, RENTAL_AI_MODE: 'disabled',
    ...(!rentalDirectory && { ZELO_SOURCE_DEVELOPMENT: '1', CRM_PROCESS_ENV: '1' }) };
  const entry = rentalDirectory ? 'apps/rental-api/dist/main.js' : 'apps/crm-api/dist-collaboration/rental-collaboration-main.js';
  const child = require('node:child_process').spawn(process.execPath, [entry],
    { cwd: root, env, stdio: 'ignore' });
  const exited = once(child, 'exit');
  try {
    await require('./workspace-host-smoke.cjs')({ pid: child.pid, port, password, database, rentalDirectory });
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    const deadline = setTimeout(() => child.kill('SIGKILL'), 10000);
    try { await exited; } finally { clearTimeout(deadline); }
  }
}

// 用实库 catalog 复核所有已经应用的增量。旧迁移原件仍由 pg-v14-cross-boundary-ledger 独立核对。
function crossReferences(pg, db, platformTables) {
  const rows = pg.sql(db, `SELECT format('%I', a.relname),format('%I', b.relname)
    FROM pg_constraint fk JOIN pg_class a ON a.oid = fk.conrelid JOIN pg_class b ON b.oid = fk.confrelid
    WHERE fk.contype = 'f' AND a.relnamespace = 'public'::regnamespace ORDER BY fk.conname`);
  const counts = { toPlatform: 0, fromPlatform: 0 };
  for (const row of rows.split('\n').filter(Boolean)) {
    const [source, target] = row.split('|');
    if (platformTables.has(source) !== platformTables.has(target)) {
      counts[platformTables.has(source) ? 'fromPlatform' : 'toPlatform']++;
    }
  }
  return counts;
}

async function exercise(pg, profile, directory, migrations, platformTables, { upgrade, images } = {}) {
  const db = 'rcp_' + profile, target = db + '_restore';
  const password = 'Rcp9-' + randomBytes(18).toString('hex');
  const env = database => ({ PATH: process.env.PATH, HOME: pg.dir, TMPDIR: pg.dir, DATABASE_URL: pg.url(database),
    PRISMA_HIDE_UPDATE_MESSAGE: 'true', SEED_PLATFORM_PASSWORD: password });
  const node = (database, args) => require('node:child_process').execFileSync(process.execPath, args,
    { cwd: directory, env: env(database), stdio: ['ignore', 'pipe', 'pipe'], timeout: 90000 });
  const migrate = (database, action) => node(database, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', action, '--schema', 'schema.prisma']);
  const apply = (name, bytes) => {
    const destination = path.join(directory, 'migrations', name);
    fs.mkdirSync(destination);
    fs.writeFileSync(path.join(destination, 'migration.sql'), bytes);
  };
  const expected = () => [...migrations].map(([name, bytes]) => name + '|' + digest(bytes) + '|t').sort();
  fs.mkdirSync(path.join(directory, 'migrations'), { recursive: true });
  fs.copyFileSync(path.join(prepared, 'migrations/migration_lock.toml'), path.join(directory, 'migrations/migration_lock.toml'));
  fs.writeFileSync(path.join(directory, 'schema.prisma'), 'datasource db {\n provider = "postgresql"\n url = env("DATABASE_URL")\n}\n');
  for (const [name, bytes] of migrations) apply(name, bytes);
  pg.sql('postgres', 'CREATE DATABASE ' + db);
  migrate(db, 'deploy');
  assert.deepEqual(ledger(pg, db), expected());
  node(db, [path.join(root, 'apps/platform-api/dist/initialize.js')]);
  const users = pg.sql(db, 'SELECT count(*) FROM "User"');
  assert.ok(Number(users) > 0);
  if (platformTables) await require('../fixtures/rental-in-flight.cjs')(pg, db, true);
  if (upgrade) {
    // 只证明现有增量在基线数据上可前进，不把它当作旧发行版应用的升级。
    const before = ledger(pg, db);
    for (const [name, bytes] of upgrade) { apply(name, bytes); migrations.set(name, bytes); }
    migrate(db, 'deploy');
    assert.deepEqual(ledger(pg, db), expected());
    assert.equal(ledger(pg, db).length, before.length + upgrade.size);
    assert.equal(pg.sql(db, 'SELECT count(*) FROM "User"'), users);
  }
  const original = fingerprint(pg, db);
  const links = platformTables && crossReferences(pg, db, platformTables);
  if (links) assert.ok(links.toPlatform <= 107 && links.fromPlatform <= 3, '新增平台跨域外键');
  // 选用测试集群创建时的套接字，不读取外部连接串。只调用产品备份的数据库层。
  const config = database => ({ host: pg.dir, port: pg.port, user: pg.user, database, schema: 'public', sslmode: 'disable' });
  const source = config(db), destination = config(target);
  const tables = await postgres.inventory(source);
  const start = Date.now();
  const backup = await postgres.withReadLock(source, tables, async locked => ({
    bytes: await postgres.dump(locked), migrations: await postgres.migrationFingerprint(locked)
  }));
  const dumped = Date.now();
  pg.sql('postgres', 'CREATE DATABASE ' + target + ' TEMPLATE template0');
  const sql = rewriteBackupForTarget(assertPostgresDump(backup.bytes), db, target);
  await postgres.restoreDump(destination, sql);
  const restored = Date.now();
  assert.deepEqual(ledger(pg, target), expected());
  assert.deepEqual(fingerprint(pg, target), original);
  if (links) assert.deepEqual(crossReferences(pg, target, platformTables), links);
  assert.equal(await postgres.migrationFingerprint(destination), backup.migrations);
  await assert.rejects(postgres.requireEmpty(destination), /restore_target_not_empty/);
  const isolated = await postgres.isolateRestoredAccess(destination, tables);
  assert.equal(isolated.sessions, 'revoked');
  migrate(target, 'status');
  if (profile === 'rental') {
    const { files } = require('./rental-workspace-deployment.cjs')();
    for (const [name, bytes] of files) {
      const file = path.join(directory, name);
      if (name === 'core.deployment.lock.json') fs.writeFileSync(file, bytes, { flag: 'wx' });
      else if (name !== 'schema.prisma') assert.ok(bytes.equals(fs.readFileSync(file)), name);
    }
    // 镜像和源码宿主先后使用同一恢复副本，首登校验不消费后续的改密步骤。
    if (images) await images({ pg, target, password, lock: files.get('core.deployment.lock.json') });
    await verifyRecoveredHost(pg.url(target), password, pg.dir, directory);
  }
  if (profile === 'l1') await verifyRecoveredHost(pg.url(target), password, pg.dir);
  if (platformTables) await require('../fixtures/rental-in-flight.cjs')(pg, target);
  assert.deepEqual(fingerprint(pg, db), original);
  console.log(JSON.stringify({ profile, tables: original.tables.length, migrations: migrations.size, dumpMs: dumped - start,
    restoreMs: restored - dumped, bytes: backup.bytes.length, changedTables: 0, links }));
  return new Set(original.tables);
}

module.exports = async function verifyRestore(images) {
  const lock = require(path.join(prepared, 'core.deployment.lock.json'));
  assert.deepEqual(lock.cores.map(pin => pin.manifest.id).sort(), ['crm', 'multimodal', 'rental']);
  const files = fs.readdirSync(path.join(prepared, 'migrations'), { withFileTypes: true }).filter(entry => entry.isDirectory());
  const all = new Map(files.map(({ name }) => [name, fs.readFileSync(path.join(prepared, 'migrations', name, 'migration.sql'))]));
  assert.deepEqual([...all.values()].map(digest).sort(), [lock.platform.data, ...lock.cores.map(pin => pin.manifest.data)]
    .flatMap(contract => contract.migrations.map(item => item.sha256)).sort());
  const select = predicate => new Map([...all].filter(([name]) => predicate(name)));
  const increment = select(name => name === 'core.multimodal.multimodal.postgres.v2.business');
  assert.equal(increment.size, 1);
  const pg = startTestPostgres();
  try {
    const platformTables = await exercise(pg, 'platform', path.join(pg.dir, 'platform'), select(name => !name.startsWith('core.')));
    await exercise(pg, 'rental', path.join(pg.dir, 'rental'), select(name => !name.startsWith('core.') || name.startsWith('core.rental.')), platformTables, { images });
    await exercise(pg, 'l1', path.join(pg.dir, 'l1'), select(name => !increment.has(name)), platformTables, { upgrade: increment });
  } finally { pg.close(); }
};
