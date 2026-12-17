'use strict';
/** 普通源码准备文件的有界发布与恢复。只保全本次将改动的字节；不保存业务数据、
 * 不改原 Core TGZ、不执行迁移。失败记录存在时，其他原入口必须先拒绝使用半成品。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const pack = require('./package-rental-host.cjs');
const deployment = 'apps/rental-api/prisma-development/';
const lockFile = deployment + 'core.deployment.lock.json';
const receiptFile = 'output/development/workspace.json';
const pendingDirectory = 'output/.tmp/development-workspace-publication';
const journalName = 'publication.json', stageName = 'replacement.tmp', directoryLogName = 'directories.jsonl';
const limit = 32 * 1024 * 1024, totalLimit = 128 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const same = (left, right) => left === null ? right === null : right !== null && left.equals(right);
const code = error => error?.code;

function stat(file) {
  try { return fs.lstatSync(file); } catch (error) { if (code(error) === 'ENOENT') return; throw error; }
}
function destination(directory, file) {
  if (file !== receiptFile && !/^apps\/rental-api\/prisma-development\/(?:core\.deployment\.lock\.json|schema\.prisma|migrations\/migration_lock\.toml|migrations\/[a-zA-Z0-9_.-]+\/migration\.sql)$/u.test(file))
    throw Error('普通准备恢复只允许原部署材料与源码收据');
  const target = path.resolve(directory, file), relative = path.relative(directory, target);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    throw Error('普通准备恢复路径越界');
  return target;
}
function directoryDestination(directory, file) {
  if (typeof file !== 'string' || !/^apps\/rental-api\/prisma-development(?:\/migrations(?:\/[a-zA-Z0-9_.-]+)?)?$/u.test(file)
    || file.split('/').some(part => part === '.' || part === '..')) throw Error('普通准备只管理本次部署目录');
  return path.dirname(destination(directory, file + (file.includes('/migrations/') ? '/migration.sql'
    : file.endsWith('/migrations') ? '/migration_lock.toml' : '/schema.prisma')));
}
const directoryIdentity = value => ({ dev: value.dev, ino: value.ino, birthtimeMs: value.birthtimeMs });
const matchesDirectory = (value, identity) => Boolean(value?.isDirectory() && !value.isSymbolicLink() && identity
  && value.dev === identity.dev && value.ino === identity.ino && value.birthtimeMs === identity.birthtimeMs);

function missingDirectories(directory, files) {
  const missing = new Set();
  for (const { file } of files) {
    let parent = path.dirname(destination(directory, file));
    while (!stat(parent)) {
      const relative = path.relative(directory, parent).split(path.sep).join('/');
      directoryDestination(directory, relative);
      missing.add(relative);
      parent = path.dirname(parent);
    }
    pack.ordinaryDirectories(parent);
  }
  return [...missing].sort((left, right) => left.length - right.length || left.localeCompare(right));
}

function readDirectoryLog(directory, pending, journalSha256, directories, embedded) {
  const file = path.join(pending, directoryLogName), identities = new Map();
  const external = stat(file) ? pack.readOrdinary(file, limit) : null;
  if (embedded !== undefined && external && !external.equals(embedded)) throw Error('普通准备的目录身份旁文件与主记录不同');
  const bytes = embedded ?? external;
  if (!bytes) return { bytes: null, identities };
  const text = bytes.toString('utf8');
  if (!text.endsWith('\n')) throw Error('普通准备目录身份记录未完整写入，保持原位');
  const [header, ...entries] = text.trimEnd().split('\n').map(line => JSON.parse(line));
  if (!header || Object.keys(header).sort().join(',') !== 'format,journalSha256'
    || header.format !== 'zelo-source-preparation-directories-1' || header.journalSha256 !== journalSha256)
    throw Error('普通准备目录身份记录与原发布记录不同');
  for (const entry of entries) {
    if (!entry || Object.keys(entry).sort().join(',') !== 'birthtimeMs,dev,file,ino'
      || !directories.includes(entry.file) || identities.has(entry.file)
      || ![entry.dev, entry.ino, entry.birthtimeMs].every(value => Number.isFinite(value) && value >= 0))
      throw Error('普通准备目录身份记录无效');
    directoryDestination(directory, entry.file);
    identities.set(entry.file, directoryIdentity(entry));
  }
  return { bytes, identities };
}
function parents(directory, create = false) {
  if (stat(directory)) { pack.ordinaryDirectories(directory); return; }
  const parent = path.dirname(directory);
  if (parent === directory) throw Error('普通准备缺少工作区根');
  parents(parent, create);
  if (create) { fs.mkdirSync(directory); pack.ordinaryDirectories(directory); }
}
function read(directory, file) {
  const target = destination(directory, file);
  parents(path.dirname(target));
  return stat(target) ? pack.readOrdinary(target, limit) : null;
}
function pendingPath(directory) { return path.join(directory, pendingDirectory); }
function hasPending(directory) {
  const pending = pendingPath(directory);
  parents(path.dirname(pending));
  if (!stat(pending)) return false;
  pack.ordinaryDirectories(pending);
  // 进程可能在创建目录后、写记录前，或成功移除记录后退出。空目录没有发布内容；
  // 下一生产者仍须用 wx 独占创建记录，不能把目录存在当作持有写权。
  return fs.readdirSync(pending).length !== 0;
}
function requireNoPendingSourcePublication(directory) {
  if (hasPending(directory))
    throw Error('普通源码准备有未完成发布，先运行 recover-source-preparation --check：' + pendingPath(directory));
}
function ownerRunning(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (code(error) === 'ESRCH') return false; throw Error('无法确认原准备进程已经退出'); }
}
function decode(value, optional) {
  if (optional && value === null) return null;
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'base64,sha256'
    || typeof value.base64 !== 'string' || !/^[a-f0-9]{64}$/u.test(value.sha256 ?? '')) throw Error('普通准备恢复字节记录无效');
  const bytes = Buffer.from(value.base64, 'base64');
  if (!bytes.length || bytes.length > limit || bytes.toString('base64') !== value.base64 || hash(bytes) !== value.sha256)
    throw Error('普通准备恢复字节或摘要不同');
  return bytes;
}
function inspect(directory) {
  const pending = pendingPath(directory);
  pack.ordinaryDirectories(pending);
  if (fs.readdirSync(pending).some(name => ![journalName, stageName, directoryLogName].includes(name)))
    throw Error('普通准备恢复目录含未登记材料，保持原位');
  const bytes = pack.readOrdinary(path.join(pending, journalName), totalLimit);
  const journal = JSON.parse(bytes);
  const sealed = journal?.format === 'zelo-source-preparation-publication-3';
  const trackedDirectories = sealed || journal?.format === 'zelo-source-preparation-publication-2';
  if (!journal || typeof journal !== 'object'
    || Object.keys(journal).sort().join(',') !== (sealed ? 'directories,directoryJournalSha256,directoryLog,files,format,ownerPid,sourceRoot'
      : trackedDirectories ? 'directories,files,format,ownerPid,sourceRoot' : 'files,format,ownerPid,sourceRoot')
    || !['zelo-source-preparation-publication-1', 'zelo-source-preparation-publication-2', 'zelo-source-preparation-publication-3'].includes(journal.format)
    || sealed && !/^[a-f0-9]{64}$/u.test(journal.directoryJournalSha256 ?? '') || journal.sourceRoot !== directory
    || !Number.isSafeInteger(journal.ownerPid) || journal.ownerPid < 1 || !Array.isArray(journal.files)
    || journal.files.length < 2 || journal.files.length > 20000) throw Error('普通准备恢复记录不属于当前工作区');
  const seen = new Set();
  const files = journal.files.map(item => {
    if (!item || typeof item !== 'object' || Object.keys(item).sort().join(',') !== 'after,before,file')
      throw Error('普通准备恢复文件记录无效');
    destination(directory, item?.file);
    if (seen.has(item.file)) throw Error('普通准备恢复文件重复');
    seen.add(item.file);
    const before = decode(item.before, true), after = decode(item.after);
    if (item.file.endsWith('/migration.sql') && before !== null && !before.equals(after))
      throw Error('普通准备恢复不能改写原迁移');
    return { file: item.file, before, after };
  });
  const lock = files.find(item => item.file === lockFile), receipt = files.find(item => item.file === receiptFile);
  if (!lock || !receipt || (lock.before === null) !== (receipt.before === null)
    || files.at(-2) !== lock || files.at(-1) !== receipt) throw Error('普通准备恢复缺少同一对锁与收据或发布顺序不同');
  const { parseSourceDevelopmentReceipt } = require('./rental-platform-baseline.cjs');
  parseSourceDevelopmentReceipt(directory, lock.after, receipt.after);
  if (lock.before) parseSourceDevelopmentReceipt(directory, lock.before, receipt.before);
  const directories = trackedDirectories ? journal.directories : [];
  if (!Array.isArray(directories) || directories.length > files.length * 3 || new Set(directories).size !== directories.length)
    throw Error('普通准备缺少准确的新建目录记录');
  for (const file of directories) {
    directoryDestination(directory, file);
    if (!files.some(item => item.before === null && item.file.startsWith(file + '/'))
      || files.some(item => item.before !== null && item.file.startsWith(file + '/')))
      throw Error('普通准备新建目录与原文件状态冲突');
  }
  const directoryLog = readDirectoryLog(directory, pending, sealed ? journal.directoryJournalSha256 : hash(bytes),
    directories, sealed ? decode(journal.directoryLog) : undefined);
  const conflicts = files.filter(item => { const current = read(directory, item.file); return !same(current, item.before) && !same(current, item.after); });
  const directoryConflicts = directories.filter(file => {
    const current = stat(directoryDestination(directory, file));
    return current && !matchesDirectory(current, directoryLog.identities.get(file));
  });
  return { pending, bytes, files, directories, directoryLog, trackedDirectories, sealed, ownerPid: journal.ownerPid,
    conflicts: [...conflicts.map(item => item.file), ...directoryConflicts], sha256: hash(bytes) };
}
function unchangedJournal(record) {
  if (!pack.readOrdinary(path.join(record.pending, journalName), totalLimit).equals(record.bytes))
    throw Error('普通准备恢复记录已被修改，停止写入');
  const file = path.join(record.pending, directoryLogName);
  const external = stat(file) ? pack.readOrdinary(file, limit) : null;
  if (!same(external, record.directoryLog.bytes) && !(record.sealed && external === null))
    throw Error('普通准备目录身份记录已变化，停止写入');
}
function sealedJournal(record) {
  if (record.sealed) return record.bytes;
  return Buffer.from(JSON.stringify({ ...JSON.parse(record.bytes), format: 'zelo-source-preparation-publication-3',
    directoryJournalSha256: record.sha256,
    directoryLog: { base64: record.directoryLog.bytes.toString('base64'), sha256: hash(record.directoryLog.bytes) } }) + '\n');
}
function syncFile(file) {
  const descriptor = fs.openSync(file, 'r+');
  try { fs.fsyncSync(descriptor); } finally { fs.closeSync(descriptor); }
}
function clearStage(record) {
  unchangedJournal(record);
  const file = path.join(record.pending, stageName);
  const before = stat(file);
  if (!before) return;
  if (!before.isFile() || before.isSymbolicLink() || before.size > totalLimit)
    throw Error('普通准备暂存文件身份或大小无效，保持原位');
  // 强制退出可能发生在 open(wx) 与首次 write 之间。空前缀仅适用于
  // 已核发布记录的 replacement.tmp，不放宽锁、schema 或包的非空要求。
  const bytes = before.size === 0 ? Buffer.alloc(0) : pack.readOrdinary(file, totalLimit);
  // 原子替换之前中断，只可能留下某次写入的完整字节或前缀；未知内容不删除。
  const possible = record.files.flatMap(item => [item.before, item.after]);
  if (record.directoryLog.bytes) possible.push(sealedJournal(record));
  if (!possible.some(value => value !== null && bytes.length <= value.length && value.subarray(0, bytes.length).equals(bytes)))
    throw Error('普通准备暂存文件已变化，保持原位');
  const current = stat(file);
  if (!current?.isFile() || current.isSymbolicLink() || current.dev !== before.dev || current.ino !== before.ino
    || current.birthtimeMs !== before.birthtimeMs || current.mtimeMs !== before.mtimeMs || current.ctimeMs !== before.ctimeMs
    || current.size !== bytes.length) throw Error('普通准备暂存文件在清理核对期间变化，保持原位');
  fs.unlinkSync(file);
}
function ensureTargetParent(directory, record, parent) {
  const relative = path.relative(directory, parent).split(path.sep).join('/');
  const current = stat(parent);
  if (current) {
    pack.ordinaryDirectories(parent);
    if (record.directories.includes(relative) && !matchesDirectory(current, record.directoryLog.identities.get(relative)))
      throw Error('普通准备目录已被其他写入者接手：' + relative);
    return;
  }
  if (!record.directories.includes(relative) || record.directoryLog.identities.has(relative))
    throw Error('原准备目录缺失或本次新目录已被移除：' + relative);
  directoryDestination(directory, relative);
  ensureTargetParent(directory, record, path.dirname(parent));
  unchangedJournal(record);
  fs.mkdirSync(parent);
  const identity = directoryIdentity(fs.lstatSync(parent));
  const entry = Buffer.from(JSON.stringify({ file: relative, ...identity }) + '\n');
  const log = path.join(record.pending, directoryLogName), before = record.directoryLog.bytes;
  const after = before ? Buffer.concat([before, entry]) : Buffer.from(JSON.stringify({
    format: 'zelo-source-preparation-directories-1', journalSha256: record.sha256 }) + '\n' + entry.toString('utf8'));
  if (after.length > limit) throw Error('普通准备目录身份记录超过上限');
  unchangedJournal(record);
  if (before) {
    const descriptor = fs.openSync(log, 'a');
    try { fs.writeFileSync(descriptor, entry); fs.fsyncSync(descriptor); }
    finally { fs.closeSync(descriptor); }
  } else { pack.writeExclusiveMaterial(log, after, limit); syncFile(log); }
  if (!pack.readOrdinary(log, limit).equals(after) || !matchesDirectory(stat(parent), identity))
    throw Error('普通准备目录身份记录落盘后变化');
  record.directoryLog.bytes = after;
  record.directoryLog.identities.set(relative, identity);
}
function replace(directory, record, item, expected, bytes) {
  unchangedJournal(record);
  const target = destination(directory, item.file);
  if (!same(read(directory, item.file), expected)) throw Error('普通准备目标已被其他写入者修改：' + item.file);
  if (same(expected, bytes)) return;
  for (const parent of record.directories.filter(file => item.file.startsWith(file + '/'))) {
    const current = stat(directoryDestination(directory, parent));
    if (current && !matchesDirectory(current, record.directoryLog.identities.get(parent)))
      throw Error('普通准备目标的目录身份已变化：' + parent);
  }
  if (bytes === null) { fs.unlinkSync(target); return; }
  ensureTargetParent(directory, record, path.dirname(target));
  const stage = path.join(record.pending, stageName);
  pack.writeExclusiveMaterial(stage, bytes, limit);
  syncFile(stage);
  if (!same(read(directory, item.file), expected)) throw Error('普通准备替换前目标变化：' + item.file);
  fs.renameSync(stage, target);
  if (!same(read(directory, item.file), bytes)) throw Error('普通准备替换回读不一致：' + item.file);
}
function finish(record) {
  unchangedJournal(record);
  clearStage(record);
  if (fs.readdirSync(record.pending).some(name => ![journalName, directoryLogName].includes(name))) throw Error('普通准备恢复目录含其他材料，保持原位');
  const journal = path.join(record.pending, journalName), log = path.join(record.pending, directoryLogName);
  // 主记录仍存在时，目录身份不能先被清掉。先原子替换成自包含记录；
  // 中断发生在替换前用原旁文件恢复，发生在替换后则从主记录恢复。
  if (record.directoryLog.bytes && !record.sealed) {
    const bytes = sealedJournal(record), stage = path.join(record.pending, stageName);
    pack.writeExclusiveMaterial(stage, bytes, totalLimit);
    syncFile(stage);
    unchangedJournal(record);
    fs.renameSync(stage, journal);
    if (!pack.readOrdinary(journal, totalLimit).equals(bytes)) throw Error('普通准备主记录合并目录身份后回读不同');
    record.bytes = bytes;
    record.sha256 = hash(bytes);
    record.sealed = true;
  }
  try {
    if (stat(log)) fs.unlinkSync(log);
    fs.unlinkSync(journal);
    fs.rmdirSync(record.pending);
  }
  catch (error) {
    // 清理失败保留原恢复记录，不能把未完成的发布称为成功。
    // 目录身份已并入主记录，不再重建旁文件，避免向后继发布的目录写入旧身份。
    if (!stat(journal)) pack.writeExclusiveMaterial(journal, record.bytes, totalLimit);
    throw error;
  }
}
function rollback(directory, record) {
  unchangedJournal(record);
  if (record.conflicts.length) throw Error('普通准备文件已变化，拒绝覆盖：' + record.conflicts.join(', '));
  clearStage(record);
  for (const item of [...record.files].reverse()) {
    const current = read(directory, item.file);
    if (!same(current, item.before)) replace(directory, record, item, item.after, item.before);
  }
  if (record.files.some(item => !same(read(directory, item.file), item.before))) throw Error('普通准备原文件恢复回读不一致');
  // 仅删除记录为原先不存在且身份未变的本次空目录；rmdir 不递归，不跟随链接。
  for (const file of [...record.directories].sort((left, right) => right.length - left.length)) {
    const target = directoryDestination(directory, file), current = stat(target);
    if (!current) continue;
    unchangedJournal(record);
    pack.ordinaryDirectories(path.dirname(target));
    if (!matchesDirectory(current, record.directoryLog.identities.get(file))) throw Error('本次新目录身份无法核定，保持原位：' + file);
    fs.rmdirSync(target);
  }
  if (!record.trackedDirectories && record.files.some(item => item.before === null && item.file.endsWith('/migration.sql')
    && stat(path.dirname(destination(directory, item.file)))))
    throw Error('旧发布记录未保全新迁移目录身份，不能将残留目录当作已恢复');
  finish(record);
}

/** 只消费原准备工厂已经核验并保全归档的文件。前置核原锁，后置核同次源码和包；
 * 后置不再要求旧锁仍在，已发布文件仍由本入口逐字节回读。 */
