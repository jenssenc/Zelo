'use strict';
/** 保存普通源码准备器当次真实 TGZ，供原锁转换使用；不重算历史 pin、不补写旧收据。
 * 归档按内容去重，登记复用正式包索引。完整原包是恢复材料，不作为可发布底座或运行就绪证明。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { isDeepStrictEqual } = require('node:util');
const archiveDirectory = 'output/development/core-archives';
const indexLimit = 8 * 1024 * 1024;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const entryFor = pin => ({ reference: `${pin.manifest.id}-${pin.sha256}`, file: `${pin.manifest.id}-${pin.sha256}.tgz`,
  artifact: { kind: 'core', pin } });
const indexFileFor = lockBytes => `${archiveDirectory}/index-${hash(lockBytes)}.json`;
function contracts(directory) {
  const read = createRequire(path.join(directory, 'package.json'));
  return { ...read('@rental-os/core-contracts'), ...read('@rental-os/core-contracts/archive'),
    ...read('@rental-os/core-contracts/package'), ...read('@rental-os/platform-core-host/core-package-preflight') };
}

/** 旧收据没有归档声明时保持旧路径；存在声明就须核原索引，不能从目录猜测另一包。 */
function readSourceCoreArchiveLocations(directory, lockBytes, previous, receipt) {
  if (receipt.coreArchives === undefined) return new Map();
  const record = receipt.coreArchives, file = indexFileFor(lockBytes);
  if (!record || !isDeepStrictEqual(Object.keys(record).sort(), ['file', 'sha256']) || record.file !== file
    || !/^[a-f0-9]{64}$/u.test(record.sha256 ?? '')) throw Error('开发原包登记未绑定当前原锁');
  const pack = require('./package-rental-host.cjs'), api = contracts(directory);
  const bytes = pack.readOrdinary(path.join(directory, file), indexLimit);
  const index = api.CorePackageArchiveIndexSchema.parse(JSON.parse(bytes));
  if (hash(bytes) !== record.sha256
    || !isDeepStrictEqual(index, { format: 'core-package-archives-1', artifacts: previous.cores.map(entryFor) }))
    throw Error('开发原包索引与当前完整锁、清单或顺序不一致');
  return new Map(index.artifacts.map(item => [item.artifact.pin.manifest.id, path.join(directory, archiveDirectory, item.file)]));
}

/** 只保全刚由正式打包器核出的字节。已有同名材料必须逐字节相同，不覆盖历史材料。 */
function preserveSourceCoreArchives(directory, lockBytes, packages) {
  const pack = require('./package-rental-host.cjs'), api = contracts(directory);
  const lock = api.CoreDeploymentLockSchema.parse(JSON.parse(Buffer.from(lockBytes).toString('utf8')));
  if (lock.dataCapabilities?.length || packages.length !== lock.cores.length
    || !isDeepStrictEqual(packages.map(item => ({ manifest: item.manifest, sha256: item.sha256 })), lock.cores))
    throw Error('开发原包保全须使用同次普通锁的全部真实打包结果');
  const files = new Map();
  for (const [at, pin] of lock.cores.entries()) {
    const bytes = Buffer.from(packages[at].bytes), original = api.readCoreArchive(bytes, pin.sha256);
    const declared = api.corePackageFiles(pin.manifest);
    if (declared.length !== original.files.size || declared.some(file => !original.files.has(file))
      || !isDeepStrictEqual(api.CoreManifestSchema.parse(JSON.parse(Buffer.from(original.files.get('core.manifest.json')).toString('utf8'))), pin.manifest))
      throw Error('开发原包保全的完整文件或清单不同：' + pin.manifest.id);
    files.set(`${archiveDirectory}/${entryFor(pin).file}`, bytes);
  }
  const index = api.CorePackageArchiveIndexSchema.parse({ format: 'core-package-archives-1', artifacts: lock.cores.map(entryFor) });
  const indexBytes = Buffer.from(JSON.stringify(index, null, 2) + '\n'), indexFile = indexFileFor(lockBytes);
  if (indexBytes.length > indexLimit) throw Error('开发原包索引超过读取上限');
  files.set(indexFile, indexBytes);

  // 逐级核普通父目录，不能沿已有链接创建材料。完整归档在后续准备失败时仍供原锁恢复使用。
  pack.ordinaryDirectories(directory);
  let parent = directory;
  for (const part of archiveDirectory.split('/')) {
    parent = path.join(parent, part);
    try { fs.mkdirSync(parent); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    pack.ordinaryDirectories(parent);
  }
  const limit = file => file === indexFile ? indexLimit : api.CORE_ARCHIVE_LIMITS.totalBytes;
  for (const [file, bytes] of files) {
    const absolute = path.join(directory, file);
    if (fs.existsSync(absolute) && !pack.readOrdinary(absolute, limit(file)).equals(bytes))
      throw Error('已保全的开发原包材料变化，拒绝覆盖：' + file);
  }
  for (const [file, bytes] of files) {
    const absolute = path.join(directory, file);
    if (!fs.existsSync(absolute)) pack.writeExclusiveMaterial(absolute, bytes, limit(file));
    if (!pack.readOrdinary(absolute, limit(file)).equals(bytes)) throw Error('开发原包保全回读不一致：' + file);
  }
  return { file: indexFile, sha256: hash(indexBytes) };
}

module.exports = { readSourceCoreArchiveLocations, preserveSourceCoreArchives };
