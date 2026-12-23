"use strict";
/** v1.3 需求 7.4/7.5 平台事实桥接端口与独立来源故障回归（PG-05）。
 * 验证 MM 宿主通过正式 MultimodalPlatformFacts 桥接端口路由平台查询，
 * 未装配端口 fail closed、独立平台来源不可达绝不回落空数组、分池独立来源写入明确拒绝（待 Outbox 接入）。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { withMultimodalPlatformFacts } = require("../dist/platform-facts.js");
const { readMultimodalPlatformFact, executeMultimodalPlatformFact } = require("../../../packages/multimodal-core/dist/platform-facts.js");

test("未装配平台事实桥接端口时 Core 读取与写入一律 fail closed", async () => {
  const unbound = { $queryRaw: async () => [], $executeRaw: async () => 0 };
  assert.throws(() => readMultimodalPlatformFact(unbound, "platform_host.1", ["tenant-1"]), /平台事实宿主不可用/u);
  assert.throws(() => executeMultimodalPlatformFact(unbound, "communications.delivery.postgres.5", []), /平台事实宿主不可用/u);
});

test("独立平台来源读接点沿桥接端口执行原生 PG 17 SQL，源库故障不回落空结果", async () => {
  const observed = [];
  const coreTx = {
    $queryRaw: async () => { throw new Error("Core 本地库不应承接独立平台来源读查询"); },
    $executeRaw: async () => 0,
  };
  const platformPool = {
    $queryRaw: async query => {
      observed.push({ sql: query.sql.replace(/\s+/gu, " ").trim(), values: query.values });
      return [{ code: "demo-tenant" }];
    },
    $executeRaw: async () => 0,
  };
  const rootDb = {
    $queryRaw: coreTx.$queryRaw,
    $executeRaw: coreTx.$executeRaw,
    $transaction: async work => work(coreTx),
  };
  const wrapped = withMultimodalPlatformFacts(rootDb, () => platformPool);
  const rows = await wrapped.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.1", ["tenant-1"]));
  assert.deepEqual(rows, [{ code: "demo-tenant" }]);
  assert.equal(observed.length, 1);
  assert.match(observed[0].sql, /FROM "Tenant".*status::text = 'active'/u);
  assert.deepEqual(observed[0].values, ["tenant-1"]);

  // 模拟独立平台库离线/超时：必须真实拒绝，禁止吞错返回 []
  const outageDb = withMultimodalPlatformFacts(
    { $queryRaw: async () => [], $executeRaw: async () => 0, $transaction: async work => work({ $queryRaw: async () => [], $executeRaw: async () => 0 }) },
    () => ({ $queryRaw: async () => { throw new Error("ECONNREFUSED platform-db"); }, $executeRaw: async () => 0 })
  );
  await assert.rejects(
    () => outageDb.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.3", ["tenant-1", "multimodal"])),
    /ECONNREFUSED platform-db/u
  );
});

test("分池独立来源禁止直写平台表（反 2PC / 须经正式 Outbox 宿主接入）且拒绝未登记接点", async () => {
  const coreTx = { $queryRaw: async () => [], $executeRaw: async () => 0 };
  const separatePlatform = { $queryRaw: async () => [], $executeRaw: async () => 1 };
  const splitDb = withMultimodalPlatformFacts(
    { $queryRaw: async () => [], $executeRaw: async () => 0, $transaction: async work => work(coreTx) },
    () => separatePlatform
  );
  await assert.rejects(
    () => splitDb.$transaction(tx => executeMultimodalPlatformFact(tx, "communications.delivery.postgres.5", [])),
    /独立来源须由正式 Outbox 宿主接入/u
  );
  await assert.rejects(
    () => splitDb.$transaction(tx => readMultimodalPlatformFact(tx, "unknown.fact", [])),
    /未登记的平台读取接点/u
  );
});

const { createMultimodalPlatformFactHandlers } = require("../dist/platform-facts.js");
const { PLATFORM_BRIDGE_PROTOCOL, PlatformBridgeError, platformBridgeValue, platformBridgeSha256,
  assertPlatformFactObservation } = require("@rental-os/core-contracts/platform-bridge");
function factBridge(platform, hook = () => {}) {
  const handlers = createMultimodalPlatformFactHandlers(platform);
  const bridge = {
    async read(request) {
      hook(request); const handler = handlers[request.fact]; assert.equal(typeof handler, "function");
      const value = platformBridgeValue(await handler(request));
      return { protocol: PLATFORM_BRIDGE_PROTOCOL, targetVersion: request.targetVersion,
        requestSha256: platformBridgeSha256(request), sha256: platformBridgeSha256(value),
        observedAt: "2026-12-19T00:00:00.000Z", value };
    },
    async revalidate(request, previous) {
      const actual = assertPlatformFactObservation(request, await bridge.read(request));
      if (actual.sha256 !== previous.sha256) throw new PlatformBridgeError("version_conflict", "平台事实在复读时变化");
    },
  }; return bridge;
}
test("组织与账号经租户绑定的窄投影读取，越界和空批次在查询前拒绝", async () => {
  const queries = [];
  const platform = {async $queryRaw(query) {
    queries.push(query);
    return [{tenantId: "t1", id: "user1", createdAt: new Date("2026-12-19T18:30:00.000Z")}];
  }};
  const database = withMultimodalPlatformFacts(coreDatabase(), () => ({
    targetVersion: "multimodal-0.2.1", tenantId: "t1", bridge: factBridge(platform)
  }));
  const read = (fact, parameters) => database.$transaction(tx => readMultimodalPlatformFact(tx, fact, parameters));
  const customers = await read("accounts.customers_by_ids", ["t1", ["user1"]]);
  assert.ok(customers[0].createdAt instanceof Date);
  await read("accounts.staff_by_ids", ["t1", ["user1"]]);
  await read("accounts.staff_match", ["t1", "org1", "account", "办理人"]);
  await read("accounts.organization", ["t1", "org1"]);
  assert.equal(queries.length, 8);
  for (const query of queries) {
    assert.equal(query.values[0], "t1");
    assert.doesNotMatch(query.text, /passwordHash|SELECT \*/i);
  }
  await assert.rejects(read("accounts.organization", ["t2", "org1"]), /不可用/);
  await assert.rejects(read("accounts.staff_by_ids", ["t1", []]), /不可用/);
  await assert.rejects(read("accounts.customers_by_ids", ["t1", Array(101).fill("user1")]), /不可用/);
  assert.equal(queries.length, 8);
});
function coreDatabase() {
  const core = { $queryRaw: async () => { throw new Error("不得在 Core 库查询公共表"); }, $executeRaw: async () => { throw new Error("不得在 Core 库写公共表"); } };
  return { ...core, $transaction: async work => work(core) };
}

