'use strict';
/** 旧同仓开发锁只记录 Prisma 输入。普通 v1 首次转换与固定前任的继续前进共用原升级计划，
 * 保留原数据、Core 和历史账，并核对普通及 v3 候选的恢复材料。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { isDeepStrictEqual } = require('node:util');
const pack = require('./package-rental-host.cjs');

const root = path.resolve(__dirname, '..');
const legacyDirectory = path.join(root, 'apps/rental-api/prisma-development');
const legacyLock = path.join(legacyDirectory, 'core.deployment.lock.json');
const development = path.join(root, 'output/development');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const platformBaselineFormat = 'zelo-development-platform-baseline-1';
const rentalBaselineFormat = 'zelo-development-rental-baseline-1';
const observationFormat = 'zelo-activation-baseline-observation-1';
const activationContractFile = 'packages/core-contracts/dist/capability-activation.js';
const samePath = (value, expected) => typeof value === 'string' && path.isAbsolute(value) && path.relative(expected, value) === '';
const jsonInput = file => {
  if (path.resolve(file).split(path.sep).some(part => /^\.env(?:\.|$)/iu.test(part)))
    throw Error('安装账与部署锁输入不能是环境配置');
  return pack.readOrdinary(file, 8 * 1024 * 1024);
};

/** 原可变开发收据只证明其锁和完整选择；Prisma 原摘要另由旧底座转换入口核对。 */
function readSourceDevelopmentReceipt(directory = root) {
  require('./development-workspace-publication.cjs').requireNoPendingSourcePublication(directory);
  const lockFile = path.join(directory, 'apps/rental-api/prisma-development/core.deployment.lock.json');
  const recordFile = path.join(directory, 'output/development/workspace.json');
  return parseSourceDevelopmentReceipt(directory, jsonInput(lockFile), jsonInput(recordFile));
}

/** 恢复入口核原始锁／收据快照，沿同一身份合同，不读取半发布的活动记录。 */
function parseSourceDevelopmentReceipt(directory, previousBytes, receiptBytes) {
  const { CoreDeploymentLockSchema } = createRequire(path.join(directory, 'package.json'))('@rental-os/core-contracts');
  const lockFile = path.join(directory, 'apps/rental-api/prisma-development/core.deployment.lock.json');
  const previous = CoreDeploymentLockSchema.parse(JSON.parse(previousBytes)), receipt = JSON.parse(receiptBytes);
  require('./rental-host-lock.cjs').selectActivationHost(previous.cores);
  if (receipt.format !== 'zelo-source-development-1' || receipt.release !== false || !samePath(receipt.sourceRoot, directory)
    || !samePath(receipt.lock, lockFile) || receipt.baseCommit !== previous.platform.source.commit
    || receipt.platform !== previous.platform.versions.platform || !/^[a-f\d]{64}$/u.test(receipt.sourceSha256 ?? '')
    || !Number.isFinite(Date.parse(receipt.generatedAt)) || previous.dataCapabilities?.length
    || !isDeepStrictEqual(receipt.cores, previous.cores.map(({ manifest }) => ({ id: manifest.id, version: manifest.version,
      dataVersion: manifest.data.version, migrations: manifest.data.migrations.length })))
    || !isDeepStrictEqual(receipt.packageSha256, Object.fromEntries(previous.cores.map(({ manifest, sha256 }) => [manifest.id, sha256]))))
    throw Error('旧开发锁缺同工作区原生成记录，或原底座与 Core 选择已经变化');
  const coreArchives = require('./development-core-archives.cjs').readSourceCoreArchiveLocations(directory, previousBytes, previous, receipt);
  return { previous, previousBytes, receiptBytes, receiptSha256: hash(receiptBytes), coreArchives };
}

function readLegacyWorkspace() {
  const record = readSourceDevelopmentReceipt();
  const { previous } = record;
  const prisma = pack.readTree(path.join(root, 'apps/platform-api/prisma'), () => true);
  const prismaSha256 = hash([...prisma].sort(([left], [right]) => left.localeCompare(right))
    .map(([file, bytes]) => file + '\0' + hash(bytes)).join('\n'));
  if (prismaSha256 !== previous.platform.sha256) throw Error('现存 Prisma 原字节不能复算旧开发摘要');
  for (const migration of previous.platform.data.migrations)
    if (hash(prisma.get(migration.file.slice('prisma/'.length)) ?? Buffer.alloc(0)) !== migration.sha256)
      throw Error('旧开发锁的公共迁移原文变化：' + migration.id);
  return { ...record, prisma, prismaSha256 };
}

/** 只描述原锁的前进约束，不选择新版本、不生成 pin，也不将声明当作标准能力已可用。 */
function describeOrdinaryForwardInputs(value) {
  const { CoreDeploymentLockSchema, compareCoreReleaseVersions } = require('@rental-os/core-contracts');
  const { selectActivationHost } = require('./rental-host-lock.cjs');
  const previous = CoreDeploymentLockSchema.parse(value), profile = selectActivationHost(previous.cores);
  if (previous.dataCapabilities?.length) throw Error('普通前进输入只接受未启用数据能力的完整 v1 锁');
  const rental = previous.cores.find(({ manifest }) => manifest.id === 'rental').manifest;
  const minimumHostVersion = '0.2.3', requiredAiEntry = 'dist/ai.js';
  const packageForwardNeeded = compareCoreReleaseVersions(rental.version, minimumHostVersion) < 0
    || rental.entries.ai !== requiredAiEntry;
  return { profile: profile.id,
    platform: { currentVersion: previous.platform.versions.platform, versionGreaterThan: previous.platform.versions.platform,
      compatibility: previous.cores.map(({ manifest }) => ({ coreId: manifest.id, range: manifest.compatibility.platform })) },
    standardRental: { currentVersion: rental.version, minimumHostVersion, declaredAiEntry: rental.entries.ai ?? null,
      requiredAiEntry, packageForwardNeeded, ...(packageForwardNeeded ? { versionGreaterThan: rental.version } : {}),
      contribution: 'not-checked' } };
}

function inspectLegacyPlatformBaseline(options = {}) {
  const { sourceCommit, observerTree } = options;
  if (sourceCommit !== undefined && !/^[a-f0-9]{40}$/u.test(sourceCommit)
    || observerTree !== undefined && !/^[a-f0-9]{40}$/u.test(observerTree)
    || sourceCommit !== undefined && observerTree !== undefined)
    throw Error('旧锁预检须选择一个固定提交或本地观察器源码树的完整 SHA');
  const fixedObserver = sourceCommit ?? observerTree;
  const { previous, previousBytes, receiptSha256, prisma, prismaSha256, coreArchives } = readLegacyWorkspace();
  const archives = pack.selectPreviousCoreArchives(previous, options, coreArchives);
  const packages = [];
  const corePackages = previous.cores.map(pin => {
    const archive = archives.get(pin.manifest.id);
    try {
      const selected = pack.readFixedCorePackage(root, pin, archive);
      if (fixedObserver !== undefined) packages.push(selected);
      return { coreId: pin.manifest.id, sha256: pin.sha256, state: 'verified', source: archive ? 'archive' : 'workspace', files: selected.files.size };
    } catch {
      return { coreId: pin.manifest.id, sha256: pin.sha256, state: 'unavailable', source: archive ? 'archive' : 'workspace' };
    }
  });
  const verified = corePackages.every(core => core.state === 'verified');
  let observer;
  if (verified && fixedObserver !== undefined) {
    const { createLegacyBaselineReader } = require('./rental-host-activation.cjs');
    if (previous.platform.versions.node !== process.versions.node) throw Error('当前 Node 版本与所选原普通锁不同');
    const expectedSchema = pack.readOrdinary(path.join(legacyDirectory, 'schema.prisma')).toString('utf8');
    createLegacyBaselineReader({ sourceCommit, observerTree, previous, prisma, expectedSchema, corePackages: packages });
    observer = { status: 'loaded', ...(sourceCommit ? { commit: sourceCommit } : { tree: observerTree }), database: 'not_checked' };
  }
  const latest = readLegacyWorkspace();
  if (!previousBytes.equals(latest.previousBytes) || receiptSha256 !== latest.receiptSha256)
    throw Error('预检期间原开发锁或普通运行材料已变化，请重新检查');
  return { status: 'legacy_prisma_only', deployment: 'not-prepared', lockSha256: hash(previousBytes), receiptSha256,
    prismaSha256, platformVersion: previous.platform.versions.platform, baseCommit: previous.platform.source.commit,
    migrationCount: previous.platform.data.migrations.length, cores: previous.cores.map(({ manifest }) => manifest.id),
    corePackages, ...(observer && { observer }), forwardInputs: describeOrdinaryForwardInputs(previous),
    next: verified ? 'capture-platform-baseline' : null };
}

async function readFixedPlatformSource(source) {
  const { readPlatformSourceFromGit, packPlatformSource } = require('@rental-os/core-contracts/platform-source');
  const names = ['GIT_NO_LAZY_FETCH', 'GIT_NO_REPLACE_OBJECTS'];
  const values = names.map(name => process.env[name]);
  for (const name of names) process.env[name] = '1';
  let fixed;
  try { fixed = await readPlatformSourceFromGit(root, source); }
  finally {
    names.forEach((name, index) => {
      if (values[index] === undefined) delete process.env[name]; else process.env[name] = values[index];
    });
  }
  return { fixed, archive: packPlatformSource(fixed) };
}

