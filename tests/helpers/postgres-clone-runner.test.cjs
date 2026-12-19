"use strict";
/** 克隆内核的参数拒绝与真实独占 PG17 验证。原 Rental 组合测试由四个原入口另行执行。 */
const assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path");
const { createPostgresCloneRunner, explicitUrl, validateSuiteInputs, writeChildGuard, TEMPORARY_ROOT } = require("./postgres-clone-runner.cjs");
const { spawn, spawnSync } = require("node:child_process");
const { createOwnedDatabase } = require("./e2e-database-ownership.cjs");
const ROOT = path.resolve(__dirname, "../..");
const index = process.argv.indexOf("--ops-root");
const opsRoot = index >= 0 ? path.resolve(process.argv[index + 1] || "") : ROOT;
if (index >= 0 && (!opsRoot.startsWith(TEMPORARY_ROOT + path.sep) || fs.realpathSync(opsRoot) !== opsRoot))
  throw Error("固定提供方验证源码必须位于本任务临时目录");
const deps = { runtime: require(path.join(opsRoot, "scripts/ops/runtime.cjs")),
  dedicated: require(path.join(opsRoot, "scripts/ops/dedicated-env.cjs")),
  restore: require(path.join(opsRoot, "scripts/ops/restore-core.cjs")),
  backup: require(path.join(opsRoot, "scripts/ops/platform-backup-postgres.cjs")) };
