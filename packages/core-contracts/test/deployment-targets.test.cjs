'use strict';
/** 分目标准备与 L1 兼容；真实包配置在内存编译，不写依赖、dist、Client 或临时文件。 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compileApis, makeFixture, makePost } = require('./deployment-target-fixtures.cjs');
const apis = compileApis(), api = apis.deployment;
const split = new Map([['blue', 'core:blue'], ['green', 'platform']]);
const comparable = files => [...files].map(([file, sql]) => [file, Buffer.from(sql)]);

test('L1 与零 Core 保留原迁移文件、顺序和锁字节', () => {
  for (const options of [{}, { coreIds: [], capability: false }]) {
    const fixture = makeFixture(apis, options), targets = new Map(fixture.lock.cores.map(pin => [pin.manifest.id, 'platform']));
    const original = api.createCoreMigrationDeployment(fixture), prepared = api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: targets });
    assert.deepEqual([...prepared.keys()], ['platform']);
    assert.deepEqual(comparable(prepared.get('platform').files), comparable(original));
  }
});

test('混合目标保留原 ID/账名/SQL，平台能力和共享 Core 留在平台', () => {
  const fixture = makeFixture(apis), original = api.createCoreMigrationDeployment(fixture);
  const prepared = api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: split });
  assert.deepEqual([...prepared.keys()], ['platform', 'core:blue']);
  assert.deepEqual(prepared.get('platform').migrations.map(item => item.owner), ['platform', 'core:green', 'platform-capability:ai-native']);
  assert.deepEqual(prepared.get('core:blue').migrations.map(item => [item.id, item.migrationName]), [['blue.001', 'core.blue.blue.001']]);
  for (const bundle of prepared.values()) {
    for (const [file, sql] of bundle.files) assert.deepEqual(Buffer.from(sql), Buffer.from(original.get(file)));
    assert.deepEqual(Buffer.from(bundle.files.get('core.deployment.lock.json')), original.get('core.deployment.lock.json'));
  }
  const before = Buffer.from(prepared.get('core:blue').files.get('migrations/core.blue.blue.001/migration.sql'));
  fixture.cores.get('blue').get('migrations/001.sql').fill(0);
  assert.deepEqual(Buffer.from(prepared.get('core:blue').files.get('migrations/core.blue.blue.001/migration.sql')), before);
});

test('缺目标、陌生目标、冒用别的 Core 和变造原 SQL 均拒绝', () => {
  const fixture = makeFixture(apis);
  for (const targets of [new Map(), new Map([['blue', 'core:green'], ['green', 'platform']]),
    new Map([['blue', 'core:blue'], ['ghost', 'platform']])])
    assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: targets }));
  assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: split,
    platform: [{ name: '000-platform', sql: Buffer.from('SELECT 1;') }] }), /摘要/);
  fixture.cores.get('blue').set('migrations/001.sql', Buffer.from('SELECT 1;'));
  assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: split }), /锁/);
});

test('跨平台和跨 Core 物理外键拒绝拆分，原共享库路径保留', () => {
  for (const reference of ['platform_rows', 'core_green_rows']) {
    const fixture = makeFixture(apis, { blueSql: `CREATE TABLE "core_blue_rows" ("id" INTEGER PRIMARY KEY,
      "parent_id" INTEGER REFERENCES "${reference}"("id"));` });
    assert.doesNotThrow(() => api.createCoreMigrationDeployment(fixture));
    assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: split }), /跨数据目标/);
  }
});

test('平台能力的 Core 前置与后置材料都必须处于同一平台目标', () => {
  const fixture = makeFixture(apis), postCapability = [makePost(fixture)];
  assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: split, postCapability }), /后置材料/);
  const shared = new Map([['blue', 'platform'], ['green', 'platform']]);
  assert.deepEqual(comparable(api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: shared, postCapability }).get('platform').files),
    comparable(api.createCorePhasedMigrationDeployment({ ...fixture, postCapability }).files));
  assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...makeFixture(apis, { capabilityCoreId: 'blue' }), coreTargets: split }), /平台能力材料/);
});

test('真实同目标 FK 可拆分，注释与字符串中的 REFERENCES 不误判', () => {
  const fixture = makeFixture(apis, { blueSql: `-- REFERENCES "platform_rows"
    /* outer /* REFERENCES "core_green_rows" */ comment */
    CREATE TABLE "core_blue_rows" ("id" INTEGER PRIMARY KEY, "note" TEXT DEFAULT 'REFERENCES "platform_rows"');
    CREATE TABLE "core_blue_children" ("id" INTEGER PRIMARY KEY, "parent_id" INTEGER REFERENCES "core_blue_rows"("id"),
      "note" TEXT DEFAULT $note$REFERENCES "core_green_rows"$note$);
    CREATE INDEX "blue_parent_index" ON "core_blue_children"("parent_id");` });
  assert.doesNotThrow(() => api.createCoreMigrationDeploymentByTarget({ ...fixture, coreTargets: split }));
});

test('缺原表、固定 schema 和动态 SQL 不能冒充可拆分材料', () => {
  for (const sql of ['CREATE TABLE "core_blue_rows" ("id" INTEGER REFERENCES "unknown_table"("id"));',
    'CREATE TABLE "core_blue_rows" ("id" INTEGER REFERENCES public."platform_rows"("id"));',
    'DO $$ BEGIN EXECUTE \'ALTER TABLE "platform_rows" ADD COLUMN "unsafe" INTEGER\'; END $$;'])
    assert.throws(() => api.createCoreMigrationDeploymentByTarget({ ...makeFixture(apis, { blueSql: sql }), coreTargets: split }));
});