async function readPinnedPlatformArchive(previous, previousPath, archivePath) {
  const { CORE_ARCHIVE_LIMITS, matchesInstalledCoreArchive, readCoreArchive } = require('@rental-os/core-contracts/archive');
  if (samePath(previousPath, legacyLock)) {
    let legacy;
    try { legacy = readLegacyWorkspace(); } catch { /* Standard locks still follow the exact archive check. */ }
    if (legacy && isDeepStrictEqual(legacy.previous, previous))
      throw Error('所选开发锁只含 Prisma 原摘要。先用 prepare-platform-baseline 准备独立普通 v1 升级，再从实际已采用的标准锁准备 v3。');
  }
  let archive;
  if (archivePath) archive = pack.readOrdinary(archivePath, CORE_ARCHIVE_LIMITS.totalBytes);
  else {
    const material = await readFixedPlatformSource(previous.platform.source);
    archive = material.archive.bytes;
    if (hash(archive) !== previous.platform.sha256 && matchesInstalledCoreArchive(material.fixed.files, previous.platform.sha256)) {
      // 原归档合同仅允许历史 Linux/Windows gzip 的 OS 字节差异；交付仍回读完整原 SHA。
      archive = Buffer.from(archive);
      archive[9] = archive[9] === 3 ? 10 : 3;
    }
  }
  if (hash(archive) !== previous.platform.sha256)
    throw Error(archivePath ? '所提供完整底座归档与原 v1 pin 不同。'
      : '从原固定源码重制的归档与原 v1 pin 不同。保留原锁并核对原归档；若为旧开发材料，先检查编译所在工作区的旧基线。');
  return { archive, platformFiles: readCoreArchive(archive, previous.platform.sha256).files };
}

function readActivationObservation(file, previousLockSha256, requireLockWitness = false) {
  const bytes = jsonInput(file), value = JSON.parse(bytes);
  const keys = Object.keys(value ?? {}).sort().join(',');
  const captured = keys === 'format,lockSha256,observed,originalMigrations' && value.format === observationFormat;
  if (captured && (!/^[a-f0-9]{64}$/u.test(previousLockSha256 ?? '') || value.lockSha256 !== previousLockSha256))
    throw Error('采集基线与所选原 v1 锁摘要不同，请对当前已采用的普通锁重新采集');
  if (!captured && requireLockWitness) throw Error('此候选须使用与当前已采用普通锁绑定的采集文件');
  if ((!captured && keys !== 'observed,originalMigrations') || !Array.isArray(value?.originalMigrations))
    throw Error('基线输入须为原同事务观察器返回的 originalMigrations 与 observed');
  return { observed: { originalMigrations: value.originalMigrations, observed: value.observed }, baselineSha256: hash(bytes),
    ...(captured ? { baselineLockSha256: value.lockSha256 } : {}) };
}

/** 原采集是固定输入证据；异步核包或编译后仍须确认调用方路径对应同一份字节。 */
function requireActivationObservationUnchanged(file, sha256) {
  if (hash(jsonInput(file)) !== sha256) throw Error('核对期间原采集文件已变化，不能输出匹配的基线证明');
}

function originalMigrationHistorySha256(receipts) {
  return hash(encode(receipts));
}

/** 普通前进阶段不执行迁移。重采结果必须保留前一候选记录的同一批原账。 */
function requireOriginalHistoryContinuity(lock, observed, prepared, requireCoreActivationHistory) {
  const receipts = requireCoreActivationHistory(lock, observed);
  if (receipts.length !== prepared.originalHistoryCount
    || originalMigrationHistorySha256(receipts) !== prepared.originalHistorySha256)
    throw Error('采集的原迁移身份与已采用普通候选的原账不同');
  return receipts;
}

function loadCandidateContract(directory, name, expectedFile, receipt) {
  const fromCandidate = createRequire(path.join(directory, 'apps/rental-api/package.json'));
  const file = fromCandidate.resolve('@rental-os/core-contracts/' + name);
  if (!samePath(file, path.join(directory, expectedFile))) throw Error('启用合同须来自所选候选的固定编译产物');
  if (receipt) receipt.requirePinned(expectedFile, pack.readOrdinary(file));
  return fromCandidate(file);
}

function loadCandidateActivationContract(directory) {
  return loadCandidateContract(directory, 'capability-activation', activationContractFile);
}

function platformBaselineDirectory(candidate) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/u.test(candidate ?? '')) throw Error('--candidate 须指定 1–63 字符的小写候选名');
  return path.join(development, 'platform-baseline-' + candidate);
}

function requireForwardPlatformSource(sourceCommit, previous, api) {
  const { readBuildSnapshot } = require('./rental-build-snapshot.cjs');
  const snapshot = readBuildSnapshot(sourceCommit, root, ['package.json', 'package-lock.json']);
  const read = file => JSON.parse(snapshot.files.get(path.join(root, file).split(path.sep).join('/')));
  const version = api.CoreReleaseVersionSchema.parse(read('package.json').version);
  if (api.compareCoreReleaseVersions(version, previous.platform.versions.platform) <= 0)
    throw Error(`原普通锁为 ${previous.platform.versions.platform}。固定底座提交须使用前进版本，不能以同版本更换摘要。`);
  const incompatible = previous.cores.filter(({ manifest }) => !api.isCoreVersionSupported(version, manifest.compatibility.platform));
  if (incompatible.length) throw Error(`底座 ${version} 不在已装 Core 的兼容范围：` + incompatible.map(({ manifest }) => manifest.id).join('、'));
  const lock = read('package-lock.json');
  if (lock.version !== version || lock.packages?.['']?.version !== version)
    throw Error('固定底座根 package.json、npm 锁 version 及 packages[""].version 须声明同一版本');
  return version;
}

/** 普通 Rental 前进只接受固定源码中与原数据一致的一次包版本前进。 */
function requireForwardRentalSource(sourceCommit, installedDirectory, pin, api) {
  const { fixedHostSources } = require('./rental-host-activation.cjs');
  const { lockedDependency } = require('./rental-host-lock.cjs');
  const workspace = 'packages/rental-core', metadataPath = `${workspace}/package.json`, identityPath = `${workspace}/src/core-identity.ts`;
  const { sourceFiles, npmLock } = fixedHostSources(sourceCommit, ['package.json', metadataPath, identityPath, `${workspace}/prisma`]);
  const absolute = file => path.join(root, file).split(path.sep).join('/');
  const read = file => sourceFiles.get(absolute(file));
  const metadata = JSON.parse(read(metadataPath)), name = '@rental-os/rental-core';
  const version = api.CoreReleaseVersionSchema.parse(metadata.version);
  if (metadata.name !== name || pin.manifest.source.repository !== 'https://github.com/JinPen-G/Zelo'
    || api.compareCoreReleaseVersions(version, pin.manifest.version) <= 0)
    throw Error(`标准 Rental 包须来自 Zelo 固定提交及高于已安装 ${pin.manifest.version} 的前进版本`);

  const ts = require('typescript');
  const identity = ts.createSourceFile(identityPath, read(identityPath).toString('utf8'), ts.ScriptTarget.Latest, false);
  const declarations = identity.statements.flatMap(statement => ts.isVariableStatement(statement)
    && (statement.declarationList.flags & ts.NodeFlags.Const) && statement.modifiers?.some(item => item.kind === ts.SyntaxKind.ExportKeyword)
    ? statement.declarationList.declarations.filter(item => ts.isIdentifier(item.name) && item.name.text === 'RENTAL_CORE_VERSION') : []);
  const value = declarations[0]?.initializer;
  if (identity.parseDiagnostics.length || declarations.length !== 1 || !value || !ts.isStringLiteral(value) || value.text !== version)
    throw Error('固定 Rental 的 RENTAL_CORE_VERSION 须与其 package.json 版本一致');

  const workspaces = JSON.parse(read('package.json')).workspaces;
  const pointsToRental = owner => {
    const link = npmLock.packages[lockedDependency(npmLock, owner, name)];
    return link?.link === true && link.resolved === workspace;
  };
  if (npmLock.lockfileVersion !== 3 || !Array.isArray(workspaces) || !workspaces.includes(workspace)
    || npmLock.packages?.[workspace]?.version !== version || !pointsToRental(''))
    throw Error('固定根 npm 锁须把 Rental 前进版本登记为原工作区');
  const mismatch = [];
  for (const owner of ['', ...workspaces]) for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const declared = npmLock.packages[owner]?.[field]?.[name];
    if (declared === undefined) continue;
    if (!pointsToRental(owner) || (api.CoreReleaseVersionSchema.safeParse(declared).success && declared !== version))
      mismatch.push(`${owner || '根包'} (${field})`);
  }
  if (mismatch.length) throw Error('固定 npm 锁中的 Rental 引用与前进版本错配：' + mismatch.join('、'));

  const sourcePrisma = absolute(`${workspace}/prisma`) + '/';
  const migrations = new Map(pin.manifest.data.migrations.map(({ file, sha256 }) => [absolute(`${workspace}/${file}`), sha256]));
  for (const file of sourceFiles.keys())
    if (file.startsWith(sourcePrisma + 'migrations/') && file.endsWith('/migration.sql') && !migrations.has(file))
      throw Error('普通 Rental 前进不能增加迁移：' + file.slice(sourcePrisma.length));
  for (const [file, sha256] of migrations) {
    const bytes = sourceFiles.get(file);
    if (!bytes || hash(bytes) !== sha256) throw Error('普通 Rental 前进须保留原 SQL：' + file.slice(sourcePrisma.length));
  }
  for (const file of ['prisma/schema.prisma', 'prisma/migrations/migration_lock.toml']) {
    const original = pack.readOrdinary(path.join(installedDirectory, workspace, file));
    const selected = read(`${workspace}/${file}`);
    if (!selected?.byteLength || !original.equals(selected))
      throw Error('普通 Rental 前进须保留原数据材料：' + file);
  }
}