const runner = createPostgresCloneRunner(deps);
const temporary = path.join(TEMPORARY_ROOT, "self_test_" + process.pid);
if (fs.existsSync(temporary)) throw Error("测试临时目录已经存在，拒绝覆盖");
fs.mkdirSync(temporary, { recursive: true });
let checks = 0, sourceCreated = false, admin, source;
const check = (label, work) => { work(); checks++; console.log("PASS", label); };
async function main() {
  try {
    const url = "postgresql://fixture@127.0.0.1:5432/zelo_pg_pm_ci_mcp_helper_dedicated?schema=public";
    check("缺显式连接拒绝", () => assert.throws(() => explicitUrl(undefined), /显式 DATABASE_URL/u));
    check("非 PostgreSQL 协议拒绝", () => assert.throws(() => explicitUrl(url.replace("postgresql:", "http:")), /PostgreSQL/u));
    check("共享原业务库拒绝", () => assert.throws(() => runner.sourceTarget(url.replace("zelo_pg_pm_ci_mcp_helper_dedicated", "rental_os")), /共享或系统库/u));
    check("伪装生产库拒绝", () => assert.throws(() => runner.sourceTarget(url.replace("helper_dedicated", "helper_production_dedicated")), /生产/u));
    check("远程端点拒绝", () => assert.throws(() => runner.sourceTarget(url.replace("127.0.0.1", "192.0.2.1")), /回环/u));
    check("未核端口拒绝", () => assert.throws(() => runner.sourceTarget(url.replace(":5432/", ":5433/")), /端口|端点|映射/u));
    check("重复 schema 拒绝", () => assert.throws(() => runner.sourceTarget(url + "&schema=public"), /Schema/u));
    check("未知专项拒绝", () => assert.throws(() => validateSuiteInputs("unknown", { DATABASE_URL: url }), /未登记/u));
    check("缺所选组合 schema 拒绝", () => assert.throws(() => validateSuiteInputs("assignment", { DATABASE_URL: url }), /RENTAL_TEST_PRISMA_SCHEMA/u));
    check("环境文件不能作为 schema", () => assert.throws(() => validateSuiteInputs("assignment",
      { DATABASE_URL: url, RENTAL_TEST_PRISMA_SCHEMA: path.join(temporary, ".env") }), /环境文件/u));
    const wrongSchema = path.join(temporary, "wrong.prisma"); fs.writeFileSync(wrongSchema, 'datasource db { provider = "sqlite" }\n');
    check("非 PG schema 拒绝", () => assert.throws(() => validateSuiteInputs("assignment",
      { DATABASE_URL: url, RENTAL_TEST_PRISMA_SCHEMA: wrongSchema }), /PostgreSQL 数据源/u));
    check("缺管理配置直接拒绝", () => assert.throws(() => deps.runtime.requireAdminTarget(runner.sourceTarget(url), undefined, {}), /缺少独立管理凭据/u));
    check("管理账号不能等于应用账号", () => assert.throws(() => deps.runtime.requireAdminTarget(runner.sourceTarget(url), undefined,
      { OPS_ADMIN_USER: "fixture", OPS_ADMIN_PASSWORD: "rejected-input" }), /缺少独立管理凭据/u));
    check("原 E2E 名称守卫保留", () => assert.throws(() => createOwnedDatabase("rental_os", () => { throw Error("不能执行"); }), /database name/u));
    check("原 E2E 覆盖拒绝与 PG 目录查询", () => {
      const calls = []; assert.throws(() => createOwnedDatabase("rental_os_e2e_fixture", sql => { calls.push(sql); return "1"; }), /already exists/u);
      assert.equal(calls.length, 1); assert.match(calls[0], /pg_catalog\.pg_database/u);
    });
    check("原 E2E 原生创建与一次清理", () => {
      const calls = [], remove = createOwnedDatabase("rental_os_e2e_fixture", sql => { calls.push(sql); return "0"; });
      remove(); remove(); assert.equal(calls.filter(sql => sql.startsWith("DROP DATABASE")).length, 1);
      assert.equal(calls[1], 'CREATE DATABASE "rental_os_e2e_fixture" TEMPLATE template0;'); assert.equal(calls.length, 4);
    });
    check("子进程环境、依赖 realpath 与临时写入边界", () => {
      assert.throws(() => writeChildGuard(ROOT), /临时目录/u);
      const guard = writeChildGuard(temporary);
      const code = 'const assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path");const root=' + JSON.stringify(ROOT) + ',temporary=' + JSON.stringify(temporary) + ';'
        + 'assert.throws(()=>fs.readFileSync(path.join(root,".env")),/environment_file_read_forbidden/);'
        + 'assert.throws(()=>require.resolve(process.execPath),/module_outside_worktree/);'
        + 'try{const value=require.resolve("typescript");assert.ok(fs.realpathSync(value).startsWith(root+path.sep));}catch(error){assert.equal(error.code,"MODULE_NOT_FOUND");}'
        + 'fs.writeFileSync(path.join(temporary,"guard-proof.txt"),"owned");'
        + 'assert.throws(()=>fs.writeFileSync(path.join(root,"guard-outside-proof.txt"),"forbidden"),/write_outside_task_directory/);';
      const environment = { ...process.env }; delete environment.NODE_OPTIONS;
      const child = spawnSync(process.execPath, ["--require", guard, "--eval", code], { cwd: ROOT, env: environment, encoding: "utf8" });
      assert.equal(child.status, 0, child.stderr); assert.equal(fs.existsSync(path.join(ROOT, "guard-outside-proof.txt")), false);
    });
    if (!process.argv.includes("--postgres")) return;
    source = runner.sourceTarget(process.env.DATABASE_URL);
    assert.match(source.database, /^zelo_pg_pm_ci_mcp_helper_[a-z0-9_]+$/u);
    admin = { ...source }; // 本次独占合成库使用负责人授权的 OS trust 管理连接；不冒充业务应用身份。
    if (deps.runtime.databaseExists(admin, source.database)) throw Error("合成源库已存在，不创建或删除他人库");
    deps.runtime.sql(admin, 'CREATE DATABASE ' + deps.runtime.quoteSqlIdentifier(source.database) + ' TEMPLATE template0', { database: "postgres" }); sourceCreated = true;
    deps.runtime.sql(admin, `
      CREATE TABLE "Tenant" (id TEXT PRIMARY KEY, name TEXT);
      CREATE TABLE "User" (id TEXT PRIMARY KEY, "tenantId" TEXT, permissions JSONB);
      CREATE TABLE "_prisma_migrations" (id TEXT PRIMARY KEY, migration_name TEXT, checksum TEXT, finished_at TIMESTAMP(3), rolled_back_at TIMESTAMP(3), applied_steps_count INTEGER, logs TEXT, started_at TIMESTAMP(3));
      CREATE TABLE "auth_sessions" (id TEXT PRIMARY KEY, "userId" TEXT, "revokedAt" TIMESTAMP(3));
      CREATE TABLE "automation_tenants" ("tenantId" TEXT PRIMARY KEY, paused BOOLEAN);
      CREATE TABLE "federation_providers" (id TEXT PRIMARY KEY, enabled BOOLEAN, revision INTEGER, "updatedAt" TIMESTAMP(3));
      CREATE TABLE "federation_flows" (id TEXT PRIMARY KEY, "consumedAt" TIMESTAMP(3), "ticketConsumedAt" TIMESTAMP(3), "expiresAt" TIMESTAMP(3), "ticketExpiresAt" TIMESTAMP(3));
      CREATE TABLE "webhook_connections" (id TEXT PRIMARY KEY, enabled BOOLEAN, revision INTEGER, "updatedAt" TIMESTAMP(3));
      CREATE SEQUENCE fixture_sequence START 7;
      SELECT nextval('fixture_sequence');
      INSERT INTO "Tenant" VALUES ('fixture_tenant', ${deps.dedicated.quoteSqlString(source.database + '.literal remains original')});
      INSERT INTO "User" VALUES ('fixture_operator', 'fixture_tenant', '["original:view","original:write"]'::jsonb);
      INSERT INTO "_prisma_migrations" VALUES ('fixture_ledger', 'synthetic_restore_only', 'original-checksum', TIMESTAMP '2026-12-01', NULL, 1, NULL, TIMESTAMP '2026-12-01');
      INSERT INTO "auth_sessions" VALUES ('fixture_session', 'fixture_operator', NULL);
      INSERT INTO "automation_tenants" VALUES ('fixture_tenant', FALSE);
      INSERT INTO "federation_providers" VALUES ('fixture_provider', TRUE, 1, TIMESTAMP '2026-12-01');
      INSERT INTO "federation_flows" VALUES ('fixture_flow', NULL, NULL, TIMESTAMP '2030-01-01', TIMESTAMP '2030-01-01');
      INSERT INTO "webhook_connections" VALUES ('fixture_webhook', TRUE, 1, TIMESTAMP '2026-12-01');
    `, { database: source.database });
    const stamp = new Date("2026-12-19T00:00:00Z"), key = task => deps.dedicated.buildCloneDatabaseName(source.database + "_" + task + "_" + process.pid, "drill", stamp);
    await runner.withClone({ databaseUrl: process.env.DATABASE_URL, admin, task: "assignment", stamp, work: async context => {
      assert.equal(context.evidence.sourceTables, 8); assert.equal(context.evidence.targetTables, 8);
      assert.equal(context.evidence.sourceMigrations, 1); assert.equal(context.evidence.targetMigrations, 1);
      assert.match(context.evidence.backupSha256, /^[a-f0-9]{64}$/u);
      assert.equal(fs.existsSync(path.join(context.temporary, "source.sql")), true);
      const q = sql => deps.runtime.sql(admin, sql, { database: context.clone.database });
      assert.equal(q('SELECT COUNT(*) FROM "auth_sessions" WHERE "revokedAt" IS NULL'), "0");
      assert.equal(q('SELECT COUNT(*) FROM "automation_tenants" WHERE paused=FALSE'), "0");
      assert.equal(q('SELECT COUNT(*) FROM "federation_providers" WHERE enabled=TRUE'), "0");
      assert.equal(q('SELECT COUNT(*) FROM "federation_flows" WHERE "consumedAt" IS NULL OR "ticketConsumedAt" IS NULL'), "0");
      assert.equal(q('SELECT COUNT(*) FROM "webhook_connections" WHERE enabled=TRUE'), "0");
      assert.equal(q("SELECT permissions::text FROM \"User\" WHERE id='fixture_operator'"), '["original:view", "original:write"]');
      assert.equal(q("SELECT COUNT(*) FROM pg_catalog.pg_database d CROSS JOIN LATERAL aclexplode(d.datacl) a WHERE d.datname='" + context.clone.database + "' AND a.grantee=0"), "0");
      const cfg = deps.backup.configuration(context.adminDatabaseUrl);
      await assert.rejects(deps.backup.requireEmpty(cfg), /restore_target_not_empty/u);
      await assert.rejects(deps.backup.restoreDump(cfg, fs.readFileSync(path.join(context.temporary, "source.sql"), "utf8")), /restore_target_not_empty/u);
      assert.equal(q('SELECT COUNT(*) FROM "Tenant"'), "1");
      const fresh = await deps.backup.dataFingerprint(deps.backup.configuration(process.env.DATABASE_URL));
      assert.equal(fresh, context.evidence.sourceData);
      checks++; console.log("PASS 真实备份、空目标、原账/数据/序列恢复与访问隔离");
    } });
    assert.equal(deps.runtime.databaseExists(admin, key("assignment")), false);
    await assert.rejects(runner.withClone({ databaseUrl: process.env.DATABASE_URL, admin, task: "renewal", stamp,
      work: async () => { throw Error("deliberate_original_failure"); } }), /deliberate_original_failure/u);
    assert.equal(deps.runtime.databaseExists(admin, key("renewal")), false); checks++; console.log("PASS 原回调失败仍删除自身克隆与备份");
    const existing = key("membership"); let existingCreated = false;
    try {
      assert.equal(deps.runtime.databaseExists(admin, existing), false);
      deps.runtime.sql(admin, 'CREATE DATABASE ' + deps.runtime.quoteSqlIdentifier(existing) + ' TEMPLATE template0', { database: "postgres" }); existingCreated = true;
      await assert.rejects(runner.withClone({ databaseUrl: process.env.DATABASE_URL, admin, task: "membership", stamp,
        work: async () => { throw Error("不能运行"); } }), /已存在/u);
      assert.equal(deps.runtime.databaseExists(admin, existing), true); checks++; console.log("PASS 已存在库拒绝覆盖且不被 runner 删除");
    } finally { if (existingCreated) deps.runtime.sql(admin, 'DROP DATABASE ' + deps.runtime.quoteSqlIdentifier(existing), { database: "postgres" }); }
    let held, heldExit;
    const blocked = key("orderclose");
    try {
      await assert.rejects(runner.withClone({ databaseUrl: process.env.DATABASE_URL, admin, task: "orderclose", stamp, work: async context => {
        held = spawn(deps.runtime.postgresBinary("psql"), ["--no-psqlrc", "--no-password", "--host", admin.host, "--port", String(admin.port),
          "--username", admin.user, "--dbname", context.clone.database, "--quiet", "--tuples-only", "--no-align", "--set=ON_ERROR_STOP=1"], { env: process.env, stdio: ["pipe", "pipe", "pipe"] });
        held.stderr.resume(); heldExit = new Promise(resolve => held.once("close", resolve));
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("自身连接就绪超时")), 10000); let output = "";
          held.stdout.on("data", bytes => { output += bytes; if (output.includes("owned_held")) { clearTimeout(timer); resolve(); } });
          held.once("error", error => { clearTimeout(timer); reject(error); });
          held.stdin.write("BEGIN; SELECT 'owned_held';\n");
        });
      } }), error => error instanceof AggregateError && error.errors.some(item => item.message.includes("本次克隆库清理未确认")));
      assert.equal(deps.runtime.databaseExists(admin, blocked), true); checks++; console.log("PASS DROP 失败后仍独立核原库名并汇总清理失败");
    } finally {
      if (held && held.exitCode === null) held.kill(); if (heldExit) await heldExit;
      if (deps.runtime.databaseExists(admin, blocked)) deps.runtime.sql(admin, 'DROP DATABASE ' + deps.runtime.quoteSqlIdentifier(blocked), { database: "postgres" });
      assert.equal(deps.runtime.databaseExists(admin, blocked), false);
    }
  } finally {
    try { if (sourceCreated) { deps.runtime.sql(admin, 'DROP DATABASE ' + deps.runtime.quoteSqlIdentifier(source.database), { database: "postgres" }); assert.equal(deps.runtime.databaseExists(admin, source.database), false); } }
    finally { fs.rmSync(temporary, { recursive: true, force: true }); assert.equal(fs.existsSync(temporary), false); }
  }
}
main().then(() => console.log(JSON.stringify({ checks, mode: process.argv.includes("--postgres") ? "isolated_postgres17" : "parameters_only", originalRentalSuites: "not_executed" })))
  .catch(error => { console.error(String(error.stack)); process.exitCode = 1; });
