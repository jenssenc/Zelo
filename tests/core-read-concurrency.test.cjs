'use strict';
/** 独占 PG17 上执行原宿主的客户、企业和模板条目列表。测量只覆盖持锁事务，未启动 HTTP、模型或业务渠道。 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { randomUUID, createHash } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { startTestPostgres } = require('./fixtures/isolated-pg17.cjs');
const { PrismaClient } = require('../apps/platform-api/generated/client');
const { createPublicCoreDependencies } = require('../apps/platform-api/dist/core-dependencies');
const { createPublicPlatformDataPlan } = require('@rental-os/platform-api/data-plan');
const { corePrismaMigrationName } = require('@rental-os/core-contracts/deployment');
const { createPostgresCoreDeploymentObservation } = require('@rental-os/core-host/postgres-deployment');
const { coreBindingScopeKey } = require('@rental-os/core-host');
const { runWithRequestIdentity } = require('@rental-os/platform-server/request-identity');
const { createCrmPlatformData } = require('../apps/crm-api/dist/crm-platform-data');
const { composeCrmPlatformHost } = require('../packages/crm-core/dist/platform-host');
const { composeMultimodalPlatformHost } = require('../packages/multimodal-core/dist/platform-host');
const root = path.resolve(__dirname, '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const source = { repository: 'https://github.com/jenssenc/skylark-saas', commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() };

// 只在集群目录物化模板的服务器部分，不在 packages 下创建工作区或修改锁文件。
function sample(dir) {
  const src = path.join(root, 'packages/core-contracts/templates/minimal');
  const values = { CORE_ID: 'readsample', PACKAGE_NAME: 'readsample-core', TABLE: 'core_readsample_items', TABLE_PREFIX: 'core_readsample' };
  const render = name => fs.readFileSync(path.join(src, name + '.tpl'), 'utf8').replace(/\{\{([A-Z_]+)\}\}/g, (_, key) => {
    assert.ok(Object.hasOwn(values, key)); return values[key];
  }).replace(/\r\n/g, '\n');
  fs.mkdirSync(path.join(dir, 'src')); fs.mkdirSync(path.join(dir, 'migrations'));
  const migration = render('migrations/001-items.sql');
  fs.writeFileSync(path.join(dir, 'migrations/001-items.sql'), migration);
  fs.writeFileSync(path.join(dir, 'tsconfig.json'), render('tsconfig.json'));
  for (const name of fs.readdirSync(path.join(src, 'src'))) {
    const file = 'src/' + name.replace(/\.tpl$/, '');
    fs.writeFileSync(path.join(dir, file), render(file).replace('MIGRATION_SHA256', hash(migration)));
  }
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', dir], { cwd: dir, stdio: 'inherit' });
  return { directory: dir, manifest: require(path.join(dir, 'dist/manifest')).createManifest(source),
    readPhysical: require(path.join(dir, 'dist/data-plan')).readPhysicalData,
    compose: require(path.join(dir, 'dist/platform-host')).composePlatformHost };
}

function install(pg, platform, selections) {
  const location = path.join(pg.dir, 'deploy');
  fs.mkdirSync(path.join(location, 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(location, 'schema.prisma'), 'datasource db {\n  provider = "postgresql"\n  url = env("DATABASE_URL")\n}\n');
  fs.writeFileSync(path.join(location, 'migrations/migration_lock.toml'), 'provider = "postgresql"\n');
  const add = (directory, migration, name) => {
    const bytes = fs.readFileSync(path.join(directory, migration.file));
    assert.equal(hash(bytes), migration.sha256);
    const folder = path.join(location, 'migrations', name);
    fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'migration.sql'), bytes);
  };
  platform.data.migrations.forEach((migration, i) => add(path.join(root, 'apps/platform-api'), migration, platform.migrationNames[i]));
  for (const core of selections) core.data.migrations.forEach((migration, i) => add(core.directory, migration, core.migrationNames[i]));
  pg.sql('postgres', 'CREATE DATABASE rcp_read');
  const url = pg.url('rcp_read');
  execFileSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--schema', 'schema.prisma'],
    { cwd: location, env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: 'true' } });
  return url;
}

async function seed(db, cores) {
  await db.tenant.create({ data: { id: 'tenant_platform', code: 'platform', name: '平台' } });
  for (const { coreId, permission } of cores) {
    await db.systemParameterSet.create({ data: { tenantId: 'tenant_platform', module: 'core-deployment-admission:' + coreId, versionNo: 1,
      status: 'EFFECTIVE', content: { coreId, state: 'accepting', revision: 1, operationId: randomUUID() }, operator: 'fixture' } });
    await db.permission.create({ data: { id: coreId, code: permission, name: permission, module: coreId } });
  }
  const people = new Map();
  for (const tenantId of ['alpha', 'beta']) {
    await db.tenant.create({ data: { id: tenantId, code: tenantId, name: tenantId } });
    for (const { coreId, data } of cores) {
      const roleId = tenantId + '_' + coreId;
      await db.role.create({ data: { id: roleId, tenantId, code: roleId, name: roleId, scope: 'OPERATOR', enabledBusinessScopes: [coreId], dataScope: 'ALL' } });
      await db.rolePermission.create({ data: { roleId, permissionId: coreId } });
      await db.$executeRaw`INSERT INTO platform_tenant_core_grants (tenant_id,core_id,state,revision,operation_id) VALUES (${tenantId},${coreId},'enabled',1,${randomUUID()})`;
      const digest = hash(coreBindingScopeKey({ tenantId, coreId }));
      await db.$executeRaw`INSERT INTO platform_core_bindings (tenant_id,core_id,scope_hash,binding_id,revision,data_version)
        VALUES (${tenantId},${coreId},${digest},${randomUUID()},1,${data.version})`;
      for (const n of [1, 2]) {
        const id = roleId + n, sessionId = randomUUID();
        await db.user.create({ data: { id, tenantId, roleId, account: id, displayName: id, passwordHash: 'test-not-for-login', mustChangePassword: false } });
        await db.authSession.create({ data: { id: sessionId, userId: id, refreshTokenHash: randomUUID(), expiresAt: new Date(Date.now() + 900000) } });
        await db.$executeRaw`INSERT INTO platform_member_core_assignments (tenant_id,core_id,user_id,state,revision,operation_id)
          VALUES (${tenantId},${coreId},${id},'assigned',1,${randomUUID()})`;
        people.set(id, { tenantId, userId: id, audience: 'operator', accessSession: { sessionId, expiresAt: Math.floor(Date.now()/1000) + 900 } });
      }
    }
  }
  return people;
}

// 在第一次真实部署观察完成时暂停一个请求，第二个请求须能完整退出；此时撤权写必须等待读事务解锁。
function barrier() {
  let signal, release;
  const entered = new Promise(resolve => { signal = resolve; });
  const proceed = new Promise(resolve => { release = resolve; });
  return { entered, release, async pause() { signal(); await proceed; } };
}

test('CRM、MM 与模板纯读共享主体和成员锁，撤权、部署及物理漂移仍按请求拒绝', { timeout: 180000 }, async () => {
  const pg = startTestPostgres();
  let db;
  try {
    const template = sample(pg.dir), platform = createPublicPlatformDataPlan();
    const cores = [
      { directory: path.join(root, 'packages/crm-core'), manifest: require('../packages/crm-core/dist/manifest').createCrmManifest(source),
        readPhysical: require('../packages/crm-core/dist/data-plan').readCrmCurrentPhysicalData,
        compose: composeCrmPlatformHost, permission: 'crm:customer:read', list: (host, p) => host.customers.list(p, {}) },
      { directory: path.join(root, 'packages/multimodal-core'), manifest: require('../packages/multimodal-core/dist/manifest').createMultimodalManifest(source),
        readPhysical: require('../packages/multimodal-core/dist/data').readMultimodalPhysicalData,
        compose: composeMultimodalPlatformHost, permission: 'multimodal:enterprise:read', list: (host, p) => host.service.page(p, {}) },
      { ...template, permission: 'readsample:item:read', list: (host, p) => host.service.list(p) }
    ].map(entry => ({ ...entry, coreId: entry.manifest.id, data: entry.manifest.data,
      migrationNames: entry.manifest.data.migrations.map(m => corePrismaMigrationName(entry.manifest.id, m.id)) }));
    db = new PrismaClient({ datasourceUrl: install(pg, platform, cores) + '&connection_limit=4',
      transactionOptions: { timeout: 20000 }, log: [{ level: 'query', emit: 'event' }] });
    let counts;
    db.$on('query', ({ query }) => {
      if (!counts) return;
      if (query.includes('_prisma_migrations')) counts.ledger++;
      if (query.includes('pg_catalog.pg_class')) counts.structure++;
      if (/FOR UPDATE/i.test(query)) counts.exclusive++;
    });
    const people = await seed(db, cores);
    let gate;
    function deploymentForTransaction(tx) {
      const source = createPostgresCoreDeploymentObservation({ database: tx, platform, cores });
      return { async requireAvailable(id) {
        const observed = await source.read(id);
        function check(plan, actual) {
          assert.equal(actual?.execution?.state, 'ready', '结构不可用');
          assert.equal(actual.version, plan.data.version);
          assert.deepEqual(actual.appliedMigrations, plan.data.migrations.map(({id, sha256}) => ({ id, sha256 })), '原账不符');
        }
        check(platform, observed.platform);
        check(cores.find(core => core.coreId === id), observed.cores.find(core => core.coreId === id));
        if (gate) { const first = gate; gate = undefined; await first.pause(); }
      } };
    }
    const data = createCrmPlatformData();
    const readers = cores.map(({coreId, compose, list}) => {
      const host = compose({ ...createPublicCoreDependencies(db), platformData: data, deployment: deploymentForTransaction(db), deploymentForTransaction });
      return async (tenant = 'alpha', n = 1) => {
        const identity = people.get(tenant + '_' + coreId + n);
        return runWithRequestIdentity(identity, async () => {
          const result = await list(host, host.principals.current());
          assert.deepEqual(result.rows, []);
        });
      };
    });
    for (let i = 0; i < cores.length; i++) {
      const { coreId } = cores[i], read = readers[i];
      await read();
      for (const [group, parallel] of [['same', () => read('alpha', 2)], ['overlap', () => read('beta')],
        ['disjoint', () => readers[(i + 1) % cores.length]('beta')]]) {
        const hold = gate = barrier();
        const first = read();
        try {
          await Promise.race([hold.entered, first.then(() => assert.fail('未经过原部署观察'))]);
          const connections = await db.$queryRawUnsafe("SELECT count(*)::int AS active FROM pg_stat_activity WHERE datname=current_database() AND state='idle in transaction'");
          assert.equal(connections[0].active, 1, '第一笔请求仍须在原事务内');
          await parallel();
          await assert.rejects(db.$transaction(async tx => {
            await tx.$executeRawUnsafe("SET LOCAL lock_timeout='150ms'");
            await tx.$executeRaw`UPDATE platform_member_core_assignments SET state='revoked'
              WHERE tenant_id='alpha' AND core_id=${coreId} AND user_id=${'alpha_' + coreId + '1'}`;
          }), error => error.meta?.code === '55P03');
        } finally { hold.release(); await first; }
        const elapsed = [];
        const timed = async fn => { const at = performance.now(); await fn(); elapsed.push(performance.now() - at); };
        counts = { ledger: 0, structure: 0, exclusive: 0 };
        const start = performance.now();
        for (let j = 0; j < 5; j++) await Promise.all([timed(read), timed(parallel)]);
        const total = performance.now() - start;
        elapsed.sort((a,b) => a-b);
        console.log(JSON.stringify({coreId, group, n:elapsed.length, rps:+(elapsed.length*1000/total).toFixed(1),
          p50:Math.round(elapsed[4]), p95:Math.round(elapsed[9]), ...counts}));
        assert.equal(counts.exclusive, 0);
        // 首次准入和末次复权都必须读取真实原账及平台、目标 Core 的结构。
        assert.ok(counts.ledger >= 2 * elapsed.length);
        assert.ok(counts.structure >= 4 * elapsed.length);
        counts = undefined;
      }
      const roleId = 'alpha_' + coreId, id = roleId + '1';
      const admission = { tenantId: 'tenant_platform', module: 'core-deployment-admission:' + coreId };
      for (const [state, revision] of [['stopped', 2], ['accepting', 3]]) {
        await db.systemParameterSet.updateMany({ where: admission, data: { content: { coreId, state, revision, operationId: randomUUID() } } });
        if (state === 'stopped') await assert.rejects(read(), /未开放新准入/);
        else await read();
      }
      await db.rolePermission.deleteMany({ where: { roleId } });
      await assert.rejects(read(), /权限/);
      await db.rolePermission.create({ data: { roleId, permissionId: coreId } });
      await db.$executeRaw`UPDATE platform_member_core_assignments SET state='revoked' WHERE user_id=${id}`;
      await assert.rejects(read(), /撤回/);
      await db.$executeRaw`UPDATE platform_member_core_assignments SET state='assigned' WHERE user_id=${id}`;
      await db.authSession.updateMany({where:{userId:id},data:{revokedAt:new Date()}});
      await assert.rejects(read(), /会话/);
      await db.authSession.updateMany({where:{userId:id},data:{revokedAt:null}});
      await read();
    }
    const read = readers[2];
    await db.$executeRaw`UPDATE "_prisma_migrations" SET checksum=${'0'.repeat(64)} WHERE migration_name=${cores[2].migrationNames[0]}`;
    await assert.rejects(read(), /原账不符/);
    await db.$executeRaw`UPDATE "_prisma_migrations" SET checksum=${cores[2].data.migrations[0].sha256} WHERE migration_name=${cores[2].migrationNames[0]}`;
    await read();
    await db.$executeRawUnsafe('ALTER TABLE core_readsample_items DROP COLUMN description');
    await assert.rejects(read(), /结构不可用/);
  } finally { try { await db?.$disconnect(); } finally { pg.close(); } }
});