/** 普通候选一次只前进一个包，保留其余 pin 与所有原数据。 */
function requireOrdinaryBaselineTransition(previous, current, format) {
  const { compareCoreReleaseVersions } = require('@rental-os/core-contracts');
  const forward = (before, after, beforeVersion, afterVersion) => before.source.repository === after.source.repository
    && compareCoreReleaseVersions(afterVersion, beforeVersion) > 0;
  let valid = !previous.dataCapabilities?.length && !current.dataCapabilities?.length;
  if (format === platformBaselineFormat) {
    const { platform: oldVersion, ...oldRuntime } = previous.platform.versions;
    const { platform: newVersion, ...newRuntime } = current.platform.versions;
    valid &&= isDeepStrictEqual(previous.cores, current.cores) && isDeepStrictEqual(oldRuntime, newRuntime)
      && isDeepStrictEqual(previous.platform.data, current.platform.data)
      && forward(previous.platform, current.platform, oldVersion, newVersion);
  } else if (format === rentalBaselineFormat) {
    const index = previous.cores.findIndex(pin => pin.manifest.id === 'rental');
    const before = previous.cores[index]?.manifest, after = current.cores[index]?.manifest;
    valid &&= before && after?.id === 'rental' && after.entries.ai === 'dist/ai.js'
      && isDeepStrictEqual(previous.platform, current.platform) && previous.cores.length === current.cores.length
      && previous.cores.every((pin, position) => position === index || isDeepStrictEqual(pin, current.cores[position]))
      && isDeepStrictEqual(before.scope, after.scope) && isDeepStrictEqual(before.data, after.data)
      && forward(before, after, before.version, after.version);
  } else valid = false;
  if (!valid) throw Error('普通候选须保留原数据、其他包与顺序，并从同一来源前进所选版本');
}

/** 名称和摘要来自正式锁计划或已核原账；实际目录不能多出 Prisma 会发现的迁移。 */
function readPreparedData(directory, migrations) {
  const expected = new Map([['core.deployment.lock.json', undefined], ['schema.prisma', undefined],
    ['migrations/migration_lock.toml', hash('provider = "mysql"\n')]]);
  const directories = new Set(['migrations']);
  for (const { migrationName, checksum } of migrations) {
    if (typeof migrationName !== 'string' || !migrationName || /[/\\]/u.test(migrationName)
      || ['.', '..', 'migration_lock.toml'].includes(migrationName) || !/^[a-f0-9]{64}$/u.test(checksum ?? ''))
      throw Error('原迁移材料缺少准确的目录名称或摘要');
    const parent = `migrations/${migrationName}`, file = `${parent}/migration.sql`;
    if (expected.has(file)) throw Error('原迁移材料重复登记：' + migrationName);
    directories.add(parent);
    expected.set(file, checksum);
  }
  const files = pack.readTree(directory, file => expected.has(file), parent => directories.has(parent));
  if (files.size !== expected.size || [...expected].some(([file, checksum]) => !files.get(file)?.length
    || checksum !== undefined && hash(files.get(file)) !== checksum))
    throw Error('实际部署目录缺少完整材料，或迁移原文与原锁／原账不同');
  return files;
}

function requireSamePreparedData(directory, candidateFiles, receipts) {
  const priorFiles = readPreparedData(directory, receipts);
  if (priorFiles.size !== candidateFiles.size
    || [...candidateFiles].some(([file, bytes]) => !priorFiles.has(file)
      || file !== 'core.deployment.lock.json' && !Buffer.from(bytes).equals(priorFiles.get(file)))
    || receipts.some(receipt => !priorFiles.has(`migrations/${receipt.migrationName}/migration.sql`)
      || hash(priorFiles.get(`migrations/${receipt.migrationName}/migration.sql`)) !== receipt.checksum))
    throw Error('普通 v1 候选未能逐字节保留原组合 schema、迁移目录和历史账对应关系');
}

/** 原源码入口执行状态查询或显式迁移前核实际准备材料；不读取环境或连接数据库。 */
function readSourcePreparedData(directory = root) {
  const receipt = readSourceDevelopmentReceipt(directory);
  // 旧普通开发包尚无 v3 出口；名称仍由原 v1 部署合同和公共迁移的原路径确定。
  const { corePrismaMigrationName } = createRequire(path.join(directory, 'package.json'))('@rental-os/core-contracts/deployment');
  const migrations = [...receipt.previous.platform.data.migrations.map(item => {
    const migrationName = /^prisma\/migrations\/([^/]+)\/migration\.sql$/u.exec(item.file)?.[1];
    if (!migrationName) throw Error('普通开发锁的公共迁移缺少原目录名');
    return { migrationName, checksum: item.sha256 };
  }), ...receipt.previous.cores.flatMap(({ manifest }) => manifest.data.migrations.map(item => ({
    migrationName: corePrismaMigrationName(manifest.id, item.id), checksum: item.sha256 })))];
  const files = readPreparedData(path.join(directory, 'apps/rental-api/prisma-development'), migrations);
  const clientSchema = pack.readOrdinary(path.join(directory, 'apps/rental-api/generated/client/schema.prisma'));
  const { samePrismaSchema } = require('./build-selected-prisma.cjs');
  if (!files.get('core.deployment.lock.json').equals(receipt.previousBytes)
    || !samePrismaSchema(files.get('schema.prisma').toString('utf8'), clientSchema.toString('utf8')))
    throw Error('普通源码准备目录与原开发锁或所选 Client schema 不同');
  const current = readSourceDevelopmentReceipt(directory);
  if (!current.previousBytes.equals(receipt.previousBytes) || !current.receiptBytes.equals(receipt.receiptBytes))
    throw Error('核对期间原开发锁或源码准备收据已变化');
  return { files, lockSha256: hash(receipt.previousBytes), receiptSha256: receipt.receiptSha256 };
}

function readCandidateReceipt(directory, lockSha256, contextSha256, publicAi) {
  const { lockFile, contextFile } = require('./rental-host-activation.cjs');
  const label = publicAi ? 'v3 候选' : '普通候选';
  const lockPath = path.join(directory, lockFile), contextPath = path.join(directory, contextFile);
  const lockBytes = jsonInput(lockPath);
  if (hash(lockBytes) !== lockSha256) throw Error(`所选${label}的锁摘要与指定值不同`);
  const contextBytes = jsonInput(contextPath), contextDigest = hash(contextBytes);
  if (contextSha256 !== undefined && contextDigest !== contextSha256) throw Error(`所选${label}的上下文摘要与指定值不同`);
  const context = JSON.parse(contextBytes);
  if (context?.format !== 'rental-host-context-1' || context.host !== 'rental'
    || context.aiMode !== (publicAi ? 'enabled' : 'disabled') || context.deployment !== 'pending'
    || context.installation !== (publicAi ? 'activate-capability' : undefined) || context.ledgerVersion !== (publicAi ? 3 : undefined)
    || context.deploymentLockSha256 !== lockSha256
    || !Array.isArray(context.files) || context.files.some(item => typeof item?.file !== 'string' || !/^[a-f0-9]{64}$/u.test(item.sha256 ?? '')))
    throw Error(`缺少与实际部署锁配对的${label}上下文`);
  const pinned = new Map(context.files.map(({ file, sha256 }) => [file, sha256]));
  if (pinned.size !== context.files.length || pinned.get(lockFile) !== lockSha256)
    throw Error(`${label}上下文的文件登记重复或未固定实际部署锁`);
  const readFiles = new Map();
  const requireUnchanged = () => {
    if (!lockBytes.equals(jsonInput(lockPath)) || !contextBytes.equals(jsonInput(contextPath)))
      throw Error(`核对期间所选${label}的锁或上下文已变化`);
  };
  const requirePinned = (file, bytes) => {
    if (hash(bytes) !== pinned.get(file)) throw Error(`所选${label}材料与上下文不同：` + file);
    readFiles.set(file, Buffer.byteLength(bytes));
    return bytes;
  };
  // 恢复可跳过损坏的 API/Web，但读过的准备、归档和数据材料仍须保持同一字节。
  // 只复核本次实际使用的材料，不把未读取的运行文件或现库状态补成已验证。
  const requirePinnedUnchanged = () => {
    requireUnchanged();
    for (const [file, byteLength] of readFiles) {
      const bytes = pack.readOrdinary(path.join(directory, file), Math.max(1, byteLength));
      if (hash(bytes) !== pinned.get(file)) throw Error(`恢复期间所选${label}材料已变化：` + file);
    }
    requireUnchanged();
  };
  return { lockBytes, context, contextDigest, requireUnchanged, requirePinned, requirePinnedUnchanged };
}

function readOrdinaryCandidateReceipt(directory, lockSha256, contextSha256) {
  return readCandidateReceipt(directory, lockSha256, contextSha256, false);
}

