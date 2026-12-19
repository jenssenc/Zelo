'use strict';
/** 实际 Ed25519 密钥与正式本地校验器；窄 SQL metadata 运输只核水位与拒绝行为。
 * 不证明生产 Auth 或 PostgreSQL 锁；无临时目录、Client、网络或共享构建。 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateKeyPairSync, sign } = require('node:crypto');
const { CoreExecutionLeaseRequestSchema, CoreExecutionLeaseSchema, CoreOriginalLeaseObservationSchema,
  platformBridgeSha256 } = require('@rental-os/core-contracts/platform-bridge');
const { createPlatformLocalLeaseVerifier, postgresCoreLeaseWatermarkMigration,
  observeCoreLeaseOriginalForRenewal } = require('@rental-os/platform-core-host/platform-bridge');
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const clone = value => structuredClone(value), sha = platformBridgeSha256;

function signed(options = {}) {
  const request = CoreExecutionLeaseRequestSchema.parse({ tenantId: 'tenant-one', subjectId: 'subject-one', coreId: 'probe',
    principalKind: 'operator', audience: 'operator', operationId: 'operation-one', itemKey: 'default', kind: 'probe.update', targetVersion: '1.0.0',
    payloadHash: sha('payload-one'), scope: { tenantId: 'tenant-one', coreId: 'probe' }, startsNewBusiness: true, ...options.request });
  const now = Date.now(), unsigned = { leaseId: `lease-${request.operationId}-${options.fencingToken ?? 1}`,
    tenantId: request.tenantId, subjectId: request.subjectId, principalKind: request.principalKind, audience: request.audience,
    coreId: request.coreId, operationId: request.operationId, itemKey: request.itemKey, kind: request.kind, targetVersion: request.targetVersion,
    payloadHash: request.payloadHash, requestSha256: sha(request), authorityEpoch: 1,
    authorityRevision: sha({ request: request.operationId }), bindingRevision: 1, scopeSha256: sha(request.scope),
    issuedAt: new Date(now - 1).toISOString(), expiresAt: new Date(now + 20000).toISOString(), fencingToken: options.fencingToken ?? 1,
    keyId: 'metadata-key', ...options.lease };
  const signature = sign(null, Buffer.from(sha(unsigned), 'ascii'), options.privateKey ?? privateKey).toString('hex');
  return { request, lease: CoreExecutionLeaseSchema.parse({ ...unsigned, signature }) };
}

function store() {
  const state = { authority: new Map(), binding: new Map(), operation: new Map(), clock: Date.now(), reads: 0, writes: 0, transactions: 0, trace: [] };
  const key = values => JSON.stringify(values);
  const txFor = (local, readOnly = false) => ({
    async $queryRaw(sql) {
      const text = sql.sql.replace(/\s+/gu, ' ').trim(), values = sql.values; state.reads++; state.trace.push(text);
      if (text.includes('clock_timestamp()')) return [text.includes('AS expired')
        ? { expired: state.clock >= Date.parse(values[0]), observedAt: new Date(state.clock).toISOString() }
        : { valid: state.clock < Date.parse(values[0]) }];
      assert.match(text, /^SELECT /u); assert.match(text, /FOR (UPDATE|SHARE)(?: NOWAIT)?$/u);
      if (state.readFailure) throw Object.assign(Error('explicit metadata observation unavailable'), { sqlstate: state.readFailure });
      let rows;
      if (text.includes('_lease_auth"')) rows = local.authority.get(key(values));
      else if (text.includes('_lease_binding"')) rows = local.binding.get(key(values));
      else if (text.includes('_lease_ops"')) rows = local.operation.get(key(values));
      else throw Error('unregistered local metadata table');
      return rows ? [clone(rows)] : [];
    },
    async $executeRaw(sql) {
      assert.equal(readOnly, false, 'checkIn must not initialize or update metadata');
      const text = sql.sql.replace(/\s+/gu, ' ').trim(), value = sql.values; state.writes++; state.trace.push(text);
      const inserting = text.startsWith('INSERT '); let map, id, record;
      if (text.includes('_lease_auth"')) { map = local.authority; id = key(inserting ? value.slice(0, 4) : value.slice(1)); record = { authorityEpoch: value[inserting ? 4 : 0] }; }
      else if (text.includes('_lease_binding"')) { map = local.binding; id = key(inserting ? value.slice(0, 2) : value.slice(1)); record = { bindingRevision: value[inserting ? 2 : 0] }; }
      else if (text.includes('_lease_ops"')) { map = local.operation; id = key(inserting ? value.slice(0, 6) : value.slice(2));
        record = inserting ? { itemKey: value[5], requestSha256: value[6], scopeSha256: value[7], fencingToken: value[8], leaseSha256: value[9] }
          : { ...map.get(id), fencingToken: value[0], leaseSha256: value[1] }; }
      else throw Error('unregistered local metadata write');
      if (inserting && map.has(id)) { assert(text.includes('DO NOTHING')); return 0; }
      if (!inserting) assert(map.has(id)); map.set(id, record); return 1;
    }
  });
  const database = { async $transaction(work, options) {
    assert.deepEqual(options, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 }); state.transactions++;
    const local = { authority: new Map(state.authority), binding: new Map(state.binding), operation: new Map(state.operation) };
    const result = await work(txFor(local)); Object.assign(state, local); return result;
  } };
  const verifier = createPlatformLocalLeaseVerifier({ coreId: 'probe', verificationKeys: new Map([['metadata-key', publicKey]]), database });
  return { state, database, verifier, check: (request, lease) => verifier.checkIn(txFor(state, true), request, lease) };
}

function original(value, state, extra = {}) {
  return CoreOriginalLeaseObservationSchema.parse({ state, tenantId: value.request.tenantId, subjectId: value.request.subjectId,
    principalKind: value.request.principalKind, audience: value.request.audience, coreId: value.request.coreId,
    operationId: value.request.operationId, itemKey: value.request.itemKey, requestSha256: sha(value.request), scopeSha256: sha(value.request.scope),
    fencingToken: value.lease.fencingToken, observedAt: new Date().toISOString(), ...extra });
}
function observe(f, value, readOriginalIn) {
  return observeCoreLeaseOriginalForRenewal({ database: f.database, request: value.request, lease: value.lease, readOriginalIn });
}

test('真实 Ed25519 签租约可信初始化后，checkIn 仅读 Core 水位与数据库时钟', async () => {
  const f = store(), proof = signed(); assert.equal(proof.lease.signature.length, 128);
  await f.verifier.prepare(proof.lease); const writes = f.state.writes, transactions = f.state.transactions;
  await f.check(proof.request, proof.lease); assert.equal(f.state.writes, writes); assert.equal(f.state.transactions, transactions);
  assert.equal(f.state.authority.size, 1); assert.equal(f.state.binding.size, 1); assert.equal(f.state.operation.size, 1);
  assert(f.state.trace.at(-1).includes('clock_timestamp()'));
});

test('未知钥、错误签名与篡改签名字段在任何本地 SQL 前拒绝', async () => {
  const f = store(), proof = signed(), other = generateKeyPairSync('ed25519');
  for (const lease of [{ ...proof.lease, signature: 'e'.repeat(128) }, { ...proof.lease, authorityEpoch: 2 },
    { ...proof.lease, keyId: 'missing-key' }, signed({ privateKey: other.privateKey }).lease])
    await assert.rejects(f.verifier.prepare(lease));
  assert.equal(f.state.reads, 0); assert.equal(f.state.writes, 0);
});

test('主体、原操作、版本、payload 与 scope/request 摘要必须匹配原签租约', async () => {
  const f = store(), proof = signed(); await f.verifier.prepare(proof.lease);
  for (const request of [{ ...proof.request, operationId: 'other-operation' }, { ...proof.request, itemKey: 'other-item' },
    { ...proof.request, subjectId: 'other-subject' },
    { ...proof.request, targetVersion: '2.0.0' }, { ...proof.request, payloadHash: sha('other-payload') },
    { ...proof.request, principalKind: 'client', audience: 'client' },
    { ...proof.request, scope: { ...proof.request.scope, container: { type: 'branch', id: 'other-scope' } } }])
    await assert.rejects(f.check(request, proof.lease), error => error.code === 'operation_conflict');
  const wrongScope = signed({ request: { operationId: 'scope-mismatch' }, lease: { scopeSha256: sha('unrelated-scope') } });
  await f.verifier.prepare(wrongScope.lease);
  await assert.rejects(f.check(wrongScope.request, wrongScope.lease), error => error.code === 'operation_conflict');
});

test('同主体同 epoch 不同 operation 的 fencing 与 authorityRevision 不互相影响', async () => {
  const f = store(), first = signed(), second = signed({ request: { operationId: 'operation-two' }, fencingToken: 100 });
  await f.verifier.prepare(first.lease); await f.verifier.prepare(second.lease);
  await f.check(first.request, first.lease); await f.check(second.request, second.lease); assert.equal(f.state.operation.size, 2);
});

test('同 operation 重签更高 token fence 旧签名，原 requestSha256 不变', async () => {
  const f = store(), first = signed(), renewed = signed({ fencingToken: 2 });
  await f.verifier.prepare(first.lease); await f.verifier.prepare(renewed.lease);
  await assert.rejects(f.check(first.request, first.lease), error => error.code === 'version_conflict');
  await f.check(renewed.request, renewed.lease);
  await assert.rejects(f.verifier.prepare(first.lease), error => error.code === 'version_conflict');
  const changed = signed({ fencingToken: 3, request: { payloadHash: sha('changed') } });
  await assert.rejects(f.verifier.prepare(changed.lease), error => error.code === 'operation_conflict');
  await f.check(renewed.request, renewed.lease);
});

test('同 operation 不同 item 的 requestSHA 与围栏独立，只重签一项不 fence 另一项', async () => {
  const f = store(), first = signed({ request: { itemKey: 'mapping-one:step.one' } }),
    second = signed({ request: { itemKey: 'mapping-two:step.one', payloadHash: sha('second-target') }, fencingToken: 2 });
  assert.equal(first.request.operationId, second.request.operationId); assert.notEqual(first.lease.requestSha256, second.lease.requestSha256);
  await f.verifier.prepare(first.lease); await f.verifier.prepare(second.lease);
  await f.check(first.request, first.lease); await f.check(second.request, second.lease);
  const renewed = signed({ request: { itemKey: first.request.itemKey }, fencingToken: 3 });
  await f.verifier.prepare(renewed.lease);
  await assert.rejects(f.check(first.request, first.lease), error => error.code === 'version_conflict');
  await f.check(renewed.request, renewed.lease); await f.check(second.request, second.lease);
  const changed = signed({ request: { itemKey: second.request.itemKey, payloadHash: sha('changed-second-target') }, fencingToken: 4 });
  await assert.rejects(f.verifier.prepare(changed.lease), error => error.code === 'operation_conflict');
  await f.check(second.request, second.lease); assert.equal(f.state.operation.size, 2);
});

test('itemKey 无兼容默认：缺项、篡改签名、错item原请求与负观察均拒绝', async () => {
  const f = store(), value = signed();
  const { itemKey: requestItem, ...requestWithoutItem } = value.request, { itemKey: leaseItem, ...leaseWithoutItem } = value.lease;
  assert.equal(requestItem, 'default'); assert.equal(leaseItem, 'default');
  assert.throws(() => CoreExecutionLeaseRequestSchema.parse(requestWithoutItem));
  assert.throws(() => CoreExecutionLeaseSchema.parse(leaseWithoutItem));
  await assert.rejects(f.verifier.prepare({ ...value.lease, itemKey: 'other-item' }), error => error.code === 'denied');
  await f.verifier.prepare(value.lease);
  await assert.rejects(f.check({ ...value.request, itemKey: 'other-item' }, value.lease), error => error.code === 'operation_conflict');
  f.state.clock = Date.parse(value.lease.expiresAt);
  assert.equal((await observe(f, value, async () => original(value, 'not_recorded', { itemKey: 'other-item' }))).state, 'unknown');
});

test('更高主体 epoch 或范围 bindingRevision fence 旧租约，低水位不能回退', async () => {
  const f = store(), first = signed(), newer = signed({ request: { operationId: 'operation-two' }, lease: { authorityEpoch: 2 } });
  await f.verifier.prepare(first.lease); await f.verifier.prepare(newer.lease);
  await assert.rejects(f.check(first.request, first.lease), error => error.code === 'version_conflict');
  await assert.rejects(f.verifier.prepare(first.lease), error => error.code === 'version_conflict');
  const binding = signed({ request: { operationId: 'operation-three' }, lease: { authorityEpoch: 2, bindingRevision: 2 } });
  await f.verifier.prepare(binding.lease);
  await assert.rejects(f.check(newer.request, newer.lease), error => error.code === 'version_conflict');
  await assert.rejects(f.verifier.prepare(newer.lease), error => error.code === 'version_conflict');
  await f.check(binding.request, binding.lease);
});

test('operator/client/service/automation 的原主体分面分别校验且主体水位独立', async () => {
  const f = store();
  for (const [principalKind, audience] of [['operator','operator'], ['operator','staff'], ['client','client'],
    ['service','service'], ['automation','operator'], ['automation','service']]) {
    const proof = signed({ request: { principalKind, audience, operationId: principalKind + '-' + audience } });
    await f.verifier.prepare(proof.lease); await f.check(proof.request, proof.lease);
  }
  assert.equal(f.state.authority.size, 6);
  assert.throws(() => signed({ request: { principalKind: 'automation', audience: 'staff' } }));
});

test('数据库 clock_timestamp 到期拒绝，节点 Date.now 不能延长租约', async () => {
  const f = store(), proof = signed(); await f.verifier.prepare(proof.lease);
  f.state.clock = Date.parse(proof.lease.expiresAt); const originalClock = Date.now;
  try { Date.now = () => 0; await assert.rejects(f.check(proof.request, proof.lease), error => error.code === 'lease_expired'); }
  finally { Date.now = originalClock; }
  await assert.rejects(f.verifier.prepare(proof.lease), error => error.code === 'lease_expired');
});

test('缺本地水位保持 unknown，checkIn 不初始化或调用网络', async () => {
  const f = store(), proof = signed(), originalFetch = globalThis.fetch;
  let calls = 0;
  try { globalThis.fetch = async () => { calls++; throw Error('checkIn cannot call network'); };
    await assert.rejects(f.check(proof.request, proof.lease), error => error.code === 'unknown'); }
  finally { globalThis.fetch = originalFetch; }
  assert.equal(calls, 0); assert.equal(f.state.writes, 0); assert.equal(f.state.transactions, 0);
});

test('同 token 不可换签材料，验证钥只接受 Ed25519 public key', async () => {
  const f = store(), first = signed(); await f.verifier.prepare(first.lease);
  await f.verifier.prepare(first.lease);
  const changed = signed({ lease: { leaseId: 'other-signed-lease' } });
  await assert.rejects(f.verifier.prepare(changed.lease), error => error.code === 'version_conflict');
  assert.throws(() => createPlatformLocalLeaseVerifier({ coreId: 'probe', database: f.database,
    verificationKeys: new Map([['metadata-key', privateKey]]) }));
});

test('续签负证明以 NOWAIT 锁原水位并核原 operations，时间取数据库且不写业务或水位', async () => {
  const f = store(), value = signed(); await f.verifier.prepare(value.lease); const writes = f.state.writes;
  const read = async (tx, request, lease) => { assert.equal(request.operationId, value.request.operationId);
    assert.equal(lease.signature, value.lease.signature); assert.equal(typeof tx.$queryRaw, 'function');
    return original(value, 'not_recorded'); };
  assert.equal((await observe(f, value, read)).state, 'unknown');
  f.state.clock = Date.parse(value.lease.expiresAt);
  const result = await observe(f, value, read); CoreOriginalLeaseObservationSchema.parse(result);
  assert.equal(result.state, 'not_recorded'); assert.equal(result.observedAt, new Date(f.state.clock).toISOString());
  assert.equal(result.itemKey, value.request.itemKey); assert.equal(result.requestSha256, sha(value.request)); assert.equal(result.scopeSha256, sha(value.request.scope));
  assert.equal(f.state.writes, writes); assert(f.state.trace.some(text => text.endsWith('FOR UPDATE NOWAIT')));
});

test('未 prepare 的旧租约：表可读、DB过期与可信完整负观察共同证明原键未进入合法写事务', async () => {
  const f = store(), value = signed(); f.state.clock = Date.parse(value.lease.expiresAt);
  const result = await observe(f, value, async () => original(value, 'not_recorded'));
  assert.equal(result.state, 'not_recorded'); assert.equal(f.state.operation.size, 0); assert.equal(f.state.writes, 0);
  await assert.rejects(f.verifier.prepare(value.lease), error => error.code === 'lease_expired');
  await assert.rejects(f.check(value.request, value.lease), error => error.code === 'unknown');
  for (const evidence of [undefined, [], original(value, 'unknown'), original(value, 'not_recorded', { subjectId: 'other-subject' }),
    original(value, 'not_recorded', { itemKey: 'other-item' }),
    original(value, 'not_recorded', { requestSha256: sha('other-request') }),
    original(value, 'not_recorded', { scopeSha256: sha('other-scope') }),
    original(value, 'not_recorded', { fencingToken: 2 })])
    assert.equal((await observe(f, value, async () => evidence)).state, 'unknown');
});

test('缺表、NOWAIT忙锁或恢复源未就绪均unknown，不能把无行误作缺表或默认成功', async () => {
  const f = store(), value = signed(); f.state.clock = Date.parse(value.lease.expiresAt); let reads = 0;
  for (const code of ['42P01', '55P03']) {
    f.state.readFailure = code;
    assert.equal((await observe(f, value, async () => { reads++; return original(value, 'not_recorded'); })).state, 'unknown');
  }
  assert.equal(reads, 0); delete f.state.readFailure;
  assert.equal((await observe(f, value, async () => original(value, 'unknown'))).state, 'unknown');
  assert.equal((await observe(f, value, undefined)).state, 'unknown'); assert.equal(f.state.writes, 0);
});

test('已有原水位必须同时匹配request/scope/fencing/全签租约，冲突时不调用原结果读口', async () => {
  const f = store(), value = signed(); await f.verifier.prepare(value.lease); f.state.clock = Date.parse(value.lease.expiresAt);
  const [key, row] = [...f.state.operation][0]; let reads = 0;
  for (const changed of [{ itemKey: 'other-item' }, { requestSha256: sha('other-request') }, { scopeSha256: sha('other-scope') },
    { fencingToken: 2 }, { leaseSha256: sha('other-signed-lease') }]) {
    f.state.operation.set(key, { ...row, ...changed });
    assert.equal((await observe(f, value, async () => { reads++; return original(value, 'not_recorded'); })).state, 'unknown');
  }
  f.state.operation.set(key, row); assert.equal(reads, 0);
});

test('完整可信 recorded 在旧租约到期前后都只返回原观察，不续写或换键', async () => {
  const f = store(), value = signed(); await f.verifier.prepare(value.lease); const writes = f.state.writes;
  for (const clock of [f.state.clock, Date.parse(value.lease.expiresAt)]) {
    f.state.clock = clock; const result = await observe(f, value, async () => original(value, 'recorded'));
    assert.deepEqual(result, { ...original(value, 'recorded'), observedAt: new Date(clock).toISOString() });
  }
  assert.equal(f.state.writes, writes);
});

test('续签观察先绑定完整原request与lease，scope/subject改变时不发SQL或调用来源', async () => {
  const f = store(), value = signed(); let reads = 0;
  for (const request of [{ ...value.request, itemKey: 'other-item' }, { ...value.request, subjectId: 'other-subject' },
    { ...value.request, scope: { ...value.request.scope, container: { type: 'branch', id: 'other-scope' } } }]) {
    const result = await observeCoreLeaseOriginalForRenewal({ database: f.database, request, lease: value.lease,
      readOriginalIn: async () => { reads++; return original(value, 'not_recorded'); } });
    assert.equal(result.state, 'unknown');
  }
  assert.equal(f.state.reads, 0); assert.equal(f.state.writes, 0); assert.equal(reads, 0);
});

test('DDL 仅 Core 控制水位，所有表/约束名称 ASCII<=63 且显式命名', () => {
  for (const id of ['probe', 'a'.repeat(64), 'long-core-name-with-many-separated-segments-and-a-final-suffix']) {
    const ddl = postgresCoreLeaseWatermarkMigration(id), tables = [...ddl.matchAll(/CREATE TABLE "([^"]+)"/gu)];
    assert.equal(tables.length, 3); assert.doesNotMatch(ddl, /CREATE TABLE "(?:User|Tenant|Auth|platform_)/u);
    assert.doesNotMatch(ddl, /REFERENCES|\bpublic\./u);
    assert.match(ddl, /PRIMARY KEY \("tenantId","subjectId","principalKind","audience","operationId","itemKey"\)/u);
    for (const match of [...tables, ...ddl.matchAll(/CONSTRAINT "([^"]+)"/gu)]) {
      assert.match(match[1], /^[a-z0-9_]+$/u); assert(Buffer.byteLength(match[1]) <= 63);
    }
  }
});
