"use strict";

/**
 * OPS-01C `restore-source`：把一份**已验证**的历史备份恢复到新建的专用源库。
 *
 * 为什么需要它：升级演练要有意义，源库必须**落后于**当前 schema——用一份已经
 * 包含全部迁移的备份去演练，`migrate deploy` 会新增 0 条，只证明了「deploy 能跑」，
 * 没有证明「升级这条路走得通」。因此先用升级前的历史备份造一个落后的专用源库，
 * 再对它做 OPS-01C 的升级与回滚演练。
 *
 * 两条硬边界：
 *   1. **不连接备份原来的库**。只接受 PostgreSQL 17 原生 plain SQL，
 *      目标来自客户端连接参数；切库、建/删库与源限定引用均拒绝；
 *   2. 目标库必须过专用库守卫，且必须是**新库**——不复用任何既有库。
 */

require("./legacy-checkout.cjs").stopLegacyCommand();

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { buildCloneDatabaseName, redact, OpsTargetError } = require("./dedicated-env.cjs");
const { assertPostgresDump, rewriteBackupForTarget, SAMPLE_TABLES, TABLE_COUNT_SQL, readCount } = require("./restore-core.cjs");
const { assertRestoreAiBarrier, readRetentionCertificates } = require("./ai-retention.cjs");
const { ROOT, requireTarget, requireAdminTarget, assertContainerEndpoint, log, fail, containerRunning, runPostgres, sql, databaseExists, quoteSqlIdentifier, isolateClone, grantCloneAccess } = require("./runtime.cjs");

const arg = (name) => {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
};

/**
 * 从 pg_dump 头部读出备份原来的库名。
 *
 * 只用于**改写与残留检查**，不用来建立任何连接。取不到时要求显式 `--source-name`：
 * 猜一个名字会让残留检查形同虚设（改写目标错了，检查自然也查不出问题）。
 */
function detectSourceName(sqlText) {
  // 原生 pg_dump 不携带可执行切库命令；没有可信数据库名头部就要求 --source-name。
  const match = sqlText.slice(0, 4000).match(/^--\s+(?:Source database|Database):\s*([A-Za-z0-9_]{1,63})\s*$/mu);
  return match?.[1];
}

