/**
 * Skylark 底座 Core 强制接入自动化门禁引擎（STD-01 ~ STD-08）。
 * 覆盖：清单与包静态契约、SQL 迁移主权、Nest Controller ↔ CoreHttpContribution ↔ OpenAPI 三方闭环、
 * 前端路由/外壳/UI SDK 白名单/CSS 隔离与中性色 R=G=B、Agent 岗位目录与能力恢复链、跨 Core 与底座零耦合。
 * 只读检查，不修改目标源码、不写数据库、不启动网络请求或外部模型调用。
 */
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve } from "node:path";
import ts from "typescript";
import { CoreManifestSchema, CORE_MANIFEST_FILE, type CoreManifest } from "./manifest";
import { inspectCorePackage } from "./package";
import { CoreHostVersionsSchema, type CoreHostVersions } from "./compatibility";
import { CoreHttpContributionSchema, registerCoreHttpRoutes, type CoreHttpContribution, type CoreHttpRegistry } from "./http";
import {
  CoreAgentDirectorySchema,
  CoreAiContributionSchema,
  defineCoreAgentDirectory,
  parseCoreAiContribution,
  recoverableCoreAiCapabilities,
  type CoreAgentDirectory,
  type CoreAiContribution,
} from "./ai";
import { CoreEventContributionSchema, registerCoreEvents, type CoreEventContribution } from "./events";
import { registerCoreServers, type CoreServerContribution } from "./server";

export type GateSeverity = "error" | "warning";

export interface CoreGateFinding {
  code: string;
  standard: "STD-01" | "STD-02" | "STD-03" | "STD-04" | "STD-05" | "STD-06" | "STD-07" | "STD-08";
  severity: GateSeverity;
  file: string;
  line?: number;
  message: string;
  fixHint: string;
}

export interface CoreGateChecksSummary {
  manifestSource: "core.manifest.json" | "dist/manifest.js" | "missing";
  packageStaticChecked: boolean;
  migrationsChecked: number;
  controllersFound: number;
  httpRoutesRegistered: number;
  controllerRoutesVerified: number;
  openApiRoutesChecked: number;
  adminFilesChecked: number;
  cssFilesChecked: number;
  aiDirectoriesVerified: number;
  aiContributionsVerified: number;
  eventsVerified: boolean;
}

export interface CoreGateReport {
  ok: boolean;
  coreDir: string;
  coreId?: string;
  coreVersion?: string;
  verifyExports: boolean;
  assistantIds: string[];
  checks: CoreGateChecksSummary;
  findings: CoreGateFinding[];
}

export interface BasePurityReport {
  ok: boolean;
  repoRoot: string;
  packagesChecked: string[];
  findings: CoreGateFinding[];
}

export interface WorkspaceGateReport {
  ok: boolean;
  repoRoot: string;
  basePurity?: BasePurityReport;
  cores: CoreGateReport[];
  crossCoreFindings: CoreGateFinding[];
}

export interface CoreGateOptions {
  repoRoot?: string;
  verifyExports?: boolean;
  host?: CoreHostVersions;
  legacyApiRoutes?: readonly string[];
  /** 是否强制要求 core.manifest.json 已落盘（发包前 true；源码态默认 false 允许从 dist/manifest.js 读取）。 */
  requireManifestFile?: boolean;
}

/** 已被底座 @rental-os/platform-admin/ui 接管的 AntD 组件，禁止业务 Core 从 antd 直接值导入。 */
export const MANAGED_ANTD_COMPONENTS = new Set([
  "Alert", "App", "Button", "Checkbox", "Collapse", "ColorPicker", "DatePicker", "Drawer",
  "Dropdown", "Empty", "Form", "Input", "Modal", "Pagination", "Progress", "Radio", "Result",
  "Segmented", "Select", "Skeleton", "Slider", "Statistic", "Steps", "Switch", "Table", "Tabs",
  "TimePicker", "Tooltip", "Upload", "message", "notification",
]);

/** 禁止业务 Core 直接导入的模型厂商 SDK 与私有编排框架（必须走底座唯一 Model Gateway 与 Runtime）。 */
const FORBIDDEN_MODEL_SDK_PATTERNS = [
  /^openai(?:\/|$)/,
  /^@anthropic-ai\/sdk(?:\/|$)/,
  /^@google\/genai(?:\/|$)/,
  /^@google\/generative-ai(?:\/|$)/,
  /^langchain(?:\/|$)/,
  /^@langchain\//,
  /^@ai-sdk\//,
  /^ai$/,
];

/** 禁止 Core SQL 迁移修改、删除或抢注的底座受保护公共表（含 Prisma 默认模型表名小写与显式 @@map 表名）。 */
const PROTECTED_PLATFORM_TABLES = new Set([
  // Prisma apps/platform-api/prisma/schema.prisma 默认模型表名（小写归一化）与常用复数别名
  "tenant", "tenants", "organizationunit", "organizations", "organization_units",
  "user", "users", "role", "roles", "permission", "permissions",
  "userrole", "user_roles", "rolepermission", "role_permissions",
  "fileasset", "file_assets", "file_upload_sessions",
  "operationlog", "operation_logs", "audit_logs",
  "systemparameterset", "system_parameter_sets", "filterpreset", "filter_presets",
  "notificationtemplate", "notificationsendlog", "externaladapterlog", "asyncjob",
  "_prisma_migrations",
  // 底座显式 @@map 表与控制面表
  "auth_sessions", "auth_login_failures",
  "user_appearance_preferences", "tenant_appearance_profiles",
  "tenant_subscriptions", "tenant_subscription_segments", "subscription_feature_catalog",
  "tenant_feature_grants", "subscription_requests", "subscription_events", "subscription_standard_prices",
  "tenant_integration_configs", "tenant_integrations",
  "official_calendar_sources", "official_calendar_source_versions",
  "tenant_operator_invitations", "tenant_support_mailboxes", "tenant_support_emails",
  "service_identities", "service_identity_credentials",
  "core_tenant_grants", "core_member_assignments", "core_scope_bindings",
  "core_deployment_admissions", "core_operations", "core_installations", "core_schema_migrations",
]);

/** 底座公共表保留前缀（对应 platform-api / platform-core-host / ai-native-data）。 */
const PROTECTED_PLATFORM_TABLE_PREFIXES = [
  "platform_", "ai_", "commerce_", "automation_", "collaboration_", "federation_", "webhook_",
];

function isProtectedPlatformTable(tableLower: string): boolean {
  return PROTECTED_PLATFORM_TABLES.has(tableLower)
    || PROTECTED_PLATFORM_TABLE_PREFIXES.some(prefix => tableLower.startsWith(prefix));
}

/** 禁止 Core CSS 覆盖的底座外壳与受管组件内部选择器。 */
const FORBIDDEN_CSS_SELECTOR_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /(?:^|[\s>+~,(])\.workspace-main-panel(?=$|[\s>+~,.:[)])/, label: ".workspace-main-panel" },
  { pattern: /(?:^|[\s>+~,(])\.platform-shell(?=$|[\s>+~,.:[)])/, label: ".platform-shell" },
  { pattern: /(?:^|[\s>+~,(])\.business-shell(?=$|[\s>+~,.:[)])/, label: ".business-shell" },
  { pattern: /(?:^|[\s>+~,(])\.ant-layout(?:-sider|-header|-content|-footer)?(?=$|[\s>+~,.:[)])/, label: ".ant-layout*" },
  { pattern: /(?:^|[\s>+~,(])\.ant-btn(?:-[a-z0-9-]+)?(?=$|[\s>+~,.:[)])/, label: ".ant-btn*" },
  { pattern: /(?:^|[\s>+~,(])\.arc-btn(?:-[a-z0-9-]+)?(?=$|[\s>+~,.:[)])/, label: ".arc-btn*" },
  { pattern: /(?:^|[\s>+~,(])\.arc-form(?:-[a-z0-9-]+)?(?=$|[\s>+~,.:[)])/, label: ".arc-form*" },
];

/** 底座独占全局 CSS 变量前缀，禁止 Core 在 :root / html / body 上覆写。 */
const PLATFORM_TOKEN_PREFIXES = [
  "--rental-", "--surface", "--foreground", "--text-", "--border", "--space-",
  "--ux-", "--accent", "--radius-", "--font-",
];

/** 常见 Tailwind / 第三方偏色中性灰（R/G/B 不等值，违背 R = G = B 红线）。 */
const KNOWN_TINTED_GRAYS = new Set([
  // Slate
  "f8fafc", "f1f5f9", "e2e8f0", "cbd5e1", "94a3b8", "64748b", "475569", "334155", "1e293b", "0f172a", "020617",
  // Cool Gray
  "f9fafb", "f3f4f6", "e5e7eb", "d1d5db", "9ca3af", "6b7280", "4b5563", "374151", "1f2937", "111827", "030712",
  // Zinc
  "f4f4f5", "e4e4e7", "d4d4d8", "a1a1aa", "71717a", "52525b", "3f3f46", "27272a", "18181b", "09090b",
  // Stone
  "f5f5f4", "e7e5e4", "d6d3d1", "a8a29e", "78716c", "57534e", "44403c", "292524", "1c1917", "0c0a09",
  // AntD / Element 常见冷灰底色与边框
  "f5f7fa", "f0f2f5", "eef2f6", "e5e9f2", "ebeef5", "dcdfe6",
]);

const NEUTRAL_CSS_PROPERTIES = new Set([
  "background", "background-color", "color", "border", "border-color",
  "border-top", "border-right", "border-bottom", "border-left",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "outline", "outline-color", "box-shadow", "fill", "stroke",
]);

const SENSITIVE_AGENT_REF_KEYS = new Set([
  "password", "passwd", "secret", "appsecret", "token", "accesstoken", "refreshtoken",
  "apikey", "privatekey", "identityno", "idcard", "ssn", "credential", "authorization",
]);

const NEST_REQUEST_METHODS = ["GET", "POST", "PUT", "DELETE", "PATCH", "ALL", "OPTIONS", "HEAD", "SEARCH"] as const;
const IGNORE_DIRS = new Set(["node_modules", "dist", "dist-ai", "dist-mcp", "dist-clients", "generated", ".git", "test", "tests", "__tests__"]);

function slash(p: string): string {
  return p.replaceAll("\\", "/");
}

function relPath(base: string, target: string): string {
  return slash(relative(base, target));
}

function walkFiles(dir: string, predicate: (file: string) => boolean, skipArchiveWithSource = false): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  const visit = (current: string) => {
    const stat = lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return;
    if (skipArchiveWithSource && current.split(/[\\/]/).includes("archive")
      && (existsSync(join(current, "SOURCE.md")) || existsSync(join(current, "LICENSE")) || existsSync(join(current, "original.css")))) {
      return;
    }
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        if (IGNORE_DIRS.has(entry.name)) continue;
        visit(full);
      } else if (entry.isFile() && !/\.(?:test|spec)\.[cm]?[jt]sx?$/i.test(entry.name) && predicate(full)) {
        results.push(full);
      }
    }
  };
  visit(dir);
  return results.sort();
}

function findRepoRoot(startDir: string): string {
  let current = resolve(startDir);
  while (true) {
    const pkgPath = join(current, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { workspaces?: unknown };
        if (Array.isArray(pkg.workspaces)) return current;
      } catch { /* ignore */ }
    }
    const parent = resolve(current, "..");
    if (parent === current) return resolve(startDir);
    current = parent;
  }
}

function lineOf(sourceFile: ts.SourceFile, pos: number): number {
  return sourceFile.getLineAndCharacterOfPosition(pos).line + 1;
}

function parseTsFile(file: string): { text: string; sf: ts.SourceFile } {
  const text = readFileSync(file, "utf8");
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : file.endsWith(".jsx") ? ts.ScriptKind.JSX : ts.ScriptKind.TS;
  return { text, sf: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind) };
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, " "))
    .replace(/--[^\n]*/g, match => " ".repeat(match.length));
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, match => match.replace(/[^\n]/g, " "));
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

