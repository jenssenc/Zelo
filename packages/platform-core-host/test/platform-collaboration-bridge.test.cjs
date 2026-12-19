'use strict';
/** 正式 platform-bridge 出口的受控编排回归。Mapping/Definition 沿原合同，
 * Bridge、委托、租约、存储运输使用明示 metadata 回调；不证明生产 Auth、Role 或 L2/L3 实境。
 * 无数据库、监听器、Client、临时文件或共享构建；Native 联验由对应作者维护。 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateKeyPairSync } = require('node:crypto');
const { CollaborationMappingSchema, CollaborationDefinitionSchema } = require('@rental-os/core-contracts/collaboration');
const { PLATFORM_BRIDGE_PROTOCOL, platformBridgeSha256, assertPlatformFactObservation,
  CoreExecutionLeaseRequestSchema, CoreExecutionLeaseSchema, PlatformBridgeError } = require('@rental-os/core-contracts/platform-bridge');
const { createPlatformCollaborationFact, createPlatformCollaborationOutboxBridge, createPlatformCollaborationTarget,
  createPlatformBridgeDataSource, createInProcessPlatformBridge } = require('@rental-os/platform-core-host/platform-bridge');
const { createPostgresCoreOutboxDispatcher } = require('@rental-os/core-host/postgres-outbox');
const { runWithRequestIdentity } = require('@rental-os/platform-server/request-identity');

const clone = value => structuredClone(value);
const { privateKey: signingKey } = generateKeyPairSync('ed25519');
const signal = () => new AbortController().signal;
const time = '2026-12-19T00:00:00.000Z';
function metadata() {
  const source = { tenantId: 'tenant-one', coreId: 'rental', objectType: 'order', objectId: 'order-one', revision: '7' };
  const target = { tenantId: 'tenant-one', coreId: 'crm', objectType: 'task', objectId: 'task-one', revision: '3' };
  const definition = CollaborationDefinitionSchema.parse({ id: 'order.follow-up', version: 1, title: '受控协作 metadata',
    source: { coreId: 'rental', implementationVersion: '1.0.0', objectType: 'order', fields: ['status'] },
    target: { coreId: 'crm', implementationVersion: '0.16.0', objectType: 'task', fields: ['status'] },
    steps: [{ id: 'step.one', title: '办理原步骤', trigger: { coreId: 'rental', type: 'order.recorded', version: 1 },
      action: { coreId: 'crm', id: 'crm.follow-up', version: 1 } }] });
  const mapping = CollaborationMappingSchema.parse({ id: 'mapping-one', tenantId: 'tenant-one', definitionId: definition.id,
    definitionVersion: definition.version, revision: 2, source, target, active: true,
    createdBy: 'user-one', updatedBy: 'user-one', createdAt: time, updatedAt: time, reason: '明确 metadata 关系' });
  const sourceObservation = { reference: source, fields: { status: 'recorded' } };
  const payload = { mappingId: mapping.id, subjectId: 'user-one', cachedActive: true, cachedMappingRevision: 1, cachedVersion: 'old-version' };
  const event = { eventId: 'event-one', tenantId: 'tenant-one', coreId: 'rental', operationId: 'operation-one',
    kind: 'order.recorded', itemKey: 'mapping-one:step.one', payload, payloadHash: platformBridgeSha256(payload),
    causalityChain: { rootEventId: 'event-one', causeEventId: null, depth: 0, eventIds: [] },
    state: 'leased', attempt: 1, nextAttemptAt: time, leaseOwner: 'metadata-worker', leaseUntil: time,
    fencingToken: 1, createdAt: time, deliveredAt: null, lastErrorCode: null,
    operationReceiptReference: 'rental.operation:operation-one', deliveryReceipt: null };
  return { source, target, definition, mapping, sourceObservation, event };
}

function orchestration(options = {}) {
  const initial = metadata(), state = { ...initial, sourceSha256: platformBridgeSha256(initial.sourceObservation),
    now: Date.now(), delegate: true, receiptRead: true, leaseRevision: 1, trace: [], issued: new Map(), issuedItems: new Map(),
    globalFencing: 0, mappings: new Map(),
    receipts: new Map(), writes: 0, commits: 0, reads: 0, coreTransactions: 0, activeCore: null,
    localEpoch: 0, localBinding: 0, localFencing: new Map(),
    afterWrite: options.afterWrite, receiptTransform: options.receiptTransform };
  const contextValue = request => ({ mapping: clone(state.mappings.get(request.parameters[1]) ?? state.mapping), definition: clone(state.definition),
    subjectId: 'user-one', sourceSha256: state.sourceSha256 });
  const backend = {
    async read(request) {
      assert.equal(state.activeCore, null, 'platform/RPC read must run before the Core transaction');
      state.trace.push('platform.current'); state.reads++;
      assert.equal(request.fact, 'platform.collaboration.current');
      assert.deepEqual(request.parameters, ['tenant-one', state.mappings.has(request.parameters[1]) ? request.parameters[1] : 'mapping-one', 'step.one', 'user-one']);
      if (!state.delegate) throw new PlatformBridgeError('denied', 'metadata 当前委托已撤回');
      const value = contextValue(request);
      return { protocol: PLATFORM_BRIDGE_PROTOCOL, targetVersion: request.targetVersion,
        requestSha256: platformBridgeSha256(request), sha256: platformBridgeSha256(value),
        observedAt: new Date(state.now).toISOString(), value };
    },
    async revalidate(request, previous) {
      assert.equal(state.activeCore, null, 'snapshot RPC cannot run inside the Core transaction');
      state.trace.push(state.activeCore ? 'snapshot.in-core' : 'snapshot.before-core');
      assertPlatformFactObservation(request, previous);
      if ((await backend.read(request)).sha256 !== previous.sha256) throw new PlatformBridgeError('version_conflict', 'metadata 当前映射或来源变化');
    },
    async issueLease(value) {
      assert.equal(state.activeCore, null, 'lease issuance cannot run inside the Core transaction');
      state.trace.push('lease.issue'); const request = CoreExecutionLeaseRequestSchema.parse(value);
      assert.equal(request.operationId, state.event.operationId); assert.equal(request.subjectId, 'user-one');
      assert.equal(typeof request.itemKey, 'string'); assert(request.itemKey.length);
      assert.equal(request.coreId, 'crm'); assert.equal(request.kind, 'crm.follow-up');
      assert.equal(request.payloadHash, platformBridgeSha256({ task: 'original-target' }));
      if (!state.delegate) throw new PlatformBridgeError('denied', 'metadata 当前委托已撤回');
      const originalKey = JSON.stringify([request.tenantId,request.subjectId,request.principalKind,request.audience,request.coreId,request.operationId,request.itemKey]);
      const existing = state.issuedItems.get(originalKey);
      if (existing) {
        if (existing.requestSha256 !== platformBridgeSha256(request)) throw new PlatformBridgeError('operation_conflict', 'metadata 原item不可改变签租约材料');
        return clone(state.issued.get(existing.leaseId).lease);
      }
      const mapping = [...state.mappings.values()].find(value =>
        value.target.objectId === request.object.objectId) ?? state.mapping;
      const lease = CoreExecutionLeaseSchema.parse({ leaseId: 'metadata-lease-' + (++state.globalFencing), tenantId: request.tenantId,
        principalKind: request.principalKind, audience: request.audience, authorityEpoch: state.leaseRevision,
        subjectId: request.subjectId, coreId: request.coreId, operationId: request.operationId, itemKey: request.itemKey, kind: request.kind,
        authorityRevision: platformBridgeSha256({ delegate: state.delegate, revision: state.leaseRevision }),
        bindingRevision: mapping.revision, targetVersion: request.targetVersion, payloadHash: request.payloadHash,
        requestSha256: platformBridgeSha256(request), scopeSha256: platformBridgeSha256(request.scope), issuedAt: new Date(state.now).toISOString(),
        expiresAt: new Date(state.now + 5000).toISOString(), fencingToken: state.globalFencing, keyId: 'metadata-key', signature: 'f'.repeat(128) });
      state.issued.set(lease.leaseId, { lease: clone(lease), revision: state.leaseRevision });
      state.issuedItems.set(originalKey, { requestSha256: lease.requestSha256, leaseId: lease.leaseId }); return lease;
    },
    async revalidateLease(lease) {
      assert.equal(state.activeCore, null, 'lease RPC cannot run inside the Core transaction');
      state.trace.push(state.activeCore ? 'lease.in-core' : 'lease.before-core');
      const original = state.issued.get(lease.leaseId);
      if (!original || !state.delegate || original.revision !== state.leaseRevision
        || platformBridgeSha256(original.lease) !== platformBridgeSha256(lease)) throw new PlatformBridgeError('version_conflict', 'metadata 原租约或当前委托变化');
      if (Date.parse(lease.expiresAt) <= state.now) throw new PlatformBridgeError('lease_expired', 'metadata 原租约已到期');
    }
  };
  const bridge = createInProcessPlatformBridge(backend);
  const localItemKey = lease => JSON.stringify([lease.tenantId,lease.subjectId,lease.principalKind,lease.audience,lease.coreId,lease.operationId,lease.itemKey]);
  const local = {
    async prepare(lease) {
      assert.equal(state.activeCore, null); state.trace.push('local.prepare');
      state.localEpoch = Math.max(state.localEpoch, lease.authorityEpoch);
      state.localBinding = Math.max(state.localBinding, lease.bindingRevision);
      state.localFencing.set(localItemKey(lease), Math.max(state.localFencing.get(localItemKey(lease)) ?? 0, lease.fencingToken));
    },
    async checkIn(tx, request, lease) {
      assert.equal(tx, state.activeCore); assert.equal(tx.owner, 'crm'); state.trace.push('local.checkIn');
      assert.equal(lease.requestSha256, platformBridgeSha256(request));
      assert.equal(lease.scopeSha256, platformBridgeSha256(request.scope));
      assert.equal(lease.itemKey, request.itemKey);
      if (lease.authorityEpoch !== state.localEpoch || lease.bindingRevision !== state.localBinding
        || lease.fencingToken !== state.localFencing.get(localItemKey(lease)))
        throw new PlatformBridgeError('version_conflict', 'metadata Core 本地单调水位变化');
      if (Date.parse(lease.expiresAt) <= state.now) throw new PlatformBridgeError('lease_expired', 'metadata Core 本地时钟确认已到期');
    }
  };
  const receiptKey = (event, stepId) => JSON.stringify([event.tenantId,event.coreId,event.operationId,event.eventId,event.itemKey,stepId]);
  let stagedReceipts;
  const database = { async $transaction(work, options) {
    assert.deepEqual(options, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
    assert.equal(state.activeCore, null); state.coreTransactions++;
    const tx = Object.freeze({ owner: 'crm', sequence: state.coreTransactions,
      $queryRaw: async () => { throw Error('metadata target must use its registered local callbacks'); },
      $executeRaw: async () => { throw Error('metadata target must use its registered local callbacks'); } });
    state.activeCore = tx; const staged = new Map(state.receipts); stagedReceipts = staged; state.trace.push('core.begin');
    try { const result = await work(tx); state.receipts = staged; state.commits++; state.trace.push('core.commit'); return result; }
    catch (error) { state.trace.push('core.rollback'); throw error; }
    finally { state.activeCore = null; stagedReceipts = undefined; }
  } };
  const target = createPlatformCollaborationTarget({ coreId: 'crm', database, local,
    async readOriginalIn(tx, event, stepId) {
      assert.equal(tx, state.activeCore); assert.equal(tx.owner, 'crm'); state.trace.push('receipt.local');
      return clone(stagedReceipts.get(receiptKey(event, stepId)));
    },
    async writeIn(tx, event, context) {
      assert.equal(tx, state.activeCore); assert.equal(tx.owner, 'crm');
      assert.equal(context.mapping.target.coreId, 'crm'); state.writes++; state.trace.push('target.write');
      let receipt = { eventId: event.eventId, tenantId: event.tenantId, coreId: event.coreId,
        operationId: event.operationId, kind: event.kind, itemKey: event.itemKey, payloadHash: event.payloadHash,
        receiptReference: 'crm.original:' + event.eventId + ':' + event.itemKey + ':' + context.stepId, committedAt: new Date(state.now).toISOString() };
      if (state.receiptTransform) receipt = state.receiptTransform(receipt);
      stagedReceipts.set(receiptKey(event, context.stepId), receipt);
      if (state.afterWrite) await state.afterWrite(state);
    },
    async readOriginal(event, currentBridge) {
      assert.equal(currentBridge, bridge); state.trace.push('receipt.original');
      if (!state.receiptRead) throw new PlatformBridgeError('denied', 'metadata 当前原收据读权已撤回');
      return clone(state.receipts.get(receiptKey(event, 'step.one')));
    }
  });
  const outboxBridge = createPlatformCollaborationOutboxBridge({
    locate(event) { state.trace.push('locator'); return { mappingId: event.payload.mappingId, stepId: 'step.one',
      principalKind: 'operator', audience: 'operator',
      subjectId: event.payload.subjectId, targetCoreId: 'crm', targetImplementationVersion: '0.16.0',
      sourceObject: clone(initial.source), sourceSha256: platformBridgeSha256(initial.sourceObservation),
      targetPayloadHash: platformBridgeSha256({ task: 'original-target' }) }; },
    bridgeForEvent() { return bridge; }, target
  });
  return { state, bridge, target, outboxBridge, event: initial.event };
}

function metadataDispatcher(event, bridge) {
  let current = clone(event); const trace = [];
  const outbox = {
    async claim(key, _owner, observation) {
      trace.push(observation ? 'claim.original' : 'claim.delivery');
      assert.deepEqual([key.eventId, key.operationId, key.itemKey], [current.eventId, current.operationId, current.itemKey]);
      if (observation ? current.state !== 'unknown' : !['pending', 'leased'].includes(current.state)) return null;
      if (!observation) current = { ...current, state: 'leased' };
      return clone(current);
    },
    async read() { return clone(current); },
    async startDispatch(value) { trace.push('startDispatch'); current = { ...value, state: 'dispatching' }; return clone(current); },
    async delivered(value, receipt) { trace.push('delivered'); current = { ...value, state: 'delivered', deliveryReceipt: receipt }; return clone(current); },
    async unknown(value, code) { trace.push('unknown'); current = { ...value, state: 'unknown', lastErrorCode: code }; return clone(current); },
    async defer(value, code) { trace.push('pending'); current = { ...value, state: 'pending', lastErrorCode: code }; return clone(current); },
    async reject(value, code) { trace.push('rejected'); current = { ...value, state: 'rejected', lastErrorCode: code }; return clone(current); }
  };
  return { dispatcher: createPostgresCoreOutboxDispatcher(outbox, bridge), trace };
}

function nativeFact(options = {}) {
  const initial = metadata(), state = { ...initial, now: Date.now(), active: null, transactions: 0, trace: [],
    delegate: true, member: true, grant: 'enabled', sourceReads: 0, mappingReads: 0 };
  const user = { id: 'user-one', tenantId: 'tenant-one', account: 'metadata-user', displayName: 'Metadata operator', roleIds: ['role-one'],
    scope: 'tenant', isPlatformAdmin: false, isSaasAdmin: false, isActive: true, mustChangePassword: false,
    permissions: ['crm:collaborate'], dataScope: 'all' };
  const query = (value, args) => ({ text: (Array.isArray(value) ? value : value.strings).join('?').replace(/\s+/gu, ' ').trim(),
    values: args.length ? args : value.values ?? [] });
  const database = { async $transaction(work, settings) {
    assert.deepEqual(settings, { isolationLevel: 'ReadCommitted', timeout: 10000 });
    assert.equal(state.active, null); const sequence = ++state.transactions;
    const tx = { owner: 'platform', sequence,
      async $queryRaw(value, ...args) {
        assert.equal(state.active, tx); const sql = query(value, args);
        if (sql.text.includes('FROM collaboration_mappings')) { state.mappingReads++; state.trace.push('mapping.' + sequence);
          assert.deepEqual(sql.values, ['tenant-one', 'mapping-one']); return state.mapping ? [{ value: clone(state.mapping) }] : []; }
        if (sql.text.includes('FROM "Tenant"')) return [{ id: 'tenant-one', status: 'active' }];
        if (sql.text.includes('FROM "User"')) return [{ roleId: 'role-one', isActive: true, isSaasAdmin: false }];
        if (sql.text.includes('FROM "UserRole"')) return [{ roleId: 'role-one' }];
        if (sql.text.includes('FROM "RolePermission"')) return [{ permissionId: 'permission-one' }];
        if (sql.text.includes('FROM "Role"')) return [{ id: 'role-one' }];
        if (sql.text.includes('FROM "Permission"')) return [{ id: 'permission-one' }];
        if (sql.text.includes('FROM auth_sessions')) return [{ id: 'session-one' }];
        if (sql.text.includes('FROM "platform_tenant_core_grants"')) {
          assert.deepEqual(sql.values, ['tenant-one', 'crm']); return [{ state: state.grant }];
        }
        throw Error('unsupported native metadata query');
      },
      async $executeRaw() { throw Error('fact read must not write metadata'); },
      authSession: { async findFirst() { assert.equal(state.active, tx); return { id: 'session-one', userId: user.id,
        audience: 'operator', currentWorkspaceId: null, revokedAt: null, expiresAt: new Date(state.now + 60000) }; } } };
    state.active = tx; state.trace.push('platform.begin.' + sequence);
    try { return await work(tx); } finally { state.active = null; state.trace.push('platform.end.' + sequence); }
  } };
  const users = { async findUserById(id, tx) { assert.equal(id, user.id); assert.equal(tx, state.active); return clone(user); } };
  const access = {
    async requireMemberRead(tx, current, coreId) { assert.equal(tx, state.active); assert.equal(current.id, user.id); assert.equal(coreId, 'crm');
      if (!state.member) throw new PlatformBridgeError('denied', 'metadata 当前成员已撤回'); },
    async requireBusinessAdmission(tx, coreId) { assert.equal(tx, state.active); assert.equal(coreId, 'crm'); }
  };
  const source = { coreId: 'rental', async read(request) {
    state.trace.push('source.read'); state.sourceReads++; assert.equal(state.active, null, 'enrich cannot hold the platform Tx');
    assert.deepEqual(request.actor, { tenantId: 'tenant-one', userId: 'user-one', audience: 'operator' });
    assert.equal(request.intent, 'read'); assert.equal(request.purpose, 'business'); assert.deepEqual(request.fields, ['status']);
    assert(!Object.hasOwn(request, 'transaction'));
    if (options.sourceRead) return options.sourceRead(state, request, user);
    return clone(initial.sourceObservation);
  } };
  const fact = createPlatformCollaborationFact({ coreId: 'crm', targetVersion: '0.16.0', permissionCodes: ['crm:collaborate'],
    definitions: { entries: [initial.definition], resolve(id, version) { return id === initial.definition.id && version === 1 ? clone(initial.definition) : undefined; } },
    sources: options.missingSource ? new Map() : new Map([['rental', source]]),
    requireDelegateIn: options.missingDelegate ? undefined : async (tx, current, mapping, definition, stepId) => {
      assert.equal(tx, state.active); state.trace.push('delegate.' + tx.sequence);
      assert.equal(current.id, 'user-one'); assert.equal(mapping.id, 'mapping-one'); assert.equal(definition.id, initial.definition.id); assert.equal(stepId, 'step.one');
      if (!state.delegate) throw new PlatformBridgeError('denied', 'metadata 当前委托已撤回');
    } });
  const backend = createPlatformBridgeDataSource({ database, users, access, facts: [fact], operations: [],
    leaseKeys: new Map([['metadata-key', signingKey]]), signingKeyId: 'metadata-key', now: () => state.now });
  const request = { tenantId: 'tenant-one', coreId: 'crm', targetVersion: '0.16.0', fact: 'platform.collaboration.current',
    parameters: ['tenant-one', 'mapping-one', 'step.one', 'user-one'] };
  const identity = { tenantId: user.tenantId, userId: user.id, audience: 'operator', isSaasAdmin: false,
    permissions: user.permissions, dataScope: user.dataScope, isPlatformAdmin: false,
    accessSession: { sessionId: 'session-one', expiresAt: Math.floor(state.now / 1000) + 60, workspaceId: null } };
  return { state, fact, backend, request, withIdentity: work => runWithRequestIdentity(identity, work) };
}

test('原 Mapping/Definition 严格合同拒绝跨租户或非法结构，旧事件只作为 locator', async () => {
  const initial = metadata();
  assert.throws(() => CollaborationMappingSchema.parse({ ...initial.mapping, source: { ...initial.source, tenantId: 'other-tenant' } }));
  assert.throws(() => CollaborationDefinitionSchema.parse({ ...initial.definition, arbitraryAuthority: true }));
  const f = orchestration(); f.event.payload.cachedActive = false; f.event.payload.cachedMappingRevision = 99;
  f.event.payloadHash = platformBridgeSha256(f.event.payload);
  const prepared = await f.outboxBridge.prepare(f.event, signal());
  assert.equal(prepared.state, 'ready'); assert.equal(prepared.lease.mapping.revision, 2);
  assert.equal(prepared.lease.lease.bindingRevision, 2); assert(f.state.trace.includes('platform.current'));
  const request = CoreExecutionLeaseRequestSchema.parse(prepared.lease.leaseRequest);
  assert.equal(request.principalKind, 'operator'); assert.equal(request.audience, 'operator');
  assert.equal(request.itemKey, f.event.itemKey); assert.equal(prepared.lease.lease.itemKey, f.event.itemKey);
  assert.deepEqual(request.object, f.state.mapping.target);
  assert.equal(request.authorityReference.eventId, f.event.eventId); assert.equal(request.authorityReference.stepId, 'step.one');
  assert.equal(request.authorityReference.sourceKey, prepared.lease.observation.sha256);
  assert.equal(prepared.lease.lease.requestSha256, platformBridgeSha256(request));
});

test('prepare 使用当前映射、来源摘要和委托，失配前不签租约', async () => {
  for (const change of [f => { f.state.mapping.id = 'other-mapping'; }, f => { f.state.sourceSha256 = 'e'.repeat(64); },
    f => { f.state.mapping.source.objectId = 'other-object'; }, f => { f.state.mapping.source.revision = '8'; },
    f => { f.state.mapping = null; }, f => { f.state.sourceSha256 = null; }]) {
    const f = orchestration(); change(f); const prepared = await f.outboxBridge.prepare(f.event, signal());
    assert.equal(prepared.state, 'unknown'); assert(!f.state.trace.includes('lease.issue')); assert.equal(f.state.writes, 0);
  }
  const disabled = orchestration(); disabled.state.mapping.active = false;
  assert.equal((await disabled.outboxBridge.prepare(disabled.event, signal())).state, 'rejected');
  const revoked = orchestration(); revoked.state.delegate = false;
  assert.deepEqual(await revoked.outboxBridge.prepare(revoked.event, signal()), { state: 'rejected', code: 'denied' });
  assert(!revoked.state.trace.includes('lease.issue'));
});

test('v1.4 目标只收到自己的 Tx，事务内前后只做 local.checkIn 且零平台/RPC', async () => {
  const f = orchestration(), prepared = await f.outboxBridge.prepare(f.event, signal());
  const result = await f.outboxBridge.send(f.event, prepared.lease, signal());
  assert.equal(result.state, 'delivered'); assert.equal(f.state.writes, 1); assert.equal(f.state.commits, 1);
  const trace = f.state.trace.slice(f.state.trace.indexOf('core.begin'));
  assert.deepEqual(trace, ['core.begin', 'local.checkIn', 'receipt.local',
    'target.write', 'receipt.local', 'local.checkIn', 'core.commit']);
});

test('prepare 后映射或租约变化阻断 send，不进入目标事务', async () => {
  for (const change of [f => { f.state.mapping.revision++; }, f => { f.state.sourceSha256 = 'e'.repeat(64); },
    f => { f.state.leaseRevision++; }, f => { f.state.now += 6000; }]) {
    const f = orchestration(), prepared = await f.outboxBridge.prepare(f.event, signal()); change(f);
    const refused = await f.outboxBridge.send(f.event, prepared.lease, signal());
    assert.equal(refused.state, 'not_dispatched'); assert(['version_conflict', 'lease_expired'].includes(refused.code));
    assert.equal(f.state.coreTransactions, 0); assert.equal(f.state.writes, 0);
  }
});

test('投递前明确撤权记为 rejected，版本冲突保留原事件待重试', async () => {
  const revoked = orchestration(); revoked.state.delegate = false;
  const refused = metadataDispatcher(revoked.event, revoked.outboxBridge);
  const denied = await refused.dispatcher.deliverOnce(revoked.event, 'metadata-worker', signal());
  assert.equal(denied.state, 'rejected'); assert.equal(denied.lastErrorCode, 'denied');
  assert.deepEqual(refused.trace, ['claim.delivery', 'rejected']);
  assert(!revoked.state.trace.includes('lease.issue')); assert.equal(revoked.state.coreTransactions, 0);

  for (const stage of ['revalidate', 'send']) {
    const f = orchestration(), original = f.outboxBridge[stage];
    const revision = f.state.mapping.revision; let conflicts = true;
    const delivery = metadataDispatcher(f.event, { ...f.outboxBridge, async [stage](...args) {
      if (conflicts) { f.state.mapping.revision++; conflicts = false; }
      try { return await original(...args); }
      finally { f.state.mapping.revision = revision; }
    } });
    const pending = await delivery.dispatcher.deliverOnce(f.event, 'metadata-worker', signal());
    assert.equal(pending.state, 'pending'); assert.equal(pending.lastErrorCode, 'version_conflict');
    assert.equal(f.state.coreTransactions, 0);
    assert.deepEqual(delivery.trace, stage === 'send'
      ? ['claim.delivery', 'startDispatch', 'pending'] : ['claim.delivery', 'pending']);
    const delivered = await delivery.dispatcher.deliverOnce(f.event, 'metadata-worker', signal());
    assert.equal(delivered.state, 'delivered'); assert.equal(f.state.writes, 1);
    assert.deepEqual([delivered.eventId, delivered.operationId, delivered.itemKey], [f.event.eventId, f.event.operationId, f.event.itemKey]);
  }
});

test('目标已提交但投递失应答，只读原收据并收敛 delivered', async () => {
  const f = orchestration();
  const { dispatcher, trace } = metadataDispatcher(f.event, { ...f.outboxBridge, async send(...args) {
    assert.equal((await f.outboxBridge.send(...args)).state, 'delivered');
    throw new PlatformBridgeError('unknown', 'metadata 目标应答丢失');
  } });
  const first = await dispatcher.deliverOnce(f.event, 'metadata-worker', signal());
  assert.equal(first.state, 'unknown'); assert.equal(f.state.commits, 1);
  assert.equal((await dispatcher.deliverOnce(f.event, 'metadata-worker', signal())).state, 'unknown');
  assert.equal((await dispatcher.reconcile(f.event, 'metadata-worker', signal())).state, 'delivered');
  assert.equal(f.state.writes, 1);
  assert.deepEqual(trace, ['claim.delivery', 'startDispatch', 'unknown', 'claim.delivery', 'claim.original', 'delivered']);
});

test('目标写入后本地水位改变仍在提交前拒绝，metadata Tx 不提交', async () => {
  for (const afterWrite of [state => { state.localBinding++; }, state => { state.localEpoch++; }]) {
    const f = orchestration({ afterWrite }), prepared = await f.outboxBridge.prepare(f.event, signal());
    await assert.rejects(f.outboxBridge.send(f.event, prepared.lease, signal()), error => error.code === 'version_conflict');
    assert.equal(f.state.writes, 1); assert.equal(f.state.commits, 0); assert.equal(f.state.receipts.size, 0);
    assert(f.state.trace.includes('core.rollback'));
  }
});

test('v1.4 在途有效短租约不在持锁期间远程追查平台变化', async () => {
  const f = orchestration({ afterWrite: state => { state.mapping.revision++; state.leaseRevision++; } });
  const prepared = await f.outboxBridge.prepare(f.event, signal());
  assert.equal((await f.outboxBridge.send(f.event, prepared.lease, signal())).state, 'delivered');
  assert.equal(f.state.commits, 1); assert(f.state.trace.includes('local.prepare'));
});

test('重复原 event/step 只读已有原收据，不再次调用领域写入', async () => {
  const f = orchestration(), prepared = await f.outboxBridge.prepare(f.event, signal());
  const first = await f.outboxBridge.send(f.event, prepared.lease, signal());
  const second = await f.outboxBridge.send(f.event, prepared.lease, signal());
  assert.deepEqual(second.receipt, first.receipt); assert.equal(f.state.writes, 1);
  assert.equal(f.state.receipts.size, 1); assert.equal(f.state.commits, 2);
});

test('同 operation 两个 Mapping 到同 targetCore 分项租约与原收据互不冲突，重复只核各自item', async () => {
  const f = orchestration(), firstMapping = clone(f.state.mapping),
    secondMapping = CollaborationMappingSchema.parse({ ...firstMapping, id: 'mapping-two',
      target: { ...firstMapping.target, objectId: 'task-two' } });
  f.state.mappings.set(firstMapping.id, firstMapping); f.state.mappings.set(secondMapping.id, secondMapping);
  const firstEvent = clone(f.event), secondPayload = { ...f.event.payload, mappingId: secondMapping.id },
    secondEvent = { ...clone(f.event), eventId: 'event-two', itemKey: 'mapping-two:step.one',
      payload: secondPayload, payloadHash: platformBridgeSha256(secondPayload) };
  assert.equal(firstEvent.operationId, secondEvent.operationId);
  const first = await f.outboxBridge.prepare(firstEvent, signal()), second = await f.outboxBridge.prepare(secondEvent, signal());
  assert.equal(first.state, 'ready'); assert.equal(second.state, 'ready');
  assert.equal(first.lease.lease.coreId, second.lease.lease.coreId);
  assert.equal(first.lease.lease.operationId, second.lease.lease.operationId);
  assert.equal(first.lease.leaseRequest.itemKey, firstEvent.itemKey); assert.equal(second.lease.leaseRequest.itemKey, secondEvent.itemKey);
  assert.notEqual(first.lease.lease.requestSha256, second.lease.lease.requestSha256);
  assert.notEqual(first.lease.lease.fencingToken, second.lease.lease.fencingToken);
  const firstReceipt = await f.outboxBridge.send(firstEvent, first.lease, signal()), secondReceipt = await f.outboxBridge.send(secondEvent, second.lease, signal());
  assert.equal(firstReceipt.state, 'delivered'); assert.equal(secondReceipt.state, 'delivered');
  assert.equal(firstReceipt.receipt.itemKey, firstEvent.itemKey); assert.equal(secondReceipt.receipt.itemKey, secondEvent.itemKey);
  assert.notEqual(firstReceipt.receipt.receiptReference, secondReceipt.receipt.receiptReference);
  const firstAgain = await f.outboxBridge.prepare(firstEvent, signal()), secondAgain = await f.outboxBridge.prepare(secondEvent, signal());
  assert.equal(firstAgain.lease.lease.leaseId, first.lease.lease.leaseId); assert.equal(secondAgain.lease.lease.leaseId, second.lease.lease.leaseId);
  assert.deepEqual((await f.outboxBridge.send(firstEvent, firstAgain.lease, signal())).receipt, firstReceipt.receipt);
  assert.deepEqual((await f.outboxBridge.send(secondEvent, secondAgain.lease, signal())).receipt, secondReceipt.receipt);
  await assert.rejects(f.target.commit({ ...firstEvent, itemKey: secondEvent.itemKey }, first.lease, signal()),
    error => error.code === 'version_conflict');
  assert.equal(f.state.writes, 2); assert.equal(f.state.receipts.size, 2); assert.equal(f.state.issuedItems.size, 2);
});

test('目标 Core/原操作或原收据失配拒绝消费', async () => {
  const f = orchestration(), prepared = await f.outboxBridge.prepare(f.event, signal());
  for (const context of [{ ...prepared.lease, lease: { ...prepared.lease.lease, coreId: 'other' } },
    { ...prepared.lease, lease: { ...prepared.lease.lease, operationId: 'other-operation' } }])
    await assert.rejects(f.target.commit(f.event, context, signal()), error => error.code === 'denied');
  await assert.rejects(f.target.commit(f.event, { ...prepared.lease, lease: { ...prepared.lease.lease, itemKey: 'other-item' } }, signal()),
    error => error.code === 'version_conflict');
  assert.equal(f.state.coreTransactions, 0);
  for (const change of [context => ({ ...context, mapping: { ...context.mapping, revision: context.mapping.revision + 1 } }),
    context => ({ ...context, definition: { ...context.definition, version: context.definition.version + 1 } }),
    context => ({ ...context, stepId: 'other-step' })]) {
    const changed = orchestration(), original = await changed.outboxBridge.prepare(changed.event, signal());
    await assert.rejects(changed.target.commit(changed.event, change(original.lease), signal()),
      error => ['version_conflict', 'operation_conflict', 'denied'].includes(error.code));
    assert.equal(changed.state.writes, 0); assert.equal(changed.state.commits, 0);
  }
  for (const receiptTransform of [value => ({ ...value, payloadHash: 'e'.repeat(64) }), value => ({ ...value, itemKey: 'other-step' })]) {
    const wrong = orchestration({ receiptTransform }), current = await wrong.outboxBridge.prepare(wrong.event, signal());
    await assert.rejects(wrong.outboxBridge.send(wrong.event, current.lease, signal()), error => error.code === 'unknown');
    assert.equal(wrong.state.commits, 0);
  }
});

test('unknown 只经 readOriginal 恢复，映射停用不签新租约或 send', async () => {
  const f = orchestration(), prepared = await f.outboxBridge.prepare(f.event, signal());
  await f.outboxBridge.send(f.event, prepared.lease, signal());
  f.state.mapping = null; f.state.delegate = false; f.state.trace.length = 0;
  const { dispatcher, trace } = metadataDispatcher({ ...f.event, state: 'unknown' }, f.outboxBridge);
  const recovered = await dispatcher.reconcile(f.event, 'metadata-worker', signal());
  assert.equal(recovered.state, 'delivered'); assert.deepEqual(f.state.trace, ['receipt.original']);
  assert.deepEqual(trace, ['claim.original', 'delivered']); assert.equal(f.state.writes, 1);
});

test('原收据缺失或读权撤回保持 unknown，无 send 或重新 prepare', async () => {
  for (const receiptRead of [true, false]) {
    const f = orchestration(); f.state.receiptRead = receiptRead;
    const { dispatcher } = metadataDispatcher({ ...f.event, state: 'unknown' }, f.outboxBridge);
    const result = await dispatcher.reconcile(f.event, 'metadata-worker', signal());
    assert.equal(result.state, 'unknown'); assert.deepEqual(f.state.trace, ['receipt.original']); assert.equal(f.state.writes, 0);
  }
});

test('createPlatformCollaborationFact enrich 在释放平台 Tx 后读取来源并执行第二次 native 检查', async () => {
  const f = nativeFact(), observed = await f.withIdentity(() => f.backend.read(f.request));
  assert.equal(observed.value.sourceSha256, platformBridgeSha256(metadata().sourceObservation));
  assert.equal(f.state.transactions, 2); assert.equal(f.state.mappingReads, 2); assert.equal(f.state.sourceReads, 1);
  assert.deepEqual(f.state.trace, ['platform.begin.1', 'mapping.1', 'delegate.1', 'platform.end.1', 'source.read',
    'platform.begin.2', 'mapping.2', 'delegate.2', 'platform.end.2']);
});

test('跨来源读取期间映射或委托改变，第二次 native 检查拒绝旧 snapshot', async () => {
  for (const change of [state => { state.mapping.revision++; }, state => { state.delegate = false; }]) {
    const f = nativeFact({ sourceRead(state) { change(state); return clone(metadata().sourceObservation); } });
    await assert.rejects(f.withIdentity(() => f.backend.read(f.request)), error => ['version_conflict', 'denied'].includes(error.code));
    assert.equal(f.state.transactions, 2); assert.equal(f.state.sourceReads, 1);
  }
});

test('delegate/sourceReader 必须明示，缺来源的 dispatcher 保持 unknown', async () => {
  const missingDelegate = nativeFact({ missingDelegate: true });
  await assert.rejects(missingDelegate.withIdentity(() => missingDelegate.backend.read(missingDelegate.request)), error => error.code === 'unavailable');
  assert.equal(missingDelegate.state.sourceReads, 0);
  const f = nativeFact({ missingSource: true }), original = orchestration();
  const bridge = createPlatformCollaborationOutboxBridge({ locate: () => ({ mappingId: 'mapping-one', stepId: 'step.one', subjectId: 'user-one',
    principalKind: 'operator', audience: 'operator',
    targetCoreId: 'crm', targetImplementationVersion: '0.16.0', sourceObject: clone(metadata().source),
    sourceSha256: platformBridgeSha256(metadata().sourceObservation), targetPayloadHash: platformBridgeSha256({ task: 'original-target' }) }),
    bridgeForEvent: () => createInProcessPlatformBridge(f.backend), target: original.target });
  const { dispatcher } = metadataDispatcher(original.event, bridge);
  const result = await f.withIdentity(() => dispatcher.deliverOnce(original.event, 'metadata-worker', signal()));
  assert.equal(result.state, 'unknown'); assert.equal(original.state.writes, 0); assert.equal(f.state.transactions, 1);

  f.state.mapping.active = false;
  const disabled = await f.withIdentity(() => bridge.prepare(original.event, signal()));
  assert.deepEqual(disabled, { state: 'rejected', code: 'current_mapping_disabled' });
  assert.equal(f.state.sourceReads, 0);
});
