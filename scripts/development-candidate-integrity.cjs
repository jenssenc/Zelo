'use strict';
/** 制备器固定本次工具字节；原监督器在预检前固定运行工具，随后固定实际运行文件、完整 Core 包和工作区链接。
 * 只读核验并观察本次候选，不连接业务、不重建或补写材料；变更后的排空由原监督器负责。
 * Vite 的 node_modules 缓存不属于运行材料，已核工作区链接仍须保持原目标。 */
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '..');
// 同次启动的预检与 Web 子进程会重新加载根工具；先固定其字节，再加载本模块的本地依赖。
// 这里只固定运行工具，不把活动工作区的版本或整份 npm 锁当作候选来源。
const runtimeToolFiles = [
  'scripts/dev-workspace.cjs', 'scripts/dev-workspace-ai.cjs',
  'scripts/development-candidate-integrity.cjs', 'scripts/package-rental-host.cjs', 'scripts/rental-host-activation.cjs',
  'scripts/rental-host-lock.cjs', 'scripts/rental-platform-baseline.cjs', 'scripts/rental-platform-build.cjs',
  'scripts/rental-ai-http.cjs',
  'scripts/build-selected-prisma.cjs', 'config/environment.cjs',
];
const runtimeToolSources = new Map(runtimeToolFiles.map(file => [file, fs.readFileSync(path.join(root, file))]));
const pack = require('./package-rental-host.cjs');
const { buildFile, contextFile, lockFile } = require('./rental-host-activation.cjs');
const { selectActivationWorkspaces, selectActivationWebLinks } = require('./rental-host-lock.cjs');
const { publicDirectories } = require('./rental-platform-build.cjs');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const slash = file => file.split(path.sep).join('/');
const key = file => process.platform === 'win32' ? file.toLowerCase() : file;
const identity = stat => ({ dev: stat.dev, ino: stat.ino, birthtimeMs: stat.birthtimeMs });
const sameIdentity = (stat, before) => stat.dev === before.dev && stat.ino === before.ino && stat.birthtimeMs === before.birthtimeMs;
const capturedPreparationTools = new WeakSet();

/** 只解析已经写入构建记录的工具来源，不读取它列出的磁盘路径或将摘要当作签名/运行就绪。 */
function readCandidatePreparationTools(value) {
  const invalid = () => Error('候选的制备工具记录缺失、重复或摘要不同');
  if (!value || typeof value !== 'object' || Object.keys(value).sort().join(',') !== 'files,format,scope,sha256'
    || value.format !== 'zelo-candidate-preparation-tools-1'
    || !value.scope || Object.keys(value.scope).sort().join(',') !== 'publicAi,standardRental'
    || typeof value.scope.publicAi !== 'boolean' || typeof value.scope.standardRental !== 'boolean'
    || value.scope.publicAi && value.scope.standardRental || !/^[a-f0-9]{64}$/u.test(value.sha256 ?? '')
    || !Array.isArray(value.files) || !value.files.length || value.files.length > 128) throw invalid();
  let previous = '';
  const seen = new Set();
  for (const item of value.files) {
    if (!item || Object.keys(item).sort().join(',') !== 'file,sha256'
      || typeof item.file !== 'string' || !/^(?:scripts|config)\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.cjs$/u.test(item.file)
      || item.file <= previous || seen.has(key(item.file)) || !/^[a-f0-9]{64}$/u.test(item.sha256 ?? '')) throw invalid();
    previous = item.file;
    seen.add(key(item.file));
  }
  if (hash(JSON.stringify(value.files)) !== value.sha256) throw invalid();
  return value;
}