void (async () => {
  let target;
  let admin;
  let applicationAccount;
  try {
    // 目标库名以当前专用库为基底（`<专用库>_legacy_<时间戳>`），因此仍需先解析 env。
    target = assertContainerEndpoint(requireTarget());
    admin = requireAdminTarget(target);
    // 账号来自 DATABASE_URL，不能直接拼进以管理权限执行的 GRANT/REVOKE。
    applicationAccount = quoteSqlIdentifier(target.user);
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return;
  }
  if (!process.env.POSTGRES_BIN_DIR && !containerRunning()) fail("PostgreSQL 容器未运行，先跑 ops:preflight");

  const secrets = [target.password, admin.password].filter(Boolean);
  const fileArg = arg("file");
  if (!fileArg) { fail("必须用 --file 指定要恢复的备份；本脚本不猜测使用哪一份"); return; }
  const file = path.resolve(ROOT, fileArg);
  if (!fs.existsSync(file)) { fail(`备份文件不存在：${fileArg}`); return; }

  const body = fs.readFileSync(file);
  if (!body.length) { fail(`备份文件为空：${path.relative(ROOT, file)}`); return; }

  // 校验和必须存在且匹配：拿一份来源不明或已损坏的备份造源库，后面的演练结论全部无效。
  const sidecar = `${file}.sha256`;
  if (!fs.existsSync(sidecar)) { fail("缺少 .sha256 旁文件：只接受已验证的备份"); return; }
  const expected = fs.readFileSync(sidecar, "utf8").trim().split(/\s+/)[0];
  const actual = crypto.createHash("sha256").update(body).digest("hex");
  if (expected !== actual) { fail(`备份校验和不匹配：期望 ${expected}，实际 ${actual}`); return; }
  log(`  ✓ 校验和匹配：${actual}`);

  let text;
  try { text = assertPostgresDump(body); }
  catch (error) { fail(error.message); return; }
  const sourceName = arg("source-name") || detectSourceName(text);
  if (!sourceName) {
    fail("无法从备份头部识别原库名，请用 --source-name 显式指定（不指定就无法做残留检查）");
    return;
  }

  let legacyDb;
  const finalizing = arg('finalize-ai');
  try {
    if (finalizing) {
      const journalFile = path.resolve(ROOT, finalizing), allowed = path.join(ROOT, 'output') + path.sep;
      const stat = fs.lstatSync(journalFile);
      if (!journalFile.startsWith(allowed) || stat.isSymbolicLink() || !stat.isFile() || stat.size > 8192) throw new OpsTargetError('恢复接续记录不合法');
      const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'));
      const expectedPrefix = buildCloneDatabaseName(target.database, 'legacy', new Date('2000-01-01T00:00:00Z')).slice(0, -14);
      if (journal.version !== 'ops-ai-restore-1' || journal.baseDatabase !== target.database || journal.backupSha256 !== actual
        || typeof journal.database !== 'string' || !journal.database.startsWith(expectedPrefix)
        || !/^[0-9]{14}$/u.test(journal.database.slice(expectedPrefix.length))) throw new OpsTargetError('恢复接续记录与专用库/原备份不匹配');
      legacyDb = journal.database;
    } else legacyDb = buildCloneDatabaseName(target.database, "legacy");
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return;
  }
  if (legacyDb === sourceName) { fail("目标库与备份原库同名，拒绝执行"); return; }

  log(`OPS-01C 造历史源库：${path.relative(ROOT, file)}（原库 ${sourceName}）→ ${legacyDb}`);
  let created = false, createAttempted = false;
  try {
    if (!finalizing && databaseExists(admin, legacyDb)) {
      throw new OpsTargetError(`目标库 ${legacyDb} 已存在，拒绝复用既有库`);
    }
    if (!finalizing) {
      const script = rewriteBackupForTarget(text, sourceName, legacyDb);
      createAttempted = true;
      sql(admin, `CREATE DATABASE ${quoteSqlIdentifier(legacyDb)} TEMPLATE template0 ENCODING 'UTF8' ALLOW_CONNECTIONS false`, { database: "postgres" });
      created = true;
      isolateClone(admin, legacyDb);

      // 与演练走同一套内核：改写 + 拒绝仍指向原库的可执行语句。
      // PG 目标由连接参数决定；安全校验不改变业务字符串、注释或原迁移字节。
      const load = runPostgres("psql", admin, ["--single-transaction"], { input: script, database: legacyDb });
      if (load.status !== 0) {
        throw new OpsTargetError(`导入失败：${redact(String(load.stderr ?? ""), secrets)}`);
      }
    } else {
      if (!databaseExists(admin, legacyDb)) throw new OpsTargetError('待接续的恢复库不存在');
      created = true;
      log('  AI恢复接续：不再导入/覆盖原备份，只检查重放证明后决定是否授权');
    }

    const tables = readCount(sql(admin, TABLE_COUNT_SQL, { database: legacyDb }), "恢复库表数量");
    if (!tables) throw new OpsTargetError("导入后没有任何表，备份未生效");
    const migrations = readCount(sql(admin, 'SELECT COUNT(*) FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL', { database: legacyDb }), "恢复库迁移记录");
    const sampled = [];
    for (const table of SAMPLE_TABLES) {
      const exists = readCount(sql(admin, `SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = '${table}' AND table_type = 'BASE TABLE'`, { database: legacyDb }), "抽样表存在性");
      if (Number(exists) === 0) continue;
      sampled.push(`${table}=${readCount(sql(admin, `SELECT COUNT(*) FROM ${quoteSqlIdentifier(table)}`, { database: legacyDb }), "抽样行数")}`);
    }
    if (!sampled.length) {
      throw new OpsTargetError(`抽样表全部不存在（清单：${SAMPLE_TABLES.join("、")}），这份备份不像本项目的库`);
    }

    // 应用账号要能连上它：后续演练里 API 以应用账号连接克隆库，
    // 而克隆库的校验需要同时读源库与克隆库。授权在清理阶段回收。
    if (!finalizing && readCount(sql(admin, "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'ai_tasks'", { database: legacyDb }), "AI 表存在性")) {
      const directory = path.join(ROOT, 'output'); fs.mkdirSync(directory, { recursive: true });
      const journalFile = path.join(directory, `ops-ai-restore-${legacyDb}.json`);
      fs.writeFileSync(journalFile, JSON.stringify({ version: 'ops-ai-restore-1', database: legacyDb,
        baseDatabase: target.database, backupSha256: actual }, null, 2), { flag: 'wx' });
      log(`  隐私重放完成后，用同一 --file 加 --finalize-ai ${path.relative(ROOT, journalFile)} 与 --ai-retention-certificates 接续；不会重复导入。`);
    }
    const certificateFile = arg('ai-retention-certificates');
    const certificates = certificateFile ? readRetentionCertificates(path.resolve(ROOT, certificateFile)) : undefined;
    assertRestoreAiBarrier((statement, options) => sql(admin, statement, options), legacyDb, actual, certificates, process.env.OPS_AI_RETENTION_PUBLIC_KEY);
    grantCloneAccess(admin, legacyDb, target.user);

    log(`  ✓ 表数量：${tables}`);
    log(`  ✓ 已应用迁移：${migrations} 条`);
    log(`  ✓ 抽样行数：${sampled.join("，")}`);
    log(`  ✓ 已授权应用账号 ${applicationAccount} 读写该库`);
    log(`\n✓ 历史源库就绪：${legacyDb}`);
    log("  下一步（演练时把 DATABASE_URL 指向该库）：");
    log(`    DATABASE_URL=\"<同一连接串，库名改为 ${legacyDb}>\" npm run ops:upgrade-drill -- --file ${path.relative(ROOT, file)}`);
    log("  清理（演练结束后）：");
    log(`    REVOKE ALL PRIVILEGES ON DATABASE ${quoteSqlIdentifier(legacyDb)} FROM ${applicationAccount};`);
    log(`    DROP DATABASE ${quoteSqlIdentifier(legacyDb)};`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`\n✗ 造历史源库失败：${redact(message, secrets)}`);
    if (created) {
      console.error(`  该库按设计保留供排查：${legacyDb}`);
      console.error(`  清理：REVOKE ALL PRIVILEGES ON DATABASE ${quoteSqlIdentifier(legacyDb)} FROM ${applicationAccount}; DROP DATABASE ${quoteSqlIdentifier(legacyDb)};`);
    } else if (createAttempted) {
      console.error(`  创建未获确认：按原库名 ${legacyDb} 核查，不复用、不重发创建操作。`);
    } else {
      console.error("  本次未创建任何库，无残留。");
    }
    console.error("  备份原库未被连接，也未被修改。");
    process.exit(1);
  }
})();
