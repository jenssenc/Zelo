'use strict';
/** Protocol tests use explicit transport/identity metadata; the adjacent PostgreSQL test exercises original Auth and pools. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { PLATFORM_BRIDGE_PROTOCOL, platformBridgeSha256, PlatformBridgeError, assertPlatformFactObservation } =
  require('@rental-os/core-contracts/platform-bridge');
const { createRemotePlatformBridge, createInProcessPlatformBridge, createPlatformBridgeEndpoint, createPlatformBridgeHttpHandler,
  readPlatformBridgeMigration } =
  require('@rental-os/platform-core-host/platform-bridge');

test('embedded platform bridge migration matches canonical SQL file byte-for-byte without runtime file reads', () => {
  const expected = readFileSync(resolve(__dirname, '../migrations/001-platform-bridge.sql'));
  const migration = readPlatformBridgeMigration();
  assert.deepEqual(migration.sql, expected);
  assert.equal(migration.sha256, 'e2fc45cbdebf0def7dbb5725e605fc22351225d2ed48368dbaeec6124de4061f');
});

function fixture(options = {}) {
  let now = Date.now(), reads = 0, authReads = 0;
  const nonces = new Set(), node = { nodeId: 'test-node', keyId: 'test-key', secret: Buffer.alloc(32, 37), coreIds: ['crm'] };
  const request = { tenantId: 'tenant-one', coreId: 'crm', targetVersion: '0.16.0', fact: 'crm.current', parameters: ['tenant-one', 'user-one'] };
  const backend = { async read(input) {
    reads++;
    const value = { revision: reads, state: 'active' };
    return { protocol: PLATFORM_BRIDGE_PROTOCOL, targetVersion: input.targetVersion, requestSha256: platformBridgeSha256(input),
      sha256: platformBridgeSha256(value), observedAt: new Date(now).toISOString(), value, ...options.observation };
  }, async revalidate(input, previous) {
    assertPlatformFactObservation(input, previous);
    if ((await this.read(input)).sha256 !== previous.sha256) throw new PlatformBridgeError('version_conflict', 'changed');
  }, async issueLease() { throw new PlatformBridgeError('unavailable', 'explicitly absent in protocol fixture'); },
    async revalidateLease() { throw new PlatformBridgeError('unavailable', 'explicitly absent in protocol fixture'); } };
  const endpoint = createPlatformBridgeEndpoint({ backend, nodes: options.nodes ?? [node], now: () => now,
    replay: { async consume(value) { const key = JSON.stringify([value.nodeId, value.requestId]);
      if (nonces.has(key)) return false; nonces.add(key); return true; } },
    async withAuthorization(authorization, work) { authReads++;
      if (authorization !== 'Bearer synthetic-transport-proof') throw new PlatformBridgeError('denied', 'fixture proof invalid');
      return work(); } });
  const remote = (fetcher = async (url, init) => endpoint(new Request(url, init)), extra = {}) => createRemotePlatformBridge({
    endpoint: 'http://127.0.0.1/internal/platform/bridge', allowLoopbackHttp: true, node,
    authorization: () => 'Bearer synthetic-transport-proof', now: () => now, fetcher, ...extra });
  return { node, request, backend, endpoint, remote, tick: value => { now += value; }, counts: () => ({ reads, authReads }) };
}

test('remote and in-process ports bind the same protocol, request and observation hashes', async () => {
  const f = fixture();
  const result = await f.remote().read(f.request);
  assert.equal(result.requestSha256, platformBridgeSha256(f.request));
  assert.equal(result.value.state, 'active');
  const local = await createInProcessPlatformBridge(f.backend).read(f.request);
  assert.equal(local.requestSha256, result.requestSha256);
  await assert.rejects(() => f.remote().revalidate(f.request, result), error => error.code === 'version_conflict');
});

test('mutated body, authorization, stale proof and replay are rejected before a second fact read', async () => {
  const f = fixture(); let captured;
  await f.remote(async (url, init) => { captured = { url, init }; return f.endpoint(new Request(url, init)); }).read(f.request);
  assert.equal(f.counts().reads, 1);
  const replay = await f.endpoint(new Request(captured.url, captured.init)); assert.equal(replay.status, 403);
  const changed = JSON.parse(captured.init.body); changed.request.tenantId = 'other-tenant';
  assert.equal((await f.endpoint(new Request(captured.url, { ...captured.init, body: JSON.stringify(changed) }))).status, 403);
  const headers = new Headers(captured.init.headers); headers.set('authorization', 'Bearer other-proof');
  assert.equal((await f.endpoint(new Request(captured.url, { ...captured.init, headers }))).status, 403);
  f.tick(11000);
  assert.equal((await f.endpoint(new Request(captured.url, captured.init))).status, 401);
  assert.equal(f.counts().reads, 1);
});

test('node/key tuple boundaries and Core permissions are exact', async () => {
  const f = fixture(); const other = { ...f.node, nodeId: 'a:b', keyId: 'c' };
  const endpoint = createPlatformBridgeEndpoint({ backend: f.backend, nodes: [other], replay: { consume: async () => true },
    withAuthorization: async (_authorization, work) => work() });
  const remote = f.remote(async (url, init) => { const headers = new Headers(init.headers);
    headers.set('x-zelo-node-id', 'a'); headers.set('x-zelo-key-id', 'b:c');
    return endpoint(new Request(url, { ...init, headers })); }, { node: other });
  await assert.rejects(() => remote.read(f.request), error => error.code === 'denied');
  await assert.rejects(() => f.remote().read({ ...f.request, coreId: 'multimodal' }), error => error.code === 'denied');
  assert.equal(f.counts().reads, 0);
});

test('a changed or misbound signed response cannot release facts', async () => {
  const f = fixture();
  await assert.rejects(() => f.remote(async (url, init) => { const original = await f.endpoint(new Request(url, init));
    const body = await original.json(); body.value.value.state = 'forged';
    return new Response(JSON.stringify(body), { status: original.status, headers: original.headers });
  }).read(f.request), error => error.code === 'denied');
  for (const observation of [{ targetVersion: 'other-version' }, { requestSha256: '0'.repeat(64) }, { sha256: '0'.repeat(64) }]) {
    const bad = fixture({ observation });
    await assert.rejects(() => bad.remote().read(bad.request), error => error.code === 'version_conflict');
  }
});

test('bridge request values reject SQL/Date/function/getters and unsafe integers without invoking behavior', async () => {
  const f = fixture(); let invoked = 0;
  const object = {}; Object.defineProperty(object, 'value', { enumerable: true, get() { invoked++; return 1; } });
  const array = []; Object.defineProperty(array, 0, { enumerable: true, get() { invoked++; return 1; } });
  for (const value of [object, array]) assert.throws(() => platformBridgeSha256(value));
  assert.equal(invoked, 0);
  for (const value of [new Date(), () => 1, Number.MAX_SAFE_INTEGER + 1, NaN, { sql: () => 'SELECT' }])
    await assert.rejects(() => f.remote().read({ ...f.request, parameters: [value] }));
  assert.equal(f.counts().reads, 0);
});

test('native HTTP mount verifies real bytes and closes the owned listener', async () => {
  const f = fixture(), server = createServer(createPlatformBridgeHttpHandler(f.endpoint));
  try {
    server.listen(0, '127.0.0.1'); await once(server, 'listening');
    const endpoint = 'http://127.0.0.1:' + server.address().port + '/internal/platform/bridge';
    const remote = f.remote(fetch, { endpoint });
    assert.equal((await remote.read(f.request)).value.state, 'active');
    const unknown = await fetch(endpoint.replace('/internal/platform/bridge', '/other'), { method: 'POST', body: '{}' });
    assert.equal(unknown.status, 404);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
