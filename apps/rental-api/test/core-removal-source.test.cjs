"use strict";
/** Rental 平台移除观察与本地归属拆分：缺源/漂移保持 unknown，原历史、AI及准入断言保持。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createRentalCoreRemovalSource, createRentalRemovalPlatformFactHandlers } = require("../dist/core-removal-source.js");
const { PLATFORM_BRIDGE_PROTOCOL, PlatformBridgeError, platformBridgeValue, platformBridgeSha256,
  assertPlatformFactObservation } = require("@rental-os/core-contracts/platform-bridge");
const tables = ["AsyncJob", "FileAsset", "ExternalAdapterLog", "NotificationSendLog"];
function record(id, businessType, businessId, tenantId = "t1", platformOwned = false, active = false) {
  return { id, tenantId, businessType, businessId, platformOwned, active };
}
function platformFixture(data, hooks = {}) {
  let request;
  const requests = [], queries = [];
  const query = async statement => {
    queries.push(statement); assert.doesNotMatch(statement.sql, /"(?:rental_[a-z_]+|customer_profiles|customer_corporate_[a-z_]+|customer_membership_reviews)"/u);
    const fact = request?.fact;
    if (fact === "rental.removal.bindings" || statement.sql.includes("core_id=")) return data.bindings ?? [{ bindings: false }];
    if (fact === "rental.removal.upload-orphans" || statement.sql.includes("WHERE f.id IS NULL")) return [{ orphan: data.orphan ?? false }];
    const table = fact?.split(".").at(-1) ?? tables.find(table => statement.sql.includes('FROM "' + table + '" r WHERE'));
    assert.ok(tables.includes(table)); hooks.query?.(table, statement);
    const after = request?.parameters[0] ?? statement.values.at(-1);
    return (data[table] ?? []).filter(row => row.id > after).slice(0, 257);
  };
  const native = { $queryRaw: query }, handlers = createRentalRemovalPlatformFactHandlers(native);
  const bridge = {
    async read(value) {
      request = value; requests.push(value); hooks.read?.(value);
      const result = platformBridgeValue(await handlers[value.fact](value));
      return hooks.observation?.({ protocol: PLATFORM_BRIDGE_PROTOCOL, targetVersion: value.targetVersion,
        requestSha256: platformBridgeSha256(value), sha256: platformBridgeSha256(result),
        observedAt: "2026-12-19T00:00:00.000Z", value: result }) ?? { protocol: PLATFORM_BRIDGE_PROTOCOL,
        targetVersion: value.targetVersion, requestSha256: platformBridgeSha256(value), sha256: platformBridgeSha256(result),
        observedAt: "2026-12-19T00:00:00.000Z", value: result };
    },
    async revalidate(value, previous) {
      hooks.revalidate?.(value); const actual = assertPlatformFactObservation(value, await bridge.read(value));
      if (actual.sha256 !== previous.sha256) throw new PlatformBridgeError("version_conflict", "平台原记录在复读时变化");
    },
  }; return { native, bridge, requests, queries };
}
function localFixture(known = new Set(), hooks = {}) {
  const queries = [], native = { $queryRaw: async statement => {
    queries.push(statement); assert.doesNotMatch(statement.sql, /"(?:AsyncJob|FileAsset|ExternalAdapterLog|NotificationSendLog)"/u);
    const references = JSON.parse(statement.values[0]); hooks.query?.(references);
    return references.map(row => ({ recordId: row.recordId, owned: known.has(row.tenantId + ":" + row.businessId) }));
  } };
  return { native, queries, database: { $transaction: async work => work(native) } };
}
function sourceInput(local, platform) {
  return { database: local.database, platformFacts: () => ({ tenantId: "tenant_platform", targetVersion: "rental-0.2.3", bridge: platform.bridge }),
    aiDependencies: { read: async () => ({ complete: true, blockers: [] }) }, readAdmission: async () => "stopped" };
}
const codes = value => value.blockers.map(row => row.code);

test("Rental 分离平台四表和 Core 同租户对象，保留原历史、非终态及归属/上传 unknown", async () => {
  const data = { bindings: [{ bindings: true }], orphan: true,
    AsyncJob: [record("job-1", "order", "order-1", "t1", false, true)],
    FileAsset: [record("file-1", "customer", "customer-1", "t2")],
    ExternalAdapterLog: [record("adapter-1", "rental_order", "order-1", "t1", true, true)],
    NotificationSendLog: [record("notification-1", "rental_quote", "quote-1", "t1", true, false)] };
  const platform = platformFixture(data), local = localFixture(new Set(["t1:order-1", "t1:customer-1"]));
  const result = await createRentalCoreRemovalSource(sourceInput(local, platform)).read("rental");
  assert.equal(result.admission, "stopped"); assert.equal(result.complete, false);
  assert.deepEqual(new Set(codes(result)), new Set(["platform_core_bindings_retained", "platform_async_jobs_retained", "platform_async_jobs_unresolved",
    "platform_files_ownership_missing", "platform_adapter_receipts_retained", "platform_adapter_receipts_unresolved",
    "platform_notification_receipts_retained", "platform_upload_session_owner_missing"]));
  assert.ok(local.queries.some(query => query.sql.includes('"rental_orders"')));
  assert.ok(local.queries.some(query => query.sql.includes('"customer_profiles"')));
  assert.ok(platform.queries.every(query => !query.sql.includes("rental_orders")));
});

test("Rental 独立平台源缺失或断线一律 unknown，不使用 Core 库作平台回退并最后核准入", async () => {
  const local = localFixture(), platform = platformFixture({}); let admission = 0;
  for (const factory of [() => undefined, () => ({ tenantId: "tenant_platform", targetVersion: "rental-0.2.3",
    bridge: { read: async () => { throw new Error("ECONNREFUSED platform-db"); }, revalidate: async () => {} } })]) {
    const input = sourceInput(local, platform); input.platformFacts = factory; input.readAdmission = async () => { admission++; return "stopped"; };
    const result = await createRentalCoreRemovalSource(input).read("rental"); assert.equal(result.complete, false);
    for (const prefix of ["platform_core_bindings", "platform_async_jobs", "platform_files", "platform_adapter_receipts", "platform_notification_receipts", "platform_upload_sessions"])
      assert.ok(codes(result).includes(prefix + "_read_unavailable"));
  }
  assert.equal(admission, 2); assert.equal(local.queries.length, 0); assert.equal(platform.queries.length, 0);
});

test("Rental 平台错误版本/摘要、本地归属漂移与局部失败不抹掉其他已知历史", async () => {
  const data = { AsyncJob: [record("job-1", "rental_order", "order-1", "t1", true)], FileAsset: [record("file-1", "order", "order-1")] };
  const local = localFixture(new Set(["t1:order-1"]));
  const partial = platformFixture(data, { query: table => { if (table === "FileAsset") throw new Error("platform read unavailable"); } });
  const failed = await createRentalCoreRemovalSource(sourceInput(local, partial)).read("rental");
  assert.equal(failed.complete, false); assert.ok(codes(failed).includes("platform_async_jobs_retained")); assert.ok(codes(failed).includes("platform_files_read_unavailable"));
  const wrongVersion = platformFixture(data, { observation: observation => ({ ...observation, targetVersion: "other" }) });
  assert.equal((await createRentalCoreRemovalSource(sourceInput(local, wrongVersion)).read("rental")).complete, false);
  const wrongHash = platformFixture(data, { observation: observation => ({ ...observation, sha256: "0".repeat(64) }) });
  assert.equal((await createRentalCoreRemovalSource(sourceInput(local, wrongHash)).read("rental")).complete, false);
  const known = new Set(["t1:order-1"]), movingLocal = localFixture(known, { query: () => { queueMicrotask(() => known.clear()); } });
  const moving = await createRentalCoreRemovalSource(sourceInput(movingLocal, platformFixture(data))).read("rental");
  assert.equal(moving.complete, false); assert.ok(codes(moving).includes("platform_files_retained")); assert.ok(codes(moving).includes("platform_files_read_unavailable"));
});

test("Rental 平台分页覆盖边界后的记录，复读变化阻断完整观察", async () => {
  const data = { AsyncJob: Array.from({ length: 260 }, (_, index) => record("job-" + String(index).padStart(4, "0"),
    index === 259 ? "unknown" : "rental_order", "order", "t1", index !== 259)) };
  const platform = platformFixture(data), local = localFixture();
  const result = await createRentalCoreRemovalSource(sourceInput(local, platform)).read("rental");
  assert.equal(result.complete, false); assert.ok(codes(result).includes("platform_async_jobs_ownership_missing"));
  const pages = platform.requests.filter(request => request.fact === "rental.removal.AsyncJob");
  assert.equal(pages[0].parameters[0], ""); assert.equal(pages[1].parameters[0], "job-0255");
  const changedData = { AsyncJob: [record("job-1", "rental_order", "order", "t1", true)] };
  const changing = platformFixture(changedData, { revalidate: request => { if (request.fact === "rental.removal.AsyncJob") changedData.AsyncJob[0].active = true; } });
  const observation = await createRentalCoreRemovalSource(sourceInput(local, changing)).read("rental");
  assert.equal(observation.complete, false); assert.ok(codes(observation).includes("platform_async_jobs_retained")); assert.ok(codes(observation).includes("platform_async_jobs_read_unavailable"));
});

test("Rental L1 原 Native 同样分开 SQL；空平台事实仍须真实 AI 来源，其他 Core 不借 Rental 历史阻断", async () => {
  const platform = platformFixture({ AsyncJob: [record("job-1", "rental_order", "order", "t1", true)] }), local = localFixture();
  const native = { $queryRaw: async query => query.sql.includes('AS "platformOwned"') || query.sql.includes("AS bindings") || query.sql.includes("AS orphan")
    ? platform.native.$queryRaw(query) : local.native.$queryRaw(query) };
  const input = { database: { $transaction: async work => work(native) }, readAdmission: async () => "stopped",
    aiDependencies: { read: async () => ({ complete: true, blockers: [] }) } };
  const result = await createRentalCoreRemovalSource(input).read("rental"); assert.equal(result.complete, true);
  assert.deepEqual(codes(result), ["platform_async_jobs_retained"]);
  const other = await createRentalCoreRemovalSource(input).read("crm"); assert.equal(other.complete, true); assert.deepEqual(other.blockers, []);
  const noAi = await createRentalCoreRemovalSource({ database: input.database, readAdmission: input.readAdmission }).read("rental");
  assert.equal(noAi.complete, false); assert.ok(codes(noAi).includes("rental_ai_dependency_source_missing"));
  await assert.rejects(() => platform.bridge.read({ tenantId: "t1", coreId: "rental", targetVersion: "rental-0.2.3",
    fact: "rental.removal.AsyncJob", parameters: [""] }), /平台移除事实来源不可用/u);
});

test("Rental 打印任务与设备引用在 Core 本地核定，平台 SQL 完全不依赖两张 Rental 表", async () => {
  const data = { FileAsset: [record("file-1", "document_print_job", "print-1")],
    ExternalAdapterLog: [record("adapter-1", "tbox_device", "device-1")] };
  const platform = platformFixture(data), local = localFixture(new Set(["t1:print-1", "t1:device-1"]));
  const result = await createRentalCoreRemovalSource(sourceInput(local, platform)).read("rental");
  assert.equal(result.complete, true); assert.deepEqual(codes(result), ["platform_files_retained", "platform_adapter_receipts_retained"]);
  assert.ok(local.queries.some(query => query.sql.includes('"DocumentPrintJob"')));
  assert.ok(local.queries.some(query => query.sql.includes('"TBoxDevice"')));
  for (const query of platform.queries) assert.doesNotMatch(query.sql, /"(?:DocumentPrintJob|TBoxDevice)"/u);
});
