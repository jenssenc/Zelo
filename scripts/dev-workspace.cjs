'use strict';
/** 同仓 Rental＋CRM 及显式选入的多式联运开发入口。前端读当前源码；API 从当前源码构建并沿原完整包/迁移校验启动。
 * prepare 不连接数据库；start 不迁移、不播种、不重置账号。生成物只归本树，不是发行资产。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const target = path.join(root, 'apps/rental-api/prisma-development');
const receiptFile = path.join(root, 'output/development/workspace.json');
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const slash = file => file.split(path.sep).join('/');
const children = new Set();
const watchers = [];
let closing = false;
const stopping = new WeakSet();

function run(args, extra = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, windowsHide: true,
      stdio: 'inherit', env: { ...process.env, ...extra } });
    children.add(child);
    child.once('error', error => { children.delete(child); reject(error); });
    child.once('exit', code => { children.delete(child); code === 0 ? resolve() : reject(Error(`${args[0]} 退出 ${code}`)); });
  });
}
function ordinary(file) {
  const actual = fs.realpathSync(file);
  const relative = path.relative(root, actual);
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('开发依赖或源码越出当前工作区：' + file);
  return actual;
}
function dependencies() {
  const metadata = json(path.join(root, 'package.json')), lock = json(path.join(root, 'package-lock.json'));
  for (const relative of metadata.workspaces) {
    const p = json(path.join(root, relative, 'package.json'));
    if (lock.packages[relative]?.version !== p.version) throw Error('workspace 与根锁不一致：' + relative);
    const link = ordinary(path.join(root, 'node_modules', p.name));
    if (link.toLowerCase() !== path.join(root, relative).toLowerCase()) throw Error('workspace 链接未指向当前源码：' + p.name);
  }
  for (const name of ['typescript', 'prisma', 'vite']) ordinary(require.resolve(name + '/package.json', { paths: [root] }));
}
function walk(directory, filter = () => true, prefix = '') {
  const files = new Map();
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    const relative = prefix + item.name, absolute = path.join(directory, item.name);
    if (item.isSymbolicLink()) throw Error('开发材料不能经过链接：' + absolute);
    if (!filter(relative, item.isDirectory())) continue;
    if (item.isDirectory()) for (const [name, bytes] of walk(absolute, filter, relative + '/')) files.set(name, bytes);
    else if (item.isFile()) files.set(relative, fs.readFileSync(absolute));
  }
  return files;
}
function write(file, bytes) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(Buffer.from(bytes))) fs.writeFileSync(file, bytes);
}
const encode = value => JSON.stringify(value, null, 2) + '\n';
function generated(file, value) { write(file, encode(value)); }
const offline = { DATABASE_URL: 'mysql://offline:offline@127.0.0.1:1/zelo_build', PRISMA_SKIP_POSTINSTALL_GENERATE: 'true' };

async function ensureClient(mode) {
  const host = mode === 'platform' ? 'platform-api' : 'rental-api';
  const directory = path.join(root, 'apps', host, 'prisma-development-schema');
  const { compose } = require('./prepare-selected-prisma-schema.cjs');
  const expected = compose(mode, path.join(root, 'node_modules'));
  write(path.join(directory, 'schema.prisma'), expected);
  const client = path.join(root, 'apps', host, 'generated/client');
  const { samePrismaSchema } = require('./build-selected-prisma.cjs');
  if (!fs.existsSync(path.join(client, 'index.js')) || !samePrismaSchema(fs.readFileSync(path.join(client, 'schema.prisma'), 'utf8'), expected))
    await run(['node_modules/prisma/build/index.js', 'generate', '--schema', path.join(directory, 'schema.prisma')], offline);
  return path.join(client, 'index.d.ts');
}
/** 只为所选Core编译正式知识SDK；完整公共AI Client声明只驻内存，不选择运行数据或加载C06。 */
function compileMultimodalKnowledgeSdk(deps = path.join(root, 'node_modules')) {
  const { createBuild } = require('./check-rental-package-build.cjs');
  const { generatePrismaDeclarations } = require('./verify-rental-distribution.cjs');
  const { assemblePublicAiPackage, publicAiClientPaths } = require('../packages/ai-native-server/public-package.cjs');
  const build = createBuild(deps, { quiet: true });
  const publicSchema = fs.readFileSync(path.join(root, 'apps/platform-api/prisma/schema.prisma'), 'utf8');
  const client = slash(path.join(root, 'apps/platform-api/generated/client/index.d.ts'));
  generatePrismaDeclarations(build, [['public', publicSchema]]);
  const publicPaths = { '@prisma/client': [client] };
  // 原构建器拒绝旧dist；公共前置和数据出口也从本次源码在内存编译，不读取先前生成物。
  for (const name of ['platform-contracts', 'core-contracts', 'core-host', 'platform-server', 'platform-core-host'])
    build.compile('packages/' + name + '/tsconfig.json', { paths: publicPaths });
  const dataRoot = path.join(root, 'packages/ai-native-data'), dataPrefix = slash(path.join(dataRoot, 'dist-public')) + '/';
  for (const [file, text] of build.compile('packages/ai-native-data/tsconfig.public.json', { paths: publicPaths }).emitted)
    if (file.startsWith(dataPrefix)) build.outputs.set(slash(path.join(dataRoot, 'dist', file.slice(dataPrefix.length))), text);
  const data = build.load(build.exported('@rental-os/ai-native-data/public-data', true));
  const contribution = data.createPublicAiDataContribution(new Map(data.PUBLIC_AI_DATA_FILES.map(asset =>
    [asset.file, fs.readFileSync(path.join(dataRoot, asset.file))])));
  const selectedSchema = data.composePublicAiPrismaSchema(publicSchema, contribution);
  generatePrismaDeclarations(build, [['public', selectedSchema]]);
  const paths = publicAiClientPaths(build.ts, client, selectedSchema, file => build.virtual.get(slash(file)));
  const serverRoot = path.join(root, 'packages/ai-native-server'), prefix = slash(path.join(serverRoot, 'dist-public')) + '/';
  const emitted = new Map([...build.compile('packages/ai-native-server/tsconfig.public.json', { paths }).emitted]
    .filter(([file]) => file.startsWith(prefix)).map(([file, text]) => [file.slice(prefix.length), Buffer.from(text)]));
  const sources = new Map(['package.public.json', 'README.public.md', 'LICENSE'].map(file =>
    [file, fs.readFileSync(path.join(serverRoot, file))]));
  const files = assemblePublicAiPackage('server', sources, emitted, build.ts);
  return { files: new Map([...files].filter(([file]) => file.startsWith('dist/'))), stages: build.stages,
    publicSchemaSha256: hash(publicSchema), schemaSha256: hash(selectedSchema) };
}
const multimodalSelected = json(path.join(root, 'package.json')).workspaces.includes('packages/multimodal-core');
const stages = [
  ['packages/platform-contracts'], ['packages/core-contracts'], ['packages/core-host'],
  ['packages/platform-server'], ['packages/platform-core-host'], ['apps/platform-api'],
  ['packages/rental-core', 'tsconfig.contracts.json'], ['packages/shared'],
  ['packages/shared', 'tsconfig.agent-desktop.json'], ['packages/rental-legacy-ai-data'],
  ['packages/rental-core'], ['packages/rental-core', 'tsconfig.native-clients.json'],
  ['apps/rental-api'], ['packages/crm-core'],
  ...multimodalSelected ? [['packages/platform-client-contracts'], ['packages/ai-native-server', 'tsconfig.public.json'],
    ['packages/multimodal-core']] : [],
  ['apps/crm-api', 'tsconfig.rental-collaboration.json'],
];
async function build() {
  dependencies();
  const publicClient = await ensureClient('platform'), rentalClient = await ensureClient('rental');
  for (const [directory, config = 'tsconfig.json'] of stages) {
    console.log('[源码构建] ' + directory + '/' + config);
    const project = path.join(directory, config);
    if (directory === 'packages/ai-native-server') {
      const sdk = compileMultimodalKnowledgeSdk();
      for (const [file, bytes] of sdk.files) write(path.join(root, directory, file), bytes);
    } else if (directory === 'packages/rental-core' && config === 'tsconfig.json' || directory === 'apps/rental-api' || directory === 'apps/crm-api')
      await run(['scripts/build-selected-prisma.cjs', '--project', project, '--mode', 'rental', '--client', rentalClient], offline);
    else if (['packages/platform-server', 'packages/platform-core-host', 'apps/platform-api'].includes(directory))
      await run(['scripts/build-selected-prisma.cjs', '--project', project, '--mode', 'platform', '--client', publicClient], offline);
    else await run(['node_modules/typescript/bin/tsc', '-p', project], offline);
  }
  // 每次用新进程读取刚编译的正式工厂，避免 Node 模块缓存保留上一版清单。
  await run(['scripts/dev-workspace.cjs', 'materialize'], offline);
  return json(receiptFile);
}
function preparePackages() {
  // 此记录明确是工作目录材料：HEAD 只标基础提交，实际可变源码另记摘要，不冒充固定发行。
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).trim();
  const source = { repository: 'https://github.com/JinPen-G/Zelo', commit };
  const api = require('../packages/core-contracts/dist/index.js');
  const { renderCoreGuide } = api;
  const { corePackageFiles, readCorePackageFiles } = require('../packages/core-contracts/dist/package.js');
  const { packCoreDirectory } = require('../packages/core-contracts/dist/install.js');
  const { CORE_ARCHIVE_LIMITS } = require('../packages/core-contracts/dist/archive.js');
  const { createPublicPlatformDataPlan } = require('../apps/platform-api/dist/platform-data.js');
  const { createRentalManifest } = require('../packages/rental-core/dist/manifest.js');
  const { createCrmManifest } = require('../packages/crm-core/dist/manifest.js');
  const { createCrmOpenApi } = require('../packages/crm-core/dist/openapi.js');
  const { rentalHostReleaseOpenApi, rentalHostLegacyApiRoutes } = require('../apps/rental-api/dist/openapi.js');
  const { createRentalDeploymentFiles } = require('../apps/rental-api/dist/prepare-deployment.js');
  const guide = fs.readFileSync(path.join(root, 'packages/core-contracts/README.md'), 'utf8');
  const rentalRoot = path.join(root, 'packages/rental-core'), crmRoot = path.join(root, 'packages/crm-core');
  for (const file of ['dist/http-openapi.json', 'dist/http-openapi-portable.json'])
    generated(path.join(rentalRoot, file), rentalHostReleaseOpenApi(file));
  const files = walk(rentalRoot, relative => /^(?:dist\/|dist-clients\/|src\/|admin\/|clients\/|prisma\/|(?:dist|dist-clients|src|admin|clients|prisma)$|package\.json$|README\.md$|LICENSE$)/u.test(relative));
  const rental = createRentalManifest({ source, assets: [...files.keys()].filter(name => !['README.md', 'LICENSE'].includes(name)),
    contributions: { openapi: 'dist/http-openapi-portable.json' } });
  const crm = createCrmManifest(source);
  const multimodalRoot = path.join(root, 'packages/multimodal-core');
  const multimodal = multimodalSelected ? require('../packages/multimodal-core/dist/manifest.js').createMultimodalManifest(source) : undefined;
  const additional = [{ directory: crmRoot, manifest: crm, openapi: createCrmOpenApi() },
    ...multimodal ? [{ directory: multimodalRoot, manifest: multimodal,
      openapi: require('../packages/multimodal-core/dist/openapi.js').createMultimodalOpenApi() }] : []];
  // OpenAPI 保留完整语义，紧凑编码避免缩进空白挤占标准包的原归档上限。
  for (const item of additional) write(path.join(item.directory, 'openapi.json'), JSON.stringify(item.openapi) + '\n');
  for (const [directory, manifest] of [[rentalRoot, rental], ...additional.map(item => [item.directory, item.manifest])]) {
    generated(path.join(directory, 'core.manifest.json'), manifest);
    write(path.join(directory, 'CORE_GUIDE.md'), renderCoreGuide(manifest, guide, source));
    // Every declared file is still required by the normal package reader.
    for (const file of corePackageFiles(manifest)) if (!fs.existsSync(path.join(directory, file)) && file !== 'openapi.json')
      throw Error('同仓构建缺少正式包文件：' + file);
  }
  const publicPlan = createPublicPlatformDataPlan();
  const versions = { platform: json(path.join(root, 'package.json')).version, contract: api.CORE_CONTRACT_VERSION,
    node: process.versions.node, capabilities: {} };
  const packedRental = packCoreDirectory(rentalRoot, versions, rentalHostLegacyApiRoutes());
  const packedAdditional = additional.map(item => ({ ...item, packed: packCoreDirectory(item.directory, versions) }));
  const read = directory => readCorePackageFiles(directory, CORE_ARCHIVE_LIMITS.fileBytes, CORE_ARCHIVE_LIMITS.totalBytes);
  const platformInputs = walk(path.join(root, 'apps/platform-api/prisma'));
  const platformDigest = hash([...platformInputs].sort(([a], [b]) => a.localeCompare(b)).map(([name, bytes]) => name + '\0' + hash(bytes)).join('\n'));
  const release = { versions, source, sha256: platformDigest, data: publicPlan.data };
  const prepared = createRentalDeploymentFiles({ release, pin: { manifest: rental, sha256: packedRental.sha256 },
    coreFiles: read(rentalRoot), publicSchema: fs.readFileSync(path.join(root, 'apps/platform-api/prisma/schema.prisma'), 'utf8'),
    publicMigrations: publicPlan.migrationNames.map((name, index) => ({ name,
      sql: fs.readFileSync(path.join(root, 'apps/platform-api', publicPlan.data.migrations[index].file)) })),
    additionalCores: packedAdditional.map(item => ({ pin: { manifest: item.manifest, sha256: item.packed.sha256 }, files: read(item.directory) })) });
  if (fs.existsSync(path.join(target, 'migrations'))) {
    for (const name of walk(path.join(target, 'migrations')).keys())
      if (!prepared.files.has('migrations/' + name)) throw Error('开发迁移目录含当前计划以外材料，拒绝继续：' + name);
  }
  for (const [name, bytes] of prepared.files) {
    const file = path.join(target, name);
    if (name.endsWith('/migration.sql') && fs.existsSync(file) && !fs.readFileSync(file).equals(Buffer.from(bytes)))
      throw Error('已准备的迁移原文变化，拒绝覆盖：' + name);
    write(file, bytes);
  }
  const sourceFiles = new Map();
  for (const directory of json(path.join(root, 'package.json')).workspaces) {
    for (const [name, bytes] of walk(path.join(root, directory), name =>
      !/(^|\/)(?:node_modules|dist[^/]*|generated|output|prisma-development[^/]*|\.git)(\/|$)/.test(name)
      && !/(^|\/)(?:core\.manifest\.json|CORE_GUIDE\.md|openapi\.json|\.env[^/]*|tsconfig\.tsbuildinfo)$/.test(name)))
      sourceFiles.set(directory + '/' + name, hash(bytes));
  }
  for (const file of ['package.json', 'package-lock.json', 'tsconfig.base.json', 'config/workspace-source.cjs', 'scripts/dev-workspace.cjs'])
    sourceFiles.set(file, hash(fs.readFileSync(path.join(root, file))));
  const sourceSha256 = hash([...sourceFiles].sort(([a], [b]) => a.localeCompare(b)).map(([file, sha]) => file + '\0' + sha).join('\n'));
  const receipt = { format: 'zelo-source-development-1', sourceRoot: root, baseCommit: commit, release: false, sourceSha256,
    lock: path.join(target, 'core.deployment.lock.json'), cores: [rental, ...additional.map(item => item.manifest)].map(m => ({ id: m.id, version: m.version,
      dataVersion: m.data.version, migrations: m.data.migrations.length })),
    platform: versions.platform, generatedAt: new Date().toISOString(),
    packageSha256: { rental: packedRental.sha256, ...Object.fromEntries(packedAdditional.map(item => [item.manifest.id, item.packed.sha256])) } };
  generated(receiptFile, receipt);
  console.log(JSON.stringify(receipt));
  return receipt;
}
function settings() {
  const { loadProjectEnvironment } = require('../config/environment.cjs');
  const env = loadProjectEnvironment({ appDirectory: root, mode: 'development' });
  let database;
  try { database = new URL(env.DATABASE_URL ?? ''); } catch { throw Error('请在根 .env.development.local 配置本机 DATABASE_URL。'); }
  if (database.protocol !== 'mysql:' || !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname))
    throw Error('同仓开发只连接显式配置的本机 MySQL。');
  const port = (value, fallback) => { const n = Number(value ?? fallback); if (!Number.isInteger(n) || n < 1 || n > 65535) throw Error('开发端口无效'); return n; };
  const apiPort = port(env.API_PORT, 3000), adminPort = port(env.REACT_ADMIN_PORT, 5175);
  return { ...env, NODE_ENV: 'development', CORE_DEPLOYMENT_LOCK: path.join(target, 'core.deployment.lock.json'),
    RENTAL_DEPLOYMENT_LOCK: path.join(target, 'core.deployment.lock.json'), RENTAL_AI_MODE: 'disabled',
    API_HOST: '127.0.0.1', API_PORT: String(apiPort), REACT_ADMIN_PORT: String(adminPort), PORT: String(apiPort),
    API_PROXY_TARGET: `http://127.0.0.1:${apiPort}`, CORS_ALLOWED_ORIGINS: `http://127.0.0.1:${adminPort},http://localhost:${adminPort}`,
    FEDERATION_PUBLIC_ORIGIN: env.FEDERATION_PUBLIC_ORIGIN || `http://127.0.0.1:${adminPort}`,
    CRM_PROCESS_ENV: '1', ZELO_SOURCE_DEVELOPMENT: '1' };
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  stopping.add(child);
  const exited = new Promise(resolve => child.once('exit', resolve));
  child.kill('SIGTERM');
  const timer = setTimeout(() => child.kill('SIGKILL'), 5000);
  try { await exited; } finally { clearTimeout(timer); }
}
async function shutdown(code) {
  if (closing) return;
  closing = true;
  watchers.forEach(w => w.watcher.close());
  await Promise.all([...children].map(stop));
  process.exit(code);
}
function launch(args, env) {
  const child = spawn(process.execPath, args, { cwd: root, env: { ...process.env, ...env }, windowsHide: true, stdio: 'inherit' });
  children.add(child);
  child.once('error', () => { children.delete(child); console.error('开发子进程无法启动：' + args[0]); void shutdown(1); });
  child.once('exit', code => {
    children.delete(child);
    if (!closing && !stopping.has(child)) { console.error('开发子进程已退出：' + args[0] + ' (' + code + ')'); void shutdown(1); }
  });
  return child;
}
async function develop(command) {
  const env = settings();
  if (command !== 'admin') await build(); else dependencies();
  if (!fs.existsSync(receiptFile)) throw Error('先执行 npm run dev:prepare，准备同仓 Client 和完整包。');
  let apiProcess, webProcess;
  const startWeb = () => launch(['node_modules/vite/bin/vite.js', 'apps/crm-admin', '--config', 'apps/crm-admin/vite.config.ts',
    '--configLoader', 'runner', '--mode', 'monorepo', '--host', '127.0.0.1', '--port', env.REACT_ADMIN_PORT, '--strictPort'], env);
  if (command !== 'admin') {
    const inputs = [...new Set(stages.map(([directory]) => directory))].flatMap(directory => [
      path.join(directory, 'src'), path.join(directory, 'package.json'),
      ...fs.readdirSync(path.join(root, directory)).filter(name => /^tsconfig.*\.json$/.test(name)).map(name => path.join(directory, name))]);
    inputs.push('packages/crm-core/migrations', 'packages/rental-core/prisma', 'apps/platform-api/prisma',
      ...multimodalSelected ? ['packages/multimodal-core/migrations', 'packages/ai-native-data/src',
        'packages/ai-native-data/package.json', 'packages/ai-native-data/tsconfig.public.json',
        'packages/ai-native-data/prisma-public', 'packages/ai-native-server/package.public.json'] : []);
    const signature = () => hash(inputs.map(input => {
      const source = path.join(root, input);
      if (!fs.existsSync(source)) return input + '\0missing';
      const files = fs.statSync(source).isDirectory() ? walk(source) : new Map([['', fs.readFileSync(source)]]);
      return input + '\0' + hash([...files].sort(([a], [b]) => a.localeCompare(b))
        .map(([name, bytes]) => name + '\0' + hash(bytes)).join('\n'));
    }).join('\n'));
    let attemptedInput = signature();
    let timer, pending = false, busy = false;
    apiProcess = launch(['apps/crm-api/dist-collaboration/rental-collaboration-main.js'], env);
    async function rebuild() {
      if (closing) return;
      if (busy) { pending = true; return; }
      let input;
      try { input = signature(); }
      catch (error) { console.error('无法核定开发源码：' + error.message); return; }
      // 同一次保存可收到多批文件事件；只有输入字节变动才停服重建。
      // 失败输入也只构建一次；重复文件事件不能形成失败重建循环。
      if (input === attemptedInput) return;
      attemptedInput = input;
      busy = true;
      await stop(apiProcess);
      await stop(webProcess);
      try { await build();
        // 编译过程中确有后继修改，继续构建后继，不启动混合产物。
        if (signature() !== input) { pending = true; return; }
        if (!closing) {
        apiProcess = launch(['apps/crm-api/dist-collaboration/rental-collaboration-main.js'], env);
        if (command !== 'api') webProcess = startWeb();
      } }
      catch (error) { console.error('API 保持停止，修正源码后自动重试：' + error.message); }
      finally { busy = false; if (pending) { pending = false; void rebuild(); } }
    }
    for (const input of inputs) {
      const source = path.join(root, input);
      if (!fs.existsSync(source) || watchers.some(w => w.source === source)) continue;
      const watcher = fs.watch(source, { recursive: fs.statSync(source).isDirectory() }, () => { clearTimeout(timer); timer = setTimeout(() => void rebuild(), 500); });
      watchers.push({ source, watcher });
    }
  }
  if (command !== 'api') webProcess = startWeb();
  console.log(`当前源码：${root}\n后台：http://127.0.0.1:${env.REACT_ADMIN_PORT}（Vite 源码 HMR）\nAPI：http://127.0.0.1:${env.API_PORT}（源码构建/监听）`);
}
async function main() {
  const command = process.argv[2] ?? 'start';
  if (command === 'prepare') await build();
  else if (command === 'materialize') preparePackages();
  else if (command === 'check') { dependencies(); console.log('同仓 workspace 与实际依赖链接通过'); }
  else if (['start', 'admin', 'api'].includes(command)) await develop(command);
  else if (['migration-status', 'migrate'].includes(command)) {
    const env = settings();
    if (!fs.existsSync(receiptFile)) throw Error('先执行 dev:prepare，迁移不会自动准备或重置数据库。');
    await run(['node_modules/prisma/build/index.js', 'migrate', command === 'migrate' ? 'deploy' : 'status',
      '--schema', path.join(target, 'schema.prisma')], env);
  } else throw Error('用法：dev-workspace.cjs prepare|check|start|admin|api|migration-status|migrate');
}
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => void shutdown(0));
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { dependencies, preparePackages, compileMultimodalKnowledgeSdk };
