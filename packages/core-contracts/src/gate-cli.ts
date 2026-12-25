/**
 * Core 强制接入自动化门禁 CLI 入口。
 * 用法：
 *   node packages/core-contracts/dist/gate-cli.js <core-dir> [--verify-exports] [--require-manifest] [--host <host.json>] [--json]
 *   node packages/core-contracts/dist/gate-cli.js --all [--verify-exports] [--repo <root>] [--json]
 *   node packages/core-contracts/dist/gate-cli.js --check-base [--repo <root>] [--json]
 * 退出码：0=通过，1=存在硬性规范违规，2=参数或执行错误。
 */
import { inspectBasePurity, inspectCoreGate, inspectWorkspaceGate, parseHostVersionsFile, type CoreGateOptions, type CoreGateFinding, type CoreGateReport } from "./gate";

export function runCoreGateCli(reviewedHost?: CoreGateOptions["reviewedHost"]) {
const args = process.argv.slice(2);
let targetDir: string | undefined;
let repoRoot: string | undefined;
let hostFile: string | undefined;
let verifyExports = false;
let requireManifestFile = false;
let checkAll = false;
let checkBase = false;
let json = false;

const usage = [
  "用法：",
  "  npm run core:gate -- <core-dir> [--verify-exports] [--require-manifest] [--host <host.json>] [--json]",
  "  npm run core:gate -- --all [--verify-exports] [--repo <root>] [--json]",
  "  npm run core:gate -- --check-base [--repo <root>] [--json]",
].join("\n");

function printFindings(findings: CoreGateFinding[], maxPerCode = 12): void {
  const counts = new Map<string, number>();
  for (const f of findings) {
    const seen = counts.get(f.code) ?? 0;
    counts.set(f.code, seen + 1);
    if (seen < maxPerCode) {
      const loc = f.line ? `${f.file}:${f.line}` : f.file;
      console.log(`  [${f.standard}][${f.code}] ${loc} — ${f.message}`);
      if (seen === 0) console.log(`    修复建议：${f.fixHint}`);
    }
  }
  for (const [code, total] of counts) {
    if (total > maxPerCode) console.log(`  ... [${code}] 其余 ${total - maxPerCode} 项已省略（传 --json 查看完整列表）`);
  }
}

function printCoreReport(report: CoreGateReport): void {
  const status = report.ok ? "PASS" : "FAIL";
  const idLabel = report.coreId ? `${report.coreId}${report.coreVersion ? `@${report.coreVersion}` : ""}` : report.coreDir;
  console.log(`[${status}] Core ${idLabel} (${report.coreDir})`);
  console.log(
    `  核查统计：manifest=${report.checks.manifestSource}, migrations=${report.checks.migrationsChecked}, ` +
    `controllers=${report.checks.controllersFound}, httpRegistered=${report.checks.httpRoutesRegistered}, ` +
    `ctrlVerified=${report.checks.controllerRoutesVerified}, openApi=${report.checks.openApiRoutesChecked}, ` +
    `portable=${report.checks.portableRoutesChecked}, adminFiles=${report.checks.adminFilesChecked}, cssFiles=${report.checks.cssFilesChecked}, ` +
    `aiDirs=${report.checks.aiDirectoriesVerified}, aiContribs=${report.checks.aiContributionsVerified}, ` +
    `findings=${report.findings.length}`,
  );
  if (report.findings.length) printFindings(report.findings);
}

try {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--help" || arg === "-h") {
      console.log(usage);
      process.exit(0);
    } else if (arg === "--json") json = true;
    else if (arg === "--verify-exports") verifyExports = true;
    else if (arg === "--require-manifest") requireManifestFile = true;
    else if (arg === "--all") checkAll = true;
    else if (arg === "--check-base") checkBase = true;
    else if (arg === "--repo") {
      if (!args[i + 1] || args[i + 1].startsWith("-")) throw new Error(`参数 --repo 缺少路径值\n${usage}`);
      repoRoot = args[++i];
    } else if (arg === "--host") {
      if (!args[i + 1] || args[i + 1].startsWith("-")) throw new Error(`参数 --host 缺少版本 JSON 路径\n${usage}`);
      hostFile = args[++i];
    } else if (!arg.startsWith("-")) {
      if (targetDir) throw new Error(`仅允许指定一个 Core 目录，检测到多余参数：${arg}\n${usage}`);
      targetDir = arg;
    } else {
      throw new Error(`无法识别的参数：${arg}\n${usage}`);
    }
  }

  const modeCount = Number(Boolean(targetDir)) + Number(checkAll) + Number(checkBase);
  if (modeCount === 0) throw new Error(usage);
  if (modeCount > 1) {
    throw new Error(`执行模式互斥：<core-dir>、--all（已包含底座纯净度检查）与 --check-base 只能任选其一。\n${usage}`);
  }

  const host = hostFile ? parseHostVersionsFile(hostFile) : undefined;

  if (checkBase) {
    const report = inspectBasePurity(repoRoot ?? process.cwd());
    if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else {
      console.log(`[${report.ok ? "PASS" : "FAIL"}] 底座零 Core 纯净度检查（${report.packagesChecked.length} 个公共包）`);
      if (report.findings.length) printFindings(report.findings);
    }
    process.exitCode = report.ok ? 0 : 1;
  } else if (checkAll) {
    const report = inspectWorkspaceGate(repoRoot ?? process.cwd(), { verifyExports, requireManifestFile, host, reviewedHost, checkBase: true });
    if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else {
      if (report.basePurity) {
        console.log(`[${report.basePurity.ok ? "PASS" : "FAIL"}] 底座零 Core 纯净度检查（${report.basePurity.packagesChecked.length} 个公共包）`);
        if (report.basePurity.findings.length) printFindings(report.basePurity.findings);
      }
      for (const core of report.cores) printCoreReport(core);
      if (report.crossCoreFindings.length) {
        console.log("[FAIL] 跨 Core 冲突检查：");
        printFindings(report.crossCoreFindings);
      }
      console.log(report.ok ? "\n全仓 Core 强制接入门禁通过。" : "\n全仓 Core 强制接入门禁未通过，请按上方 STD 阻断码修正。");
    }
    process.exitCode = report.ok ? 0 : 1;
  } else if (targetDir) {
    const report = inspectCoreGate(targetDir, { repoRoot, verifyExports, requireManifestFile, host, reviewedHost });
    if (json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    else printCoreReport(report);
    process.exitCode = report.ok ? 0 : 1;
  } else {
    throw new Error(usage);
  }
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  if (json) process.stdout.write(`${JSON.stringify({ ok: false, error: message })}\n`);
  else console.error(message);
  process.exitCode = 2;
}
}

if (require.main === module) runCoreGateCli();
