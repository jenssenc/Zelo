/**
 * PG v1.4 数据库架构不变量与反回归总门禁（§3.6、§7.2、§7.3）。
 * 覆盖：
 * 1. 全仓 10 模块 PG 17 基线及增量：771 表 / 1,249 外键 100% 前导覆盖索引 / 0 超 63B 标识符 / 0 硬编码 public.；
 * 2. 四大独立 Core（CRM/MM/Tickets/Records）零跨平台物理外键；
 * 3. v1.4 §7.2.1 L1 专属双边桥接精确外键台账（rental-core 107、ai-extension 1+9+16、rental-legacy-ai 5+16、平台 0 反向外键）；
 * 4. PgBouncer 事务池友好与反 2PC 门禁（零会话级建议锁、零 PREPARE TRANSACTION、零 TEMP TABLE、零运行期 SET search_path）；
 * 5. PG 17 SQL 陷阱反回归（零 CAST(... AS CHAR)、零 LOCK IN SHARE MODE、零大写 jsonb_typeof）；
 * 6. 全仓非豁免零 MySQL（.env.example / docker-compose / config / *.prisma / apps+packages 源码）与配置脚本语法门禁。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "..");

function walk(dir, filter, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (["node_modules", "dist", "dist-ai", "dist-mcp", "generated", ".git", "output"].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, filter, out);
    else if (filter(full, entry.name)) out.push(full);
  }
  return out;
}

const MODULES = [
  { name: "platform", files: ["apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql"], expectedTables: 75 },
  { name: "ai-native-public", files: ["packages/ai-native-data/prisma-public/20261219000000-pg-initial.sql"], expectedTables: 75 },
  { name: "rental-core", files: ["packages/rental-core/prisma/migrations/20261219000000_pg_rental_initial/migration.sql"], expectedTables: 159 },
  { name: "rental-ai-ext", files: ["apps/rental-api/prisma/ai-extension/20261219000000-pg-initial.sql"], expectedTables: 12 },
  { name: "rental-legacy-ai", files: ["packages/rental-legacy-ai-data/prisma/migrations/20261219000000_pg_ai_legacy_initial/migration.sql"], expectedTables: 86 },
  { name: "crm-core", files: ["packages/crm-core/migrations/001-crm-pg17.sql"], expectedTables: 120 },
  { name: "multimodal-core", files: require("../packages/multimodal-core/core.manifest.json").data.migrations
    .map(migration => "packages/multimodal-core/" + migration.file), expectedTables: 200 },
  { name: "example-tickets", files: [
    "packages/example-tickets-core/migrations/001-tickets.sql",
    "packages/example-tickets-core/migrations/002-tenant-mcp.sql",
    "packages/example-tickets-core/migrations/003-ticket-category.sql"
  ], expectedTables: 8 },
  { name: "example-records", files: [
    "packages/example-records-core/migrations/001-items.sql",
    "packages/example-records-core/migrations/002-business-components.sql"
  ], expectedTables: 6 },
  { name: "mcp-server", files: [
    "packages/mcp-server/postgres-oauth-schema.sql",
    "packages/mcp-server/postgres-read-budget-schema.sql",
    "packages/mcp-server/postgres-catalog-goal-schema.sql",
    "packages/mcp-server/postgres-catalog-goal-intent-schema.sql",
    "packages/mcp-server/postgres-catalog-goal-adoption-schema.sql"
  ], expectedTables: 30 }
];

function findSqlFiles(relDir) {
  return walk(path.join(ROOT, relDir), f => f.endsWith(".sql")).sort();
}

function readModuleSql(mod) {
  // 允许 ai-native-public 目录名按真实文件解析
  return mod.files.map(rel => {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs)) return fs.readFileSync(abs, "utf8");
    const parent = path.dirname(path.dirname(abs));
    const found = findSqlFiles(path.relative(ROOT, parent));
    assert.ok(found.length > 0, `未找到迁移 SQL: ${rel}`);
    return found.map(f => fs.readFileSync(f, "utf8")).join("\n");
  }).join("\n");
}

function parseCols(raw) {
  return raw.split(",").map(part => part.trim().replace(/^"|"$/g, "").split(/\s+/)[0].replace(/^"|"$/g, ""));
}

test("§7.2 静态总审：10 模块 771 表、1,249 外键 100% 覆盖索引、0 超 63B 标识符、0 public. 前缀", () => {
  let totalTables = 0;
  let totalFks = 0;
  const over63 = [];
  const missingFkIdx = [];
  const publicDotHits = [];
  // 跨模块全局表注册（覆盖 rental-core / rental-ai-ext 对 platform / ai-native-public 表的 L1 ALTER TABLE 扩展）
  const globalTables = new Map();
  const deferredAlters = [];

  for (const mod of MODULES) {
    const sql = readModuleSql(mod);
    let modTableCount = 0;
    const tableRe = /CREATE TABLE(?:\s+IF NOT EXISTS)?\s+"([^"]+)"\s*\(([\s\S]*?)\n\);/g;
    let m;
    while ((m = tableRe.exec(sql))) {
      modTableCount++;
      const tableName = m[1];
      const body = m[2];
      if (Buffer.byteLength(tableName, "utf8") > 63) over63.push(`${mod.name}:table:${tableName}`);
      const entry = globalTables.get(tableName) || { owner: mod.name, indexes: [], fks: [] };
      for (const pk of body.matchAll(/PRIMARY KEY\s*\(([^)]+)\)/g)) entry.indexes.push(parseCols(pk[1]));
      for (const uq of body.matchAll(/UNIQUE\s*\(([^)]+)\)/g)) entry.indexes.push(parseCols(uq[1]));
      for (const fk of body.matchAll(/FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+"([^"]+)"/g)) {
        entry.fks.push({ mod: mod.name, cols: parseCols(fk[1]), ref: fk[2] });
      }
      for (const cn of body.matchAll(/CONSTRAINT\s+"([^"]+)"/g)) {
        if (Buffer.byteLength(cn[1], "utf8") > 63) over63.push(`${mod.name}:constraint:${cn[1]}`);
      }
      globalTables.set(tableName, entry);
    }
    for (const idx of sql.matchAll(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF NOT EXISTS\s+)?"([^"]+)"\s+ON\s+"([^"]+)"(?:\s+USING\s+\w+)?\s*\(([^)]+)\)/g)) {
      if (Buffer.byteLength(idx[1], "utf8") > 63) over63.push(`${mod.name}:index:${idx[1]}`);
      deferredAlters.push({ type: "idx", table: idx[2], cols: parseCols(idx[3]) });
    }
    for (const alterFk of sql.matchAll(/ALTER TABLE\s+"([^"]+)"\s+ADD CONSTRAINT\s+"([^"]+)"\s+FOREIGN KEY\s*\(([^)]+)\)\s*REFERENCES\s+"([^"]+)"/g)) {
      if (Buffer.byteLength(alterFk[2], "utf8") > 63) over63.push(`${mod.name}:fk:${alterFk[2]}`);
      deferredAlters.push({ type: "fk", mod: mod.name, table: alterFk[1], cols: parseCols(alterFk[3]), ref: alterFk[4] });
    }
    for (const alterCon of sql.matchAll(/ALTER TABLE\s+"[^"]+"\s+ADD CONSTRAINT\s+"([^"]+)"/g)) {
      if (Buffer.byteLength(alterCon[1], "utf8") > 63) over63.push(`${mod.name}:alterCon:${alterCon[1]}`);
    }
    for (const ty of sql.matchAll(/CREATE TYPE\s+"([^"]+)"/g)) {
      if (Buffer.byteLength(ty[1], "utf8") > 63) over63.push(`${mod.name}:type:${ty[1]}`);
    }

    assert.equal(modTableCount, mod.expectedTables, `${mod.name} 表数应为 ${mod.expectedTables}，实际 ${modTableCount}`);
    totalTables += modTableCount;

    const uncommented = sql.replace(/--.*$/gm, "");
    if (/\bpublic\."/i.test(uncommented)) publicDotHits.push(mod.name);
  }

  for (const op of deferredAlters) {
    const entry = globalTables.get(op.table);
    assert.ok(entry, `未找到 ALTER/INDEX 目标表: ${op.table}`);
    if (op.type === "idx") entry.indexes.push(op.cols);
    else entry.fks.push({ mod: op.mod, cols: op.cols, ref: op.ref });
  }

  for (const [tableName, info] of globalTables) {
    for (const fk of info.fks) {
      totalFks++;
      const covered = info.indexes.some(ix => fk.cols.every((c, i) => ix[i] === c));
      if (!covered) missingFkIdx.push(`${fk.mod}:${tableName}(${fk.cols.join(",")})->${fk.ref}`);
    }
  }

  assert.equal(totalTables, 771);
  assert.equal(totalFks, 1249);
  assert.deepEqual(over63, []);
  assert.deepEqual(missingFkIdx, []);
  assert.deepEqual(publicDotHits, []);
});

test("§7.2.1 精确跨库物理外键台账：四大独立 Core 为 0，L1 双边桥接与平台零反向外键严丝合缝", () => {
  const byName = Object.fromEntries(MODULES.map(m => [m.name, readModuleSql(m)]));
  const tableSet = sql => new Set([...sql.matchAll(/CREATE TABLE\s+"([^"]+)"/g)].map(m => m[1]));
  const refList = sql => [...sql.matchAll(/REFERENCES\s+"([^"]+)"/g)].map(m => m[1]);

  const platTables = tableSet(byName["platform"]);
  const aiPubTables = tableSet(byName["ai-native-public"]);
  const rentalTables = tableSet(byName["rental-core"]);

  // 1. 平台零反向外键
  for (const ref of refList(byName["platform"])) {
    assert.ok(platTables.has(ref), `平台迁移不得建立反向外键指向非平台表: ${ref}`);
  }

  // 2. 四大独立 Core：0 跨平台/跨 Core 物理外键
  for (const coreName of ["crm-core", "multimodal-core", "example-tickets", "example-records"]) {
    const own = tableSet(byName[coreName]);
    const cross = refList(byName[coreName]).filter(ref => !own.has(ref));
    assert.deepEqual(cross, [], `${coreName} 存在跨界物理外键: ${cross.join(", ")}`);
  }

  // 3. v1.4 L1 专属双边桥接精确计数（防止未经评审新增任何跨库外键）
  const rentalPlatFks = refList(byName["rental-core"]).filter(ref => platTables.has(ref));
  assert.equal(rentalPlatFks.length, 107, `rental-core 平台外键应严格保持 107 条，实际 ${rentalPlatFks.length}`);

  const extOwn = tableSet(byName["rental-ai-ext"]);
  const extRefs = refList(byName["rental-ai-ext"]);
  assert.equal(extRefs.filter(r => extOwn.has(r)).length, 4);
  assert.equal(extRefs.filter(r => platTables.has(r)).length, 1);
  assert.equal(extRefs.filter(r => aiPubTables.has(r)).length, 9);
  assert.equal(extRefs.filter(r => rentalTables.has(r)).length, 16);

  const legOwn = tableSet(byName["rental-legacy-ai"]);
  const legRefs = refList(byName["rental-legacy-ai"]);
  assert.equal(legRefs.filter(r => legOwn.has(r)).length, 107);
  assert.equal(legRefs.filter(r => platTables.has(r)).length, 5);
  assert.equal(legRefs.filter(r => rentalTables.has(r)).length, 16);
});

test("§7.2.6 PgBouncer 事务池友好与反 2PC 门禁 + PG 17 SQL 缺陷反回归", () => {
  const srcFiles = [
    ...walk(path.join(ROOT, "apps"), f => /\.(?:ts|mts)$/.test(f)),
    ...walk(path.join(ROOT, "packages"), f => /\.(?:ts|mts)$/.test(f))
  ];
  const violations = [];
  for (const file of srcFiles) {
    const rel = path.relative(ROOT, file);
    const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
    lines.forEach((line, idx) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      if (/\bpg_(?:try_)?advisory_(?:un)?lock\s*\(/i.test(line)) violations.push(`[SESSION_LOCK] ${rel}:${idx + 1}`);
      if (/\bPREPARE\s+TRANSACTION\b/i.test(line)) violations.push(`[XA_2PC] ${rel}:${idx + 1}`);
      if (/\bCREATE\s+(?:TEMP|TEMPORARY)\s+TABLE\b/i.test(line)) violations.push(`[TEMP_TABLE] ${rel}:${idx + 1}`);
      if (/\bLOCK\s+IN\s+SHARE\s+MODE\b/i.test(line)) violations.push(`[MYSQL_LOCK_IN_SHARE] ${rel}:${idx + 1}`);
      if (/CAST\s*\([^)]+\s+AS\s+CHAR\s*\)/i.test(line)) violations.push(`[PG_AS_CHAR_TRUNC] ${rel}:${idx + 1}`);
      if (/jsonb_typeof\s*\([^)]+\)\s*(?:=|!=|<>|IN)\s*\(?\s*'(?:STRING|BOOLEAN|ARRAY|NULL|INTEGER|OBJECT|NUMBER)'/.test(line)) {
        violations.push(`[PG_JSONB_TYPEOF_CASE] ${rel}:${idx + 1}`);
      }
      if (/\bSET\s+(?:LOCAL\s+)?search_path\b/i.test(line) && !rel.includes("postgres-structure") && !rel.includes("installation")) {
        violations.push(`[RUNTIME_SEARCH_PATH] ${rel}:${idx + 1}`);
      }
    });
  }
  assert.deepEqual(violations, [], `检测到 PgBouncer/PG17 反模式:\n${violations.join("\n")}`);

  // 所有迁移 SQL 也禁止 CAST(... AS CHAR)
  const sqlViolations = [];
  for (const mod of MODULES) {
    const sql = readModuleSql(mod);
    if (/CAST\s*\([^)]+\s+AS\s+CHAR\s*\)/i.test(sql)) sqlViolations.push(`${mod.name}: CAST(... AS CHAR)`);
  }
  assert.deepEqual(sqlViolations, []);
});

test("§3.6 非豁免零 MySQL 门禁与全量 scripts/config 语法零错误", () => {
  const envExample = fs.readFileSync(path.join(ROOT, ".env.example"), "utf8");
  assert.equal(/mysql|mariadb|3306/i.test(envExample), false, ".env.example 不得包含 mysql/mariadb/3306");

  const composeFiles = fs.readdirSync(ROOT).filter(f => /^docker-compose.*\.ya?ml$/i.test(f));
  for (const f of composeFiles) {
    const content = fs.readFileSync(path.join(ROOT, f), "utf8");
    assert.equal(/mysql|mariadb|3306/i.test(content), false, `${f} 不得包含 mysql/mariadb/3306`);
  }

  const prismaFiles = [
    ...walk(path.join(ROOT, "apps"), f => f.endsWith(".prisma")),
    ...walk(path.join(ROOT, "packages"), f => f.endsWith(".prisma"))
  ];
  assert.ok(prismaFiles.length >= 6);
  for (const pf of prismaFiles) {
    const content = fs.readFileSync(pf, "utf8");
    assert.equal(/provider\s*=\s*"mysql"/i.test(content), false, `${path.relative(ROOT, pf)} 仍含 provider = "mysql"`);
  }

  const jsFiles = [
    ...walk(path.join(ROOT, "config"), f => /\.(?:cjs|js|mjs)$/.test(f)),
    ...walk(path.join(ROOT, "scripts"), f => /\.(?:cjs|js|mjs)$/.test(f))
  ];
  assert.ok(jsFiles.length >= 50);
  for (const jf of jsFiles) {
    execFileSync(process.execPath, ["--check", jf], { stdio: "pipe" });
  }
});