async function readVerifiedOrdinaryCandidate(directory, lockSha256, contextSha256, web = false) {
  const receipt = readOrdinaryCandidateReceipt(directory, lockSha256, contextSha256);
  const { launchEnvironment, verifyMaterials, requireVerifiedMaterialsUnchanged } = require('./dev-workspace-ai.cjs');
  if (typeof requireVerifiedMaterialsUnchanged !== 'function') throw Error('普通候选读取须配对更新完整材料核对器');
  const verified = await verifyMaterials(launchEnvironment({}, web, directory, false), web, directory, { publicAi: false });
  receipt.requireUnchanged();
  if (verified.lockSha256 !== lockSha256 || verified.contextSha256 !== receipt.contextDigest)
    throw Error('实际核对结果与所选普通候选的锁或上下文不同');
  // 后继准备、采集和恢复持有同一核定快照。编译/观察之后仍须复核真实文件，
  // 不能仅凭锁和上下文未保存就判定前任 API/Web、Client 与原包未变化。
  const requireUnchanged = () => {
    receipt.requireUnchanged();
    requireVerifiedMaterialsUnchanged(verified);
    receipt.requireUnchanged();
  };
  return { ...receipt, verified, requireUnchanged };
}

function describeBaseline(output, result, archiveSha256, originalHistoryCount) {
  const { lockFile, contextFile, storageDirectory, describeCoreArchives } = require('./rental-host-activation.cjs');
  const reference = 'platform-' + archiveSha256;
  return { status: 'prepared', deployment: 'pending', directory: output, lock: path.join(output, lockFile),
    coreArchives: describeCoreArchives(output, result.activeLock.cores, result.originalCoreArchives),
    lockSha256: result.context.deploymentLockSha256, context: path.join(output, contextFile), contextSha256: hash(result.contextBytes),
    storageRoot: path.join(output, storageDirectory), platformArchive: path.join(output, storageDirectory, 'archives', reference + '.tgz'),
    archiveSha256, reference, originalHistoryCount, pendingMigrations: 0 };
}

function activationReadOnlyUrl(environment) {
  try {
    const parsed = new URL(environment.ZELO_ACTIVATION_BASELINE_DATABASE_URL ?? '');
    if (parsed.protocol !== 'mysql:' || !['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)
      || !parsed.username || !/^\/[^/]+$/u.test(parsed.pathname) || parsed.hash
      || [...parsed.searchParams.keys()].some(key => key.toLowerCase() === 'socket')) throw Error();
    return parsed.href;
  } catch { throw Error('ZELO_ACTIVATION_BASELINE_DATABASE_URL 须为已授权的本机 MySQL 只读连接'); }
}

async function requireReadOnlyConnection(reader) {
  const [session] = await reader.$queryRaw`SELECT CONNECTION_ID() AS connectionId, @@SESSION.transaction_read_only AS readOnly`;
  const id = String(session?.connectionId);
  if (!/^[1-9][0-9]*$/u.test(id) || Number(session?.readOnly) !== 1)
    throw Object.assign(Error('无法确认 MySQL 会话为只读'), { code: 'ZELO_ACTIVATION_READ_ONLY_SESSION' });
  return id;
}

/** 对外只给原观察阶段和稳定原因；原错误保留在 cause，不输出连接、SQL 或业务正文。 */
function activationObservationFailure(phase, error) {
  const code = error?.code;
  const reason = code === 'ZELO_ACTIVATION_READ_ONLY_SESSION' ? 'read_only_session_unverified'
    : code === 'ZELO_ACTIVATION_SESSION_CHANGED' ? 'read_only_session_changed'
    : code === 'ZELO_ACTIVATION_MATERIAL_CHANGED' ? 'client_material_changed'
    : ['P1000', 'P1010'].includes(code) ? 'connection_access_denied'
    : ['P1001', 'P1002', 'P1017'].includes(code) ? 'connection_unavailable'
    : code === 'P2024' ? 'connection_wait_timeout'
    : code === 'P2028' ? 'transaction_unavailable'
    : 'unavailable';
  return Object.assign(Error(`原安装只读观察未完成（阶段 ${phase}；原因 ${reason}）；未确认原账、物理结构或运行就绪`, { cause: error }),
    { code: 'ZELO_ACTIVATION_OBSERVATION_FAILED', phase, reason });
}

/** 显式读取本机安装。只向原观察入口提供同事务的读能力，不把连接配置写入输出。 */
async function readActivationDatabase(directory, expectedSchema, observe, environment = process.env) {
  // 连接参数可由调用者传入；Prisma 实际解析引擎仍读取当前进程。两处都不能覆盖随包引擎。
  for (const selected of environment === process.env ? [environment] : [environment, process.env]) {
    if (selected.PRISMA_QUERY_ENGINE_LIBRARY !== undefined || selected.PRISMA_QUERY_ENGINE_BINARY !== undefined
      || selected.PRISMA_CLIENT_ENGINE_TYPE !== undefined && selected.PRISMA_CLIENT_ENGINE_TYPE !== 'library')
      throw Error('安装观察只接受所选 Client 随包的 library 引擎，不能覆盖引擎路径或模式');
  }
  const databaseUrl = new URL(activationReadOnlyUrl(environment));
  databaseUrl.searchParams.set('connection_limit', '1');
  const client = path.join(directory, 'apps/rental-api/generated/client/index.js');
  const runtime = pack.readOrdinary(client, 32 * 1024 * 1024);
  const actualSchema = pack.readOrdinary(path.join(path.dirname(client), 'schema.prisma'));
  if (!require('./build-selected-prisma.cjs').samePrismaSchema(actualSchema.toString('utf8'), expectedSchema))
    throw Error('安装观察须使用与所选锁组合 schema 一致的专属 Client');
  // 旧开发与显式标准锁也要核真正交给 getPrismaClient 的 schema，旁边有同名文件不构成证明。
  const engine = require('./rental-host-activation.cjs').requireSelectedClientRuntime(require('typescript'), runtime, actualSchema,
    'apps/rental-api/generated/client');
  const engineFile = path.join(path.dirname(client), engine), engineBytes = pack.readOrdinary(engineFile);
  if (!engineBytes.length) throw Error('安装观察缺少所选 Client 的原 native 引擎');
  const engineSha256 = hash(engineBytes);
  let connection, phase = 'client_load', failure;
  try {
    const { PrismaClient } = require(client);
    connection = new PrismaClient({ datasourceUrl: databaseUrl.href });
    // 本进程的独立会话由服务器限制为只读。若连接池换了连接，先停止采集。
    phase = 'read_only_session';
    await connection.$executeRaw`SET SESSION TRANSACTION READ ONLY`;
    const connectionId = await requireReadOnlyConnection(connection);
    phase = 'observation';
    const observed = await connection.$transaction(async transaction => {
      if (await requireReadOnlyConnection(transaction) !== connectionId)
        throw Object.assign(Error('读取期间 MySQL 会话已变化'), { code: 'ZELO_ACTIVATION_SESSION_CHANGED' });
      return observe(Object.freeze({ $queryRaw: transaction.$queryRaw.bind(transaction) }));
    }, { isolationLevel: 'RepeatableRead', maxWait: 5000, timeout: 30000 });
    phase = 'material_recheck';
    if (!runtime.equals(pack.readOrdinary(client, 32 * 1024 * 1024))
      || !actualSchema.equals(pack.readOrdinary(path.join(path.dirname(client), 'schema.prisma')))
      || engineSha256 !== hash(pack.readOrdinary(engineFile)))
      throw Object.assign(Error('安装观察期间所选 Client 材料已变化'), { code: 'ZELO_ACTIVATION_MATERIAL_CHANGED' });
    return observed;
  } catch (error) {
    failure = activationObservationFailure(phase, error);
    throw failure;
  } finally {
    if (connection) try { await connection.$disconnect(); }
    catch (error) {
      const cleanup = activationObservationFailure('disconnect', error);
      // 清理失败不能覆盖先前的真实失败；也不能让已经读出的观察作为成功返回。
      if (failure) throw new AggregateError([failure, cleanup], `${failure.message}；原观察连接关闭未确认`, { cause: failure });
      throw cleanup;
    }
  }
}

/** 操作员显式采集当前普通安装。只有授权的本机连接能进入原同事务读取器。 */
async function capturePlatformBaseline({ name, installed, previousLock, platformArchive, previousRentalPackage, previousCoreArchives,
  sourceCommit, observerTree, lockSha256 }, environment = process.env) {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/u.test(name ?? '') || !/^[a-f0-9]{64}$/u.test(lockSha256 ?? ''))
    throw Error('须提供基线文件名和实际正在使用的 v1 锁 SHA256');
  if ((installed && previousLock) || (platformArchive && !previousLock)
    || (previousLock && (!path.isAbsolute(previousLock) || !/\.json$/iu.test(previousLock)))
    || (platformArchive && (!path.isAbsolute(platformArchive) || !/\.tgz$/iu.test(platformArchive))))
    throw Error('须选择默认旧开发锁、已采用普通候选或显式标准 v1 锁，只有显式标准锁可指定完整归档');
  if (sourceCommit !== undefined && (installed || previousLock || !/^[a-f0-9]{40}$/u.test(sourceCommit)))
    throw Error('--source-commit 只用于旧开发锁，并须指定完整固定提交');
  if (observerTree !== undefined && (sourceCommit !== undefined || installed || previousLock || !/^[a-f0-9]{40}$/u.test(observerTree)))
    throw Error('--observer-tree 只用于旧开发锁，并须与 --source-commit 二选一');
  const fixedObserver = sourceCommit ?? observerTree;
  if (previousRentalPackage && !fixedObserver) throw Error('旧 Rental 归档须配合固定源码，由同次原读观察器读取');
  if (previousCoreArchives?.length && (installed || (!previousLock && !fixedObserver)))
    throw Error('原 Core 归档只用于显式标准锁或从固定源码读取旧开发锁；已采用候选使用其自带原包');
  const { lockFile, createLegacyBaselineReader } = require('./rental-host-activation.cjs');
  const directory = installed ? platformBaselineDirectory(installed) : root;
  const filename = installed ? path.join(directory, lockFile) : previousLock ?? legacyLock;
  const output = path.join(development, `ai-baseline-${name}.json`);
  pack.ordinaryDirectories(development);
  if (fs.existsSync(output)) throw Error('基线文件已存在，请选择新名称');
  const legacy = installed || previousLock ? undefined : readLegacyWorkspace();
  const bytes = legacy?.previousBytes ?? jsonInput(filename);
  if (hash(bytes) !== lockSha256) throw Error('所选 v1 锁与当前安装负责人指定的摘要不符');
  activationReadOnlyUrl(environment);
  const { CoreDeploymentLockSchema } = require('@rental-os/core-contracts');
  const lock = CoreDeploymentLockSchema.parse(JSON.parse(bytes));
  if (lock.platform.versions.node !== process.versions.node) throw Error('当前 Node 版本与所选原普通锁不同');
  const { selectActivationHost } = require('./rental-host-lock.cjs');
  const profile = selectActivationHost(lock.cores);
  let adopted, adoptedReceipt;
  if (installed) {
    adoptedReceipt = await readVerifiedOrdinaryCandidate(directory, lockSha256);
    adopted = adoptedReceipt.verified;
  } else if (previousLock) {
    await readPinnedPlatformArchive(lock, filename, platformArchive);
  }
  const corePackages = adopted ? undefined : pack.readFixedCorePackages(root, lock, { previousCoreArchives, previousRentalPackage }, legacy?.coreArchives);
  const schemaBytes = pack.readOrdinary(path.join(path.dirname(filename), 'schema.prisma'));
  adoptedReceipt?.requirePinned('apps/rental-api/prisma-deployment/schema.prisma', schemaBytes);
  const expectedSchema = schemaBytes.toString('utf8');
  let readBaseline;
  if (fixedObserver) {
    readBaseline = createLegacyBaselineReader({ sourceCommit, observerTree, previous: lock, prisma: legacy.prisma, expectedSchema, corePackages });
  } else {
    const fromHost = createRequire(path.resolve(directory, profile.ordinaryEntry));
    try {
      const collaboration = profile.id === 'rental-collaboration';
      const specifier = collaboration ? './rental-collaboration-baseline.js' : '@rental-os/rental-api/activation-baseline';
      const observerFile = collaboration ? 'apps/crm-api/dist-collaboration/rental-collaboration-baseline.js'
        : 'apps/rental-api/dist/activation-baseline.js';
      const resolved = fromHost.resolve(specifier);
      if (!samePath(resolved, path.join(directory, observerFile))) throw Error('基线观察器未解析到所选宿主的正式入口');
      adoptedReceipt?.requirePinned(observerFile, pack.readOrdinary(resolved));
      const observer = fromHost(resolved);
      readBaseline = collaboration ? observer.createRentalCrmActivationBaseline(lock) : observer.createRentalActivationBaseline(lock);
    } catch (error) {
      if (legacy && error?.code === 'MODULE_NOT_FOUND') throw Error('旧开发宿主缺基线观察器，请用 --source-commit 或 --observer-tree 选择固定源码');
      throw error;
    }
  }
  adoptedReceipt?.requireUnchanged();
  const observation = await readActivationDatabase(directory, expectedSchema, readBaseline, environment);
  if (adoptedReceipt) {
    // 数据读取期间允许其他开发继续，但采集结果不能绑定到被替换的同锁宿主或 Client。
    // 复用原完整读口，既核原上下文，也核观察器、实际包、运行解析与两份 Client 字节。
    await readVerifiedOrdinaryCandidate(directory, lockSha256, adoptedReceipt.contextDigest);
    const contract = loadCandidateContract(directory, 'capability-activation', activationContractFile, adoptedReceipt);
    requireOriginalHistoryContinuity(lock, observation.originalMigrations, adopted, contract.requireCoreActivationHistory);
    adoptedReceipt.requireUnchanged();
  }
  if (!bytes.equals(jsonInput(filename)) || (legacy && readLegacyWorkspace().receiptSha256 !== legacy.receiptSha256))
    throw Error('读取期间原运行锁或普通运行材料已变化，未写入基线');

  // 原迁移账仅保存到操作者的指定开发目录，命令输出只给材料摘要与数量。
  const material = encode({ format: observationFormat, lockSha256,
    originalMigrations: observation.originalMigrations, observed: observation.observed });
  pack.writeExclusiveMaterial(output, material, 8 * 1024 * 1024, 0o600);
  return { status: 'observed', deployment: 'not-prepared', baseline: output, sha256: hash(material), lockSha256,
    originalMigrations: observation.originalMigrations.length, originalHistorySha256: originalMigrationHistorySha256(observation.originalMigrations),
    ...(adoptedReceipt && { contextSha256: adoptedReceipt.contextDigest }),
    ...(sourceCommit && { observerCommit: sourceCommit }), ...(observerTree && { observerTree }) };
}

