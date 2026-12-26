"use strict";
/**
 * 公共底座热路径性能重构与边界条件反回归测试：
 * 1. 8 个扩展 HTTP 策略/Guard 的 HEAD -> GET 归一化与参数模式约束；
 * 2. Core 源码归档跨平台（Linux/Windows/macOS）RFC 1952 OS 头兼容与篡改拒绝；
 * 3. 访问令牌长度上限、非整数 iat 拒绝，以及内存态登录失败计数容量淘汰（保活锁定项）；
 * 4. 公开请求限流对非法窗口与 NaN 时钟的前置拒绝；
 * 5. 原生 PostgreSQL 17 单次快照物理结构核验（含 NOT VALID 外键 / 局部唯一索引 / 表达式唯一索引 / 排他约束拦截）
 *    与认证、主体加锁、限流、登录失败计数的单往返/批处理语义一致性。
 */
const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { test } = require("node:test");
const { createHash, createHmac, randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const root = fs.realpathSync(path.resolve(__dirname, ".."));
const { platformDiagnosticsHttpPolicy } = require("../packages/platform-server/dist/diagnostics/http.js");
const { platformAutomationHttpPolicy } = require("../packages/platform-server/dist/modules/automation/http.js");
const { platformCollaborationHttpPolicy } = require("../packages/platform-server/dist/modules/collaboration/http.js");
const { federationHttpRoute, withFederationGuard, withFederationHttpAccess } = require("../packages/platform-server/dist/modules/federation/http.js");
const { withServiceIdentityHttpAccess } = require("../packages/platform-server/dist/modules/service-identities/http.js");
const { withWebhookGuard, withWebhookHttpAccess } = require("../packages/platform-server/dist/modules/integrations/webhook-http.js");
const { withConnectorsHttpAccess } = require("../packages/platform-server/dist/modules/integrations/connectors.js");
const { withPlatformClientGuard } = require("../packages/platform-server/dist/modules/client-auth/guard.js");
const { createCoreArchive, matchesInstalledCoreArchive } = require("../packages/core-contracts/dist/archive.js");
const { AuthSessionService } = require("../packages/platform-server/dist/modules/auth/auth-session.service.js");
const { PlatformAuthService } = require("../packages/platform-server/dist/modules/auth/platform-auth.service.js");
const { PlatformIdentityRepository } = require("../packages/platform-server/dist/modules/platform/platform-identity.repository.js");
const { PlatformPrincipalAuthority } = require("../packages/platform-server/dist/modules/platform/platform-principal.authority.js");
const { runWithRequestIdentity } = require("../packages/platform-server/dist/common/request-identity.js");
const { consumeRateLimitBucket } = require("../packages/platform-server/dist/modules/public-rate-limit/postgres-rate-limit.js");
const { PLATFORM_API_RATE_LIMIT_TABLE } = require("../packages/platform-server/dist/modules/public-rate-limit/rate-limit.store.js");
const { readPostgresHistory } = require("../packages/platform-core-host/dist/postgres-history.js");
const { readPostgresPhysicalData } = require("@rental-os/platform-core-host/postgres-physical");
const { postgresCheckShape, postgresStructureFromMigrations } = require("@rental-os/platform-core-host/postgres-structure");
const { createPublicPlatformDataPlan } = require("../apps/platform-api/dist/platform-data.js");
const { ConflictException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } = require("@nestjs/common");

const sampleUuid = "11111111-2222-4333-8444-555555555555";

function httpContext(method, url, headers = {}) {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ method, url, headers }),
    }),
  };
}

const denyAccess = {
  registered: () => false,
  authorize: async () => { throw new Error("unexpected fallback authorize"); },
};

