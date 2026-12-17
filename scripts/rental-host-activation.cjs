'use strict';
/** 同仓多 Core 的固定前后台材料。复用原包、原账观察和公共构建器，只发布待部署候选。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const { isDeepStrictEqual } = require('node:util');
const pack = require('./package-rental-host.cjs');
const { platformBaselineDirectory, readPinnedPlatformArchive, readActivationObservation, requireActivationObservationUnchanged,
  requireOriginalHistoryContinuity, loadCandidateActivationContract, readOrdinaryCandidateReceipt, readVerifiedOrdinaryCandidate,
  platformBaselineFormat, rentalBaselineFormat } = require('./rental-platform-baseline.cjs');
const { selectActivationHost, selectActivationWorkspaces, activationWebPackages, selectActivationWebLinks, collaborationCores,
  requireActivationDependencyLock, collaborationAdapters } = require('./rental-host-lock.cjs');
const { compileRentalPlatformSource, publicDirectories } = require('./rental-platform-build.cjs');
const { selectedCompilerOptions, samePrismaSchema } = require('./build-selected-prisma.cjs');
const { rentalAiHttpPolicyFile, describeRentalAiHttpPolicy } = require('./rental-ai-http.cjs');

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
const activationMaterialsFile = 'apps/rental-api/dist-ai/ai-activation-materials.js';
const collaborationSelectionFile = 'apps/crm-api/dist-collaboration-ai/rental-collaboration-selection.js';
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
    ...(profile.id === 'rental-collaboration' ? ['config/workspace-source.cjs'] : []),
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
  if (evidence.types !== undefined) {
    const types = evidence.types;
    if (!types || Object.keys(types).sort().join(',') !== 'diagnostics,diskOutputs,format,inputsSha256,project,roots,sources'
      || types.format !== 'zelo-candidate-web-types-1' || types.project !== webTypeProject(profile)
      || !Number.isSafeInteger(types.roots) || types.roots < 1 || !Number.isSafeInteger(types.sources) || types.sources < types.roots
      || types.diagnostics !== 0 || types.diskOutputs !== 0 || !/^[a-f0-9]{64}$/u.test(types.inputsSha256 ?? ''))
      throw Error('固定 Web 类型记录与所选原配置不同');
  }
}

function webTypeProject(profile) {
  return `${profile.web}/${profile.id === 'rental-collaboration' ? 'tsconfig.rental-collaboration.json' : 'tsconfig.json'}`;
}

/** 原编译器以同次固定源码、已编译合同和所选 Client 核 Web；不沿活动 dist 补声明，不生成前端产物。 */
function verifyWebBuildTypes(build, files, web, profile, rentalClient, mode, aliases) {
  const project = webTypeProject(profile);
  if (!web.files.has(project)) throw Error('固定 Web 缺少实际使用的原类型配置：' + project);
  // 使用最终会交付的 Core metadata/声明和 API 产物。标准 Rental 打包可以裁剪
  // 源码工作区出口，不能以裁剪前的 metadata 证明浏览器可使用成品包。
  const sources = new Map([...files].map(([file, bytes]) => [absolute(file), bytes]));
  for (const [file, bytes] of web.files) {
    const target = absolute(file), previous = sources.get(target);
    if (previous && !Buffer.from(previous).equals(bytes)) throw Error('Web 与 API 的同次固定材料冲突：' + file);
    sources.set(target, bytes);
  }
  const { createBuild } = require('./check-rental-package-build.cjs');
  const { snapshotFromFiles } = require('./rental-build-snapshot.cjs');
  const selected = createBuild(build.deps, { snapshot: snapshotFromFiles(build.snapshot.commit, sources), quiet: true });
  if (selected.ts !== build.ts) throw Error('固定 Web 必须使用同次 API 编译器');
  seedBuiltModules(selected, sources);
  for (const [file, bytes] of sources) if (/\/generated\/client\/.*\.(?:js|mjs|cjs|ts|json|prisma)$/u.test(file))
    selected.virtual.set(file, Buffer.from(bytes).toString('utf8'));
  for (const [file, bytes] of rentalClient.files) if (!get(sources, absolute(`${rentalClient.directory}/${file}`)).equals(Buffer.from(bytes)))
    throw Error('固定 Web 的 Rental Client 与同次 API 材料不同');
  selected.selectedClients.set(absolute(profile.web), { ...rentalClient, mode });
  for (const [alias, directory] of aliases) {
    const metadata = JSON.parse(get(sources, absolute(`${directory}/package.json`)));
    const entry = selected.packages.get(metadata.name);
    if (!entry) throw Error('固定 Web 缺少所选 SDK 的正式声明：' + alias);
    selected.packages.set(alias, entry);
  }
  const { program, emitted } = selected.compile(project, { noEmit: true, incremental: false,
    composite: false, declaration: false, tsBuildInfoFile: undefined });
  if (!program.getCompilerOptions().noEmit || emitted.size) throw Error('固定 Web 类型核对不得生成或采用前端产物');
  const inputs = program.getSourceFiles().map(source => {
    const file = slash(path.resolve(source.fileName));
    const own = slash(path.relative(root, file)), dependency = slash(path.relative(selected.deps, file));
    const within = relative => relative !== '..' && !relative.startsWith('../') && !path.isAbsolute(relative);
    const identity = within(dependency) ? `node_modules/${dependency}` : within(own) ? own : undefined;
    if (!identity) throw Error('固定 Web 类型输入越出候选源码和原锁依赖');
    return { file: identity, sha256: hash(Buffer.from(source.text)) };
  }).sort((left, right) => left.file < right.file ? -1 : left.file > right.file ? 1 : 0);
  const roots = program.getRootFileNames().length;
  web.evidence.types = { format: 'zelo-candidate-web-types-1', project, roots, sources: inputs.length,
    diagnostics: 0, diskOutputs: 0, inputsSha256: hash(JSON.stringify(inputs)) };
  build.stages.push(selected.stages.at(-1));
}