async function preparePlatformBaseline({ candidate, installed, baseline, sourceCommit, previousRentalPackage, previousCoreArchives }) {
  const output = platformBaselineDirectory(candidate);
  if (fs.existsSync(output)) throw Error('普通 v1 候选目录已存在');
  if (installed !== undefined && (installed === candidate || previousRentalPackage || previousCoreArchives?.length))
    throw Error('普通底座前进须选择不同的固定前任，不能另选旧开发归档');
  const tools = require('./development-candidate-integrity.cjs').captureCandidatePreparationTools({ publicAi: false });
  const api = require('@rental-os/core-contracts');
  const { selectActivationHost } = require('./rental-host-lock.cjs');
  const { assembleDevelopmentCandidate, publish, lockFile, deploymentDirectory, archiveDirectory } = require('./rental-host-activation.cjs');
  let old, priorDataDirectory = legacyDirectory;
  if (installed === undefined) old = readLegacyWorkspace();
  else {
    const installedDirectory = platformBaselineDirectory(installed), previousLock = path.join(installedDirectory, lockFile);
    const previousBytes = jsonInput(previousLock), previous = api.CoreDeploymentLockSchema.parse(JSON.parse(previousBytes));
    const installedReceipt = await readVerifiedOrdinaryCandidate(installedDirectory, hash(previousBytes), undefined, true);
    const { platformFiles } = await readPinnedPlatformArchive(previous, previousLock,
      path.join(installedDirectory, archiveDirectory, `platform-${previous.platform.sha256}.tgz`));
    const prefix = 'apps/platform-api/prisma/';
    const prisma = new Map([...platformFiles].filter(([file]) => file.startsWith(prefix))
      .map(([file, bytes]) => [file.slice(prefix.length), Buffer.from(bytes)]));
    old = { previous, previousBytes, prisma, installedDirectory, installedReceipt };
    priorDataDirectory = path.join(installedDirectory, deploymentDirectory);
  }
  const { previous } = old;
  if (previous.platform.versions.node !== process.versions.node) throw Error('当前 Node 版本与原普通锁不同');
  const forwardVersion = requireForwardPlatformSource(sourceCommit, previous, api);
  const input = readActivationObservation(baseline, hash(old.previousBytes), true);
  if (old.installedReceipt) requireOriginalHistoryContinuity(previous, input.observed.originalMigrations, old.installedReceipt.verified,
    loadCandidateActivationContract(old.installedDirectory).requireCoreActivationHistory);
  const corePackages = pack.readFixedCorePackages(old.installedDirectory ?? root, previous, { previousCoreArchives, previousRentalPackage }, old.coreArchives);
  const { fixed, archive } = await readFixedPlatformSource({ ...previous.platform.source, commit: sourceCommit });
  if (fixed.version !== forwardVersion) throw Error('实际底座归档版本与固定提交的根版本不同');
  const prefix = 'apps/platform-api/prisma/';
  const archivedPrisma = new Map([...fixed.files].filter(([file]) => file.startsWith(prefix))
    .map(([file, bytes]) => [file.slice(prefix.length), Buffer.from(bytes)]));
  if (!isDeepStrictEqual(archivedPrisma, old.prisma))
    throw Error('本次开发材料只准备原数据不变的普通升级；公共 Prisma schema 或原迁移不同，请走原迁移升级入口。');
  const proposed = { versions: { ...previous.platform.versions, platform: fixed.version }, source: fixed.source,
    sha256: archive.sha256, data: previous.platform.data };
  const request = { kind: 'platform', release: proposed };
  const check = result => {
    if (!result.ok) throw Error('正式底座升级预检拒绝：' + result.issues.map(item => `${item.owner}/${item.code}`).join(', '));
    if (result.status !== 'candidate' || result.migrations.length) throw Error('普通基线不能包含待执行迁移');
    requireOrdinaryBaselineTransition(previous, result.candidate, platformBaselineFormat);
    return result.candidate;
  };
  let historyCount;
  const result = assembleDevelopmentCandidate({ sourceCommit }, { ...old, platformRelease: proposed, corePackages,
    profile: selectActivationHost(previous.cores), platformFiles: fixed.files, archive: archive.bytes, ...input }, (compiled, prepared) => {
    const receipts = compiled.requireCoreActivationHistory(previous, input.observed.originalMigrations);
    const observed = compiled.requireCoreActivationBaseline(previous, input.observed.observed);
    const candidateLock = check(compiled.planCoreUpdate(previous, request, observed));
    if (!isDeepStrictEqual(prepared.lock, candidateLock)) throw Error('普通 v1 底座候选与正式升级计划不同');
    requireSamePreparedData(priorDataDirectory, prepared.files, receipts);
    historyCount = receipts.length;
    return { prepared, provenance: { format: platformBaselineFormat, deployment: 'pending', status: 'prepared',
      previousLockSha256: hash(old.previousBytes), ...(old.receiptSha256 && { previousWorkspaceReceiptSha256: old.receiptSha256 }),
      originalHistorySha256: originalMigrationHistorySha256(receipts), originalHistoryCount: receipts.length, baselineSha256: input.baselineSha256,
      migrations: [] } };
  }, tools);
  const requireInputsUnchanged = () => {
    tools.requireUnchanged();
    if (old.installedReceipt) old.installedReceipt.requireUnchanged();
    else {
      const latest = readLegacyWorkspace();
      if (!latest.previousBytes.equals(old.previousBytes) || latest.receiptSha256 !== old.receiptSha256)
        throw Error('准备期间原开发锁已经变化，请重取原基线');
    }
    requireActivationObservationUnchanged(baseline, input.baselineSha256);
  };
  publish(output, result, requireInputsUnchanged);
  return { ...describeBaseline(output, result, archive.sha256, historyCount), previousLockSha256: hash(old.previousBytes),
    baselineSha256: input.baselineSha256, ...(old.installedReceipt && { previousContextSha256: old.installedReceipt.contextDigest }) };
}

