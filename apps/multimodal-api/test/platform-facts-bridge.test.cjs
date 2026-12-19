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
