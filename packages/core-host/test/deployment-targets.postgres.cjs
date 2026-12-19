'use strict';
/** 显式 PG 17 分目标实证：真实 DDL/pg_catalog 与原 Prisma 账格式夹具。
 * 只创建 zelo_pg_pm_* 独占测试库；不生成 Client、不执行业务或读取环境文件。
 * 不冒充 Prisma CLI 已执行迁移或某个业务 Core 已完成 L2/L3 就绪验收。
 * 产物仅 output/.tmp/pg10-deployment-<pid>，成功/失败均 finally DROP 和删除。
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { root, hash, compileApis, makeFixture, dataPlans } = require('../../core-contracts/test/deployment-target-fixtures.cjs');
const temporary = path.join(root, `output/.tmp/pg10-deployment-${process.pid}`);
const databaseNames = { platform: `zelo_pg_pm_deployment_platform_${process.pid}`,
  'core:blue': `zelo_pg_pm_deployment_blue_${process.pid}` };
const defaultMacPsql = '/Applications/Postgres.app/Contents/Versions/17/bin/psql';
const ownedDatabases = [], psql = process.env.ZELO_PG_TEST_PSQL ?? (fs.existsSync(defaultMacPsql) ? defaultMacPsql : 'psql');
const role = process.env.ZELO_PG_TEST_USER ?? process.env.PGUSER ?? process.env.USER ?? 'postgres';
const pgHost = process.env.ZELO_PG_TEST_HOST ?? '127.0.0.1';
const pgPort = process.env.ZELO_PG_TEST_PORT ?? '5432';
const quote = value => "'" + value.replaceAll("'", "''") + "'";
const identifier = value => {
  assert.match(value, /^[a-z][a-z0-9_]{0,62}$/u); return '"' + value + '"';
};
const environment = { ...process.env, PGPASSWORD: process.env.ZELO_PG_TEST_PASSWORD ?? '', PGPASSFILE: '/dev/null', PGSERVICEFILE: '/dev/null',
  PGHOST: pgHost, PGPORT: pgPort, PGUSER: role,
  PGOPTIONS: '', PGSSLMODE: 'disable', PGCONNECT_TIMEOUT: '2' };
delete environment.PGSERVICE;
function execute(database, sql) {
  return execFileSync(psql, ['-X', '-w', '-h', pgHost, '-p', pgPort, '-U', role, '-d', database,
    '-v', 'ON_ERROR_STOP=1', '-q', '-A', '-t'], { input: sql, encoding: 'utf8', env: environment,
    timeout: 15_000, maxBuffer: 4 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'] }).trim();
}
function plainAncestors(directory) {
  for (let current = directory; ; current = path.dirname(current)) {
    if (fs.existsSync(current)) assert(fs.lstatSync(current).isDirectory() && !fs.lstatSync(current).isSymbolicLink(), current);
    if (path.dirname(current) === current) break;
  }
}
function reader(database, trace) {
  return { async $queryRaw(query) {
    assert.equal(query.values.length, 0, '本实证只运输原常量查询，不实现任意 SQL 参数执行器');
    const source = query.sql.trim().replace(/;$/u, '');
    if (source.includes('FROM _prisma_migrations')) trace.ledger++;
    else trace.physical++;
    const output = execute(database, `SELECT COALESCE(json_agg(row_to_json(q)), '[]'::json) FROM (${source}) q;`);
    return JSON.parse(output).map(row => {
      for (const field of ['finishedAt', 'rolledBackAt']) if (typeof row[field] === 'string') row[field] = new Date(row[field]);
      return row;
    });
  } };
}

async function run() {
  const apis = compileApis(true), fixture = makeFixture(apis), targets = new Map([['blue', 'core:blue'], ['green', 'platform']]);
  const bundles = apis.deployment.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: targets });
  const traces = new Map([...bundles.keys()].map(target => [target, { ledger: 0, physical: 0 }]));
  let identity, result, failure;
  try {
    const version = execute('postgres', "SELECT current_setting('server_version');"); assert.match(version, /^17\./u);
    assert(!fs.existsSync(temporary), '不能接管已有部署临时目录'); plainAncestors(path.dirname(temporary));
    fs.mkdirSync(temporary, { recursive: true }); identity = fs.lstatSync(temporary);
    for (const [target, bundle] of bundles) {
      const database = databaseNames[target]; assert.match(database, /^zelo_pg_pm_/u);
      assert.equal(execute('postgres', `SELECT COUNT(*) FROM pg_catalog.pg_database WHERE datname = ${quote(database)};`), '0', '不能删除已有测试库或未知数据');
      ownedDatabases.push(database); execute('postgres', `CREATE DATABASE ${identifier(database)} TEMPLATE template0;`);
      const directory = path.join(temporary, target.replace(':', '-'));
      apis.deployment.writeCoreMigrationDeployment(directory, bundle.files);
      let sql = 'BEGIN; CREATE TABLE "_prisma_migrations" ("id" VARCHAR(36) PRIMARY KEY, "checksum" VARCHAR(64) NOT NULL, '
        + '"finished_at" TIMESTAMPTZ, "migration_name" VARCHAR(255) NOT NULL, "logs" TEXT, "rolled_back_at" TIMESTAMPTZ, '
        + '"started_at" TIMESTAMPTZ NOT NULL, "applied_steps_count" INTEGER NOT NULL DEFAULT 1);\n';
      bundle.migrations.forEach((migration, index) => {
        const file = `migrations/${migration.migrationName}/migration.sql`;
        const original = bundle.files.get(file); assert.equal(hash(original), migration.sha256);
        assert.deepEqual(fs.readFileSync(path.join(directory, file)), Buffer.from(original));
        sql += Buffer.from(original).toString('utf8') + '\n';
        sql += 'INSERT INTO "_prisma_migrations" ("id", "checksum", "migration_name", "started_at", "finished_at") VALUES ('
          + [quote(`fixture-${index + 1}`), quote(migration.sha256), quote(migration.migrationName),
            `CURRENT_TIMESTAMP + INTERVAL '${index} milliseconds'`, `CURRENT_TIMESTAMP + INTERVAL '${index + 1} milliseconds'`].join(', ') + ');\n';
      });
      execute(database, sql + 'COMMIT;');
    }
    const databases = new Map([...bundles.keys()].map(target => [target, reader(databaseNames[target], traces.get(target))]));
    const ownTables = new Map([['platform', ['platform_rows']], ['core:blue', ['core_blue_rows']],
      ['core:green', ['core_green_rows']], ['platform-capability:ai-native', ['ai_rows']]]);
    const physicalHashes = {};
    const plans = dataPlans(apis, fixture, targets, (owner, target, data) => async database => {
      const columns = await database.$queryRaw(apis.sql`SELECT c.relname AS "tableName", a.attname AS "columnName",
        pg_catalog.format_type(a.atttypid, a.atttypmod) AS "type", a.attnotnull AS "notNull"
        FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
        JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
        WHERE n.nspname = current_schema() AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
        ORDER BY c.relname, a.attnum`);
      const constraints = await database.$queryRaw(apis.sql`SELECT c.relname AS "tableName", co.contype AS "kind",
        pg_catalog.pg_get_constraintdef(co.oid, TRUE) AS "definition"
        FROM pg_catalog.pg_constraint co JOIN pg_catalog.pg_class c ON c.oid = co.conrelid
        JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema()
        ORDER BY c.relname, co.contype, co.conname`);
      const tables = ownTables.get(owner), selectedColumns = columns.filter(row => tables.includes(row.tableName));
      const selectedConstraints = constraints.filter(row => tables.includes(row.tableName));
      const expectedColumns = tables.flatMap(tableName => [{ tableName, columnName: 'id', type: 'integer', notNull: true },
        ...(tableName === 'ai_rows' ? [{ tableName, columnName: 'platform_id', type: 'integer', notNull: true }] : [])]);
      const expectedConstraints = tables.flatMap(tableName => [
        ...(tableName === 'ai_rows' ? [{ tableName, kind: 'f', definition: 'FOREIGN KEY (platform_id) REFERENCES platform_rows(id)' }] : []),
        { tableName, kind: 'p', definition: 'PRIMARY KEY (id)' }]);
      assert.deepEqual(selectedColumns, expectedColumns); assert.deepEqual(selectedConstraints, expectedConstraints);
      const observedAt = (await database.$queryRaw(apis.sql`SELECT CURRENT_TIMESTAMP AS "observedAt"`))[0].observedAt;
      const sha256 = hash(JSON.stringify({ columns: selectedColumns, constraints: selectedConstraints })); physicalHashes[owner] = sha256;
      return { version: data.version, observedAt: new Date(observedAt).toISOString(), sha256 };
    });
    const physicalFailures = [];
    for (const plan of [plans.platform, ...plans.cores, ...(plans.dataCapabilities ?? [])]) {
      const readPhysical = plan.readPhysical;
      plan.readPhysical = async database => {
        try { return await readPhysical(database); }
        catch (error) { physicalFailures.push(error); throw error; }
      };
    }
    const source = apis.observation.createPostgresCoreDeploymentObservationByTarget({ lock: fixture.lock,
      coreTargets: targets, databases, ...plans });
    const ready = await source.read();
    if (physicalFailures.length) throw new AggregateError(physicalFailures, "真实 pg_catalog 结构核验未通过");
    assert.deepEqual(ready.cores.map(core => core.coreId), ['blue', 'green']);
    assert(ready.cores.every(core => core.execution.state === 'ready'));
    assert.equal(ready.dataCapabilities[0].execution.state, 'ready');
    assert.equal(traces.get('platform').ledger, 1); assert.equal(traces.get('core:blue').ledger, 1);
    const tableNames = {};
    for (const [target, database] of Object.entries(databaseNames)) tableNames[target] = JSON.parse(execute(database,
      "SELECT COALESCE(json_agg(c.relname ORDER BY c.relname), '[]'::json) FROM pg_catalog.pg_class c "
      + "JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = current_schema() AND c.relkind = 'r';"));
    assert.deepEqual(tableNames['core:blue'], ['_prisma_migrations', 'core_blue_rows']);
    assert.deepEqual(tableNames.platform, ['_prisma_migrations', 'ai_rows', 'core_green_rows', 'platform_rows']);
    execute(databaseNames['core:blue'], 'INSERT INTO "_prisma_migrations" ("id", "checksum", "migration_name", "started_at", "finished_at") VALUES ('
      + [quote('unknown-fixture'), quote('d'.repeat(64)), quote('core.ghost.future.001'), 'CURRENT_TIMESTAMP', 'CURRENT_TIMESTAMP'].join(', ') + ');');
    assert.deepEqual((await source.read()).cores.map(core => core.coreId), ['green'], '陌生迁移不能被略过');
    execute('postgres', `DROP DATABASE ${identifier(databaseNames['core:blue'])};`);
    const unavailable = await source.read();
    assert.deepEqual(unavailable.cores.map(core => core.coreId), ['green']);
    assert.equal(unavailable.platform.execution.state, 'ready'); assert.equal(unavailable.dataCapabilities[0].execution.state, 'ready');
    result = { postgres: version, targets: [...bundles.keys()], tableNames, physicalHashes,
      states: ['all-ready', 'foreign-migration-isolated', 'missing-core-database-isolated'], diskOutputsRetained: 0 };
  } catch (error) { failure = error; }
  finally {
    const cleanupErrors = [];
    for (const database of ownedDatabases.reverse()) {
      try {
        execute('postgres', `DROP DATABASE IF EXISTS ${identifier(database)};`);
        assert.equal(execute('postgres', `SELECT COUNT(*) FROM pg_catalog.pg_database WHERE datname = ${quote(database)};`), '0');
      } catch (error) { cleanupErrors.push(error); }
    }
    if (identity) try {
      const current = fs.lstatSync(temporary); assert(!current.isSymbolicLink() && current.dev === identity.dev && current.ino === identity.ino);
      fs.rmSync(temporary, { recursive: true }); assert(!fs.existsSync(temporary));
      for (const dir of [path.dirname(temporary), path.dirname(path.dirname(temporary))]) {
        if (dir !== root && fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
      }
    } catch (error) { cleanupErrors.push(error); }
    if (cleanupErrors.length) throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors], 'PG 分目标实证清理未完成');
  }
  if (failure) throw failure;
  console.log(JSON.stringify({ ...result, cleanup: { databases: ownedDatabases.length, temporaryRemoved: true } }));
}

run().catch(error => { console.error(error); process.exitCode = 1; });
