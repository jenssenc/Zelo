'use strict';
/** PostgreSQL 17 原生备份适配。连接只来自显式配置，凭据仅经子进程环境传入。
 * 在所选库的原表锁与导出快照内读取，不打印 SQL、连接资料、dump 或底层错误。 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { TextDecoder } = require('node:util');
const { parseDatabaseUrl } = require('./dedicated-env.cjs');
const MAX_BYTES = 64 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const SNAPSHOT = /^[0-9a-f]{8}-[0-9a-f]{8}-[1-9][0-9]*$/iu;
const identifier = value => typeof value === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,62}$/u.test(value);
function name(value) {
  if (!identifier(value)) throw Error('postgres_object_name_invalid');
  return '"' + value + '"';
}
function configuration(raw) {
  const parsed = parseDatabaseUrl(raw), url = new URL(raw);
  const allowed = new Set(['connection_limit', 'pool_timeout', 'schema', 'sslmode', 'connect_timeout']);
  if (!identifier(parsed.database) || url.hash || [...url.searchParams.keys()].some(key => !allowed.has(key))
    || url.searchParams.getAll('schema').length > 1 || !identifier(url.searchParams.get('schema') || 'public'))
    throw Error('postgres_configuration_invalid');
  const sslmode = url.searchParams.get('sslmode') || 'prefer';
  if (!['disable', 'allow', 'prefer', 'require', 'verify-ca', 'verify-full'].includes(sslmode))
    throw Error('postgres_configuration_invalid');
  // 回环地址不能靠改 URL 拼写绕过源库保护。
  const host = ['localhost', '127.0.0.1', '[::1]', '::1'].includes(parsed.host.toLowerCase()) ? 'loopback' : parsed.host.toLowerCase();
  return { host: parsed.host.replace(/^\[|\]$/gu, ''), port: String(parsed.port), user: parsed.user,
    password: parsed.password, database: parsed.database, sslmode, schema: url.searchParams.get('schema') || 'public',
    identity: hash(JSON.stringify([host, parsed.port, parsed.database, url.searchParams.get('schema') || 'public'])) };
}
function executable(command) {
  if (!['psql', 'pg_dump'].includes(command)) throw Error('postgres_command_invalid');
  const directory = process.env.POSTGRES_BIN_DIR;
  if (directory) {
    if (!path.isAbsolute(directory)) throw Error('postgres_client_directory_invalid');
    return path.join(directory, command + (process.platform === 'win32' ? '.exe' : ''));
  }
  const mac = '/Applications/Postgres.app/Contents/Versions/17/bin';
  return process.platform === 'darwin' && fs.existsSync(path.join(mac, command)) ? path.join(mac, command)
    : command + (process.platform === 'win32' ? '.exe' : '');
}
function options(config, command) {
  const common = ['--host=' + config.host, '--port=' + config.port, '--username=' + config.user,
    '--dbname=' + config.database, '--no-password'];
  const env = { PATH: process.env.PATH, LANG: 'C', PGCLIENTENCODING: 'UTF8', PGPASSWORD: config.password,
    PGPASSFILE: path.join(path.parse(process.cwd()).root, 'nonexistent-zelo-pg-pass'),
    PGSERVICEFILE: path.join(path.parse(process.cwd()).root, 'nonexistent-zelo-pg-service'),
    PGCONNECT_TIMEOUT: '5', PGSSLMODE: config.sslmode, PGAPPNAME: 'zelo-platform-backup',
    PGOPTIONS: '-c timezone=UTC -c search_path=' + config.schema + ' -c statement_timeout=120000 -c lock_timeout=5000' };
  for (const key of ['PGSSLROOTCERT', 'PGSSLCERT', 'PGSSLKEY']) if (process.env[key]) env[key] = process.env[key];
  return { args: command === 'psql' ? [...common, '--no-psqlrc', '--quiet', '--tuples-only', '--no-align',
    '--set=ON_ERROR_STOP=1', '--set=VERBOSITY=terse'] : common, env };
}
function run(config, command, args, input, timeout = 120000) {
  if (!Array.isArray(args) || args.some(value => typeof value !== 'string'
    || /^(?:--(?:host|port|username|dbname|password|service|file|command|create)(?:=|$)|-[hpUdWwcfC]|[a-z]+:\/\/)/u.test(value)))
    throw Error('postgres_arguments_invalid');
  const selection = options(config, command), extra = [...args];
  if (config.snapshot) {
    if (!SNAPSHOT.test(config.snapshot)) throw Error('postgres_snapshot_invalid');
    if (command === 'pg_dump') extra.push('--snapshot=' + config.snapshot);
    else input = "BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSET TRANSACTION SNAPSHOT '" + config.snapshot + "';\n" + input + '\nCOMMIT;';
  }
  return new Promise((resolve, reject) => {
    const child = execFile(executable(command), [...selection.args, ...extra], { env: selection.env,
      encoding: 'buffer', timeout, maxBuffer: MAX_BYTES, windowsHide: true },
    (error, stdout) => error ? reject(Error('postgres_command_unconfirmed')) : resolve(stdout));
    child.stdin.on('error', () => {}); child.stdin.end(input);
  });
}
const query = async (config, sql) => (await run(config, 'psql', [], sql, 15000)).toString('utf8').trim();
async function assertVersions(config) {
  for (const command of ['psql', 'pg_dump']) {
    const selection = options(config, command);
    const version = await new Promise((resolve, reject) => execFile(executable(command), ['--version'],
      { env: selection.env, timeout: 5000, maxBuffer: 4096, windowsHide: true },
      (error, stdout) => error ? reject(Error('postgres_client_unavailable')) : resolve(String(stdout).trim())));
    const prefix = command + ' (PostgreSQL) ';
    if (!version.startsWith(prefix) || !/^17(?:\.[0-9]+)?(?:[ .-].*)?$/u.test(version.slice(prefix.length)))
      throw Error('postgres_client_version_unsupported');
  }
  if (!/^17[0-9]{4}$/u.test(await query(config, "SELECT current_setting('server_version_num');")))
    throw Error('postgres_version_unsupported');
  if (await query(config, 'SELECT current_schema();') !== config.schema) throw Error('postgres_schema_unavailable');
}
async function inventory(config) {
  await assertVersions(config);
  const rows = await query(config, "SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=pg_catalog.current_schema() AND c.relkind='r' ORDER BY c.relname COLLATE \"C\";");
  const tables = rows ? rows.split('\n') : [];
  tables.forEach(name);
  if (tables.length > 1024) throw Error('postgres_table_limit');
  // 原生枚举/序列由 pg_dump 保存；未知可执行对象与其它业务 schema 必须交其所有者。
  const extra = await query(config, "SELECT (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=pg_catalog.current_schema() AND c.relkind IN ('v','m','f','p'))"
    + "+(SELECT count(*) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname=pg_catalog.current_schema())"
    + "+(SELECT count(*) FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid=t.tgrelid JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=pg_catalog.current_schema() AND NOT t.tgisinternal);");
  if (extra !== '0') throw Error('postgres_non_table_objects_require_owner');
  return tables;
}
async function requireEmpty(config) {
  if ((await inventory(config)).length) throw Error('restore_target_not_empty');
  const extra = await query(config, "SELECT (SELECT count(*) FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema')"
    + "+(SELECT count(*) FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname !~ '^pg_' AND n.nspname<>'information_schema');");
  if (extra !== '0') throw Error('restore_target_not_empty');
}
async function migrationFingerprint(config) {
  const bytes = await query(config, 'SELECT jsonb_build_object(\'id\',"id",\'name\',"migration_name",\'checksum\',"checksum",'
    + '\'finished\',"finished_at",\'rolledBack\',"rolled_back_at",\'steps\',"applied_steps_count",\'logs\',"logs")::text'
    + ' FROM "_prisma_migrations" ORDER BY "started_at","id";');
  return hash(bytes);
}
async function dataFingerprint(config) {
  const tables = await inventory(config), digest = createHash('sha256');
  let size = 0;
  for (const table of tables) {
    // dump 顺序与随机 restrict 令牌不稳定；逐行 JSONB 排序保留重复数与 NULL。
    const bytes = await run(config, 'psql', [], 'SELECT to_jsonb(t)::text FROM ' + name(table)
      + ' t ORDER BY to_jsonb(t)::text COLLATE "C";');
    size += bytes.length;
    if (size > MAX_BYTES) throw Error('postgres_data_limit');
    digest.update(JSON.stringify([table, bytes.length]) + '\n'); digest.update(bytes);
  }
  const rows = await query(config, "SELECT c.relname FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=pg_catalog.current_schema() AND c.relkind='S' ORDER BY c.relname COLLATE \"C\";");
  const sequences = rows ? rows.split('\n') : [];
  if (sequences.length > 1024) throw Error('postgres_sequence_limit');
  for (const sequence of sequences) {
    const state = await query(config, 'SELECT jsonb_build_array("last_value","is_called")::text FROM ' + name(sequence) + ';');
    digest.update(JSON.stringify([sequence, state]) + '\n');
  }
  return digest.digest('hex');
}
async function dump(config) {
  await assertVersions(config);
  const bytes = await run(config, 'pg_dump', ['--format=plain', '--no-owner', '--no-privileges',
    '--quote-all-identifiers', '--inserts', '--rows-per-insert=1', '--strict-names', '--schema=' + config.schema]);
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch { throw Error('postgres_dump_incomplete'); }
  if (!bytes.length || !bytes.includes('-- PostgreSQL database dump complete')
    || !/-- Dumped from database version 17(?:\.[0-9]+)?/u.test(text))
    throw Error('postgres_dump_incomplete');
  return bytes;
}
/** 独占空目标才导入；所选空 Schema 在原 dump 的同一恢复事务中原位重建。 */
async function restoreDump(config, sql) {
  await requireEmpty(config);
  const prefix = 'DROP SCHEMA ' + name(config.schema) + ';\n';
  await run(config, 'psql', ['--single-transaction'], prefix + sql);
}
/** 原账/物理/原数据核同后才撤销恢复入口；不改原操作、unknown 收据或凭据密文。 */
function restoreIsolationPlan(tables) {
  const present = new Set(tables), now = "(CURRENT_TIMESTAMP(3) AT TIME ZONE 'UTC')";
  if (!present.has('auth_sessions')) throw Error('restore_sessions_missing');
  const statements = ['UPDATE "auth_sessions" SET "revokedAt"=COALESCE("revokedAt",' + now + ')'],
    checks = ['(SELECT COUNT(*) FROM "auth_sessions" WHERE "revokedAt" IS NULL)'];
  const automation = present.has('automation_tenants'), federation = present.has('federation_providers'), webhooks = present.has('webhook_connections');
  if (federation !== present.has('federation_flows')) throw Error('restore_federation_incomplete');
  if (automation) {
    statements.push('UPDATE "automation_tenants" SET "paused"=TRUE');
    checks.push('(SELECT COUNT(*) FROM "automation_tenants" WHERE "paused"=FALSE)');
  }
  if (federation) {
    statements.push('UPDATE "federation_flows" SET "consumedAt"=COALESCE("consumedAt",' + now + '),"ticketConsumedAt"=COALESCE("ticketConsumedAt",' + now
      + '),"expiresAt"=CASE WHEN "expiresAt" IS NULL THEN NULL ELSE LEAST("expiresAt",' + now + ') END,"ticketExpiresAt"=CASE WHEN "ticketExpiresAt" IS NULL THEN NULL ELSE LEAST("ticketExpiresAt",' + now + ') END',
    'UPDATE "federation_providers" SET "enabled"=FALSE,"revision"="revision"+1,"updatedAt"=' + now + ' WHERE "enabled"=TRUE');
    checks.push('(SELECT COUNT(*) FROM "federation_flows" WHERE "consumedAt" IS NULL OR "ticketConsumedAt" IS NULL)', '(SELECT COUNT(*) FROM "federation_providers" WHERE "enabled"=TRUE)');
  }
  if (webhooks) {
    statements.push('UPDATE "webhook_connections" SET "enabled"=FALSE,"revision"="revision"+1,"updatedAt"=' + now + ' WHERE "enabled"=TRUE');
    checks.push('(SELECT COUNT(*) FROM "webhook_connections" WHERE "enabled"=TRUE)');
  }
  return { sql: 'BEGIN;\n' + statements.join(';\n') + ';\nCOMMIT;', verification: 'SELECT ' + checks.join('+') + ';',
    state: { sessions: 'revoked', automation: automation ? 'paused' : 'not_installed', federation: federation ? 'flows_invalidated_providers_disabled' : 'not_installed', webhooks: webhooks ? 'connections_disabled' : 'not_installed' } };
}
async function isolateRestoredAccess(config, tables) {
  const plan = restoreIsolationPlan(tables);
  await query(config, plan.sql);
  if (await query(config, plan.verification) !== '0') throw Error('restore_access_isolation_unconfirmed');
  return plan.state;
}
/** 锁定本库原表并导出快照；所有读取绑定快照，finally 关闭独占连接释放锁。
 * SHARE 锁阻止原表写入，表清单和文件前后再核，维护者仍须先停止应用及外部派发。 */