function publishSourcePreparation(directory, prepared, receipt, requireUnchanged, requirePublishedSources) {
  if (typeof requireUnchanged !== 'function' || typeof requirePublishedSources !== 'function')
    throw Error('普通准备发布须提供同次源码和原材料的前后核验');
  directory = path.resolve(directory);
  requireNoPendingSourcePublication(directory);
  const desired = new Map([...prepared].filter(([file]) => file !== 'core.deployment.lock.json')
    .map(([file, bytes]) => [deployment + file, Buffer.from(bytes)]));
  desired.set(lockFile, Buffer.from(prepared.get('core.deployment.lock.json')));
  desired.set(receiptFile, Buffer.from(JSON.stringify(receipt, null, 2) + '\n'));
  const encode = bytes => bytes === null ? null : { sha256: hash(bytes), base64: bytes.toString('base64') };
  const files = [...desired].map(([file, after]) => ({ file, before: read(directory, file), after }))
    .filter(item => item.file === lockFile || item.file === receiptFile || !same(item.before, item.after));
  const journal = Buffer.from(JSON.stringify({ format: 'zelo-source-preparation-publication-2', sourceRoot: directory,
    directories: missingDirectories(directory, files),
    ownerPid: process.pid, files: files.map(item => ({ file: item.file, before: encode(item.before), after: encode(item.after) })) }) + '\n');
  if (journal.length > totalLimit || files.some(item => item.after.length > limit)) throw Error('普通准备恢复记录超过上限');
  requireUnchanged();
  const pending = pendingPath(directory);
  parents(pending, true);
  try { pack.writeExclusiveMaterial(path.join(pending, journalName), journal, totalLimit); syncFile(path.join(pending, journalName)); }
  catch (error) { if (!fs.readdirSync(pending).length) fs.rmdirSync(pending); throw error; }
  try {
    const record = inspect(directory);
    if (record.conflicts.length) throw Error('普通准备发布前目标变化：' + record.conflicts.join(', '));
    requireUnchanged();
    for (const item of record.files) replace(directory, record, item, item.before, item.after);
    // 在锁与收据对外可用前复验，不能等外层 build 退出才发现发布期间源码保存。
    requirePublishedSources();
    if ([...desired].some(([file, bytes]) => !same(read(directory, file), bytes))) throw Error('普通准备发布回读不一致');
    const migrations = [...prepared].flatMap(([file, bytes]) => {
      const name = /^migrations\/([^/]+)\/migration\.sql$/u.exec(file)?.[1];
      return name ? [{ migrationName: name, checksum: hash(bytes) }] : [];
    });
    const published = require('./rental-platform-baseline.cjs').readPreparedData(path.join(directory, deployment), migrations);
    if (published.size !== prepared.size || [...prepared].some(([file, bytes]) => !published.get(file)?.equals(Buffer.from(bytes))))
      throw Error('普通准备目录与本次工厂输出不同');
    for (const parent of record.directories) if (!matchesDirectory(stat(directoryDestination(directory, parent)), record.directoryLog.identities.get(parent)))
      throw Error('普通准备完成前新建目录身份已变化：' + parent);
    finish(record);
  } catch (error) {
    try {
      const record = inspect(directory);
      const currentJournal = JSON.parse(record.bytes);
      if (record.sealed) {
        currentJournal.format = 'zelo-source-preparation-publication-2';
        delete currentJournal.directoryJournalSha256;
        delete currentJournal.directoryLog;
      }
      if (!isDeepStrictEqual(currentJournal, JSON.parse(journal)) || record.ownerPid !== process.pid)
        throw Error('普通准备发布已被另一进程接手');
      rollback(directory, record);
    }
    catch (cleanup) { throw new AggregateError([error, cleanup],
      '普通准备发布失败且未能完整恢复；停止使用该准备目录，运行 recover-source-preparation --check', { cause: error }); }
    throw Error('普通准备发布失败，原锁、收据及改动文件已恢复；保存完成后重新运行 prepare', { cause: error });
  }
}

function recoverSourcePreparation(directory, { rollback: restore = false, journalSha256 } = {}) {
  directory = path.resolve(directory);
  if (!hasPending(directory)) return { status: 'no-pending-source-preparation', database: 'not_checked' };
  const record = inspect(directory), running = ownerRunning(record.ownerPid);
  const summary = { status: 'source-preparation-pending', journalSha256: record.sha256,
    file: path.join(record.pending, journalName), ownerRunning: running, conflicts: record.conflicts,
    changedFiles: record.files.length, createdDirectories: record.directories,
    directoriesSha256: record.directoryLog.bytes ? hash(record.directoryLog.bytes) : null, database: 'not_checked' };
  if (!restore) return summary;
  if (journalSha256 !== record.sha256) throw Error('恢复须使用本次 --check 返回的完整 journal SHA-256');
  if (running) throw Error('原准备进程仍存在，拒绝并行恢复');
  rollback(directory, record);
  return { ...summary, status: 'previous-source-preparation-restored', ownerRunning: false };
}

module.exports = { requireNoPendingSourcePublication, publishSourcePreparation, recoverSourcePreparation };
