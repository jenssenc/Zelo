"use strict";
/** 真实连接共用原公共迁移。仅使用本次新建的无 TCP 集群，不读取开发库或运维配置。 */
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PrismaClient } = require("../../apps/platform-api/generated/client");
const { createPublicPlatformDataPlan } = require("@rental-os/platform-api/data-plan");
const { startTestPostgres } = require("./isolated-pg17.cjs");

async function withPlatformPostgres(check) {
  const { data } = createPublicPlatformDataPlan();
  assert.ok(data.migrations.length);
  const clients = [];
  const pg = startTestPostgres();
  try {
    pg.sql("postgres", "CREATE DATABASE platform_test");
    for (const migration of data.migrations) {
      const sql = fs.readFileSync(path.resolve(__dirname, "../../apps/platform-api", migration.file));
      assert.equal(createHash("sha256").update(sql).digest("hex"), migration.sha256);
      pg.sql("platform_test", sql);
    }
    const connect = () => {
      const client = new PrismaClient({ datasourceUrl: pg.url("platform_test") + "&connection_limit=1" });
      clients.push(client);
      return client;
    };
    await check(connect);
  } finally {
    try { await Promise.all(clients.map(client => client.$disconnect())); }
    finally { pg.close(); }
  }
}

module.exports = { withPlatformPostgres };