async function withReadLock(config, tables, work) {
  if (!tables.length) throw Error('postgres_source_empty');
  tables.forEach(name);
  const selection = options(config, 'psql');
  const child = spawn(executable('psql'), selection.args, { env: selection.env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  child.stdin.on('error', () => {}); child.stderr.resume();
  let closed = false;
  const exit = new Promise(resolve => { child.once('error', () => { closed = true; resolve(); }); child.once('close', () => { closed = true; resolve(); }); });
  const deadline = setTimeout(() => child.kill(), 300000);
  try {
    const snapshot = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => fail('postgres_read_lock_timeout'), 10000);
      let output = '';
      const finish = () => { clearTimeout(timer); child.off('error', unavailable); child.off('close', unavailable); child.stdout.off('data', read); };
      const fail = code => { finish(); reject(Error(code)); };
      const unavailable = () => fail('postgres_read_lock_unavailable');
      const read = bytes => {
        output += bytes.toString('utf8');
        if (output.length > 4096) return fail('postgres_read_lock_unavailable');
        const match = /ZELO_PG_BACKUP_LOCK:([^\r\n]+)\r?\n/u.exec(output);
        if (match) {
          if (!SNAPSHOT.test(match[1])) return fail('postgres_snapshot_invalid');
          finish(); child.stdout.resume(); resolve(match[1]);
        }
      };
      child.once('error', unavailable); child.once('close', unavailable); child.stdout.on('data', read);
      child.stdin.write('BEGIN ISOLATION LEVEL REPEATABLE READ; SET LOCAL lock_timeout=\'5s\'; LOCK TABLE '
        + tables.map(table => '' + name(table)).join(',') + " IN SHARE MODE; SELECT 'ZELO_PG_BACKUP_LOCK:' || pg_export_snapshot();\n");
    });
    const result = await work({ ...config, snapshot });
    if (closed) throw Error('postgres_read_lock_lost');
    return result;
  } finally {
    clearTimeout(deadline);
    if (!closed) child.stdin.end('ROLLBACK;\n');
    const timer = setTimeout(() => child.kill(), 3000);
    await exit; clearTimeout(timer);
  }
}
module.exports = { MAX_BYTES, configuration, executable, options, query, inventory, requireEmpty, assertVersions, restoreDump,
  migrationFingerprint, dataFingerprint, dump, withReadLock, run, restoreIsolationPlan, isolateRestoredAccess };
