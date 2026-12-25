'use strict';
/** 独立宿主的 npm v3 锁投影。只取明确工作区及依赖闭包，保留原版本、下载地址和完整性摘要。
 * 可选 peer 不主动拉入后台或其他宿主；不解析版本、不联网、不安装依赖。 */
const { posix } = require('node:path');
const { createHash } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const dependencyFields = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'peerDependenciesMeta'];
const retentionSdk = Object.freeze({
  owner: 'packages/rental-ai-adapters', name: '@rental-os/ai-native-server', version: '0.2.1',
  legacyDirectory: 'packages/ai-native-server', legacyVersion: '0.1.0',
  install: 'packages/rental-ai-adapters/node_modules/@rental-os/ai-native-server',
  archive: 'vendor/ai-native-server-public-0.2.1.tgz', spec: 'file:../../vendor/ai-native-server-public-0.2.1.tgz'
});

const publicDataSdk = Object.freeze({
  owner: 'apps/rental-api', name: '@rental-os/public-ai-data', packageName: '@rental-os/ai-native-data', version: '0.2.3',
  declaration: '0.2.3',
  install: 'apps/rental-api/node_modules/@rental-os/public-ai-data',
  archive: 'vendor/ai-native-data-public-0.2.3.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.3.tgz'
});
const publicDataSdkVersions = new Map([
  [publicDataSdk.version, publicDataSdk],
  ['0.2.5', Object.freeze({ ...publicDataSdk, version: '0.2.5', declaration: '0.2.5',
    archive: 'vendor/ai-native-data-public-0.2.5.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.5.tgz' })],
  ['0.2.7', Object.freeze({ ...publicDataSdk, version: '0.2.7', declaration: '0.2.7',
    archive: 'vendor/ai-native-data-public-0.2.7.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.7.tgz' })],
  ['0.2.9', Object.freeze({ ...publicDataSdk, version: '0.2.9', declaration: '0.2.9',
    archive: 'vendor/ai-native-data-public-0.2.9.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.9.tgz' })],
  ['0.2.11', Object.freeze({ ...publicDataSdk, version: '0.2.11', declaration: '0.2.11',
    archive: 'vendor/ai-native-data-public-0.2.11.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.11.tgz' })],
  ['0.2.13', Object.freeze({ ...publicDataSdk, version: '0.2.13', declaration: '0.2.13',
    archive: 'vendor/ai-native-data-public-0.2.13.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.13.tgz' })],
  ['0.2.15', Object.freeze({ ...publicDataSdk, version: '0.2.15', declaration: '0.2.15',
    archive: 'vendor/ai-native-data-public-0.2.15.tgz', spec: 'file:../../vendor/ai-native-data-public-0.2.15.tgz' })],
  ...['0.2.17', '0.2.19', '0.2.21', '0.2.23', '0.2.25'].map(version => [version, Object.freeze({ ...publicDataSdk, version, declaration: version,
    archive: `vendor/ai-native-data-public-${version}.tgz`, spec: `file:../../vendor/ai-native-data-public-${version}.tgz` })])
]);
/** 由固定源码的 package.public.json 选择准确归档；未知版本不猜测路径或放宽范围。 */
function publicDataSdkFor(metadata) {
  const selected = publicDataSdkVersions.get(metadata?.version);
  if (!selected || metadata.name !== selected.packageName) throw Error('公共数据 SDK 仅接受登记表中逐版核定的固定源码版本');
  return selected;
}
function publicDataSdkLock(metadata, bytes) {
  const selected = publicDataSdkFor(metadata);
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('新装读取器缺少同次固定公共数据 SDK 字节');
  return { name: metadata.name, version: metadata.version, resolved: 'file:' + selected.archive,
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'), license: metadata.license,
    ...Object.fromEntries(dependencyFields.filter(field => metadata[field]).map(field => [field, metadata[field]])) };
}
function isPublicDataSdkDependency(lock, owner, name, specification, sdk) {
  if (!sdk || owner !== publicDataSdk.owner || name !== publicDataSdk.name) return false;
  const selected = publicDataSdkFor(sdk.metadata);
  if (specification !== selected.spec || lockedDependency(lock, owner, name) !== selected.install
    || !isDeepStrictEqual(sdk.lock, publicDataSdkLock(sdk.metadata, sdk.bytes))
    || !isDeepStrictEqual(lock.packages[selected.install], sdk.lock)) throw Error('新装读取器归档锁已变化');
  return true;
}