function normalizeHttpRoutePath(raw: string): string {
  const cleaned = ("/" + raw.replace(/^\/+/, "").replace(/\/+$/, "")).replace(/\/+/g, "/");
  return cleaned === "/" ? "/" : cleaned;
}

function shapeRoutePath(raw: string): string {
  return normalizeHttpRoutePath(raw)
    .replace(/^\/api(?=\/|$)/i, "")
    .replace(/\{[^}]+\}/g, ":p")
    .replace(/:[A-Za-z0-9_]+/g, ":p")
    .toLowerCase();
}

function inferCoreIdFromDir(coreDir: string): string | undefined {
  const pkgPath = join(coreDir, "package.json");
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: string };
      if (typeof pkg.name === "string") {
        const bare = pkg.name.replace(/^@[^/]+\//, "").replace(/-core$/, "");
        if (/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(bare)) return bare;
      }
    } catch { /* ignore */ }
  }
  const folder = slash(resolve(coreDir)).split("/").pop()?.replace(/-core$/, "");
  return folder && /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(folder) ? folder : undefined;
}

function checkIsTintedNeutralHex(hexInput: string): { tinted: boolean; r: number; g: number; b: number; hex: string } {
  let hex = hexInput.toLowerCase().replace(/^#/, "");
  if (hex.length === 3 || hex.length === 4) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  else if (hex.length === 8) hex = hex.slice(0, 6);
  if (hex.length !== 6 || !/^[0-9a-f]{6}$/.test(hex)) return { tinted: false, r: 0, g: 0, b: 0, hex };
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const spread = max - min;
  if (spread === 0) return { tinted: false, r, g, b, hex };
  if (KNOWN_TINTED_GRAYS.has(hex)) return { tinted: true, r, g, b, hex };
  // Low-saturation tinted neutral grays (avoid false-positives on saturated brand/status tints like #eff6ff / #fef2f2)
  const l = (max + min) / 510;
  const sat = l === 0 || l === 1 ? 0 : (spread / 255) / (1 - Math.abs(2 * l - 1));
  // Subtle near-grays where channels differ slightly and saturation is visually gray-ish (< 0.20)
  if (spread >= 2 && spread <= 18 && sat <= 0.20) return { tinted: true, r, g, b, hex };
  return { tinted: false, r, g, b, hex };
}

function checkCssFile(coreDir: string, file: string, findings: CoreGateFinding[]): void {
  const rel = relPath(coreDir, file);
  const raw = readFileSync(file, "utf8");
  const clean = stripCssComments(raw);

  // Simple brace-aware rule scanner
  let pos = 0;
  const len = clean.length;
  const scanBlock = (endPos: number) => {
    while (pos < endPos) {
      // Skip whitespace & stray semicolons
      while (pos < endPos && /[\s;]/.test(clean[pos])) pos++;
      if (pos >= endPos) break;
      const headerStart = pos;
      let bracePos = -1;
      let semiPos = -1;
      let quote: string | null = null;
      while (pos < endPos) {
        const ch = clean[pos];
        if (quote) {
          if (ch === "\\" && pos + 1 < endPos) { pos += 2; continue; }
          if (ch === quote) quote = null;
          pos++;
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; pos++; continue; }
        if (ch === "{") { bracePos = pos; break; }
        if (ch === ";") { semiPos = pos; break; }
        pos++;
      }
      if (semiPos !== -1 && (bracePos === -1 || semiPos < bracePos)) {
        pos = semiPos + 1;
        continue;
      }
      if (bracePos === -1) break;
      const header = clean.slice(headerStart, bracePos).trim();
      const headerLine = lineNumberAt(clean, headerStart);
      // Find matching closing brace
      let depth = 1;
      let cursor = bracePos + 1;
      quote = null;
      while (cursor < endPos && depth > 0) {
        const ch = clean[cursor];
        if (quote) {
          if (ch === "\\" && cursor + 1 < endPos) { cursor += 2; continue; }
          if (ch === quote) quote = null;
          cursor++;
          continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; cursor++; continue; }
        if (ch === "{") depth++;
        else if (ch === "}") depth--;
        cursor++;
      }
      const bodyStart = bracePos + 1;
      const bodyEnd = cursor - 1;
      if (header.startsWith("@media") || header.startsWith("@supports") || header.startsWith("@layer") || header.startsWith("@container")) {
        pos = bodyStart;
        scanBlock(bodyEnd);
        pos = cursor;
        continue;
      }
      if (header.startsWith("@")) {
        pos = cursor;
        continue;
      }

      const body = clean.slice(bodyStart, bodyEnd);
      const selectors = header.split(",").map(s => s.trim()).filter(Boolean);

      // Check forbidden shell /底座 component overrides
      for (const sel of selectors) {
        const normalizedSel = sel.replace(/:global\(([^)]+)\)/g, "$1");
        for (const { pattern, label } of FORBIDDEN_CSS_SELECTOR_PATTERNS) {
          if (pattern.test(normalizedSel)) {
            findings.push({
              code: "STD-05-CSS-SHELL-OR-TOKEN-OVERRIDE",
              standard: "STD-05",
              severity: "error",
              file: rel,
              line: headerLine,
              message: `禁止 Core 样式覆盖底座外壳或受管组件内部选择器：${label}（实际选择器：${sel}）`,
              fixHint: "请移除对底座外壳/受管组件类的覆写，改为在 Core 命名空间/CSS Module 内控制自身布局，缺公共语义时交底座补齐。",
            });
          }
        }
      }

      // Check bare :root / html / body overriding platform tokens or global surfaces
      const targetsGlobalRoot = selectors.some(sel => {
        const stripped = sel.replace(/:global\(([^)]+)\)/g, "$1").trim();
        return /^(?::root|html|body)(?:\[[^\]]+\]|:not\([^)]+\))*$/.test(stripped);
      });

      // Scan declarations inside body
      const declRegex = /([a-zA-Z0-9_-]+)\s*:\s*([^;{}]+)/g;
      let match: RegExpExecArray | null;
      while ((match = declRegex.exec(body)) !== null) {
        const prop = match[1].toLowerCase();
        const val = match[2].trim();
        const declLine = lineNumberAt(clean, bodyStart + match.index);

        if (targetsGlobalRoot) {
          const isPlatformToken = PLATFORM_TOKEN_PREFIXES.some(prefix => prop.startsWith(prefix));
          if (isPlatformToken || prop === "background" || prop === "background-color" || prop === "color" || prop === "font-family") {
            findings.push({
              code: "STD-05-CSS-SHELL-OR-TOKEN-OVERRIDE",
              standard: "STD-05",
              severity: "error",
              file: rel,
              line: declLine,
              message: `禁止 Core 在全局 :root/html/body 上重定义底座变量或全局样式：${prop}`,
              fixHint: "将自定义变量限定在 Core 自己的容器类或 CSS Module 中，消费底座既有语义变量而非改写全局 token。",
            });
          }
        }

        // Check neutral-color tint (R = G = B rule) in neutral properties and CSS custom properties
        if (NEUTRAL_CSS_PROPERTIES.has(prop) || prop.startsWith("--")) {
          for (const hexMatch of val.matchAll(/#([0-9a-fA-F]{3,8})\b/g)) {
            const check = checkIsTintedNeutralHex(hexMatch[1]);
            if (check.tinted) {
              findings.push({
                code: "STD-05-NEUTRAL-COLOR-TINT",
                standard: "STD-05",
                severity: "error",
                file: rel,
                line: declLine,
                message: `检测到偏色中性灰 #${check.hex}（RGB=${check.r},${check.g},${check.b}，不满足 R=G=B）用于 ${prop}`,
                fixHint: "请替换为底座中性语义变量（如 var(--surface)、var(--surface-raised)、var(--border)、var(--text-secondary)）或等值中性灰。",
              });
            }
          }
          for (const rgbMatch of val.matchAll(/rgba?\(\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})/gi)) {
            const r = Number(rgbMatch[1]), g = Number(rgbMatch[2]), b = Number(rgbMatch[3]);
            if (r <= 255 && g <= 255 && b <= 255) {
              const hex = [r, g, b].map(n => n.toString(16).padStart(2, "0")).join("");
              const check = checkIsTintedNeutralHex(hex);
              if (check.tinted) {
                findings.push({
                  code: "STD-05-NEUTRAL-COLOR-TINT",
                  standard: "STD-05",
                  severity: "error",
                  file: rel,
                  line: declLine,
                  message: `检测到偏色中性灰 rgb(${r},${g},${b})（不满足 R=G=B）用于 ${prop}`,
                  fixHint: "请替换为底座中性语义变量或等值灰阶（R=G=B）。",
                });
              }
            }
          }
        }
      }
      pos = cursor;
    }
  };

  scanBlock(len);
}