/** 从已采用普通候选前进 Rental 标准包。仍使用普通锁与原数据，不装配 AI 运行时。 */
async function prepareRentalBaseline({ candidate, installed, baseline, sourceCommit }) {
  const output = platformBaselineDirectory(candidate), installedDirectory = platformBaselineDirectory(installed);
  if (fs.existsSync(output)) throw Error('普通 v1 候选目录已存在');
  const tools = require('./development-candidate-integrity.cjs').captureCandidatePreparationTools({ publicAi: false, standardRental: true });
  const api = require('@rental-os/core-contracts');
  const { selectActivationHost } = require('./rental-host-lock.cjs');
  const { assembleDevelopmentCandidate, publish, lockFile, storageDirectory } = require('./rental-host-activation.cjs');
  const previousLock = path.join(installedDirectory, lockFile), previousBytes = jsonInput(previousLock);
  const previous = api.CoreDeploymentLockSchema.parse(JSON.parse(previousBytes)), profile = selectActivationHost(previous.cores);
  const input = readActivationObservation(baseline, hash(previousBytes), true);
  requireForwardRentalSource(sourceCommit, installedDirectory, previous.cores.find(pin => pin.manifest.id === 'rental'), api);

  const installedReceipt = await readVerifiedOrdinaryCandidate(installedDirectory, hash(previousBytes), undefined, true);
  const contract = loadCandidateActivationContract(installedDirectory);
  const receipts = requireOriginalHistoryContinuity(previous, input.observed.originalMigrations, installedReceipt.verified,
    contract.requireCoreActivationHistory);
  const observed = contract.requireCoreActivationBaseline(previous, input.observed.observed);
  const archiveFile = path.join(installedDirectory, storageDirectory, 'archives', `platform-${previous.platform.sha256}.tgz`);
  const { archive, platformFiles } = await readPinnedPlatformArchive(previous, previousLock, archiveFile);
  const result = assembleDevelopmentCandidate({ sourceCommit, standardRental: true }, { previous, previousBytes, profile,
    installedDirectory, installedReceipt, archive, platformFiles, ...input }, (compiled, prepared, pin) => {
    const plan = compiled.planCoreUpdate(previous, { kind: 'core', coreId: 'rental', release: pin }, observed);
    if (!plan.ok) throw Error('正式 Rental 升级预检拒绝：' + plan.issues.map(item => `${item.owner}/${item.code}`).join(', '));
    if (plan.status !== 'candidate' || plan.migrations.length || !isDeepStrictEqual(plan.candidate, prepared.lock))
      throw Error('普通 v1 Rental 候选须与无迁移的正式升级计划相同');
    requireOrdinaryBaselineTransition(previous, prepared.lock, rentalBaselineFormat);
    requireSamePreparedData(path.dirname(previousLock), prepared.files, receipts);
    return { prepared, provenance: { format: rentalBaselineFormat, deployment: 'pending', status: 'prepared',
      previousLockSha256: hash(previousBytes), originalHistorySha256: originalMigrationHistorySha256(receipts), originalHistoryCount: receipts.length,
      baselineSha256: input.baselineSha256, migrations: [] } };
  }, tools);
  const requireInputsUnchanged = () => {
    tools.requireUnchanged();
    installedReceipt.requireUnchanged();
    requireActivationObservationUnchanged(baseline, input.baselineSha256);
  };
  publish(output, result, requireInputsUnchanged);
  const selected = result.activeLock.cores.find(pin => pin.manifest.id === 'rental');
  return { ...describeBaseline(output, result, previous.platform.sha256, receipts.length),
    previousLockSha256: hash(previousBytes), previousContextSha256: installedReceipt.contextDigest, baselineSha256: input.baselineSha256,
    rentalVersion: selected.manifest.version, rentalSha256: selected.sha256, standardAiEntry: selected.manifest.entries.ai,
    rentalArchive: path.join(output, result.rentalArchive), rentalArchiveReference: result.rentalArchiveReference };
}

/** 两种恢复都只提供已经完整核对的普通前任；材料检查不代办当前数据库兼容判断或切换。 */
function describeOrdinaryRecovery(candidate, prior) {
  return { kind: 'fixed-ordinary', previousContextSha256: prior.contextDigest,
    coreArchives: prior.verified.coreArchives, condition: 'verify-database-compatibility-before-start',
    checkStartupArgs: ['node', 'scripts/dev-workspace.cjs', 'check-startup', '--platform-baseline', candidate],
    startArgs: ['node', 'scripts/dev-workspace.cjs', 'start', '--platform-baseline', candidate] };
}

/** 可以跳过损坏的运行文件，固定的宿主选择、全部 Core 和 Client 声明仍须属于同次候选。 */
function requireRecoveryHostSelection(context, build, base, publicAi, standardRental = false) {
  if (build.preparationTools !== undefined) {
    const tools = require('./development-candidate-integrity.cjs').readCandidatePreparationTools(build.preparationTools);
    if (tools.scope.publicAi !== publicAi || tools.scope.standardRental !== standardRental)
      throw Error('恢复材料的制备工具记录与普通、标准 Rental 或公共 AI 入口不同');
  }
  const { selectActivationHost } = require('./rental-host-lock.cjs');
  const { clientDirectories, provenanceFile } = require('./rental-host-activation.cjs');
  const profile = selectActivationHost(base.cores), entry = publicAi ? profile.apiEntry : profile.ordinaryEntry;
  const rental = base.cores.find(({ manifest }) => manifest.id === 'rental');
  if (context.profile !== profile.id || context.entry !== entry || context.deploymentProvenance !== provenanceFile
    || !context.files.some(item => item.file === entry) || context.coreSha256 !== rental.sha256
    || !isDeepStrictEqual(context.additionalCorePackages, base.cores.filter(pin => pin !== rental)
      .map(({ manifest, sha256 }) => ({ id: manifest.id, sha256 })))
    || !isDeepStrictEqual(context.runtime?.clients, clientDirectories) || !Array.isArray(context.clients)
    || !isDeepStrictEqual(context.clients.map(item => item?.directory), clientDirectories)
    || !isDeepStrictEqual(build.clients, context.clients))
    throw Error('恢复材料的固定宿主入口、全部 Core 或所选 Client 声明与完整锁不同');
}