/** 核所选浏览器入口及固定 Vite 配置的可确定模块依赖；动态 import 的字面路径同样会被 Vite 解析。
 * 配置中的行业 require 仍由原锁选择器核定，相对辅助文件不能落到活动源码。 */
function requireSelectedWebCoreImports(files, profile, cores) {
  if (selectActivationHost(cores).id !== profile.id) throw Error('固定 Web 入口与完整 Core 选择不同');
  const ts = require('typescript');
  const unselected = [...collaborationCores.keys()].filter(id => !cores.some(({ manifest }) => manifest.id === id))
    .map(id => `@rental-os/${id}-core`);
  const entry = `${profile.web}/src/${profile.id === 'rental-collaboration' ? 'rental-collaboration-main' : 'main'}.tsx`;
  const queue = [entry, `${profile.web}/vite.config.ts`, `${publicWeb}/config/vite.ts`], checked = new Set();
  while (queue.length) {
    const file = queue.shift();
    if (checked.has(file)) continue;
    checked.add(file);
    const source = ts.createSourceFile(file, get(files, file).toString('utf8'), ts.ScriptTarget.Latest, true);
    if (source.parseDiagnostics.length) throw Error('固定 Web 入口源码无法解析：' + file);
    const configuration = file.startsWith('config/') || file.startsWith(`${publicWeb}/config/`) || file.endsWith('/vite.config.ts');
    const requires = new Set(['require']), createRequires = new Set();
    const follow = (specifier, checkCore = true) => {
      if (checkCore && unselected.some(name => specifier === name || specifier.startsWith(name + '/')))
        throw Error('固定 Web 入口静态加载了未选 Core：' + file + ' -> ' + specifier);
      if (!specifier.startsWith('.')) return;
      const resource = specifier.split(/[?#]/u)[0];
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), resource));
      const stem = target.replace(/\.[cm]?jsx?$/u, '');
      const extensions = ['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs'];
      const resolved = [target, ...extensions.map(extension => stem + extension),
        ...extensions.map(extension => target + extension), ...extensions.map(extension => target + '/index' + extension)]
        .find(candidate => files.has(candidate));
      if (!resolved) throw Error('固定 Web 入口缺少同次相对模块或资源：' + file + ' -> ' + specifier);
      // raw/url 资源只运输原字节，不能把其中的文本再解释成可执行模块。
      if (/\.[cm]?[jt]sx?$/u.test(resolved) && !resolved.endsWith('.d.ts')
        && !/[?&](?:raw|url)(?:[=&]|$)/u.test(specifier)) queue.push(resolved);
    };
    for (const statement of source.statements) {
      if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) || !statement.moduleSpecifier
        || !ts.isStringLiteral(statement.moduleSpecifier) || statement.isTypeOnly || statement.importClause?.isTypeOnly) continue;
      const bindings = statement.importClause?.namedBindings ?? statement.exportClause;
      if (!statement.importClause?.name && bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))
        && bindings.elements.length && bindings.elements.every(item => item.isTypeOnly)) continue;
      const specifier = statement.moduleSpecifier.text;
      if (['node:module', 'module'].includes(specifier) && bindings && ts.isNamedImports(bindings))
        for (const binding of bindings.elements) if (!binding.isTypeOnly && (binding.propertyName ?? binding.name).text === 'createRequire')
          createRequires.add(binding.name.text);
      follow(specifier);
    }
    const isCreateRequire = expression => ts.isCallExpression(expression) && ts.isIdentifier(expression.expression)
      && createRequires.has(expression.expression.text);
    for (const statement of source.statements) if (ts.isVariableStatement(statement))
      for (const declaration of statement.declarationList.declarations)
        if (ts.isIdentifier(declaration.name) && declaration.initializer && isCreateRequire(declaration.initializer))
          requires.add(declaration.name.text);
    const inspect = node => {
      if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly && ts.isExternalModuleReference(node.moduleReference)
        && node.moduleReference.expression && ts.isStringLiteralLike(node.moduleReference.expression)) follow(node.moduleReference.expression.text);
      if (ts.isCallExpression(node)) {
        const dynamicImport = node.expression.kind === ts.SyntaxKind.ImportKeyword;
        const required = ts.isIdentifier(node.expression) && requires.has(node.expression.text) || isCreateRequire(node.expression);
        if (dynamicImport || required) {
          const specifier = node.arguments[0];
          if (specifier && ts.isStringLiteralLike(specifier)) follow(specifier.text, dynamicImport || !configuration);
          else if (dynamicImport) throw Error('固定 Web 入口含无法核定的动态 import 路径：' + file);
        }
      }
      ts.forEachChild(node, inspect);
    };
    inspect(source);
  }
}

