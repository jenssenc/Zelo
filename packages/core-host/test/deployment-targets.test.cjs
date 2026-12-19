'use strict';
/** 正式源码编译与窄运输回归；不连接库，不把离线物理夹具当成运行就绪证据。 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { compileApis, makeFixture, observationFixture, hash } = require('../../core-contracts/test/deployment-target-fixtures.cjs');
const apis = compileApis(true), api = apis.observation;
const create = fixture => api.createPostgresCoreDeploymentObservationByTarget(fixture.input);
const ids = observed => observed.cores.map(core => core.coreId);

test('混合目标分别读原账/物理，公共能力始终使用平台来源且不缓存结果', async () => {
  const fixture = observationFixture(apis, makeFixture(apis)), source = create(fixture);
  const observed = await source.read();
  assert.deepEqual(ids(observed), ['blue', 'green']);
  assert.equal(observed.dataCapabilities[0].capabilityId, 'ai-native');
  assert.equal(fixture.states.get('platform').queries, 1);
  assert.equal(fixture.states.get('core:blue').queries, 1);
  assert.deepEqual(fixture.states.get('core:blue').physical, ['core:blue']);
  assert.deepEqual(fixture.states.get('platform').physical, ['platform', 'core:green', 'platform-capability:ai-native']);
  assert.deepEqual(ids(await source.read('green')), ['green']);
  assert.equal(fixture.states.get('platform').queries, 2);
  assert.equal(fixture.states.get('core:blue').queries, 1);
});

test('独立 Core 缺源只缺该 Core，平台与健康 Core 保留且不合成 ready', async () => {
  const fixture = observationFixture(apis, makeFixture(apis)); fixture.databases.delete('core:blue');
  const source = create(fixture), observed = await source.read();
  assert.deepEqual(ids(observed), ['green']);
  assert.equal(observed.platform.execution.state, 'ready');
  assert.equal(observed.dataCapabilities[0].execution.state, 'ready');
  assert.deepEqual(ids(await source.read('blue')), []);
  assert.equal(fixture.states.get('core:blue').queries, 0);
  assert.deepEqual(fixture.states.get('core:blue').physical, []);
});

test('独立 Core 读失败、坏摘要、缺链、未来或跨目标迁移均局部拒绝', async () => {
  for (const change of [
    fixture => { fixture.states.get('core:blue').failure = true; },
    fixture => { fixture.states.get('core:blue').receipts[0].checksum = 'f'.repeat(64); },
    fixture => { fixture.states.get('core:blue').receipts.length = 0; },
    fixture => { fixture.states.get('core:blue').receipts.push({ ...fixture.states.get('core:blue').receipts[0], migrationName: 'core.blue.future.001' }); },
    fixture => { fixture.states.get('core:blue').receipts.push({ ...fixture.states.get('core:blue').receipts[0], migrationName: 'core.ghost.future.001' }); },
    fixture => { fixture.states.get('core:blue').receipts.push({ ...fixture.states.get('core:blue').receipts[0], migrationName: 'platform-capability.ai-native.001' }); },
    fixture => { fixture.states.get('core:blue').receipts.push({ ...fixture.states.get('core:blue').receipts[0] }); },
  ]) {
    const fixture = observationFixture(apis, makeFixture(apis)); change(fixture);
    const observed = await create(fixture).read();
    assert.deepEqual(ids(observed), ['green']);
    assert.equal(observed.dataCapabilities[0].execution.state, 'ready');
  }
});

test('平台缺源、读失败、陌生迁移和坏账拒绝整个观察', async () => {
  const missing = observationFixture(apis, makeFixture(apis)); missing.databases.delete('platform');
  assert.throws(() => create(missing), /平台实际数据源/);
  for (const change of [
    fixture => { fixture.states.get('platform').failure = true; },
    fixture => { fixture.states.get('platform').receipts[0].checksum = 'f'.repeat(64); },
    fixture => { fixture.states.get('platform').receipts.push({ ...fixture.states.get('platform').receipts[0], migrationName: 'unknown_original_migration' }); },
    fixture => { fixture.states.get('platform').receipts.push({ ...fixture.states.get('platform').receipts[0], migrationName: 'core.ghost.future.001' }); },
    fixture => { fixture.states.get('platform').receipts.push({ ...fixture.states.get('platform').receipts[0], migrationName: 'core.blue.blue.001' }); },
  ]) {
    const fixture = observationFixture(apis, makeFixture(apis)); change(fixture);
    await assert.rejects(create(fixture).read(), error => error.code === 'core_unavailable');
  }
});

test('物理缺失或版本失配仅影响所有者，平台缺物理则整体拒绝', async () => {
  for (const value of [undefined, new Error('physical read failed'),
    { version: '0.1.1', observedAt: '2026-12-19T00:00:00.000Z', sha256: hash('wrong-version') }]) {
    const fixture = observationFixture(apis, makeFixture(apis)); fixture.physical.set('core:blue', value);
    assert.deepEqual(ids(await create(fixture).read()), ['green']);
  }
  const fixture = observationFixture(apis, makeFixture(apis)); fixture.physical.set('platform', undefined);
  await assert.rejects(create(fixture).read(), error => error.code === 'core_unavailable');
});

test('未结束与回退原收据不会恢复成 ready，unknown 保留原键', async () => {
  for (const hasFailure of [false, true]) {
    const fixture = observationFixture(apis, makeFixture(apis)), receipt = fixture.states.get('core:blue').receipts[0];
    receipt.finishedAt = null; receipt.hasFailure = hasFailure;
    const core = (await create(fixture).read()).cores.find(core => core.coreId === 'blue');
    assert.equal(core.execution.state, hasFailure ? 'failed' : 'unknown');
    assert.equal(core.execution.migration.id, 'blue.001');
    assert.equal(core.execution.migration.sha256, receipt.checksum);
  }
  const fixture = observationFixture(apis, makeFixture(apis));
  fixture.states.get('core:blue').receipts[0].rolledBackAt = new Date('2026-12-19T00:01:00.000Z');
  assert.deepEqual(ids(await create(fixture).read()), ['green']);
});

test('计划与原锁不符、冒用迁移名或复用独立读取器均拒绝登记', () => {
  for (const change of [
    fixture => { fixture.input.cores[0].data = { ...fixture.input.cores[0].data, version: '0.1.1' }; },
    fixture => { fixture.input.cores[0].migrationNames = ['other_original_name']; },
    fixture => { fixture.input.cores.pop(); },
    fixture => { fixture.databases.set('core:blue', fixture.databases.get('platform')); },
    fixture => { fixture.databases.set('core:ghost', { async $queryRaw() { return []; } }); },
  ]) {
    const fixture = observationFixture(apis, makeFixture(apis)); change(fixture);
    assert.throws(() => create(fixture), error => error.code === 'core_unavailable');
  }
});

test('构造后替换调用方 Map 或方法不会重定向已绑定的来源', async () => {
  const fixture = observationFixture(apis, makeFixture(apis)), source = create(fixture);
  fixture.input.coreTargets.clear(); fixture.databases.clear();
  fixture.input.cores[0].readPhysical = async () => { throw Error('replacement is not a bound producer'); };
  assert.deepEqual(ids(await source.read()), ['blue', 'green']);
});

test('原 L1 读取器保留无依赖的陌生正式命名空间语义，新目标入口不忽略', async () => {
  const coreTargets = new Map([['blue', 'platform'], ['green', 'platform']]);
  const fixture = observationFixture(apis, makeFixture(apis), coreTargets);
  fixture.states.get('platform').receipts.push({ ...fixture.states.get('platform').receipts[0], migrationName: 'core.ghost.future.001' });
  const old = api.createPostgresCoreDeploymentObservation({ database: fixture.databases.get('platform'),
    platform: fixture.input.platform, cores: fixture.input.cores, dataCapabilities: fixture.input.dataCapabilities });
  assert.deepEqual(ids(await old.read()), ['blue', 'green']);
  await assert.rejects(create(fixture).read(), error => error.code === 'core_unavailable');
});
