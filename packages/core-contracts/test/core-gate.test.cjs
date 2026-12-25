"use strict";
/** Core 强制接入门禁（STD-01 ~ STD-08）单元测试与阻断反例验证；临时夹具建于 output/.tmp 并在结束后清理。 */
const assert = require("node:assert/strict");
const { test, before, after } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");

const packageRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(packageRoot, "../..");
let tmpRoot;
const distDir = path.join(packageRoot, "dist");

let gate;

function writeFile(target, content) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, "utf8");
}

function sha256(content) {
  return createHash("sha256").update(Buffer.from(content, "utf8")).digest("hex");
}

function createCleanCoreFixture(dir, coreId = "acme-clean", assistantId = "acme-helper") {
  const sql = `CREATE TABLE IF NOT EXISTS core_acme_clean_items (\n  id TEXT PRIMARY KEY,\n  tenant_id TEXT NOT NULL,\n  title TEXT NOT NULL\n);\n`;
  const openApi = JSON.stringify({
    paths: {
      [`/api/cores/${coreId}/items`]: {
        get: {
          operationId: `${coreId}.list`,
          summary: "读取条目列表",
          security: [{ bearerAuth: [] }],
          responses: { "200": { description: "ok" } },
        },
      },
    },
    schemas: {
      [`${coreId}.Item`]: { type: "object", properties: { id: { type: "string" } } },
    },
  }, null, 2);

  const manifest = {
    manifestVersion: 1,
    id: coreId,
    name: "Acme Clean Core",
    description: "标准合规模板 Core",
    author: "Zelo Test",
    version: "1.0.0",
    source: { repository: "https://github.com/JinPen-G/Zelo", commit: "a".repeat(40) },
    license: "MIT",
    compatibility: {
      platform: { minInclusive: "0.3.0", maxExclusive: "0.4.0" },
      contract: { minInclusive: "0.1.1", maxExclusive: "0.2.0" },
    },
    runtime: { node: { minInclusive: "22.12.0", maxExclusive: "25.0.0" } },
    entries: {
      server: "dist/index.js",
      admin: "admin/index.tsx",
      openapi: "openapi.json",
      ai: "dist/ai.js",
      events: "dist/events.js",
    },
    permissions: [
      { resource: "item", action: "read", name: "读取条目" },
      { resource: "item", action: "create", name: "新建条目" },
    ],
    scope: { kind: "tenant" },
    data: {
      version: "1.0.0",
      readable: { minInclusive: "1.0.0", maxExclusive: "2.0.0" },
      migrations: [{ id: `${coreId}.initial`, file: "migrations/001-init.sql", sha256: sha256(sql) }],
    },
    requires: [],
  };

  writeFile(path.join(dir, "package.json"), JSON.stringify({
    name: `@acme/${coreId}-core`,
    version: "1.0.0",
    dependencies: { "@rental-os/core-contracts": "0.1.0", zod: "3.25.76" },
  }, null, 2));
  writeFile(path.join(dir, "README.md"), "# Acme Clean Core\n");
  writeFile(path.join(dir, "LICENSE"), "MIT\n");
  writeFile(path.join(dir, "CORE_GUIDE.md"), "# Guide\n");
  writeFile(path.join(dir, "core.manifest.json"), JSON.stringify(manifest, null, 2));
  writeFile(path.join(dir, "openapi.json"), openApi);
  writeFile(path.join(dir, "migrations/001-init.sql"), sql);

  writeFile(path.join(dir, "src/nest.ts"), `
import { Controller, Get } from "@nestjs/common";
export const HTTP_BASE = "cores/${coreId}";
@Controller(HTTP_BASE)
export class CleanController {
  @Get("items")
  list() { return []; }
}
`);
  writeFile(path.join(dir, "dist/nest.js"), `
require(${JSON.stringify(require.resolve("reflect-metadata", { paths: [repoRoot] }))});
class CleanController {
  list() { return []; }
}
Reflect.defineMetadata("path", "cores/${coreId}", CleanController);
Reflect.defineMetadata("path", "items", CleanController.prototype.list);
Reflect.defineMetadata("method", 0, CleanController.prototype.list);
exports.CleanController = CleanController;
`);
  writeFile(path.join(dir, "dist/index.js"), `
exports.serverContribution = {
  coreId: "${coreId}",
  implementationVersion: "1.0.0",
  resolveScope: async () => ({ status: "unbound" }),
  readReadiness: async () => ({ status: "ready" }),
};
`);
  writeFile(path.join(dir, "dist/http.js"), `
exports.createCleanHttpContribution = () => ({
  coreId: "${coreId}",
  implementationVersion: "1.0.0",
  routes: [{
    id: "list", method: "GET", path: "/items",
    audiences: ["operator"], permissions: [{ resource: "item", action: "read" }],
    purpose: "business", startsNewBusiness: false,
  }],
});
`);
  writeFile(path.join(dir, "dist/ai.js"), `
const { z } = require(${JSON.stringify(require.resolve("zod", { paths: [packageRoot] }))});
const { defineCoreAgentDirectory, parseCoreAiContribution } = require(${JSON.stringify(path.join(distDir, "ai.js"))});
const directory = defineCoreAgentDirectory({
  version: 1, coreId: "${coreId}",
  assistants: [{ id: "${assistantId}", name: "条目助手", description: "协助核对条目", skills: ["item-check"] }],
});
exports.ACME_AGENT_DIRECTORY = directory;
exports.createAcmeAiContribution = (manifest) => parseCoreAiContribution(manifest, {
  contractVersion: 1,
  coreId: "${coreId}",
  implementationVersion: "1.0.0",
  agentDirectory: directory,
  capabilities: [
    {
      id: "${coreId}.item.read", version: "1.0.0", effectLevel: "read",
      tool: { code: "${coreId}.item.read", version: "1" },
      inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ id: z.string() }),
      permissions: ["${coreId}:item:read"], scopeKinds: ["tenant"], resourceTypes: ["item"],
      purposes: ["lookup"], projectionPolicy: "own-item", preconditions: [], approvalPolicy: "none",
    },
    {
      id: "${coreId}.item.create", version: "1.0.0", effectLevel: "commit",
      tool: { code: "${coreId}.item.create", version: "1" },
      inputSchema: z.object({ title: z.string() }), outputSchema: z.object({ id: z.string() }),
      permissions: ["${coreId}:item:create"], scopeKinds: ["tenant"], resourceTypes: ["item"],
      purposes: ["create"], projectionPolicy: "own-item", preconditions: ["human-confirm"],
      approvalPolicy: "mandatory_proposal", idempotencyPolicy: "item-create-op",
      reconcileRead: { id: "${coreId}.item.read", version: "1.0.0" },
    },
  ],
  checkpoints: [{ id: "human-confirm", capabilities: [{ id: "${coreId}.item.create", version: "1.0.0" }] }],
  presets: [{
    id: "item-check", version: "1.0.0", title: "条目核对", description: "核对并新建条目", goal: "核对条目后提请新建",
    requiredPages: ["items"], permissions: ["${coreId}:item:read", "${coreId}:item:create"],
    resourceTypes: ["item"],
    capabilities: [{ id: "${coreId}.item.read", version: "1.0.0" }, { id: "${coreId}.item.create", version: "1.0.0" }],
    modelPolicies: [], resourceLimits: { items: 5 }, requiredScopePolicies: ["own-item"], optionalScopePolicies: [],
    requireApprovalFor: [{ id: "${coreId}.item.create", version: "1.0.0" }], configurable: [],
  }],
  artifactRenderers: [],
  proposalTargets: ["core:${coreId}:item"],
});
`);
  writeFile(path.join(dir, "dist/events.js"), `
const { registerCoreEvents } = require(${JSON.stringify(path.join(distDir, "events.js"))});
exports.createAcmeEvents = (manifest) => registerCoreEvents([{
  manifest,
  contribution: {
    coreId: "${coreId}", implementationVersion: "1.0.0",
    events: [{
      type: "item.created", version: 1, objectType: "item", title: "条目已创建", ordering: "unordered",
      readPermissions: [{ resource: "item", action: "read" }],
      fields: [{ id: "itemId", type: "text", required: true, nullable: false }],
    }],
  },
}]);
`);
  writeFile(path.join(dir, "admin/index.tsx"), `
import type { FormInstance } from "antd";
import { Space } from "@rental-os/platform-admin/ui";
import { Button, Form } from "@rental-os/platform-admin/ui";
import { CorePage, CoreAgentReference } from "@rental-os/platform-admin/core";
export function ItemsPage({ form }: { form?: FormInstance }) {
  return <CorePage><Space><Button>ok</Button><CoreAgentReference kind="record" id="1" revision={1} label="ITM-1" facts={[{ label: "状态", value: "正常" }]} /></Space></CorePage>;
}
`);
  writeFile(path.join(dir, "admin/items.module.css"), `
.panel { background: var(--surface); border: 1px solid var(--border); color: #262626; }
:root[data-theme="dark"] .panel { background: #191919; color: #ededed; }
.badge { color: #2563eb; background: #eff6ff; }
`);
  return manifest;
}