/** Only the scoped, same-build SDK tar may enter a lock as a local artifact. */
function retentionSdkLock(metadata, bytes) {
  if (metadata.name !== retentionSdk.name || metadata.version !== retentionSdk.version || !(bytes instanceof Uint8Array) || !bytes.length)
    throw Error('公共保留 SDK 不是同次固定构建的 0.2.1 正式包');
  return { version: metadata.version, resolved: 'file:' + retentionSdk.archive,
    integrity: 'sha512-' + createHash('sha512').update(bytes).digest('base64'), license: metadata.license,
    ...Object.fromEntries(dependencyFields.filter(field => metadata[field]).map(field => [field, metadata[field]])) };
}

function isRetentionSdkDependency(lock, owner, name, specification, sdk) {
  if (!sdk || owner !== retentionSdk.owner || name !== retentionSdk.name) return false;
  const key = lockedDependency(lock, owner, name);
  if (specification !== retentionSdk.spec || key !== retentionSdk.install || !isDeepStrictEqual(lock.packages[key], sdk.lock))
    throw Error('公共保留 SDK 只接受适配包自己的固定归档锁');
  return true;
}

// npm 的安装分类随工作区选择改变。包版本、归档来源、完整性及其依赖声明仍须完全相同。
function dependencyIdentity(entry) {
  const result = { ...entry };
  for (const field of ['dev', 'optional', 'devOptional', 'peer']) delete result[field];
  return result;
}

/** 两份固定源码锁只合并相同或不冲突的条目，不选择较新版本或重新解析范围。 */
function mergeSourceLocks(platform, independent) {
  if (platform?.lockfileVersion !== 3 || !platform.packages?.['']) throw Error('底座源码须提供npm v3锁');
  if (!independent) return platform;
  if (independent.lockfileVersion !== 3 || !independent.packages?.['']) throw Error('独立源码须提供npm v3锁');
  const packages = { ...platform.packages };
  for (const [file, entry] of Object.entries(independent.packages)) {
    if (!file) continue;
    if (packages[file] && !isDeepStrictEqual(dependencyIdentity(packages[file]), dependencyIdentity(entry)))
      throw Error('双仓依赖锁冲突，须显式更新固定锁：' + file);
    packages[file] = entry;
  }
  return { ...platform, packages };
}

function lockedDependency(lock, owner, name) {
  if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/iu.test(name)) throw Error('依赖名称无效：' + name);
  let directory = owner;
  while (true) {
    if (posix.basename(directory) !== 'node_modules') {
      const file = posix.join(directory, 'node_modules', name);
      if (Object.hasOwn(lock.packages, file)) return file;
    }
    if (!directory) return undefined;
    directory = posix.dirname(directory);
    if (directory === '.') directory = '';
  }
}

const collaborationCores = new Map([['rental', 'packages/rental-core'], ['crm', 'packages/crm-core'],
  ['multimodal', 'packages/multimodal-core']]);
// 固定宿主的静态适配叶与选择接点。生产收集和运行闭包共用同一登记，不能由包清单指定代码。
const collaborationAdapters = Object.freeze([
  Object.freeze({ id: 'crm', module: 'crm-collaboration-core', selection: 'crm-host-selection' }),
  Object.freeze({ id: 'crm', module: 'crm-collaboration-ai', selection: 'rental-collaboration-ai-main' }),
  Object.freeze({ id: 'multimodal', module: 'multimodal-core', selection: 'multimodal-host-selection' })
]);
const rentalActivationProjects = Object.freeze([
  'packages/platform-client-contracts/tsconfig.json',
  'packages/shared/tsconfig.json', 'packages/shared/tsconfig.agent-desktop.json',
  'packages/rental-legacy-ai-data/tsconfig.json', 'packages/ai-native-data/tsconfig.json',
  'packages/ai-native-server/tsconfig.json', 'packages/rental-ai-adapters/tsconfig.json',
  'packages/rental-legacy-ai-server/tsconfig.json', 'apps/rental-api/tsconfig.json',
  'apps/rental-api/tsconfig.ai.json'
]);
const ordinaryProjects = Object.freeze(rentalActivationProjects.filter(project => !project.includes('/ai-native-')
  && !project.includes('/rental-ai-adapters/') && !project.includes('/rental-legacy-ai-server/') && !project.endsWith('/tsconfig.ai.json')));