function checkSqlMigrations(
  coreDir: string,
  manifest: CoreManifest | undefined,
  manifestSource: CoreGateChecksSummary["manifestSource"],
  findings: CoreGateFinding[],
): number {
  const migrationsDir = join(coreDir, "migrations");
  const sqlFiles = walkFiles(migrationsDir, file => file.endsWith(".sql"));
  const declaredMap = new Map((manifest?.data.migrations ?? []).map(m => [slash(m.file), m]));
  const manifestTsPath = join(coreDir, "src", "manifest.ts");
  const manifestTsText = manifestSource !== "core.manifest.json" && existsSync(manifestTsPath)
    ? readFileSync(manifestTsPath, "utf8")
    : "";

  for (const file of sqlFiles) {
    const rel = relPath(coreDir, file);
    const bytes = readFileSync(file);
    if (manifest) {
      const declared = declaredMap.get(rel);
      if (!declared) {
        // 源码态多形态 Core（如含选装 MCP 迁移的 example-tickets-core）未生成固定 core.manifest.json 前，
        // 若该迁移已在 src/manifest.ts 中作为选装迁移显式声明则放行；已落盘 core.manifest.json 则严格零容忍。
        const declaredInOptionalFlavor = manifestSource !== "core.manifest.json" && manifestTsText.includes(rel);
        if (!declaredInOptionalFlavor) {
          findings.push({
            code: "STD-02-MIGRATION-UNDECLARED",
            standard: "STD-02",
            severity: "error",
            file: rel,
            message: `发现未在 core.manifest.json 中登记的 SQL 迁移文件：${rel}`,
            fixHint: "将迁移登记至 manifest.data.migrations 并计算精确 sha256，或移除无效临时 SQL。",
          });
        }
      } else {
        const digest = createHash("sha256").update(bytes).digest("hex");
        if (digest !== declared.sha256) {
          findings.push({
            code: "STD-02-MIGRATION-CHECKSUM",
            standard: "STD-02",
            severity: "error",
            file: rel,
            message: `迁移文件 ${rel} 摘要与清单不一致（实际 ${digest.slice(0, 12)}... ≠ 清单 ${declared.sha256.slice(0, 12)}...）`,
            fixHint: "不要篡改已发布迁移；如为未发布新迁移，请同步更新 manifest.data.migrations 中的 sha256。",
          });
        }
      }
    }

    const stripped = stripSqlComments(bytes.toString("utf8"));

    // 1. Check creation or mutation of protected platform tables (exclude FK referential action "ON UPDATE ...")
    const mutateRegex = /\b(?:CREATE\s+(?:UNLOGGED\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?|ALTER\s+TABLE(?:\s+IF\s+EXISTS)?|DROP\s+TABLE(?:\s+IF\s+EXISTS)?|TRUNCATE(?:\s+TABLE)?|DELETE\s+FROM|(?<!\bON\s+)UPDATE)\s+(?:ONLY\s+)?(?:"?[a-zA-Z0-9_]+"?\.)?"?([a-zA-Z0-9_]+)"?/gi;
    let m: RegExpExecArray | null;
    while ((m = mutateRegex.exec(stripped)) !== null) {
      const table = m[1].toLowerCase();
      if (isProtectedPlatformTable(table)) {
        findings.push({
          code: "STD-02-PLATFORM-TABLE-MUTATION",
          standard: "STD-02",
          severity: "error",
          file: rel,
          line: lineNumberAt(stripped, m.index),
          message: `禁止 Core 迁移 SQL 创建、修改或删除底座公共表：${table}`,
          fixHint: "Core 仅可维护自有命名空间表，底座公共表结构变更必须交平台底座统一迁移。",
        });
      }
    }

    // 2. Check PostgreSQL 63-byte identifier limit
    const identRegex = /\b(?:CREATE\s+(?:UNLOGGED\s+)?TABLE(?:\s+IF\s+NOT\s+EXISTS)?|CREATE\s+(?:UNIQUE\s+)?INDEX(?:\s+CONCURRENTLY)?(?:\s+IF\s+NOT\s+EXISTS)?|CONSTRAINT)\s+(?:(?:"?[a-zA-Z0-9_]+"?\.)?"?([a-zA-Z0-9_]+)"?)/gi;
    while ((m = identRegex.exec(stripped)) !== null) {
      const ident = m[1];
      if (Buffer.byteLength(ident, "utf8") > 63) {
        findings.push({
          code: "STD-02-SQL-IDENTIFIER-TOO-LONG",
          standard: "STD-02",
          severity: "error",
          file: rel,
          line: lineNumberAt(stripped, m.index),
          message: `SQL 标识符 "${ident}" 长度为 ${Buffer.byteLength(ident, "utf8")} 字节，超过 PostgreSQL 63 字节上限会被静默截断`,
          fixHint: "请缩短表名、索引名或约束名至 63 字节以内。",
        });
      }
    }
  }
  return sqlFiles.length;
}

interface StringConstantsIndex {
  byFile: Map<string, Map<string, string>>;
  exported: Map<string, string>;
}

function collectStringConstants(coreDir: string): StringConstantsIndex {
  const byFile = new Map<string, Map<string, string>>();
  const exported = new Map<string, string>();
  const srcFiles = walkFiles(join(coreDir, "src"), f => f.endsWith(".ts"));
  for (const file of srcFiles) {
    const { sf } = parseTsFile(file);
    const local = new Map<string, string>();
    for (const stmt of sf.statements) {
      if (!ts.isVariableStatement(stmt)) continue;
      const isExported = Boolean(stmt.modifiers?.some(m => m.kind === ts.SyntaxKind.ExportKeyword));
      for (const decl of stmt.declarationList.declarations) {
        if (ts.isIdentifier(decl.name) && decl.initializer && ts.isStringLiteralLike(decl.initializer)) {
          local.set(decl.name.text, decl.initializer.text);
          if (isExported) exported.set(decl.name.text, decl.initializer.text);
        }
      }
    }
    byFile.set(file, local);
  }
  return { byFile, exported };
}

function resolveControllerPrefixes(
  arg: ts.Expression | undefined,
  localConsts: Map<string, string> | undefined,
  exportedConsts: Map<string, string>,
): string[] | undefined {
  if (!arg) return [""];
  if (ts.isStringLiteralLike(arg)) return [arg.text];
  if (ts.isIdentifier(arg)) {
    const value = localConsts?.get(arg.text) ?? exportedConsts.get(arg.text);
    return value !== undefined ? [value] : undefined;
  }
  if (ts.isArrayLiteralExpression(arg)) {
    const values: string[] = [];
    for (const el of arg.elements) {
      const resolved = resolveControllerPrefixes(el, localConsts, exportedConsts);
      if (resolved) values.push(...resolved);
    }
    return values.length ? values : undefined;
  }
  if (ts.isObjectLiteralExpression(arg)) {
    for (const prop of arg.properties) {
      if (ts.isPropertyAssignment(prop) && (
        (ts.isIdentifier(prop.name) && prop.name.text === "path")
        || (ts.isStringLiteralLike(prop.name) && prop.name.text === "path")
      )) {
        return resolveControllerPrefixes(prop.initializer, localConsts, exportedConsts);
      }
    }
  }
  return undefined;
}

function extractModuleSpecifier(node: ts.Node): { specifier: string; kind: "import" | "export" | "dynamic-import" | "require" } | undefined {
  if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
    return { specifier: node.moduleSpecifier.text, kind: "import" };
  }
  if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
    return { specifier: node.moduleSpecifier.text, kind: "export" };
  }
  if (ts.isCallExpression(node) && node.arguments.length >= 1 && ts.isStringLiteralLike(node.arguments[0])) {
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      return { specifier: node.arguments[0].text, kind: "dynamic-import" };
    }
    if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
      return { specifier: node.arguments[0].text, kind: "require" };
    }
  }
  return undefined;
}

function getDecoratorNameAndArg(decorator: ts.Decorator): { name: string; arg?: ts.Expression } | undefined {
  const expr = decorator.expression;
  if (ts.isCallExpression(expr) && ts.isIdentifier(expr.expression)) {
    return { name: expr.expression.text, arg: expr.arguments[0] };
  }
  if (ts.isIdentifier(expr)) return { name: expr.text };
  return undefined;
}

function discoverWorkspaceBusinessPackages(repoRoot: string): {
  corePkgToId: Map<string, string>;
  businessPkgNames: Set<string>;
  businessDirNames: Set<string>;
} {
  const corePkgToId = new Map<string, string>();
  const businessPkgNames = new Set<string>();
  const businessDirNames = new Set<string>();
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) return { corePkgToId, businessPkgNames, businessDirNames };
  const businessDirRe = /-(?:core|ai-adapters|legacy-ai(?:-server)?|mcp-host)$/;
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (entry.name.startsWith("platform-") || entry.name.startsWith("core-")) continue;
    if (!businessDirRe.test(entry.name)) continue;
    businessDirNames.add(entry.name);
    const pkgPath = join(packagesDir, entry.name, "package.json");
    if (!existsSync(pkgPath)) continue;
    try {
      const meta = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: unknown };
      if (typeof meta.name === "string" && meta.name.trim()) {
        businessPkgNames.add(meta.name);
        if (entry.name.endsWith("-core")) {
          corePkgToId.set(meta.name, entry.name.replace(/-core$/, ""));
        }
      }
    } catch { /* ignore */ }
  }
  return { corePkgToId, businessPkgNames, businessDirNames };
}

function checkCrossCoreSpecifier(
  specifier: string,
  coreId: string | undefined,
  coreDir: string,
  file: string,
  knownCorePackages?: ReadonlyMap<string, string>,
): string | undefined {
  // Package import like @rental-os/<other>-core
  const pkgMatch = /^@rental-os\/(?!(?:platform|core)-)([a-z0-9-]+-core)(?:\/|$)/.exec(specifier);
  if (pkgMatch) {
    const importedCore = pkgMatch[1].replace(/-core$/, "");
    if (coreId && importedCore !== coreId) return pkgMatch[1];
  }
  // Workspace-discovered core packages under any scope (e.g. @acme/beta-core)
  if (knownCorePackages) {
    for (const [pkgName, otherCoreId] of knownCorePackages) {
      if ((specifier === pkgName || specifier.startsWith(`${pkgName}/`)) && (!coreId || otherCoreId !== coreId)) {
        return pkgName;
      }
    }
  }
  // Relative path escaping out of this core into another *-core directory
  if (specifier.startsWith(".")) {
    const resolved = resolve(file, "..", specifier);
    const relFromCore = relative(coreDir, resolved);
    if (relFromCore.startsWith("..") || isAbsolute(relFromCore)) {
      const normalized = slash(resolved);
      const otherCoreMatch = /\/packages\/([a-z0-9-]+-core)(?:\/|$)/.exec(normalized);
      if (otherCoreMatch && (!coreId || otherCoreMatch[1] !== `${coreId}-core`)) {
        return otherCoreMatch[1];
      }
    }
  }
  return undefined;
}

function checkCorePackageDeps(
  coreDir: string,
  coreId: string | undefined,
  knownCorePackages: ReadonlyMap<string, string> | undefined,
  findings: CoreGateFinding[],
): void {
  const pkgPath = join(coreDir, "package.json");
  if (!existsSync(pkgPath)) return;
  try {
    const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as Record<string, Record<string, string> | undefined>;
    const allDeps = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
    for (const dep of Object.keys(allDeps)) {
      const other = checkCrossCoreSpecifier(dep, coreId, coreDir, pkgPath, knownCorePackages);
      if (other) {
        findings.push({
          code: "STD-07-CROSS-CORE-IMPORT",
          standard: "STD-07",
          severity: "error",
          file: "package.json",
          message: `禁止业务 Core 在依赖中直接耦合另一个业务 Core：${dep}`,
          fixHint: "跨 Core 协同必须通过 @rental-os/core-contracts 的 CoreObjectReference、协作契约或事件接点完成，移除跨 Core 直接依赖。",
        });
      }
      if (FORBIDDEN_MODEL_SDK_PATTERNS.some(pattern => pattern.test(dep))) {
        findings.push({
          code: "STD-06-PRIVATE-MODEL-SDK",
          standard: "STD-06",
          severity: "error",
          file: "package.json",
          message: `禁止业务 Core 直接依赖外部模型 SDK 或私有编排框架：${dep}`,
          fixHint: "所有模型调用必须经由底座唯一 Model Gateway（@rental-os/platform-server/ai-gateway / @rental-os/ai-native-server），移除此依赖。",
        });
      }
    }
  } catch { /* ignore */ }
}

interface StaticControllerInfo {
  file: string;
  className: string;
  prefix?: string;
}