/** 从读取前任之前到候选发布之后复核同一批真实工具。源码 Git 快照和包 pin 仍由原入口单独核定。 */
function captureCandidatePreparationTools({ publicAi, standardRental = false }) {
  if (typeof publicAi !== 'boolean' || typeof standardRental !== 'boolean' || publicAi && standardRental)
    throw Error('制备工具须配对普通、标准 Rental 或公共 AI 的实际选择');
  const selected = [...new Set([...runtimeToolFiles,
    'scripts/check-rental-package-build.cjs', 'scripts/rental-build-snapshot.cjs', 'scripts/rental-build-memory.cjs',
    'scripts/development-core-archives.cjs', 'scripts/development-workspace-publication.cjs',
    'scripts/verify-rental-distribution.cjs', 'scripts/prepare-rental-workspace.cjs',
    ...(publicAi ? ['scripts/prepare-selected-prisma-schema.cjs'] : [])])].sort();
  const identities = new Map(), sources = new Map();
  const unchanged = (file, before) => {
    const current = fs.lstatSync(path.join(root, file));
    return current.isFile() && !current.isSymbolicLink() && sameIdentity(current, before)
      && current.size === before.size && current.mtimeMs === before.mtimeMs && current.ctimeMs === before.ctimeMs;
  };
  for (const file of selected) {
    const before = fs.lstatSync(path.join(root, file)), bytes = pack.readOrdinary(path.join(root, file));
    if (!before.isFile() || before.isSymbolicLink() || !unchanged(file, before))
      throw Error('读取制备工具期间文件身份变化：' + file);
    identities.set(file, before);
    sources.set(file, bytes);
  }
  for (const [file, bytes] of runtimeToolSources) if (!bytes.equals(sources.get(file)))
    throw Error('制备前已加载的共用工具字节变化，须重新进入原准备进程：' + file);
  const files = [...sources].map(([file, bytes]) => Object.freeze({ file, sha256: hash(bytes) }));
  const evidence = Object.freeze({ format: 'zelo-candidate-preparation-tools-1',
    scope: Object.freeze({ publicAi, standardRental }), files: Object.freeze(files), sha256: hash(JSON.stringify(files)) });
  readCandidatePreparationTools(evidence);
  const result = Object.freeze({ evidence, requireUnchanged() {
    // 修改后还原字节也会更换文件或修改时间；不能让一次中途保存绕过工具前后复核。
    for (const [file, bytes] of sources) if (!unchanged(file, identities.get(file))
      || !bytes.equals(pack.readOrdinary(path.join(root, file))) || !unchanged(file, identities.get(file)))
      throw Error('制备工具在本次准备期间变化，停止发布候选：' + file);
  } });
  capturedPreparationTools.add(result);
  return result;
}

function requireCandidatePreparationTools(value, publicAi, standardRental) {
  if (!capturedPreparationTools.has(value) || value.evidence.scope.publicAi !== publicAi
    || value.evidence.scope.standardRental !== standardRental)
    throw Error('候选制备须使用本进程原捕获器签发的同选择工具记录');
  value.requireUnchanged();
  return value;
}

