"use strict";
/** 原 Rental 专项共用的 PG17 克隆内核。只接受显式专用 DATABASE_URL，
 * 备份/恢复/原账采样/恢复隔离均委托原 Ops；原测试与权限仍由所属组合提供。
 * 临时资料只在本树任务目录，失败不重发原 SQL，finally 只删除自己创建的克隆。 */
const fs = require("node:fs"), path = require("node:path");
const { createHash } = require("node:crypto");
const { spawnSync } = require("node:child_process");
const ROOT = path.resolve(__dirname, "../..");
const TEMPORARY_ROOT = path.join(ROOT, "output/.tmp/pg-07-ci-mcp-helper");
const SPECS = Object.freeze({
  assignment: ["tests/rental-allocation-persistence.test.cjs"],
  orderclose: ["tests/rental-order-close-concurrency.test.cjs", "tests/rental-service-capacity-contention.test.cjs"],
  membership: ["tests/rental-membership-risk-db.test.cjs"],
  renewal: ["tests/rental-renewal-persistence.test.cjs"]
});
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
function explicitUrl(raw) {
  if (typeof raw !== "string" || !raw.trim()) throw Error("缺少显式 DATABASE_URL；本入口不加载环境文件");
  let url; try { url = new URL(raw); } catch { throw Error("DATABASE_URL 不是合法连接串"); }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw Error("专项克隆只接受 PostgreSQL DATABASE_URL");
  return raw;
}
function ordinary(target, kind = "file") {
  const resolved = path.resolve(target);
  if (!resolved.startsWith(ROOT + path.sep) || resolved.split(path.sep).some(name => name.startsWith(".env")))
    throw Error("专项输入必须在本工作树内，且不能是环境文件");
  const stat = fs.lstatSync(resolved);
  if (stat.isSymbolicLink() || fs.realpathSync(resolved) !== resolved || !(kind === "file" ? stat.isFile() : stat.isDirectory()))
    throw Error("专项输入须为本树普通文件或目录，不能使用跨树链接");
  return resolved;
}
function validateSuiteInputs(task, environment = process.env) {
  explicitUrl(environment.DATABASE_URL);
  if (!Object.hasOwn(SPECS, task)) throw Error("未登记的 Rental 专项");
  if (!environment.RENTAL_TEST_PRISMA_SCHEMA?.trim())
    throw Error("缺少 RENTAL_TEST_PRISMA_SCHEMA：须明确提供所选 PG06 组合的 schema 与相邻 migrations");
  const schema = ordinary(path.resolve(ROOT, environment.RENTAL_TEST_PRISMA_SCHEMA));
  const text = fs.readFileSync(schema, "utf8");
  if (!/datasource\s+\w+\s*\{[\s\S]*?provider\s*=\s*"postgresql"/u.test(text))
    throw Error("所选 schema 未声明 PostgreSQL 数据源");
  const migrations = ordinary(path.join(path.dirname(schema), "migrations"), "directory");
  const lock = ordinary(path.join(migrations, "migration_lock.toml"));
  if (!/^\s*provider\s*=\s*"postgresql"\s*$/mu.test(fs.readFileSync(lock, "utf8")))
    throw Error("所选迁移账未声明 PostgreSQL");
  const suites = SPECS[task].map(file => {
    const target = path.join(ROOT, file);
    if (!fs.existsSync(target)) throw Error("缺正式 Rental 组合测试入口：" + file);
    return ordinary(target);
  });
  const cli = ordinary(path.join(ROOT, "node_modules/prisma/build/index.js"));
  return { schema, migrations, suites, cli };
}
function loadOps() {
  try { return { runtime: require("../../scripts/ops/runtime.cjs"), dedicated: require("../../scripts/ops/dedicated-env.cjs"),
    restore: require("../../scripts/ops/restore-core.cjs"), backup: require("../../scripts/ops/platform-backup-postgres.cjs") }; }
  catch { throw Error("缺 Ops PG17 提供方：需集成固定 50d8694b 的原生运行时、恢复与备份接口"); }
}
function writeChildGuard(temporary) {
  if (!path.resolve(temporary).startsWith(TEMPORARY_ROOT + path.sep)) throw Error("子进程守卫只能写入本任务临时目录");
  ordinary(temporary, "directory");
  const guard = path.join(temporary, "no-env.cjs");
  const lines = [
    '"use strict";',
    'const fs=require("node:fs"),path=require("node:path"),Module=require("node:module");',
    'const ROOT=' + JSON.stringify(ROOT) + ', TEMP=' + JSON.stringify(temporary) + ';',
    'const exists=fs.existsSync,realpath=fs.realpathSync;',
    'const input=p=>p instanceof URL?decodeURIComponent(p.pathname):Buffer.isBuffer(p)?p.toString():p;',
    'const inside=(p,root)=>p===root||p.startsWith(root+path.sep);',
    'function checked(p,write=false){p=input(p);if(typeof p!=="string")return;const absolute=path.resolve(p);if(path.basename(absolute).startsWith(".env"))throw Error("environment_file_read_forbidden");let ancestor=absolute;while(!exists(ancestor)&&ancestor!==path.dirname(ancestor))ancestor=path.dirname(ancestor);const actual=path.resolve(realpath(ancestor),path.relative(ancestor,absolute));if(!inside(actual,write?TEMP:ROOT))throw Error(write?"write_outside_task_directory":"read_outside_worktree");}',
    'const resolve=Module._resolveFilename;Module._resolveFilename=function(...args){const selected=resolve.apply(this,args);if(path.isAbsolute(selected)&&!inside(realpath(selected),ROOT))throw Error("module_outside_worktree");return selected;};',
    'const modulePaths=Module._nodeModulePaths;Module._nodeModulePaths=function(from){return modulePaths.call(this,from).filter(p=>inside(p,ROOT));};',
    'for(const key of ["readFileSync","readFile","createReadStream"]){const original=fs[key];fs[key]=function(...args){checked(args[0]);return original.apply(this,args);};}',
    'for(const key of ["writeFileSync","writeFile","appendFileSync","appendFile","mkdirSync","mkdir","mkdtempSync","mkdtemp","createWriteStream"]){const original=fs[key];fs[key]=function(...args){checked(args[0],true);return original.apply(this,args);};}',
    'for(const key of ["copyFileSync","copyFile","renameSync","rename"]){const original=fs[key];fs[key]=function(...args){checked(args[0],key.startsWith("rename"));checked(args[1],true);return original.apply(this,args);};}',
    'for(const key of ["unlinkSync","unlink","rmSync","rm","rmdirSync","rmdir","truncateSync","truncate"]){const original=fs[key];fs[key]=function(...args){checked(args[0],true);return original.apply(this,args);};}',
    'const writing=flags=>typeof flags==="string"?/[wa+]/.test(flags):Boolean(flags&(fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT|fs.constants.O_TRUNC));',
    'for(const key of ["openSync","open"]){const original=fs[key];fs[key]=function(...args){checked(args[0],writing(args[1]));return original.apply(this,args);};}',
    'for(const key of ["readFile","writeFile","appendFile","mkdir","mkdtemp","open","unlink","rm","rmdir","truncate"]){const original=fs.promises[key];fs.promises[key]=function(...args){checked(args[0],key==="open"?writing(args[1]):key!=="readFile");return original.apply(this,args);};}',
    'for(const key of ["copyFile","rename"]){const original=fs.promises[key];fs.promises[key]=function(...args){checked(args[0],key==="rename");checked(args[1],true);return original.apply(this,args);};}'
  ];
  fs.writeFileSync(guard, lines.join("\n") + "\n");
  return guard;
}
function createPostgresCloneRunner(dependencies) {
  const { runtime, dedicated, restore, backup } = dependencies;
  for (const [owner, names] of [[runtime, ["runPostgres", "databaseExists", "isolateClone", "grantCloneAccess", "revokeCloneAccess", "quoteSqlIdentifier", "requireAdminTarget", "assertContainerEndpoint", "sql"]],
    [dedicated, ["resolveDedicatedTarget", "buildCloneDatabaseName", "buildDatabaseUrl", "isOwnedCloneDatabase", "redact"]],
    [restore, ["assertPostgresDump", "rewriteBackupForTarget", "verifyClone"]],
    [backup, ["configuration", "inventory", "withReadLock", "dump", "dataFingerprint", "migrationFingerprint", "requireEmpty", "restoreDump", "isolateRestoredAccess"]]])
    if (!owner || names.some(name => typeof owner[name] !== "function")) throw Error("Ops PG17 接口未完整集成");
  function sourceTarget(raw) {
    const target = dedicated.resolveDedicatedTarget(explicitUrl(raw));
    if (!["localhost", "127.0.0.1"].includes(target.host)) throw Error("专项克隆只接受已核回环端点");
    return runtime.assertContainerEndpoint(target);
  }
  /** 管理目标由原 CLI 守卫或明确授权的隔离验证调用者供给；本内核不生成账号/角色。 */
  async function withClone({ databaseUrl, admin, task, work, stamp = new Date() }) {
    const source = sourceTarget(databaseUrl);
    if (!Object.hasOwn(SPECS, task) || typeof work !== "function") throw Error("专项或原回调未登记");
    runtime.assertContainerEndpoint(admin);
    if (admin.host !== source.host || admin.port !== source.port || (admin.schema || "public") !== source.schema)
      throw Error("管理目标与原专用源库端点或 Schema 不一致");
    if (!(stamp instanceof Date) || !Number.isFinite(stamp.getTime())) throw Error("克隆原定位时间无效");
    const cloneName = dedicated.buildCloneDatabaseName(source.database + "_" + task + "_" + process.pid, "drill", stamp);
    if (!dedicated.isOwnedCloneDatabase(cloneName) || cloneName === source.database) throw Error("克隆库不是本次独占目标");
    if (runtime.databaseExists(admin, cloneName)) throw Error("克隆库已存在，拒绝覆盖或删除");
    const temporary = path.join(TEMPORARY_ROOT, "run_" + process.pid + "_" + task);
    if (fs.existsSync(temporary)) throw Error("本次临时目录已存在，拒绝覆盖");
    const clone = { ...admin, database: cloneName, schema: source.schema };
    const sourceConfig = backup.configuration(databaseUrl), adminUrl = dedicated.buildDatabaseUrl(databaseUrl,
      { user: admin.user, password: admin.password, database: cloneName });
    const cloneConfig = backup.configuration(adminUrl);
    for (const target of [path.join(ROOT, "output"), path.join(ROOT, "output/.tmp"), TEMPORARY_ROOT])
      if (fs.existsSync(target)) ordinary(target, "directory");
    fs.mkdirSync(TEMPORARY_ROOT, { recursive: true }); ordinary(TEMPORARY_ROOT, "directory");
    fs.mkdirSync(temporary); ordinary(temporary, "directory");
    let created = false;
    try {
      const tables = await backup.inventory(sourceConfig);
      const evidence = await backup.withReadLock(sourceConfig, tables, async snapshot => {
        const sourceData = await backup.dataFingerprint(snapshot), sourceMigrations = await backup.migrationFingerprint(snapshot);
        const bytes = await backup.dump(snapshot); restore.assertPostgresDump(bytes);
        const sql = restore.rewriteBackupForTarget(bytes.toString("utf8"), source.database, cloneName);
        if (Buffer.compare(bytes, Buffer.from(sql)) !== 0) throw Error("PG 原生备份字节被改写");
        const file = path.join(temporary, "source.sql"); fs.writeFileSync(file, bytes);
        fs.writeFileSync(file + ".sha256", hash(bytes) + "\n");
        if (hash(fs.readFileSync(file)) !== hash(bytes)) throw Error("本次临时备份摘要不一致");
        runtime.sql(admin, "CREATE DATABASE " + runtime.quoteSqlIdentifier(cloneName) + " TEMPLATE template0", { database: "postgres" });
        created = true; runtime.isolateClone(admin, cloneName);
        await backup.requireEmpty(cloneConfig);
        await backup.restoreDump(cloneConfig, sql);
        const sampled = restore.verifyClone((statement, selection) => runtime.sql(admin, statement, selection), source.database, cloneName);
        const targetData = await backup.dataFingerprint(cloneConfig), targetMigrations = await backup.migrationFingerprint(cloneConfig);
        if (sourceData !== targetData || sourceMigrations !== targetMigrations) throw Error("克隆原数据或迁移原账不一致");
        return { backupSha256: hash(bytes), backupBytes: bytes.length, sourceData, sourceMigrations, ...sampled };
      });
      const isolated = await backup.isolateRestoredAccess(cloneConfig, tables);
      runtime.sql(admin, "REVOKE ALL PRIVILEGES ON SCHEMA " + runtime.quoteSqlIdentifier(source.schema) + " FROM PUBLIC", { database: cloneName });
      runtime.grantCloneAccess(admin, cloneName, source.user);
      const cloneUrl = dedicated.buildDatabaseUrl(databaseUrl, { user: source.user, password: source.password, database: cloneName });
      return await work({ source, admin, clone, databaseUrl: cloneUrl, adminDatabaseUrl: adminUrl, temporary, evidence, isolated });
    } finally {
      try {
        if (created) {
          const failures = [];
          try { runtime.revokeCloneAccess(admin, cloneName, source.user); } catch (error) { failures.push(error); }
          try { runtime.sql(admin, "DROP DATABASE " + runtime.quoteSqlIdentifier(cloneName), { database: "postgres" }); } catch (error) { failures.push(error); }
          let remaining;
          try { remaining = runtime.databaseExists(admin, cloneName); } catch (error) { failures.push(error); }
          if (remaining !== false) failures.push(Error("本次克隆库清理未确认：" + cloneName));
          if (failures.length) throw new AggregateError(failures, "克隆清理异常；撤权、DROP 与原库名存在性已分别核对");
        }
      } finally {
        ordinary(temporary, "directory"); fs.rmSync(temporary, { recursive: true, force: true });
        if (fs.existsSync(temporary)) throw Error("本次临时备份未删除");
        if (!fs.readdirSync(TEMPORARY_ROOT).length) fs.rmdirSync(TEMPORARY_ROOT);
      }
    }
  }
  async function runDatabaseSuites(task, environment = process.env) {
    const inputs = validateSuiteInputs(task, environment), source = sourceTarget(environment.DATABASE_URL);
    // 第三个参数必须显式供给：缺字段直接拒绝，绝不回退读取真实环境文件。
    const admin = runtime.requireAdminTarget(source, undefined, environment);
    return withClone({ databaseUrl: environment.DATABASE_URL, admin, task, work: async context => {
      const folder = path.join(context.temporary, "prisma"); fs.mkdirSync(folder);
      fs.copyFileSync(inputs.schema, path.join(folder, "schema.prisma"));
      fs.writeFileSync(path.join(context.temporary, "package.json"), '{"private":true}\n');
      const targetMigrations = path.join(folder, "migrations"); fs.mkdirSync(targetMigrations);
      for (const entry of fs.readdirSync(inputs.migrations)) {
        const item = ordinary(path.join(inputs.migrations, entry), entry === "migration_lock.toml" ? "file" : "directory");
        if (entry === "migration_lock.toml") fs.copyFileSync(item, path.join(targetMigrations, entry));
        else { const sql = ordinary(path.join(item, "migration.sql")); fs.mkdirSync(path.join(targetMigrations, entry)); fs.copyFileSync(sql, path.join(targetMigrations, entry, "migration.sql")); }
      }
      const guard = writeChildGuard(context.temporary);
      const env = { ...environment, TMP: context.temporary, TEMP: context.temporary, TMPDIR: context.temporary }; delete env.NODE_OPTIONS;
      const execute = (args, databaseUrl, cwd) => {
        const child = spawnSync(process.execPath, ["--require", guard, ...args], { cwd, env: { ...env, DATABASE_URL: databaseUrl }, encoding: "utf8", timeout: 300000, maxBuffer: 16 * 1024 * 1024 });
        if (child.status !== 0) {
          const reason = /MODULE_NOT_FOUND/u.test(child.stderr || "") ? "缺正式组合依赖" : /environment_file_read_forbidden/u.test(child.stderr || "") ? "入口尝试读取环境文件" : "原入口失败";
          throw Error(reason + "（exit " + child.status + "），不重发或放宽原断言");
        }
      };
      execute([inputs.cli, "migrate", "deploy", "--schema", path.join(folder, "schema.prisma")], context.adminDatabaseUrl, context.temporary);
      runtime.grantCloneAccess(admin, context.clone.database, source.user);
      for (const suite of inputs.suites) { execute([suite], context.databaseUrl, ROOT); console.log("PASS 原专项", path.relative(ROOT, suite)); }
      return { task, suites: inputs.suites.map(file => path.relative(ROOT, file)), evidence: context.evidence, isolated: context.isolated };
    } });
  }
  return { sourceTarget, withClone, runDatabaseSuites };
}
async function runFromCommandLine(task) {
  try {
    validateSuiteInputs(task, process.env);
    const deps = loadOps(), runner = createPostgresCloneRunner(deps);
    const result = await runner.runDatabaseSuites(task); console.log("PASS PostgreSQL 17 专用克隆与原专项", result.task);
  } catch (error) {
    const secrets = [process.env.OPS_ADMIN_PASSWORD];
    try { secrets.push(decodeURIComponent(new URL(process.env.DATABASE_URL).password)); } catch {}
    let message = String(error.message); for (const secret of secrets.filter(Boolean)) message = message.split(secret).join("***");
    message = message.replace(/(\/\/[^/:@\s]+):[^@\s]+@/gu, "$1:***@"); console.error(message); process.exitCode = 1;
  }
}
module.exports = { SPECS, TEMPORARY_ROOT, explicitUrl, validateSuiteInputs, createPostgresCloneRunner, writeChildGuard, runFromCommandLine };
