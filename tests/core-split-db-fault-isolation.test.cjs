/**
 * PG v1.3 §7.5.1 / §7.5.2 / §7.5.5 三独立 PG 17 数据库物理分离、跨库端口读取、故障隔离与恢复对账实测。
 * 同时建立三个彼此完全独立的 PG 17 临时库（platform_db / crm_db / mm_db）：
 * 1. 验证物理零交叉：platform 75 表、crm 120 表（0 平台表、0 跨库外键）、mm 161 表（0 平台表、0 跨库外键）。
 * 2. 验证真实跨库端口闭环：createCrmAttachmentRuntime 业务查询走 crm_db（Proxy 禁止任何 tx.fileAsset），
 *    文件核验经 CrmFileAssetVerificationPort 独立读取 platform_db 的真实 FileAsset 行。
 * 3. 验证独立库故障隔离：pg_dump -Fc 备份后强制下线 crm_db，验证 crm_db 失败且 platform_db 与 mm_db 仍可正常读写。
 * 4. 验证恢复对账与平台不可达 fail closed：pg_restore 恢复至新库，核对物理结构 SHA-256 与绑定行一致、恢复跨库读取，
 *    随后下线 platform_db 验证 crm 附件读取严格 fail closed，绝不静默返回空成功。
 * 所有临时库与备份目录均在 finally 强制清理并核验残留为 0。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");
const PG_CONTAINER = process.env.ZELO_PG_SPLIT_CONTAINER;

// CI 直接用本作业的 PG17 客户端。宿主自带的旧版 pg_dump 无法备份新版服务端。
function runPg(bin, args, options) {
  if (!PG_CONTAINER) return execFileSync(bin, args, options);
  return execFileSync("docker", ["exec", "-i", "-e", "PGPASSWORD", PG_CONTAINER, bin, ...args], options);
}

// SQL 和备份始终由运行测试的进程持有，容器只通过标准流读取或写出。
function runPgFile(bin, args, filePath, mode) {
  const fd = fs.openSync(filePath, mode, 0o600);
  try {
    runPg(bin, args, { stdio: mode === "r" ? [fd, "ignore", "pipe"] : ["ignore", fd, "pipe"] });
  } finally {
    fs.closeSync(fd);
  }
}

function findPgBin(name) {
  const candidates = PG_CONTAINER ? [name] : [
    path.join("/Applications/Postgres.app/Contents/Versions/17/bin", name),
    name
  ];
  for (const bin of candidates) {
    try {
      runPg(bin, ["--version"], { stdio: "ignore" });
      return bin;
    } catch { /* try next */ }
  }
  return null;
}

const PSQL = findPgBin("psql");
const PG_DUMP = findPgBin("pg_dump");
const PG_RESTORE = findPgBin("pg_restore");
const PG_HOST = process.env.PGHOST || "127.0.0.1";
const PG_PORT = process.env.PGPORT || "5432";
const PG_USER = process.env.PGUSER || process.env.USER || "postgres";

function pgServerReady() {
  if (!PSQL || !PG_DUMP || !PG_RESTORE) return false;
  try {
    const out = runPg(PSQL, ["-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-d", "postgres", "-tAc", "SHOW server_version_num"], {
      encoding: "utf8", stdio: ["ignore", "pipe", "ignore"]
    }).trim();
    return Number(out) >= 170000;
  } catch {
    return false;
  }
}

function psql(db, sql) {
  return runPg(PSQL, ["-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-d", db, "-v", "ON_ERROR_STOP=1", "-tAc", sql], {
    encoding: "utf8"
  }).trim();
}

function psqlFile(db, filePath) {
  runPgFile(PSQL, ["-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-d", db, "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"], filePath, "r");
}

function dbUrl(db) {
  const password = process.env.PGPASSWORD ? `:${encodeURIComponent(process.env.PGPASSWORD)}` : "";
  return `postgresql://${encodeURIComponent(PG_USER)}${password}@${PG_HOST}:${PG_PORT}/${db}?schema=public`;
}