/** 原监督器的工具字节也须在预检、冷启动及运行期间保持一致。变更时只停止本次配对，不重建候选。 */
function captureCandidateRuntimeTools({ publicAi, web, onChanged }) {
  if (typeof publicAi !== 'boolean' || typeof web !== 'boolean' || typeof onChanged !== 'function')
    throw Error('固定候选运行工具监控须提供实际 AI/Web 选择及原配对停止回调');
  const sources = new Map(runtimeToolSources);
  // 可选工具在首次使用之前固定；API-only 不读取 Web 启动器，普通候选不读取隔离 AI 输入工具。
  for (const file of [...web ? ['scripts/development-candidate-web.cjs'] : [],
    ...publicAi ? ['scripts/prepare-selected-prisma-schema.cjs'] : []])
    sources.set(file, pack.readOrdinary(path.join(root, file)));
  const directories = new Map();
  for (const file of sources.keys()) {
    const directory = path.dirname(file);
    if (directories.has(directory)) continue;
    const target = path.join(root, directory);
    pack.ordinaryDirectories(target);
    directories.set(directory, identity(fs.lstatSync(target)));
  }
  const watchers = [];
  let failure, closed = false;
  const requireTool = file => {
    if (!sources.get(file).equals(pack.readOrdinary(path.join(root, file))))
      throw Error('固定候选运行工具已变化：' + file);
  };
  const requireDirectory = directory => {
    pack.ordinaryDirectories(path.join(root, directory));
    if (!sameIdentity(fs.lstatSync(path.join(root, directory)), directories.get(directory)))
      throw Error('固定候选运行工具目录已被替换');
  };
  const requireUnchanged = () => {
    if (failure) throw failure;
    if (closed) throw Error('固定候选运行工具监控已经关闭');
    for (const directory of directories.keys()) requireDirectory(directory);
    for (const file of sources.keys()) requireTool(file);
  };
  const close = () => {
    if (closed) return;
    closed = true;
    let incomplete = false;
    for (const watcher of watchers) { try { watcher.close(); } catch { incomplete = true; } }
    if (incomplete) throw Error('固定候选运行工具监控未全部关闭');
  };
  const fail = () => {
    if (closed || failure) return;
    failure = Error('固定候选运行工具或监控已变化，停止本次 API/Web；重新进入原启动入口');
    try { close(); } catch { /* 监控关闭失败仍须通知原监督器结束配对。 */ }
    onChanged(failure);
  };
  try {
    requireUnchanged();
    for (const directory of directories.keys()) {
      const watcher = fs.watch(path.join(root, directory), (_event, filename) => {
        if (closed || failure) return;
        try {
          requireDirectory(directory);
          if (!filename) { requireUnchanged(); return; }
          const file = `${directory}/${String(filename)}`;
          const selected = [...sources.keys()].find(item => key(item) === key(file));
          if (selected) requireTool(selected);
        } catch { fail(); }
      });
      watchers.push(watcher);
      watcher.on('error', fail);
    }
    requireUnchanged();
    return { requireUnchanged, close };
  } catch (error) { close(); throw error; }
}

/** 调用者先完成原完整预检，并传入已固定的两个摘要。
 * 发布器使用 observe:false 只回读材料；运行监督器默认同时观察后续变化。 */