const activationHosts = Object.freeze({
  rental: Object.freeze({ id: 'rental', apiEntry: 'apps/rental-api/dist-ai/ai-activation-main.js', web: 'apps/rental-admin',
    webMode: 'development', projects: rentalActivationProjects, ordinaryEntry: 'apps/rental-api/dist/main.js', ordinaryProjects }),
  collaboration: Object.freeze({ id: 'rental-collaboration', apiEntry: 'apps/crm-api/dist-collaboration-ai/rental-collaboration-ai-main.js',
    web: 'apps/crm-admin', webMode: 'rental-collaboration', projects: Object.freeze([...rentalActivationProjects,
      'apps/crm-api/tsconfig.rental-collaboration-ai.json']), ordinaryEntry: 'apps/crm-api/dist-collaboration/rental-collaboration-main.js',
    ordinaryProjects: Object.freeze([...ordinaryProjects, 'apps/crm-api/tsconfig.rental-collaboration.json']) })
});
const publicAiWorkspace = 'packages/ai-native-data';
const activationWebPackages = Object.freeze(['packages/platform-admin', 'packages/rental-legacy-ai-admin', 'packages/ai-native-admin']);

function activationWorkspaceLink(lock, directory, metadata) {
  const pinned = lock.packages[directory];
  const location = lockedDependency(lock, '', metadata.name), selected = lock.packages[location];
  if (!metadata.name?.startsWith('@rental-os/') || !selected?.link || selected.resolved !== directory
    || pinned?.version !== metadata.version || dependencyFields.some(field =>
      !isDeepStrictEqual(pinned[field] ?? {}, metadata[field] ?? {})))
    throw Error('候选工作区与原 npm 锁不一致：' + directory);
  return location;
}

/** Web 使用候选内实际包，由原锁限定工作区链接，禁止投影到活动源码。 */
function selectActivationWebLinks(lock, readMetadata, profile, cores) {
  return new Map([...activationWebPackages, profile.web].map(directory => {
    const metadata = readMetadata(directory);
    const link = activationWorkspaceLink(lock, directory, metadata);
    if (profile.id === 'rental-collaboration' && directory === profile.web) requireOptionalCorePeers(metadata, cores?.map(({ manifest }) => manifest.id));
    return [link, directory];
  }));
}

function requireOptionalCorePeers(metadata, coreIds) {
  if (!metadata || typeof metadata !== 'object') throw Error('可选 Core 依赖核对缺少宿主声明或对应 npm 锁项');
  if (!Array.isArray(coreIds) || !coreIds.length || new Set(coreIds).size !== coreIds.length
    || coreIds.some(id => !collaborationCores.has(id))) throw Error('可选 Core 依赖核对缺少完整部署选择');
  for (const adapter of collaborationAdapters) {
    if (coreIds.includes(adapter.id)) continue;
    const name = `@rental-os/${adapter.id}-core`;
    if (!metadata.peerDependencies?.[name] || !metadata.peerDependenciesMeta?.[name]?.optional
      || Object.hasOwn(metadata.dependencies ?? {}, name) || Object.hasOwn(metadata.optionalDependencies ?? {}, name))
      throw Error('协作宿主与原 npm 锁尚未将未选 Core 声明为可选 peer：' + metadata.name + ' -> ' + name);
  }
}