function checkServerSourceAst(
  coreDir: string,
  coreId: string | undefined,
  constants: StringConstantsIndex,
  knownCorePackages: ReadonlyMap<string, string> | undefined,
  findings: CoreGateFinding[],
): { controllers: StaticControllerInfo[]; controllerFiles: string[] } {
  const srcFiles = walkFiles(join(coreDir, "src"), f => /\.(?:ts|tsx)$/.test(f));
  const controllers: StaticControllerInfo[] = [];
  const controllerFiles: string[] = [];

  for (const file of srcFiles) {
    const rel = relPath(coreDir, file);
    const { sf } = parseTsFile(file);
    const localConsts = constants.byFile.get(file);
    let hasController = false;

    const visit = (node: ts.Node) => {
      // Check import / re-export / dynamic import() / require()
      const modRef = extractModuleSpecifier(node);
      if (modRef) {
        const spec = modRef.specifier;
        const line = lineOf(sf, node.getStart(sf));
        if (FORBIDDEN_MODEL_SDK_PATTERNS.some(p => p.test(spec))) {
          findings.push({
            code: "STD-06-PRIVATE-MODEL-SDK",
            standard: "STD-06",
            severity: "error",
            file: rel,
            line,
            message: `禁止 Core 服务端直接引用模型厂商 SDK 或编排框架："${spec}"`,
            fixHint: "模型推理必须走底座唯一 Model Gateway 与预算单账，不得在 Core 内私建模型客户端。",
          });
        }
        const otherCore = checkCrossCoreSpecifier(spec, coreId, coreDir, file, knownCorePackages);
        if (otherCore) {
          findings.push({
            code: "STD-07-CROSS-CORE-IMPORT",
            standard: "STD-07",
            severity: "error",
            file: rel,
            line,
            message: `禁止 Core 服务端直接引用其他业务 Core："${spec}"`,
            fixHint: "改用 @rental-os/core-contracts 的对象引用与显式协作接口。",
          });
        }
      }

      // Check @Controller classes
      if (ts.isClassDeclaration(node)) {
        const decorators = ts.canHaveDecorators(node) ? ts.getDecorators(node) ?? [] : [];
        for (const dec of decorators) {
          const info = getDecoratorNameAndArg(dec);
          if (!info || info.name !== "Controller") continue;
          hasController = true;
          const line = lineOf(sf, dec.getStart(sf));
          const prefixes = resolveControllerPrefixes(info.arg, localConsts, constants.exported);
          controllers.push({ file: rel, className: node.name?.text ?? "<anonymous>", prefix: prefixes?.[0] });

          if (coreId && prefixes) {
            const expectedPrefix = `cores/${coreId}`;
            for (const prefix of prefixes) {
              const norm = prefix.replace(/^\/+/, "");
              if (norm !== expectedPrefix && !norm.startsWith(`${expectedPrefix}/`)) {
                findings.push({
                  code: "STD-03-CONTROLLER-NAMESPACE",
                  standard: "STD-03",
                  severity: "error",
                  file: rel,
                  line,
                  message: `Controller "${node.name?.text ?? "anonymous"}" 路径前缀 "${prefix}" 越出规范命名空间 "${expectedPrefix}"`,
                  fixHint: `所有业务 Core HTTP 路由必须统一挂载在 @Controller("${expectedPrefix}") 或 "${expectedPrefix}/..." 下，并在 CoreHttpContribution 同步登记。`,
                });
              }
            }
          }

          // Inspect method decorators inside this controller
          for (const member of node.members) {
            const memberDecs = ts.canHaveDecorators(member) ? ts.getDecorators(member) ?? [] : [];
            for (const mdec of memberDecs) {
              const minfo = getDecoratorNameAndArg(mdec);
              if (!minfo) continue;
              if (minfo.name === "All") {
                findings.push({
                  code: "STD-03-WILDCARD-ROUTE",
                  standard: "STD-03",
                  severity: "error",
                  file: rel,
                  line: lineOf(sf, mdec.getStart(sf)),
                  message: `禁止在 Core Controller 中使用通配方法装饰器 @All()`,
                  fixHint: "请拆分为明确的 @Get / @Post / @Put / @Patch / @Delete 方法，并与 CoreHttpContribution 精确一一对应。",
                });
              }
              if (["Get", "Post", "Put", "Patch", "Delete", "Head", "Options"].includes(minfo.name)
                && minfo.arg && ts.isStringLiteralLike(minfo.arg) && /[*()]/.test(minfo.arg.text)) {
                findings.push({
                  code: "STD-03-WILDCARD-ROUTE",
                  standard: "STD-03",
                  severity: "error",
                  file: rel,
                  line: lineOf(sf, mdec.getStart(sf)),
                  message: `禁止在 Core Controller 路由路径中使用通配符或正则："${minfo.arg.text}"`,
                  fixHint: "仅允许静态路径段与 :param 单段参数。",
                });
              }
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    };
    visit(sf);
    if (hasController) controllerFiles.push(file);
  }

  return { controllers, controllerFiles };
}

function propNameText(name: ts.PropertyName): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return undefined;
}

function checkAdminEntryIntegrity(coreDir: string, manifest: CoreManifest | undefined, findings: CoreGateFinding[]): void {
  if (!manifest?.entries.admin) return;
  const entryPath = join(coreDir, manifest.entries.admin);
  if (!existsSync(entryPath)) {
    findings.push({
      code: "STD-04-ADMIN-CONTRIB-INVALID",
      standard: "STD-04",
      severity: "error",
      file: manifest.entries.admin,
      message: `清单声明了 entries.admin="${manifest.entries.admin}" 但入口文件不存在`,
      fixHint: "请提供有效的后台入口文件并导出 CoreAdminContribution（含合法 pages 声明）。",
    });
    return;
  }
  if (/\.(?:[cm]?[jt]sx?)$/i.test(entryPath)) {
    const { sf } = parseTsFile(entryPath);
    let hasExport = false;
    const scanExports = (node: ts.Node) => {
      if (hasExport) return;
      if (ts.isExportDeclaration(node) || ts.isExportAssignment(node)) { hasExport = true; return; }
      if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(m => m.kind === ts.SyntaxKind.ExportKeyword)) { hasExport = true; return; }
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(node.left)) {
        const left = node.left.getText(sf);
        if (left === "module.exports" || left.startsWith("exports.")) { hasExport = true; return; }
      }
      ts.forEachChild(node, scanExports);
    };
    scanExports(sf);
    if (!hasExport) {
      findings.push({
        code: "STD-04-ADMIN-CONTRIB-INVALID",
        standard: "STD-04",
        severity: "error",
        file: manifest.entries.admin,
        message: `后台入口 ${manifest.entries.admin} 未导出任何 CoreAdminContribution 或页面贡献`,
        fixHint: "后台入口必须导出符合 CoreAdminContribution 的页面贡献对象或工厂。",
      });
    }
  }
}

function checkAdminSourceAst(
  coreDir: string,
  coreId: string | undefined,
  knownCorePackages: ReadonlyMap<string, string> | undefined,
  findings: CoreGateFinding[],
): number {
  const adminDir = join(coreDir, "admin");
  const adminFiles = walkFiles(adminDir, f => /\.(?:ts|tsx)$/.test(f), true);

  for (const file of adminFiles) {
    const rel = relPath(coreDir, file);
    const { sf } = parseTsFile(file);

    const checkForbiddenSpecifier = (spec: string, line: number) => {
      // 1. Forbidden @rental-os/platform-admin/source/* internal path
      if (spec.startsWith("@rental-os/platform-admin/source/")) {
        findings.push({
          code: "STD-05-INTERNAL-SOURCE-IMPORT",
          standard: "STD-05",
          severity: "error",
          file: rel,
          line,
          message: `禁止 Core 后台导入底座内部兼容路径："${spec}"`,
          fixHint: "改用 @rental-os/platform-admin/ui、/core、/shell、/forms 等正式 SDK 出口；如底座漏导出公共能力，应先在底座正式出口补齐。",
        });
      }
      // Relative penetration into packages/platform-admin/src
      if (spec.startsWith(".")) {
        const resolved = slash(resolve(file, "..", spec));
        if (/\/packages\/platform-admin\/src(?:\/|$)/.test(resolved)) {
          findings.push({
            code: "STD-05-INTERNAL-SOURCE-IMPORT",
            standard: "STD-05",
            severity: "error",
            file: rel,
            line,
            message: `禁止 Core 后台通过相对路径穿透底座源码："${spec}"`,
            fixHint: "必须通过 @rental-os/platform-admin 正式子出口导入。",
          });
        }
      }

      // 2. Cross-Core imports
      const otherCore = checkCrossCoreSpecifier(spec, coreId, coreDir, file, knownCorePackages);
      if (otherCore) {
        findings.push({
          code: "STD-07-CROSS-CORE-IMPORT",
          standard: "STD-07",
          severity: "error",
          file: rel,
          line,
          message: `禁止 Core 后台直接导入其他业务 Core："${spec}"`,
          fixHint: "移除跨 Core 直接导入，跨 Core 导航须使用 CorePageLocation / 正式协作合同。",
        });
      }

      // 3. Forbidden model SDK imports in admin
      if (FORBIDDEN_MODEL_SDK_PATTERNS.some(p => p.test(spec))) {
        findings.push({
          code: "STD-06-PRIVATE-MODEL-SDK",
          standard: "STD-06",
          severity: "error",
          file: rel,
          line,
          message: `禁止 Core 前端直接导入模型厂商 SDK："${spec}"`,
          fixHint: "前端不得直连模型厂商，须经底座 Agent 工作台与服务端 Model Gateway。",
        });
      }
    };

    const visit = (node: ts.Node) => {
      const modRef = extractModuleSpecifier(node);
      if (modRef) {
        const spec = modRef.specifier;
        const line = lineOf(sf, node.getStart(sf));
        checkForbiddenSpecifier(spec, line);

        if (modRef.kind === "import" && ts.isImportDeclaration(node)) {
          const clause = node.importClause;
          const isWholeTypeOnly = Boolean(clause?.isTypeOnly);

          // 4. Raw antd managed component value imports (including namespace/default bypasses)
          if (!isWholeTypeOnly && (spec === "antd" || spec.startsWith("antd/es/") || spec.startsWith("antd/lib/"))) {
            if (spec === "antd") {
              if (clause?.name || (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))) {
                findings.push({
                  code: "STD-05-RAW-ANTD-MANAGED",
                  standard: "STD-05",
                  severity: "error",
                  file: rel,
                  line,
                  message: `禁止通过默认或命名空间方式整包导入 "antd" 绕过受管组件检查`,
                  fixHint: "受管组件请从 \"@rental-os/platform-admin/ui\" 导入；尚未接管的布局原件请使用具名导入。",
                });
              }
              if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
                const bad: string[] = [];
                for (const el of clause.namedBindings.elements) {
                  if (el.isTypeOnly) continue;
                  const importedName = el.propertyName?.text ?? el.name.text;
                  if (MANAGED_ANTD_COMPONENTS.has(importedName)) bad.push(importedName);
                }
                if (bad.length) {
                  findings.push({
                    code: "STD-05-RAW-ANTD-MANAGED",
                    standard: "STD-05",
                    severity: "error",
                    file: rel,
                    line,
                    message: `禁止绕过底座适配层直接从 "antd" 值导入受管组件：${bad.join(", ")}`,
                    fixHint: `请改从 "@rental-os/platform-admin/ui" 导入 ${bad.join(", ")}，以保证明暗主题、中性色、圆角与动效统一。`,
                  });
                }
              }
            } else {
              findings.push({
                code: "STD-05-RAW-ANTD-MANAGED",
                standard: "STD-05",
                severity: "error",
                file: rel,
                line,
                message: `禁止直接深层导入 AntD 内部路径："${spec}"`,
                fixHint: "请通过 @rental-os/platform-admin/ui 正式出口使用公共组件。",
              });
            }
          }

          // 5. Private Router or Shell instantiation inside Core pages
          if (!isWholeTypeOnly && clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
            const forbiddenShellOrRouter: string[] = [];
            for (const el of clause.namedBindings.elements) {
              if (el.isTypeOnly) continue;
              const importedName = el.propertyName?.text ?? el.name.text;
              if (["BrowserRouter", "HashRouter", "createBrowserRouter", "createHashRouter", "PlatformShell", "BusinessShell"].includes(importedName)) {
                forbiddenShellOrRouter.push(importedName);
              }
            }
            if (forbiddenShellOrRouter.length) {
              findings.push({
                code: "STD-04-PRIVATE-ROUTER-OR-SHELL",
                standard: "STD-04",
                severity: "error",
                file: rel,
                line,
                message: `禁止 Core 页面自建路由器或直接渲染公共外壳：${forbiddenShellOrRouter.join(", ")}`,
                fixHint: "路由器与公共外壳由宿主及 createPlatformAdminApplication 唯一拥有，Core 仅通过 CoreAdminContribution 和 CorePage 贡献正文。",
              });
            }
          }
        } else if (modRef.kind === "export" && ts.isExportDeclaration(node)) {
          if (!node.isTypeOnly && (spec === "antd" || spec.startsWith("antd/es/") || spec.startsWith("antd/lib/"))) {
            if (!node.exportClause || ts.isNamespaceExport(node.exportClause)) {
              findings.push({
                code: "STD-05-RAW-ANTD-MANAGED",
                standard: "STD-05",
                severity: "error",
                file: rel,
                line,
                message: `禁止直接从 "${spec}" 整包重导出 AntD 受管组件`,
                fixHint: "请通过 @rental-os/platform-admin/ui 正式出口使用受管组件。",
              });
            } else if (ts.isNamedExports(node.exportClause)) {
              const bad = node.exportClause.elements
                .filter(el => !el.isTypeOnly)
                .map(el => el.propertyName?.text ?? el.name.text)
                .filter(name => MANAGED_ANTD_COMPONENTS.has(name));
              if (bad.length) {
                findings.push({
                  code: "STD-05-RAW-ANTD-MANAGED",
                  standard: "STD-05",
                  severity: "error",
                  file: rel,
                  line,
                  message: `禁止从 "antd" 重导出受管组件：${bad.join(", ")}`,
                  fixHint: `请改从 "@rental-os/platform-admin/ui" 导入 ${bad.join(", ")}。`,
                });
              }
            }
          }
        } else if ((modRef.kind === "dynamic-import" || modRef.kind === "require")
          && (spec === "antd" || spec.startsWith("antd/es/") || spec.startsWith("antd/lib/"))) {
          findings.push({
            code: "STD-05-RAW-ANTD-MANAGED",
            standard: "STD-05",
            severity: "error",
            file: rel,
            line,
            message: `禁止动态加载 "${spec}" 绕过底座受管 UI 适配层`,
            fixHint: "请通过 @rental-os/platform-admin/ui 静态导入受管组件。",
          });
        }
      }

      // 6. Private axios.create or direct auth token handling in Core admin
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const objText = node.expression.expression.getText(sf);
        const propName = node.expression.name.text;
        if (objText === "axios" && propName === "create") {
          findings.push({
            code: "STD-05-PRIVATE-HTTP-AUTH",
            standard: "STD-05",
            severity: "error",
            file: rel,
            line: lineOf(sf, node.getStart(sf)),
            message: "禁止 Core 后台调用 axios.create 自建独立 HTTP 客户端",
            fixHint: "请复用 useCoreRequest() 或宿主唯一注入的 runtime.request，保证会话代次中止、401 刷新隔离与请求信封一致。",
          });
        }
        if ((objText === "window.location" || objText === "location") && (propName === "assign" || propName === "replace")) {
          findings.push({
            code: "STD-04-UNSAFE-WINDOW-NAV",
            standard: "STD-04",
            severity: "error",
            file: rel,
            line: lineOf(sf, node.getStart(sf)),
            message: `禁止 Core 页面调用 ${objText}.${propName}() 绕过受控导航`,
            fixHint: "请使用 react-router-dom 的 useNavigate 配合 resolveCorePageLocation，或 CorePage 动作声明 kind: 'navigate'。",
          });
        }
      }

      // window.location.href = ... assignment
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken
        && ts.isPropertyAccessExpression(node.left)) {
        const leftText = node.left.getText(sf);
        if (leftText === "window.location.href" || leftText === "location.href") {
          findings.push({
            code: "STD-04-UNSAFE-WINDOW-NAV",
            standard: "STD-04",
            severity: "error",
            file: rel,
            line: lineOf(sf, node.getStart(sf)),
            message: `禁止 Core 页面直接写入 ${leftText} 绕过受控导航`,
            fixHint: "请通过已登记的 CorePageLocation 与 Router 导航，禁止拼装任意外部/未登记地址。",
          });
        }
      }

      // Direct legacy auth token key reference or manual Authorization: Bearer header
      if (ts.isStringLiteralLike(node) && node.text === "rental_os_access_token") {
        findings.push({
          code: "STD-05-PRIVATE-HTTP-AUTH",
          standard: "STD-05",
          severity: "error",
          file: rel,
          line: lineOf(sf, node.getStart(sf)),
          message: `禁止 Core 后台直接读写已废弃令牌存储键 "rental_os_access_token"`,
          fixHint: "身份与令牌由底座 AdminRuntime 统一保管，Core 不得读写本地令牌。",
        });
      }
      if (ts.isPropertyAssignment(node)) {
        const key = propNameText(node.name)?.toLowerCase();
        if (key === "authorization" && /\bBearer\s/i.test(node.initializer.getText(sf))) {
          findings.push({
            code: "STD-05-PRIVATE-HTTP-AUTH",
            standard: "STD-05",
            severity: "error",
            file: rel,
            line: lineOf(sf, node.getStart(sf)),
            message: "禁止 Core 后台手写 Authorization: Bearer 请求头",
            fixHint: "鉴权头与刷新机制由底座 runtime.request 统一注入，Core 不得自行拼接 Bearer 令牌。",
          });
        }
      }

      // Static checks on object literals: CorePageDescriptor paths (STD-04) & Legacy Agent API (STD-06)
      if (ts.isObjectLiteralExpression(node)) {
        const propMap = new Map<string, ts.ObjectLiteralElementLike>();
        for (const p of node.properties) {
          if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isMethodDeclaration(p)) {
            const name = propNameText(p.name);
            if (name) propMap.set(name, p);
          }
        }

        // STD-04: Suspicious CorePageDescriptor path literal (external URL, traversal, wildcard, or /platform/*)
        if (propMap.has("id") && propMap.has("path") && (propMap.has("permissions") || propMap.has("title"))) {
          const pathProp = propMap.get("path");
          if (pathProp && ts.isPropertyAssignment(pathProp) && ts.isStringLiteralLike(pathProp.initializer)) {
            const p = pathProp.initializer.text.trim();
            if (/^(?:https?:|\/\/)/i.test(p) || p.includes("..") || p.includes("*") || /^\/?platform(?:\/|$)/i.test(p)) {
              findings.push({
                code: "STD-04-ADMIN-CONTRIB-INVALID",
                standard: "STD-04",
                severity: "error",
                file: rel,
                line: lineOf(sf, pathProp.getStart(sf)),
                message: `Core 页面描述路径 "${p}" 非法（禁止外部 URL、路径穿越、通配符或占用 /platform 路径）`,
                fixHint: "页面路径必须为本 Core 相对路径（由宿主统一挂载至 /cores/<coreId>/...）。",
              });
            }
          }
        }

        // STD-06: Deprecated PlatformAgentContribution.assistants or legacy global workbench properties
        const isInsideDirectoryCall = ts.isCallExpression(node.parent)
          && ts.isIdentifier(node.parent.expression)
          && node.parent.expression.text === "defineCoreAgentDirectory";
        const versionProp = propMap.get("version");
        const hasVersionOne = Boolean(versionProp && ts.isPropertyAssignment(versionProp)
          && ts.isNumericLiteral(versionProp.initializer) && versionProp.initializer.text === "1");
        if (!isInsideDirectoryCall && hasVersionOne && propMap.has("coreId") && propMap.has("assistants")) {
          const assistantsProp = propMap.get("assistants")!;
          const isFnLike = ts.isMethodDeclaration(assistantsProp)
            || (ts.isPropertyAssignment(assistantsProp) && (
              ts.isArrowFunction(assistantsProp.initializer)
              || ts.isFunctionExpression(assistantsProp.initializer)
            ));
          const hasContributionPeerKeys = propMap.has("agentDirectory") || propMap.has("taskSources")
            || propMap.has("references") || propMap.has("preparations") || propMap.has("conversation");
          if (isFnLike || hasContributionPeerKeys) {
            findings.push({
              code: "STD-06-LEGACY-AGENT-API",
              standard: "STD-06",
              severity: "error",
              file: rel,
              line: lineOf(sf, assistantsProp.getStart(sf)),
              message: "禁止新 Core 在 PlatformAgentContribution 中使用已废弃的旧 assistants 回调",
              fixHint: "请使用 defineCoreAgentDirectory() 定义前后端共用岗位目录，并通过 agentDirectory + presentation 字段装配。",
            });
          }
        }

        if (propMap.has("agentWorkspaceChat") || propMap.has("assistantHistory")) {
          const legacyProp = propMap.get("agentWorkspaceChat") ?? propMap.get("assistantHistory")!;
          findings.push({
            code: "STD-06-LEGACY-AGENT-API",
            standard: "STD-06",
            severity: "error",
            file: rel,
            line: lineOf(sf, legacyProp.getStart(sf)),
            message: `禁止 Core 后台使用已废弃的全局工作台接点 "${propMap.has("agentWorkspaceChat") ? "agentWorkspaceChat" : "assistantHistory"}"`,
            fixHint: "请通过标准 PlatformAgentContribution（version: 1）的 conversation / preparations / taskSources 贡献给宿主。",
          });
        }
      }

      // Check sensitive keys passed into CoreAgentReference label or facts
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const tag = node.tagName.getText(sf);
        if (tag === "CoreAgentReference") {
          for (const attr of node.attributes.properties) {
            if (!ts.isJsxAttribute(attr) || !ts.isIdentifier(attr.name)) continue;
            if (attr.name.text !== "facts" && attr.name.text !== "label") continue;
            const rawAttr = attr.getText(sf).toLowerCase();
            for (const sensitive of SENSITIVE_AGENT_REF_KEYS) {
              const tokenRe = new RegExp(`\\.${sensitive}\\b|["']${sensitive}["']`, "i");
              if (tokenRe.test(rawAttr)) {
                findings.push({
                  code: "STD-06-SENSITIVE-AGENT-REF",
                  standard: "STD-06",
                  severity: "error",
                  file: rel,
                  line: lineOf(sf, attr.getStart(sf)),
                  message: `CoreAgentReference.${attr.name.text} 疑似引用敏感凭据/证件字段 "${sensitive}"`,
                  fixHint: "CoreAgentReference 的 label 与 facts 仅允许传递页面已展示的非敏感脱敏摘要，禁止传递密码、密钥、Token 或明文证件号。",
                });
              }
            }
          }
        }
      }

      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return adminFiles.length;
}