function captureCandidateIntegrity({ directory, profile, publicAi, web, lockSha256, contextSha256, onChanged, observe = true }) {
  if (!path.isAbsolute(directory) || ![lockSha256, contextSha256].every(value => /^[a-f0-9]{64}$/u.test(value ?? ''))
    || typeof publicAi !== 'boolean' || typeof web !== 'boolean' || typeof observe !== 'boolean'
    || observe && typeof onChanged !== 'function')
    throw Error('固定候选监控须使用本次预检的目录、锁、上下文及停止回调');
  pack.ordinaryDirectories(directory);
  const rootIdentity = identity(fs.lstatSync(directory));
  const fromCandidate = createRequire(path.join(directory, 'apps/rental-api/package.json'));
  const { CoreDeploymentLockSchema, CorePackagePathSchema, CoreArtifactHashSchema } = fromCandidate('@rental-os/core-contracts');
  const { CORE_ARCHIVE_LIMITS } = fromCandidate('@rental-os/core-contracts/archive');
  const contextBytes = pack.readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024);
  if (hash(contextBytes) !== contextSha256) throw Error('固定候选监控的上下文与本次预检不同');
  const context = JSON.parse(contextBytes);
  if (context?.format !== 'rental-host-context-1' || context.host !== 'rental' || context.profile !== profile.id
    || context.aiMode !== (publicAi ? 'enabled' : 'disabled') || context.deploymentLockSha256 !== lockSha256
    || !Array.isArray(context.files) || context.buildProvenance?.file !== buildFile)
    throw Error('固定候选监控缺少同次运行材料登记');
  const files = new Map();
  const include = (file, sha256, required = true) => {
    CorePackagePathSchema.parse(file);
    CoreArtifactHashSchema.parse(sha256);
    if (file.split('/').some(part => part.toLowerCase() === 'node_modules')) throw Error('固定运行材料不能包含依赖缓存');
    const canonical = key(file), previous = files.get(canonical);
    if (previous && (previous.file !== file || previous.sha256 !== sha256)) throw Error('固定运行文件登记冲突');
    files.set(canonical, { file, sha256, required: required || previous?.required === true });
  };
  for (const item of context.files) include(item.file, item.sha256);
  include(contextFile, contextSha256);
  if (files.get(key(lockFile))?.sha256 !== lockSha256
    || files.get(key(buildFile))?.sha256 !== context.buildProvenance.sha256)
    throw Error('固定候选监控未绑定实际锁及构建记录');
  const read = file => {
    const expected = files.get(key(file));
    if (!expected?.required || expected.file !== file) throw Error('固定候选缺少本次所选运行材料：' + file);
    const bytes = pack.readOrdinary(path.join(directory, file), CORE_ARCHIVE_LIMITS.fileBytes);
    if (hash(bytes) !== expected.sha256) throw Error('固定候选材料已变化：' + file);
    return bytes;
  };
  const value = JSON.parse(read(lockFile));
  const base = CoreDeploymentLockSchema.parse(publicAi
    ? fromCandidate('@rental-os/core-contracts/capability-activation').CoreCapabilityActivationLockSchema.parse(value).base : value);
  for (const { workspace, files: coreFiles } of pack.readFixedCorePackages(directory, base))
    for (const [file, bytes] of coreFiles) include(`${workspace}/${file}`, hash(bytes));
  const build = JSON.parse(read(buildFile)), npmLock = JSON.parse(read('package-lock.json'));
  // API-only 不读取或要求未选 Web。完整 Web 登记仍限定已知路径，不能把其他材料当作缓存放行。
  for (const item of build.web?.files ?? []) include(item.file, item.sha256, web);
  if (files.size > CORE_ARCHIVE_LIMITS.files * (base.cores.length + 2)) throw Error('固定候选监控文件数超过原材料范围');
  const metadata = workspace => JSON.parse(read(workspace + '/package.json'));
  const selected = selectActivationWorkspaces(npmLock, metadata, base.cores, publicDirectories, publicAi);
  if (selected.host.id !== profile.id) throw Error('固定候选监控的完整 Core 选择已变化');
  const links = new Map([...selected.links, ...(web ? selectActivationWebLinks(npmLock, metadata, profile, base.cores) : [])]
    .map(([file, workspace]) => [key(file), { file, workspace }]));

  const directories = new Map([['', { file: '', required: true, children: new Map(), identity: rootIdentity }]]);
  for (const { file, required } of files.values()) {
    const parts = file.split('/');
    for (let index = 0; index < parts.length; index++) {
      const parent = parts.slice(0, index).join('/'), child = parts[index];
      let record = directories.get(key(parent));
      if (!record) {
        directories.set(key(parent), record = { file: parent, required: false, children: new Map() });
      }
      if (record.file !== parent) throw Error('固定候选目录登记大小写冲突');
      record.required ||= required;
      const kind = index === parts.length - 1 ? 'file' : 'directory', previous = record.children.get(key(child));
      if (previous && (previous.name !== child || previous.kind !== kind)) throw Error('固定候选路径登记类型冲突');
      record.children.set(key(child), { name: child, kind, required: required || previous?.required === true });
    }
  }
  for (const record of directories.values()) if (record.required && !record.identity) {
    const target = path.join(directory, record.file);
    pack.ordinaryDirectories(target);
    record.identity = identity(fs.lstatSync(target));
  }
  const requireDirectory = record => {
    const target = path.join(directory, record.file), stat = fs.lstatSync(target);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !sameIdentity(stat, record.identity)) throw Error('固定候选目录身份已变化');
    const entries = fs.readdirSync(target, { withFileTypes: true }).filter(entry => entry.name.toLowerCase() !== 'node_modules');
    const present = new Set(entries.map(entry => key(entry.name)));
    if ([...record.children].some(([name, child]) => child.required && !present.has(name)) || entries.some(entry => {
      const expected = record.children.get(key(entry.name));
      return !expected || expected.name !== entry.name || expected.required && (entry.isSymbolicLink()
        || (expected.kind === 'file' ? !entry.isFile() : !entry.isDirectory()));
    })) throw Error('固定候选目录含缺失或未登记材料');
  };
  const requireLink = link => {
    const target = path.join(directory, link.file);
    pack.ordinaryDirectories(path.dirname(target));
    if (!fs.lstatSync(target).isSymbolicLink() || path.relative(path.join(directory, link.workspace), fs.realpathSync(target)) !== '')
      throw Error('固定候选工作区链接已变化');
  };
  let failure, closed = false, watcher;
  const requireRoot = () => {
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !sameIdentity(stat, rootIdentity)) throw Error('本次固定候选目录已被替换');
  };
  const requireUnchanged = () => {
    if (failure) throw failure;
    if (closed) throw Error('固定候选监控已经关闭');
    requireRoot();
    for (const record of files.values()) if (record.required) read(record.file);
    for (const record of directories.values()) if (record.required) requireDirectory(record);
    for (const link of links.values()) requireLink(link);
  };
  const close = () => { if (closed) return; closed = true; watcher?.close(); };
  const fail = () => {
    if (closed || failure) return;
    failure = Error('固定候选运行材料或监控已变化，停止本次 API/Web；原业务结果仍须核对');
    // 监控本身关闭失败也必须交给原监督器排空；不能在通知之前抛错留下无人持有的配对。
    try { watcher?.close(); } catch { /* 监督器仍会逐项收取关闭结果并保持失败退出。 */ }
    onChanged(failure);
  };
  try {
    if (observe) watcher = fs.watch(directory, { recursive: true }, (_event, filename) => {
      if (closed || failure) return;
      try {
        requireRoot();
        if (!filename) { requireUnchanged(); return; }
        let relative = slash(path.relative(directory, path.resolve(directory, String(filename))));
        if (!relative || relative === '..' || relative.startsWith('../') || path.isAbsolute(relative)) { requireUnchanged(); return; }
        let canonical = key(relative);
        for (const [location, link] of links) {
          if (location.startsWith(canonical + '/')) requireLink(link);
          if (canonical === location || canonical.startsWith(location + '/')) {
            requireLink(link);
            relative = link.workspace + relative.slice(link.file.length);
            canonical = key(relative);
            break;
          }
        }
        if (relative.split('/').some(part => part.toLowerCase() === 'node_modules')) return;
        // 已知但未选 Web 子树可以缺失或损坏；不跟随其中链接，不为 API-only 创建 Web 就绪证据。
        for (let ancestor = canonical; ancestor; ancestor = path.posix.dirname(ancestor) === '.' ? '' : path.posix.dirname(ancestor)) {
          const known = files.get(ancestor) ?? directories.get(ancestor);
          if (known && !known.required) return;
        }
        const file = files.get(canonical), parent = directories.get(key(path.posix.dirname(relative) === '.' ? '' : path.posix.dirname(relative)));
        if (file) read(file.file);
        else {
          const record = directories.get(canonical);
          if (!record) throw Error('固定候选出现未登记材料');
          requireDirectory(record);
        }
        if (parent) requireDirectory(parent);
      } catch { fail(); }
    });
    watcher?.on('error', fail);
    requireUnchanged();
    return { requireUnchanged, close };
  } catch (error) { close(); throw error; }
}

module.exports = { captureCandidateIntegrity, captureCandidateRuntimeTools,
  captureCandidatePreparationTools, requireCandidatePreparationTools, readCandidatePreparationTools };