/** 工作区包从各自候选核定。共用安装中的外部包须与候选发生在同一锁定来源。 */
function requireActivationDependencyLock(fixed, installed) {
  const external = lock => Object.fromEntries(Object.entries(lock.packages)
    .filter(([file, entry]) => /(?:^|\/)node_modules\//u.test(file) && !entry.link)
    .map(([file, entry]) => [file, dependencyIdentity(entry)]));
  if (fixed?.lockfileVersion !== 3 || !fixed.packages?.[''] || installed?.lockfileVersion !== 3
    || !installed.packages?.[''] || !isDeepStrictEqual(external(fixed), external(installed)))
    throw Error('候选与当前工作区的外部依赖锁不同。');
}

/** 固定前后台入口由原锁的完整 Core 选择决定。未装配的组合明确拒绝，不能裁掉 Core。 */
function selectActivationHost(cores) {
  const ids = cores.map(({ manifest }) => manifest.id);
  if (!ids.includes('rental') || new Set(ids).size !== ids.length || ids.some(id => !collaborationCores.has(id)))
    throw Error('公共 AI 缺少能保留全部原 Core 的固定宿主');
  if (ids.length === 1) return activationHosts.rental;
  if (ids.includes('crm')) return Object.freeze({ ...activationHosts.collaboration,
    projects: Object.freeze([...rentalActivationProjects, 'packages/crm-ai-adapters/tsconfig.json',
      'apps/crm-api/tsconfig.rental-collaboration-ai.json']) });
  return activationHosts.collaboration;
}

/** 复用原 npm workspace 链接，公共数据 SDK 开发别名仍指向同一正式包。 */
function selectActivationWorkspaces(lock, readMetadata, cores, platformDirectories, publicAi = true) {
  const host = selectActivationHost(cores);
  if (lock?.lockfileVersion !== 3 || !lock.packages?.['']) throw Error('公共 AI 须使用原 npm v3 锁');
  const directories = new Set([...platformDirectories, ...cores.map(({ manifest }) => collaborationCores.get(manifest.id)),
    ...(publicAi ? host.projects : host.ordinaryProjects).map(project => posix.dirname(project))]);
  const workspaces = new Map();
  const links = new Map();
  for (const directory of directories) {
    const metadata = readMetadata(directory);
    const location = activationWorkspaceLink(lock, directory, metadata);
    workspaces.set(directory, metadata);
    links.set(location, directory);
  }
  if (host.id === 'rental-collaboration') requireOptionalCorePeers(workspaces.get('apps/crm-api'), cores.map(({ manifest }) => manifest.id));
  if (!publicAi) return { host, workspaces, links, aliases: new Map() };
  const owner = publicDataSdk.owner, name = publicDataSdk.name;
  const location = lockedDependency(lock, owner, name), alias = lock.packages[location];
  const version = workspaces.get(publicAiWorkspace).version, metadata = workspaces.get(owner);
  const specification = 'file:../../packages/ai-native-data';
  if (!alias?.link || alias.resolved !== publicAiWorkspace || !location.startsWith('node_modules/')
    || metadata.peerDependencies?.[name] !== version || metadata.devDependencies?.[name] !== specification)
    throw Error('公共 AI 数据 SDK 别名必须由原根锁映射到同一正式工作区');
  links.set(location, publicAiWorkspace);
  return { host, workspaces, links, aliases: new Map([[name, publicAiWorkspace]]) };
}

function hostDirectory(host = 'rental') {
  if (host === 'platform') return 'apps/platform-api';
  if (host === 'example-tickets') return 'apps/example-tickets-api';
  if (host === 'rental') return 'apps/rental-api';
  if (host === 'example-multi-core') return 'apps/example-multi-core-api';
  throw Error('未登记的静态宿主组合：' + host);
}

function selectWorkspaces(lock, readMetadata, aiMode, host = 'rental', options = {}) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.['']) throw Error('独立宿主要求原 npm v3 锁文件');
  if (['platform', 'example-tickets'].includes(host) && aiMode !== 'disabled') throw Error('公共及工单独立宿主不能选装 AI');
  const selected = new Map(), queue = [hostDirectory(host)];
  if (aiMode === 'enabled') queue.push('packages/ai-native-server');
  if (options.mcp) {
    if (aiMode !== 'enabled' || !['rental', 'example-multi-core'].includes(host)) throw Error('MCP只接受显式Rental AI组合');
    queue.push('packages/mcp-server', 'packages/rental-mcp-host');
  }
  while (queue.length) {
    const directory = queue.shift();
    if (selected.has(directory)) continue;
    if (!/^(?:apps|packages)\/[a-z0-9-]+$/u.test(directory)) throw Error('非正式工作区路径：' + directory);
    const metadata = readMetadata(directory), entry = lock.packages[directory];
    if (!entry || entry.version !== metadata.version || !metadata.name?.startsWith('@rental-os/'))
      throw Error('工作区身份与原锁不一致：' + directory);
    for (const field of dependencyFields) if (!isDeepStrictEqual(entry[field] || {}, metadata[field] || {}))
      throw Error('工作区依赖与原锁不一致：' + directory + ' ' + field);
    selected.set(directory, metadata);
    const required = { ...metadata.dependencies, ...metadata.optionalDependencies };
    for (const [name, version] of Object.entries(metadata.peerDependencies || {}))
      if (!metadata.peerDependenciesMeta?.[name]?.optional) required[name] = version;
    for (const name of Object.keys(required)) if (name.startsWith('@rental-os/')) {
      if (isRetentionSdkDependency(lock, directory, name, required[name], options.publicRetention)
        || isPublicDataSdkDependency(lock, directory, name, required[name], options.publicAiDataSdk)) continue;
      const location = lockedDependency(lock, directory, name), link = lock.packages[location];
      if (!link?.link || !link.resolved) throw Error('缺少原工作区链接：' + name);
      queue.push(link.resolved);
    }
  }
  return selected;
}