function loadManifestFromExports(coreDir: string): CoreManifest | undefined {
  const distManifest = join(coreDir, "dist", "manifest.js");
  if (!existsSync(distManifest)) return undefined;
  const localRequire = createRequire(join(coreDir, "package.json"));
  const mod = localRequire(distManifest) as Record<string, unknown>;
  const dummySource = { repository: "https://github.com/JinPen-G/Zelo", commit: "0".repeat(40) };
  for (const [name, value] of Object.entries(mod)) {
    if (typeof value === "function" && /^create.*Manifest$/.test(name)) {
      const candidate = (value as (source: CoreManifest["source"]) => unknown)(dummySource);
      const parsed = CoreManifestSchema.safeParse(candidate);
      if (parsed.success) return parsed.data;
    }
    if (value && typeof value === "object" && "manifestVersion" in value) {
      const parsed = CoreManifestSchema.safeParse(value);
      if (parsed.success) return parsed.data;
    }
  }
  return undefined;
}

function extractNestRoutesFromModule(mod: Record<string, unknown>): Array<{ method: string; path: string; controller: string; handler: string }> {
  const routes: Array<{ method: string; path: string; controller: string; handler: string }> = [];
  const reflectApi = Reflect as unknown as { getMetadata?: (key: string, target: object) => unknown };
  if (typeof reflectApi.getMetadata !== "function") return routes;
  for (const [exportName, value] of Object.entries(mod)) {
    if (typeof value !== "function" || !value.prototype) continue;
    const prefix = reflectApi.getMetadata("path", value);
    if (typeof prefix !== "string") continue;
    for (const prop of Object.getOwnPropertyNames(value.prototype)) {
      if (prop === "constructor") continue;
      const descriptor = Object.getOwnPropertyDescriptor(value.prototype, prop);
      if (!descriptor || typeof descriptor.value !== "function") continue;
      const methodIdx = reflectApi.getMetadata("method", descriptor.value);
      const routePath = reflectApi.getMetadata("path", descriptor.value);
      if (typeof methodIdx === "number" && typeof routePath === "string") {
        const verb = NEST_REQUEST_METHODS[methodIdx] ?? "UNKNOWN";
        const combined = [prefix, routePath].filter(part => part && part !== "/").join("/");
        routes.push({
          method: verb,
          path: normalizeHttpRoutePath(combined),
          controller: exportName,
          handler: prop,
        });
      }
    }
  }
  return routes;
}