/** 核对普通候选的直接前任。旧开发锁只有原数据和包身份，不能据此证明旧启动产物可重放。 */
async function checkOrdinaryRecovery({ candidate, lockSha256, contextSha256, baseline, previousCandidate, previousContextSha256,
  previousCoreArchives, previousRuntimeOnly = false }) {
  const isDigest = value => /^[a-f0-9]{64}$/u.test(value ?? '');
  if (previousRuntimeOnly && previousCandidate === undefined) throw Error('--previous-runtime-only 只接受有固定上下文的普通前任');
  if (!isDigest(lockSha256) || !isDigest(contextSha256) || !path.isAbsolute(baseline ?? '') || !/\.json$/iu.test(baseline)
    || (previousCandidate === undefined && previousContextSha256 !== undefined)
    || (previousCandidate !== undefined && (!isDigest(previousContextSha256) || previousCandidate === candidate || previousCoreArchives?.length)))
    throw Error('须提供候选锁、上下文的固定摘要和原采集 JSON；固定前任须另给其上下文摘要');
  const directory = platformBaselineDirectory(candidate);
  const priorDirectory = previousCandidate === undefined ? undefined : platformBaselineDirectory(previousCandidate);
  const { previousFile, provenanceFile, buildFile, deploymentDirectory, requireOrdinaryBuildArchiveRecord } = require('./rental-host-activation.cjs');
  // 当前前后台已失效时，仍须核定切换时固定的锁、原前任、准备收据和完整数据目录。
  const current = previousRuntimeOnly ? readOrdinaryCandidateReceipt(directory, lockSha256, contextSha256)
    : await readVerifiedOrdinaryCandidate(directory, lockSha256, contextSha256, true);
  const pinnedInput = file => current.requirePinned(file, jsonInput(path.join(directory, file)));
  const previousBytes = pinnedInput(previousFile), previousLockSha256 = hash(previousBytes);
  const provenance = JSON.parse(pinnedInput(provenanceFile));
  if (!(priorDirectory ? [rentalBaselineFormat, platformBaselineFormat] : [platformBaselineFormat]).includes(provenance.format))
    throw Error('回退只接受当前普通候选的直接前任');
  if (!priorDirectory && !/^[a-f0-9]{64}$/u.test(provenance.previousWorkspaceReceiptSha256 ?? ''))
    throw Error('当前普通候选来自固定前任，须提供其名称和准备结果中的 previousContextSha256');
  const { CoreDeploymentLockSchema } = require('@rental-os/core-contracts');
  const active = CoreDeploymentLockSchema.parse(JSON.parse(current.lockBytes));
  const buildBytes = pinnedInput(buildFile), build = JSON.parse(buildBytes);
  requireOrdinaryBuildArchiveRecord(build, active.cores);
  if (priorDirectory) {
    if (current.context.buildProvenance?.file !== buildFile || current.context.buildProvenance.sha256 !== hash(buildBytes)
      || build.previousLockSha256 !== previousLockSha256
      || build.previousContextSha256 !== previousContextSha256 || build.baselineLockSha256 !== previousLockSha256
      || build.baselineSha256 !== provenance.baselineSha256)
      throw Error('所选普通前任的上下文与当前候选制备时不一致');
  }
  const previous = CoreDeploymentLockSchema.parse(JSON.parse(previousBytes));
  if (previousRuntimeOnly) {
    requireRecoveryHostSelection(current.context, build, active, false, provenance.format === rentalBaselineFormat);
    requireOrdinaryBaselineTransition(previous, active, provenance.format);
    if (provenance.status !== 'prepared' || provenance.deployment !== 'pending' || provenance.previousLockSha256 !== previousLockSha256
      || provenance.candidateLockSha256 !== lockSha256 || !isDeepStrictEqual(provenance.platform, active.platform)
      || !isDeepStrictEqual(provenance.migrations, [])) throw Error('当前候选没有与固定锁配对的零迁移准备记录');
  }
  const input = readActivationObservation(baseline, previousLockSha256, true);
  if (input.baselineSha256 !== provenance.baselineSha256) throw Error('回退须使用普通候选准备时固定的原采集文件');
  const prior = priorDirectory ? await readVerifiedOrdinaryCandidate(priorDirectory, previousLockSha256, previousContextSha256, true) : undefined;
  const history = current.verified ?? provenance;
  if (prior && (prior.verified.originalHistorySha256 !== history.originalHistorySha256
    || prior.verified.originalHistoryCount !== history.originalHistoryCount)) throw Error('直接前任与当前普通候选的原迁移账不同');
  const contract = loadCandidateActivationContract(previousRuntimeOnly ? priorDirectory : directory);
  const receipts = requireOriginalHistoryContinuity(previous, input.observed.originalMigrations, history, contract.requireCoreActivationHistory);
  contract.requireCoreActivationBaseline(previous, input.observed.observed);
  const data = readPreparedData(path.join(directory, deploymentDirectory), receipts);
  if (previousRuntimeOnly) {
    const expected = ['core.deployment.lock.json', 'schema.prisma', 'migrations/migration_lock.toml',
      ...receipts.map(({ migrationName }) => `migrations/${migrationName}/migration.sql`)];
    if (data.size !== expected.length || expected.some(file => !data.get(file)?.length))
      throw Error('当前候选目录缺少完整原 schema、迁移锁或原迁移材料');
  }
  for (const [file, bytes] of data) current.requirePinned(`${deploymentDirectory}/${file}`, bytes);
  let recovery;
  if (prior) {
    requireSamePreparedData(path.join(priorDirectory, deploymentDirectory), data, receipts);
    prior.requireUnchanged();
    recovery = describeOrdinaryRecovery(previousCandidate, prior);
  } else {
    const requireLegacyIdentity = legacy => {
      if (!legacy.previousBytes.equals(previousBytes) || legacy.receiptSha256 !== provenance.previousWorkspaceReceiptSha256)
        throw Error('当前旧开发锁或原运行收据与准备时不同');
    };
    const legacy = readLegacyWorkspace();
    requireLegacyIdentity(legacy);
    pack.readFixedCorePackages(root, legacy.previous, { previousCoreArchives }, legacy.coreArchives);
    requireSamePreparedData(legacyDirectory, data, receipts);
    requireLegacyIdentity(readLegacyWorkspace());
    recovery = { kind: 'legacy', runtime: 'separate-paired-runtime-required' };
  }
  if (previousRuntimeOnly) current.requirePinnedUnchanged();
  else current.requireUnchanged();
  requireActivationObservationUnchanged(baseline, input.baselineSha256);
  return { status: previousRuntimeOnly ? 'previous-runtime-verified' : 'materials-verified',
    ...(previousRuntimeOnly ? { currentRuntime: 'not-checked' } : {}), database: 'not-checked', lockSha256, contextSha256, previousLockSha256,
    originalHistorySha256: history.originalHistorySha256, pendingMigrations: 0, recovery };
}

