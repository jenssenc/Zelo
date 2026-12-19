const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

/**
 * OPS-01C 专项：克隆库升级与回滚演练的契约。
 *
 * 行为层断言恢复内核与克隆库命名（无需真库）；源码层断言那几条一旦被破坏
 * 就会造成事故的性质：源库只读、回滚靠重建而不是 down migration、
 * 不停别人的服务、只删本次创建且形态正确的资源。
 */

const ROOT = path.resolve(__dirname, "..");
const env = require(path.join(ROOT, "scripts/ops/dedicated-env.cjs"));
const core = require(path.join(ROOT, "scripts/ops/restore-core.cjs"));
const { OpsTargetError } = env;

const ok = (m) => console.log(`  ✓ ${m}`);
const rejects = (fn, pattern, label) => {
  assert.throws(fn, (error) => {
    assert.ok(error instanceof OpsTargetError, `${label}：应抛 OpsTargetError，实际 ${error?.name}`);
    assert.match(error.message, pattern, `${label}：实际「${error.message}」`);
    return true;
  }, label);
};

const SOURCE = "rental_os_claude";
const STAMP = new Date("2026-08-30T01:02:03.000Z");

function verifyPostgresRuntime() {
  const vm = require("node:vm"), { createRequire } = require("node:module");
  const runtimeFile = path.join(ROOT, "scripts/ops/runtime.cjs");
  const runtimeSource = fs.readFileSync(runtimeFile, "utf8"), runtimeRequire = createRequire(runtimeFile);
  const app = { host: "127.0.0.1", port: 5432, user: "app_user", password: "synthetic-p@ss:/?#%", database: SOURCE };
  function load(configuration = {}, behavior = {}) {
    const calls = [], module = { exports: {} };
    const spawnSync = (command, args, options) => {
      calls.push({ command, args, options });
      const binary = command === "docker" ? args[args.indexOf("PGPASSWORD") + 2] : path.basename(command);
      if (args.includes("--version")) return { status: 0, stdout: `${binary} (PostgreSQL) ${behavior.clients?.[binary] ?? "17.12"}\n` };
      if (options.input === "SHOW server_version_num;\n") return { status: 0, stdout: `${behavior.server ?? "170012"}\n` };
      if (options.input === "SELECT current_schema();\n") return { status: 0, stdout: (behavior.schema ?? "public") + "\n" };
      if (behavior.failure) return { status: 3, stderr: `25P02 transaction aborted ${app.password}` };
      return { status: 0, stdout: binary === "pg_dump" ? Buffer.from("synthetic-dump") : "1\n" };
    };
    const context = vm.createContext({ module, exports: module.exports, __dirname: path.dirname(runtimeFile),
      process: { env: { ...configuration }, platform: "darwin", execPath: process.execPath,
        exit: () => assert.fail("纯测试不得退出调用方") }, Buffer, TextDecoder, console,
      require: name => name === "node:child_process" ? { spawnSync } : name === "../../config/environment.cjs"
        ? { loadProjectEnvironment: () => assert.fail("纯测试不得加载默认环境"), readEnvironmentFile: () => assert.fail("纯测试不得读取环境文件") }
        : runtimeRequire(name) });
    new vm.Script(runtimeSource, { filename: runtimeFile }).runInContext(context);
    assert.equal(calls.length, 0, "导入 runtime 不读环境或启动子进程");
    return { runtime: module.exports, calls };
  }
  const { runtime, calls } = load();
  assert.equal(runtime.sql(app, "SELECT 1", { database: "rental_os_claude_upgrade_20260830010203" }), "1");
  assert.equal(calls.length, 3, "SQL 只在客户端、服务端主版本通过后执行一次");
  for (const call of calls) {
    assert.equal(call.command, "docker");
    assert.equal(call.options.env.PGPASSWORD, app.password);
    assert.equal(call.args.includes(app.password), false, "口令不得进入 argv");
    assert.equal(call.args.some(value => value.includes(encodeURIComponent(app.password))), false, "编码后口令也不得进入 argv");
    assert.deepEqual(Array.from(call.args.slice(0, 6)), ["exec", "-i", "-e", "PGPASSWORD", "rental-os-postgres", "psql"]);
  }
  const execution = calls.at(-1);
  assert.equal(execution.args[execution.args.indexOf("--port") + 1], "5432");
  assert.equal(execution.args[execution.args.indexOf("--dbname") + 1], "rental_os_claude_upgrade_20260830010203");
  for (const flag of ["--no-psqlrc", "--set=ON_ERROR_STOP=1", "--set=ON_ERROR_ROLLBACK=off", "--no-align", "--tuples-only"]) assert.ok(execution.args.includes(flag));
  assert.equal(execution.options.input, "SELECT 1\n");
  const backup = fs.readFileSync(path.join(ROOT, "scripts/ops/backup.cjs"), "utf8");
  const flags = ["--format=plain", "--no-owner", "--no-privileges", "--quote-all-identifiers", "--inserts"];
  for (const flag of flags) assert.ok(backup.includes(JSON.stringify(flag)), "原 dump 必须使用 " + flag);
  assert.equal(backup.includes('"--create"'), false, "plain dump 不得携带建库动作");
  assert.match(backup, /assertPostgresDump\(body\)/u, "备份不能只凭退出码接受缺失结束标记的产物");
  const dumpRun = runtime.runPostgres("pg_dump", app, flags, { capture: true });
  assert.ok(Buffer.isBuffer(dumpRun.stdout));
  assert.equal(calls.at(-1).options.encoding, "buffer");
  assert.equal(calls.at(-1).args.includes(app.password), false);
  assert.equal(calls.at(-1).options.env.PGPASSWORD, app.password);
  assert.equal(calls.at(-1).args[5], "pg_dump");
  const beforeInvalid = calls.length;
  rejects(() => runtime.runPostgres("other-client", app, []), /psql \/ pg_dump/u, "非受管客户端");
  rejects(() => runtime.runPostgres("psql", app, ["--dbname=other"]), /覆盖数据库端点或凭据/u, "覆盖库名");
  assert.equal(calls.length, beforeInvalid, "非法客户端或改连参数须在任何子进程前拒绝");
  for (const mismatch of [{ clients: { psql: "16.12" } }, { clients: { pg_dump: "18.1" } }, { server: "160012" }, { server: "" }]) {
    const h = load({}, mismatch);
    rejects(() => h.runtime.runPostgres("pg_dump", app, ["--format=plain"]), /必须为 PostgreSQL 17/u, "客户端/服务端主版本不符");
    assert.equal(h.calls.some(call => call.args.includes("--format=plain")), false, "主版本不符不得执行 dump");
  }
  const failed = load({}, { failure: true });
  assert.throws(() => failed.runtime.sql(app, "SELECT 1"), error => {
    assert.match(error.message, /25P02/u); assert.equal(error.message.includes(app.password), false); return true;
  }, "事务错误必须失败并脱敏");
  assert.equal(failed.calls.filter(call => call.options.input === "SELECT 1\n").length, 1, "事务失败不重发原 SQL");
  const local = load({ POSTGRES_BIN_DIR: "/Applications/Postgres.app/Contents/Versions/17/bin", POSTGRES_HOST_PORT: "55432" });
  local.runtime.sql({ ...app, port: 55432 }, "SELECT 1");
  assert.equal(local.calls.at(-1).command, "/Applications/Postgres.app/Contents/Versions/17/bin/psql");
  assert.equal(local.calls.at(-1).args[local.calls.at(-1).args.indexOf("--port") + 1], "55432");
  assert.equal(local.calls.at(-1).options.env.PGPASSWORD, app.password);
  rejects(() => load({ POSTGRES_BIN_DIR: "relative/bin" }).runtime.sql(app, "SELECT 1"), /绝对目录/u, "相对客户端目录");
  assert.equal(runtime.assertContainerEndpoint(app), app);
  runtime.assertContainerEndpoint({ ...app, host: "postgres" });
  runtime.assertContainerEndpoint({ ...app, port: 55432 }, { POSTGRES_HOST_PORT: "55432" });
  for (const [target, configuration] of [[{ ...app, host: "remote.example" }, {}], [app, { POSTGRES_BIND_HOST: "0.0.0.0" }],
    [app, { POSTGRES_HOST_PORT: "5432invalid" }], [{ ...app, port: 55432 }, {}]]) {
    rejects(() => runtime.assertContainerEndpoint(target, configuration), /回环|整数|端点/u, "错误或公开端点");
  }
  const adminConfig = { OPS_ADMIN_USER: "admin_user", OPS_ADMIN_PASSWORD: "synthetic-admin-password" };
  assert.equal(runtime.requireAdminTarget(app, undefined, adminConfig).user, "admin_user");
  for (const config of [{}, { POSTGRES_PASSWORD: "synthetic-init-password" }, { ...adminConfig, OPS_ADMIN_USER: app.user }]) {
    rejects(() => runtime.requireAdminTarget(app, undefined, config), /独立管理凭据/u, "缺少独立管理凭据");
  }
  assert.equal(runtime.quoteSqlIdentifier('svc"role'), '"svc""role"');
  rejects(() => runtime.quoteSqlIdentifier("bad\nrole"), /控制字符/u, "角色名控制字符");
  const grant = load(), admin = { ...app, user: "admin_user", password: "synthetic-admin-password" };
  const clone = env.buildCloneDatabaseName(SOURCE, "upgrade", STAMP);
  grant.runtime.isolateClone(admin, clone);
  grant.runtime.grantCloneAccess(admin, clone, app.user);
  grant.runtime.revokeCloneAccess(admin, clone, app.user);
  const statements = grant.calls.map(call => call.options.input).filter(input => input && input !== "SHOW server_version_num;\n");
  assert.ok(statements.some(value => /REVOKE ALL PRIVILEGES ON DATABASE .* FROM PUBLIC/u.test(value)), "新库须关闭 PUBLIC 连接");
  assert.ok(statements.some(value => /GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES/u.test(value)), "应用只取得必要数据权限");
  assert.ok(statements.some(value => /GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES/u.test(value)), "序列权限必须独立授予");
  assert.ok(statements.some(value => /REVOKE ALL PRIVILEGES ON ALL SEQUENCES/u.test(value)), "保留库也须回收序列权限");
  assert.ok(statements.findIndex(value => /FROM PUBLIC/u.test(value)) < statements.findIndex(value => /ALLOW_CONNECTIONS true/u.test(value)), "先撤销 PUBLIC 才开放管理连接");
  assert.equal(statements.some(value => /GRANT ALL PRIVILEGES/u.test(value)), false, "应用不取得 DDL 权限");
  rejects(() => grant.runtime.grantCloneAccess(admin, SOURCE, app.user), /独占的专用克隆库/u, "禁止授予源库克隆权限");
  ok("PG 运行时：纯配置、分库连接、环境口令、17 主版本、事务失败、独立管理凭据与分层授权均已核对");
}

