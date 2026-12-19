#!/usr/bin/env node
'use strict';
/** 有界加密离线备份/空目标恢复产品入口。复用原PostgreSQL dump与恢复改写内核，原账原样恢复。
 * 明确维护停写、独立文件根、固定源码与独立密钥；不启动应用/派发、不覆盖非空目标、不自动重试。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash, createCipheriv, createDecipheriv, randomBytes } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const files = require('./platform-doctor-files.cjs');
const postgres = require('./platform-backup-postgres.cjs');
const { resolveDedicatedTarget } = require('./dedicated-env.cjs');
const { rewriteBackupForTarget, assertPostgresDump } = require('./restore-core.cjs');
const { readInstallation } = require('./platform-doctor-runtime.cjs');
const LIMIT = 192 * 1024 * 1024, FILE_LIMIT = 64 * 1024 * 1024;
const MAGIC = Buffer.from('ZELO-BACKUP-1\n');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');

function key(environment) {
  if (!/^[a-f0-9]{64}$/iu.test(environment.PLATFORM_BACKUP_KEY ?? '')) throw Error('backup_key_required');
  return Buffer.from(environment.PLATFORM_BACKUP_KEY, 'hex');
}
function maintenance(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/u.test(value)) throw Error('maintenance_reference_required');
  return value;
}
function fixedSource(root) {
  files.ordinary(root, true);
  const receipt = files.json(path.join(root, 'platform.source.json'));
  if (receipt.format !== 'nativark-platform-source-1' || receipt.profile !== 'platform-only'
    || !/^[a-f0-9]{40}$/u.test(receipt.source?.commit ?? '') || !files.version(receipt.version)
    || !Array.isArray(receipt.files) || receipt.files.length > 10000) throw Error('backup_source_receipt');
  for (const entry of receipt.files) {
    if (!files.HASH.test(entry.sha256) || hash(files.read(files.relativeFile(root, entry.path))) !== entry.sha256)
      throw Error('backup_source_changed');
  }
  const schema = files.read(path.join(root, 'apps/platform-api/prisma/schema.prisma'));
  return { version: receipt.version, commit: receipt.source.commit, schemaSha256: hash(schema),
    receiptSha256: hash(files.read(path.join(root, 'platform.source.json'))), profile: receipt.profile };
}
async function installation(root, databaseUrl, environment) {
  const observed = await readInstallation({ root, profile: 'platform', cores: new Map(), capabilities: new Map() },
    { ...environment, DATABASE_URL: databaseUrl, ZELO_PLATFORM_DATABASE_URL: databaseUrl });
  if (!observed.checked || observed.state !== 'ready' || observed.initialization.state !== 'initialized')
    throw Error('original_installation_not_verified');
  return observed;
}
async function emptyInstallation(root, databaseUrl, environment) {
  const observed = await readInstallation({ root, profile: 'platform', cores: new Map(), capabilities: new Map() },
    { ...environment, DATABASE_URL: databaseUrl, ZELO_PLATFORM_DATABASE_URL: databaseUrl });
  if (!observed.checked || observed.state !== 'empty') throw Error('restore_target_empty_not_verified');
}
function fileInventory(root) {
  files.ordinary(root, true);
  const result = []; let size = 0;
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const absolute = path.join(directory, entry.name), relative = path.relative(root, absolute).split(path.sep).join('/');
      files.relativeFile(root, relative);
      if (entry.isSymbolicLink()) throw Error('backup_linked_file');
      if (entry.isDirectory()) walk(absolute);
      else if (entry.isFile()) {
        const bytes = files.read(absolute, FILE_LIMIT), stat = fs.statSync(absolute);
        size += bytes.length;
        if (size > FILE_LIMIT || result.length >= 4096 || stat.nlink !== 1) throw Error('backup_file_limit');
        result.push({ path: relative, bytes: bytes.length, sha256: hash(bytes), data: bytes.toString('base64') });
      } else throw Error('backup_file_kind');
    }
  };
  walk(root);
  return result;
}
function seal(payload, secret) {
  const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', secret, iv);
  cipher.setAAD(MAGIC);
  const bytes = Buffer.from(JSON.stringify(payload));
  if (bytes.length > LIMIT - 100) throw Error('backup_size_limit');
  const encrypted = Buffer.concat([cipher.update(bytes), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), encrypted]);
}
function unseal(bytes, secret) {
  if (bytes.length > LIMIT || bytes.length < MAGIC.length + 29 || !bytes.subarray(0, MAGIC.length).equals(MAGIC)) throw Error('backup_format');
  const iv = bytes.subarray(MAGIC.length, MAGIC.length + 12), tag = bytes.subarray(MAGIC.length + 12, MAGIC.length + 28);
  const decipher = createDecipheriv('aes-256-gcm', secret, iv);
  decipher.setAAD(MAGIC); decipher.setAuthTag(tag);
  const payload = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(MAGIC.length + 28)), decipher.final()]).toString('utf8'));
  if (payload.format !== 'zelo-consistent-backup-1' || payload.engine !== 'postgresql' || payload.serverMajor !== 17
    || typeof payload.sourceSchema !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,62}$/u.test(payload.sourceSchema) || payload.source?.profile !== 'platform-only'
    || !Array.isArray(payload.files) || payload.files.length > 4096 || !Array.isArray(payload.tables)
    || !files.HASH.test(payload.dataSha256) || !files.HASH.test(payload.migrationsSha256)
    || !Number.isFinite(Date.parse(payload.pointInTime)) || !Number.isFinite(Date.parse(payload.expiresAt))
    || payload.dispatch !== 'stopped_by_maintainer' || payload.consistency !== 'postgres_snapshot_and_stable_files') throw Error('backup_payload');
  maintenance(payload.maintenanceReference);
  const sql = Buffer.from(payload.sql, 'base64');
  if (sql.length > postgres.MAX_BYTES || hash(sql) !== payload.sqlSha256) throw Error('backup_sql_digest');
  const seen = new Set(); let total = 0;
  for (const entry of payload.files) {
    if (typeof entry.path !== 'string' || seen.has(entry.path) || typeof entry.data !== 'string') throw Error('backup_files');
    // 路径在实际写入根下还会复核；这里仅规范相对文件名，拒绝隐式目录或环境文件。
    files.relativeFile(process.cwd(), entry.path);
    seen.add(entry.path);
    const content = Buffer.from(entry.data, 'base64'); total += content.length;
    if (entry.bytes !== content.length || hash(content) !== entry.sha256 || total > FILE_LIMIT) throw Error('backup_file_digest');
  }
  return payload;
}
function writeNew(file, bytes) {
  if (!path.isAbsolute(file)) throw Error('backup_absolute_output');
  files.ordinary(path.dirname(file), true);
  const fd = fs.openSync(file, 'wx', 0o600), identity = fs.fstatSync(fd);
  let completed = false;
  try {
    try { fs.writeFileSync(fd, bytes); fs.fsyncSync(fd); completed = true; }
    finally { fs.closeSync(fd); }
  } catch (error) {
    if (!completed) {
      const current = fs.lstatSync(file), partial = files.read(file, LIMIT);
      if (current.dev === identity.dev && current.ino === identity.ino && partial.equals(bytes.subarray(0, partial.length))) fs.unlinkSync(file);
    }
    throw error;
  }
  if (!files.read(file, LIMIT).equals(bytes)) throw Error('backup_write_unconfirmed');
}
const summary = (payload, digest) => ({ format: payload.format, engine: payload.engine, serverMajor: payload.serverMajor, sha256: digest, source: payload.source,
  pointInTime: payload.pointInTime, expiresAt: payload.expiresAt, tables: payload.tables.length,
  files: payload.files.length, fileBytes: payload.files.reduce((n, item) => n + item.bytes, 0),
  consistency: payload.consistency, maintenanceReference: payload.maintenanceReference,
  dispatch: payload.dispatch, restored: false, keysIncluded: false });

async function backup(options, environment = process.env) {
  const source = fixedSource(options.root), secret = key(environment), reference = maintenance(options.maintenance);
  const config = postgres.configuration(environment.PLATFORM_BACKUP_DATABASE_URL);
  if (options.quiesced !== true) throw Error('maintenance_stop_required');
  if (files.inside(options.files, options.output) || files.inside(options.files, options.root)
    || files.inside(options.root, options.files)) throw Error('backup_paths_overlap');
  await installation(options.root, environment.PLATFORM_BACKUP_DATABASE_URL, environment);
  const tables = await postgres.inventory(config);
  if (!tables.includes('_prisma_migrations')) throw Error('original_ledger_required');
  const payload = await postgres.withReadLock(config, tables, async locked => {
    const first = fileInventory(options.files), pointInTime = new Date().toISOString();
    const dataSha256 = await postgres.dataFingerprint(locked);
    const sql = await postgres.dump(locked), migrationsSha256 = await postgres.migrationFingerprint(locked);
    const after = fileInventory(options.files);
    if (dataSha256 !== await postgres.dataFingerprint(locked) || !isDeepStrictEqual(first, after) || !isDeepStrictEqual(tables, await postgres.inventory(config))) throw Error('backup_consistency_changed');
    return { format: 'zelo-consistent-backup-1', engine: 'postgresql', serverMajor: 17, source, sourceDatabase: config.database, sourceSchema: config.schema, sourceIdentity: config.identity,
      maintenanceReference: reference, dispatch: 'stopped_by_maintainer', consistency: 'postgres_snapshot_and_stable_files', pointInTime,
      expiresAt: new Date(Date.parse(pointInTime) + 7 * 86400000).toISOString(), tables, dataSha256, migrationsSha256,
      sql: sql.toString('base64'), sqlSha256: hash(sql), files: first };
  });
  const bytes = seal(payload, secret); writeNew(options.output, bytes);
  return { ...summary(payload, hash(bytes)), bytes: bytes.length };
}
function inspect(options, environment = process.env) {
  const bytes = files.read(options.input, LIMIT);
  if (hash(bytes) !== options.sha256) throw Error('backup_digest_changed');
  return { bytes, payload: unseal(bytes, key(environment)) };
}
async function restore(options, environment = process.env) {
  const started = performance.now();
  if (options.isolated !== true) throw Error('isolated_restore_required');
  const { payload } = inspect(options, environment), source = fixedSource(options.root);
  if (!isDeepStrictEqual(source, payload.source)) throw Error('incompatible_restore_application');
  if (Date.parse(payload.expiresAt) <= Date.now()) throw Error('backup_expired');
  maintenance(options.maintenance);
  const raw = environment.PLATFORM_RESTORE_DATABASE_URL;
  resolveDedicatedTarget(raw);
  const config = postgres.configuration(raw);
  if (config.identity === payload.sourceIdentity || config.database === payload.sourceDatabase) throw Error('restore_source_forbidden');
  if (config.schema !== payload.sourceSchema) throw Error('restore_schema_mismatch');
  await emptyInstallation(options.root, raw, environment);
  await postgres.requireEmpty(config);
  files.ordinary(options.files, true);
  if (fs.readdirSync(options.files).length) throw Error('restore_files_not_empty');
  const validatedAt = performance.now();
  const sql = rewriteBackupForTarget(assertPostgresDump(Buffer.from(payload.sql, 'base64')), payload.sourceDatabase, config.database);
  // 命令/连接失应答不自动重试；目标视为部分恢复，须另行核原内容，不覆盖或补发。
  await postgres.restoreDump(config, sql);
  if (!isDeepStrictEqual(await postgres.inventory(config), payload.tables)
    || await postgres.migrationFingerprint(config) !== payload.migrationsSha256
    || await postgres.dataFingerprint(config) !== payload.dataSha256) throw Error('restore_original_data_mismatch');
  for (const entry of payload.files) {
    const destination = files.relativeFile(options.files, entry.path);
    fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
    writeNew(destination, Buffer.from(entry.data, 'base64'));
  }
  if (!isDeepStrictEqual(fileInventory(options.files), payload.files)) throw Error('restore_files_mismatch');
  await installation(options.root, raw, environment);
  // 原账/文件核同后才停用恢复入口；操作/unknown/动作键与SecretBox材料不改，目标网络仍由维护者隔离。
  const accessIsolation = await postgres.isolateRestoredAccess(config, payload.tables);
  return { format: 'zelo-isolated-restore-1', state: 'restored_pending_application_verification', source,
    backupSha256: options.sha256, pointInTime: payload.pointInTime, elapsedMs: Math.round(performance.now() - started),
    validationMs: Math.round(validatedAt - started), materialRestoreMs: Math.round(performance.now() - validatedAt),
    originalData: 'matched_before_access_isolation', files: 'byte_matched', sessions: 'revoked', accessIsolation,
    externalDispatch: 'not_started', originalUnknown: 'preserved_no_replay',
    installation: 'original_ledger_physical_and_account_verified',
    required: ['new_login_and_current_authorization', 'secret_box_decryption',
      'authorized_file_read', 'original_operation_result_read', 'isolated_host_network_and_workers'] };
}
function argsFor(args) {
  const [command, ...rest] = args, options = {};
  if (!['backup', 'inspect', 'restore'].includes(command)) throw Error('usage');
  for (let i = 0; i < rest.length; i++) {
    const key = rest[i].replace(/^--/, '');
    if (Object.hasOwn(options, key)) throw Error('usage');
    if (['quiesced', 'isolated'].includes(key)) { options[key] = true; continue; }
    if (!['root', 'files', 'output', 'input', 'sha256', 'maintenance'].includes(key) || !rest[i + 1] || rest[i + 1].startsWith('--')) throw Error('usage');
    options[key] = rest[++i];
  }
  const required = command === 'backup' ? ['root', 'files', 'output', 'maintenance', 'quiesced']
    : command === 'restore' ? ['root', 'files', 'input', 'sha256', 'maintenance', 'isolated'] : ['input', 'sha256'];
  if (Object.keys(options).length !== required.length || required.some(key => !options[key])
    || ['root', 'files', 'output', 'input'].some(key => options[key] && !path.isAbsolute(options[key]))
    || options.sha256 && !files.HASH.test(options.sha256)) throw Error('usage');
  return { command, options };
}
async function main(args = process.argv.slice(2)) {
  if (args.length === 1 && args[0] === '--help') {
    console.log(`node scripts/ops/platform-backup.cjs backup --root <固定归档根> --files <独占文件根> --output <新加密包> --maintenance <批准引用> --quiesced
node scripts/ops/platform-backup.cjs inspect --input <加密包> --sha256 <固定摘要>
node scripts/ops/platform-backup.cjs restore --root <完全同版归档根> --files <独占空文件根> --input <加密包> --sha256 <固定摘要> --maintenance <批准引用> --isolated
仅Linux/macOS/Windows、Node22.12～24、PostgreSQL17客户端，零Core公共schema。密钥只从PLATFORM_BACKUP_KEY读取；源/目标连接分别从PLATFORM_BACKUP_DATABASE_URL/PLATFORM_RESTORE_DATABASE_URL读取，不读.env。
先停止应用写入/worker/外部派发；文件最多4096个/64MiB，SQL最多64MiB，加密包最多192MiB/保留7天。恢复只允许专用空目标，失应答不自动重试。
恢复后旧会话撤销；已安装的automation暂停、联邦流程/票据作废并停用提供方、Webhook连接停用。应用不自动启动；登录/解密/权限/文件及原结果须继续核对。备份与原SecretBox密钥单独保管。`); return 0;
  }
  try {
    const [major, minor] = process.versions.node.split('.').map(Number);
    if (!['linux', 'darwin', 'win32'].includes(process.platform) || major < 22 || major > 24 || major === 22 && minor < 12) throw Error('unsupported_runtime');
    const { command, options } = argsFor(args);
    const result = command === 'backup' ? await backup(options) : command === 'restore' ? await restore(options)
      : summary(inspect(options).payload, options.sha256);
    console.log(JSON.stringify(result, null, 2)); return 0;
  } catch (error) {
    const reason = /^(?:backup|restore|original|postgres|incompatible|maintenance|isolated|unsupported)_[a-z_]{1,70}$/u.test(error?.message ?? '')
      ? error.message : 'operation_unconfirmed';
    console.error(JSON.stringify({ state: 'unknown', reason, retryable: false,
      repair: '核固定来源、独占空目标、维护停写/停派发、密钥、大小及原账；若已导入请保留目标按原内容核对，不自动重跑。' })); return 2;
  }
}
if (require.main === module) main().then(code => { process.exitCode = code; });
module.exports = { fixedSource, fileInventory, seal, unseal, backup, inspect, restore, argsFor, main };
