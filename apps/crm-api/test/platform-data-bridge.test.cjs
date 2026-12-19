"use strict";
/** v1.3 需求 7.4/7.5 CRM 平台事实桥接端口与独立来源故障回归（PG-04）。
 * 验证 CRM 宿主通过正式 CrmPlatformDataFactory 端口隔离平台表访问：
 * 非事务根句柄拒绝锁定、参数缺项 fail closed、独立平台来源故障如实拒绝不返回伪空数组。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createCrmPlatformData } = require("../dist/crm-platform-data.js");

test("CRM 平台事实端口对根客户端非事务锁定 fail closed 并校验参数完整性", async () => {
  const factory = createCrmPlatformData();
  const rootClient = {
    $transaction: async () => undefined,
    $queryRaw: async () => [],
  };
  const rootPort = factory(rootClient);
  await assert.rejects(
    () => rootPort.lockServiceMember({ tenantId: "t1", userId: "u1" }, async () => null),
    /服务读取必须在原事务内/u
  );
  const txPort = factory({ $queryRaw: async () => [] });
  await assert.throws(() => txPort.readCrmMemberAssignment(["only-one"]), /CRM公共事实参数不完整/u);
  await assert.throws(() => txPort.readPlatformFact(["only-one"]), /CRM公共事实参数不完整/u);
  await assert.throws(() => txPort.readAutomationEvent(["only-one"]), /CRM公共事实参数不完整/u);
  await assert.throws(() => txPort.readCollaborationSteps(["only-one"]), /CRM公共事实参数不完整/u);
});

test("CRM 平台事实端口发送 PG 17 双引号参数化 SQL 且平台源故障时 fail closed 绝不返回空结果", async () => {
  const queries = [];
  const tx = {
    $queryRaw: async query => {
      queries.push({ sql: query.sql.replace(/\s+/gu, " ").trim(), values: query.values });
      return [{ state: "enabled", revision: 3n, operationId: "op-1" }];
    },
  };
  const port = createCrmPlatformData()(tx);
  const grant = await port.readPlatformFact(["tenant-1", "crm"]);
  assert.equal(grant[0].state, "enabled");
  assert.match(queries[0].sql, /FROM "platform_tenant_core_grants"/u);
  assert.deepEqual(queries[0].values, ["tenant-1", "crm"]);

  const outageTx = {
    $queryRaw: async () => { throw new Error("ECONNREFUSED platform-db"); },
  };
  const outagePort = createCrmPlatformData()(outageTx);
  await assert.rejects(() => outagePort.readPlatformFact(["tenant-1", "crm"]), /ECONNREFUSED platform-db/u);
  await assert.rejects(() => outagePort.readCrmMemberAssignment(["tenant-1", "user-1"]), /ECONNREFUSED platform-db/u);
  await assert.rejects(() => outagePort.readAutomationEvent(["tenant-1", "evt-1"]), /ECONNREFUSED platform-db/u);
  await assert.rejects(() => outagePort.readCollaborationSteps(["tenant-1", "exec-1"]), /ECONNREFUSED platform-db/u);
});

const { empty, join, sqltag: sql } = require("@prisma/client/runtime/library");
const { PLATFORM_BRIDGE_PROTOCOL, PlatformBridgeError, platformBridgeValue, platformBridgeSha256,
  assertPlatformFactObservation } = require("@rental-os/core-contracts/platform-bridge");
const { createCrmPlatformFactHandlers } = require("../dist/crm-platform-data.js");
function factBridge(platform, hooks = {}) {
  const handlers = createCrmPlatformFactHandlers(platform);
  const bridge = {
    async read(request) {
      hooks.read?.(request);
      const handler = handlers[request.fact]; assert.equal(typeof handler, "function");
      const value = platformBridgeValue(await handler(request));
      return { protocol: PLATFORM_BRIDGE_PROTOCOL, targetVersion: request.targetVersion,
        requestSha256: platformBridgeSha256(request), sha256: platformBridgeSha256(value),
        observedAt: "2026-12-19T00:00:00.000Z", value };
    },
    async revalidate(request, previous) {
      hooks.revalidate?.(request);
      const actual = assertPlatformFactObservation(request, await bridge.read(request));
      if (actual.sha256 !== previous.sha256) throw new PlatformBridgeError("version_conflict", "平台事实在复读时变化");
    },
  };
  return bridge;
}
function platformOnly(query) { assert.doesNotMatch(query.sql, /"crm_[a-z_]+"/u); }
function coreOnly(query) { assert.doesNotMatch(query.sql, /"(?:automation_[a-z_]+|AsyncJob|platform_[a-z_]+|User|Tenant)"/u); }

test("CRM 独立平台桥只接登记 fact，版本/摘要错误与缺源拒绝且不回落 Core 库", async () => {
  const core = { $queryRaw: async () => { throw new Error("不得回落 Core 库"); } };
  const platform = { $queryRaw: async query => { platformOnly(query); return [{ state: "enabled", revision: 3n, operationId: "op-1" }]; } };
  const bridge = factBridge(platform), port = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge }))(core);
  assert.deepEqual(await port.readPlatformFact(["t1", "crm"]), [{ state: "enabled", revision: 3n, operationId: "op-1" }]);
  const versions = [], binding = { targetVersion: "crm-0.16.0", tenantId: "t1" };
  binding.bridge = factBridge(platform, { read: request => { versions.push(request.targetVersion); binding.targetVersion = "other"; binding.tenantId = "t2"; } });
  const pinned = createCrmPlatformData(() => binding)(core);
  await pinned.readPlatformFact(["t1", "crm"]); await pinned.readPlatformFact(["t1", "crm"]);
  assert.ok(versions.every(value => value === "crm-0.16.0"));
  const missing = createCrmPlatformData(() => undefined)(core);
  assert.throws(() => missing.readPlatformFact(["t1", "crm"]), /平台事实来源不可用/u);
  for (const override of [{ targetVersion: "other" }, { sha256: "0".repeat(64) }, { requestSha256: "0".repeat(64) }]) {
    const broken = { ...bridge, read: async request => ({ ...await bridge.read(request), ...override }) };
    const bad = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge: broken }))(core);
    await assert.rejects(() => bad.readPlatformFact(["t1", "crm"]), /协议、版本或摘要/u);
  }
  await assert.rejects(() => bridge.read({ tenantId: "t1", coreId: "crm", targetVersion: "crm-0.16.0",
    fact: "crm.readPlatformFact", parameters: ["t2", "crm"] }), /平台事实来源不可用/u);
});

test("CRM 执行列表在 Core 过滤之后补足分页，保留状态、双游标、归属与归档条件", async () => {
  const requests = [], localQueries = []; let request;
  const candidates = [9, 8, 7, 6, 5].map(n => ({ id: "execution-" + n, customerId: n === 9 ? null : n === 8 ? "null" : "customer-" + n,
    createdAt: "2026-12-19T00:00:0" + n + ".000Z" }));
  const platform = { $queryRaw: async query => {
    platformOnly(query); assert.match(query.sql, /ORDER BY j\."createdAt" DESC,e\.id DESC/u);
    assert.match(query.sql, /"delegateUserId"/u); assert.match(query.sql, /j\.status=/u);
    const before = request.parameters[4], id = request.parameters[5], limit = request.parameters[6];
    return candidates.filter(row => before === null || row.createdAt < before || row.createdAt === before && row.id < id).slice(0, limit);
  } };
  const core = { $queryRaw: async query => {
    coreOnly(query); localQueries.push(query);
    if (query.sql.includes('"crm_first_followup_rules"')) return [{ ruleId: "rule-1" }];
    assert.match(query.sql, /"crm_customers"/u); assert.match(query.sql, /mergedIntoId/u); assert.match(query.sql, /archived=FALSE/u);
    return [8, 6, 5].map(n => n === 8 ? "null" : "customer-" + n).filter(id => query.values.includes(id)).map(id => ({ id }));
  } };
  const bridge = factBridge(platform, { read: value => { request = value; requests.push(value); } });
  const port = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge }))(core);
  const at = new Date("2026-12-20T00:00:00.000Z"), before = { createdAt: at.toISOString(), id: "execution-10" };
  assert.deepEqual(await port.readPlatformFact2(["t1", "owner", "delegate", "owner", false, "pending", "pending", before, 3]),
    [{ id: "execution-8" }, { id: "execution-6" }, { id: "execution-5" }]);
  assert.deepEqual(requests[0].parameters, ["t1", "delegate", ["rule-1"], "pending", at.toISOString(), "execution-10", 3]);
  assert.equal(requests[1].parameters[5], "execution-7");
  assert.ok(localQueries.some(query => query.values.includes("owner")));
  for (const value of requests.flatMap(row => row.parameters)) assert.equal(value instanceof Date, false);
  await assert.rejects(() => port.readPlatformFact2(["t1", "owner", "delegate", "owner", false, null, null, sql`OR TRUE`, 3]), /平台事实来源不可用/u);
  await assert.rejects(() => port.readPlatformFact2(["t1", "owner", "delegate", "owner", false, null, null, empty, 3]), /平台事实来源不可用/u);
});

test("CRM 原事件保留与共享成员分别读本地收据和平台账，缺分配保持左联接的 null", async () => {
  let request;
  const platform = { $queryRaw: async query => {
    platformOnly(query);
    if (request.fact === "crm.eventExecutionsPage") return [{ id: "e1" }, { id: "e2" }];
    return [{ memberId: "m1", revision: 7n }];
  } };
  const shares = [{ memberId: "m1", ownerId: "owner", assignmentRevision: 7n, enabled: true, revision: 2n },
    { memberId: "m2", ownerId: "owner", assignmentRevision: 4n, enabled: true, revision: 1n }];
  const core = { $queryRaw: async query => {
    coreOnly(query);
    if (query.sql.includes('"crm_automation_execution_operations"')) { assert.ok(query.values.includes("e2")); return [{ id: "operation-2" }]; }
    assert.match(query.sql, /ORDER BY member_id LIMIT/u); assert.deepEqual(query.values, ["t1", "customer", "m0", null, null, 3]);
    return shares;
  } };
  const bridge = factBridge(platform, { read: value => { request = value; } }), port = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge }))(core);
  assert.deepEqual(await port.readPlatformFact3(["t1", "event"]), [{ id: "operation-2" }]);
  const result = await port.readPlatformFact4(["crm", "t1", "customer", "m0", null, null, 3]);
  assert.equal(Number(result[0].memberRevision), 7); assert.equal(result[1].memberRevision, null);
  assert.deepEqual(result.map(({ memberRevision, ...row }) => row), shares);
});

test("CRM 触达待核沿原意图/运行/反馈及规则执行判断，平台断线不能合成无依赖", async () => {
  let pending = true;
  const platform = { $queryRaw: async query => { platformOnly(query); assert.match(query.sql, /NOT IN \('success','failed','denied','cancelled','skipped'\)/u); return [{ pending }]; } };
  const core = { $queryRaw: async query => {
    coreOnly(query);
    if (query.sql.includes('"crm_outreach_rule_requests"')) return [{ ruleId: "rule", enabled: false }];
    for (const table of ["crm_outreach_intents", "crm_outreach_deliveries", "crm_outreach_runs", "crm_outreach_feedback_pending"]) assert.ok(query.sql.includes('"' + table + '"'));
    return [{ pending: false }];
  } };
  const parameters = [true, "t1", "customer", true, true, "t1", "customer", true, "t1", "customer", true, "t1", "customer"];
  const port = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge: factBridge(platform) }))(core);
  assert.deepEqual(await port.readPlatformFact5(parameters), [{ pending: true }]); pending = false;
  assert.deepEqual(await port.readPlatformFact5(parameters), [{ pending: false }]);
  const outage = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge: factBridge({ $queryRaw: async () => { throw new Error("ECONNREFUSED platform-db"); } }) }))(core);
  await assert.rejects(() => outage.readPlatformFact5(parameters), /ECONNREFUSED platform-db/u);
});

test("CRM 移除计数覆盖四类本地规则且租户过滤在平台端保持，执行 ID 仅接受原生字符串数组", async () => {
  let request;
  const platform = { $queryRaw: async query => {
    platformOnly(query);
    if (request.fact === "crm.readPlatformFact8") { assert.deepEqual(request.parameters, ["t1", ["customer-1", "customer-2"]]); return [{ pending: true }]; }
    assert.match(query.sql, /jsonb_to_recordset/u); assert.match(query.sql, /"dispatchedAt" IS NOT NULL/u);
    assert.match(query.sql, /e\."tenantId"=/u); assert.equal(request.parameters[0], false); assert.equal(request.parameters[1], "t1");
    assert.deepEqual(request.parameters[2], [{ tenantId: "t1", ruleId: "rule-a" }, { tenantId: "t1", ruleId: "rule-b" }]);
    return [{ total: 3, unresolved: 2 }];
  } };
  const core = { $queryRaw: async query => {
    coreOnly(query);
    for (const table of ["crm_first_followup_rules", "crm_outreach_rule_requests", "crm_customer_segment_versions", "crm_maintenance_recipe_versions"]) assert.ok(query.sql.includes('"' + table + '"'));
    assert.match(query.sql, /WHERE tenant_id=/u); return [{ tenantId: "t1", ruleId: "rule-a" }, { tenantId: "t1", ruleId: "rule-b" }];
  } };
  const bridge = factBridge(platform, { read: value => { request = value; } }), port = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge }))(core);
  assert.deepEqual(await port.readPlatformFact7([false, "t1"]), [{ total: 3, unresolved: 2 }]);
  assert.deepEqual(await port.readPlatformFact8(["t1", ["customer-1", "customer-2"]]), [{ pending: true }]);
  assert.throws(() => port.readPlatformFact8(["t1", join(["customer-1", "customer-2"])]), /平台事实来源不可用/u);
  assert.throws(() => port.readPlatformFact8(["t1", sql`SELECT id FROM "User"`]), /平台事实来源不可用/u);
});

test("CRM 拼接期间平台或本地范围改变会拒绝原结果，L1 五处同样没有跨界 SQL", async () => {
  let changed = false;
  const shares = () => [{ memberId: "m1", ownerId: "owner", assignmentRevision: 1n, enabled: true, revision: changed ? 2n : 1n }];
  const core = { $queryRaw: async query => { coreOnly(query); const result = shares(); changed = true; return result; } };
  const platform = { $queryRaw: async query => { platformOnly(query); return [{ memberId: "m1", revision: 1n }]; } };
  const port = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge: factBridge(platform) }))(core);
  await assert.rejects(() => port.readPlatformFact4(["crm", "t1", "customer", "", null, null, 2]), /事实在组合期间变化/u);
  let platformChanged = false;
  const stableCore = { $queryRaw: async query => { coreOnly(query); return [{ memberId: "m1", ownerId: "owner", assignmentRevision: 1n, enabled: true, revision: 1n }]; } };
  const movingPlatform = { $queryRaw: async query => { platformOnly(query); return [{ memberId: "m1", revision: platformChanged ? 2n : 1n }]; } };
  const movingPort = createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge: factBridge(movingPlatform, { revalidate: () => { platformChanged = true; } }) }))(stableCore);
  await assert.rejects(() => movingPort.readPlatformFact4(["crm", "t1", "customer", "", null, null, 2]), /平台事实在复读时变化/u);
  const l1 = createCrmPlatformData()({ $queryRaw: async query => {
    const platformQuery = /"(?:automation_[a-z_]+|AsyncJob|platform_[a-z_]+)"/u.test(query.sql);
    if (platformQuery) { platformOnly(query); return query.sql.includes("jsonb_to_recordset") ? [{ total: 0, unresolved: 0 }]
      : query.sql.includes("AS pending") ? [{ pending: false }] : []; }
    coreOnly(query); return query.sql.includes("AS pending") ? [{ pending: false }] : [];
  } });
  await l1.readPlatformFact2(["t1", "owner", "owner", "owner", false, null, null, null, 2]);
  await l1.readPlatformFact3(["t1", "event"]); await l1.readPlatformFact4(["crm", "t1", "customer", "", null, null, 2]);
  await l1.readPlatformFact5([false, "t1", "customer", false, false, "t1", "customer", true, "t1", "customer", false, "t1", "customer"]);
  await l1.readPlatformFact7([false, "t1"]);
});

test("crm-core 原生游标与客户标识数组直连 crm-api Bridge，零 Prisma.Sql 转接", async () => {
  const { attachCrmPlatformData } = require("../../../packages/crm-core/dist/platform-data-port.js");
  const { requireCrmCustomerArchiveDependencies } = require("../../../packages/crm-core/dist/record-archive-dependencies.js");
  const { CrmAutomationExecutionService } = require("../../../packages/crm-core/dist/automation-execution-service.js");
  const observedRequests = [];
  const platform = {
    $queryRaw: async query => {
      platformOnly(query);
      if (query.sql.includes('AS pending')) return [{ pending: false }];
      return [];
    }
  };
  const coreTx = {
    $queryRaw: async query => {
      const sqlText = Array.isArray(query) ? query.join("?") : query.sql;
      coreOnly({ sql: sqlText });
      if (sqlText.includes("WITH RECURSIVE origins")) {
        return [{ id: "customer-1", value: { id: "customer-1", tenantId: "t1" }, depth: 0 }];
      }
      if (sqlText.includes('"crm_opportunities"') && sqlText.includes('"openOpportunity"')) {
        return [{ openOpportunity: false, pendingTask: false, conversion: false, merge: false, pendingWrite: false }];
      }
      if (sqlText.includes('"crm_first_followup_rules"')) return [{ ruleId: "rule-1" }];
      return [];
    }
  };
  const bridge = factBridge(platform, { read: req => observedRequests.push(req) });
  attachCrmPlatformData(coreTx, createCrmPlatformData(() => ({ targetVersion: "crm-0.16.0", bridge })));
  await requireCrmCustomerArchiveDependencies(coreTx, "t1", "customer-1", new Date("2026-12-20T00:00:00.000Z"), async () => []);
  assert.deepEqual(observedRequests[0].fact, "crm.readPlatformFact8");
  assert.deepEqual(observedRequests[0].parameters, ["t1", ["customer-1"]]);

  const service = new CrmAutomationExecutionService({
    database: { $transaction: work => work(coreTx) },
    principals: {},
    authority: {
      management: async () => ({ revalidate: async () => {} }),
      delegate: async () => ({ revalidate: async () => {} })
    },
    audit: {},
    events: { list: () => [] },
    actions: { list: () => [] },
    observe: async () => ({ customerId: "customer-1", customerName: "客户一" })
  });
  const page = await service.query(
    { tenantId: "t1", subjectId: "owner-1", audience: "operator" },
    { before: { createdAt: "2026-12-20T00:00:00.000Z", id: "auto_00000000-0000-4000-8000-000000000010" }, limit: 2 }
  );
  assert.deepEqual(page.rows, []);
  const executionRequests = observedRequests.filter(req => req.fact === "crm.executionsPage");
  assert.equal(executionRequests.length, 2);
  assert.deepEqual(executionRequests[0].parameters, ["t1", "owner-1", ["rule-1"], null, "2026-12-20T00:00:00.000Z", "auto_00000000-0000-4000-8000-000000000010", 3]);

  const firstPage = await service.query(
    { tenantId: "t1", subjectId: "owner-1", audience: "operator" },
    { limit: 2 }
  );
  assert.deepEqual(firstPage.rows, []);
  const allExecutionRequests = observedRequests.filter(req => req.fact === "crm.executionsPage");
  assert.equal(allExecutionRequests.length, 4);
  assert.deepEqual(allExecutionRequests[2].parameters, ["t1", "owner-1", ["rule-1"], null, null, null, 3]);
});