test("扩展 HTTP 策略与 Guard 对 HEAD 请求与 GET 保持一致，并拒绝非法方法与非法 UUID", async () => {
  assert.ok(platformDiagnosticsHttpPolicy("HEAD", "/platform/diagnostics"));
  assert.ok(platformDiagnosticsHttpPolicy("GET", "/platform/diagnostics"));
  assert.equal(platformDiagnosticsHttpPolicy("DELETE", "/platform/diagnostics"), undefined);

  assert.ok(platformAutomationHttpPolicy("HEAD", "/platform/automation/catalog"));
  assert.ok(platformAutomationHttpPolicy("HEAD", `/platform/automation/rules/${sampleUuid}`));
  assert.equal(platformAutomationHttpPolicy("PATCH", "/platform/automation/catalog"), undefined);

  assert.ok(platformCollaborationHttpPolicy("HEAD", "/platform/collaboration/catalog"));
  assert.ok(platformCollaborationHttpPolicy("HEAD", `/platform/collaboration/runs/${sampleUuid}`));
  assert.equal(platformCollaborationHttpPolicy("DELETE", "/platform/collaboration/catalog"), undefined);

  // Federation 匿名 SAML metadata / callback 的 HEAD 准入及管理面注册
  assert.equal(federationHttpRoute("HEAD", `/auth/federation/${sampleUuid}/saml/metadata`), true);
  assert.equal(federationHttpRoute("HEAD", "/auth/federation/not_a_uuid!/saml/metadata"), false);
  let fallbackCalled = false;
  const federationGuard = withFederationGuard({ canActivate: () => { fallbackCalled = true; return false; } });
  assert.equal(await federationGuard.canActivate(httpContext("HEAD", `/api/auth/federation/${sampleUuid}/saml/metadata`)), true);
  assert.equal(fallbackCalled, false);

  const federationAccess = withFederationHttpAccess(denyAccess);
  assert.equal(federationAccess.registered("HEAD", "/platform/federation", "operator"), true);
  assert.equal(federationAccess.registered("HEAD", "/auth/federation/providers", "operator"), true);
  assert.equal(federationAccess.registered("DELETE", "/platform/federation", "operator"), false);

  // Service identities、Webhooks、Connectors 的 HEAD 匹配
  const serviceAccess = withServiceIdentityHttpAccess(denyAccess);
  assert.equal(serviceAccess.registered("HEAD", "/platform/service-identities", "operator"), true);
  assert.equal(serviceAccess.registered("HEAD", "/platform/service-identities/catalog", "operator"), true);
  assert.equal(serviceAccess.registered("DELETE", "/platform/service-identities", "operator"), false);

  let webhookFallback = false;
  const webhookGuard = withWebhookGuard({ canActivate: () => { webhookFallback = true; return false; } });
  assert.equal(await webhookGuard.canActivate(httpContext("HEAD", `/api/integrations/webhooks/${sampleUuid}`)), true);
  assert.equal(webhookFallback, false);
  assert.equal(await webhookGuard.canActivate(httpContext("HEAD", "/api/integrations/webhooks/bad!id")), false);
  assert.equal(webhookFallback, true);

  const webhookAccess = withWebhookHttpAccess(denyAccess);
  assert.equal(webhookAccess.registered("HEAD", "/platform/webhooks/deliveries", "operator"), true);
  assert.equal(webhookAccess.registered("DELETE", "/platform/webhooks/deliveries", "operator"), false);

  const connectorAccess = withConnectorsHttpAccess(denyAccess);
  assert.equal(connectorAccess.registered("HEAD", "/platform/connectors", "operator"), true);
  assert.equal(connectorAccess.registered("POST", "/platform/connectors", "operator"), false);

  // Client auth Guard 对 HEAD /platform/client-auth/session 走客户会话认证，对未登记子路径抛 403
  const clientGuard = withPlatformClientGuard(
    { canActivate: () => false },
    { resolveAccessContext: async () => undefined },
  );
  await assert.rejects(
    async () => clientGuard.canActivate(httpContext("HEAD", "/api/platform/client-auth/session")),
    UnauthorizedException,
  );
  assert.throws(
    () => clientGuard.canActivate(httpContext("HEAD", "/api/platform/client-auth/unregistered")),
    ForbiddenException,
  );
});

test("Core 归档核验兼容 Linux/Windows/macOS gzip OS 头并拒绝未知头或非零 mtime", () => {
  const files = new Map([["manifest.json", Buffer.from('{"id":"demo"}\n', "utf8")]]);
  const archive = createCoreArchive(files);
  for (const osCode of [3, 10, 19]) {
    const variant = Buffer.from(archive.bytes);
    variant[9] = osCode;
    const expectedHash = createHash("sha256").update(variant).digest("hex");
    assert.equal(matchesInstalledCoreArchive(files, expectedHash), true, `OS code ${osCode} should verify`);
  }
  const unknownOs = Buffer.from(archive.bytes);
  unknownOs[9] = 255;
  assert.equal(matchesInstalledCoreArchive(files, createHash("sha256").update(unknownOs).digest("hex")), false);

  const mutatedMtime = Buffer.from(archive.bytes);
  mutatedMtime[4] = 1;
  assert.equal(matchesInstalledCoreArchive(files, createHash("sha256").update(mutatedMtime).digest("hex")), false);
});