test("MM 正式 Bridge 沿原固定目录读取，日期/ID 参数成为普通 JSON 并恢复原 SQL DTO", async () => {
  let request; const requests = [], queries = [];
  const at = new Date("2026-12-19T08:00:00.000Z");
  const platform = { $queryRaw: async query => {
    queries.push(query); assert.doesNotMatch(query.sql, /"multimodal_[a-z_]+"/u);
    if (request.fact === "communications.report_jobs.records.3") {
      assert.match(query.sql, /CAST\(.*AS TIMESTAMP\(3\)\)/su); assert.ok(query.values.includes(at.toISOString()));
      return [{ definition: { action: "report" }, definitionHash: "a".repeat(64) }];
    }
    if (request.fact === "events.by_ids") { assert.deepEqual(query.values, ["t1", "event-1", "event-2"]);
      return [{ id: "event-1", tenantId: "t1", sequenceNo: 7n, occurredAt: at, recordedAt: at, replayUntil: at }]; }
    return [{ id: "template", updatedAt: at }];
  } };
  const bridge = factBridge(platform, value => { request = value; requests.push(value); });
  const database = withMultimodalPlatformFacts(coreDatabase(), () => ({ targetVersion: "multimodal-0.2.0", bridge }));
  const template = await database.$transaction(tx => readMultimodalPlatformFact(tx, "communications.delivery.postgres.2", ["t1", "template"]));
  assert.ok(template[0].updatedAt instanceof Date); assert.equal(template[0].updatedAt.toISOString(), at.toISOString());
  await database.$transaction(tx => readMultimodalPlatformFact(tx, "communications.report_jobs.records.3", ["t1", "execution", at, "member", "subscription", "day"]));
  assert.equal(requests.find(value => value.fact === "communications.report_jobs.records.3").parameters[2], at.toISOString());
  const events = await database.$transaction(tx => readMultimodalPlatformFact(tx, "events.by_ids", ["t1", ["event-1", "event-2"]]));
  assert.equal(events[0].sequenceNo, 7n); assert.ok(events[0].recordedAt instanceof Date); assert.ok(events[0].replayUntil instanceof Date);
  assert.ok(queries.length >= 6);
  const before = requests.length;
  await assert.rejects(() => database.$transaction(tx => readMultimodalPlatformFact(tx, "events.by_ids", ["t1", [() => "id"]])), /平台事实来源不可用/u);
  assert.equal(requests.length, before);
});