void (() => {
  // ============ 1. 克隆库命名：种类 + 时间戳，且必须是新库 ============
  const upgrade = env.buildCloneDatabaseName(SOURCE, "upgrade", STAMP);
  const rollback = env.buildCloneDatabaseName(SOURCE, "rollback", STAMP);
  assert.equal(upgrade, "rental_os_claude_upgrade_20260830010203");
  assert.equal(rollback, "rental_os_claude_rollback_20260830010203");
  assert.notEqual(upgrade, rollback, "升级库与回滚库必须是两个不同的库——回滚不是把升级库改回去");
  assert.notEqual(upgrade, SOURCE, "克隆库不得与源库同名");
  for (const name of [upgrade, rollback]) {
    assert.ok(env.isOwnedCloneDatabase(name), `${name} 应被识别为本工具创建的克隆库`);
    assert.ok(name.length <= 63, "库名不得超过 PostgreSQL 上限");
  }
  rejects(() => env.buildCloneDatabaseName(SOURCE, "prod"), /未知的克隆库种类/u, "非法种类");
  rejects(() => env.buildCloneDatabaseName("store_rental", "upgrade"), /共享或系统库/u, "为共享库生成克隆库");
  rejects(() => env.buildCloneDatabaseName("store_rental_prod_claude", "upgrade"), /生产\/共享环境标记/u, "源库带生产标记");
  // `legacy` 用于把历史备份恢复成一个**落后于当前 schema** 的专用源库，
  // 否则 migrate deploy 只会新增 0 条，升级路径其实没被演练到。
  const legacy = env.buildCloneDatabaseName("rental_os_claude", "legacy", STAMP);
  assert.equal(legacy, "rental_os_claude_legacy_20260830010203");
  assert.ok(env.isOwnedCloneDatabase(legacy), "legacy 源库也必须可被识别为本工具创建");
  ok("克隆库命名：种类（含 legacy）与时间戳齐备、升级与回滚分库、共享/生产源库被拒");

  // ============ 1-B. 名字超长时截断基底但**不得**弄坏时间戳 ============
  // 实测踩过：`..._legacy_<14位>` 再套 `_rollback_<14位>` 共 65 字符，
  // 旧实现直接砍末位，得到 `..._2026083007582` 这种看起来像坏数据的名字，
  // 且两个仅末位不同的基底会撞成同名。
  const longBase = "rental_os_claude_legacy_20260830075826abc";
  assert.equal(longBase.length, 41, "夹具前提：基底 41 字符");
  const longRollback = env.buildCloneDatabaseName(longBase, "rollback", STAMP);
  assert.ok(longRollback.length <= 63, `生成名不得超过 63，实际 ${longRollback.length}`);
  assert.ok(longRollback.endsWith("_rollback_20260830010203"), "种类与完整时间戳必须原样保留");
  assert.equal(
    /_2026083007582_/u.test(longRollback),
    false,
    "不得出现被砍掉末位的残缺时间戳"
  );
  assert.match(longRollback, /_[0-9a-f]{4}_rollback_/u, "截断时必须补基底摘要，保持可追溯");
  // 仅末位不同的两个基底不能撞成同名。
  const sibling = env.buildCloneDatabaseName("rental_os_claude_legacy_20260830075827abc", "rollback", STAMP);
  assert.notEqual(longRollback, sibling, "仅末位不同的基底必须得到不同的克隆库名");
  assert.ok(env.isOwnedCloneDatabase(longRollback), "截断后的名字仍须被识别为本工具创建");
  ok("超长名：截断基底并补摘要，时间戳完整、不同基底不撞名");

  assert.equal(env.quoteSqlString("rental_os_claude"), "E'rental_os_claude'");
  assert.equal(env.quoteSqlString("svc' OR 1=1 --"), "E'svc'' OR 1=1 --'", "账号名必须安全编码后再进入 GRANT/REVOKE");
  assert.equal(env.quoteSqlString("svc\\role"), "E'svc\\\\role'", "PG E 字符串中的反斜线须双写");
  rejects(() => env.quoteSqlString("bad\nuser"), /控制字符/u, "账号名控制字符");
  ok("SQL 字符串：账号名不能改变 GRANT/REVOKE 语句结构");

  const specialUrl = env.buildDatabaseUrl(
    "postgresql://old:old@127.0.0.1:5432/rental_os_claude",
    { user: "svc.user", password: "p@ss:/?#%", database: upgrade }
  );
  const parsedSpecialUrl = new URL(specialUrl);
  assert.equal(decodeURIComponent(parsedSpecialUrl.username), "svc.user");
  assert.equal(decodeURIComponent(parsedSpecialUrl.password), "p@ss:/?#%", "特殊字符口令不得被二次编码");
  assert.equal(parsedSpecialUrl.pathname, `/${upgrade}`);
  ok("克隆库连接串：账号与特殊字符口令只编码一次，并准确切换库名");

  // ============ 2. 只有本工具形态的克隆库才允许被自动删除 ============
  for (const name of [
    SOURCE,                                        // 源库
    "rental_os",                                   // 共享库
    "rental_os_claude_upgrade",                    // 缺时间戳
    "rental_os_claude_upgrade_2026",               // 时间戳位数不足
    "rental_os_prod_upgrade_20260830010203",       // 生产标记
    "app_upgrade_20260830010203"                   // 无专用标记
  ]) {
    assert.equal(env.isOwnedCloneDatabase(name), false, `${name} 不应被判为可自动删除`);
  }
  ok("清理判定：源库、共享库、生产标记与形态不符的库都不可自动删除");

  // ============ 3. 原生 PG 备份：保持原字节，拒绝切库/源限定/危险元命令 ============
  const nativeDump = (statements, key = "TestKey17") => [
    "-- PostgreSQL database dump", "-- Dumped from database version 17.12", "-- Dumped by pg_dump version 17.12",
    `\\restrict ${key}`, "SET statement_timeout = 0;", "SET client_encoding = 'UTF8';",
    "SET standard_conforming_strings = on;", "SELECT pg_catalog.set_config('search_path', '', false);",
    ...statements, "-- PostgreSQL database dump complete", `\\unrestrict ${key}`, ""
  ].join("\n");
  const businessText = `literal ${SOURCE}."Tenant"; \\connect ${SOURCE}; CREATE DATABASE example;`;
  const dump = nativeDump([
    'CREATE TABLE "Tenant" ("id" text NOT NULL, "detail" text);',
    `INSERT INTO "Tenant" VALUES ('t1', '${businessText}');`,
    `INSERT INTO "Tenant" VALUES ('t2', $body$${businessText}$body$);`,
    `-- source database ${SOURCE} remains a comment`,
    `/* nested /* ${SOURCE}."Tenant" */ comment */`
  ]);
  assert.equal(core.assertPostgresDump(Buffer.from(dump)), dump);
  assert.equal(core.rewriteBackupForTarget(dump, SOURCE, upgrade), dump, "业务字符串、美元引用、注释和原 dump 必须保持逐字节一致");
  assert.equal(/CREATE DATABASE/u.test(dump.split("\n")[0]), false);
  rejects(() => core.rewriteBackupForTarget(dump, SOURCE, SOURCE), /目标库与源库同名/u, "同名恢复目标");
  rejects(() => core.rewriteBackupForTarget(dump, SOURCE, ""), /需要同时给出源库与目标库名/u, "缺目标库名");
  rejects(() => core.rewriteBackupForTarget(dump, SOURCE, "a".repeat(64)), /63 字符/u, "超长恢复目标");
  for (const statement of [
    `CREATE DATABASE "${SOURCE}";`, `CREATE /* nested /* x */ y */ DATABASE "${upgrade}";`,
    `DROP DATABASE "${SOURCE}";`, `ALTER DATABASE "${upgrade}" SET search_path = public;`,
    `INSERT INTO "${SOURCE}"."Tenant" VALUES ('x');`,
    `INSERT INTO "${SOURCE}" . "Tenant" VALUES ('x');`,
    `INSERT INTO ${SOURCE}."Tenant" VALUES ('x');`,
    `INSERT INTO "${SOURCE}"."Tenant" VALUES ('x');`,
    `SELECT pg_catalog.setval('"${SOURCE}"."seq"', 1, false);`,
    `SELECT '"${SOURCE}"."Tenant"'::regclass;`,
    `SELECT '  "${SOURCE}"."Tenant"'::regclass;`,
    `SELECT U&'\\0072ental_os_claude.Tenant'::regclass;`,
    "SELECT dblink_connect('untrusted-connection');", "DO $$BEGIN EXECUTE 'SELECT 1'; END$$;",
    "CREATE FUNCTION hidden() RETURNS void AS $$SELECT 1;$$ LANGUAGE sql;",
    "PREPARE statement AS SELECT 1;", "EXECUTE statement;", "BEGIN;", "COMMIT;", "ROLLBACK;",
    "SET standard_conforming_strings = off;", "SET ROLE admin;",
    `SELECT pg_catalog.set_config('search_path', '${SOURCE}', false);`,
    "COPY \"Tenant\" FROM PROGRAM 'external-command';", "COPY \"Tenant\" FROM '/external-file';"
  ]) rejects(() => core.rewriteBackupForTarget(nativeDump([statement]), SOURCE, upgrade), /可执行语句/u, "危险 SQL：" + statement);
  for (const command of ["\\connect other", "\\c other", "\\! external-command", "\\i external.sql", "\\ir external.sql",
    "\\copy t FROM external", "\\gexec", "\\set ON_ERROR_STOP off", "\\o external", "\\q", "SELECT 1 \\gexec"]) {
    rejects(() => core.rewriteBackupForTarget(nativeDump([command]), SOURCE, upgrade), /可执行语句/u, "危险 psql 元命令：" + command);
  }
  for (const malformed of [dump.replace("\\unrestrict TestKey17", "\\unrestrict WrongKey"),
    dump.replace("\\unrestrict TestKey17", ""), dump + "\\.\n", nativeDump(["INSERT INTO t VALUES ('unclosed);"]),
    nativeDump(["/* unclosed"]), nativeDump(["SELECT $body$unclosed;"])]) {
    rejects(() => core.rewriteBackupForTarget(malformed, SOURCE, upgrade), /可执行语句/u, "不完整原生脚本");
  }
  const copyDump = nativeDump(['COPY "Tenant" ("id", "detail") FROM stdin;',
    `t1\tliteral ${SOURCE}."Tenant"`, "\\connect stays-copy-data", "\\."]);
  assert.equal(core.rewriteBackupForTarget(copyDump, SOURCE, upgrade), copyDump, "COPY 数据只按原生结束符处理，不改业务字节");
  rejects(() => core.rewriteBackupForTarget(copyDump.replace("\\.\n", ""), SOURCE, upgrade), /可执行语句/u, "缺 COPY 结束符");
  for (const invalid of ["", dump.replace("-- PostgreSQL database dump complete", "-- truncated"),
    dump + "SELECT 1;\n",
    dump.replace("from database version 17.12", "from database version 16.12"), dump.replace("pg_dump version 17.12", "pg_dump version 18.1")]) {
    rejects(() => core.assertPostgresDump(invalid), /PostgreSQL 17 原生头尾/u, "空/截断/主版本不符备份");
  }
  ok("原生 PG 恢复：保留业务原字节，拒绝建删库、源限定、事务控制、动态 SQL 和危险 psql 元命令");

  // ============ 4. 克隆库校验：不一致必须失败，空抽样也必须失败 ============
  const stub = counts => (statement, { database }) => {
    assert.ok([SOURCE, upgrade].includes(database), "每次采样必须明确连接源库或目标库");
    if (statement === "SELECT current_database()") return database;
    assert.equal(statement.includes(`"${database}".`), false, "PG 采样不得使用数据库限定名");
    if (/information_schema\.tables/u.test(statement)) {
      const table = statement.match(/table_name = '([^']+)'/u)?.[1];
      return String(table ? counts.tablesPresent?.[database]?.includes(table) ? 1 : 0 : counts.tableCount[database]);
    }
    if (/_prisma_migrations" WHERE "finished_at"/u.test(statement)) return String(counts.migrations[database]);
    assert.match(statement, /SELECT COUNT\(\*\) FROM "[A-Za-z0-9_]+"/u);
    return String(counts.rows[database]);
  };
  const healthy = {
    tableCount: { [SOURCE]: 132, [upgrade]: 132 },
    migrations: { [SOURCE]: 68, [upgrade]: 68 },
    tablesPresent: { [SOURCE]: core.SAMPLE_TABLES, [upgrade]: core.SAMPLE_TABLES },
    rows: { [SOURCE]: 127, [upgrade]: 127 }
  };
  const verified = core.verifyClone(stub(healthy), SOURCE, upgrade);
  assert.equal(verified.targetTables, 132);
  assert.equal(verified.targetMigrations, 68);
  assert.deepEqual(verified.sampled, core.SAMPLE_TABLES.map(table => `${table}=127`));

  rejects(
    () => core.verifyClone(stub({ ...healthy, tableCount: { [SOURCE]: 132, [upgrade]: 0 } }), SOURCE, upgrade),
    /没有任何表/u,
    "克隆库没有表"
  );
  rejects(
    () => core.verifyClone(stub({ ...healthy, tableCount: { [SOURCE]: 132, [upgrade]: 131 } }), SOURCE, upgrade),
    /表数量不一致/u,
    "表数量不一致"
  );
  rejects(
    () => core.verifyClone(stub({ ...healthy, migrations: { [SOURCE]: 68, [upgrade]: 67 } }), SOURCE, upgrade),
    /迁移记录不一致/u,
    "迁移条数不一致"
  );
  rejects(
    () => core.verifyClone(stub({ ...healthy, rows: { [SOURCE]: 127, [upgrade]: 126 } }), SOURCE, upgrade),
    /行数不一致/u,
    "抽样行数不一致"
  );
  // 抽样一张都没比上：空抽样下的「行数一致」是空话，必须失败。
  rejects(
    () => core.verifyClone(stub({ ...healthy, tablesPresent: { [SOURCE]: [], [upgrade]: [] } }), SOURCE, upgrade),
    /抽样表在克隆库中全部不存在/u,
    "抽样表全缺"
  );
  // 升级演练会**故意**让克隆库比源库多出迁移，此时相等才是异常，因此可关掉该比对。
  const afterDeploy = core.verifyClone(
    stub({ ...healthy, migrations: { [SOURCE]: 68, [upgrade]: 72 } }),
    SOURCE,
    upgrade,
    { expectSameMigrations: false }
  );
  assert.equal(afterDeploy.targetMigrations, 72, "关掉迁移比对后仍应如实返回克隆库迁移条数");

  // 关键回归：升级后 `_prisma_migrations` 的**行数**必然增长。
  // 旧实现把它留在抽样清单里，导致一次真实成功的升级（新增 11 条迁移）
  // 被判成「表 _prisma_migrations 行数不一致」而失败——实测踩过。
  const postDeploy = {
    tableCount: { [SOURCE]: 118, [upgrade]: 132 },
    migrations: { [SOURCE]: 60, [upgrade]: 71 },
    tablesPresent: { [SOURCE]: core.SAMPLE_TABLES, [upgrade]: core.SAMPLE_TABLES },
    rows: { [SOURCE]: 6, [upgrade]: 6 }
  };
  const migrationRowStub = (statement, options) => {
    if (/FROM "_prisma_migrations"$/u.test(statement)) return String(options.database === upgrade ? 73 : 62);
    return stub(postDeploy)(statement, options);
  };
  rejects(
    () => core.verifyClone(migrationRowStub, SOURCE, upgrade, { expectSameMigrations: false }),
    /_prisma_migrations 行数不一致/u,
    "默认抽样把迁移账本算进行数比对（旧行为，必须仍能复现）"
  );
  const businessOnly = core.verifyClone(migrationRowStub, SOURCE, upgrade, {
    expectSameMigrations: false,
    sampleTables: core.BUSINESS_SAMPLE_TABLES
  });
  assert.deepEqual(businessOnly.sampled, core.BUSINESS_SAMPLE_TABLES.map(table => `${table}=6`), "只比业务表时，成功的升级必须通过");
  assert.equal(
    core.BUSINESS_SAMPLE_TABLES.includes("_prisma_migrations"),
    false,
    "业务抽样清单不得含迁移账本——它在升级后必然增长"
  );
  ok("克隆库校验：表数/迁移/行数不一致与空抽样均失败；升级后只比业务表，迁移账本增长不算失败");

  rejects(() => core.verifyClone(stub({ ...healthy, tablesPresent: { [SOURCE]: core.SAMPLE_TABLES, [upgrade]: ["Tenant"] } }), SOURCE, upgrade),
    /在克隆库中缺失/u, "源库有样本而目标缺失时不能跳过");
  for (const value of ["", "NaN", undefined, false, "9007199254740992", "1\n0"]) {
    rejects(() => core.verifyClone((statement, { database }) => statement === "SELECT current_database()" ? database : value, SOURCE, upgrade), /有效计数/u, "无效采样计数必须失败");
  }
  rejects(() => core.verifyClone((statement, options) => stub(healthy)(statement, { database: SOURCE }), SOURCE, upgrade),
    /采样连接库不符/u, "忽略目标库参数的旧回调不得把源库结果当作克隆库");
  const barrier = require(path.join(ROOT, "scripts/ops/ai-retention.cjs")).assertRestoreAiBarrier;
  assert.deepEqual(barrier((statement, { database }) => statement === "SELECT current_database()" ? database : "0", upgrade), { state: "no_ai_task_tables" });
  assert.throws(() => barrier(() => SOURCE, upgrade), /AI_RETENTION_EVIDENCE_REQUIRED/u, "隐私检查也必须绑定实际恢复库");
  const transactionError = new OpsTargetError("25P02 transaction aborted");
  assert.throws(() => core.verifyClone(() => { throw transactionError; }, SOURCE, upgrade), error => error === transactionError,
    "事务查询错误必须原样失败，不能转换成零或成功");

  // ============ 5. 源码契约：源库只读、回滚靠重建、不动别人的服务 ============
  const drill = fs.readFileSync(path.join(ROOT, "scripts/ops/upgrade-drill.cjs"), "utf8");
  // 所有 DDL/DML 都只能落在克隆库上。出现对 target.database 的写入即为越界。
  for (const forbidden of [
    "DROP DATABASE ${quoteSqlIdentifier(target.database)}",
    "CREATE DATABASE ${quoteSqlIdentifier(target.database)}",
    "migrate reset",
    "db push"
  ]) {
    assert.equal(drill.includes(forbidden), false, `演练不得对源库或 schema 做破坏性操作：命中 ${forbidden}`);
  }
  assert.equal(
    /DROP DATABASE[^\n]*target\.database/u.test(drill),
    false,
    "演练绝不允许删除源库"
  );
  // migrate deploy 的目标必须是克隆库连接串，不能是源库连接串。
  assert.match(drill, /DATABASE_URL: adminUrl/u, "migrate deploy 必须指向克隆库（管理凭据）");
  assert.match(drill, /runPackageCommand\("npx", \["prisma", "migrate", "deploy"\]/u,
    "迁移命令必须使用跨平台 npm CLI 调用，不得在 Windows 直接 spawn npx.cmd");
  assert.match(drill, /buildDatabaseUrl\([\s\S]{0,120}database: upgradeDb/u, "克隆库连接串必须由共用 helper 安全改库名");
  assert.match(drill, /DATABASE_CONNECT_ON_START: "true"/u, "临时 API 必须在启动阶段强制连接克隆库");
  assert.match(drill, /sql\(target, "SELECT 1", \{ database: upgradeDb \}\)/u,
    "健康检查前必须用应用账号直连克隆库，不能把进程存活当数据库健康");
  assert.match(drill, /verifiedAfterDeploy = verifyClone/u, "migrate deploy 后必须再次核对关键表和抽样数据");
  // 回滚必须是「从同一份备份恢复到另一个新库」，不得写 down migration。
  assert.match(drill, /buildCloneDatabaseName\(target\.database, "rollback", cloneStamp\)/u, "回滚必须落在本次标记的独立新库上");
  assert.match(drill, /不写 down migration/u, "回滚策略必须显式声明不写 down migration");
  for (const token of ["migrate resolve", "migrate dev"]) {
    assert.equal(drill.includes(token), false, `回滚不得改写迁移记录或走开发迁移：命中 ${token}`);
  }
  ok("源码契约：源库只读、迁移只作用于克隆库、回滚靠重建而非 down migration");

  // ============ 6. 不停别人的服务；只删本次创建且形态正确的资源 ============
  assert.match(drill, /assertPortFree\(DRILL_PORT\)/u, "起 API 前必须确认端口空闲");
  assert.match(drill, /不会停止任何正在运行的服务/u, "端口占用时必须失败而不是腾位置");
  for (const forbidden of ["docker restart", "docker stop", "taskkill", "pkill", "process.kill(0"]) {
    assert.equal(drill.includes(forbidden), false, `演练不得停止外部进程：命中 ${forbidden}`);
  }
  assert.match(drill, /if \(!isOwnedCloneDatabase\(db\)\) throw new OpsTargetError/u, "删库前必须校验克隆库形态");
  assert.match(drill, /for \(const db of created\)/u, "只允许删除本次 created 列表内的库");
  assert.match(drill, /revokeCloneAccess\(admin, db, target\.user\)/u, "成功、失败与保留分支均须回收本次应用授权");
  assert.match(drill, /if \(keep\)[\s\S]*REVOKE ALL PRIVILEGES ON DATABASE/u, "--keep 的人工清理指引也必须先给 REVOKE");
  assert.match(drill, /按设计\*\*保留\*\*供排查/u, "失败时必须保留克隆库并给出精确清理指引");
  assert.match(drill, /const remaining = created\.filter\(db => !dropped\.includes\(db\)\);\s*if \(remaining\.length\)[\s\S]*?\} else \{\s*console\.error\("  本次没有未清理的克隆库。"\)/u, "必须根据本次创建但未删除的剩余集判断无残留");
  assert.match(drill, /ALLOW_CONNECTIONS false/u, "新库创建时必须关闭连接，先隔离 PUBLIC");
  assert.match(drill, /createAttempted\.filter\(db => !created\.includes\(db\)\)/u, "创建未确认时按原库名核查，不能声称无残留");
  ok("资源边界：端口占用即失败、不停外部进程、只删本次创建且形态正确的库并先回收授权");

  // ============ 7. 报告必须写明演练对象与未覆盖边界 ============
  assert.match(drill, /sourceDatabase: \{ name: target\.database, mutated: false/u, "报告必须声明源库未被修改");
  assert.match(drill, /manualCutover/u, "报告必须输出人工切换步骤");
  assert.match(drill, /upgradeExercised: newlyApplied > 0/u, "报告必须如实标注本次是否真的应用了新迁移");
  assert.match(drill, /notCovered/u, "报告必须写明未覆盖边界");
  ok("报告：源库只读、人工切换步骤、是否真的演练了升级、未覆盖边界均写明");

  // ============ 8. 造历史源库脚本：只接受已验证备份，且不连原库 ============
  // 这一步是「真实升级演练」的前提：源库必须落后于当前 schema，
  // 否则 migrate deploy 新增 0 条，升级路径其实没被演练到。
  const seed = fs.readFileSync(path.join(ROOT, "scripts/ops/restore-source.cjs"), "utf8");
  assert.match(seed, /缺少 \.sha256 旁文件：只接受已验证的备份/u, "必须要求校验和旁文件");
  assert.match(seed, /备份校验和不匹配/u, "校验和不匹配必须失败");
  assert.match(seed, /quoteSqlIdentifier\(target\.user\)/u, "应用账号必须先编码再进入管理权限 SQL");
  assert.equal(seed.includes("TO '${target.user}'@'%'"), false, "应用账号不得直接拼入 GRANT");
  assert.match(seed, /buildCloneDatabaseName\(target\.database, "legacy"\)/u, "目标库必须走守卫化的 legacy 命名");
  assert.match(seed, /拒绝复用既有库/u, "必须是新库，不复用既有库");
  assert.match(seed, /rewriteBackupForTarget\(text, sourceName, legacyDb\)/u, "必须用共用内核改写并做残留检查");
  assert.match(seed, /目标库与备份原库同名，拒绝执行/u, "目标库与备份原库同名必须拒绝");
  assert.match(seed, /无法从备份头部识别原库名/u, "识别不出原库名时必须要求显式指定，不得猜测");
  // 备份原库可能是共享库；脚本只读文件、只连新建的专用库，绝不连原库。
  assert.match(seed, /备份原库未被连接，也未被修改/u, "必须声明未连接备份原库");
  for (const forbidden of ["\\connect store_rental", "database: sourceName", "requireTarget(sourceName"]) {
    assert.equal(seed.includes(forbidden), false, `不得连接备份原库：命中 ${forbidden}`);
  }
  ok("造历史源库：只接受已验证备份、目标必须是新专用库、不连备份原库");

  verifyPostgresRuntime();
  console.log("\nOPS-01C 升级与回滚演练专项：全部通过");
})();
