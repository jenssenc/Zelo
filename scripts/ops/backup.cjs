"use strict";

/**
 * OPS-01A `backup`：导出专用库并给出可校验的产物。
 *
 * 三个不能省的判定：空文件、非零退出码、缺少结束标记。
 * 少了任何一个，「备份成功」就可能只是生成了一个 0 字节文件——
 * 而这种备份要等到恢复那天才会暴露。
 */

require("./legacy-checkout.cjs").stopLegacyCommand();

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { redact } = require("./dedicated-env.cjs");
const { assertPostgresDump } = require("./restore-core.cjs");
const { ROOT, requireTarget, log, fail, containerRunning, runPostgres } = require("./runtime.cjs");

const BACKUP_DIR = process.env.OPS_BACKUP_DIR || path.join(ROOT, "backups");

void (() => {
  let target;
  try {
    target = requireTarget();
  } catch (error) {
    fail(error instanceof Error ? error.message : String(error));
    return;
  }
  if (!process.env.POSTGRES_BIN_DIR && !containerRunning()) fail("PostgreSQL 容器未运行，先跑 ops:preflight");

  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const file = path.join(BACKUP_DIR, `${target.database}-${stamp}.sql`);

  log(`OPS-01A 备份：${target.database} → ${path.relative(ROOT, file)}`);
  const dump = runPostgres("pg_dump", target, [
    "--format=plain", "--no-owner", "--no-privileges", "--quote-all-identifiers", "--inserts"
  ], { capture: true, database: target.database });

  if (dump.status !== 0) {
    fail(`pg_dump 失败：${redact(String(dump.stderr ?? ""), [target.password])}`);
    return;
  }
  const body = Buffer.isBuffer(dump.stdout) ? dump.stdout : Buffer.from(String(dump.stdout ?? ""));
  if (!body.length) {
    fail("pg_dump 退出码为 0 但输出为空——拒绝写出一个空备份");
    return;
  }
  try { assertPostgresDump(body); }
  catch (error) { fail(error.message); return; }

  fs.writeFileSync(file, body, { flag: "wx", mode: 0o600 });
  const checksum = crypto.createHash("sha256").update(body).digest("hex");
  fs.writeFileSync(`${file}.sha256`, `${checksum}  ${path.basename(file)}\n`, { flag: "wx", mode: 0o600 });

  log(`  文件：${path.relative(ROOT, file)}`);
  log(`  大小：${body.length} 字节`);
  log(`  sha256：${checksum}`);
  log("\n✓ 备份完成。恢复演练：npm run ops:restore-drill -- --file " + path.relative(ROOT, file));
})();