test("MM 按 code 查询必须带原租户绑定，平台断线和错误摘要明确拒绝且不合成空数组", async () => {
  const seen = [];
  const platform = { $queryRaw: async query => { seen.push(query); return [{ id: "t1", code: "demo", status: "ACTIVE" }]; } };
  const bridge = factBridge(platform);
  const database = withMultimodalPlatformFacts(coreDatabase(), () => ({ tenantId: "t1", targetVersion: "multimodal-0.2.0", bridge }));
  assert.deepEqual(await database.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.2", ["demo"])), [{ id: "t1", code: "demo", status: "ACTIVE" }]);
  assert.deepEqual(seen[0].values, ["demo", "t1"]);
  const noBinding = withMultimodalPlatformFacts(coreDatabase(), () => ({ targetVersion: "multimodal-0.2.0", bridge }));
  await assert.rejects(() => noBinding.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.2", ["demo"])), /平台事实来源不可用/u);
  const missing = withMultimodalPlatformFacts(coreDatabase(), () => undefined);
  await assert.rejects(() => missing.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.1", ["t1"])), /平台事实来源不可用/u);
  const outage = withMultimodalPlatformFacts(coreDatabase(), () => ({ targetVersion: "multimodal-0.2.0",
    bridge: factBridge({ $queryRaw: async () => { throw new Error("ECONNREFUSED platform-db"); } }) }));
  await assert.rejects(() => outage.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.1", ["t1"])), /ECONNREFUSED platform-db/u);
  for (const override of [{ sha256: "0".repeat(64) }, { targetVersion: "other" }]) {
    const broken = { ...bridge, read: async value => ({ ...await bridge.read(value), ...override }) };
    const bad = withMultimodalPlatformFacts(coreDatabase(), () => ({ targetVersion: "multimodal-0.2.0", bridge: broken }));
    await assert.rejects(() => bad.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.1", ["t1"])), /协议、版本或摘要/u);
  }
});

test("MM Bridge 在复读变化时拒绝；三个平台写口均继续要求同一 Native 或正式 Outbox", async () => {
  let changing = false;
  const bridge = factBridge({ $queryRaw: async () => { const rows = [{ state: changing ? "disabled" : "enabled" }]; changing = true; return rows; } });
  const database = withMultimodalPlatformFacts(coreDatabase(), () => ({ targetVersion: "multimodal-0.2.0", bridge }));
  await assert.rejects(() => database.$transaction(tx => readMultimodalPlatformFact(tx, "platform_host.3", ["t1", "multimodal"])), /平台事实在复读时变化/u);
  for (const fact of ["communications.delivery.postgres.5", "communications.delivery.postgres.6", "communications.delivery.postgres.7"])
    await assert.rejects(() => database.$transaction(tx => executeMultimodalPlatformFact(tx, fact, [])), /独立来源须由正式 Outbox 宿主接入/u);
  await assert.rejects(() => database.$transaction(tx => readMultimodalPlatformFact(tx, "SELECT * FROM Tenant", [])), /未登记的平台读取接点/u);
});