test("AuthSessionService 拦截超长令牌、非法 iat，并在内存态限制失败计数容量同时保留有效锁定", async () => {
  const secret = "unit-test-auth-secret-32-bytes-minimum!!";
  const configService = { get: key => key === "AUTH_TOKEN_SECRET" ? secret : undefined };
  const memoryStore = {
    persistentSessions: false,
    persistentLoginFailures: false,
    getSecurityBaseline: async () => ({
      loginRateLimit: { enabled: true, maxFailures: 2, windowMinutes: 15, lockMinutes: 15 },
    }),
  };
  const service = new AuthSessionService(
    memoryStore,
    configService,
    { read: async () => undefined },
    { read: async () => undefined },
  );

  const validToken = service.signAccessToken({ sid: "s1", sub: "u1", tid: "t1", aud: "operator", exp: Math.floor(Date.now() / 1000) + 300 });
  assert.equal(service.verifyAccessToken(validToken)?.sid, "s1");

  // 超长令牌（> 4096 字节）直接拒绝
  assert.equal(service.verifyAccessToken("a.".repeat(2100) + "b"), undefined);

  // 非整数 iat 即使签名合法也必须拒绝
  const headerB64 = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const floatIatBody = Buffer.from(JSON.stringify({
    sid: "s1", sub: "u1", tid: "t1", aud: "operator", exp: Math.floor(Date.now() / 1000) + 300, iat: 1700000000.5,
  })).toString("base64url");
  const floatIatSig = createHmac("sha256", secret).update(`${headerB64}.${floatIatBody}`).digest("base64url");
  assert.equal(service.verifyAccessToken(`${headerB64}.${floatIatBody}.${floatIatSig}`), undefined);

  // 锁定一个真实被爆破账号后，喷洒 10,200 个随机未锁定账号，验证 Map 容量受控且锁定账号未被驱逐
  const lockRule = { enabled: true, maxFailures: 2, windowMinutes: 15, lockMinutes: 15 };
  const sprayRule = { enabled: true, maxFailures: 5, windowMinutes: 15, lockMinutes: 15 };
  const lockedKey = "tenant-a:locked-admin";
  await service.recordFailedLogin(lockedKey, lockRule);
  await service.recordFailedLogin(lockedKey, lockRule);
  for (let i = 0; i < 10_200; i++) {
    await service.recordFailedLogin(`spray:${i}`, sprayRule);
  }
  assert.ok(service.loginFailures.size <= 10_000, `expected <= 10000 entries, got ${service.loginFailures.size}`);
  await assert.rejects(
    () => service.assertNotLocked(lockedKey, lockRule),
    error => error instanceof UnauthorizedException || error instanceof ForbiddenException,
  );
});

test("consumeRateLimitBucket 拒绝非法窗口秒数与 NaN 时间戳", async () => {
  let called = false;
  const store = {
    $transaction: async () => { called = true; },
  };
  for (const badArgs of [
    [{ code: "demo", limit: 5, windowSeconds: 0 }, "k1", 1000],
    [{ code: "demo", limit: 5, windowSeconds: -10 }, "k1", 1000],
    [{ code: "demo", limit: 5, windowSeconds: 1.5 }, "k1", 1000],
    [{ code: "", limit: 5, windowSeconds: 60 }, "k1", 1000],
    [{ code: "demo", limit: 5, windowSeconds: 60 }, "k1", Number.NaN],
  ]) {
    await assert.rejects(
      () => consumeRateLimitBucket(store, badArgs[0], badArgs[1], badArgs[2], undefined, PLATFORM_API_RATE_LIMIT_TABLE),
      ServiceUnavailableException,
    );
  }
  assert.equal(called, false);
});

test("PG17 CHECK 区分截断、取整和原值，CAST 与目录表达式保留同一类型", () => {
  const length = postgresCheckShape('length(CAST("code" AS varchar(5))) <= 5');
  assert.ok(length);
  assert.equal(length, postgresCheckShape('CHECK ((length(((code)::character varying(5))::text) <= 5))'));
  assert.notEqual(length, postgresCheckShape('length("code") <= 5'));
  assert.notEqual(length, postgresCheckShape('length("code"::varchar(4)) <= 5'));
  const rounded = postgresCheckShape('CAST("amount" AS decimal(10, 0)) > 0');
  assert.ok(rounded);
  assert.equal(rounded, postgresCheckShape('CHECK (((amount)::numeric(10,0) > (0)::numeric))'));
  assert.notEqual(rounded, postgresCheckShape('"amount" > 0'));
  assert.notEqual(rounded, postgresCheckShape('"amount"::numeric(10,2) > 0'));
  assert.notEqual(postgresCheckShape('"amount"::integer > 0'), postgresCheckShape('"amount" > 0'));
  assert.notEqual(postgresCheckShape('"Length"("code") <= 5'), postgresCheckShape('length("code") <= 5'));
  assert.notEqual(postgresCheckShape("code = 'AS numeric(10,0)'"), postgresCheckShape("code = 'AS numeric(10,2)'"));
});

