"use strict";

/**
 * PG v1.4 跨库外键边界、Rental L1 耦合台账与 CI/装包回归门禁。
 *
 * 负责核实四项确定性边界：
 * 1. L2/L3 独立 Core（crm-core、multimodal-core、example-tickets-core、example-records-core）
 *    零跨模块物理外键、零修改外部表 DDL；
 * 2. L1 同库耦合域（rental-core、rental-api ai-extension、rental-legacy-ai-data、rental-mcp-host）
 *    跨模块外键精确台账与共享事务前提不漂移；
 * 3. 双仓新装 AI 准备脚本与公共 AI 装包脚本引用真实存在的 PG 17 SQL 资产；
 * 4. CI 工作流不包含旧 18 条迁移硬编码、旧 post-capability 目录名或遗漏的多式联运归档防泄漏规则。
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.resolve(__dirname, "..");

function readText(relativePath) {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function collectSqlFiles(relativeDir) {
  const fullDir = path.join(ROOT, relativeDir);
  const result = [];
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile() && entry.name.endsWith(".sql")) result.push(full);
    }
  }
  walk(fullDir);
  return result.sort().map((file) => fs.readFileSync(file, "utf8")).join("\n");
}

function parseCreatedTables(sql) {
  const tables = new Set();
  const regex = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"([^"]+)"/gu;
  for (const match of sql.matchAll(regex)) {
    tables.add(match[1]);
  }
  return tables;
}

function parseForeignKeys(sql) {
  const fks = [];
  const alterRegex =
    /ALTER TABLE\s+"([^"]+)"\s+ADD CONSTRAINT\s+"([^"]+)"\s+FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+"([^"]+)"\s*\(([^)]+)\)/gu;
  for (const match of sql.matchAll(alterRegex)) {
    fks.push({
      table: match[1],
      constraint: match[2],
      columns: match[3].trim(),
      refTable: match[4],
      refColumns: match[5].trim(),
      form: "alter",
    });
  }
  const createBlockRegex = /CREATE TABLE\s+(?:IF NOT EXISTS\s+)?"([^"]+)"\s*\(([\s\S]*?)\)\s*;/gu;
  for (const block of sql.matchAll(createBlockRegex)) {
    const table = block[1];
    const body = block[2];
    const inlineFkRegex =
      /(?:CONSTRAINT\s+"([^"]+)"\s+)?FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+"([^"]+)"\s*\(([^)]+)\)/gu;
    for (const match of body.matchAll(inlineFkRegex)) {
      fks.push({
        table,
        constraint: match[1] || "<inline_fk>",
        columns: match[2].trim(),
        refTable: match[3],
        refColumns: match[4].trim(),
        form: "inline_fk",
      });
    }
    const stripped = body.replace(inlineFkRegex, "");
    const colRefRegex = /"([^"]+)"[\s\S]*?\bREFERENCES\s+"([^"]+)"\s*\(([^)]+)\)/gu;
    for (const line of stripped.split(",\n")) {
      for (const match of line.matchAll(colRefRegex)) {
        fks.push({
          table,
          constraint: "<column_ref>",
          columns: match[1].trim(),
          refTable: match[2],
          refColumns: match[3].trim(),
          form: "column_ref",
        });
      }
    }
  }
  const totalReferencesKeywords = [...sql.matchAll(/\bREFERENCES\s+"/gu)].length;
  assert.equal(
    fks.length,
    totalReferencesKeywords,
    `SQL 外键解析数量(${fks.length})须覆盖全部 REFERENCES 子句(${totalReferencesKeywords})`
  );
  return fks;
}

test("L2/L3 独立 Core 迁移 SQL 保持零跨库物理外键与零外部表 ALTER", () => {
  const independentCores = [
    { id: "crm-core", dir: "packages/crm-core/migrations", minTables: 120, minInternalFks: 150 },
    { id: "multimodal-core", dir: "packages/multimodal-core/migrations", minTables: 160, minInternalFks: 280 },
    { id: "example-tickets-core", dir: "packages/example-tickets-core/migrations", minTables: 3, minInternalFks: 3 },
    { id: "example-records-core", dir: "packages/example-records-core/migrations", minTables: 3, minInternalFks: 1 },
  ];

  for (const core of independentCores) {
    const sql = collectSqlFiles(core.dir);
    const ownTables = parseCreatedTables(sql);
    const fks = parseForeignKeys(sql);
    assert.ok(ownTables.size >= core.minTables, `${core.id} 表数量异常: ${ownTables.size}`);
    assert.ok(fks.length >= core.minInternalFks, `${core.id} 内部外键数量异常: ${fks.length}`);

    const externalSourceFks = fks.filter((fk) => !ownTables.has(fk.table));
    const externalTargetFks = fks.filter((fk) => !ownTables.has(fk.refTable));
    assert.deepEqual(externalSourceFks, [], `${core.id} 不得对外部表追加外键约束`);
    assert.deepEqual(externalTargetFks, [], `${core.id} 不得建立指向外部或主平台表的物理外键`);
  }
});

test("Rental L1 同库耦合域与 AI 扩展跨模块外键台账同真实 PG 17 基线精确一致", () => {
  const platformTables = parseCreatedTables(
    readText("apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql")
  );
  const rentalSql = readText("packages/rental-core/prisma/migrations/20261219000000_pg_rental_initial/migration.sql");
  const rentalTables = parseCreatedTables(rentalSql);
  const rentalFks = parseForeignKeys(rentalSql);

  const rentalOutboundToPlatform = rentalFks.filter(
    (fk) => rentalTables.has(fk.table) && platformTables.has(fk.refTable)
  );
  const rentalInboundOnPlatform = rentalFks.filter(
    (fk) => platformTables.has(fk.table) && rentalTables.has(fk.refTable)
  );
  assert.equal(rentalFks.length, 366, "Rental 全部外键子句数须为 366");
  assert.equal(rentalOutboundToPlatform.length, 107, "Rental 表指向平台表的外键数须为 107");
  assert.equal(rentalInboundOnPlatform.length, 3, "Rental 迁移在平台表追加的反向外键数须为 3");
  assert.deepEqual(
    rentalInboundOnPlatform.map((fk) => fk.constraint).sort(),
    [
      "OperationLog_rentalOrderId_fkey",
      "OperationLog_tenantId_workspaceId_fkey",
      "auth_sessions_currentWorkspaceId_fkey",
    ]
  );

  const aiPublicTables = parseCreatedTables(
    readText("packages/ai-native-data/prisma-public/20261219000000-pg-initial.sql")
  );
  const extSql = readText("apps/rental-api/prisma/ai-extension/20261219000000-pg-initial.sql");
  const extTables = parseCreatedTables(extSql);
  const extFks = parseForeignKeys(extSql);
  const extCrossFks = extFks.filter((fk) => !extTables.has(fk.table) || !extTables.has(fk.refTable));
  assert.equal(extTables.size, 12);
  assert.equal(extCrossFks.length, 27);
  assert.equal(
    extCrossFks.filter((fk) => platformTables.has(fk.refTable)).length,
    1,
    "ai-extension 指向平台 FileAsset 的外键须为 1 条"
  );
  assert.equal(
    extCrossFks.filter((fk) => rentalTables.has(fk.refTable)).length,
    16,
    "ai-extension 指向 rental-core 表的外键须为 16 条"
  );
  assert.equal(
    extCrossFks.filter((fk) => aiPublicTables.has(fk.refTable)).length,
    9,
    "ai-extension 指向 ai-native-data 表的外键须为 9 条"
  );

  const legacyMixedSql = readText(
    "packages/rental-legacy-ai-data/prisma/migrations/20261219000000_pg_ai_legacy_initial/migration.sql"
  );
  const legacyTables = parseCreatedTables(legacyMixedSql);
  const legacyCrossFks = parseForeignKeys(legacyMixedSql).filter(
    (fk) => !legacyTables.has(fk.table) || !legacyTables.has(fk.refTable)
  );
  assert.equal(legacyCrossFks.length, 21, "rental-legacy-ai-data 混合迁移跨模块外键须为 21 条");

  assert.ok(
    fs.existsSync(path.join(ROOT, "packages/rental-mcp-host/src/operation-log.service.ts")),
    "rental-mcp-host 同库审计参与者须保留明确源码入口"
  );
});

test("PG 17 新装 AI 准备脚本、公共装包清单与 CI 工作流门禁保持一致", () => {
  const prepareSource = readText("scripts/prepare-rental-workspace.cjs");
  const freshSqlRegexMatch = prepareSource.match(/\/\^prisma\\\/ai-extension\\\/[^/]+\/u/);
  assert.ok(freshSqlRegexMatch, "prepare-rental-workspace.cjs 须包含 ai-extension SQL 校验正则");
  // eslint-disable-next-line no-eval
  const freshSqlRegex = eval(freshSqlRegexMatch[0]);
  assert.equal(freshSqlRegex.test("prisma/ai-extension/20261219000000-pg-initial.sql"), true);
  assert.equal(freshSqlRegex.test("prisma/ai-extension/20261127000000-initial.sql"), true);

  for (const [pkg, dataPkg] of [
    ["packages/ai-native-server/public-package.cjs", "packages/ai-native-data"],
    ["packages/rental-legacy-ai-server/public-package.cjs", "packages/rental-legacy-ai-data"],
  ]) {
    const source = readText(pkg);
    const match = source.match(/const dataAssets = \[([^\]]+)\]/u);
    assert.ok(match, `${pkg} 须声明 dataAssets`);
    const assets = [...match[1].matchAll(/'([^']+)'/gu)].map((item) => item[1]);
    for (const file of assets) {
      assert.equal(
        fs.existsSync(path.join(ROOT, dataPkg, "prisma-public", file)),
        true,
        `${pkg} 引用的 ${dataPkg}/prisma-public/${file} 必须存在`
      );
    }
  }

  const platformCi = readText(".github/workflows/zelo-platform-ci.yml");
  assert.equal(platformCi.includes("report.database.applied, 18"), false);
  assert.equal(platformCi.includes("18 条原迁移"), false);
  assert.equal(platformCi.includes("multimodal-core"), true);
  assert.equal(platformCi.includes("multimodal-api"), true);

  const clientCi = readText(".github/workflows/zelo-client-ci.yml");
  assert.equal(clientCi.includes("post-capability.rental.rental.20261127000000-ai-extension"), false);
  assert.equal(clientCi.includes("post-capability.rental.rental.20261219000000-pg-ai-extension"), true);
});
