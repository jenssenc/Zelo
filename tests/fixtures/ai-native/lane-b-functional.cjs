'use strict';
const h = require('./knowledge-service.cjs');
const { dbFactory } = require('./knowledge-persistent-content.cjs');
const assert = require('node:assert/strict');
const { PlatformOperationLogService } = h.loadPackage('@rental-os/platform-server/operation-log');
const { retentionModelTools } = h.loadRuntime('privacy/retention-model-sources');

// 只提供测试经营空间的行和原事务中的查询结果，保留真实授权、保留检查及收据逻辑。
function retentionStore(db, match) {
  const clone = structuredClone;
  const owner = { tenantId: 'tenant-1', workspaceId: 'space-1' };
  const scope = { ...owner, id: 'scope-1', kind: 'WORKSPACE', scopeKey: 'workspace:8:tenant-1:7:space-1' };
  db.aiScope = { async findFirst({ where }) { return match(scope, where) ? clone(scope) : null; } };
  db.$queryRaw = async query => {
    const sql = query.sql.replace(/\s+/g, ' ').trim();
    if (sql === 'SELECT id FROM "Tenant" WHERE id=? FOR SHARE') {
      assert.deepEqual(query.values, [owner.tenantId]);
      return [{ id: owner.tenantId }];
    }
    const policyTable = new Map([
      ['SELECT id FROM ai_knowledge_policy_management_authorities WHERE id = ? FOR UPDATE', db.aiKnowledgePolicyManagementAuthority],
      ['SELECT id FROM ai_knowledge_policy_preparations WHERE id = ? FOR UPDATE', db.aiKnowledgePolicyPreparation],
    ]).get(sql);
    if (policyTable) {
      assert.equal(query.values.length, 1);
      const row = await policyTable.findFirst({ where: { id: query.values[0] } });
      return row ? [{ id: row.id }] : [];
    }
    if (sql === 'SELECT id FROM file_upload_sessions WHERE "tenantId"=? AND id=? FOR UPDATE'
      || sql === 'SELECT id FROM "FileAsset" WHERE "tenantId"=? AND id=? FOR UPDATE') {
      const [tenantId, id] = query.values;
      assert.equal(tenantId, owner.tenantId);
      const table = sql.includes('file_upload_sessions') ? db.fileUploadSession : db.fileAsset;
      const row = await table.findFirst({ where: { tenantId, id } });
      return row ? [{ id: row.id }] : [];
    }
    assert.equal(sql, "SELECT id FROM ai_scopes WHERE id = ? AND kind = 'workspace' AND \"tenantId\" = ? AND \"workspaceId\" = ? FOR UPDATE");
    assert.deepEqual(query.values, [scope.id, owner.tenantId, owner.workspaceId]);
    return [{ id: scope.id }];
  };
  // The lifecycle fixture has no tasks, effect reservations or copied model inputs.
  const empty = where => ({ async findMany(input) {
    assert.deepEqual(input.where, where);
    assert.equal(input.take, 51);
    return [];
  } });
  const open = statuses => ({ scopeId: scope.id, status: { in: statuses } });
  db.aiTask = empty({ scopeId: scope.id, status: { notIn: ['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'CANCELLED'] } });
  db.aiStep = empty({ scopeId: scope.id, OR: [{ status: { in: ['RUNNING', 'UNKNOWN'] } }, { effect: 'POSSIBLE' }] });
  db.aiApprovalConsumption = empty(open(['RESERVED', 'UNKNOWN']));
  db.aiTaskExecutionCharge = empty(open(['RESERVED', 'UNKNOWN']));
  db.aiBudgetReservation = empty({ ...open(['reserved', 'pending_reconciliation']), scopeKind: 'WORKSPACE' });
  db.aiInvocationAdmission = empty({ ...owner, status: { notIn: ['completed', 'cancelled', 'revoked'] } });
  db.aiUsageReservation = empty({ ...owner, status: { in: ['reserved', 'unknown', 'pending_reconciliation'] } });
  db.aiTaskActionInput = empty({ scopeId: scope.id, toolCode: { in: [...retentionModelTools] } });
  db.aiKnowledgeChunk.deleteMany = async ({ where }) => {
    const documentId = where.version.documentId;
    assert.ok(db.state.documents.has(documentId));
    assert.deepEqual(where, { version: { documentId, document: owner } });
    const document = db.state.documents.get(where.version.documentId);
    let count = 0;
    for (const [id, chunk] of db.state.chunks) {
      if (document && match(document, owner) && db.state.versions.get(chunk.versionId)?.documentId === document.id) {
        db.state.chunks.delete(id);
        count++;
      }
    }
    return { count };
  };
  db.aiDataErasure.updateMany = async ({ where, data }) => {
    const row = db.state.erasures.get(where.id);
    if (!row || !match(row, where)) return { count: 0 };
    assert.equal(data.state, 'erased');
    assert.deepEqual(data.revision, { increment: 1 });
    Object.assign(row, { state: data.state, erasedAt: clone(data.erasedAt), revision: row.revision + 1 });
    return { count: 1 };
  };
}

exports.fixture = () => {
  const f = h.harness(), db = dbFactory();
  // Explicit synthetic business-binding dependency, never a production grant.
  f.files.assertBound = async (context, input) => {
    if (context.scope.kind !== 'workspace' || context.scope.tenantId !== 'tenant-1'
      || context.scope.workspaceId !== input.workspaceId || !input.attachmentId || !input.documentId) {
      throw new (h.load('knowledge-errors').KnowledgeError)('unavailable');
    }
  };
  const owner = { tenantId: 'tenant-1', workspaceId: 'space-1' };
  db.state.audit = [];
  db.operationLog = { async create({ data }) {
    assert.equal(data.tenantId, owner.tenantId);
    assert.equal(data.workspaceId, owner.workspaceId);
    assert.equal(data.userId, 'user-1');
    db.state.audit.push(structuredClone(data));
  } };
  const operationLogs = new PlatformOperationLogService(db);
  const flags = { active: true, workspaceId: 'space-1' };
  const user = { id: 'user-1', tenantId: 'tenant-1', isActive: true, isSaasAdmin: false,
    permissions: ['synthetic-policy'], dataScope: 'all', locationScope: { mode: 'all', locationIds: [] } };
  const matches = (row, where) => Object.entries(where).every(([k, v]) => v && typeof v === 'object'
    ? ('gt' in v ? row[k] > v.gt : 'in' in v ? v.in.includes(row[k]) : false) : row[k] === v);
  retentionStore(db, matches);
  const list = map => async ({ where, take, select }) => [...map.values()].filter(row => matches(row, where))
    .sort((a, b) => a.id < b.id ? -1 : a.id === b.id ? 0 : 1).slice(0, take)
    .map(row => structuredClone(select ? Object.fromEntries(Object.keys(select).filter(k => select[k]).map(k => [k, row[k]])) : row));
  db.aiKnowledgePolicyManagementOperation = { findFirst: async () => null };
  db.aiKnowledgeDocument.findMany = list(db.state.documents);
  db.aiStructuredMemory.findMany = list(db.state.memories);
  const identity = {
    auth: { resolveAccessContext: async () => ({ user: { ...user, isActive: flags.active }, tenantUser: user, workspaceValid: true, workspaceId: flags.workspaceId }) },
    credentials: { current: async () => ({ authorization: 'synthetic-session', requestId: 'request-1', audience: 'operator' }) }
  };
  return { f, db, flags, identity, operationLogs, ports: { db, ...identity, authorization: f.authorization, clock: f.clock, files: f.files } };
};
exports.h = h;