test("PostgreSQL 17 实库验证：单查询物理核验拦截额外约束，且单查询认证/批处理锁与 ORM 完全一致", { timeout: 120000 }, async t => {
  const defaultMacPsql = "/Applications/Postgres.app/Contents/Versions/17/bin/psql";
  const psql = process.env.ZELO_PG_TEST_PSQL ?? (fs.existsSync(defaultMacPsql) ? defaultMacPsql : "psql");
  const pgUser = process.env.ZELO_PG_TEST_USER ?? process.env.PGUSER ?? process.env.USER ?? "postgres";
  const pgHost = process.env.ZELO_PG_TEST_HOST ?? "127.0.0.1";
  const pgPort = process.env.ZELO_PG_TEST_PORT ?? "5432";
  const pgEnv = {
    PATH: process.env.PATH,
    PGPASSWORD: process.env.ZELO_PG_TEST_PASSWORD ?? "",
    PGCONNECT_TIMEOUT: "5",
    PGOPTIONS: "-c TimeZone=UTC",
  };
  const adminArgs = ["-X", "-q", "-A", "-t", "-h", pgHost, "-p", pgPort, "-U", pgUser, "--set=ON_ERROR_STOP=1"];
  const runSql = (body, database = "postgres") => execFileSync(psql, [...adminArgs, "-d", database], {
    cwd: root, env: pgEnv, input: body, encoding: "utf8", timeout: 20000, maxBuffer: 8 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"],
  }).trim();

  try {
    assert.equal(runSql("SELECT 1;"), "1");
  } catch (error) {
    if (process.env.CI === "true") throw error;
    t.skip(`本地 PostgreSQL 17 未就绪，跳过实库校验: ${error.message}`);
    return;
  }
  assert.match(runSql("SHOW server_version_num"), /^17\d{4}$/);

  const dbName = `zelo_hotpath_edge_${process.pid}_${Date.now().toString(36)}`;
  assert.notEqual(dbName, "rental_os");
  const marker = `zelo-hotpath-edge:${randomUUID()}`;
  const secret = "pg17-hotpath-edge-secret-32-bytes-minimum!!";
  const configService = { get: key => key === "AUTH_TOKEN_SECRET" ? secret : undefined };

  const { PrismaClient } = require("../apps/platform-api/generated/client");
  let prisma;
  try {
    runSql(`CREATE DATABASE "${dbName}"; COMMENT ON DATABASE "${dbName}" IS '${marker}';`);
    const foundationSql = fs.readFileSync(
      path.join(root, "apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql"),
      "utf8",
    );
    runSql(foundationSql, dbName);
    runSql(`
      CREATE TABLE "_prisma_migrations" (
        "id" VARCHAR(36) PRIMARY KEY,
        "checksum" VARCHAR(64) NOT NULL,
        "finished_at" TIMESTAMPTZ,
        "migration_name" VARCHAR(255) NOT NULL,
        "logs" TEXT,
        "rolled_back_at" TIMESTAMPTZ,
        "started_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "applied_steps_count" INTEGER NOT NULL DEFAULT 1
      );
    `, dbName);

    const encodedUser = encodeURIComponent(pgUser);
    const authPart = pgEnv.PGPASSWORD ? `${encodedUser}:${encodeURIComponent(pgEnv.PGPASSWORD)}` : encodedUser;
    const dbUrl = `postgresql://${authPart}@${pgHost}:${pgPort}/${dbName}?schema=public`;

    let queryCount = 0;
    prisma = new PrismaClient({
      datasources: { db: { url: dbUrl } },
      log: [{ emit: "event", level: "query" }],
    });
    prisma.$on("query", () => { queryCount += 1; });
    await prisma.$connect();

    // 1) 单次快照物理结构核验 + 4 类隐藏额外约束拦截
    const plan = createPublicPlatformDataPlan();
    queryCount = 0;
    const cleanObs = await plan.readPhysical(prisma);
    assert.ok(cleanObs);
    assert.equal(cleanObs.sha256, "a8e0617a27bda57975cb087a47eee44fd9110b8ea094db3445eb453e1f5d6355");
    assert.equal(queryCount, 1, "readPostgresPhysicalData 应在单条 MVCC SQL 快照内完成");
    const extendedPlan = createPublicPlatformDataPlan([{ table: "User", foreignKey: {
      name: "uninstalled_fk", columns: ["tenantId"], targetTable: "Tenant", targetColumns: ["id"],
      deleteRule: "NO ACTION", updateRule: "NO ACTION",
    } }]);
    assert.equal(await extendedPlan.readPhysical(prisma), undefined);
    assert.equal((await plan.readPhysical(prisma)).sha256, cleanObs.sha256, "组合外键不能污染既有基础计划");
    assert.equal((await createPublicPlatformDataPlan().readPhysical(prisma)).sha256, cleanObs.sha256);

    queryCount = 0;
    const historyObs = await readPostgresHistory(prisma);
    assert.ok(historyObs.profile && Array.isArray(historyObs.physical));
    assert.equal(queryCount, 3, "readPostgresHistory 应在 3 次 SQL 往返内完成前后漂移校验与目录读取");

    // 1a: NOT VALID 外键必须被拒绝
    runSql(`ALTER TABLE "User" ADD CONSTRAINT "fk_edge_unvalidated" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") NOT VALID;`, dbName);
    const unvalidatedFkObs = await plan.readPhysical(prisma);
    assert.equal(unvalidatedFkObs, undefined);
    runSql(`ALTER TABLE "User" DROP CONSTRAINT "fk_edge_unvalidated";`, dbName);

    // 1b: 局部唯一索引必须被拒绝
    runSql(`CREATE UNIQUE INDEX "idx_edge_partial_uq" ON "Tenant" ("code") WHERE "status" = 'active';`, dbName);
    const partialUqObs = await plan.readPhysical(prisma);
    assert.equal(partialUqObs, undefined);
    runSql(`DROP INDEX "idx_edge_partial_uq";`, dbName);

    // 1c: 表达式唯一索引必须被拒绝
    runSql(`CREATE UNIQUE INDEX "idx_edge_expr_uq" ON "Tenant" (lower("code"));`, dbName);
    const exprUqObs = await plan.readPhysical(prisma);
    assert.equal(exprUqObs, undefined);
    runSql(`DROP INDEX "idx_edge_expr_uq";`, dbName);

    // 1d: 排他约束（EXCLUDE）必须被拒绝
    runSql(`ALTER TABLE "Tenant" ADD CONSTRAINT "ex_edge_code" EXCLUDE USING btree ("code" WITH =);`, dbName);
    const excludeObs = await plan.readPhysical(prisma);
    assert.equal(excludeObs, undefined);
    runSql(`ALTER TABLE "Tenant" DROP CONSTRAINT "ex_edge_code";`, dbName);

    // 恢复后 sha256 严格一致
    const restoredObs = await plan.readPhysical(prisma);
    assert.ok(restoredObs);
    assert.equal(restoredObs.sha256, "a8e0617a27bda57975cb087a47eee44fd9110b8ea094db3445eb453e1f5d6355");

    await t.test("结构观察核对主键、实际键列、NULL 唯一语义、枚举顺序及最新预期", async () => {
      const ddl = `
        CREATE TYPE "review_state" AS ENUM ('open', 'can''t close');
        CREATE TABLE "review_probe" ("id" INTEGER NOT NULL, "code" TEXT, "state" "review_state" NOT NULL DEFAULT 'open',
          "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "amount" NUMERIC(10,2),
          "note" TEXT DEFAULT 'null', CONSTRAINT "review_pk" PRIMARY KEY ("id"),
          CONSTRAINT "review_positive" CHECK ("id" > 0), CONSTRAINT "review_length" CHECK (length("code") <= 5),
          CONSTRAINT "review_amount" CHECK ("amount" > 0));
        CREATE UNIQUE INDEX "review_key" ON "review_probe" ("code", "state");`;
      runSql(ddl, dbName);
      const expected = postgresStructureFromMigrations([ddl]);
      const read = () => readPostgresPhysicalData(prisma, expected, "0.2.0");
      const original = await read();
      assert.ok(original);
      const samePrecision = postgresStructureFromMigrations([ddl.replace("CURRENT_TIMESTAMP", "CURRENT_TIMESTAMP(3)")]);
      assert.equal((await readPostgresPhysicalData(prisma, samePrecision, "0.2.0")).sha256, original.sha256,
        "显式毫秒精度与 TIMESTAMP(3) 列自身的舍入规则一致");
      const check = expected[0].checks[0];
      const clause = check.clause;
      check.clause = '"id" > 1';
      assert.equal(await read(), undefined, "复用数组也须按当前 CHECK 核对");
      check.clause = clause;
      async function rejectsDrift(description, change) {
        await prisma.$transaction(async tx => {
          await tx.$executeRaw`SAVEPOINT before_drift`;
          await change(tx);
          assert.equal(await readPostgresPhysicalData(tx, expected, "0.2.0"), undefined, description);
          await tx.$executeRaw`ROLLBACK TO SAVEPOINT before_drift`;
        });
        assert.equal((await read()).sha256, original.sha256);
      }
      await rejectsDrift("迁移声明的持久表不能改为崩溃后会被清空的 UNLOGGED 表", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" SET UNLOGGED`);
      await rejectsDrift("时间默认值不能将毫秒舍入到整秒", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "createdAt" SET DEFAULT CURRENT_TIMESTAMP(0)`);
      await rejectsDrift("比较前截断会放行过长文本", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" DROP CONSTRAINT "review_length",
          ADD CONSTRAINT "review_length" CHECK (length("code"::varchar(5)) <= 5)`);
      await rejectsDrift("比较前取整会丢失小数金额", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" DROP CONSTRAINT "review_amount",
          ADD CONSTRAINT "review_amount" CHECK (CAST("amount" AS numeric(10,0)) > 0)`);
      await rejectsDrift("相同 CHECK 原文仍须验证已有数据", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" DROP CONSTRAINT "review_positive",
          ADD CONSTRAINT "review_positive" CHECK ("id" > 0) NOT VALID`);
      await rejectsDrift("文本默认值 'null' 与空值不同", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "note" DROP DEFAULT`);
      await rejectsDrift("枚举默认值变化", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "state" SET DEFAULT 'can''t close'`);
      await rejectsDrift("普通主键变为自动生成的标识列", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "id" ADD GENERATED ALWAYS AS IDENTITY`);
      await rejectsDrift("生成列与普通列的默认表达式相同时仍须拒绝", tx =>
        tx.$executeRaw`ALTER TABLE "review_probe" DROP COLUMN "note", ADD COLUMN "note" TEXT GENERATED ALWAYS AS ('null'::text) STORED`);
      await rejectsDrift("INCLUDE 列不能充当联合唯一键的一列", async tx => {
        await tx.$executeRaw`DROP INDEX "review_key"`;
        await tx.$executeRaw`CREATE UNIQUE INDEX "review_key" ON "review_probe" ("code") INCLUDE ("state")`;
      });
      await rejectsDrift("NULL 唯一性改变", async tx => {
        await tx.$executeRaw`DROP INDEX "review_key"`;
        await tx.$executeRaw`CREATE UNIQUE INDEX "review_key" ON "review_probe" ("code", "state") NULLS NOT DISTINCT`;
      });
      await rejectsDrift("同名唯一索引替代主键", async tx => {
        await tx.$executeRaw`ALTER TABLE "review_probe" DROP CONSTRAINT "review_pk"`;
        await tx.$executeRaw`CREATE UNIQUE INDEX "review_pk" ON "review_probe" ("id")`;
      });
      await rejectsDrift("枚举追加值", tx => tx.$executeRaw`ALTER TYPE "review_state" ADD VALUE 'pending' BEFORE 'open'`);
      await rejectsDrift("枚举同名同值但次序相反", async tx => {
        await tx.$executeRaw`ALTER TYPE "review_state" RENAME TO "old_state"`;
        await tx.$executeRaw`CREATE TYPE "review_state" AS ENUM ('can''t close', 'open')`;
        await tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "state" DROP DEFAULT`;
        await tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "state" TYPE "review_state" USING "state"::text::"review_state"`;
        await tx.$executeRaw`ALTER TABLE "review_probe" ALTER COLUMN "state" SET DEFAULT 'open'`;
      });
    });

    // 2) 普通成员的三个角色及六项乱序权限。管理员的通配权限会掩盖权限顺序回归。
    await prisma.tenant.create({
      data: { id: "t_edge", code: "edge", name: "Edge Tenant", status: "ACTIVE" },
    });
    await prisma.organizationUnit.create({
      data: { id: "org_edge", tenantId: "t_edge", code: "hq", name: "HQ", type: "OPERATOR", status: "enabled" },
    });
    const permIds = ["perm_z", "perm_a", "perm_m", "perm_b", "perm_k", "perm_c"];
    for (const pid of permIds) {
      await prisma.permission.create({
        data: { id: pid, code: `system:${pid}:manage`, name: pid, module: "system" },
      });
    }
    for (const rid of ["role_c", "role_a", "role_b"]) {
      await prisma.role.create({
        data: {
          id: rid, tenantId: "t_edge", code: rid, name: rid, scope: "OPERATOR",
          dataScope: "ALL", isActive: true, fixedAllPermissions: false, enabledBusinessScopes: [],
        },
      });
    }
    // 故意乱序写入关联行，验证 PG 堆表顺序下 ORDER BY roleId / permissionId 依然严格对齐
    await prisma.rolePermission.createMany({
      data: [
        { roleId: "role_c", permissionId: "perm_z" },
        { roleId: "role_c", permissionId: "perm_a" },
        { roleId: "role_a", permissionId: "perm_m" },
        { roleId: "role_a", permissionId: "perm_b" },
        { roleId: "role_b", permissionId: "perm_k" },
        { roleId: "role_b", permissionId: "perm_c" },
      ],
    });
    await prisma.user.create({
      data: {
        id: "u_edge", tenantId: "t_edge", organizationId: "org_edge",
        account: "admin", displayName: "Edge Admin", passwordHash: "not-used",
        isActive: true, isPlatformAdmin: false, isSaasAdmin: false, mustChangePassword: false,
      },
    });
    await prisma.userRole.createMany({
      data: [
        { userId: "u_edge", roleId: "role_c" },
        { userId: "u_edge", roleId: "role_a" },
        { userId: "u_edge", roleId: "role_b" },
      ],
    });
    await prisma.authSession.create({
      data: {
        id: "sess_edge", userId: "u_edge", audience: "operator",
        currentWorkspaceId: "ws_1", refreshTokenHash: "hash_edge_1",
        expiresAt: new Date(Date.now() + 3600_000),
      },
    });

    const identityRepo = new PlatformIdentityRepository(prisma);
    const ormUser = await identityRepo.findUserById("u_edge");
    assert.deepEqual(ormUser.roleIds, ["role_a", "role_b", "role_c"]);
    assert.deepEqual(ormUser.permissions, ["b", "m", "c", "k", "a", "z"].map(id => `system:perm_${id}:manage`));
    const rawTxUser = await prisma.$transaction(tx => identityRepo.findUserByIdInPostgresTransaction("u_edge", tx));
    assert.equal(isDeepStrictEqual(ormUser, rawTxUser), true, "ORM findUserById 与 PG 事务 SQL 映射须完全一致");
    await prisma.$transaction(async tx => {
      await tx.user.update({ where: { id: "u_edge" }, data: { isPlatformAdmin: true } });
      const admin = await identityRepo.findUserById("u_edge", tx);
      assert.deepEqual(admin.permissions, ["*"]);
      assert.deepEqual(await identityRepo.findUserByIdInPostgresTransaction("u_edge", tx), admin);
      await tx.user.update({ where: { id: "u_edge" }, data: { isPlatformAdmin: false } });
    });

    const platformAuth = new PlatformAuthService(
      identityRepo,
      configService,
      { read: async () => undefined },
      { read: async () => undefined },
      prisma,
    );

    const bearer = `Bearer ${platformAuth.signAccessToken({
      sid: "sess_edge", sub: "u_edge", tid: "t_edge", wid: "ws_1", aud: "operator",
      exp: Math.floor(Date.now() / 1000) + 300,
    })}`;
    queryCount = 0;
    const resolved = await platformAuth.resolveAccessContext(bearer);
    assert.equal(queryCount, 1, "resolveAccessContext 应仅执行 1 次 PostgreSQL 查询");
    assert.ok(resolved);
    assert.equal(isDeepStrictEqual(resolved.user, ormUser), true, "单查询认证返回的用户结构须与 ORM findUserById 完全一致");

    // 工作空间切换冲突仍精确抛出 409 ConflictException
    const staleWsBearer = `Bearer ${platformAuth.signAccessToken({
      sid: "sess_edge", sub: "u_edge", tid: "t_edge", wid: "ws_stale", aud: "operator",
      exp: Math.floor(Date.now() / 1000) + 300,
    })}`;
    await assert.rejects(() => platformAuth.resolveAccessContext(staleWsBearer), ConflictException);

    // 3) PlatformPrincipalAuthority 批处理加锁：无论角色/权限数量多少，事务内固定为 7 条锁语句 + 2 条单查询复核（共 9 条）
    const authority = new PlatformPrincipalAuthority(
      identityRepo,
      undefined,
      { read: (tx, input) => identityRepo.readCurrentIdentityInPostgresTransaction(tx, input) },
    );
    await runWithRequestIdentity(
      {
        userId: "u_edge",
        tenantId: "t_edge",
        audience: "operator",
        accessSession: resolved.accessSession,
      },
      () => prisma.$transaction(async tx => {
        queryCount = 0;
        const locked = await authority.lock(
          tx,
          { tenantId: "t_edge", subjectId: "u_edge", audience: "operator" },
          "t_edge",
        );
        assert.equal(isDeepStrictEqual(locked.user, ormUser), true, "主体锁首次读取用户须与 ORM 完全一致");
        const revalidated = await locked.revalidate();
        assert.equal(isDeepStrictEqual(revalidated, ormUser), true, "主体锁复核读取用户须与 ORM 完全一致");
        assert.equal(queryCount, 9, `批处理主体锁事务内预期固定 9 条 SQL（7 条锁 + 2 次复核），实测 ${queryCount} 条`);
      }),
    );

    // Permission is platform-global. Holding tenant A's read lease exposes the cross-tenant lock point.
    await t.test("不同租户的纯读取可并发持有同一全局 Permission 行", async () => {
      await prisma.tenant.create({
        data: { id: "t_edge_b", code: "edge-b", name: "Edge Tenant B", status: "ACTIVE" },
      });
      await prisma.organizationUnit.create({
        data: { id: "org_edge_b", tenantId: "t_edge_b", code: "hq", name: "HQ", type: "OPERATOR", status: "enabled" },
      });
      await prisma.role.create({
        data: { id: "role_edge_b", tenantId: "t_edge_b", code: "reader", name: "Reader", scope: "OPERATOR",
          dataScope: "ALL", isActive: true, fixedAllPermissions: false, enabledBusinessScopes: [] },
      });
      await prisma.rolePermission.create({ data: { roleId: "role_edge_b", permissionId: "perm_a" } });
      await prisma.user.create({
        data: { id: "u_edge_b", tenantId: "t_edge_b", organizationId: "org_edge_b", account: "admin",
          displayName: "Edge Admin B", passwordHash: "not-used", isActive: true, isPlatformAdmin: false,
          isSaasAdmin: false, mustChangePassword: false },
      });
      await prisma.userRole.create({ data: { userId: "u_edge_b", roleId: "role_edge_b" } });
      await prisma.authSession.create({
        data: { id: "sess_edge_b", userId: "u_edge_b", audience: "operator", refreshTokenHash: "hash_edge_b",
          expiresAt: new Date(Date.now() + 3600_000) },
      });
      const secondBearer = `Bearer ${platformAuth.signAccessToken({
        sid: "sess_edge_b", sub: "u_edge_b", tid: "t_edge_b", aud: "operator", exp: Math.floor(Date.now() / 1000) + 300,
      })}`;
      const secondIdentity = await platformAuth.resolveAccessContext(secondBearer);
      assert.ok(secondIdentity);

      let acquiredResolve, acquiredReject, releaseResolve;
      const acquired = new Promise((resolve, reject) => { acquiredResolve = resolve; acquiredReject = reject; });
      const hold = new Promise(resolve => { releaseResolve = resolve; });
      const firstIdentity = { userId: "u_edge", tenantId: "t_edge", audience: "operator", accessSession: resolved.accessSession };
      const secondContext = { userId: "u_edge_b", tenantId: "t_edge_b", audience: "operator", accessSession: secondIdentity.accessSession };
      const firstRead = runWithRequestIdentity(firstIdentity, () => prisma.$transaction(async tx => {
        await authority.lockRead(tx, { tenantId: "t_edge", subjectId: "u_edge", audience: "operator" });
        acquiredResolve();
        await hold;
      }, { timeout: 15_000 }));
      firstRead.catch(acquiredReject);

      try {
        await acquired;
        const secondRead = await runWithRequestIdentity(secondContext, () => prisma.$transaction(async tx => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '3s'`;
          const lease = await authority.lockRead(tx, { tenantId: "t_edge_b", subjectId: "u_edge_b", audience: "operator" });
          assert.equal(lease.user.id, "u_edge_b");
        }, { timeout: 10_000 }));
        assert.equal(secondRead, undefined);
      } finally {
        releaseResolve();
        await firstRead;
      }
    });

    await t.test("PG17 身份按每个角色一行返回，空权限、旧主角色与撤权逐次对齐 ORM", async () => {
      const rowCounts = [];
      const observed = prisma.$extends({ query: { async $queryRaw({ args, query }) {
        const rows = await query(args);
        rowCounts.push(rows.length);
        return rows;
      } } });
      const repository = new PlatformIdentityRepository(observed);
      const input = { userId: "u_edge", sessionId: "sess_edge", tenantId: "t_edge", workspaceId: "ws_1", audience: "operator" };
      async function compare(roleIds) {
        const user = await repository.findUserById(input.userId);
        assert.deepEqual(user.roleIds, roleIds);
        const access = { ...input, now: new Date() };
        rowCounts.length = 0;
        assert.deepEqual((await repository.resolveOperatorAccessInPostgres(access)).user, user);
        await observed.$transaction(async tx => {
          assert.deepEqual(await repository.findUserByIdInPostgresTransaction(input.userId, tx), user);
          assert.deepEqual((await repository.readCurrentIdentityInPostgresTransaction(tx, access)).user, user);
        });
        // 无角色时仍须返回一行有效账号。权限数量不能放大账号、组织和会话的行数。
        assert.deepEqual(rowCounts, Array(3).fill(Math.max(1, roleIds.length)));
        return user.permissions;
      }
      const where = { id: input.userId };
      await prisma.user.update({ where, data: { roleId: "role_a", isPlatformAdmin: false } });
      await compare(["role_a", "role_b", "role_c"]);
      await prisma.userRole.deleteMany({ where: { userId: input.userId, roleId: "role_a" } });
      await prisma.rolePermission.deleteMany({ where: { roleId: "role_c" } });
      const permissions = await compare(["role_b", "role_c", "role_a"]);
      assert.deepEqual(permissions, ["c", "k", "b", "m"].map(id => "system:perm_" + id + ":manage"));
      await prisma.userRole.deleteMany({ where: { userId: input.userId } });
      await prisma.user.update({ where, data: { roleId: null } });
      assert.deepEqual(await compare([]), []);
    });

    // 4) consumeRateLimitBucket 与 recordFailedLogin 均为单条原子 SQL 往返
    queryCount = 0;
    const c1 = await consumeRateLimitBucket(prisma, { code: "edge_rl", limit: 2, windowSeconds: 60 }, "ip:1", 1_700_000_000_000, undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    assert.equal(c1, 1);
    assert.equal(queryCount, 1, "consumeRateLimitBucket 正常递增应仅执行 1 条 RETURNING SQL");
    queryCount = 0;
    const c2 = await consumeRateLimitBucket(prisma, { code: "edge_rl", limit: 2, windowSeconds: 60 }, "ip:1", 1_700_000_000_500, undefined, PLATFORM_API_RATE_LIMIT_TABLE);
    assert.equal(c2, 2);
    assert.equal(queryCount, 1);

    const failKey = "edge:admin";
    queryCount = 0;
    await platformAuth.recordFailedLogin(failKey, { enabled: true, maxFailures: 3, windowMinutes: 15, lockMinutes: 15 });
    assert.equal(queryCount, 1, "recordFailedLogin PG 原子 UPSERT 应仅执行 1 条 SQL");
    queryCount = 0;
    await platformAuth.recordFailedLogin(failKey, { enabled: true, maxFailures: 3, windowMinutes: 15, lockMinutes: 15 });
    assert.equal(queryCount, 1);
    await platformAuth.recordFailedLogin(failKey, { enabled: true, maxFailures: 3, windowMinutes: 15, lockMinutes: 15 });
    await assert.rejects(
      () => platformAuth.assertNotLocked(failKey, { enabled: true, maxFailures: 3, windowMinutes: 15, lockMinutes: 15 }),
      UnauthorizedException,
    );
  } finally {
    if (prisma) await prisma.$disconnect().catch(() => undefined);
    const ownerCheck = runSql(
      `SELECT COALESCE(shobj_description(oid, 'pg_database'), '') FROM pg_catalog.pg_database WHERE datname = '${dbName}';`,
    );
    if (ownerCheck === marker) {
      runSql(`DROP DATABASE "${dbName}" WITH (FORCE);`);
    }
    assert.equal(
      runSql(`SELECT count(*) FROM pg_catalog.pg_database WHERE datname = '${dbName}';`),
      "0",
      "临时测试数据库必须彻底删除",
    );
  }
});