/** 只解析已固定的配置字节。不能让 Vite 沿 extends/references 读到活动源码或残留依赖。 */
function requireWebConfigDependencies(files, profile) {
  const ts = require('typescript'), visited = new Set(), visiting = new Set();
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

function captureWebBuild(profile, source, platformFiles, api, cores) {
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
  requireSelectedWebCoreImports(files, profile, cores);
  if ([...files.values()].some(bytes => bytes.length > api.CORE_ARCHIVE_LIMITS.fileBytes)
    || [...files.values()].reduce((sum, bytes) => sum + bytes.length, 0) > api.CORE_ARCHIVE_LIMITS.totalBytes)
    throw Error('候选 Web 运行材料超过原包读取上限');
  return { files, evidence };
}

function verifyWebBuild(directory, evidence, profile, lock, cores) {
  const { CorePackagePathSchema } = require('@rental-os/core-contracts');
  const { CORE_ARCHIVE_LIMITS } = require('@rental-os/core-contracts/archive');
  const { readPackageArtifacts } = require('@rental-os/core-contracts/package');
  requireWebEvidence(evidence, profile, { CorePackagePathSchema, CORE_ARCHIVE_LIMITS });
  const { files } = readPackageArtifacts(directory, evidence.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  requireWebConfigDependencies(files, profile);
  requireSelectedWebCoreImports(files, profile, cores);
  const links = selectActivationWebLinks(lock, dir => JSON.parse(get(files, `${dir}/package.json`)), profile, cores);
  for (const [link, workspace] of links) {
    const entry = path.join(directory, link);
    if (!fs.lstatSync(entry).isSymbolicLink() || path.relative(path.join(directory, workspace), fs.realpathSync(entry)) !== '')
      throw Error('Web 工作区链接未指向同次候选：' + workspace);
  }
}

/** 以真实固定候选复验原 Web 类型入口。旧候选不补记录；不执行 API、Client、Vite 或数据库读口。 */
function checkCandidateWebTypes({ directory, deps, lockSha256, contextSha256 }) {
  if (![directory, deps].every(value => typeof value === 'string' && path.isAbsolute(value))
    || ![lockSha256, contextSha256].every(value => /^[a-f0-9]{64}$/u.test(value ?? '')))
    throw Error('固定 Web 类型检查须明确候选目录、原依赖目录、锁与上下文的完整摘要');
  directory = path.resolve(directory);
  deps = path.resolve(deps);
  if (path.basename(deps) !== 'node_modules') throw Error('固定 Web 类型检查须使用受管的 node_modules 目录');
  const { CoreDeploymentLockSchema, CorePackagePathSchema, CoreSourceSchema } = require('@rental-os/core-contracts');
  const { CORE_ARCHIVE_LIMITS } = require('@rental-os/core-contracts/archive');
  const { readPackageArtifacts } = require('@rental-os/core-contracts/package');
  const contextBytes = pack.readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024);
  if (hash(contextBytes) !== contextSha256) throw Error('固定 Web 类型检查的候选上下文摘要不同');
  const context = JSON.parse(contextBytes), publicAi = context.aiMode === 'enabled';
  if (context.format !== 'rental-host-context-1' || context.host !== 'rental' || context.deployment !== 'pending'
    || !['enabled', 'disabled'].includes(context.aiMode) || context.deploymentLockSha256 !== lockSha256
    || context.installation !== (publicAi ? 'activate-capability' : undefined) || context.ledgerVersion !== (publicAi ? 3 : undefined)
    || !Array.isArray(context.files) || context.files.some(({ file }) => typeof file !== 'string' || file.split('/').some(part =>
      /^(?:\.env(?:\.|$)|\.git$|docs$|node_modules$)/iu.test(part))))
    throw Error('固定 Web 类型检查缺少同锁宿主上下文或包含私有材料');
  const files = new Map(readPackageArtifacts(directory, context.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes).files);
  const lockBytes = get(files, lockFile), buildBytes = get(files, buildFile);
  if (hash(lockBytes) !== lockSha256 || context.buildProvenance?.file !== buildFile || context.buildProvenance.sha256 !== hash(buildBytes))
    throw Error('固定 Web 类型检查的锁或构建记录与上下文不同');
  const previous = CoreDeploymentLockSchema.parse(JSON.parse(get(files, previousFile)));
  const selectedLock = publicAi ? loadCandidateActivationContract(directory).CoreCapabilityActivationLockSchema.parse(JSON.parse(lockBytes))
    : CoreDeploymentLockSchema.parse(JSON.parse(lockBytes));
  if (publicAi && !isDeepStrictEqual(selectedLock.previous, previous)) throw Error('固定 Web 类型检查的 v3 前任与原锁不同');
  const base = publicAi ? selectedLock.base : selectedLock, profile = selectActivationHost(base.cores);
  const rental = base.cores.find(({ manifest }) => manifest.id === 'rental');
  if (context.profile !== profile.id || context.entry !== (publicAi ? profile.apiEntry : profile.ordinaryEntry)
    || context.coreSha256 !== rental.sha256 || !isDeepStrictEqual(context.additionalCorePackages,
      base.cores.filter(pin => pin !== rental).map(({ manifest, sha256 }) => ({ id: manifest.id, sha256 })))
    || !isDeepStrictEqual(context.runtime?.clients, clientDirectories)
    || !Array.isArray(context.clients) || context.clients.length !== clientDirectories.length)
    throw Error('固定 Web 类型检查的入口与全部 Core 选择不同');
  const provenance = JSON.parse(buildBytes), npmLockBytes = get(files, 'package-lock.json'), npmLock = JSON.parse(npmLockBytes);
  // 类型检查也消费正式候选记录，不能把另一安装模式或未知格式的材料当作本候选。
  // 历史普通 build-1 保留其原证明范围；全量归档仍由独立的原材料检查核定。
  const buildFormats = publicAi ? ['rental-host-activation-build-1']
    : ['rental-host-baseline-build-1', 'rental-host-baseline-build-2'];
  if (!buildFormats.includes(provenance?.format))
    throw Error('固定 Web 类型检查的构建记录格式与普通或 v3 候选模式不同');
  if (context.originalNpmLockSha256 !== hash(npmLockBytes) || provenance.npmLockSha256 !== context.originalNpmLockSha256
    || !isDeepStrictEqual(provenance.clients, context.clients)
    || provenance.platformArchiveSha256 !== base.platform.sha256 || !isDeepStrictEqual(context.platformBuild?.release, base.platform)
    || provenance.previousLockSha256 !== hash(get(files, previousFile)))
    throw Error('固定 Web 类型检查的构建来源、Client 或平台选择不同');
  const dependencyLockFile = path.join(path.dirname(deps), 'package-lock.json');
  const dependencyLockBytes = pack.readOrdinary(dependencyLockFile, 16 * 1024 * 1024);
  requireActivationDependencyLock(npmLock, JSON.parse(dependencyLockBytes));
  const corePackages = pack.readFixedCorePackages(directory, base);
  for (const { workspace, files: coreFiles } of corePackages) for (const [file, bytes] of coreFiles) {
    const name = `${workspace}/${file}`;
    if (files.has(name)) throw Error('固定 Web 类型检查的 Core 必须由原完整 pin 唯一读取：' + name);
    files.set(name, bytes);
  }
  const collaboration = selectActivationWorkspaces(npmLock,
    workspace => JSON.parse(get(files, `${workspace}/package.json`)), base.cores, publicDirectories, publicAi);
  // 共用材料/选择门禁，但不执行 Vite 配置或要求正在运行的 API；类型读取只来自已核字节。
  requireWebEvidence(provenance.web, profile, { CorePackagePathSchema, CORE_ARCHIVE_LIMITS });
  const webFiles = new Map(readPackageArtifacts(directory, provenance.web.files,
    CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes).files);
  requireWebConfigDependencies(webFiles, profile);
  requireSelectedWebCoreImports(webFiles, profile, base.cores);
  selectActivationWebLinks(npmLock, workspace => JSON.parse(get(webFiles, `${workspace}/package.json`)), profile, base.cores);
  for (const [file, bytes] of webFiles) {
    if (files.has(file)) throw Error('固定 Web 类型检查的前后台材料重复登记：' + file);
    files.set(file, bytes);
  }
  const clients = clientDirectories.map((clientDirectory, index) => {
    const client = readClient(path.join(directory, clientDirectory, 'index.d.ts'), clientDirectory, directory);
    const actual = clientRecord(require('typescript'), client, index ? publicAi ? 'rental-ai' : 'rental' : 'platform',
      get(files, index ? `${deploymentDirectory}/schema.prisma` : 'apps/platform-api/prisma/schema.prisma').toString('utf8'));
    if (!isDeepStrictEqual(context.clients?.[index], actual) || [...client.files].some(([file, bytes]) =>
      !get(files, `${clientDirectory}/${file}`).equals(Buffer.from(bytes))))
      throw Error('固定 Web 类型检查的实际 Client 与上下文不同：' + clientDirectory);
    return client;
  });
  const { createBuild } = require('./check-rental-package-build.cjs');
  const { snapshotFromFiles } = require('./rental-build-snapshot.cjs');
  const source = CoreSourceSchema.parse(provenance.source);
  const snapshot = snapshotFromFiles(source.commit, new Map([...files].map(([file, bytes]) => [absolute(file), bytes])));
  const build = createBuild(deps, { snapshot, quiet: true });
  const compilerBytes = pack.readOrdinary(build.requireDeps.resolve('typescript'));
  if (build.ts.version !== context.platformBuild?.compiler?.version || hash(compilerBytes) !== context.platformBuild.compiler.sha256)
    throw Error('固定 Web 类型检查的实际编译器与候选不同');
  const web = { files: webFiles, evidence: { ...provenance.web } };
  verifyWebBuildTypes(build, new Map([...files].filter(([file]) => !webFiles.has(file))), web, profile, clients[1],
    publicAi ? 'rental-ai' : 'rental', collaboration.aliases);
  if (provenance.web.types !== undefined && !isDeepStrictEqual(provenance.web.types, web.evidence.types))
    throw Error('固定 Web 类型检查的真实输入与原类型记录不同');
  readPackageArtifacts(directory, context.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  readPackageArtifacts(directory, provenance.web.files, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  pack.readFixedCorePackages(directory, base);
  if (!contextBytes.equals(pack.readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024))
    || !dependencyLockBytes.equals(pack.readOrdinary(dependencyLockFile, 16 * 1024 * 1024))
    || !compilerBytes.equals(pack.readOrdinary(build.requireDeps.resolve('typescript'))))
    throw Error('固定 Web 类型检查期间候选上下文或实际编译依赖已变化');
  return { status: 'web-types-verified', profile: profile.id, lockSha256, contextSha256,
    types: web.evidence.types, buildRecord: provenance.web.types === undefined ? 'not_recorded' : 'matched',
    database: 'not_checked', listening: 'not_checked' };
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
  const { CoreDeploymentLockSchema, compareCoreReleaseVersions } = require('@rental-os/core-contracts');
  const previousBytes = pack.readOrdinary(previousLock, 8 * 1024 * 1024);
  const previous = CoreDeploymentLockSchema.parse(JSON.parse(previousBytes));
  if (previous.dataCapabilities?.length) throw Error('须选择实际安装且未启用数据能力的完整普通 v1 锁');
  const profile = selectActivationHost(previous.cores);
  // 与实际 AI 装配的历史读 Guard 前置一致；不能先产出一个必然无法启动的 v3 候选。
  const rental = previous.cores.find(({ manifest }) => manifest.id === 'rental');
  if (compareCoreReleaseVersions(rental.manifest.version, '0.2.3') < 0)
    throw Error('此公共 AI 宿主需要 Rental 0.2.3 或更高版本的任务历史读合同；先沿普通 Core 前进流程采用兼容包');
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

/** 新普通候选固定全部 Core TGZ；旧构建记录仍沿历史归档范围读取，不能补写旧候选。 */
function requireOrdinaryBuildArchiveRecord(build, cores) {
  if (!['rental-host-baseline-build-1', 'rental-host-baseline-build-2'].includes(build?.format))
    throw Error('普通候选构建记录格式无效');
  if (build.format === 'rental-host-baseline-build-1') return false;
  const expected = cores.map(pin => ({ coreId: pin.manifest.id, sha256: pin.sha256,
    file: `${archiveDirectory}/${coreBaselineArchiveEntry(pin).file}` }));
  if (!isDeepStrictEqual(build.coreArchives, expected))
    throw Error('新普通候选的完整 Core TGZ 清单与锁或顺序不同');
  return true;
}

function publicAiArchiveEntry(release) {
  const reference = `${release.id}-${release.sha256}`;
  return { reference, file: `${reference}.tgz`, artifact: { kind: 'platform-capability', release } };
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

/** 普通历史候选可只保存展开包。新普通候选和公共 AI 候选须按锁登记所有原 TGZ。 */
function readCoreBaselineArchives(corePackages, read, { CorePackageArchiveIndexSchema, readCoreArchive }, required) {
  // 旧布尔参数不能静默变成“无必需归档”；生产者和消费者必须明确选择同一核验范围。
  if (required !== undefined && required !== 'rental' && required !== 'all')
    throw Error('Core 原归档核验范围无效，须配对更新准备器与候选核对器');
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
  const ids = corePackages.map(({ pin }) => pin.manifest.id);
  const missing = (required === 'all' ? ids : required === 'rental' ? ['rental'] : []).filter(id => !archives.has(id));
  if (missing.length) throw Error('候选缺少完整的原 Core TGZ：' + missing.join(', '));
  if (!isDeepStrictEqual([...archives.keys()], ids.filter(id => archives.has(id))))
    throw Error('候选原 Core TGZ 登记顺序与完整锁不同');
  return archives;
}

function requirePublicAiActivationArchive(release, read, { CorePackageArchiveIndexSchema, readCoreArchive }) {
  const index = CorePackageArchiveIndexSchema.parse(JSON.parse(read(`${archiveDirectory}/index.json`)));
  const entry = publicAiArchiveEntry(release);
  if (!isDeepStrictEqual(index.artifacts.filter(item => item.artifact.kind === 'platform-capability'), [entry]))
    throw Error('候选没有登记同次公共 AI 数据包的完整归档');
  const { files } = readCoreArchive(read(`${archiveDirectory}/${entry.file}`), release.sha256);
  if (files.size !== release.files.length || release.files.some(({ file }) =>
    !files.has(file) || !Buffer.from(files.get(file)).equals(read(`${publicDataDirectory}/${file}`))))
    throw Error('公共 AI 数据归档与同次候选的展开包不同');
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
    const previousBuildBytes = read(buildFile), previousBuild = JSON.parse(previousBuildBytes);
    if (installedReceipt.context.buildProvenance?.file !== buildFile
      || installedReceipt.context.buildProvenance.sha256 !== hash(previousBuildBytes))
      throw Error('原普通候选的归档要求未绑定同次构建记录');
    const completeCoreArchives = requireOrdinaryBuildArchiveRecord(previousBuild, previous.cores);
    {
      const fromCandidate = createRequire(path.join(installedDirectory, 'apps/rental-api/package.json'));
      const readContract = (specifier, expectedFile) => {
        const resolved = fromCandidate.resolve(specifier);
        if (path.relative(path.join(installedDirectory, expectedFile), resolved) !== '')
          throw Error('原 Core 归档合同未解析到固定前任：' + specifier);
        read(expectedFile);
        return fromCandidate(resolved);
      };
      const { CorePackageArchiveIndexSchema } = readContract('@rental-os/platform-core-host/core-package-preflight',
        'packages/platform-core-host/dist/core-package-preflight/index.js');
      const archiveContract = readContract('@rental-os/core-contracts/archive', 'packages/core-contracts/dist/archive.js');
      const originals = readCoreBaselineArchives(corePackages, read, { CorePackageArchiveIndexSchema,
        readCoreArchive: archiveContract.readCoreArchive }, completeCoreArchives ? 'all'
          : preparation.format === rentalBaselineFormat ? 'rental' : undefined);
      for (const core of corePackages) {
        const { id } = core.pin.manifest;
        // 新构建已承诺保全全部 TGZ。只有未登记归档要求的历史格式才可恢复展开包，
        // 不能用恢复字节掩盖新候选已登记材料的缺失；隔离 schema 与完整准备共用此门禁。
        try { core.archiveBytes = originals.get(id) ?? pack.restoreLockedCoreArchive(archiveContract, core.files, core.pin.sha256); }
        catch (cause) { throw Error('原普通候选无法恢复与锁完全相同的 Core TGZ：' + id, { cause }); }
      }
    }
    installedReceipt.requireUnchanged();
  }
  const missing = corePackages.filter(core => !core.archiveBytes).map(core => core.pin.manifest.id);
  if (missing.length) throw Error('公共 AI 须指定原锁中这些 Core 的原 TGZ（--previous-core-archive）：' + missing.join(', '));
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
  for (const name of ['public-data', 'public-data-package', 'public-mysql-data']) for (const suffix of ['js', 'd.ts']) {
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
  requireActivationDependencyLock(npmLock, JSON.parse(pack.readOrdinary(path.join(root, 'package-lock.json'))));
  return { sourceFiles, npmLockBytes, npmLock };
}

/** 在编译或隔离 Client 准备之前核正式出口。仅消费所选固定材料，不借活动包补声明。 */
function requireFixedHostExports(readMetadata, publicAi) {
  const entries = [
    ['packages/core-contracts', '@rental-os/core-contracts', 'capability-activation', 'dist/capability-activation.js'],
    ['packages/core-host', '@rental-os/core-host', 'mysql-capability-activation', 'dist/mysql-capability-activation.js'],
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
  const observerSources = ['packages/core-contracts/src/capability-activation.ts', 'packages/core-host/src/mysql-capability-activation.ts',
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

function assembleDevelopmentCandidate(options, input, prepareOrdinary, capturedTools) {
  const publicAiMode = prepareOrdinary === undefined, standardRental = options.standardRental === true;
  if (standardRental && (publicAiMode || !input.installedDirectory || input.platformRelease))
    throw Error('Rental 标准能力包只从已采用的普通候选单独前进准备');
  const { captureCandidatePreparationTools, requireCandidatePreparationTools } = require('./development-candidate-integrity.cjs');
  const preparationTools = requireCandidatePreparationTools(capturedTools ?? captureCandidatePreparationTools({ publicAi: publicAiMode,
    standardRental }), publicAiMode, standardRental);
  const { createBuild } = require('./check-rental-package-build.cjs');
  const { snapshotFromFiles } = require('./rental-build-snapshot.cjs');
  const { createMemoryBuild } = require('./rental-build-memory.cjs');
  const archiveApi = require('@rental-os/core-contracts/archive');
  const platformApi = require('@rental-os/core-contracts/platform-source');
  const runtimePlatform = input.platformRelease ?? input.previous.platform;
  const rentalMode = publicAiMode ? 'rental-ai' : 'rental';
  const rentalWorkspace = 'packages/rental-core';
  const projects = publicAiMode ? [...input.profile.projects, 'packages/ai-native-data/tsconfig.public.json']
    : input.profile.ordinaryProjects.flatMap(project => standardRental && project === 'apps/rental-api/tsconfig.json'
      ? [`${rentalWorkspace}/tsconfig.json`, project] : [project]);
  const source = { repository: 'https://github.com/JinPen-G/Zelo', commit: options.sourceCommit };
  const directories = new Set(projects.map(project => path.posix.dirname(project)));
  const { sourceFiles, npmLockBytes, npmLock } = fixedHostSources(source.commit, directories,
    standardRental ? ['scripts/miniprogram-shared-types.cjs'] : []);
  if (standardRental) pack.requireFixedRentalStandardAiExports(get(input.platformFiles, 'packages/platform-contracts/package.json'),
    get(sourceFiles, absolute(`${rentalWorkspace}/package.json`)));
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
    [rentalWorkspace, 'apps/rental-api', 'apps/crm-api', 'packages/ai-native-server', 'packages/rental-ai-adapters', 'packages/rental-legacy-ai-server']);

  const platformBuild = compileRentalPlatformSource({ platformFiles: input.platformFiles, release: runtimePlatform,
    selection: platformClient, dependencyDirectory: build.deps, ts: build.ts, api: { ...platformApi, ...archiveApi } });
  if (platformBuild.evidence.client.files.some(item => !files.has(item.file) || hash(files.get(item.file)) !== item.sha256))
    throw Error('底座编译时读取的 Client 附属声明与实际所选 Client 不同');
  for (const [file, bytes] of platformBuild.generated) if (!file.endsWith('/package.json'))
    build.outputs.set(absolute(file), bytes.toString('utf8'));
  if (publicAiMode) pack.requireCompiledRentalModelCataloguePolicy(build);
  if (standardRental) pack.requireCompiledStandardAiTaskPlan(build);
  for (const project of projects) {
    console.log('[固定宿主源码构建] ' + project);
    if (standardRental && project === 'packages/shared/tsconfig.json') build.compile(`${rentalWorkspace}/tsconfig.contracts.json`);
    build.compile(project);
  }
  if (standardRental) {
    pack.requireCompiledRentalStandardAi(build);
    require('./verify-rental-distribution.cjs').verifyNative(build);
  }
  const memory = createMemoryBuild(build);
  let aiHttpPolicy;
  if (publicAiMode) {
    // 新候选的免启动观察须能沿本次编译的数据叶读取，不经 AI/协作 HTTP 根模块。
    for (const [file, entry] of [[activationMaterialsFile, 'readActivatedRentalAiSelection'],
      ...(input.profile.id === 'rental-collaboration' ? [[collaborationSelectionFile, 'prepareRentalCrmCollaborationCores']] : [])]) {
      if (typeof build.outputs.get(absolute(file)) !== 'string' || typeof memory.load(absolute(file))[entry] !== 'function')
        throw Error('固定 AI 源码缺少免启动观察的数据选择出口：' + file);
    }
    const emitted = build.outputs.get(absolute(rentalAiHttpPolicyFile));
    if (typeof emitted !== 'string') throw Error('同次 AI 构建没有产出实际 HTTP 装配模块');
    aiHttpPolicy = describeRentalAiHttpPolicy(memory.load(absolute(rentalAiHttpPolicyFile)), Buffer.from(emitted));
  }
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
  // 首个旧开发锁转换也保全全部原包。只恢复已通过完整 pin 核验的字节，不要求寻找从未保存的 TGZ。
  for (const { pin, files: installedFiles } of corePackages) {
    const { id } = pin.manifest;
    if (originalCoreArchives.has(id) || standardRental && id === 'rental') continue;
    try { originalCoreArchives.set(id, pack.restoreLockedCoreArchive(archiveApi, installedFiles, pin.sha256)); }
    catch (cause) { throw Error('原安装无法恢复与锁完全相同的 Core TGZ：' + id, { cause }); }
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
  if (publicAiMode) {
    const entry = publicAiArchiveEntry(publicAi.release);
    files.set(`${archiveDirectory}/${entry.file}`, Buffer.from(publicAi.archive.bytes));
    artifacts.push(entry);
  }
  files.set(`${archiveDirectory}/index.json`, json(preflight.CorePackageArchiveIndexSchema.parse({ format: 'core-package-archives-1', artifacts })));
  const readCandidate = file => get(files, file);
  const archiveContracts = { CorePackageArchiveIndexSchema: preflight.CorePackageArchiveIndexSchema, readCoreArchive: api.readCoreArchive };
  readCoreBaselineArchives(currentCorePackages, readCandidate, archiveContracts, 'all');
  if (publicAiMode) requirePublicAiActivationArchive(publicAi.release, readCandidate, archiveContracts);
  const rentalArchive = originalCoreArchives.has('rental') ? coreBaselineArchiveEntry(rental.pin) : undefined;

  const entry = publicAiMode ? input.profile.apiEntry : input.profile.ordinaryEntry;
  const runtime = pack.checkRuntimeClosure(files, collaboration.workspaces, npmLock, entry, build.ts,
    { collaboration, expectedClients: clientDirectories });
  const web = captureWebBuild(input.profile, source, input.platformFiles, api, input.previous.cores);
  verifyWebBuildTypes(build, files, web, input.profile, rentalClient, rentalMode, collaboration.aliases);
  requireWebEvidence(web.evidence, input.profile, api);
  const links = new Map([...collaboration.links, ...selectActivationWebLinks(npmLock,
    directory => JSON.parse(get(web.files, `${directory}/package.json`)), input.profile, input.previous.cores)]);
  const provenance = json({ format: publicAiMode ? 'rental-host-activation-build-1' : 'rental-host-baseline-build-2',
    source, baselineSha256: input.baselineSha256,
    ...(input.baselineLockSha256 ? { baselineLockSha256: input.baselineLockSha256 } : {}),
    ...(installedReceipt && { previousContextSha256: installedReceipt.contextDigest }),
    previousLockSha256: hash(input.previousBytes), platformArchiveSha256: hash(input.archive), npmLockSha256: hash(npmLockBytes),
    projects: build.stages, inputs: describe(new Map([...seed].map(([file, bytes]) => [slash(path.relative(root, file)), bytes]))),
    compiler: platformBuild.evidence.compiler, clients, web: web.evidence, preparationTools: preparationTools.evidence,
    ...(publicAiMode ? { publicAi: publicAi.release, pending: prepared.pending, activationClientSource, aiHttpPolicy } : {
      pending: [], coreArchives: currentCorePackages.map(({ pin }) => {
        const file = `${archiveDirectory}/${coreBaselineArchiveEntry(pin).file}`;
        return { coreId: pin.manifest.id, file, sha256: hash(readCandidate(file)) };
      })
    }) });
  if (!publicAiMode) requireOrdinaryBuildArchiveRecord(JSON.parse(provenance), currentCorePackages.map(({ pin }) => pin));
  files.set(buildFile, provenance);
  const pinnedFiles = new Map([...files].filter(([file]) => !corePackages.some(({ workspace }) => file.startsWith(workspace + '/'))));
  const { context, bytes } = pack.createRentalActivationRuntimeContext({ api, files: pinnedFiles, prepared, profile: input.profile,
    platformBuild: platformBuild.evidence, runtime, clients, buildProvenance: { file: buildFile, sha256: hash(provenance) }, publicAi: publicAiMode });
  for (const [file, content] of web.files) {
    if (files.has(file)) throw Error('Web 与 API 材料重复登记：' + file);
    files.set(file, content);
  }
  preparationTools.requireUnchanged();
  return { files, contextBytes: bytes, links, web: web.evidence, profile: input.profile, npmLock, runtime, context, prepared,
    originalCoreArchives, preparationTools,
    ...(rentalArchive ? { rentalArchive: `${archiveDirectory}/${rentalArchive.file}`, rentalArchiveReference: rentalArchive.reference } : {}),
    activeLock: publicAiMode ? prepared.lock.base : prepared.lock };
}

function publish(directory, result, requireInputsUnchanged) {
  if (typeof requireInputsUnchanged !== 'function') throw Error('候选发布须提供原锁、前任及基线输入的前后复核');
  const { requireCandidatePreparationTools } = require('./development-candidate-integrity.cjs');
  const tools = requireCandidatePreparationTools(result.preparationTools, result.context.aiMode === 'enabled',
    result.context.aiMode === 'disabled' && JSON.parse(get(result.files, provenanceFile)).format === rentalBaselineFormat);
  if (!isDeepStrictEqual(JSON.parse(get(result.files, buildFile)).preparationTools, tools.evidence))
    throw Error('候选构建记录没有绑定本进程的实际制备工具');
  requireInputsUnchanged();
  const { writeCoreMigrationDeployment } = require('@rental-os/core-contracts/deployment');
  const { readPackageArtifacts } = require('@rental-os/core-contracts/package');
  const { CORE_ARCHIVE_LIMITS } = require('@rental-os/core-contracts/archive');
  const { captureCandidateIntegrity } = require('./development-candidate-integrity.cjs');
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
  const requirePublishedContext = () => {
    requireOwnedDirectory();
    const publishedContext = path.join(directory, contextFile), actual = fs.lstatSync(publishedContext);
    if (!actual.isFile() || actual.isSymbolicLink() || actual.dev !== contextIdentity.dev || actual.ino !== contextIdentity.ino
      || actual.birthtimeMs !== contextIdentity.birthtimeMs
      || !pack.readOrdinary(publishedContext, 8 * 1024 * 1024).equals(result.contextBytes))
      throw Error('候选运行上下文落盘后的身份或完整字节不同，停止发布');
  };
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
    pack.readFixedCorePackages(directory, result.activeLock);
    verifyWebBuild(directory, result.web, result.profile, result.npmLock, result.activeLock.cores);
    requireOwnedDirectory();
    const descriptor = fs.openSync(path.join(directory, contextFile), 'wx');
    try {
      contextIdentity = fs.fstatSync(descriptor);
      fs.writeFileSync(descriptor, result.contextBytes);
      fs.fsyncSync(descriptor);
    } finally { fs.closeSync(descriptor); }
    // 输出摘要须对应落盘后的完整候选，不能只确认上下文仍是本次写入的字节。
    requirePublishedContext();
    const integrity = captureCandidateIntegrity({ directory, profile: result.profile,
      publicAi: result.context.aiMode === 'enabled', web: true, observe: false,
      lockSha256: result.context.deploymentLockSha256, contextSha256: hash(result.contextBytes) });
    try {
      requireInputsUnchanged();
      tools.requireUnchanged();
      requirePhysicalRuntime(directory, result.runtime, result.npmLock);
      requireActivationDependencyLock(result.npmLock, JSON.parse(pack.readOrdinary(path.join(root, 'package-lock.json'))));
      integrity.requireUnchanged();
      requirePublishedContext();
    } finally { integrity.close(); }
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
  const tools = require('./development-candidate-integrity.cjs').captureCandidatePreparationTools({ publicAi: true });
  const input = await readPreparationInputs(options), result = assembleDevelopmentCandidate(options, input, undefined, tools);
  const requireInputsUnchanged = () => {
    tools.requireUnchanged();
    if (!pack.readOrdinary(options.previousLock, 8 * 1024 * 1024).equals(input.previousBytes))
      throw Error('准备期间原 v1 锁已变化；候选未发布');
    input.installedReceipt?.requireUnchanged();
    requireActivationObservationUnchanged(options.baseline, input.baselineSha256);
  };
  publish(directory, result, requireInputsUnchanged);
  return { directory, profile: result.context.profile, installation: result.context.installation, ledgerVersion: result.context.ledgerVersion,
    deployment: result.context.deployment, lockSha256: result.context.deploymentLockSha256,
    coreArchives: describeCoreArchives(directory, result.activeLock.cores, result.originalCoreArchives),
    contextSha256: hash(result.contextBytes), baselineSha256: input.baselineSha256, previousLockSha256: hash(input.previousBytes),
    ...(input.installedReceipt && { previousContextSha256: input.installedReceipt.contextDigest }),
    pending: result.prepared.pending.map(item => item.migrationName) };
}

module.exports = { candidateDirectory, prepareActivation, assembleDevelopmentCandidate, createLegacyBaselineReader,
  selectActivationInputs, readActivationArchives, fixedHostSources, requireFixedHostExports, publish, requirePhysicalRuntime, requireSelectedClientRuntime,
  requireActivationPredecessorDependencies, requireOrdinaryBuildArchiveRecord, readRentalBaselineArchive, readCoreBaselineArchives, describeCoreArchives,
  requireSelectedWebCoreImports, verifyWebBuild, checkCandidateWebTypes, deploymentDirectory, activationMaterialsFile, collaborationSelectionFile,
  requirePublicAiActivationArchive,
  lockFile, previousFile, contextFile, provenanceFile, buildFile, runtimeSource, storage, storageDirectory, archiveDirectory, publicDataDirectory,
  clientDirectories };
