'use strict';
/** 分目标合同的明确格式夹具；编译原包并加载正式出口，所有产物只在内存。
 * 离线读取器只核运输与拒绝语义，不表示真实物理结构或业务授权已通过。 */
const assert = require('node:assert/strict');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname, '../../..');
const range = Object.freeze({ minInclusive: '0.1.0', maxExclusive: '0.2.0' });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const bytes = text => Buffer.from(text);

function compileApis(includeHost = false) {
  const { createBuild } = require('../../../scripts/check-rental-package-build.cjs');
  const build = createBuild(path.join(root, 'node_modules'));
  build.compile('packages/core-contracts/tsconfig.json');
  if (includeHost) build.compile('packages/core-host/tsconfig.json');
  assert.equal(build.runtimeAliases.size, 0);
  const load = name => build.load(build.exported(name, true));
  return { build, contracts: load('@rental-os/core-contracts'), deployment: load('@rental-os/core-contracts/deployment'),
    archive: load('@rental-os/core-contracts/archive'),
    ...(includeHost ? { observation: load('@rental-os/core-host/postgres-deployment'),
      sql: build.requireDeps('@prisma/client/runtime/library').sqltag } : {}) };
}

function makeFixture(apis, options = {}) {
  const platformSql = bytes(options.platformSql ?? 'CREATE TABLE "platform_rows" ("id" INTEGER NOT NULL PRIMARY KEY);');
  const platformData = { version: '0.1.0', readable: range,
    migrations: [{ id: 'platform.001', file: 'migrations/001.sql', sha256: hash(platformSql) }] };
  const sources = new Map(), pins = [];
  for (const id of options.coreIds ?? ['blue', 'green']) {
    const sql = bytes(options[id + 'Sql'] ?? `CREATE TABLE "core_${id}_rows" ("id" INTEGER NOT NULL PRIMARY KEY);`);
    const manifest = { manifestVersion: 1, id, name: `目标格式夹具 ${id}`,
      description: '只核分目标准备与原账，非业务实现', author: 'Test maintainer', version: '0.1.0',
      source: { repository: `https://example.invalid/cores/${id}`, commit: 'b'.repeat(40) }, license: 'MIT',
      compatibility: { platform: range, contract: range }, runtime: { node: { minInclusive: '22.0.0', maxExclusive: '25.0.0' } },
      entries: { server: 'server.cjs' }, permissions: [], scope: { kind: 'tenant' }, requires: [],
      data: { version: '0.1.0', readable: range,
        migrations: [{ id: `${id}.001`, file: 'migrations/001.sql', sha256: hash(sql) }] } };
    const files = new Map([['core.manifest.json', bytes(JSON.stringify(manifest))], ['README.md', bytes('# 分目标格式夹具')],
      ['LICENSE', bytes('MIT test fixture')], ['CORE_GUIDE.md', bytes('# 只核部署合同')],
      ['server.cjs', bytes('module.exports = {};')], ['migrations/001.sql', sql]]);
    pins.push({ manifest, sha256: apis.archive.createCoreArchive(files).sha256 }); sources.set(id, files);
  }
  const lock = { lockVersion: 1, platform: { versions: { platform: '0.1.0', contract: '0.1.1', node: '22.12.0', capabilities: {} },
    source: { repository: 'https://example.invalid/platform', commit: 'a'.repeat(40) }, sha256: 'a'.repeat(64), data: platformData }, cores: pins };
  const capabilities = new Map();
  if (options.capability !== false) {
    const sql = bytes('CREATE TABLE "ai_rows" ("id" INTEGER NOT NULL PRIMARY KEY, "platform_id" INTEGER NOT NULL, '
      + 'CONSTRAINT "ai_platform_fk" FOREIGN KEY ("platform_id") REFERENCES "platform_rows"("id"));');
    const files = new Map([['prisma/schema.prisma', bytes('model AiFixture {\n  id Int @id\n}\n')],
      ['migrations/001.sql', sql], ['README.md', bytes('# 公共能力格式夹具')], ['LICENSE', bytes('MIT')]]);
    const core = pins.find(pin => pin.manifest.id === options.capabilityCoreId);
    const release = { id: 'ai-native', version: '0.1.0',
      source: { repository: 'https://example.invalid/ai', commit: 'c'.repeat(40) }, sha256: apis.archive.createCoreArchive(files).sha256,
      compatibility: { platform: range, contract: range }, runtime: { node: { minInclusive: '22.0.0', maxExclusive: '25.0.0' } },
      schema: { file: 'prisma/schema.prisma', sha256: hash(files.get('prisma/schema.prisma')) },
      files: [...files].map(([file, content]) => ({ file, sha256: hash(content) })),
      data: { version: '0.1.0', readable: range, migrations: [{ id: 'ai-native.001', file: 'migrations/001.sql', sha256: hash(sql) }] },
      prerequisites: { platform: range, cores: core ? [{ coreId: core.manifest.id, version: range,
        migrations: core.manifest.data.migrations.map(({ id, sha256 }) => ({ id, sha256 })) }] : [] } };
    lock.dataCapabilities = [release]; capabilities.set(release.id, files);
  }
  apis.contracts.CoreDeploymentLockSchema.parse(lock);
  return { lock, platform: [{ name: '000-platform', sql: platformSql }], cores: sources,
    ...(lock.dataCapabilities ? { dataCapabilities: capabilities } : {}) };
}