function verifyCompiledExports(
  coreDir: string,
  manifest: CoreManifest,
  controllerFiles: string[],
  findings: CoreGateFinding[],
  summary: CoreGateChecksSummary,
  assistantIds: string[],
): void {
  const localRequire = createRequire(join(coreDir, "package.json"));

  // 1. STD-03: HTTP Contribution & registerCoreHttpRoutes (check dist/http.js, fallback to entries.server)
  let httpRegistry: CoreHttpRegistry | undefined;
  let httpContribution: CoreHttpContribution | undefined;
  const distHttp = join(coreDir, "dist", "http.js");
  const distServerFallback = join(coreDir, manifest.entries.server);
  const httpCandidateFiles = [
    ...(existsSync(distHttp) ? [distHttp] : []),
    ...(existsSync(distServerFallback) && distServerFallback !== distHttp && (distServerFallback.endsWith(".js") || distServerFallback.endsWith(".cjs"))
      ? [distServerFallback]
      : []),
  ];

  let httpAttempted = false;
  for (const candidateFile of httpCandidateFiles) {
    const candidateRel = relPath(coreDir, candidateFile);
    try {
      const httpMod = localRequire(candidateFile) as Record<string, unknown>;
      for (const [name, value] of Object.entries(httpMod)) {
        if (typeof value === "function" && /^create.*HttpContribution$/.test(name)) {
          httpAttempted = true;
          const raw = (value as () => unknown)();
          const parsed = CoreHttpContributionSchema.safeParse(raw);
          if (!parsed.success) {
            findings.push({
              code: "STD-03-HTTP-REGISTRY-INVALID",
              standard: "STD-03",
              severity: "error",
              file: candidateRel,
              message: `${name}() 返回的 HTTP 贡献不符合 CoreHttpContributionSchema：${parsed.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
              fixHint: "检查每条路由的 id、method、path、audiences、permissions、purpose 与 startsNewBusiness 声明。",
            });
          } else {
            httpContribution = parsed.data;
            const registered = registerCoreHttpRoutes([{ manifest, contribution: parsed.data }]);
            if (!registered.ok) {
              for (const issue of registered.issues) {
                findings.push({
                  code: "STD-03-HTTP-REGISTRY-INVALID",
                  standard: "STD-03",
                  severity: "error",
                  file: candidateRel,
                  message: `HTTP 路由注册被底座拒绝 [${issue.field}]：${issue.message}`,
                  fixHint: "确保所有路由权限均在 core.manifest.json 中声明，且无静态段/参数段重叠冲突。",
                });
              }
            } else {
              httpRegistry = registered.registry;
              summary.httpRoutesRegistered = registered.registry.entries.length;
            }
          }
          break;
        }
      }
      if (httpAttempted) break;
    } catch (error) {
      if (candidateFile === distHttp) {
        httpAttempted = true;
        findings.push({
          code: "STD-03-HTTP-REGISTRY-INVALID",
          standard: "STD-03",
          severity: "error",
          file: candidateRel,
          message: `加载 ${candidateRel} 校验 HTTP 贡献失败：${error instanceof Error ? error.message : String(error)}`,
          fixHint: "先完整构建该 Core 并确保 dist/http.js 无运行时初始化异常。",
        });
        break;
      }
    }
  }

  if (!httpAttempted && controllerFiles.length > 0) {
    findings.push({
      code: "STD-03-HTTP-CONTRIB-MISSING",
      standard: "STD-03",
      severity: "error",
      file: existsSync(distHttp) ? "dist/http.js" : "src/http.ts",
      message: existsSync(distHttp)
        ? "dist/http.js 与服务端入口均未导出 create*HttpContribution() 工厂函数"
        : `检测到 ${summary.controllersFound} 个 Nest Controller（${controllerFiles.length} 个文件），但未找到已构建的 dist/http.js 路由贡献出口`,
      fixHint: "所有新 Core 必须提供单一来源的 src/http.ts 并导出经 CoreHttpContributionSchema 校验的 create<Core>HttpContribution()。",
    });
  }

  // 2. STD-03: Three-way closure — Nest Controller routes ↔ CoreHttpContribution
  const verifiedPublicRouteKeys = new Set<string>();
  if (httpRegistry && controllerFiles.length > 0) {
    const seenRoutes = new Set<string>();
    for (const srcFile of controllerFiles) {
      const relFromSrc = relative(join(coreDir, "src"), srcFile).replace(/\.tsx?$/, ".js");
      const distCtrl = join(coreDir, "dist", relFromSrc);
      if (!existsSync(distCtrl)) {
        findings.push({
          code: "STD-03-HTTP-REGISTRY-INVALID",
          standard: "STD-03",
          severity: "error",
          file: relPath(coreDir, srcFile),
          message: `Controller 源码缺少对应的已构建产物 ${relPath(coreDir, distCtrl)}，无法完成 --verify-exports 路由闭环校验`,
          fixHint: "请先执行该 Core 的构建命令生成完整 dist/*.js 后再运行 --verify-exports。",
        });
        continue;
      }
      try {
        const ctrlMod = localRequire(distCtrl) as Record<string, unknown>;
        const routes = extractNestRoutesFromModule(ctrlMod);
        const byController = new Map<string, typeof routes>();
        for (const r of routes) {
          const list = byController.get(r.controller) ?? [];
          list.push(r);
          byController.set(r.controller, list);
        }
        const srcText = readFileSync(srcFile, "utf8");
        const publicPrefix = `/cores/${manifest.id}/public/`;

        for (const [ctrlName, ctrlRoutes] of byController) {
          const allPublic = ctrlRoutes.length > 0 && ctrlRoutes.every(r => r.path.startsWith(publicPrefix));
          const hasNoStoreHeader = /Cache-Control["']\s*,\s*["'][^"']*no-store/i.test(srcText);
          for (const route of ctrlRoutes) {
            const routeKey = `${route.method} ${route.path}`;
            if (seenRoutes.has(routeKey)) continue;
            seenRoutes.add(routeKey);
            summary.controllerRoutesVerified++;
            const matched = (["operator", "staff", "client"] as const).some(aud =>
              Boolean(httpRegistry!.resolve(route.method, route.path, aud)),
            );
            if (!matched) {
              if (allPublic && hasNoStoreHeader) {
                // 独立隔离的访客/公开站点 Controller（全部路由位于 /cores/<id>/public/ 且强制禁止缓存）
                // 不应混入已认证 CoreHttpContribution，由独立站点宿主按访客限流策略单独挂载。
                verifiedPublicRouteKeys.add(`${route.method} ${shapeRoutePath(route.path)}`);
                continue;
              }
              findings.push({
                code: allPublic ? "STD-03-PUBLIC-ROUTE-UNPROTECTED" : "STD-03-UNREGISTERED-ROUTE",
                standard: "STD-03",
                severity: "error",
                file: relPath(coreDir, srcFile),
                message: allPublic
                  ? `公开站点 Controller ${ctrlName}.${route.handler}（${route.method} ${route.path}）缺少强制 Cache-Control: no-store 响应头`
                  : `Controller ${ctrlName}.${route.handler} 暴露了未在 CoreHttpContribution 登记的路由：${route.method} ${route.path}`,
                fixHint: allPublic
                  ? "独立公开访客端点必须显式声明 @Header('Cache-Control', 'private, no-store') 并由专用站点宿主受控挂载。"
                  : "将该路由补录到单一路由表（src/http.ts）并在 manifest.permissions 中声明对应权限，避免运行时 403 或权限脱节。",
              });
            }
          }
        }
      } catch {
        // Sub-file may require host-specific bootstrap; static AST checks already ran on srcFile.
      }
    }
  }

  // 3. STD-03: Three-way closure — CoreHttpContribution ↔ openapi.json
  if (httpContribution && manifest.entries.openapi) {
    const openApiFile = join(coreDir, manifest.entries.openapi);
    if (existsSync(openApiFile)) {
      try {
        const doc = JSON.parse(readFileSync(openApiFile, "utf8")) as { paths?: Record<string, Record<string, unknown>> };
        const openApiOps = new Set<string>();
        const httpVerbs = new Set(["get", "post", "put", "patch", "delete", "head", "options"]);
        for (const [p, ops] of Object.entries(doc.paths ?? {})) {
          if (!ops || typeof ops !== "object") continue;
          for (const method of Object.keys(ops)) {
            if (!httpVerbs.has(method.toLowerCase())) continue;
            openApiOps.add(`${method.toUpperCase()} ${shapeRoutePath(p)}`);
          }
        }
        summary.openApiRoutesChecked = openApiOps.size;

        const contribOps = new Set<string>();
        for (const route of httpContribution.routes) {
          const full = `/cores/${manifest.id}${route.path === "/" ? "" : route.path}`;
          const key = `${route.method} ${shapeRoutePath(full)}`;
          contribOps.add(key);
          if (!openApiOps.has(key)) {
            findings.push({
              code: "STD-03-OPENAPI-DRIFT",
              standard: "STD-03",
              severity: "error",
              file: manifest.entries.openapi,
              message: `CoreHttpContribution 已登记路由 "${route.method} /api${full}" 在 ${manifest.entries.openapi} 中缺失`,
              fixHint: "请从同一 HTTP 路由合同重新生成 openapi.json，保证接口文档与鉴权路由表严格一致。",
            });
          }
        }
        for (const key of openApiOps) {
          const [, shapedPath] = key.split(" ");
          const inCoreNamespace = shapedPath === `/cores/${manifest.id}` || shapedPath.startsWith(`/cores/${manifest.id}/`);
          if (inCoreNamespace && !contribOps.has(key) && !verifiedPublicRouteKeys.has(key)) {
            findings.push({
              code: "STD-03-OPENAPI-DRIFT",
              standard: "STD-03",
              severity: "error",
              file: manifest.entries.openapi,
              message: `${manifest.entries.openapi} 声明了未在 CoreHttpContribution 中登记的接口：${key}`,
              fixHint: "禁止在 OpenAPI 中声明未注册或未实现的幽灵接口，请同步更新 HTTP 贡献与 OpenAPI 生成器。",
            });
          }
        }
      } catch (error) {
        findings.push({
          code: "STD-03-OPENAPI-INVALID",
          standard: "STD-03",
          severity: "error",
          file: manifest.entries.openapi,
          message: `解析 ${manifest.entries.openapi} 失败：${error instanceof Error ? error.message : String(error)}`,
          fixHint: "修复 OpenAPI JSON 格式错误。",
        });
      }
    }
  }

  // 4. STD-06: AI Contribution, Agent Directory & Recoverable Write Chain
  const aiEntryPath = manifest.entries.ai ? join(coreDir, manifest.entries.ai) : join(coreDir, "dist", "ai.js");
  if (manifest.entries.ai || existsSync(aiEntryPath)) {
    if (!existsSync(aiEntryPath)) {
      findings.push({
        code: "STD-06-AI-CONTRACT-INVALID",
        standard: "STD-06",
        severity: "error",
        file: manifest.entries.ai ?? "dist/ai.js",
        message: `清单声明了 entries.ai="${manifest.entries.ai}" 但对应构建文件不存在`,
        fixHint: "请先构建该 Core 的 AI 贡献入口并核对 manifest.entries.ai 路径。",
      });
    } else if (aiEntryPath.endsWith(".js") || aiEntryPath.endsWith(".cjs")) {
      const beforeAiFindings = findings.length;
      try {
        const aiMod = localRequire(aiEntryPath) as Record<string, unknown>;
        const verifiedDirs: CoreAgentDirectory[] = [];
        const verifiedContribs: CoreAiContribution[] = [];
        let foundRuntimeAiFactory = false;

        for (const [name, value] of Object.entries(aiMod)) {
          // Validate exported CoreAgentDirectory objects
          if (value && typeof value === "object" && "assistants" in value && "version" in value) {
            const parsedDir = CoreAgentDirectorySchema.safeParse(value);
            if (!parsedDir.success) {
              findings.push({
                code: "STD-06-AI-CONTRACT-INVALID",
                standard: "STD-06",
                severity: "error",
                file: relPath(coreDir, aiEntryPath),
                message: `导出对象 ${name} 不符合 CoreAgentDirectorySchema：${parsedDir.error.issues.map(i => i.message).join("; ")}`,
                fixHint: "请使用 @rental-os/core-contracts/ai 的 defineCoreAgentDirectory() 定义并冻结岗位目录。",
              });
            } else {
              defineCoreAgentDirectory(parsedDir.data);
              if (parsedDir.data.coreId !== manifest.id) {
                findings.push({
                  code: "STD-06-AI-CONTRACT-INVALID",
                  standard: "STD-06",
                  severity: "error",
                  file: relPath(coreDir, aiEntryPath),
                  message: `岗位目录 ${name}.coreId="${parsedDir.data.coreId}" 与清单 id="${manifest.id}" 不一致`,
                  fixHint: "岗位目录必须归属本 Core。",
                });
              } else {
                verifiedDirs.push(parsedDir.data);
                for (const role of parsedDir.data.assistants) {
                  if (!assistantIds.includes(role.id)) assistantIds.push(role.id);
                }
              }
            }
          }

          // Validate exported CoreAiContribution objects or 1-arg manifest-only factory(manifest)
          let candidateContrib: unknown;
          if (value && typeof value === "object" && "contractVersion" in value && "capabilities" in value && "presets" in value) {
            candidateContrib = value;
          } else if (typeof value === "function" && /^create.*Contribution$/.test(name) && value.length <= 1) {
            const fnSrc = Function.prototype.toString.call(value);
            const paramMatch = /^[^(]*\(\s*([^)]*)\)/.exec(fnSrc);
            const paramText = (paramMatch?.[1] ?? "").trim();
            // 仅调用纯 (manifest) 或无参工厂；接收运行时工具/场景选项对象 (input: { manifest, tools, presets }) 的工厂由宿主运行时装配校验
            const acceptsDirectManifest = value.length === 0 || /^manifest\b/.test(paramText);
            if (acceptsDirectManifest) {
              try {
                candidateContrib = (value as (m: CoreManifest) => unknown)(manifest);
              } catch (error) {
                findings.push({
                  code: "STD-06-AI-CONTRACT-INVALID",
                  standard: "STD-06",
                  severity: "error",
                  file: relPath(coreDir, aiEntryPath),
                  message: `调用 ${name}(manifest) 校验 AI 贡献时抛错：${error instanceof Error ? error.message : String(error)}`,
                  fixHint: "确保 AI 贡献通过 parseCoreAiContribution(manifest, ...) 校验，所有权限、检查点、能力版本与清单一致。",
                });
              }
            } else {
              foundRuntimeAiFactory = true;
            }
          }

          if (candidateContrib !== undefined) {
            const schemaRes = CoreAiContributionSchema.safeParse(candidateContrib);
            if (!schemaRes.success) {
              findings.push({
                code: "STD-06-AI-CONTRACT-INVALID",
                standard: "STD-06",
                severity: "error",
                file: relPath(coreDir, aiEntryPath),
                message: `AI 贡献 ${name} 未通过 CoreAiContributionSchema：${schemaRes.error.issues.map(i => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
                fixHint: "请按 STD-06 补齐能力命名空间、Schema、检查点双向绑定与写入恢复读口。",
              });
            } else {
              try {
                const parsed = parseCoreAiContribution(manifest, candidateContrib);
                verifiedContribs.push(parsed);
                if (!parsed.agentDirectory) {
                  findings.push({
                    code: "STD-06-AI-AGENT-DIRECTORY-MISSING",
                    standard: "STD-06",
                    severity: "error",
                    file: relPath(coreDir, aiEntryPath),
                    message: `AI 贡献 ${name} 缺少 agentDirectory（岗位与技能目录）`,
                    fixHint: "新 Core 接入 Agent 必须使用 defineCoreAgentDirectory() 声明岗位目录并在 CoreAiContribution.agentDirectory 中提供。",
                  });
                } else {
                  for (const role of parsed.agentDirectory.assistants) {
                    if (!assistantIds.includes(role.id)) assistantIds.push(role.id);
                  }
                }
                // Verify recoverable write chains for every preset
                const capMap = new Map(parsed.capabilities.map(c => [`${c.id}@${c.version}`, c]));
                for (const preset of parsed.presets) {
                  const presetCaps = preset.capabilities
                    .map(ref => capMap.get(`${ref.id}@${ref.version}`))
                    .filter((c): c is NonNullable<typeof c> => Boolean(c));
                  const recoverable = new Set(recoverableCoreAiCapabilities(presetCaps).map(c => `${c.id}@${c.version}`));
                  for (const cap of presetCaps) {
                    if ((cap.effectLevel === "draft" || cap.effectLevel === "commit") && !recoverable.has(`${cap.id}@${cap.version}`)) {
                      findings.push({
                        code: "STD-06-AI-RECONCILE-BROKEN",
                        standard: "STD-06",
                        severity: "error",
                        file: relPath(coreDir, aiEntryPath),
                        message: `模板 ${preset.id}@${preset.version} 中的写能力 ${cap.id}@${cap.version} 缺少无环只读恢复终点（reconcileRead）`,
                        fixHint: "每个 draft/commit 能力必须通过 reconcileRead 指向同一模板内唯一的 effectLevel='read' 能力。",
                      });
                    }
                  }
                }
              } catch (error) {
                findings.push({
                  code: "STD-06-AI-CONTRACT-INVALID",
                  standard: "STD-06",
                  severity: "error",
                  file: relPath(coreDir, aiEntryPath),
                  message: `AI 贡献 ${name} 未通过 parseCoreAiContribution 核验：${error instanceof Error ? error.message : String(error)}`,
                  fixHint: "检查清单 entries.ai、实现版本、权限列表与能力声明是否全部一致。",
                });
              }
            }
          }
        }
        summary.aiDirectoriesVerified = verifiedDirs.length;
        summary.aiContributionsVerified = verifiedContribs.length;
        if (manifest.entries.ai && verifiedDirs.length === 0 && verifiedContribs.length === 0
          && !foundRuntimeAiFactory && findings.length === beforeAiFindings) {
          findings.push({
            code: "STD-06-AI-CONTRACT-INVALID",
            standard: "STD-06",
            severity: "error",
            file: relPath(coreDir, aiEntryPath),
            message: `清单声明了 entries.ai="${manifest.entries.ai}"，但未导出任何合法的 CoreAgentDirectory 或 CoreAiContribution`,
            fixHint: "AI 入口必须导出经 defineCoreAgentDirectory() 定义的岗位目录或经 parseCoreAiContribution() 校验的 AI 贡献，禁止空壳文件。",
          });
        }
      } catch (error) {
        findings.push({
          code: "STD-06-AI-CONTRACT-INVALID",
          standard: "STD-06",
          severity: "error",
          file: relPath(coreDir, aiEntryPath),
          message: `加载 AI 贡献入口失败：${error instanceof Error ? error.message : String(error)}`,
          fixHint: "请先完整编译该 Core 并确保 AI 入口导出纯声明与契约工厂，不依赖运行时环境。",
        });
      }
    }
  }

  // 5. STD-07: Events contribution verification
  if (manifest.entries.events) {
    const eventsPath = join(coreDir, manifest.entries.events);
    if (!existsSync(eventsPath)) {
      findings.push({
        code: "STD-07-EVENT-CONTRACT-INVALID",
        standard: "STD-07",
        severity: "error",
        file: manifest.entries.events,
        message: `清单声明了 entries.events="${manifest.entries.events}" 但对应构建文件不存在`,
        fixHint: "请先构建该 Core 的事件入口并核对 manifest.entries.events 路径。",
      });
    } else if (eventsPath.endsWith(".js") || eventsPath.endsWith(".cjs")) {
      const beforeEventsFindings = findings.length;
      try {
        const eventsMod = localRequire(eventsPath) as Record<string, unknown>;
        for (const [name, value] of Object.entries(eventsMod)) {
          if (typeof value === "function" && /^create.*Events?$/.test(name) && value.length <= 1) {
            const res = (value as (m: CoreManifest) => unknown)(manifest);
            if (res && typeof res === "object" && "entries" in res && "resolve" in res) {
              summary.eventsVerified = true;
            } else {
              const parsed = CoreEventContributionSchema.safeParse(res);
              if (parsed.success) {
                registerCoreEvents([{ manifest, contribution: parsed.data as CoreEventContribution }]);
                summary.eventsVerified = true;
              } else {
                findings.push({
                  code: "STD-07-EVENT-CONTRACT-INVALID",
                  standard: "STD-07",
                  severity: "error",
                  file: manifest.entries.events,
                  message: `事件工厂 ${name}(manifest) 返回既非 CoreEventRegistry 也非合法 CoreEventContribution`,
                  fixHint: "请通过 registerCoreEvents() 或 CoreEventContributionSchema 导出合规事件贡献。",
                });
              }
            }
          } else if (value && typeof value === "object" && "coreId" in value && "events" in value) {
            const parsed = CoreEventContributionSchema.safeParse(value);
            if (parsed.success) {
              registerCoreEvents([{ manifest, contribution: parsed.data as CoreEventContribution }]);
              summary.eventsVerified = true;
            } else {
              findings.push({
                code: "STD-07-EVENT-CONTRACT-INVALID",
                standard: "STD-07",
                severity: "error",
                file: manifest.entries.events,
                message: `导出对象 ${name} 不符合 CoreEventContributionSchema`,
                fixHint: "请按 CoreEventContributionSchema 补齐事件版本、读权限与投影字段定义。",
              });
            }
          }
        }
        if (!summary.eventsVerified && findings.length === beforeEventsFindings) {
          findings.push({
            code: "STD-07-EVENT-CONTRACT-INVALID",
            standard: "STD-07",
            severity: "error",
            file: manifest.entries.events,
            message: `清单声明了 entries.events="${manifest.entries.events}"，但未导出任何合法的 CoreEventContribution 或事件工厂`,
            fixHint: "事件入口必须导出 create*Events(manifest) 或合规 CoreEventContribution，禁止空壳文件。",
          });
        }
      } catch (error) {
        findings.push({
          code: "STD-07-EVENT-CONTRACT-INVALID",
          standard: "STD-07",
          severity: "error",
          file: manifest.entries.events,
          message: `加载事件入口失败：${error instanceof Error ? error.message : String(error)}`,
          fixHint: "确保事件入口已构建且无运行时副作用。",
        });
      }
    }
  }

  // 6. STD-08: Server entry loads cleanly & validates static CoreServerContribution if exported
  const serverPath = join(coreDir, manifest.entries.server);
  if ((serverPath.endsWith(".js") || serverPath.endsWith(".cjs")) && !existsSync(serverPath)) {
    findings.push({
      code: "STD-08-SERVER-CONTRACT-INVALID",
      standard: "STD-08",
      severity: "error",
      file: manifest.entries.server,
      message: `清单声明了 entries.server="${manifest.entries.server}" 但构建产物不存在`,
      fixHint: "请先完整构建该 Core 生成服务端入口产物。",
    });
  } else if (existsSync(serverPath) && (serverPath.endsWith(".js") || serverPath.endsWith(".cjs"))) {
    try {
      const serverMod = localRequire(serverPath) as Record<string, unknown>;
      for (const [name, value] of Object.entries(serverMod)) {
        if (value && typeof value === "object" && "coreId" in value && "implementationVersion" in value
          && "resolveScope" in value && "readReadiness" in value) {
          const host: CoreHostVersions = {
            platform: manifest.compatibility.platform.minInclusive,
            contract: manifest.compatibility.contract.minInclusive,
            node: manifest.runtime.node.minInclusive,
            capabilities: Object.fromEntries(manifest.requires.map(r => [r.capability, r.version.minInclusive])),
          };
          const reg = registerCoreServers([{ manifest, server: value as CoreServerContribution }], host);
          if (!reg.ok) {
            findings.push({
              code: "STD-08-SERVER-CONTRACT-INVALID",
              standard: "STD-08",
              severity: "error",
              file: manifest.entries.server,
              message: `服务端贡献 ${name} 未通过 registerCoreServers：${reg.issues.map(i => `${i.field}: ${i.message}`).join("; ")}`,
              fixHint: "确保 resolveScope / readReadiness 及版本标识与清单一致。",
            });
          }
        }
      }
    } catch (error) {
      findings.push({
        code: "STD-08-SERVER-CONTRACT-INVALID",
        standard: "STD-08",
        severity: "error",
        file: manifest.entries.server,
        message: `加载服务端入口 ${manifest.entries.server} 失败：${error instanceof Error ? error.message : String(error)}`,
        fixHint: "先完整构建该 Core，并确保模块导入阶段不依赖数据库或私有环境变量。",
      });
    }
  }
}

/**
 * 对单个 Core 目录执行强硬接入规范门禁检查（STD-01 ~ STD-08）。
 */
export function inspectCoreGate(directory: string, options: CoreGateOptions = {}): CoreGateReport {
  const coreDir = resolve(directory);
  const findings: CoreGateFinding[] = [];
  const assistantIds: string[] = [];
  const summary: CoreGateChecksSummary = {
    manifestSource: "missing",
    packageStaticChecked: false,
    migrationsChecked: 0,
    controllersFound: 0,
    httpRoutesRegistered: 0,
    controllerRoutesVerified: 0,
    openApiRoutesChecked: 0,
    adminFilesChecked: 0,
    cssFilesChecked: 0,
    aiDirectoriesVerified: 0,
    aiContributionsVerified: 0,
    eventsVerified: false,
  };

  if (!existsSync(coreDir) || !lstatSync(coreDir).isDirectory()) {
    findings.push({
      code: "STD-01-PACKAGE-INVALID",
      standard: "STD-01",
      severity: "error",
      file: ".",
      message: `目标 Core 目录不存在或不是普通目录：${coreDir}`,
      fixHint: "请传入有效的 Core 源码或解包目录路径。",
    });
    return { ok: false, coreDir, verifyExports: Boolean(options.verifyExports), assistantIds, checks: summary, findings };
  }

  // STD-01: Manifest & Package Static Checks
  let manifest: CoreManifest | undefined;
  const manifestPath = join(coreDir, CORE_MANIFEST_FILE);
  if (existsSync(manifestPath)) {
    summary.manifestSource = "core.manifest.json";
    try {
      const parsed = CoreManifestSchema.safeParse(JSON.parse(readFileSync(manifestPath, "utf8")));
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          findings.push({
            code: "STD-01-MANIFEST-INVALID",
            standard: "STD-01",
            severity: "error",
            file: CORE_MANIFEST_FILE,
            message: `${issue.path.join(".") || "root"}: ${issue.message}`,
            fixHint: "按 @rental-os/core-contracts 的 CoreManifestSchema 修正清单字段。",
          });
        }
      } else {
        manifest = parsed.data;
      }
    } catch (error) {
      findings.push({
        code: "STD-01-MANIFEST-INVALID",
        standard: "STD-01",
        severity: "error",
        file: CORE_MANIFEST_FILE,
        message: `无法解析 core.manifest.json：${error instanceof Error ? error.message : String(error)}`,
        fixHint: "确保 core.manifest.json 为合法 JSON 且符合 CoreManifestSchema。",
      });
    }

    if (manifest) {
      const COMPATIBILITY_ISSUE_CODES = new Set([
        "duplicate_core", "platform_version", "contract_version", "node_version",
        "missing_capability", "capability_version", "host_invalid",
      ]);
      const pkgInspection = inspectCorePackage(coreDir, options.host, options.legacyApiRoutes);
      summary.packageStaticChecked = true;
      for (const issue of pkgInspection.issues) {
        const isMigration = issue.code === "checksum_mismatch";
        const isOpenApi = issue.file.endsWith("openapi.json") || issue.code.startsWith("openapi");
        const isCompatibility = COMPATIBILITY_ISSUE_CODES.has(issue.code);
        findings.push({
          code: isMigration
            ? "STD-02-MIGRATION-CHECKSUM"
            : isOpenApi
              ? "STD-03-OPENAPI-INVALID"
              : isCompatibility
                ? "STD-01-COMPATIBILITY-INVALID"
                : "STD-01-PACKAGE-INVALID",
          standard: isMigration ? "STD-02" : isOpenApi ? "STD-03" : "STD-01",
          severity: "error",
          file: issue.file,
          message: `[${issue.code}]${issue.field ? ` (${issue.field})` : ""} ${issue.message}`,
          fixHint: isCompatibility
            ? "请核对 core.manifest.json 中的 compatibility / runtime / requires 区间与目标宿主版本声明是否兼容。"
            : "请运行 node packages/core-contracts/dist/check.js 核对并补齐缺失/不一致的声明入口、指南、迁移摘要或 OpenAPI 文档。",
        });
      }
    }
  } else {
    if (options.verifyExports) {
      try {
        manifest = loadManifestFromExports(coreDir);
        if (manifest) summary.manifestSource = "dist/manifest.js";
      } catch { /* reported below if required */ }
    }
    if (options.requireManifestFile || (!manifest && !existsSync(join(coreDir, "src", "manifest.ts")))) {
      findings.push({
        code: "STD-01-MANIFEST-MISSING",
        standard: "STD-01",
        severity: "error",
        file: CORE_MANIFEST_FILE,
        message: options.requireManifestFile
          ? "强制清单模式（--require-manifest）下缺少已落盘的 core.manifest.json"
          : "缺少 core.manifest.json（且未找到 dist/manifest.js 或标准清单工厂 src/manifest.ts）",
        fixHint: "请按 CoreManifestSchema 提供清单声明并在发包前生成 core.manifest.json。",
      });
    }
  }

  const coreId = manifest?.id ?? inferCoreIdFromDir(coreDir);
  const discoveredRepoRoot = options.repoRoot ? resolve(options.repoRoot) : findRepoRoot(coreDir);
  const { corePkgToId } = discoverWorkspaceBusinessPackages(discoveredRepoRoot);

  // STD-02: SQL Migrations
  summary.migrationsChecked = checkSqlMigrations(coreDir, manifest, summary.manifestSource, findings);

  // STD-06 / STD-07: package.json dependency boundaries
  checkCorePackageDeps(coreDir, coreId, corePkgToId, findings);

  // STD-03 / STD-06 / STD-07: Server AST checks
  const constants = collectStringConstants(coreDir);
  const { controllers, controllerFiles } = checkServerSourceAst(coreDir, coreId, constants, corePkgToId, findings);
  summary.controllersFound = controllers.length;

  // STD-04: Admin entry presence & export check
  checkAdminEntryIntegrity(coreDir, manifest, findings);

  // STD-04 / STD-05 / STD-06 / STD-07: Admin TSX/TS AST checks
  summary.adminFilesChecked = checkAdminSourceAst(coreDir, coreId, corePkgToId, findings);

  // STD-05: Admin CSS shell/token & neutral R=G=B checks
  const cssFiles = walkFiles(join(coreDir, "admin"), f => f.endsWith(".css"), true);
  for (const cssFile of cssFiles) checkCssFile(coreDir, cssFile, findings);
  summary.cssFilesChecked = cssFiles.length;

  // Compiled Exports Deep Contract Verification (--verify-exports)
  if (options.verifyExports && manifest) {
    verifyCompiledExports(coreDir, manifest, controllerFiles, findings, summary, assistantIds);
  }

  return {
    ok: findings.every(f => f.severity !== "error"),
    coreDir,
    coreId,
    coreVersion: manifest?.version,
    verifyExports: Boolean(options.verifyExports),
    assistantIds,
    checks: summary,
    findings,
  };
}

