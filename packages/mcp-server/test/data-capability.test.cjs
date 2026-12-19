"use strict";
/** 内存构建及只读元数据/原账替身；不安装包、执行 SQL 或连接数据库。 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { registerHooks } = require('node:module');
const { pathToFileURL, fileURLToPath } = require('node:url');
const { createBuild } = require('../../../scripts/check-rental-package-build.cjs');

const root = path.resolve(__dirname, '../../..');
const base = path.resolve(__dirname, '..');
// 本次候选的原 SQL 字节由同一源码清单及固定摘要核对。

function memoryPackage() {
  // Consume this build's formal public exports, never stale dist from another
  // release. The existing build helper selects MCP's locked TypeScript version.
  const build = createBuild(path.join(root, 'node_modules'), { quiet: true });
  for (const name of ['platform-contracts', 'core-contracts', 'core-host'])
    build.compile(`packages/${name}/tsconfig.json`);
  // 可显式消费已核固定提供方源码；不读取活动工作树或修改公共源码。
  if (process.env.MCP_TEST_POSTGRES_STRUCTURE_COMMIT) {
    const commit = process.env.MCP_TEST_POSTGRES_STRUCTURE_COMMIT;
    assert.match(commit, /^[a-f0-9]{40}$/u);
    const file = 'packages/platform-core-host/src/postgres-structure.ts';
    const source = execFileSync('git', ['show', commit + ':' + file], { cwd: root, encoding: 'utf8' });
    build.virtual.set(path.join(root, file).split(path.sep).join('/'), source);
    console.log('固定 PG 结构提供方：' + commit);
  }
  const observer = path.join(root, 'packages/platform-core-host/tsconfig.mcp-test.json').split(path.sep).join('/');
  build.virtual.set(observer, JSON.stringify({ extends: './tsconfig.json',
    files: ['src/postgres-structure.ts', 'src/postgres-physical.ts'], include: [] }));
  build.compile(observer);
  build.compileMcp();
  const files = new Map();
  for (const [file, content] of build.outputs)
    if (file.startsWith(base.split(path.sep).join('/') + '/dist/'))
      files.set(path.relative(base, file).split(path.sep).join('/'), Buffer.from(content));
  for (const file of ['package.json', 'README.md', 'data-contribution.json', 'prisma/schema.prisma'])
    files.set(file, fs.readFileSync(path.join(base, file)));
  files.set('LICENSE', fs.readFileSync(path.join(root, 'LICENSE')));
  const contribution = JSON.parse(files.get('data-contribution.json'));
  // 同次源码的原字节必须与 data-contribution.json 摘要一致。
  for (const item of contribution.sql)
    files.set(item.file, fs.readFileSync(path.join(base, item.file)));
  return { files, build };
}

function physicalRows(tables) {
  const rows = { tables: [], columns: [], indexes: [], checks: [], foreignKeys: [] };
  for (const table of tables) {
    const tableName = table.name;
    rows.tables.push({ tableName });
    for (const field of table.columns) rows.columns.push({ tableName, ...field, nullable: field.nullable });
    for (const index of table.indexes) index.columns.forEach((columnName, at) => rows.indexes.push({
      tableName, name: index.name, position: at + 1, columnName, isUnique: index.unique
    }));
    for (const check of table.checks) rows.checks.push({ tableName, ...check, validated: true });
    for (const key of table.foreignKeys) key.columns.forEach((columnName, at) => rows.foreignKeys.push({
      tableName, name: key.name, position: at + 1, columnName, targetTable: key.targetTable,
      targetColumn: key.targetColumns[at], sameSchema: true, deleteRule: key.deleteRule, updateRule: key.updateRule
    }));
  }
  return rows;
}

test('MCP 能力包、原结构和原迁移账共同控制准入', async () => {
  const { files, build } = memoryPackage();
  const metadata = JSON.parse(files.get('package.json'));
  // 按包的实际 exports 载入内存构建产物，不覆盖本树现有 dist。
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('@rental-os/mcp-server/')) {
        const key = './' + specifier.slice('@rental-os/mcp-server/'.length);
        const target = metadata.exports[key]?.import;
        if (target) return { url: pathToFileURL(path.join(base, target)).href, shortCircuit: true };
      }
      if (specifier.startsWith('@rental-os/')) {
        const target = build.exported(specifier, true);
        assert(build.outputs.has(target), `missing current public build export: ${specifier}`);
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
      if (specifier.startsWith('.') && context.parentURL?.startsWith('file:')
        && build.outputs.has(fileURLToPath(context.parentURL).split(path.sep).join('/'))) {
        const target = path.resolve(path.dirname(fileURLToPath(context.parentURL)), specifier).split(path.sep).join('/');
        const built = [target, target + '.js', target + '/index.js'].find(file => build.outputs.has(file));
        assert(built, `missing current relative build export: ${specifier}`);
        return { url: pathToFileURL(built).href, shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith('file:')) {
        const name = path.relative(base, fileURLToPath(url)).split(path.sep).join('/');
        if (name.startsWith('dist/') && files.has(name) && name.endsWith('.js'))
          return { format: 'module', source: files.get(name), shortCircuit: true };
        const built = build.outputs.get(fileURLToPath(url).split(path.sep).join('/'));
        if (built !== undefined && url.endsWith('.js'))
          return { format: 'commonjs', source: built, shortCircuit: true };
      }
      return next(url, context);
    }
  });
  const structure = require('@rental-os/platform-core-host/postgres-structure');
  const parse = structure.postgresStructureFromMigrations;
  let expected;
  structure.postgresStructureFromMigrations = (...args) => (expected = parse(...args));
  try {
    const capability = await import('@rental-os/mcp-server/data-capability');
    const { createMcpPostgresDataPlan } = await import('@rental-os/mcp-server/postgres-data');
    const { createCoreMigrationDeployment } = require('@rental-os/core-contracts/deployment');
    const { createPostgresCoreDeploymentObservation } = require('@rental-os/core-host/postgres-deployment');
    const { createCoreDeployedCatalogue } = require('@rental-os/core-host');
    const source = { repository: 'https://example.invalid/candidate', commit: 'a'.repeat(40) };
    const release = capability.createMcpDataRelease({ files, source });
    console.log(`内存候选完整包 SHA-256 ${release.sha256}；${files.size} 文件；来源为测试夹具`);
    assert.equal(release.id, 'mcp');
    assert.equal(release.version, metadata.version);
    assert.equal(release.data.version, '0.2.0');
    assert.deepEqual(release.prerequisites, { platform: { minInclusive: '0.2.0', maxExclusive: '0.3.0' }, cores: [] });
    assert.deepEqual(capability.mcpDataPrerequisites('0.1.6'),
      { platform: { minInclusive: '0.1.9', maxExclusive: '0.1.14' }, cores: [] }, '历史发行范围不能随当前 PG 包扩大');
    assert.deepEqual(release.data.migrations.map(item => item.id), [
      'mcp.0001-oauth', 'mcp.0002-read-budget', 'mcp.0003-catalog-goal', 'mcp.0004-catalog-intent', 'mcp.0005-catalog-adoption'
    ]);
    assert.equal(capability.readMcpDataPackage(files, release).migrations.length, 5);
    const changed = new Map(files);
    changed.set('postgres-oauth-schema.sql', Buffer.from('not the fixed SQL'));
    assert.throws(() => capability.readMcpDataPackage(changed, release), /摘要变化/);
    const removed = new Map(files);
    removed.delete('dist/data-capability.js');
    assert.throws(() => capability.createMcpDataRelease({ files: removed, source }), /构建文件集合/);
    const missingInternal = new Map(files);
    missingInternal.delete('dist/json-snapshot.js');
    assert.throws(() => capability.createMcpDataRelease({ files: missingInternal, source }), /构建文件集合/);
    const alteredMetadata = new Map(files);
    const incompleteMetadata = structuredClone(metadata);
    delete incompleteMetadata.exports['./service'];
    alteredMetadata.set('package.json', Buffer.from(JSON.stringify(incompleteMetadata)));
    assert.throws(() => capability.createMcpDataRelease({ files: alteredMetadata, source }), /元数据/);
    assert.equal(release.data.readable.minInclusive, '0.2.0');
    assert.equal(release.data.readable.maxExclusive, '0.2.1');
    assert.throws(() => createMcpPostgresDataPlan({ files, release, originalMigrationNames: ['missing'] }), /逐项对应/);
    const plan = createMcpPostgresDataPlan({ files, release });
    assert.equal(expected.length, 30);
    assert.equal(expected.find(table => table.name === 'mcp_oauth_browser_consents').columns.find(column => column.name === 'state').type, '"McpOAuthReviewState"');
    for (const [tableName, indexName] of [
      ['mcp_oauth_grants', 'mcp_catalog_goal_grant_owner'],
      ['mcp_read_goal_budgets', 'mcp_catalog_goal_budget_grant'],
      ['mcp_read_target_bindings', 'mcp_catalog_goal_binding_owner'],
      ['mcp_oauth_grants', 'mcp_oauth_grant_self_list']
    ]) assert(expected.find(table => table.name === tableName).indexes.some(index => index.name === indexName));
    assert(expected.find(table => table.name === 'mcp_read_calls').foreignKeys.some(key => key.targetTable === 'mcp_read_goal_budgets'));
    assert(expected.find(table => table.name === 'mcp_catalog_goal_history').foreignKeys.some(key => key.targetTable === 'mcp_catalog_goal_adoptions'));

    const state = { physical: physicalRows(expected), receipts: [], missingLedger: false };
    const database = { async $queryRaw(statement) {
      const sql = statement.sql.replace(/\s+/gu, ' ').trim();
      assert.match(sql, /^SELECT\b/u);
      if (sql.includes('FROM _prisma_migrations')) {
        if (state.missingLedger) throw new Error('原账不可读');
        return structuredClone(state.receipts);
      }
      const kind = sql.includes('pg_catalog.pg_attribute a ON a.attrelid = c.oid') ? 'columns' : sql.includes('pg_catalog.pg_index') ? 'indexes'
        : sql.includes("con.contype = 'c'") ? 'checks' : sql.includes("con.contype = 'f'") ? 'foreignKeys'
          : sql.includes('pg_catalog.pg_class c') ? 'tables' : undefined;
      assert(kind, `unexpected read: ${sql}`);
      return structuredClone(state.physical[kind].filter(row => statement.values.includes(row.tableName)));
    } };
    const version = { minInclusive: '0.2.0', maxExclusive: '0.3.0' };
    const platform = { data: { version: '0.2.0', readable: version, migrations: [] }, migrationNames: [],
      async readPhysical() { return { version: '0.2.0', observedAt: '2026-12-19T00:00:00.000Z', sha256: 'f'.repeat(64) }; } };
    const lock = { lockVersion: 1, platform: { versions: { platform: '0.2.0', contract: '0.1.1', node: '24.13.0', capabilities: {} },
      source, sha256: 'b'.repeat(64), data: platform.data }, cores: [], dataCapabilities: [release] };
    const { checkPlatformDataCapabilities } = require('@rental-os/core-contracts');
    assert.deepEqual(release.compatibility.platform, { minInclusive: '0.1.0', maxExclusive: '0.4.0' });
    assert.deepEqual(checkPlatformDataCapabilities(lock), []);
    const previousRange = structuredClone(lock);
    previousRange.dataCapabilities[0].compatibility.platform.maxExclusive = '0.2.0';
    assert(checkPlatformDataCapabilities(previousRange).some(issue => issue.code === 'platform_version'),
      'the former range must still refuse the new platform');
    for (const version of ['0.1.0', '0.1.17']) {
      const prior = structuredClone(lock); prior.platform.versions.platform = version;
      assert.deepEqual(checkPlatformDataCapabilities(prior), [], 'existing platform compatibility remains available');
    }
    for (const version of ['0.0.9', '0.4.0']) {
      const outside = structuredClone(lock); outside.platform.versions.platform = version;
      assert(checkPlatformDataCapabilities(outside).some(issue => issue.code === 'platform_version'));
      assert.throws(() => createCoreMigrationDeployment({ lock: outside, platform: [], cores: new Map(),
        dataCapabilities: new Map([['mcp', files]]) }), /compatibility.platform/);
    }
    for (const dataVersion of ['0.1.9', '0.1.15', '0.3.0']) {
      const wrongData = structuredClone(lock); wrongData.platform.data.version = dataVersion;
      assert(checkPlatformDataCapabilities(wrongData).some(issue => issue.code === 'platform_data_version'),
        'a supported platform release does not authorize a different data baseline');
    }
    const deployment = createCoreMigrationDeployment({ lock, platform: [], cores: new Map(), dataCapabilities: new Map([['mcp', files]]) });
    release.data.migrations.forEach((migration, at) => {
      const output = deployment.get(`migrations/${plan.migrationNames[at]}/migration.sql`);
      assert.deepEqual(Buffer.from(output), Buffer.from(files.get(migration.file)));
    });
    const observation = createPostgresCoreDeploymentObservation({ database, platform, cores: [], dataCapabilities: [{ capabilityId: 'mcp', ...plan }] });
    const catalogue = createCoreDeployedCatalogue({ lock, registrations: [], observations: observation });
    const unavailable = error => error.code === 'core_unavailable';
    const unselected = createCoreDeployedCatalogue({ lock: { ...lock, dataCapabilities: [] }, registrations: [], observations: observation });
    await assert.rejects(unselected.requireDataCapabilityAvailable('mcp'), unavailable);

    // 表齐但没有原账时，观察可描述空链，最终数据门禁必须拒绝。
    assert.equal((await observation.read()).dataCapabilities[0].appliedMigrations.length, 0);
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.receipts = plan.migrationNames.map((migrationName, at) => ({ migrationName, checksum: plan.data.migrations[at].sha256,
      finishedAt: new Date('2026-11-26T00:00:00Z'), rolledBackAt: null, hasFailure: false }));
    await catalogue.requireDataCapabilityAvailable('mcp');

    const complete = structuredClone(state.physical);
    state.physical.tables = [];
    assert.equal((await observation.read()).dataCapabilities.length, 0);
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.physical = structuredClone(complete);
    state.physical.tables.pop();
    assert.equal((await observation.read()).dataCapabilities.length, 0);
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.physical = structuredClone(complete);
    state.physical.indexes = state.physical.indexes.filter(row => row.name !== 'mcp_catalog_goal_budget_grant');
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.physical = structuredClone(complete);
    state.physical.checks.pop();
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.physical = structuredClone(complete);
    state.physical.foreignKeys.pop();
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.physical = structuredClone(complete);
    state.physical.tables[0].tableName = 'unknown_table';
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.physical = complete;
    state.receipts[1].checksum = '0'.repeat(64);
    assert.equal((await observation.read()).dataCapabilities[0].appliedMigrations[1].sha256, '0'.repeat(64));
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.receipts[1].checksum = plan.data.migrations[1].sha256;
    [state.receipts[0], state.receipts[1]] = [state.receipts[1], state.receipts[0]];
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    [state.receipts[0], state.receipts[1]] = [state.receipts[1], state.receipts[0]];
    state.receipts[0].rolledBackAt = new Date('2026-11-26T01:00:00Z');
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.receipts[0].rolledBackAt = null;
    state.receipts[2].finishedAt = null;
    state.receipts[2].hasFailure = true;
    assert.equal((await observation.read()).dataCapabilities[0].execution.state, 'failed');
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.receipts[2].hasFailure = false;
    assert.equal((await observation.read()).dataCapabilities[0].execution.state, 'unknown');
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), unavailable);
    state.missingLedger = true;
    await assert.rejects(catalogue.requireDataCapabilityAvailable('mcp'), /原账不可读/);
    state.missingLedger = false;

    // 旧账名只模拟已有证据，保留实际名称和 checksum，不产生任何收据。
    const legacyNames = plan.migrationNames.map((_name, at) => `historical_mcp_${at + 1}`);
    const legacyPlan = createMcpPostgresDataPlan({ files, release, originalMigrationNames: legacyNames });
    assert.deepEqual(legacyPlan.migrationNames, legacyNames);
    const legacyObservation = createPostgresCoreDeploymentObservation({ database, platform, cores: [], dataCapabilities: [{ capabilityId: 'mcp', ...legacyPlan }] });
    const legacyCatalogue = createCoreDeployedCatalogue({ lock, registrations: [], observations: legacyObservation });
    state.receipts = legacyNames.map((migrationName, at) => ({ migrationName, checksum: plan.data.migrations[at].sha256,
      finishedAt: new Date('2026-11-25T00:00:00Z'), rolledBackAt: null, hasFailure: false }));
    await legacyCatalogue.requireDataCapabilityAvailable('mcp');
    state.receipts = [];
    await assert.rejects(legacyCatalogue.requireDataCapabilityAvailable('mcp'), unavailable);
  } finally {
    structure.postgresStructureFromMigrations = parse;
    hooks.deregister();
  }
});