/** 当前 v3 API/Web 可用性未知。只从已核前任加载合同，核对固定的准备证据和直接前任。 */
async function checkActivationRecovery({ candidate, lockSha256, contextSha256, baseline, previousCandidate, previousContextSha256 }) {
  if (![lockSha256, contextSha256, previousContextSha256].every(value => /^[a-f0-9]{64}$/u.test(value ?? ''))
    || !path.isAbsolute(baseline ?? '') || !/\.json$/iu.test(baseline))
    throw Error('须提供 v3 候选锁、候选及普通前任上下文的固定摘要和原采集 JSON');
  const { candidateDirectory, previousFile, provenanceFile, buildFile, deploymentDirectory, archiveDirectory, runtimeSource,
    readCoreBaselineArchives, requirePublicAiActivationArchive, describeCoreArchives } = require('./rental-host-activation.cjs');
  const directory = candidateDirectory(candidate), priorDirectory = platformBaselineDirectory(previousCandidate);
  const current = readCandidateReceipt(directory, lockSha256, contextSha256, true);
  const read = file => current.requirePinned(file, jsonInput(path.join(directory, file)));
  const previousBytes = read(previousFile), previousLockSha256 = hash(previousBytes);
  const buildBytes = read(buildFile), build = JSON.parse(buildBytes), context = current.context;
  const input = readActivationObservation(baseline, previousLockSha256, true);
  if (context.deploymentProvenance !== provenanceFile || context.buildProvenance?.file !== buildFile
    || context.buildProvenance.sha256 !== hash(buildBytes) || build?.format !== 'rental-host-activation-build-1'
    || build.previousLockSha256 !== previousLockSha256 || build.baselineLockSha256 !== previousLockSha256
    || build.baselineSha256 !== input.baselineSha256)
    throw Error('回退须使用 v3 制备时固定的原普通锁、构建记录和采集文件');
  if (build.previousContextSha256 !== previousContextSha256)
    throw Error('所选普通前任的上下文与 v3 制备时不一致');

  const prior = await readVerifiedOrdinaryCandidate(priorDirectory, previousLockSha256, previousContextSha256, true);
  if (!previousBytes.equals(prior.lockBytes) || context.profile !== prior.verified.profile)
    throw Error('所选普通候选不是 v3 同配套宿主的直接前任');
  const { CoreCapabilityActivationLockSchema, coreCapabilityActivationMigrations, requireCoreActivationHistory, requireCoreActivationBaseline } =
    loadCandidateContract(priorDirectory, 'capability-activation', activationContractFile, prior);
  const { createCoreInstallationPreparation, CoreInstallationPreparationSchema } =
    loadCandidateContract(priorDirectory, 'phased-installation', 'packages/core-contracts/dist/phased-installation.js', prior);
  const lock = CoreCapabilityActivationLockSchema.parse(JSON.parse(current.lockBytes)), previous = lock.previous;
  const pending = coreCapabilityActivationMigrations(lock), added = lock.base.dataCapabilities ?? [];
  if (!isDeepStrictEqual(previous, JSON.parse(prior.lockBytes)) || previous.dataCapabilities?.length
    || added.length !== 1 || added[0].id !== 'ai-native' || added[0].sha256 !== context.aiDataSha256
    || lock.postCapability.length !== 1 || lock.postCapability[0].coreId !== 'rental'
    || build.platformArchiveSha256 !== previous.platform.sha256 || !isDeepStrictEqual(build.publicAi, added[0])
    || !isDeepStrictEqual(build.pending, pending))
    throw Error('v3 的增量锁、构建记录与原普通安装不同');
  // 不读取可能损坏的运行模块，但其固定选择仍须完整配对。不能用正确的前任替一份错宿主材料背书。
  requireRecoveryHostSelection(context, build, previous, true);
  const expectedSource = { format: 'rental-activation-ai-runtime-1', platform: lock.base.platform.source,
    cores: lock.base.cores.map(({ manifest, sha256 }) => ({ coreId: manifest.id, source: manifest.source, sha256 })),
    extension: lock.postCapability[0].migration.source };
  if (!isDeepStrictEqual(JSON.parse(read(runtimeSource)), expectedSource))
    throw Error('v3 的运行来源未保留完整原 Core 顺序、底座或 Rental 扩展来源');
  // The v3 application can be damaged. Read its pinned archives using the
  // verified predecessor's contracts and compare every Core with that predecessor.
  const fromPrior = createRequire(path.join(priorDirectory, 'apps/rental-api/package.json'));
  const fixedContract = (specifier, file) => {
    const resolved = fromPrior.resolve(specifier);
    if (!samePath(resolved, path.join(priorDirectory, file))) throw Error('恢复归档合同没有使用固定普通前任：' + specifier);
    prior.requirePinned(file, pack.readOrdinary(resolved));
    return fromPrior(resolved);
  };
  const archiveContract = fixedContract('@rental-os/core-contracts/archive', 'packages/core-contracts/dist/archive.js');
  const { CorePackageArchiveIndexSchema } = fixedContract('@rental-os/platform-core-host/core-package-preflight',
    'packages/platform-core-host/dist/core-package-preflight/index.js');
  const readArchive = file => current.requirePinned(file, pack.readOrdinary(path.join(directory, file), archiveContract.CORE_ARCHIVE_LIMITS.totalBytes));
  const archiveContracts = { CorePackageArchiveIndexSchema, readCoreArchive: archiveContract.readCoreArchive };
  const corePackages = pack.readFixedCorePackages(priorDirectory, previous);
  const coreArchives = readCoreBaselineArchives(corePackages, readArchive, archiveContracts, 'all');
  requirePublicAiActivationArchive(added[0], readArchive, archiveContracts);
  const platformReference = `platform-${previous.platform.sha256}`, platformFile = `${platformReference}.tgz`;
  const index = CorePackageArchiveIndexSchema.parse(JSON.parse(readArchive(`${archiveDirectory}/index.json`)));
  if (!isDeepStrictEqual(index.artifacts.filter(item => item.artifact.kind === 'platform'),
    [{ reference: platformReference, file: platformFile, artifact: { kind: 'platform', release: previous.platform } }])
    || hash(readArchive(`${archiveDirectory}/${platformFile}`)) !== previous.platform.sha256)
    throw Error('v3 的完整底座归档与直接普通前任不同');
  const receipts = requireOriginalHistoryContinuity(previous, input.observed.originalMigrations, prior.verified, requireCoreActivationHistory);
  requireCoreActivationBaseline(previous, input.observed.observed);
  if (!isDeepStrictEqual(receipts, lock.originalMigrations)) throw Error('v3 未保留直接前任的完整原迁移账');

  const preparationBytes = read(provenanceFile);
  const preparation = CoreInstallationPreparationSchema.parse(JSON.parse(preparationBytes));
  const data = readPreparedData(path.join(directory, deploymentDirectory), [...receipts, ...pending]);
  for (const [file, bytes] of data) current.requirePinned(`${deploymentDirectory}/${file}`, bytes);
  if (!isDeepStrictEqual(preparation, createCoreInstallationPreparation({ lock, files: data })))
    throw Error('v3 的实际 schema、迁移材料与固定准备清单不同');
  const { describeActivationClientSource } = require('./prepare-selected-prisma-schema.cjs');
  const npmLockBytes = read('package-lock.json');
  if (hash(npmLockBytes) !== context.originalNpmLockSha256 || build.npmLockSha256 !== context.originalNpmLockSha256
    || !isDeepStrictEqual(build.source, added[0].source)
    || !isDeepStrictEqual(build.source, lock.postCapability.find(item => item.coreId === 'rental')?.migration.source)
    || !isDeepStrictEqual(build.activationClientSource, describeActivationClientSource(build.source?.commit, previous,
      previousBytes, npmLockBytes, data.get('schema.prisma'), previousContextSha256)))
    throw Error('v3 的隔离 Client 来源与直接普通前任、固定源码、npm 锁或完整 schema 不同');
  const priorData = readPreparedData(path.join(priorDirectory, deploymentDirectory), receipts);
  const original = ['migrations/migration_lock.toml', ...receipts.map(item => `migrations/${item.migrationName}/migration.sql`)];
  if (priorData.size !== original.length + 2 || !priorData.has('schema.prisma') || !priorData.has('core.deployment.lock.json')
    || original.some(file => !priorData.get(file)?.equals(data.get(file))))
    throw Error('v3 的原 SQL 或迁移执行器与普通前任不同');
  for (const [file, bytes] of priorData) prior.requirePinned(`${deploymentDirectory}/${file}`, bytes);
  // 运行文件损坏时仍可审阅已核准备目录。顺序取原 v3 合同，
  // 不按文件名重排，也不把准备计划解释为现库执行状态或回退许可。
  const describeMaterial = entry => {
    if (!entry) throw Error('v3 恢复计划缺少原准备材料登记');
    return { ...entry, file: path.join(directory, deploymentDirectory, entry.path) };
  };
  const preparedFiles = new Map(preparation.files.map(entry => [entry.path, entry]));
  const migrationPlan = { schema: describeMaterial(preparation.schema), migrationLock: describeMaterial(preparation.migrationLock),
    migrations: pending.map((entry, index) => ({ ...entry, order: index + 1,
      ...describeMaterial(preparedFiles.get(`migrations/${entry.migrationName}/migration.sql`)) })) };
  current.requirePinnedUnchanged();
  prior.requireUnchanged();
  requireActivationObservationUnchanged(baseline, input.baselineSha256);
  return { status: 'previous-runtime-verified', currentRuntime: 'not-checked', database: 'not-checked',
    lockSha256, contextSha256, previousLockSha256, baselineSha256: input.baselineSha256,
    originalHistorySha256: prior.verified.originalHistorySha256, preparationSha256: hash(preparationBytes),
    preparedAdditions: pending.length, migrationPlan,
    coreArchives: describeCoreArchives(directory, previous.cores, coreArchives),
    recovery: describeOrdinaryRecovery(previousCandidate, prior) };
}

const recoveryCommand = 'node scripts/rental-platform-baseline.cjs ';
const recoveryInputs = ' --candidate <名称> --lock-sha256 <候选锁 SHA256> --context-sha256 <候选上下文 SHA256> --baseline <原采集 JSON 绝对路径>';
const recoveryPrior = ' --previous-candidate <直接普通前任名称> --previous-context-sha256 <前任上下文 SHA256>';
const recoveryUsage = '用法：' + recoveryCommand + 'check-recovery' + recoveryInputs
  + ' [' + recoveryPrior.trimStart() + ' [--previous-runtime-only] | --previous-core-archive <Core-ID=绝对 TGZ> ...]\n'
  + '      ' + recoveryCommand + 'check-activation-recovery' + recoveryInputs + recoveryPrior;

module.exports = { inspectLegacyPlatformBaseline, describeOrdinaryForwardInputs, readPinnedPlatformArchive, readActivationObservation, requireActivationObservationUnchanged, platformBaselineDirectory,
  readActivationDatabase, capturePlatformBaseline, preparePlatformBaseline, prepareRentalBaseline, requireOrdinaryBaselineTransition,
  originalMigrationHistorySha256, requireOriginalHistoryContinuity, loadCandidateActivationContract, activationContractFile,
  readSourceDevelopmentReceipt, parseSourceDevelopmentReceipt, readOrdinaryCandidateReceipt, readVerifiedOrdinaryCandidate,
  readPreparedData, readSourcePreparedData, platformBaselineFormat, rentalBaselineFormat };

if (require.main === module) {
  (async () => {
    const [command, ...args] = process.argv.slice(2);
    if (command === '--help' && !args.length) { console.log(recoveryUsage); return; }
    const activation = command === 'check-activation-recovery';
    if (!activation && command !== 'check-recovery') throw Error(recoveryUsage);
    const names = { '--candidate': 'candidate', '--lock-sha256': 'lockSha256', '--context-sha256': 'contextSha256',
      '--baseline': 'baseline', '--previous-candidate': 'previousCandidate', '--previous-context-sha256': 'previousContextSha256' };
    const options = {};
    for (let index = 0; index < args.length;) {
      const flag = args[index++];
      if (!activation && flag === '--previous-runtime-only' && !options.previousRuntimeOnly) {
        options.previousRuntimeOnly = true;
        continue;
      }
      const value = args[index++];
      if (!value || value.startsWith('--')) throw Error(recoveryUsage);
      if (!activation && flag === '--previous-core-archive') (options.previousCoreArchives ??= []).push(value);
      else {
        if (!Object.hasOwn(names, flag) || Object.hasOwn(options, names[flag])) throw Error(recoveryUsage);
        options[names[flag]] = value;
      }
    }
    console.log(JSON.stringify(await (activation ? checkActivationRecovery(options) : checkOrdinaryRecovery(options))));
  })().catch(error => { console.error(error.message); process.exitCode = 1; });
}