before(() => {
  const parent = path.join(repoRoot, "output/.tmp");
  fs.mkdirSync(parent, { recursive: true });
  tmpRoot = fs.mkdtempSync(path.join(parent, "core-gate-"));
  gate = require(path.join(distDir, "gate.js"));
});

after(() => {
  if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test("完全合规的标准 Core 通过 STD-01 ~ STD-08 全部硬门禁与 CLI 退出码 0", () => {
  const dir = path.join(tmpRoot, "clean-core");
  createCleanCoreFixture(dir);
  const report = gate.inspectCoreGate(dir, { verifyExports: true, requireManifestFile: true });
  assert.equal(report.ok, true, JSON.stringify(report.findings, null, 2));
  assert.equal(report.findings.length, 0);
  assert.equal(report.checks.httpRoutesRegistered, 1);
  assert.equal(report.checks.controllerRoutesVerified, 1);
  assert.equal(report.checks.openApiRoutesChecked, 1);
  assert.equal(report.checks.aiDirectoriesVerified, 1);
  assert.equal(report.checks.aiContributionsVerified, 1);
  assert.equal(report.checks.eventsVerified, true);
  assert.deepEqual(report.assistantIds, ["acme-helper"]);

  const cli = spawnSync(process.execPath, [path.join(distDir, "gate-cli.js"), dir, "--verify-exports", "--require-manifest", "--json"], { encoding: "utf8" });
  assert.equal(cli.status, 0, cli.stderr || cli.stdout);
  const parsed = JSON.parse(cli.stdout);
  assert.equal(parsed.ok, true);
});

test("规范文档与门禁源码的 STD-01 ~ STD-08 阻断码 100% 双向一致", () => {
  const doc = fs.readFileSync(path.join(packageRoot, "CORE_INTEGRATION_STANDARD.md"), "utf8");
  const src = ["gate.ts", "admin-policy.ts"].map(file => fs.readFileSync(path.join(packageRoot, "src", file), "utf8")).join("\n");
  const docCodes = [...new Set([...doc.matchAll(/STD-0[1-8]-[A-Z0-9-]+/g)].map(m => m[0]))].sort();
  const srcCodes = [...new Set([...src.matchAll(/STD-0[1-8]-[A-Z0-9-]+/g)].map(m => m[0]))].sort();
  assert.deepEqual(docCodes, srcCodes);
  assert.ok(docCodes.length >= 30);
});

test("STD-01 强阻断：宿主版本不兼容、坏清单不重复报错与 --require-manifest 提示", () => {
  const dir = path.join(tmpRoot, "bad-compat-core");
  createCleanCoreFixture(dir, "acme-compat", "acme-compat-helper");
  const incompat = gate.inspectCoreGate(dir, {
    host: { platform: "9.9.9", contract: "0.1.1", node: "22.12.0", capabilities: {} },
  });
  assert.equal(incompat.ok, false);
  assert.ok(incompat.findings.some(f => f.code === "STD-01-COMPATIBILITY-INVALID"));

  const badManifestDir = path.join(tmpRoot, "bad-manifest-core");
  createCleanCoreFixture(badManifestDir, "acme-badm", "acme-badm-helper");
  writeFile(path.join(badManifestDir, "core.manifest.json"), JSON.stringify({ manifestVersion: 1, id: "BAD_ID" }));
  const badRes = gate.inspectCoreGate(badManifestDir);
  assert.ok(badRes.findings.some(f => f.code === "STD-01-MANIFEST-INVALID"));
  assert.ok(!badRes.findings.some(f => f.code === "STD-01-PACKAGE-INVALID"));

  const srcOnlyDir = path.join(tmpRoot, "src-only-core");
  createCleanCoreFixture(srcOnlyDir, "acme-srconly", "acme-srconly-helper");
  fs.unlinkSync(path.join(srcOnlyDir, "core.manifest.json"));
  writeFile(path.join(srcOnlyDir, "src/manifest.ts"), "export const x = 1;\n");
  const reqRes = gate.inspectCoreGate(srcOnlyDir, { requireManifestFile: true });
  const missing = reqRes.findings.find(f => f.code === "STD-01-MANIFEST-MISSING");
  assert.ok(missing);
  assert.match(missing.message, /--require-manifest/);
});

test("STD-02 强阻断：未登记 SQL、篡改/抢注底座实际 Prisma 表与超长标识符（不误报 ON UPDATE RESTRICT）", () => {
  const dir = path.join(tmpRoot, "bad-sql-core");
  createCleanCoreFixture(dir, "acme-sql", "acme-sql-helper");
  // Legitimate FK with ON UPDATE RESTRICT should not false-positive
  const fkSql = `CREATE TABLE IF NOT EXISTS core_acme_sql_child (\n  id TEXT PRIMARY KEY,\n  item_id TEXT REFERENCES core_acme_sql_items(id) ON DELETE RESTRICT ON UPDATE RESTRICT\n);\n`;
  writeFile(path.join(dir, "migrations/001-init.sql"),
    fs.readFileSync(path.join(dir, "migrations/001-init.sql"), "utf8") + "\n" + fkSql);
  const manifestPath = path.join(dir, "core.manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  manifest.data.migrations[0].sha256 = sha256(fs.readFileSync(path.join(dir, "migrations/001-init.sql"), "utf8"));
  writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  const cleanCheck = gate.inspectCoreGate(dir, { verifyExports: true });
  assert.equal(cleanCheck.ok, true, JSON.stringify(cleanCheck.findings, null, 2));

  writeFile(path.join(dir, "migrations/002-sneaky.sql"), `
ALTER TABLE "User" ADD COLUMN sneaky TEXT;
CREATE TABLE platform_execution_leases (id TEXT PRIMARY KEY);
DELETE FROM ai_tasks;
CREATE INDEX idx_this_identifier_is_intentionally_way_longer_than_sixty_three_bytes_limit ON core_acme_sql_items(id);
`);
  const report = gate.inspectCoreGate(dir, { verifyExports: true });
  assert.equal(report.ok, false);
  const codes = new Set(report.findings.map(f => f.code));
  assert.ok(codes.has("STD-02-MIGRATION-UNDECLARED"), `missing STD-02-MIGRATION-UNDECLARED in ${[...codes]}`);
  assert.ok(codes.has("STD-02-PLATFORM-TABLE-MUTATION"), `missing STD-02-PLATFORM-TABLE-MUTATION in ${[...codes]}`);
  assert.equal(report.findings.filter(f => f.code === "STD-02-PLATFORM-TABLE-MUTATION").length, 3);
  assert.ok(codes.has("STD-02-SQL-IDENTIFIER-TOO-LONG"), `missing STD-02-SQL-IDENTIFIER-TOO-LONG in ${[...codes]}`);
});

test("STD-03 强阻断：越界 Controller（含对象参数）、未构建产物、公开端点保护与 OpenAPI 根路径漂移", () => {
  const dir = path.join(tmpRoot, "bad-http-core");
  createCleanCoreFixture(dir, "acme-http", "acme-http-helper");
  writeFile(path.join(dir, "src/backdoor.controller.ts"), `
import { All, Controller, Get } from "@nestjs/common";
@Controller({ path: "platform/backdoor" })
export class BackdoorController {
  @All("*")
  any() {}
  @Get("leak")
  leak() {}
}
`);
  // Trigger OpenAPI drift by declaring a ghost root path and sub-path in openapi.json
  const openApiPath = path.join(dir, "openapi.json");
  const doc = JSON.parse(fs.readFileSync(openApiPath, "utf8"));
  doc.paths["/api/cores/acme-http"] = {
    post: { operationId: "acme-http.rootGhost", summary: "未登记根幽灵接口", security: [{ bearerAuth: [] }], responses: { "200": { description: "ok" } } },
  };
  writeFile(openApiPath, JSON.stringify(doc, null, 2));

  const report = gate.inspectCoreGate(dir, { verifyExports: true });
  assert.equal(report.ok, false);
  const codes = new Set(report.findings.map(f => f.code));
  assert.ok(codes.has("STD-03-CONTROLLER-NAMESPACE"));
  assert.ok(codes.has("STD-03-WILDCARD-ROUTE"));
  assert.ok(codes.has("STD-03-HTTP-REGISTRY-INVALID")); // missing dist/backdoor.controller.js
  assert.ok(codes.has("STD-03-OPENAPI-DRIFT"));

  // Isolated /public/ controller WITH Cache-Control: no-store passes (even when documented in openapi.json), WITHOUT fails
  const pubDir = path.join(tmpRoot, "pub-http-core");
  createCleanCoreFixture(pubDir, "acme-pub", "acme-pub-helper");
  writeFile(path.join(pubDir, "src/public.controller.ts"), `
import { Controller, Get, Header } from "@nestjs/common";
@Controller("cores/acme-pub/public")
export class PublicSiteController {
  @Get("site")
  @Header("Cache-Control", "private, no-store")
  site() { return {}; }
}
`);
  writeFile(path.join(pubDir, "dist/public.controller.js"), `
require(${JSON.stringify(require.resolve("reflect-metadata", { paths: [repoRoot] }))});
class PublicSiteController { site() { return {}; } }
Reflect.defineMetadata("path", "cores/acme-pub/public", PublicSiteController);
Reflect.defineMetadata("path", "site", PublicSiteController.prototype.site);
Reflect.defineMetadata("method", 0, PublicSiteController.prototype.site);
Reflect.defineMetadata("__headers__", [{name:"Cache-Control",value:"private, no-store"}], PublicSiteController.prototype.site);
exports.PublicSiteController = PublicSiteController;
`);
  const pubOpenApiPath = path.join(pubDir, "openapi.json");
  const pubDoc = JSON.parse(fs.readFileSync(pubOpenApiPath, "utf8"));
  pubDoc.paths["/api/cores/acme-pub/public/site"] = {
    get: { operationId: "acme-pub.site", summary: "公开站点", security: [], responses: { "200": { description: "ok" } } },
  };
  writeFile(pubOpenApiPath, JSON.stringify(pubDoc, null, 2));
  const okPub = gate.inspectCoreGate(pubDir, { verifyExports: true });
  assert.equal(okPub.ok, true, JSON.stringify(okPub.findings, null, 2));

  // Remove Cache-Control: no-store -> must block with STD-03-PUBLIC-ROUTE-UNPROTECTED
  writeFile(path.join(pubDir, "src/public.controller.ts"), `
import { Controller, Get } from "@nestjs/common";
@Controller("cores/acme-pub/public")
export class PublicSiteController {
  @Get("site")
  site() { return {}; }
}
`);
  Reflect.deleteMetadata("__headers__", require(path.join(pubDir, "dist/public.controller.js")).PublicSiteController.prototype.site);
  const badPub = gate.inspectCoreGate(pubDir, { verifyExports: true });
  assert.equal(badPub.ok, false);
  assert.ok(badPub.findings.some(f => f.code === "STD-03-PUBLIC-ROUTE-UNPROTECTED"));
});

test("STD-04 / STD-05 / STD-06 强阻断：非法页面路径、整包 antd、重导出 /source/*、Bearer 头、自定义变量偏色灰、旧 Agent API 与空壳导出", () => {
  const dir = path.join(tmpRoot, "bad-ui-core");
  createCleanCoreFixture(dir, "acme-ui", "acme-ui-helper");
  writeFile(path.join(dir, "admin/BadPage.tsx"), `
import axios from "axios";
import { BrowserRouter } from "react-router-dom";
import * as Antd from "antd";
export { parseCsv } from "@rental-os/platform-admin/source/components/ui/data-table/listTransfer";
import { CoreAgentReference } from "@rental-os/platform-admin/core";
export const badPageDef = { id: "bad", path: "https://evil.example/x", title: "Bad", permissions: [] };
export const legacyAgent = { version: 1, coreId: "acme-ui", assistants: () => [], agentWorkspaceChat: () => null };
export function BadPage({ row, tok }: any) {
  const client = axios.create({ baseURL: "/api", headers: { Authorization: "Bearer " + tok } });
  const go = () => { window.location.href = "/hack"; };
  return <BrowserRouter><Antd.Button onClick={go}>x</Antd.Button><CoreAgentReference kind="record" id="1" revision={1} label={row.identityNo} facts={[{ label: "密码", value: row.password }]} /></BrowserRouter>;
}
`);
  writeFile(path.join(dir, "admin/bad.css"), `
:root { --surface: #f8fafc; --rental-color-bg-container: #ffffff; }
.workspace-main-panel { padding-top: 40px; }
.ant-layout { padding: 0; }
.ant-btn { color: red; }
.card { --my-bg: #f8fafc; background: var(--my-bg); border-color: #cbd5e1; color: #334155; }
`);
  // Empty stub dist/ai.js and dist/events.js must be rejected when declared in manifest
  writeFile(path.join(dir, "dist/ai.js"), "exports.empty = true;\n");
  writeFile(path.join(dir, "dist/events.js"), "exports.empty = true;\n");

  const report = gate.inspectCoreGate(dir, { verifyExports: true });
  assert.equal(report.ok, false);
  const codes = new Set(report.findings.map(f => f.code));
  assert.ok(codes.has("STD-04-ADMIN-CONTRIB-INVALID"));
  assert.ok(codes.has("STD-04-PRIVATE-ROUTER-OR-SHELL"));
  assert.ok(codes.has("STD-04-UNSAFE-WINDOW-NAV"));
  assert.ok(codes.has("STD-05-INTERNAL-SOURCE-IMPORT"));
  assert.ok(codes.has("STD-05-RAW-ANTD-MANAGED"));
  assert.ok(codes.has("STD-05-PRIVATE-HTTP-AUTH"));
  assert.ok(codes.has("STD-05-CSS-SHELL-OR-TOKEN-OVERRIDE"));
  assert.ok(codes.has("STD-05-NEUTRAL-COLOR-TINT"));
  assert.ok(codes.has("STD-06-LEGACY-AGENT-API"));
  assert.ok(codes.has("STD-06-SENSITIVE-AGENT-REF"));
  assert.ok(codes.has("STD-06-AI-CONTRACT-INVALID"));
  assert.ok(codes.has("STD-07-EVENT-CONTRACT-INVALID"));
});

test("STD-06 / STD-07 / CLI 强阻断：直连模型 SDK、跨 Core 依赖、动态发现新 Core 的底座纯净度与 CLI 互斥参数", () => {
  const wsRoot = path.join(tmpRoot, "bad-ws");
  writeFile(path.join(wsRoot, "package.json"), JSON.stringify({ name: "ws", workspaces: ["packages/*"] }));
  const coreA = path.join(wsRoot, "packages/alpha-core");
  const coreB = path.join(wsRoot, "packages/beta-core");
  createCleanCoreFixture(coreA, "alpha", "shared-assistant-collision");
  createCleanCoreFixture(coreB, "beta", "shared-assistant-collision");

  writeFile(path.join(coreA, "src/rogue-ai.ts"), `
import OpenAI from "openai";
export { something } from "@acme/beta-core";
export const x = OpenAI;
`);
  writeFile(path.join(wsRoot, "packages/platform-fake/package.json"), JSON.stringify({
    name: "@rental-os/platform-fake",
    dependencies: { "@acme/beta-core": "1.0.0" },
  }));
  writeFile(path.join(wsRoot, "packages/platform-fake/src/leak.ts"), `
export * from "@acme/alpha-core";
`);

  const wsReport = gate.inspectWorkspaceGate(wsRoot, { verifyExports: true });
  assert.equal(wsReport.ok, false);
  const alphaCodes = new Set(wsReport.cores.find(c => c.coreId === "alpha").findings.map(f => f.code));
  assert.ok(alphaCodes.has("STD-06-PRIVATE-MODEL-SDK"));
  assert.ok(alphaCodes.has("STD-07-CROSS-CORE-IMPORT"));
  assert.equal(wsReport.basePurity.findings.filter(f => f.code === "STD-07-PLATFORM-IMPORTS-CORE").length, 2);
  assert.ok(wsReport.crossCoreFindings.some(f => f.code === "STD-06-ASSISTANT-ID-COLLISION"));

  const cliFail = spawnSync(process.execPath, [path.join(distDir, "gate-cli.js"), "--all", "--verify-exports", "--repo", wsRoot], { encoding: "utf8" });
  assert.equal(cliFail.status, 1);

  // CLI mutually exclusive flags & missing flag values must exit 2
  const cliConflict = spawnSync(process.execPath, [path.join(distDir, "gate-cli.js"), "--all", "--check-base"], { encoding: "utf8" });
  assert.equal(cliConflict.status, 2);
  const cliMissingVal = spawnSync(process.execPath, [path.join(distDir, "gate-cli.js"), "--check-base", "--repo"], { encoding: "utf8" });
  assert.equal(cliMissingVal.status, 2);
});

test("真实仓库底座零 Core 纯净度与标准 Core（crm / example-records / example-tickets）全部通过强硬门禁", () => {
  const base = gate.inspectBasePurity(repoRoot);
  assert.equal(base.ok, true, JSON.stringify(base.findings, null, 2));
  assert.ok(base.packagesChecked.length >= 6);

  for (const name of ["crm-core", "example-records-core", "example-tickets-core"]) {
    const report = gate.inspectCoreGate(path.join(repoRoot, "packages", name), { verifyExports: true });
    assert.equal(report.ok, true, `${name} failed: ${JSON.stringify(report.findings, null, 2)}`);
  }
});


test("非约定目录、归档和后台间接依赖：源码与交付包同一规则，不能借标记或已有缓存跳过", () => {
  const ws = path.join(tmpRoot, "other-workspace"), dir = path.join(ws, "packages/warehouse");
  writeFile(path.join(ws, "package.json"), JSON.stringify({ private: true, workspaces: ["packages/*"] }));
  const manifest = createCleanCoreFixture(dir, "warehouse");
  const { inspectCorePackageFiles, readCorePackageFiles } = require(path.join(distDir, "package.js"));
  const { createCoreArchive, readCoreArchive } = require(path.join(distDir, "archive.js"));
  const material = "widgets/choice.tsx", css = "widgets/skin.css";
  manifest.assets = ["package.json", material, css];
  writeFile(path.join(dir, "core.manifest.json"), JSON.stringify(manifest));
  writeFile(path.join(dir, "admin/index.tsx"), 'export { Choice } from "../widgets/choice";');
  writeFile(path.join(dir, "widgets/SOURCE.md"), "material");
  writeFile(path.join(dir, material), 'import "./skin.css"; export const Choice = () => <span>标题</span>;');
  writeFile(path.join(dir, css), '.warehouse-area { display: grid; gap: var(--space-1); }');
  const files = new Map(readCorePackageFiles(dir, 1024*1024, 8*1024*1024));
  const checkArchive = () => {
    const pack = createCoreArchive(files);
    return inspectCorePackageFiles(readCoreArchive(pack.bytes, pack.sha256).files);
  };
  assert.equal(checkArchive().ok, true);
  for (const selector of ['.warehouse-area, .other-toolbar', '.warehouse-area :global(.sharedPanel)',
    '.warehouse-area .spotlight-grid_card__xGiMM', '.warehouse-area [class*="sharedPanel"]']) {
    const override = selector + ' { display: none; }';
    writeFile(path.join(dir, css), override);
    files.set(css, Buffer.from(override));
    for (const issues of [gate.inspectCoreGate(dir).findings, checkArchive().issues]) {
      assert.ok(issues.some(f => f.file === css && f.code === 'STD-05-CSS-SHELL-OR-TOKEN-OVERRIDE'), selector);
    }
  }
  files.set(material, Buffer.from('import "./skin.css"; export const Choice = () => <button>选择</button>'));
  files.set(css, Buffer.from('.warehouse-area { color: rgb(120, 121, 122); }'));
  for (const file of [material, css]) writeFile(path.join(dir, file), files.get(file));
  const scan = gate.inspectWorkspaceGate(ws, { checkBase: false });
  assert.equal(scan.cores.length, 1);
  for (const issues of [scan.cores[0].findings, checkArchive().issues]) {
    assert.ok(issues.some(f => f.file === material && f.code === "STD-05-PRIVATE-CONTROL"));
    assert.ok(issues.some(f => f.file === css && f.code === "STD-05-NEUTRAL-COLOR-TINT"));
  }
  // 同一控件通过别名、展开属性或编译后的调用写入时仍受约束。
  files.set(material, Buffer.from(`
    import { createElement as element } from "react";
    import { Button as Trigger } from "@rental-os/platform-admin/ui";
    const override = {className: "private-skin"}, click = {role: "button", onClick: act};
    export const Choice = () => <Trigger {...override}>选择</Trigger>;
    export const Other = () => element("div", click, "操作");
  `));
  const rejected = checkArchive().issues;
  assert.ok(rejected.some(f => f.file === material && f.code === "STD-05-CONTROL-OVERRIDE"));
  assert.ok(rejected.some(f => f.file === material && f.code === "STD-05-PRIVATE-CONTROL"));
  // 别名的默认分支正常，浏览器分支仍必须核查；改变映射时不能复用上次包的准入结果。
  const metadata = { name: "@acme/warehouse-core", exports: { "./choice": { browser: "./" + material, default: "./dist/index.js" } } };
  files.set("package.json", Buffer.from(JSON.stringify(metadata)));
  files.set("admin/index.tsx", Buffer.from('export {Choice} from "@acme/warehouse-core/choice";'));
  assert.ok(checkArchive().issues.some(f => f.file === material && f.code === "STD-05-PRIVATE-CONTROL"));
  files.set(material, Buffer.from('import "./skin.css"; export const Choice = () => <span>选择</span>;'));
  files.set(css, Buffer.from('.warehouse-area { color: var(--foreground); }'));
  assert.equal(checkArchive().ok, true);
  files.set("package.json", Buffer.from(JSON.stringify({ ...metadata, exports: {} })));
  assert.ok(checkArchive().issues.some(f => f.code === "STD-05-UI-LIBRARY" && f.message.includes("./choice")));
  files.set("package.json", Buffer.from(JSON.stringify(metadata)));
  files.set("core.manifest.json", Buffer.from(JSON.stringify({ ...manifest, assets: ["package.json", material] })));
  files.delete(css);
  assert.ok(checkArchive().issues.some(f => f.message.includes(css)));
});
