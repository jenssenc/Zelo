"use strict";

/**
 * OPS 共用运行时：显式加载配置、执行 PostgreSQL 17 客户端和脱敏日志。
 * 导入本库不读环境文件、不探测数据库。默认在固定容器执行；受信配置中的
 * POSTGRES_BIN_DIR 可选择宿主客户端，仍须满足同一回环端点守卫。
 * 口令只经 PGPASSWORD 子进程环境传递，Docker argv 仅携带变量名。
 * 每次操作先核客户端和服务端主版本；SQL 错误及未知结果均不自动重发。
 */
const fs = require("node:fs");
const path = require("node:path");
const { isIP } = require("node:net");
const { spawnSync } = require("node:child_process");
const { redact, resolveDedicatedTarget, isOwnedCloneDatabase, OpsTargetError } = require("./dedicated-env.cjs");
const { loadProjectEnvironment, readEnvironmentFile } = require("../../config/environment.cjs");

const ROOT = path.resolve(__dirname, "..", "..");
const CONTAINER = process.env.OPS_POSTGRES_CONTAINER || "rental-os-postgres";

/** 显式入口加载本地配置；库调用方可直接提供已核配置。 */
function readEnvFile(relative) {
  if (relative !== undefined) return readEnvironmentFile(path.resolve(ROOT, relative));
  return loadProjectEnvironment({ appDirectory: path.join(ROOT, "apps", "api"), mode: process.env.NODE_ENV,
    env: { RENTAL_ENV_FILE: process.env.RENTAL_ENV_FILE } });
}

function loadDatabaseUrl(envFile) {
  return process.env.DATABASE_URL || readEnvFile(envFile).DATABASE_URL || "";
}

function requireTarget(envFile) {
  return assertContainerEndpoint(resolveDedicatedTarget(loadDatabaseUrl(envFile)));
}

/** 容器内端口固定为 5432，宿主只接受显式配置的 IPv4 回环绑定和映射端口。 */
function assertContainerEndpoint(target, environment = process.env) {
  const rawPort = environment.POSTGRES_HOST_PORT || "5432";
  const hostPort = Number(rawPort);
  const bindHost = environment.POSTGRES_BIND_HOST || "127.0.0.1";
  if (!/^\d+$/u.test(rawPort) || !Number.isInteger(hostPort) || hostPort < 1 || hostPort > 65535) {
    throw new OpsTargetError("POSTGRES_HOST_PORT 必须是 1 到 65535 的整数");
  }
  if (isIP(bindHost) !== 4 || !bindHost.startsWith("127.")) {
    throw new OpsTargetError("POSTGRES_BIND_HOST 必须是 IPv4 回环地址，OPS 不接受远程或公开绑定");
  }
  const host = String(target.host).toLowerCase();
  const localHost = host === bindHost || (bindHost === "127.0.0.1" && host === "localhost");
  const containerHost = host === "postgres" || host === CONTAINER.toLowerCase();
  if ((localHost && target.port === hostPort) || (containerHost && target.port === 5432)) return target;
  throw new OpsTargetError(
    `当前 OPS 只支持容器 ${CONTAINER} 的本地 5432 端点及 ${bindHost}:${hostPort} 宿主映射。实际为 ${target.host}:${target.port}。`
    + "主机或端口必须与显式配置一致，不能静默改连其他容器或远程数据库。"
  );
}

/** 管理账号须单独、显式配置；不使用应用账号或服务器初始化口令作为替代。 */
function requireAdminTarget(target, envFile, configuration) {
  const env = configuration !== undefined ? configuration
    : process.env.OPS_ADMIN_USER && process.env.OPS_ADMIN_PASSWORD ? process.env
      : { ...readEnvFile(envFile), ...process.env };
  const user = env.OPS_ADMIN_USER, password = env.OPS_ADMIN_PASSWORD;
  if (!user || !password || user === target.user) {
    throw new OpsTargetError("缺少独立管理凭据：恢复演练须显式配置 OPS_ADMIN_USER / OPS_ADMIN_PASSWORD，且账号与应用账号不同。"
      + "应用账号不应持有 DDL 权限，脚本不会用它代替管理账号。");
  }
  quoteSqlIdentifier(user);
  return { ...target, user, password };
}

function log(message, secrets = []) { console.log(redact(message, secrets)); }
function fail(message, secrets = []) {
  console.error(`✗ ${redact(message, secrets)}`);
  process.exit(1);
}

function hasCommand(command) {
  const binary = ["psql", "pg_dump"].includes(command) ? postgresBinary(command) : command;
  return spawnSync(binary, ["--version"], { encoding: "utf8" }).status === 0;
}