function projectHostLock(lock, workspaces, aiMode, runtimePeers = [], host = 'rental', options = {}) {
  if (['platform', 'example-tickets'].includes(host) && aiMode !== 'disabled') throw Error('公共及工单独立宿主不能选装 AI');
  const generator = lock.packages['node_modules/prisma'], client = lock.packages['node_modules/@prisma/client'];
  if (generator?.version !== '5.22.0' || client?.version !== generator.version)
    throw Error('生成器与运行库须使用原锁同一 Prisma 5.22.0');
  const selectedHost = workspaces.get(hostDirectory(host));
  if (!selectedHost) throw Error('实际入口宿主未在所选锁闭包');
  const root = { name: host === 'platform' ? 'platform-host-runtime'
    : host === 'example-tickets' ? 'example-tickets-host-runtime'
    : host === 'rental' ? 'rental-host-runtime' : 'example-multi-core-host-runtime', version: '0.1.0', private: true, license: 'MIT',
    workspaces: [...workspaces.keys()].sort(),
    dependencies: { [selectedHost.name]: selectedHost.version,
      ...(aiMode === 'enabled' ? { '@rental-os/ai-native-server': workspaces.get('packages/ai-native-server').version } : {}) },
    devDependencies: { prisma: generator.version } };
  if (options.mcp) {
    if (aiMode !== 'enabled' || !['rental', 'example-multi-core'].includes(host)) throw Error('MCP只接受显式Rental AI组合');
    for (const directory of ['packages/mcp-server', 'packages/rental-mcp-host']) {
      const metadata = workspaces.get(directory);
      if (!metadata) throw Error('MCP运行锁缺少所选正式工作区：' + directory);
      root.dependencies[metadata.name] = metadata.version;
    }
  }
  for (const { owner, name } of runtimePeers) {
    const metadata = workspaces.get(owner), location = lockedDependency(lock, owner, name), entry = lock.packages[location];
    if (!metadata?.peerDependenciesMeta?.[name]?.optional || name.startsWith('@rental-os/') || !entry?.version
      || location !== lockedDependency(lock, '', name)) throw Error('实际运行可选peer不能从原根锁唯一定位：' + name);
    if (root.dependencies[name] && root.dependencies[name] !== entry.version) throw Error('实际运行peer版本冲突：' + name);
    root.dependencies[name] = entry.version;
  }
  return projectWorkspaceLock(lock, workspaces, root, { publicRetention: options.publicRetention, publicAiDataSdk: options.publicAiDataSdk });
}