/**
 * 核验零 Core 底座纯净度：禁止 packages/platform-* 与 packages/core-* 反向依赖或导入任何业务 Core。
 */
export function inspectBasePurity(repoRootInput: string): BasePurityReport {
  const repoRoot = findRepoRoot(repoRootInput);
  const findings: CoreGateFinding[] = [];
  const packagesChecked: string[] = [];
  const packagesDir = join(repoRoot, "packages");
  if (!existsSync(packagesDir)) return { ok: true, repoRoot, packagesChecked, findings };

  const basePackages = readdirSync(packagesDir, { withFileTypes: true })
    .filter(e => e.isDirectory() && (e.name.startsWith("platform-") || e.name.startsWith("core-")))
    .map(e => e.name)
    .sort();

  const { businessPkgNames, businessDirNames } = discoverWorkspaceBusinessPackages(repoRoot);
  const forbiddenCorePkg = /^@rental-os\/(?!(?:platform|core)-)[a-z0-9-]+-(?:core|ai-adapters|legacy-ai(?:-server)?|mcp-host)(?:\/|$)/;
  const isForbiddenBusinessSpecifier = (spec: string, fromFile?: string): boolean => {
    if (forbiddenCorePkg.test(spec)) return true;
    for (const pkgName of businessPkgNames) {
      if (spec === pkgName || spec.startsWith(`${pkgName}/`)) return true;
    }
    if (fromFile && spec.startsWith(".")) {
      const resolved = slash(resolve(fromFile, "..", spec));
      const pkgDirMatch = /\/packages\/([a-z0-9-]+)(?:\/|$)/.exec(resolved);
      if (pkgDirMatch && (businessDirNames.has(pkgDirMatch[1]) || pkgDirMatch[1].endsWith("-core"))) {
        return true;
      }
    }
    return false;
  };

  for (const pkgName of basePackages) {
    packagesChecked.push(`packages/${pkgName}`);
    const pkgDir = join(packagesDir, pkgName);
    const pkgJsonPath = join(pkgDir, "package.json");
    if (existsSync(pkgJsonPath)) {
      try {
        const meta = JSON.parse(readFileSync(pkgJsonPath, "utf8")) as Record<string, Record<string, string> | undefined>;
        const deps = { ...meta.dependencies, ...meta.peerDependencies, ...meta.optionalDependencies };
        for (const dep of Object.keys(deps)) {
          if (isForbiddenBusinessSpecifier(dep)) {
            findings.push({
              code: "STD-07-PLATFORM-IMPORTS-CORE",
              standard: "STD-07",
              severity: "error",
              file: `packages/${pkgName}/package.json`,
              message: `底座公共包 packages/${pkgName} 禁止反向依赖业务包：${dep}`,
              fixHint: "底座必须保持零行业耦合，请将行业适配移回所属 Core 或宿主装配层。",
            });
          }
        }
      } catch { /* ignore */ }
    }

    const srcFiles = walkFiles(join(pkgDir, "src"), f => /\.(?:ts|tsx)$/.test(f));
    for (const file of srcFiles) {
      const { sf } = parseTsFile(file);
      const rel = relPath(repoRoot, file);
      const visit = (node: ts.Node) => {
        const modRef = extractModuleSpecifier(node);
        if (modRef && isForbiddenBusinessSpecifier(modRef.specifier, file)) {
          findings.push({
            code: "STD-07-PLATFORM-IMPORTS-CORE",
            standard: "STD-07",
            severity: "error",
            file: rel,
            line: lineOf(sf, node.getStart(sf)),
            message: `底座公共源码禁止反向引用业务包："${modRef.specifier}"`,
            fixHint: "公共层只能依赖 @rental-os/core-contracts / platform-* 契约，禁止耦合具体行业 Core。",
          });
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
  }

  return { ok: findings.length === 0, repoRoot, packagesChecked, findings };
}

/**
 * 全仓扫描：底座纯净度 + 全部 packages/*-core 门禁 + 跨 Core 岗位 ID 唯一性核验。
 */
export function inspectWorkspaceGate(repoRootInput: string, options: Omit<CoreGateOptions, "repoRoot"> & { checkBase?: boolean } = {}): WorkspaceGateReport {
  const repoRoot = findRepoRoot(repoRootInput);
  const basePurity = options.checkBase === false ? undefined : inspectBasePurity(repoRoot);
  const packagesDir = join(repoRoot, "packages");
  const coreDirs = existsSync(packagesDir)
    ? readdirSync(packagesDir, { withFileTypes: true })
        .filter(e => e.isDirectory() && e.name.endsWith("-core"))
        .map(e => join(packagesDir, e.name))
        .sort()
    : [];

  const cores = coreDirs.map(dir => inspectCoreGate(dir, { ...options, repoRoot }));
  const crossCoreFindings: CoreGateFinding[] = [];
  const assistantOwners = new Map<string, string>();
  for (const report of cores) {
    const owner = report.coreId ?? relPath(repoRoot, report.coreDir);
    for (const assistantId of report.assistantIds) {
      const existing = assistantOwners.get(assistantId);
      if (existing && existing !== owner) {
        crossCoreFindings.push({
          code: "STD-06-ASSISTANT-ID-COLLISION",
          standard: "STD-06",
          severity: "error",
          file: relPath(repoRoot, report.coreDir),
          message: `跨 Core 岗位 ID 冲突：助手 "${assistantId}" 同时被 Core "${existing}" 与 "${owner}" 声明`,
          fixHint: "岗位 ID 在同一宿主内必须全局唯一（建议加上所属 Core 前缀），避免工作台导航与路由装配被拒绝。",
        });
      } else {
        assistantOwners.set(assistantId, owner);
      }
    }
  }

  const ok = (basePurity ? basePurity.ok : true)
    && cores.every(c => c.ok)
    && crossCoreFindings.every(f => f.severity !== "error");

  return { ok, repoRoot, basePurity, cores, crossCoreFindings };
}

export function parseHostVersionsFile(file: string): CoreHostVersions {
  return CoreHostVersionsSchema.parse(JSON.parse(readFileSync(file, "utf8")));
}