/** 固定参数调用 npm/npx；Windows 沿 npm 自带 CLI，避免拼接 shell 参数。 */
function runPackageCommand(kind, args, options = {}) {
  if (!new Set(["npm", "npx"]).has(kind)) throw new OpsTargetError(`不支持的包命令 ${kind}`);
  const npmCli = process.env.npm_execpath;
  const cli = npmCli ? kind === "npm" ? npmCli : path.join(path.dirname(npmCli), "npx-cli.js") : undefined;
  if (cli && fs.existsSync(cli)) return spawnSync(process.execPath, [cli, ...args], options);
  return spawnSync(kind, args, { ...options, shell: process.platform === "win32" });
}

function containerRunning(name = CONTAINER) {
  const probe = spawnSync("docker", ["inspect", "-f", "{{.State.Running}}", name], { encoding: "utf8" });
  return probe.status === 0 && probe.stdout.trim() === "true";
}

/** 角色名按标识符编码；不能用 SQL 字符串编码代替。 */
function quoteSqlIdentifier(value) {
  if (typeof value !== "string" || !value || Buffer.byteLength(value, "utf8") > 63 || /[`\r\n]/u.test(value)) {
    throw new OpsTargetError("PostgreSQL 标识符为空、含控制字符或超过 63 字节");
  }
  return `"${value.replace(/"/gu, '""')}"`;
}

function postgresBinary(binary) {
  if (!["psql", "pg_dump"].includes(binary)) throw new OpsTargetError("只允许 psql / pg_dump 客户端");
  const directory = process.env.POSTGRES_BIN_DIR;
  if (directory && !path.isAbsolute(directory)) throw new OpsTargetError("POSTGRES_BIN_DIR 必须为受管客户端的绝对目录");
  return directory ? path.join(directory, binary) : binary;
}

/** 私有执行器供版本探针复用；业务调用统一走 runPostgres 的版本门禁。 */
function invokePostgres(binary, target, args, { input, capture = false, database = target.database || "postgres", version = false } = {}) {
  assertContainerEndpoint(target);
  quoteSqlIdentifier(target.user);
  if (!/^[A-Za-z0-9_]{1,63}$/u.test(database)) throw new OpsTargetError("不安全的 PostgreSQL 数据库标识符");
  const client = postgresBinary(binary), local = Boolean(process.env.POSTGRES_BIN_DIR);
  const schema = target.schema || "public";
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/u.test(schema)) throw new OpsTargetError("不安全的 PostgreSQL Schema 标识符");
  if (local && ["postgres", CONTAINER.toLowerCase()].includes(String(target.host).toLowerCase())) {
    throw new OpsTargetError("宿主 PostgreSQL 客户端必须使用已核定的回环映射端点");
  }
  const connection = ["--no-password", "--host", local ? target.host : "127.0.0.1",
    "--port", String(local ? target.port : 5432), "--username", target.user, "--dbname", database];
  const clientArgs = version ? ["--version"] : [...connection, ...args,
    ...(binary === "psql" ? ["--no-psqlrc", "--set=ON_ERROR_STOP=1", "--set=ON_ERROR_ROLLBACK=off", "--set=VERBOSITY=sqlstate"] : [])];
  return spawnSync(local ? client : "docker", local ? clientArgs
    : ["exec", "-i", "-e", "PGPASSWORD", CONTAINER, binary, ...clientArgs], {
      encoding: capture ? "buffer" : "utf8", input, maxBuffer: 1024 * 1024 * 512,
      env: { ...process.env, PGPASSWORD: target.password ?? "", PGCONNECT_TIMEOUT: "10",
        PGOPTIONS: "-c timezone=UTC -c search_path=" + schema }
    });
}

function postgresFailure(result, label) {
  // 驱动 stderr 可能包含 SQL 正文或经过转义的秘密，不能靠口令替换判定已脱敏。
  const reason = result.error ? "client_unavailable" : result.signal ? "client_interrupted" : "command_unconfirmed";
  const state = /\b(25P02|23505|23503|40P01|55P03|57014|08006|08003|42501|42704|42P01|3D000)\b/u.exec(String(result.stderr || ""));
  return new OpsTargetError(label + "：" + reason + (state ? ":" + state[1] : "") + "；按原操作核对，不输出底层数据库正文或自动重发。");
}

/** 客户端和每个实际连接库均须为主版本 17；检查失败不执行后续命令。 */
function assertPostgres17(target, { database = target.database || "postgres", binary = "psql" } = {}) {
  const clients = {};
  for (const name of new Set(["psql", binary])) {
    const result = invokePostgres(name, target, [], { database, version: true });
    const match = String(result.stdout ?? "").trim().match(/^(psql|pg_dump) \(PostgreSQL\) (17(?:\.\d+)*)(?:\s|$)/u);
    if (result.status !== 0 || !match || match[1] !== name) throw postgresFailure(result, `${name} 客户端必须为 PostgreSQL 17`);
    clients[name] = match[2];
  }
  const result = invokePostgres("psql", target, ["--quiet", "--no-align", "--tuples-only"],
    { database, input: "SHOW server_version_num;\n" });
  const version = String(result.stdout ?? "").trim();
  if (result.status !== 0 || !/^17[0-9]{4}$/u.test(version)) throw postgresFailure(result, "服务端必须为 PostgreSQL 17");
  return { major: 17, clients, serverVersionNum: Number(version) };
}