/** 源码开发组合复用同一依赖闭包算法；root 明确列出所选工作区及构建工具。 */
function projectWorkspaceLock(lock, workspaces, root, options = {}) {
  if (lock?.lockfileVersion !== 3 || !lock.packages?.['']) throw Error('源码投影要求npm v3锁');
  const entries = { '': root }, reach = new Map(), queue = [['', false, false]];
  // Track production/development and required/optional independently. Old flags
  // describe the entire monorepo; retaining them can silently omit runtime code.
  const enqueue = (file, dev, optional) => queue.push([file, dev, optional]);
  while (queue.length) {
    const [file, dev, optional] = queue.shift(), state = `${Number(dev)}${Number(optional)}`;
    if (reach.get(file)?.has(state)) continue;
    if (!reach.has(file)) reach.set(file, new Set());
    reach.get(file).add(state);
    const entry = file === '' ? root : workspaces.get(file) || lock.packages[file];
    if (!entry) throw Error('原锁缺少依赖：' + file);
    entries[file] = { ...entry };
    if (entry.link) {
      if (!workspaces.has(entry.resolved)) throw Error('依赖越出所选工作区：' + file);
      enqueue(entry.resolved, dev, optional); continue;
    }
    const dependencies = { ...entry.dependencies, ...entry.optionalDependencies };
    const development = file === '' || workspaces.has(file) ? entry.devDependencies || {} : {};
    for (const [name, version] of Object.entries(development)) if (!(name in dependencies)) dependencies[name] = version;
    for (const [name, version] of Object.entries(entry.peerDependencies || {}))
      if (!entry.peerDependenciesMeta?.[name]?.optional && !(name in dependencies)) dependencies[name] = version;
    const bundled = entry.bundleDependencies ?? entry.bundledDependencies;
    for (const name of Object.keys(dependencies)) {
      if (bundled === true || Array.isArray(bundled) && bundled.includes(name)) continue;
      const target = lockedDependency(lock, file, name), isOptional = Object.hasOwn(entry.optionalDependencies || {}, name);
      if (!target) {
        if (isOptional) continue;
        throw Error('原锁缺少依赖：' + file + ' -> ' + name);
      }
      if (options.verifySpecifications && (file === '' || workspaces.has(file))
        && !isRetentionSdkDependency(lock, file, name, dependencies[name], options.publicRetention)
        && !isPublicDataSdkDependency(lock, file, name, dependencies[name], options.publicAiDataSdk)) {
        const declared = dependencies[name], locked = lock.packages[target];
        const version = locked?.link ? workspaces.get(locked.resolved)?.version : locked?.version;
        const old = lock.packages[file];
        const sameSpecification = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
          .some(field => old?.[field]?.[name] === declared);
        if (declared !== version && !sameSpecification)
          throw Error('源码依赖声明没有对应固定锁依据：' + file + ' -> ' + name);
      }
      const isDev = Object.hasOwn(development, name) && !Object.hasOwn(entry.dependencies || {}, name)
        && !Object.hasOwn(entry.optionalDependencies || {}, name);
      enqueue(target, dev || isDev, optional || isOptional);
    }
  }
  // npm creates a link for every selected workspace, including a transitively
  // used one. Never invent a link to an unselected author directory.
  for (const [directory, metadata] of workspaces) {
    const location = lockedDependency(lock, '', metadata.name), original = lock.packages[location];
    if (!original?.link || original.resolved !== directory || !entries[directory])
      throw Error('工作区链接与依赖闭包不一致：' + metadata.name);
    entries[location] = { ...original };
  }
  for (const [file, states] of reach) {
    const entry = entries[file];
    if (!file || workspaces.has(file) || entry.link) continue;
    if (file === retentionSdk.install && options.publicRetention) {
      if (!isDeepStrictEqual(entry, options.publicRetention.lock)) throw Error('公共保留 SDK 运行锁已变化');
    } else if (file === publicDataSdk.install && options.publicAiDataSdk) {
      if (!isDeepStrictEqual(entry, options.publicAiDataSdk.lock)
        || !isDeepStrictEqual(entry, publicDataSdkLock(options.publicAiDataSdk.metadata, options.publicAiDataSdk.bytes)))
        throw Error('新装读取器运行锁已变化');
    } else {
      if (!entry.version || !/^https:\/\//u.test(entry.resolved || '') || !/^sha(?:256|384|512)-/u.test(entry.integrity || ''))
        throw Error('外部依赖缺少原锁定版本/HTTPS来源/摘要：' + file);
      const url = new URL(entry.resolved);
      if (url.username || url.password || url.search || url.hash) throw Error('依赖来源不能携带凭据或动态查询');
    }
    delete entry.dev; delete entry.optional; delete entry.devOptional; delete entry.peer;
    if (![...states].some(state => state[0] === '0')) entry.dev = true;
    if (![...states].some(state => state[1] === '0')) entry.optional = true;
    if (!states.has('00') && !entry.dev && !entry.optional) entry.devOptional = true;
  }
  const projected = { name: root.name, version: root.version, lockfileVersion: 3, requires: true,
    packages: Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)) };
  return { root, lock: projected };
}

module.exports = { selectWorkspaces, projectHostLock, projectWorkspaceLock, mergeSourceLocks, lockedDependency, hostDirectory,
  retentionSdk, retentionSdkLock, isRetentionSdkDependency, publicDataSdk, publicDataSdkFor, publicDataSdkLock, isPublicDataSdkDependency,
  collaborationCores, collaborationAdapters, selectActivationHost, selectActivationWorkspaces, activationWebPackages, selectActivationWebLinks,
  requireActivationDependencyLock, requireOptionalCorePeers };