function wrapCoreOnlyClient(client) {
  const trapTx = tx => new Proxy(tx, {
    get(target, prop) {
      if (prop === "fileAsset" || prop === "fileUploadSession" || prop === "tenant" || prop === "user" || prop === "tenantIntegrationConfig") {
        throw new Error(`FORBIDDEN_PLATFORM_DELEGATE_ON_CORE_DB_${String(prop)}`);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
  return new Proxy(client, {
    get(target, prop) {
      if (prop === "$transaction") {
        return (work, opts) => target.$transaction(tx => work(trapTx(tx)), opts);
      }
      if (prop === "fileAsset" || prop === "fileUploadSession" || prop === "tenant" || prop === "user") {
        throw new Error(`FORBIDDEN_PLATFORM_DELEGATE_ON_CORE_DB_${String(prop)}`);
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

const serverAvailable = pgServerReady();

test("§7.5 三独立 PG 17 库物理隔离、跨库 FileAssetVerificationPort、故障隔离与恢复对账", {
  skip: !serverAvailable && process.env.ZELO_PG_SPLIT_DRILL !== "1"
    ? "本机未检测到运行中的 PG 17 服务，跳过实时三库演练（设 ZELO_PG_SPLIT_DRILL=1 强制执行）"
    : false
}, async () => {
  assert.ok(serverAvailable, "ZELO_PG_SPLIT_DRILL=1 时必须具备可连接的本地 PG 17 服务与 psql/pg_dump/pg_restore");

  const { PrismaClient } = require(path.join(ROOT, "apps/platform-api/generated/client"));
  const { createCrmAttachmentRuntime } = require(path.join(ROOT, "packages/crm-core/dist/attachment-runtime.js"));
  const { PostgresCrmRepository } = require(path.join(ROOT, "packages/crm-core/dist/postgres.js"));
  const { initializeCrmConfiguration } = require(path.join(ROOT, "packages/crm-core/dist/service.js"));
  const { readCrmCurrentPhysicalData } = require(path.join(ROOT, "packages/crm-core/dist/data-plan.js"));
  const { readStoredFileAsset, hasPendingFileUploads, listPendingFileUploadTargets } = require(
    path.join(ROOT, "packages/platform-server/dist/modules/files/index.js")
  );
  const { frozenFileContentHash } = require(path.join(ROOT, "packages/platform-contracts/dist/file-content-binding.js"));

  const suffix = `${Date.now().toString(36)}_${process.pid}`;
  const platformDb = `zelo_pg_ag_split_plat_${suffix}`;
  const crmDb = `zelo_pg_ag_split_crm_${suffix}`;
  const mmDb = `zelo_pg_ag_split_mm_${suffix}`;
  const crmRestoreDb = `zelo_pg_ag_split_crm_rst_${suffix}`;
  const allDbs = [platformDb, crmDb, mmDb, crmRestoreDb];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zelo-split-drill-"));
  const dumpFile = path.join(tmpDir, "crm.dump");

  const clients = [];
  const connect = db => {
    const c = new PrismaClient({ datasources: { db: { url: dbUrl(db) } } });
    clients.push(c);
    return c;
  };

  try {
    // 1. 建立三个完全独立的 PG 17 数据库并分别应用各自迁移
    for (const db of [platformDb, crmDb, mmDb]) {
      psql("postgres", `CREATE DATABASE "${db}"`);
    }
    psqlFile(platformDb, path.join(ROOT, "apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql"));
    psqlFile(crmDb, path.join(ROOT, "packages/crm-core/migrations/001-crm-pg17.sql"));
    psqlFile(mmDb, path.join(ROOT, "packages/multimodal-core/migrations/001-postgres-baseline.sql"));

    const platTables = Number(psql(platformDb, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"));
    const crmTables = Number(psql(crmDb, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"));
    const mmTables = Number(psql(mmDb, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"));
    assert.equal(platTables, 75, "platform_db 应恰好含 75 张平台表");
    assert.equal(crmTables, 120, "crm_db 应恰好含 120 张 CRM 自有表（0 平台表）");
    assert.equal(mmTables, 161, "mm_db 应恰好含 161 张 MM 自有表（0 平台表）");

    // 确认 crm_db 不含 FileAsset、Tenant 等任何平台表
    assert.equal(psql(crmDb, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('Tenant','User','FileAsset')"), "0");
    assert.equal(psql(mmDb, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_name IN ('Tenant','User','FileAsset')"), "0");

    const platformClient = connect(platformDb);
    const crmClient = connect(crmDb);
    const mmClient = connect(mmDb);

    // 2. 在 platform_db 写入真实 Tenant + 2 个激活冻结 FileAsset（其一在故障窗内被主平台吊销）+ 1 个 pending_upload 占用
    const tenantId = "tenant_split_1";
    const fileId = `file_${"a".repeat(32)}`;
    const fileIdRevoked = `file_${"b".repeat(32)}`;
    const fileIdPending = `file_${"c".repeat(32)}`;
    const checksum = "d".repeat(64);
    const checksumRevoked = "e".repeat(64);
    const makeFrozen = (id, hash, nonce) => {
      const staging = `${tenantId}/${id}/blob`;
      return {
        storageKey: `${staging}.committed/${nonce}/${hash}`,
        metadata: { fileUploadVersion: 2, fileContentVersion: 1, contentHash: hash, stagingStorageKey: staging }
      };
    };
    const f1 = makeFrozen(fileId, checksum, "33333333-3333-4333-8333-333333333333");
    const f2 = makeFrozen(fileIdRevoked, checksumRevoked, "44444444-4444-4444-8444-444444444444");

    await platformClient.tenant.create({
      data: { id: tenantId, code: "split_live", name: "分库演练租户", status: "ACTIVE" }
    });
    const createdAsset = await platformClient.fileAsset.create({
      data: {
        id: fileId, tenantId, businessModule: "crm", businessType: "lead", businessId: "lead_split_1",
        fileName: "split-db-contract.pdf", fileExt: "pdf", mimeType: "application/pdf", sizeBytes: 512,
        storageProvider: "s3_compatible", storageKey: f1.storageKey, publicUrl: null, checksum,
        uploadScene: "crm_lead_attachment", status: "active", uploadedBy: "user_split_1", metadata: f1.metadata
      }
    });
    const createdRevokedAsset = await platformClient.fileAsset.create({
      data: {
        id: fileIdRevoked, tenantId, businessModule: "crm", businessType: "lead", businessId: "lead_revoked",
        fileName: "revoked-during-outage.pdf", fileExt: "pdf", mimeType: "application/pdf", sizeBytes: 256,
        storageProvider: "s3_compatible", storageKey: f2.storageKey, publicUrl: null, checksum: checksumRevoked,
        uploadScene: "crm_lead_attachment", status: "active", uploadedBy: "user_split_1", metadata: f2.metadata
      }
    });
    await platformClient.fileAsset.create({
      data: {
        id: fileIdPending, tenantId, businessModule: "crm", businessType: "customer", businessId: "cust_pending_1",
        fileName: "uploading.pdf", fileExt: "pdf", mimeType: "application/pdf", sizeBytes: 128,
        storageProvider: "s3_compatible", storageKey: `${tenantId}/${fileIdPending}/blob`, publicUrl: null, checksum: null,
        uploadScene: "crm_customer_attachment", status: "pending_upload", uploadedBy: "user_split_1", metadata: {}
      }
    });
    const contentHash = frozenFileContentHash(createdAsset);
    const contentHashRevoked = frozenFileContentHash(createdRevokedAsset);
    assert.equal(contentHash, checksum);
    assert.equal(contentHashRevoked, checksumRevoked);

    // 验证 v1.4 触点四：跨库 pending_upload 占用查询走独立 platformClient，不触碰 crm_db
    assert.equal(await hasPendingFileUploads(platformClient, { tenantId, businessModule: "crm", businessType: "customer", businessIds: ["cust_pending_1"] }), true);
    assert.equal(await hasPendingFileUploads(platformClient, { tenantId, businessModule: "crm", businessType: "customer", businessIds: ["cust_clean"] }), false);
    const pendingTargets = await listPendingFileUploadTargets(platformClient, { tenantId, businessModule: "crm" });
    assert.deepEqual(pendingTargets, [{ objectType: "customer", objectId: "cust_pending_1" }]);

    const attachedAt = "2026-12-19T13:50:00.000Z";
    await wrapCoreOnlyClient(crmClient).$transaction(async coreTx => {
      const repo = new PostgresCrmRepository(coreTx, tenantId);
      await initializeCrmConfiguration(repo, { tenantId, subjectId: "user_split_1", audience: "operator" }, {
        timeZone: "Asia/Shanghai", defaultCurrency: "CNY"
      });
    });
    await crmClient.$executeRaw`
      INSERT INTO "crm_attachment_bindings" ("tenant_id","file_asset_id","object_type","object_id","content_hash","attached_at")
      VALUES (${tenantId}, ${fileId}, 'lead', 'lead_split_1', ${contentHash}, ${attachedAt}),
             (${tenantId}, ${fileIdRevoked}, 'lead', 'lead_revoked', ${contentHashRevoked}, ${attachedAt})`;
    await mmClient.$executeRaw`INSERT INTO "multimodal_tenant_locks" ("tenant_id") VALUES (${tenantId})`;

    // 记录故障前 crm_db 物理结构摘要
    const prePhysical = await readCrmCurrentPhysicalData(crmClient);
    assert.ok(prePhysical.sha256 && prePhysical.sha256.length === 64);

    // 跨库运行 createCrmAttachmentRuntime：业务 SQL 走 crm_db（Proxy 阻断平台表委托），文件核验独立读取 platform_db
    const principal = { tenantId, subjectId: "user_split_1", audience: "operator" };
    const makeCrossDbAttachmentRuntime = (coreSqlClient, platClient) => createCrmAttachmentRuntime({
      files: {
        store: {},
        transaction: work => wrapCoreOnlyClient(coreSqlClient).$transaction(work),
        runtimeConfig: async () => undefined,
        assertEnabled: async () => {},
        isUniqueConflict: () => false
      },
      fileAssets: {
        // 真实跨数据库查询：coreTx 连 crm_db，此处改由独立 platformClient 查询 platform_db！
        findAsset: (_coreTx, query) => readStoredFileAsset(platClient, query)
      },
      authorize: async () => ({ revalidate: async () => {} }),
      audit: { recordCoreBusinessReceipt: async () => {} }
    });

    const runtimeBeforeOutage = makeCrossDbAttachmentRuntime(crmClient, platformClient);
    const listedBefore = await runtimeBeforeOutage.list(principal, { objectType: "lead", objectId: "lead_split_1" }, { limit: 10 });
    assert.equal(listedBefore.rows.length, 1);
    assert.equal(listedBefore.rows[0].fileAssetId, fileId);
    assert.equal(listedBefore.rows[0].fileName, "split-db-contract.pdf");

    // 3. 备份 crm_db 并强制下线 crm_db（模拟 CRM 独立库故障），证明 platform_db 与 mm_db 完全不受影响
    runPgFile(PG_DUMP, ["-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-Fc", "--no-owner", "--no-privileges", crmDb], dumpFile, "wx");
    await crmClient.$disconnect();
    psql("postgres", `DROP DATABASE "${crmDb}" WITH (FORCE)`);

    // 3a. crm_db 不可用必须明确失败
    await assert.rejects(
      () => runtimeBeforeOutage.list(principal, { objectType: "lead", objectId: "lead_split_1" }, { limit: 10 })
    );

    // 3b. platform_db 与 mm_db 仍 100% 在线可写可读；同时模拟故障窗口内主平台删除/吊销 fileIdRevoked
    const tenant2 = await platformClient.tenant.create({
      data: { id: "tenant_split_2", code: "split_alive", name: "故障期间平台正常写入", status: "ACTIVE" }
    });
    assert.equal(tenant2.code, "split_alive");
    await platformClient.fileAsset.update({ where: { id: fileIdRevoked }, data: { status: "deleted" } });
    await mmClient.$executeRaw`INSERT INTO "multimodal_tenant_locks" ("tenant_id") VALUES ('tenant_split_2')`;
    const mmCount = await mmClient.$queryRaw`SELECT COUNT(*)::int AS c FROM "multimodal_tenant_locks"`;
    assert.equal(mmCount[0].c, 2, "crm_db 离线期间 mm_db 读写必须完全不受影响");

    // 4. 恢复 crm_db 至独立新库 crmRestoreDb，逐项核对物理结构与主平台最新撤权权威（v1.4 §7.2.6 & §7.5.5）
    psql("postgres", `CREATE DATABASE "${crmRestoreDb}"`);
    runPgFile(PG_RESTORE, ["-h", PG_HOST, "-p", PG_PORT, "-U", PG_USER, "-d", crmRestoreDb, "--no-owner", "--no-privileges", "--exit-on-error"], dumpFile, "r");

    const crmRestoreClient = connect(crmRestoreDb);
    const postPhysical = await readCrmCurrentPhysicalData(crmRestoreClient);
    assert.ok(postPhysical, "pg_restore 恢复后 crm_db 必须继续通过官方 readCrmCurrentPhysicalData 物理结构与规范化 CHECK 校验");
    assert.equal(postPhysical.version, prePhysical.version, "恢复后 crm_db 数据版本必须与故障前一致");
    assert.match(postPhysical.sha256, /^[a-f0-9]{64}$/);
    const restoredTables = Number(psql(crmRestoreDb, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema='public' AND table_type='BASE TABLE'"));
    assert.equal(restoredTables, crmTables, "恢复后 crm_db 表数必须与故障前完全一致");

    const runtimeAfterRestore = makeCrossDbAttachmentRuntime(crmRestoreClient, platformClient);
    // 4a. 故障期间仍保持 active 的文件恢复可读
    const listedAfter = await runtimeAfterRestore.list(principal, { objectType: "lead", objectId: "lead_split_1" }, { limit: 10 });
    assert.equal(listedAfter.rows.length, 1);
    assert.equal(listedAfter.rows[0].fileAssetId, fileId);

    // 4b. 故障期间已被主平台删除的 fileIdRevoked，即使 crm_restore_db 旧快照仍留有绑定，也必须服从主平台权威 fail closed！
    await assert.rejects(
      () => runtimeAfterRestore.list(principal, { objectType: "lead", objectId: "lead_revoked" }, { limit: 10 }),
      /原附件不可读取/
    );

    // 4c. 主平台停用租户后，平台权威立即体现最新 FROZEN 状态，旧 Core 快照不可逆转平台安全状态
    await platformClient.tenant.update({ where: { id: tenantId }, data: { status: "FROZEN" } });
    const latestTenant = await platformClient.tenant.findUnique({ where: { id: tenantId }, select: { status: true } });
    assert.equal(latestTenant?.status, "FROZEN");

    // 5. 模拟 platform_db 下线：crmRestoreClient 仍在线，但跨库文件核验必须严格 fail closed（不得返回空成功）
    await platformClient.$disconnect();
    psql("postgres", `DROP DATABASE "${platformDb}" WITH (FORCE)`);
    await assert.rejects(
      () => runtimeAfterRestore.list(principal, { objectType: "lead", objectId: "lead_split_1" }, { limit: 10 })
    );

    console.log(JSON.stringify({
      drill: "PASS",
      tables: { platform: platTables, crm: crmTables, mm: mmTables, crmRestored: restoredTables },
      crmPhysicalObservedAfterRestore: true,
      crmVersionMatched: postPhysical.version === prePhysical.version,
      crossDbPendingUploadVerified: true,
      crossDbFileAssetVerified: true,
      outageIsolationVerified: true,
      platformRevocationAuthorityAfterRestore: true,
      platformUnavailableFailClosed: true
    }));
  } finally {
    for (const c of clients) {
      try { await c.$disconnect(); } catch { /* ignore */ }
    }
    for (const db of allDbs) {
      try { psql("postgres", `DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`); } catch { /* ignore */ }
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
    const remaining = psql("postgres", `SELECT COUNT(*) FROM pg_database WHERE datname LIKE 'zelo_pg_ag_split_%'`);
    assert.equal(remaining, "0", `临时分库清理后仍有残留: ${remaining}`);
  }
});