/** 原生客户端执行，不接受调用方改连端点；失败结果按原操作核查，不自动重发。 */
function runPostgres(binary, target, args, options = {}) {
  postgresBinary(binary);
  if (!Array.isArray(args) || args.some(value => typeof value !== "string"
    || /^(?:--(?:host|port|username|dbname|password|service)(?:=|$)|-[hpUdWw]|[a-z]+:\/\/)/u.test(value))) {
    throw new OpsTargetError("客户端参数不得覆盖数据库端点或凭据");
  }
  assertPostgres17(target, { database: options.database, binary });
  return invokePostgres(binary, target, args, options);
}

/** 非交互、无标题的 TSV 输出；SQL 错误（含事务中止态）立即失败。 */
function sql(target, statement, { database = target.database || "postgres" } = {}) {
  const run = runPostgres("psql", target, ["--quiet", "--no-align", "--tuples-only", "--field-separator=\t", "--pset=footer=off"],
    { database, input: `${statement}\n` });
  if (run.status !== 0) throw postgresFailure(run, "SQL 执行失败（不自动重发）");
  return String(run.stdout ?? "").trim();
}

function databaseExists(target, database) {
  if (!/^[A-Za-z0-9_]{1,63}$/u.test(database)) throw new OpsTargetError("不安全的数据库名");
  const count = sql(target, `SELECT COUNT(*) FROM pg_catalog.pg_database WHERE datname = '${database}'`, { database: "postgres" });
  if (!["0", "1"].includes(count)) throw new OpsTargetError("数据库存在性探针未返回有效结果");
  return count === "1";
}

function ownedClone(database) {
  if (!isOwnedCloneDatabase(database) || database.length > 63) throw new OpsTargetError("仅允许本工具确认独占的专用克隆库");
  return quoteSqlIdentifier(database);
}

/** 新库默认 PUBLIC 可连接，须在导入前隔离；恢复屏障通过后才授予应用访问。 */
function selectedSchema(admin, database) {
  const schema = sql(admin, 'SELECT current_schema();', { database });
  if (schema !== (admin.schema || 'public')) throw new OpsTargetError('当前 Schema 未核定，不授予或回收其它 Schema 权限');
  return quoteSqlIdentifier(schema);
}
function isolateClone(admin, database) {
  const name = ownedClone(database);
  sql(admin, 'REVOKE ALL PRIVILEGES ON DATABASE ' + name + ' FROM PUBLIC', { database: 'postgres' });
  sql(admin, 'ALTER DATABASE ' + name + ' ALLOW_CONNECTIONS true', { database: 'postgres' });
  if (admin.schema && admin.schema !== 'public')
    sql(admin, 'CREATE SCHEMA ' + quoteSqlIdentifier(admin.schema), { database });
  sql(admin, 'REVOKE ALL PRIVILEGES ON SCHEMA ' + selectedSchema(admin, database) + ' FROM PUBLIC', { database });
}
function grantCloneAccess(admin, database, user) {
  const name = ownedClone(database), role = quoteSqlIdentifier(user), schema = selectedSchema(admin, database);
  sql(admin, 'GRANT CONNECT ON DATABASE ' + name + ' TO ' + role, { database: 'postgres' });
  sql(admin, 'GRANT USAGE ON SCHEMA ' + schema + ' TO ' + role, { database });
  sql(admin, 'GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ' + schema + ' TO ' + role, { database });
  sql(admin, 'GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA ' + schema + ' TO ' + role, { database });
}
function revokeCloneAccess(admin, database, user) {
  const name = ownedClone(database), role = quoteSqlIdentifier(user), schema = selectedSchema(admin, database);
  sql(admin, 'REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA ' + schema + ' FROM ' + role, { database });
  sql(admin, 'REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA ' + schema + ' FROM ' + role, { database });
  sql(admin, 'REVOKE ALL PRIVILEGES ON SCHEMA ' + schema + ' FROM ' + role, { database });
  sql(admin, 'REVOKE ALL PRIVILEGES ON DATABASE ' + name + ' FROM ' + role, { database: 'postgres' });
}

module.exports = { ROOT, CONTAINER, readEnvFile, loadDatabaseUrl, requireTarget, requireAdminTarget, assertContainerEndpoint,
  log, fail, hasCommand, runPackageCommand, containerRunning, postgresBinary, quoteSqlIdentifier, assertPostgres17,
  runPostgres, sql, databaseExists, isolateClone, grantCloneAccess, revokeCloneAccess };
