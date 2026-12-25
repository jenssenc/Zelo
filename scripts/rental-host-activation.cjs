'use strict';
/** 同仓多 Core 的固定前后台材料。复用原包、原账观察和公共构建器，只发布待部署候选。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { isDeepStrictEqual } = require('node:util');
const pack = require('./package-rental-host.cjs');
const { platformBaselineDirectory, readPinnedPlatformArchive, readActivationObservation,
  requireOriginalHistoryContinuity, loadCandidateActivationContract, readOrdinaryCandidateReceipt, readVerifiedOrdinaryCandidate,
  platformBaselineFormat, rentalBaselineFormat } = require('./rental-platform-baseline.cjs');
const { selectActivationHost, selectActivationWorkspaces, activationWebPackages, selectActivationWebLinks,
  requireActivationDependencyLock, collaborationAdapters } = require('./rental-host-lock.cjs');
const { compileRentalPlatformSource, publicDirectories } = require('./rental-platform-build.cjs');
const { selectedCompilerOptions, samePrismaSchema } = require('./build-selected-prisma.cjs');

const root = path.resolve(__dirname, '..');
const slash = file => file.split(path.sep).join('/');
const absolute = file => slash(path.resolve(root, file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const candidateParent = path.join(root, 'output/development');
const deploymentDirectory = 'apps/rental-api/prisma-deployment';
const lockFile = `${deploymentDirectory}/core.deployment.lock.json`;
const previousFile = 'core.deployment.lock.json';
const contextFile = 'rental-host.context.json';
const provenanceFile = 'rental-host.deployment-provenance.json';
const buildFile = 'rental-host.build-provenance.json';
const runtimeSource = 'apps/rental-api/prisma/ai-extension/runtime-source.json';
const storage = 'CORE_PACKAGE_STORAGE_ROOT';
const storageDirectory = 'core-package-storage';
const archiveDirectory = `${storageDirectory}/archives`;
const publicDataDirectory = 'public-ai-data';
const clientDirectories = ['apps/platform-api/generated/client', 'apps/rental-api/generated/client'];
const webPlatformPaths = ['packages/platform-admin/src/', 'packages/platform-admin/config/', 'packages/platform-admin/public/',
  'packages/ui-arc/', 'packages/ui-motiq/runtime/'];
const publicWeb = 'packages/platform-admin';

function webPlatformTsconfigs(profile) {
  // CRM 通过 platform-admin 应用继承公共配置；Rental 和两份 AI 后台包直接继承公共配置。
  return [...(profile.webMode === 'rental-collaboration' ? ['apps/platform-admin/tsconfig.json'] : []), `${publicWeb}/tsconfig.json`];
}

function get(files, file) {
  const bytes = files.get(file);
  if (!bytes?.byteLength) throw Error('缺少固定构建或运行文件：' + file);
  return Buffer.from(bytes);
}
function describe(files) {
  return [...files].sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([file, bytes]) => ({ file, sha256: hash(bytes) }));
}

function webFileAllowed(file, profile) {
  return !file.split('/').some(part => /^(?:dist(?:-|$)|output$|node_modules$|\.git$|\.env(?:\.|$)|test$|tests$|__tests__$)/iu.test(part))
    && (['package.json', 'tsconfig.base.json', `${publicWeb}/package.json`, ...webPlatformTsconfigs(profile)].includes(file)
      || [...webPlatformPaths, ...activationWebPackages.filter(directory => directory !== publicWeb).map(directory => directory + '/'),
        profile.web + '/', 'config/']
        .some(prefix => file.startsWith(prefix)));
}

function requireWebEvidence(evidence, profile, api) {
  const workspaces = [...activationWebPackages, profile.web];
  const required = ['package.json', 'tsconfig.base.json', 'config/environment.cjs', `${profile.web}/index.html`,
    `${profile.web}/vite.config.ts`, `${publicWeb}/config/vite.ts`, ...webPlatformTsconfigs(profile),
    ...workspaces.map(dir => `${dir}/package.json`), ...workspaces.filter(dir => dir !== publicWeb).map(dir => `${dir}/tsconfig.json`)];
  if (evidence?.app !== profile.web || evidence.mode !== profile.webMode || !Array.isArray(evidence.files)
    || evidence.files.length > api.CORE_ARCHIVE_LIMITS.files) throw Error('候选未登记同次 Web 源码和构建配置');
  const names = new Set();
  for (const item of evidence.files) {
    const file = api.CorePackagePathSchema.parse(item?.file), canonical = file.toLowerCase();
    if (!webFileAllowed(file, profile) || !/^[a-f0-9]{64}$/u.test(item.sha256 ?? '') || names.has(canonical))
      throw Error('候选 Web 材料越界或重复：' + file);
    names.add(canonical);
  }
  const missing = required.find(file => !names.has(file));
  if (missing) throw Error('候选缺少固定 Web 入口或构建依赖：' + missing);
}

/** 只走归档内能静态定位的相对导入。开发树可见的文件未必已在原包清单中。 */
function requireAdminDependencies(ts, files, entry, owner, prefix = '') {
  const pending = new Set([entry]), missing = new Map();
  const suffixes = ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json'];
  for (const file of pending) {
    const bytes = files.get(file);
    if (!bytes?.byteLength) throw Error(`${owner} 缺少后台入口：${file}`);
    if (!/\.[cm]?[jt]sx?$/u.test(file)) continue;
    for (const { fileName } of ts.preProcessFile(Buffer.from(bytes).toString('utf8'), true, true).importedFiles) {
      if (!/^\.{1,2}\//u.test(fileName)) continue;
      const relative = fileName.split(/[?#]/u, 1)[0];
      const base = path.posix.join(path.posix.dirname(file), relative);
      if (base === '..' || base.startsWith('../') || base.includes('\\'))
        throw Error(`${owner} 后台依赖越出原包：${file} -> ${relative}`);
      // 公共成果之外的公共组件可能经 Vite 适配。Core 入口则检查整个包。
      if (prefix && !base.startsWith(prefix)) continue;
      const candidates = [base];
      if (/\.[cm]?jsx?$/u.test(base)) {
        candidates.push(base.replace(/j(sx?)$/u, 't$1'));
        if (base.endsWith('.js')) candidates.push(base.slice(0, -3) + '.tsx');
      }
      for (const suffix of suffixes) candidates.push(base + suffix);
      for (const suffix of suffixes) candidates.push(base + '/index' + suffix);
      const dependency = candidates.find(key => files.get(key)?.byteLength);
      if (dependency) pending.add(dependency);
      else if (!missing.has(base) && missing.size < 8) missing.set(base, `${file} -> ${relative}`);
    }
  }
  if (missing.size) throw Error(`${owner} 归档缺少后台依赖：${[...missing.values()].join('；')}`);
}

function requireCoreAdminDependencies(ts, { pin, files }) {
  const { id, version, entries } = pin.manifest;
  if (entries.admin) requireAdminDependencies(ts, files, entries.admin, `${id}@${version}`);
}

/** 只解析已固定的配置字节。不能让 Vite 沿 extends/references 读到活动源码或残留依赖。 */
function requireWebConfigDependencies(files, profile) {
  const ts = require('typescript'), visited = new Set(), visiting = new Set();
  const coreIndex = `${publicWeb}/src/core/index.ts`;
  if (files.has(coreIndex) && ts.preProcessFile(get(files, coreIndex).toString('utf8'), true, true)
    .importedFiles.some(ref => ref.fileName === './artifacts')) {
    const directory = `${publicWeb}/src/core/artifacts/`;
    requireAdminDependencies(ts, files, directory + 'index.ts', publicWeb, directory);
  }
  const resolveConfig = (from, value, reference) => {
    if (typeof value !== 'string' || !value || value.includes('\\') || value.includes(':')
      || path.posix.isAbsolute(value) || !reference && !/^\.\.?\//u.test(value))
      throw Error('固定 Web 配置仅支持候选内的相对配置依赖：' + from);
    const target = path.posix.normalize(path.posix.join(path.posix.dirname(from), value));
    const candidates = reference ? [target.endsWith('.json') ? target : target + '/tsconfig.json']
      : target.endsWith('.json') ? [target] : [target, target + '.json'];
    const selected = candidates.find(file => file.endsWith('.json') && webFileAllowed(file, profile) && files.has(file));
    if (!selected) throw Error('固定 Web 配置依赖缺失或越界：' + from + ' -> ' + value);
    return selected;
  };
  const visit = file => {
    if (visiting.has(file)) throw Error('固定 Web 配置依赖成环：' + file);
    if (visited.has(file)) return;
    if (visiting.size >= 64) throw Error('固定 Web 配置依赖层级超过核定范围：' + file);
    const parsed = ts.parseConfigFileTextToJson(file, get(files, file).toString('utf8'));
    if (parsed.error) throw Error('固定 Web 配置无效：' + file + '：' + ts.flattenDiagnosticMessageText(parsed.error.messageText, '\n'));
    const config = parsed.config;
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('固定 Web 配置须为对象：' + file);
    visiting.add(file);
    if (config.extends !== undefined) {
      const parents = Array.isArray(config.extends) ? config.extends : [config.extends];
      for (const parent of parents) visit(resolveConfig(file, parent, false));
    }
    if (config.references !== undefined) {
      if (!Array.isArray(config.references)) throw Error('固定 Web 配置 references 无效：' + file);
      for (const reference of config.references) visit(resolveConfig(file, reference?.path, true));
    }
    visiting.delete(file);
    visited.add(file);
  };
  // 一并核协作模式的显式配置，不能只验证默认 tsconfig 后漏掉实际构建入口。
  for (const file of files.keys()) if (/(?:^|\/)tsconfig(?:\.[\w-]+)?\.json$/u.test(file)) visit(file);
}

function captureWebBuild(profile, source, platformFiles, api) {
  const { readBuildSnapshot } = require('./rental-build-snapshot.cjs');
  const snapshot = readBuildSnapshot(source.commit, root, [profile.web, ...activationWebPackages.filter(directory => directory !== publicWeb),
    'config', 'package.json', 'tsconfig.base.json']);
  const files = new Map([...snapshot.files].map(([file, bytes]) => [slash(path.relative(root, file)), bytes])
    .filter(([file]) => webFileAllowed(file, profile)));
  for (const [file, bytes] of platformFiles)
    if (file === `${publicWeb}/package.json` || webPlatformPaths.some(prefix => file.startsWith(prefix)) && webFileAllowed(file, profile))
      files.set(file, bytes);
  for (const file of webPlatformTsconfigs(profile)) files.set(file, get(platformFiles, file));
  const evidence = { app: profile.web, mode: profile.webMode, files: describe(files) };
  requireWebEvidence(evidence, profile, api);
  requireWebConfigDependencies(files, profile);
  if ([...files.values()].some(bytes => bytes.length > api.CORE_ARCHIVE_LIMITS.fileBytes)
    || [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0) > api.CORE_ARCHIVE_LIMITS.totalBytes)
    throw Error('候选 Web 运行材料超过原包读取上限');
  return { files, evidence };
}

function verifyWebBuild(directory, evidence, profile, lock, corePackages) {
  const { CorePackagePathSchema } = require('@rental-os/core-contracts');
  const { CORE_ARCHIVE_LIMITS } = require('@rental-os/core-contracts/archive');
  const { readPackageArtifacts } = require('@rental-os/core-contracts/package');
  requireWebEvidence(evidence, profile, { CorePackagePathSchema, CORE_ARCHIVE_LIMITS });
  const { files } = readPackageArtifacts(directory, evidence.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  requireWebConfigDependencies(files, profile);
  const ts = require('typescript');
  for (const core of corePackages) requireCoreAdminDependencies(ts, core);
  const links = selectActivationWebLinks(lock, dir => JSON.parse(get(files, `${dir}/package.json`)), profile, corePackages.map(core => core.pin));
  for (const [link, workspace] of links) {
    const entry = path.join(directory, link);
    if (!fs.lstatSync(entry).isSymbolicLink() || path.relative(path.join(directory, workspace), fs.realpathSync(entry)) !== '')
      throw Error('Web 工作区链接未指向同次候选：' + workspace);
  }
}
function candidateDirectory(name) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/u.test(name))
    throw Error('--candidate 须指定 1–63 字符的小写候选名');
  return path.join(candidateParent, `public-ai-${name}`);
}
function apiFor(read) {
  return Object.assign({}, ...['', '/archive', '/package', '/platform-source', '/deployment', '/phased-installation', '/capability-activation']
    .map(suffix => read('@rental-os/core-contracts' + suffix)));
}

function priorBaselineDirectory(previousLock) {
  const [candidate, ...relative] = slash(path.relative(candidateParent, previousLock)).split('/');
  const name = /^platform-baseline-([a-z0-9][a-z0-9-]{0,62})$/u.exec(candidate)?.[1];
  return name && relative.join('/') === lockFile ? platformBaselineDirectory(name) : undefined;
}

function selectActivationInputs({ previousLock, previousCoreArchives }) {
  const { CoreDeploymentLockSchema } = require('@rental-os/core-contracts');
  const previousBytes = pack.readOrdinary(previousLock, 8 * 1024 * 1024);
  const previous = CoreDeploymentLockSchema.parse(JSON.parse(previousBytes));
  if (previous.dataCapabilities?.length) throw Error('须选择实际安装且未启用数据能力的完整普通 v1 锁');
  const profile = selectActivationHost(previous.cores);
  if (previous.platform.versions.node !== process.versions.node)
    throw Error('当前 Node 版本与原底座锁不同');
  const installedDirectory = priorBaselineDirectory(previousLock);
  if (installedDirectory && previousCoreArchives?.length) throw Error('已采用普通候选须使用其自带原 Core 包');
  const installedReceipt = installedDirectory ? readOrdinaryCandidateReceipt(installedDirectory, hash(previousBytes)) : undefined;
  return { previous, previousBytes, profile, installedDirectory, installedReceipt };
}

function coreBaselineArchiveEntry(pin) {
  const reference = `${pin.manifest.id}-${pin.sha256}`;
  return { reference, file: `${reference}.tgz`, artifact: { kind: 'core', pin } };
}

/** 前进 Rental 候选保留原打包器的 TGZ，摘要和登记均须与已选 pin 配对。 */
function readRentalBaselineArchive(pin, read, indexSchema, required = true) {
  const expected = coreBaselineArchiveEntry(pin);
  const index = indexSchema.parse(JSON.parse(read(`${archiveDirectory}/index.json`)));
  if (!required && !index.artifacts.some(item => item.reference === expected.reference
    || item.artifact.kind === 'core' && item.artifact.pin.manifest.id === pin.manifest.id)) return;
  if (!isDeepStrictEqual(index.artifacts.find(item => item.reference === expected.reference), expected))
    throw Error('Rental 前进候选缺少与当前 pin 一致的原归档登记');
  const bytes = read(`${archiveDirectory}/${expected.file}`);
  if (hash(bytes) !== pin.sha256) throw Error('Rental 前进候选的原归档摘要与当前 pin 不同');
  return bytes;
}

/** 只传递已有的原 TGZ。旧候选未登记的 Core 仍核完整展开包，不从同版本源码补造归档。 */
function readCoreBaselineArchives(corePackages, read, { CorePackageArchiveIndexSchema, readCoreArchive }, requireRental = false) {
  const index = CorePackageArchiveIndexSchema.parse(JSON.parse(read(`${archiveDirectory}/index.json`))), archives = new Map();
  for (const item of index.artifacts) {
    if (item.artifact.kind !== 'core') continue;
    const coreId = item.artifact.pin.manifest.id, core = corePackages.find(({ pin }) => pin.manifest.id === coreId);
    if (!core || archives.has(coreId) || !isDeepStrictEqual(item, coreBaselineArchiveEntry(core.pin)))
      throw Error('候选 Core 原归档登记与当前完整选择不同：' + coreId);
    const bytes = read(`${archiveDirectory}/${item.file}`), original = readCoreArchive(bytes, core.pin.sha256);
    if (original.files.size !== core.files.size || [...original.files].some(([file, content]) =>
      !core.files.has(file) || !Buffer.from(content).equals(Buffer.from(core.files.get(file)))))
      throw Error('Core 原归档与同次固定工作区不一致：' + coreId);
    archives.set(coreId, Buffer.from(bytes));
  }
  if (requireRental && !archives.has('rental')) throw Error('Rental 前进候选缺少原打包器归档');
  return archives;
}

/** 只投影已核的原归档位置；旧候选没有 TGZ 时明确留空，不把完整展开包冒认为原压缩文件。 */
function describeCoreArchives(directory, cores, archives) {
  return cores.map(pin => {
    const entry = archives.has(pin.manifest.id) ? coreBaselineArchiveEntry(pin) : undefined;
    return { coreId: pin.manifest.id, version: pin.manifest.version, sha256: pin.sha256,
      reference: entry?.reference ?? null, file: entry ? path.join(directory, archiveDirectory, entry.file) : null };
  });
}

/** Schema 准备与候选构建核同一批原归档；读取原账和检查已采用宿主仍属于完整准备。 */
async function readActivationArchives({ previousLock, platformArchive, previousCoreArchives },
  { previous, previousBytes, installedDirectory, installedReceipt }) {
  if (installedDirectory) platformArchive ??= path.join(installedDirectory, storageDirectory, 'archives', `platform-${previous.platform.sha256}.tgz`);
  const { archive, platformFiles } = await readPinnedPlatformArchive(previous, previousLock, platformArchive);
  const corePackages = pack.readFixedCorePackages(installedDirectory ?? root, previous, { previousCoreArchives });
  if (installedDirectory) {
    const previousLockSha256 = hash(previousBytes);
    const read = file => installedReceipt.requirePinned(file, pack.readOrdinary(path.join(installedDirectory, file)));
    const preparation = JSON.parse(read(provenanceFile));
    if (![platformBaselineFormat, rentalBaselineFormat].includes(preparation.format) || preparation.status !== 'prepared'
      || preparation.deployment !== 'pending' || preparation.candidateLockSha256 !== previousLockSha256
      || !isDeepStrictEqual(preparation.platform, previous.platform) || !isDeepStrictEqual(preparation.migrations, []))
      throw Error('原普通候选缺少与实际原锁配对的准备记录');
    {
      const fromCandidate = createRequire(path.join(installedDirectory, 'apps/rental-api/package.json'));
      const { CorePackageArchiveIndexSchema } = fromCandidate('@rental-os/platform-core-host/core-package-preflight');
      const { readCoreArchive } = fromCandidate('@rental-os/core-contracts/archive');
      const originals = readCoreBaselineArchives(corePackages, read, { CorePackageArchiveIndexSchema, readCoreArchive },
        preparation.format === rentalBaselineFormat);
      for (const core of corePackages) if (originals.has(core.pin.manifest.id)) core.archiveBytes = originals.get(core.pin.manifest.id);
    }
    installedReceipt.requireUnchanged();
  }
  return { archive, platformFiles, corePackages };
}

async function readPreparationInputs(options) {
  const inputs = selectActivationInputs(options);
  const { previous, previousBytes, installedDirectory } = inputs;
  const previousLockSha256 = hash(previousBytes);
  const observation = readActivationObservation(options.baseline, previousLockSha256, Boolean(installedDirectory));
  const installedReceipt = inputs.installedReceipt ? await readVerifiedOrdinaryCandidate(installedDirectory, previousLockSha256,
    inputs.installedReceipt.contextDigest, true) : undefined;
  if (installedReceipt) {
    requireOriginalHistoryContinuity(previous, observation.observed.originalMigrations, installedReceipt.verified,
      loadCandidateActivationContract(installedDirectory).requireCoreActivationHistory);
  }
  const selected = { ...inputs, installedReceipt };
  return { ...selected, ...await readActivationArchives(options, selected), ...observation };
}

function requireActivationPredecessorDependencies({ installedDirectory, installedReceipt }, npmLock) {
  if (!installedReceipt) return;
  // 两个宿主可用各自的工作区包，但成对切换必须共用原外部依赖安装。
  const previousNpmLock = installedReceipt.requirePinned('package-lock.json', pack.readOrdinary(path.join(installedDirectory, 'package-lock.json')));
  requireActivationDependencyLock(npmLock, JSON.parse(previousNpmLock));
}

/** 只解析 Prisma 5.22 的生成入口，核实际使用的 schema 并找出随包 native 引擎。 */
function requireSelectedClientRuntime(ts, runtime, schema, directory) {
  const fail = () => Error('所选 Prisma 5.22 Client 的入口、schema 或随包引擎选择不一致：' + directory);
  const parsed = ts.createSourceFile('index.js', runtime.toString('utf8'), ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
  if (parsed.parseDiagnostics.length) throw fail();
  const named = (node, name) => node && ts.isIdentifier(node) && node.text === name;
  const declarations = parsed.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : []);
  const initializer = name => {
    const matches = declarations.filter(node => named(node.name, name));
    return matches.length === 1 ? matches[0].initializer : undefined;
  };
  const config = initializer('config'), client = initializer('PrismaClient');
  if (!config || !ts.isObjectLiteralExpression(config) || !client || !ts.isCallExpression(client)
    || !named(client.expression, 'getPrismaClient') || client.arguments.length !== 1 || !named(client.arguments[0], 'config')) throw fail();
  const exported = parsed.statements.some(statement => {
    if (!ts.isExpressionStatement(statement) || !ts.isBinaryExpression(statement.expression)) return false;
    const { left, right, operatorToken } = statement.expression;
    return operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isPropertyAccessExpression(left)
      && named(left.expression, 'exports') && named(left.name, 'PrismaClient') && named(right, 'PrismaClient');
  });
  if (!exported) throw fail();
  const fields = node => {
    if (!node || !ts.isObjectLiteralExpression(node)) throw fail();
    const result = new Map();
    for (const prop of node.properties) {
      if (!ts.isPropertyAssignment(prop) || !ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name) || result.has(prop.name.text)) throw fail();
      result.set(prop.name.text, prop.initializer);
    }
    return result;
  };
  const values = fields(config);
  const version = values.get('clientVersion'), inline = values.get('inlineSchema');
  if (!version || !ts.isStringLiteral(version) || version.text !== '5.22.0'
    || !inline || !ts.isStringLiteral(inline) || !Buffer.from(inline.text, 'utf8').equals(schema)) throw fail();
  const generator = fields(values.get('generator')), type = fields(generator.get('config')).get('engineType');
  const binaryTargets = generator.get('binaryTargets');
  if (!type || !ts.isStringLiteral(type) || type.text !== 'library' || values.get('copyEngine')?.kind !== ts.SyntaxKind.TrueKeyword
    || values.has('prismaPath') || !binaryTargets || !ts.isArrayLiteralExpression(binaryTargets)) throw fail();
  const nativeTargets = binaryTargets.elements.map(fields).filter(item => item.get('native')?.kind === ts.SyntaxKind.TrueKeyword);
  const target = nativeTargets[0]?.get('value');
  if (nativeTargets.length !== 1 || !target || !ts.isStringLiteral(target) || !/^[a-z0-9][a-z0-9.-]*$/u.test(target.text)) throw fail();
  if (process.platform === 'win32') {
    if (target.text !== 'windows') throw fail();
    return 'query_engine-windows.dll.node';
  }
  if (process.platform === 'darwin') {
    if (target.text !== (process.arch === 'arm64' ? 'darwin-arm64' : 'darwin')) throw fail();
    return `libquery_engine-${target.text}.dylib.node`;
  }
  if (target.text === 'windows' || target.text.startsWith('darwin')) throw fail();
  return `libquery_engine-${target.text}.so.node`;
}

function readClient(declarationFile, expectedRoot, installedDirectory) {
  if (!path.isAbsolute(declarationFile) || path.basename(declarationFile) !== 'index.d.ts')
    throw Error('所选 Client 须指定本工作区专属 index.d.ts 的绝对路径');
  const parent = path.dirname(path.resolve(declarationFile)), location = slash(path.relative(root, parent));
  const installed = installedDirectory && path.relative(path.join(installedDirectory, expectedRoot), parent) === '';
  if (!installed && location !== expectedRoot && (expectedRoot !== clientDirectories[1]
    || !/^output\/development\/public-ai-client-[a-z0-9][a-z0-9-]{0,62}\/generated\/client$/u.test(location)))
    throw Error('所选 Client 须位于本工作区的专属生成目录');
  const files = pack.readTree(parent, file => /^(?:runtime\/)?[\w.-]+\.(?:js|mjs|ts|json|prisma|node|wasm)$/u.test(file));
  const metadata = JSON.parse(get(files, 'package.json'));
  if (metadata.main !== 'index.js' || metadata.version !== '5.22.0') throw Error('所选 Client 缺少原 Prisma 5.22.0 入口');
  const schema = get(files, 'schema.prisma');
  get(files, requireSelectedClientRuntime(require('typescript'), get(files, 'index.js'), schema, expectedRoot));
  return { files, directory: expectedRoot, client: absolute(`${expectedRoot}/index.d.ts`),
    schema: schema.toString('utf8'), declarations: get(files, 'index.d.ts').toString('utf8') };
}

function clientRecord(ts, selected, mode, schema) {
  if (!samePrismaSchema(selected.schema, schema)) throw Error('所选 Client 与原完整 schema 不一致：' + selected.directory);
  const checked = selectedCompilerOptions(ts, absolute(path.posix.dirname(path.posix.dirname(selected.directory)) + '/tsconfig.json'),
    {}, { mode, client: selected.client }, file => selected.files.get(path.basename(file))?.toString('utf8'));
  return { directory: selected.directory, mode, models: checked.models, schemaSha256: hash(schema), files: describe(selected.files) };
}

function requirePhysicalRuntime(destination, runtime, npmLock) {
  for (const item of runtime.resolutions) {
    const from = path.join(destination, item.from), owner = createRequire(from);
    const resolved = fs.realpathSync(owner.resolve(item.specifier));
    if (item.expected) {
      if (path.relative(path.join(destination, item.expected), resolved) !== '')
        throw Error('同次协作 AI 运行出口解析到了其他副本：' + item.specifier);
      continue;
    }
    const directory = path.join(root, item.dependency);
    const relative = path.relative(directory, resolved);
    const metadata = JSON.parse(pack.readOrdinary(path.join(directory, 'package.json')));
    if (!relative || relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative)
      || metadata.version !== npmLock.packages[item.dependency].version)
      throw Error('实际第三方模块未解析到当前工作区原锁：' + item.specifier);
  }
}

function packageData(build, memory, source) {
  const directory = 'packages/ai-native-data';
  const locate = name => absolute(`${directory}/dist-public/${name}.js`);
  const reader = memory.load(locate('public-data-package')), data = memory.load(locate('public-data'));
  const files = new Map([...data.PUBLIC_AI_DATA_FILES.map(item => item.file), 'LICENSE', 'README.public.md']
    .map(file => [file, get(build.snapshot.files, absolute(`${directory}/${file}`))]));
  for (const name of ['public-data', 'public-data-package', 'public-postgres-data']) for (const suffix of ['js', 'd.ts']) {
    const file = `${name}.${suffix}`;
    files.set(`dist/${file}`, Buffer.from(build.outputs.get(absolute(`${directory}/dist-public/${file}`))));
  }
  const result = reader.createPublicAiDataRelease({ files, source });
  reader.readPublicAiDataPackage(result.files, result.release);
  return result;
}

function fixedHostSources(sourceIdentity, paths, extra = [], readSource = require('./rental-build-snapshot.cjs').readBuildSnapshot) {
  const fixed = readSource(sourceIdentity, root, ['package-lock.json', 'tsconfig.base.json', 'LICENSE', ...paths, ...extra]);
  // 只有随后按部署锁读取的 Core 可以携带现成产物；项目编译从固定源码开始。
  const sourceFiles = new Map([...fixed.files].filter(([file]) =>
    !/(?:^|\/)(?:dist(?:-[^/]+)?|generated)\//u.test(slash(path.relative(root, file)))));
  const npmLockBytes = get(sourceFiles, absolute('package-lock.json')), npmLock = JSON.parse(npmLockBytes);
  // Workspace versions come from the selected fixed source and original Core
  // packages. The compiler reads their virtual files; only external modules
  // use this installation, so those exact identities must remain unchanged.
  // selectActivationWorkspaces still checks every selected manifest and link.
  requireActivationDependencyLock(npmLock, JSON.parse(pack.readOrdinary(path.join(root, 'package-lock.json'))));
  return { sourceFiles, npmLockBytes, npmLock };
}

/** 在编译或隔离 Client 准备之前核正式出口。仅消费所选固定材料，不借活动包补声明。 */
function requireFixedHostExports(readMetadata, publicAi) {
  const entries = [
    ['packages/core-contracts', '@rental-os/core-contracts', 'capability-activation', 'dist/capability-activation.js'],
    ['packages/core-host', '@rental-os/core-host', 'postgres-capability-activation', 'dist/postgres-capability-activation.js'],
    ['apps/rental-api', '@rental-os/rental-api', 'activation-baseline', 'dist/activation-baseline.js'],
    ...(publicAi ? [
      ['apps/rental-api', '@rental-os/rental-api', 'ai-activation-bootstrap', 'dist-ai/ai-activation-main.js'],
      ['apps/rental-api', '@rental-os/rental-api', 'ai-activation-deployment', 'dist-ai/ai-activation-deployment.js']
    ] : [])
  ];
  for (const [directory, name, subpath, expected] of entries) {
    const metadata = readMetadata(directory), specifier = `${name}/${subpath}`;
    try {
      if (metadata.name !== name || pack.workspaceExport(metadata, specifier) !== expected) throw Error('出口与宿主接点不同');
    } catch (cause) {
      throw Error(`固定宿主缺少或错配正式运行出口：${specifier}；核对 ${directory}/package.json，须解析到 ${expected}`, { cause });
    }
  }
}

function selectOptionalCoreSources(seed, profile, cores) {
  if (profile.id !== 'rental-collaboration') return;
  const selected = new Set(cores.map(({ manifest }) => manifest.id));
  const configs = ['apps/crm-api/tsconfig.rental-collaboration.json', 'apps/crm-api/tsconfig.rental-collaboration-ai.json'];
  for (const adapter of collaborationAdapters) {
    const source = absolute(`apps/crm-api/src/${adapter.module}.ts`);
    if (selected.has(adapter.id)) continue;
    // 未选 Core 的入口必须已有正式选择边界；旧源码不能靠删模块冒认支持该组合。
    // 历史无多式联运候选已允许不带适配叶，保留其原准备路径。
    if (!seed.has(source) && adapter.id === 'multimodal') continue;
    if (!seed.has(absolute(`apps/crm-api/src/${adapter.selection}.ts`)))
      throw Error('所选固定协作源码尚未支持不安装此 Core 的制备：' + adapter.id);
    seed.delete(source);
    for (const config of configs) {
      const file = absolute(config), bytes = seed.get(file);
      if (!bytes) continue;
      const value = JSON.parse(Buffer.from(bytes).toString('utf8'));
      if (!Array.isArray(value.include)) continue;
      const entry = `src/${adapter.module}.ts`;
      value.include = value.include.filter(item => item !== entry);
      seed.set(file, Buffer.from(JSON.stringify(value, null, 2) + '\n'));
    }
  }
}

function selectBuildClient(build, selected, mode, directories) {
  for (const [file, bytes] of selected.files) if (!file.endsWith('.node') && !file.endsWith('.wasm'))
    build.virtual.set(absolute(`${selected.directory}/${file}`), bytes.toString('utf8'));
  for (const directory of directories) build.selectedClients.set(absolute(directory), { ...selected, mode });
}

function seedBuiltModules(build, seed) {
  for (const [file, bytes] of seed) if (/\/dist(?:-[\w-]+)?\/.*\.(?:js|cjs|json|d\.ts)$/u.test(file))
    build.outputs.set(file, Buffer.from(bytes).toString('utf8'));
}

/** 在首个普通候选尚未存在时，从固定源码组装原读观察器。仍使用旧锁、原 Prisma 字节和已装 Core。 */
function createLegacyBaselineReader({ sourceCommit, observerTree, previous, prisma, expectedSchema, corePackages }) {
  const { createBuild } = require('./check-rental-package-build.cjs');
  const { readObserverTree, snapshotFromFiles } = require('./rental-build-snapshot.cjs');
  const { createMemoryBuild } = require('./rental-build-memory.cjs');
  const profile = selectActivationHost(previous.cores);
  const projects = [...publicDirectories.map(directory => `${directory}/tsconfig.json`), ...profile.ordinaryProjects];
  const directories = new Set(projects.map(project => path.posix.dirname(project)));
  const observerSources = ['packages/core-contracts/src/capability-activation.ts', 'packages/core-host/src/postgres-capability-activation.ts',
    'apps/rental-api/src/activation-baseline.ts',
    ...(profile.id === 'rental-collaboration' ? ['apps/crm-api/src/rental-collaboration-baseline.ts'] : [])];
  if (Boolean(sourceCommit) === Boolean(observerTree)) throw Error('旧锁观察器须选择一个固定提交或本地源码树');
  const { sourceFiles, npmLock } = fixedHostSources(sourceCommit ?? observerTree, directories, observerSources,
    observerTree ? readObserverTree : undefined);
  const seed = new Map(sourceFiles);
  const prefix = absolute('apps/platform-api/prisma') + '/';
  const selectedPrisma = new Map([...seed].filter(([file]) => file.startsWith(prefix))
    .map(([file, bytes]) => [file.slice(prefix.length), bytes]));
  if (!isDeepStrictEqual(selectedPrisma, prisma)) throw Error('读观察器的固定源码改变了原底座 Prisma 材料');
  for (const { workspace, files } of corePackages)
    for (const [file, bytes] of files) seed.set(absolute(`${workspace}/${file}`), bytes);
  selectOptionalCoreSources(seed, profile, previous.cores);
  selectActivationWorkspaces(npmLock, directory => JSON.parse(get(seed, absolute(`${directory}/package.json`))),
    previous.cores, publicDirectories, false);
  requireFixedHostExports(directory => JSON.parse(get(seed, absolute(`${directory}/package.json`))), false);
  const build = createBuild(path.join(root, 'node_modules'), { snapshot: snapshotFromFiles(sourceCommit, seed), quiet: true });
  if (build.ts.version !== npmLock.packages['node_modules/typescript']?.version) throw Error('观察器实际编译器与固定锁不同');
  seedBuiltModules(build, seed);
  const [platformClient, rentalClient] = clientDirectories.map(directory => readClient(path.join(root, directory, 'index.d.ts'), directory));
  clientRecord(build.ts, platformClient, 'platform', prisma.get('schema.prisma').toString('utf8'));
  clientRecord(build.ts, rentalClient, 'rental', expectedSchema);
  selectBuildClient(build, platformClient, 'platform', ['packages/platform-server', 'packages/platform-core-host', 'apps/platform-api']);
  selectBuildClient(build, rentalClient, 'rental', ['apps/rental-api', 'apps/crm-api']);
  for (const project of projects) build.compile(project);
  const { load } = createMemoryBuild(build);
  try {
    const readBaseline = profile.id === 'rental-collaboration'
      ? load(absolute(path.posix.dirname(profile.ordinaryEntry) + '/rental-collaboration-baseline.js'))
        .createRentalCrmActivationBaseline(previous)
      : load(build.exported('@rental-os/rental-api/activation-baseline', true)).createRentalActivationBaseline(previous);
    if (typeof readBaseline !== 'function') throw Error('原基线工厂未返回可调用的只读观察器');
    return readBaseline;
  } catch (cause) {
    throw Error('固定观察器不能装配原 Core；核对该源码的公共合同、正式宿主出口和原包配套，不使用活动工作区补齐', { cause });
  }
}

function assembleDevelopmentCandidate(options, input, prepareOrdinary) {
  const { createBuild } = require('./check-rental-package-build.cjs');
  const { snapshotFromFiles } = require('./rental-build-snapshot.cjs');
  const { createMemoryBuild } = require('./rental-build-memory.cjs');
  const archiveApi = require('@rental-os/core-contracts/archive');
  const platformApi = require('@rental-os/core-contracts/platform-source');
  const publicAiMode = prepareOrdinary === undefined, runtimePlatform = input.platformRelease ?? input.previous.platform;
  const standardRental = options.standardRental === true;
  if (standardRental && (publicAiMode || !input.installedDirectory || input.platformRelease))
    throw Error('Rental 标准能力包只从已采用的普通候选单独前进准备');
  const rentalMode = publicAiMode ? 'rental-ai' : 'rental';
  const rentalWorkspace = 'packages/rental-core';
  const projects = publicAiMode ? [...input.profile.projects, 'packages/ai-native-data/tsconfig.public.json']
    : input.profile.ordinaryProjects.flatMap(project => standardRental && project === 'apps/rental-api/tsconfig.json'
      ? [`${rentalWorkspace}/tsconfig.json`, project] : [project]);
  const source = { repository: 'https://github.com/JinPen-G/Zelo', commit: options.sourceCommit };
  const directories = new Set(projects.map(project => path.posix.dirname(project)));
  const { sourceFiles, npmLockBytes, npmLock } = fixedHostSources(source.commit, directories, standardRental ? ['scripts/miniprogram-shared-types.cjs'] : []);
  const { installedDirectory, installedReceipt } = input;
  requireActivationPredecessorDependencies(input, npmLock);
  const requirePriorClient = selected => {
    if (!installedReceipt) return;
    const original = installedReceipt.context.clients.find(item => item.directory === selected.directory);
    if (!isDeepStrictEqual(original?.files, describe(selected.files)))
      throw Error('从普通前任读取的 Client 与其固定上下文不同：' + selected.directory);
  };
  const files = new Map(), seed = new Map(sourceFiles);
  for (const [file, bytes] of input.platformFiles) if (publicDirectories.some(directory => file.startsWith(directory + '/')))
    seed.set(absolute(file), bytes);

  const corePackages = input.corePackages ?? pack.readFixedCorePackages(input.installedDirectory ?? root, input.previous);
  // 先核沿用的业务包，避免编译完成后才发现缺件。单独前进的 Rental 在新包形成后核对。
  for (const core of corePackages) if (!standardRental || core.workspace !== rentalWorkspace)
    requireCoreAdminDependencies(require('typescript'), core);
  for (const { workspace, files: coreFiles } of corePackages) if (!standardRental || workspace !== rentalWorkspace)
    for (const [file, bytes] of coreFiles) {
    files.set(`${workspace}/${file}`, bytes);
    seed.set(absolute(`${workspace}/${file}`), bytes);
  }
  selectOptionalCoreSources(seed, input.profile, input.previous.cores);
  const collaboration = selectActivationWorkspaces(npmLock, directory => JSON.parse(get(seed, absolute(`${directory}/package.json`))),
    input.previous.cores, publicDirectories, publicAiMode);
  requireFixedHostExports(directory => JSON.parse(get(seed, absolute(`${directory}/package.json`))), publicAiMode);
  const priorRuntime = installedDirectory ?? root;
  const platformFile = path.join(priorRuntime, clientDirectories[0], 'index.d.ts');
  const platformClient = readClient(platformFile, clientDirectories[0], installedDirectory);
  requirePriorClient(platformClient);
  const schemaTools = publicAiMode ? require('./prepare-selected-prisma-schema.cjs') : undefined;
  const expectedSchema = schemaTools?.composeFixedActivationSchema({ platformFiles: input.platformFiles, corePackages, sourceFiles });
  const activationClientSource = schemaTools ? schemaTools.readPreparedActivationClientSource(options.rentalClient,
    schemaTools.describeActivationClientSource(source.commit, input.previous, input.previousBytes, npmLockBytes, expectedSchema,
      installedReceipt?.contextDigest)) : undefined;
  const rentalClient = readClient(options.rentalClient ?? path.join(priorRuntime, clientDirectories[1], 'index.d.ts'),
    clientDirectories[1], installedDirectory);
  if (!publicAiMode && !options.rentalClient) requirePriorClient(rentalClient);
  const publicSchema = get(input.platformFiles, 'apps/platform-api/prisma/schema.prisma').toString('utf8');
  if (!samePrismaSchema(platformClient.schema, publicSchema)) throw Error('原公共 Client 与固定底座 schema 不一致');
  if (publicAiMode && !samePrismaSchema(rentalClient.schema, expectedSchema))
    throw Error('所选 Rental Client 与原 v1 锁和固定源码组合出的 schema 不一致；先用同一输入准备隔离 Client');
  const build = createBuild(path.join(root, 'node_modules'), { snapshot: snapshotFromFiles(source.commit, seed), quiet: true });
  if (build.ts.version !== npmLock.packages['node_modules/typescript']?.version || npmLock.packages['node_modules/prisma']?.version !== '5.22.0'
    || npmLock.packages['node_modules/@prisma/client']?.version !== '5.22.0') throw Error('协作构建与原 npm 锁的编译器或 Prisma 版本不同');
  for (const [alias, directory] of collaboration.aliases) {
    const metadata = collaboration.workspaces.get(directory);
    build.packages.set(alias, build.packages.get(metadata.name));
  }
  seedBuiltModules(build, seed);
  for (const selected of [platformClient, rentalClient]) for (const [file, bytes] of selected.files) {
    files.set(`${selected.directory}/${file}`, bytes);
  }
  selectBuildClient(build, platformClient, 'platform', []);
  selectBuildClient(build, rentalClient, rentalMode,
    [rentalWorkspace, 'apps/rental-api', 'apps/crm-api', 'packages/ai-native-server', 'packages/rental-ai-adapters',
      'packages/crm-ai-adapters', 'packages/rental-legacy-ai-server']);

  const platformBuild = compileRentalPlatformSource({ platformFiles: input.platformFiles, release: runtimePlatform,
    selection: platformClient, dependencyDirectory: build.deps, ts: build.ts, api: { ...platformApi, ...archiveApi } });
  if (platformBuild.evidence.client.files.some(item => !files.has(item.file) || hash(files.get(item.file)) !== item.sha256))
    throw Error('底座编译时读取的 Client 附属声明与实际所选 Client 不同');
  for (const [file, bytes] of platformBuild.generated) if (!file.endsWith('/package.json'))
    build.outputs.set(absolute(file), bytes.toString('utf8'));
  for (const project of projects) {
    console.log('[固定宿主源码构建] ' + project);
    if (standardRental && project === 'packages/shared/tsconfig.json') build.compile(`${rentalWorkspace}/tsconfig.contracts.json`);
    build.compile(project);
  }
  if (standardRental) require('./verify-rental-distribution.cjs').verifyNative(build);
  const memory = createMemoryBuild(build);
  const load = name => memory.load(build.exported(name, true));
  const api = apiFor(load);
  if (typeof load('@rental-os/platform-core-host/core-package-deployment').readActivatedPlatformRuntimeEvidence !== 'function')
    throw Error('固定底座缺少存量 v3 运行观察出口');
  const { createPublicPlatformDataPlan } = load('@rental-os/platform-api/data-plan');
  const plan = createPublicPlatformDataPlan();
  if (!isDeepStrictEqual(plan.data, runtimePlatform.data) || api.CORE_CONTRACT_VERSION !== runtimePlatform.versions.contract)
    throw Error('底座原数据计划或实际合同与固定运行 pin 不同');
  let rental = corePackages.find(({ pin }) => pin.manifest.id === 'rental');
  const additionalCores = corePackages.filter(item => item !== rental).map(({ pin, files }) => ({ pin, files }));
  const originalCoreArchives = new Map(corePackages.filter(item => item.archiveBytes)
    .map(item => [item.pin.manifest.id, item.archiveBytes]));
  if (installedReceipt) {
    const { CorePackageArchiveIndexSchema } = load('@rental-os/platform-core-host/core-package-preflight');
    const read = file => installedReceipt.requirePinned(file, pack.readOrdinary(path.join(installedDirectory, file)));
    for (const [coreId, bytes] of readCoreBaselineArchives(corePackages, read,
      { CorePackageArchiveIndexSchema, readCoreArchive: api.readCoreArchive })) {
      if (originalCoreArchives.has(coreId) && !bytes.equals(Buffer.from(originalCoreArchives.get(coreId))))
        throw Error('同一 Core 的原 TGZ 来源不同：' + coreId);
      originalCoreArchives.set(coreId, bytes);
    }
  }
  if (standardRental) {
    const { createRentalHostPackage } = load('@rental-os/rental-api/package');
    const { rentalPackageInputs } = require('./verify-rental-distribution.cjs');
    const packed = createRentalHostPackage({ files: rentalPackageInputs(build), source,
      sourceDirectory: rentalWorkspace, platformSource: runtimePlatform.source, host: runtimePlatform.versions,
      platformGuide: get(input.platformFiles, 'packages/core-contracts/README.md').toString('utf8'), standardAi: true }, 'portable');
    const { RENTAL_STANDARD_AI_ENTRY } = load('@rental-os/rental-core/ai');
    if (packed.manifest.entries.ai !== RENTAL_STANDARD_AI_ENTRY) throw Error('实际 Rental 归档缺少已编译的标准 AI 出口');
    originalCoreArchives.set('rental', packed.bytes);
    rental = { pin: { manifest: packed.manifest, sha256: packed.sha256 }, files: api.readCoreArchive(packed.bytes, packed.sha256).files };
    requireCoreAdminDependencies(build.ts, rental);
    for (const [file, bytes] of rental.files) files.set(`${rentalWorkspace}/${file}`, bytes);
  }
  const deploymentInput = { release: runtimePlatform, pin: rental.pin, coreFiles: rental.files, additionalCores,
    coreOrder: input.previous.cores.map(pin => pin.manifest.id),
    publicSchema, publicMigrations: plan.migrationNames.map((name, index) => ({ name,
      sql: get(input.platformFiles, 'apps/platform-api/' + plan.data.migrations[index].file) })) };
  let prepared, publicAi, baselineProvenance;
  if (prepareOrdinary) {
    const { createRentalDeploymentFiles } = memory.load(absolute('apps/rental-api/dist/prepare-deployment.js'));
    ({ prepared, provenance: baselineProvenance } = prepareOrdinary(api, createRentalDeploymentFiles(deploymentInput), rental.pin));
  } else {
    const { createRentalAiActivationDeployment } = load('@rental-os/rental-api/ai-activation-deployment');
    const { RENTAL_AI_EXTENSION_FILES } = memory.load(absolute('apps/rental-api/dist-ai/ai-data-schema.js'));
    publicAi = packageData(build, memory, api.CoreSourceSchema.parse(source));
    const extension = { source, files: new Map(RENTAL_AI_EXTENSION_FILES.map(({ file }) =>
      [file, get(seed, absolute('apps/rental-api/' + file))])) };
    prepared = createRentalAiActivationDeployment({ ...input.observed, previous: input.previous, ...deploymentInput, publicAi, extension });
    for (const [file, bytes] of publicAi.files) files.set(`${publicDataDirectory}/${file}`, bytes);
    for (const [file, bytes] of extension.files) files.set(`apps/rental-api/${file}`, bytes);
    files.set(runtimeSource, json(prepared.runtimeSource));
  }
  const rentalSchema = get(prepared.files, 'schema.prisma');
  if (publicAiMode && !rentalSchema.equals(Buffer.from(expectedSchema)))
    throw Error('原启用准备器与所选 Client 的固定输入未生成相同的完整 schema');
  const clients = [clientRecord(build.ts, platformClient, 'platform', publicSchema),
    clientRecord(build.ts, rentalClient, rentalMode, rentalSchema.toString('utf8'))];

  for (const directory of collaboration.workspaces.keys()) files.set(`${directory}/package.json`, get(seed, absolute(`${directory}/package.json`)));
  for (const [file, content] of build.outputs) {
    const relative = slash(path.relative(root, file));
    const workspace = relative.split('/').slice(0, 2).join('/');
    if (workspace !== rentalWorkspace && directories.has(workspace) && /\/dist(?:-ai|-agent-desktop|-collaboration(?:-ai)?)?\/.*\.(?:js|cjs|json|d\.ts)$/u.test(relative))
      files.set(relative, Buffer.from(content));
  }
  for (const [file, bytes] of platformBuild.generated) files.set(file, bytes);
  for (const [file, bytes] of input.platformFiles) if (file.startsWith('apps/platform-api/prisma/')) files.set(file, bytes);
  for (const [file, bytes] of sourceFiles) if (file.startsWith(absolute('packages/rental-legacy-ai-data/prisma') + '/'))
    files.set(slash(path.relative(root, file)), bytes);
  for (const [file, bytes] of prepared.files) files.set(`${deploymentDirectory}/${file}`, bytes);
  const deploymentProvenance = publicAiMode ? prepared.preparation : { ...baselineProvenance,
    candidateLockSha256: hash(prepared.files.get('core.deployment.lock.json')), platform: runtimePlatform };
  files.set(provenanceFile, json(deploymentProvenance));
  files.set(previousFile, input.previousBytes);
  files.set('package-lock.json', npmLockBytes);

  const reference = `platform-${runtimePlatform.sha256}`;
  const archiveFile = `${reference}.tgz`;
  const preflight = load('@rental-os/platform-core-host/core-package-preflight');
  const artifact = { kind: 'platform', release: runtimePlatform };
  if (!preflight.inspectCorePackageArtifact({ ...artifact, bytes: input.archive }, undefined, {}).ok)
    throw Error('原底座归档未通过正式完整包预检');
  files.set(`${archiveDirectory}/${archiveFile}`, input.archive);
  const artifacts = [{ reference, file: archiveFile, artifact }];
  const currentCorePackages = input.previous.cores.map(pin => pin.manifest.id === 'rental' ? rental
    : corePackages.find(item => item.pin.manifest.id === pin.manifest.id));
  for (const core of currentCorePackages) {
    const original = originalCoreArchives.get(core.pin.manifest.id);
    if (!original) continue;
    const entry = coreBaselineArchiveEntry(core.pin);
    files.set(`${archiveDirectory}/${entry.file}`, Buffer.from(original));
    artifacts.push(entry);
  }
  files.set(`${archiveDirectory}/index.json`, json(preflight.CorePackageArchiveIndexSchema.parse({ format: 'core-package-archives-1', artifacts })));
  readCoreBaselineArchives(currentCorePackages, file => get(files, file),
    { CorePackageArchiveIndexSchema: preflight.CorePackageArchiveIndexSchema, readCoreArchive: api.readCoreArchive }, standardRental);
  const rentalArchive = originalCoreArchives.has('rental') ? coreBaselineArchiveEntry(rental.pin) : undefined;

  const entry = publicAiMode ? input.profile.apiEntry : input.profile.ordinaryEntry;
  const runtime = pack.checkRuntimeClosure(files, collaboration.workspaces, npmLock, entry, build.ts,
    { collaboration, expectedClients: clientDirectories });
  const web = captureWebBuild(input.profile, source, input.platformFiles, api);
  const links = new Map([...collaboration.links, ...selectActivationWebLinks(npmLock,
    directory => JSON.parse(get(web.files, `${directory}/package.json`)), input.profile, input.previous.cores)]);
  const provenance = json({ format: publicAiMode ? 'rental-host-activation-build-1' : 'rental-host-baseline-build-1',
    source, baselineSha256: input.baselineSha256,
    ...(input.baselineLockSha256 ? { baselineLockSha256: input.baselineLockSha256 } : {}),
    ...(installedReceipt && { previousContextSha256: installedReceipt.contextDigest }),
    previousLockSha256: hash(input.previousBytes), platformArchiveSha256: hash(input.archive), npmLockSha256: hash(npmLockBytes),
    projects: build.stages, inputs: describe(new Map([...seed].map(([file, bytes]) => [slash(path.relative(root, file)), bytes]))),
    compiler: platformBuild.evidence.compiler, clients, web: web.evidence,
    ...(publicAiMode ? { publicAi: publicAi.release, pending: prepared.pending, activationClientSource } : { pending: [] }) });
  files.set(buildFile, provenance);
  const pinnedFiles = new Map([...files].filter(([file]) => !corePackages.some(({ workspace }) => file.startsWith(workspace + '/'))));
  const { context, bytes } = pack.createRentalActivationRuntimeContext({ api, files: pinnedFiles, prepared, profile: input.profile,
    platformBuild: platformBuild.evidence, runtime, clients, buildProvenance: { file: buildFile, sha256: hash(provenance) }, publicAi: publicAiMode });
  for (const [file, content] of web.files) {
    if (files.has(file)) throw Error('Web 与 API 材料重复登记：' + file);
    files.set(file, content);
  }
  return { files, contextBytes: bytes, links, web: web.evidence, profile: input.profile, npmLock, runtime, context, prepared,
    originalCoreArchives,
    ...(rentalArchive ? { rentalArchive: `${archiveDirectory}/${rentalArchive.file}`, rentalArchiveReference: rentalArchive.reference } : {}),
    activeLock: publicAiMode ? prepared.lock.base : prepared.lock };
}

function publish(directory, result) {
  const { writeCoreMigrationDeployment } = require('@rental-os/core-contracts/deployment');
  const { readPackageArtifacts } = require('@rental-os/core-contracts/package');
  const { CORE_ARCHIVE_LIMITS } = require('@rental-os/core-contracts/archive');
  requireActivationDependencyLock(result.npmLock, JSON.parse(pack.readOrdinary(path.join(root, 'package-lock.json'))));
  for (const parent of [path.dirname(candidateParent), candidateParent]) {
    pack.ordinaryDirectories(path.dirname(parent));
    if (!fs.existsSync(parent)) fs.mkdirSync(parent);
    pack.ordinaryDirectories(parent);
  }
  const created = [];
  let identity;
  const requireOwnedDirectory = () => {
    pack.ordinaryDirectories(directory);
    const actual = fs.lstatSync(directory);
    if (!identity || actual.dev !== identity.dev || actual.ino !== identity.ino || actual.birthtimeMs !== identity.birthtimeMs)
      throw Error('本次候选目录身份已变化');
  };
  const ensure = target => {
    if (target === directory) { requireOwnedDirectory(); return; }
    ensure(path.dirname(target));
    if (!fs.existsSync(target)) { fs.mkdirSync(target); created.push({ target }); }
    pack.ordinaryDirectories(target);
  };
  // 原发布器处理普通文件事务。可加载的模块和实际材料回读通过后才发布上下文。
  writeCoreMigrationDeployment(directory, result.files);
  identity = fs.lstatSync(directory);
  let contextIdentity;
  try {
    for (const [file, workspace] of result.links) {
      const target = path.join(directory, file), owned = path.join(directory, workspace);
      ensure(path.dirname(target));
      pack.ordinaryDirectories(owned);
      fs.symlinkSync(owned, target, process.platform === 'win32' ? 'junction' : 'dir');
      created.push({ target, owned });
    }
    requirePhysicalRuntime(directory, result.runtime, result.npmLock);
    readPackageArtifacts(directory, result.context.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
    const corePackages = pack.readFixedCorePackages(directory, result.activeLock);
    verifyWebBuild(directory, result.web, result.profile, result.npmLock, corePackages);
    requireOwnedDirectory();
    const descriptor = fs.openSync(path.join(directory, contextFile), 'wx');
    try {
      contextIdentity = fs.fstatSync(descriptor);
      fs.writeFileSync(descriptor, result.contextBytes);
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    // 上下文是最后的可用标记；输出摘要必须对应已经落盘的同一文件，不能只报告内存结果。
    requireOwnedDirectory();
    const publishedContext = path.join(directory, contextFile), actual = fs.lstatSync(publishedContext);
    if (!actual.isFile() || actual.isSymbolicLink() || actual.dev !== contextIdentity.dev || actual.ino !== contextIdentity.ino
      || actual.birthtimeMs !== contextIdentity.birthtimeMs
      || !pack.readOrdinary(publishedContext, 8 * 1024 * 1024).equals(result.contextBytes))
      throw Error('候选运行上下文落盘后的身份或完整字节不同，停止发布');
    requireActivationDependencyLock(result.npmLock, JSON.parse(pack.readOrdinary(path.join(root, 'package-lock.json'))));
  } catch (error) {
    try {
      requireOwnedDirectory();
      if (contextIdentity) {
        const target = path.join(directory, contextFile), actual = fs.lstatSync(target);
        if (!actual.isFile() || actual.isSymbolicLink() || actual.ino !== contextIdentity.ino || actual.dev !== contextIdentity.dev
          || actual.birthtimeMs !== contextIdentity.birthtimeMs
          || actual.size > result.contextBytes.length || !pack.readOrdinary(target, actual.size).equals(result.contextBytes.subarray(0, actual.size)))
          throw Error('本次候选上下文已变化');
        fs.unlinkSync(target);
      }
      for (const { target, owned } of created.reverse()) {
        pack.ordinaryDirectories(path.dirname(target));
        if (!owned) fs.rmdirSync(target);
        else if (fs.lstatSync(target).isSymbolicLink() && path.relative(fs.realpathSync(target), owned) === '') fs.unlinkSync(target);
        else throw Error('本次候选链接已变化');
      }
      const parents = new Set([directory]);
      for (const [file, bytes] of result.files) {
        const target = path.join(directory, file);
        if (!pack.readOrdinary(target, bytes.length).equals(bytes)) throw Error('本次候选文件已变化');
        fs.unlinkSync(target);
        for (let parent = path.dirname(target); parent !== directory; parent = path.dirname(parent)) parents.add(parent);
      }
      for (const parent of [...parents].sort((left, right) => right.length - left.length)) fs.rmdirSync(parent);
    } catch (cleanup) { throw new AggregateError([error, cleanup], `协作候选未发布且清理受阻：${directory}`, { cause: error }); }
    throw error;
  }
}

async function prepareActivation(options) {
  const directory = candidateDirectory(options.candidate);
  if (fs.existsSync(directory)) throw Error('公共 AI 候选目录已存在，请选择新名称');
  const input = await readPreparationInputs(options), result = assembleDevelopmentCandidate(options, input);
  if (!pack.readOrdinary(options.previousLock, 8 * 1024 * 1024).equals(input.previousBytes))
    throw Error('准备期间原 v1 锁已变化；候选未发布');
  input.installedReceipt?.requireUnchanged();
  publish(directory, result);
  return { directory, profile: result.context.profile, installation: result.context.installation, ledgerVersion: result.context.ledgerVersion,
    deployment: result.context.deployment, lockSha256: result.context.deploymentLockSha256,
    coreArchives: describeCoreArchives(directory, result.activeLock.cores, result.originalCoreArchives),
    contextSha256: hash(result.contextBytes), baselineSha256: input.baselineSha256, previousLockSha256: hash(input.previousBytes),
    ...(input.installedReceipt && { previousContextSha256: input.installedReceipt.contextDigest }),
    pending: result.prepared.pending.map(item => item.migrationName) };
}

module.exports = { candidateDirectory, prepareActivation, assembleDevelopmentCandidate, createLegacyBaselineReader,
  selectActivationInputs, readActivationArchives, fixedHostSources, requireFixedHostExports, publish, requirePhysicalRuntime, requireSelectedClientRuntime,
  requireActivationPredecessorDependencies, readRentalBaselineArchive, readCoreBaselineArchives, describeCoreArchives, verifyWebBuild,
  requireCoreAdminDependencies, deploymentDirectory,
  lockFile, previousFile, contextFile, provenanceFile, buildFile, runtimeSource, storage, storageDirectory, archiveDirectory, publicDataDirectory,
  clientDirectories };