function makePost(fixture, coreId = 'blue') {
  const core = fixture.lock.cores.find(pin => pin.manifest.id === coreId).manifest;
  const capability = fixture.lock.dataCapabilities[0];
  const sql = bytes(`CREATE TABLE "core_${coreId}_extension" ("id" INTEGER NOT NULL PRIMARY KEY);`);
  return { sql, release: { coreId, migration: { id: `${coreId}.002`, file: 'migrations/002.sql',
    sha256: hash(sql), source: core.source }, prerequisites: {
    core: { version: range, migration: { id: core.data.migrations[0].id, sha256: core.data.migrations[0].sha256 } },
    capability: { id: capability.id, version: range,
      migration: { id: capability.data.migrations[0].id, sha256: capability.data.migrations[0].sha256 } } } } };
}

function dataPlans(apis, fixture, coreTargets, physical) {
  const plan = (owner, target, data, names) => ({ data, migrationNames: names, readPhysical: physical(owner, target, data) });
  return { platform: plan('platform', 'platform', fixture.lock.platform.data, fixture.platform.map(item => item.name)),
    cores: fixture.lock.cores.map(({ manifest }) => ({ coreId: manifest.id, ...plan(`core:${manifest.id}`,
      coreTargets.get(manifest.id), manifest.data, manifest.data.migrations.map(item => apis.deployment.corePrismaMigrationName(manifest.id, item.id))) })),
    ...(fixture.lock.dataCapabilities ? { dataCapabilities: fixture.lock.dataCapabilities.map(release => ({ capabilityId: release.id,
      ...plan(`platform-capability:${release.id}`, 'platform', release.data,
        release.data.migrations.map(item => apis.deployment.platformCapabilityPrismaMigrationName(release.id, item.id))) })) } : {}) };
}

function observationFixture(apis, fixture, coreTargets = new Map([['blue', 'core:blue'], ['green', 'platform']])) {
  const prepared = apis.deployment.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets });
  const states = new Map(), databases = new Map(), physical = new Map();
  for (const [target, bundle] of prepared) {
    const state = { target, queries: 0, physical: [], failure: false, receipts: bundle.migrations.map(item => ({
      migrationName: item.migrationName, checksum: item.sha256, finishedAt: new Date('2026-12-19T00:00:00.000Z'),
      rolledBackAt: null, hasFailure: false })) };
    states.set(target, state);
    databases.set(target, { async $queryRaw(query) {
      if (state.failure) throw Error('isolated transport failed');
      if (query.sql.includes('FROM _prisma_migrations')) { state.queries++; return structuredClone(state.receipts); }
      return [{ target }];
    } });
  }
  const plans = dataPlans(apis, fixture, coreTargets, (owner, target, data) => async database => {
    const state = states.get(target), rows = await database.$queryRaw(apis.sql`SELECT 'transport' AS "target"`);
    assert.equal(rows[0].target, target, 'physical reader must use its own explicit target'); state.physical.push(owner);
    if (physical.has(owner)) {
      const value = physical.get(owner); if (value instanceof Error) throw value; return value;
    }
    return { version: data.version, observedAt: '2026-12-19T00:00:00.000Z', sha256: hash(owner) };
  });
  return { states, databases, physical, input: { lock: fixture.lock, coreTargets, databases, ...plans } };
}

module.exports = { root, hash, range, compileApis, makeFixture, makePost, dataPlans, observationFixture };
