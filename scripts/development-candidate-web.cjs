'use strict';
/** 固定候选的 Vite 生产启动接点。沿原配置与 runner 加载，报告本进程实际监听的同锁回执。
 * 只由原开发监督器在完整预检后调用；不探测已有服务、不修改候选，不证明业务或模型就绪。 */
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { createHash } = require('node:crypto');
const { createRequire } = require('node:module');
const pack = require('./package-rental-host.cjs');
const { candidateProfile } = require('./dev-workspace-ai.cjs');
const { lockFile, previousFile, contextFile } = require('./rental-host-activation.cjs');
const { requireActivationDependencyLock } = require('./rental-host-lock.cjs');
const root = path.resolve(__dirname, '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const samePath = (left, right) => typeof left === 'string' && path.isAbsolute(left) && path.relative(right, left) === '';
const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'];

async function startCandidateWeb(directory, value, environment = process.env) {
  const port = Number(value), lockSha256 = environment.ZELO_DEV_WEB_LOCK_SHA256,
    contextSha256 = environment.ZELO_DEV_WEB_CONTEXT_SHA256;
  if (!samePath(directory, path.resolve(directory ?? '')) || !Number.isInteger(port) || port < 1 || port > 65535
    || ![lockSha256, contextSha256].every(digest => /^[a-f0-9]{64}$/u.test(digest ?? ''))
    || !process.send || !process.connected) throw Error('固定候选 Web 须由已预检的监督器通过同锁通道启动');
  pack.ordinaryDirectories(directory);
  const contextBytes = pack.readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024);
  const context = JSON.parse(contextBytes), profile = candidateProfile(directory);
  if (hash(contextBytes) !== contextSha256 || context?.format !== 'rental-host-context-1' || context.host !== 'rental'
    || context.deploymentLockSha256 !== lockSha256 || context.profile !== profile.id
    || !['enabled', 'disabled'].includes(context.aiMode) || !Array.isArray(context.files)
    || !samePath(environment.RENTAL_DEPLOYMENT_LOCK, path.join(directory, lockFile)))
    throw Error('固定候选 Web 的原锁、上下文或宿主选择不同');
  const webLockFile = context.aiMode === 'enabled' ? previousFile : lockFile;
  const webLockBytes = pack.readOrdinary(path.join(directory, webLockFile), 8 * 1024 * 1024);
  if (!samePath(environment.CORE_DEPLOYMENT_LOCK, path.join(directory, webLockFile))
    || !context.files.some(item => item.file === webLockFile && item.sha256 === hash(webLockBytes)))
    throw Error('固定候选 Web 的完整 Core 选择没有绑定同次上下文');
  const apiPort = Number(environment.API_PORT), apiTarget = `http://127.0.0.1:${apiPort}`;
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535 || apiPort === port
    || environment.REACT_ADMIN_PORT !== String(port) || environment.VITE_API_BASE_URL !== '/api'
    || environment.API_PROXY_TARGET !== apiTarget) throw Error('固定候选 Web 缺少与本次 API 配对的同源代理配置');
  const requireMaterials = () => {
    if (!contextBytes.equals(pack.readOrdinary(path.join(directory, contextFile), 8 * 1024 * 1024))
      || hash(pack.readOrdinary(path.join(directory, lockFile), 8 * 1024 * 1024)) !== lockSha256
      || !webLockBytes.equals(pack.readOrdinary(path.join(directory, webLockFile), 8 * 1024 * 1024)))
      throw Error('固定候选 Web 启动期间同锁材料变化');
  };
  requireMaterials();
  const npmBytes = pack.readOrdinary(path.join(directory, 'package-lock.json'), 16 * 1024 * 1024), npmLock = JSON.parse(npmBytes);
  if (hash(npmBytes) !== context.originalNpmLockSha256) throw Error('固定候选 Web 的 npm 锁与同次构建不同');
  requireActivationDependencyLock(npmLock, JSON.parse(pack.readOrdinary(path.join(root, 'package-lock.json'), 16 * 1024 * 1024)));
  const tool = createRequire(path.join(root, 'package.json')), vitePackage = path.join(root, 'node_modules/vite');
  const metadata = JSON.parse(pack.readOrdinary(path.join(vitePackage, 'package.json'), 1024 * 1024));
  const entry = tool.resolve('vite');
  if (metadata.name !== 'vite' || metadata.version !== npmLock.packages['node_modules/vite']?.version
    || !samePath(entry, path.join(vitePackage, 'dist/node/index.js')))
    throw Error('固定候选 Web 须使用原锁的同一 Vite 正式入口');

  const send = process.send.bind(process);
  const message = fields => new Promise((resolve, reject) => send({ ...fields, lockSha256, contextSha256, port }, error => {
    if (error) reject(Error('固定候选 Web 的同锁回执未发送')); else resolve();
  }));
  let server, failed = false, stopping = false, closing, finishStartup, phase = 'configuration';
  const startupFinished = new Promise(resolve => { finishStartup = resolve; });
  const assertStarting = () => {
    if (stopping || !process.connected) throw Error('固定候选 Web 启动已停止或监督器已失联');
    requireMaterials();
  };
  const detach = () => {
    process.off('message', requested);
    process.off('disconnect', stopped);
    for (const signal of signals) process.off(signal, stopped);
  };
  const close = () => closing ??= (async () => {
    stopping = true;
    // 创建/监听先退出同一启动围栏，避免 close 返回后迟到初始化再绑定端口。
    await startupFinished;
    let cleanup = 'complete';
    try {
      if (server) {
        await server.close();
        if (server.httpServer?.listening) throw Error('固定候选 Web 关闭后仍在监听');
      }
    } catch { cleanup = 'incomplete'; }
    if (process.connected) {
      try { await message({ type: 'zelo-candidate-web-stopped', cleanup }); } catch { cleanup = 'incomplete'; }
    } else cleanup = 'incomplete';
    if (cleanup !== 'complete') process.stderr.write(JSON.stringify({ type: 'zelo-candidate-web-cleanup-failed', cleanup }) + '\n');
    detach();
    process.exitCode = failed || cleanup !== 'complete' ? 1 : 0;
    if (process.connected) process.disconnect();
  })();
  function requested(value) {
    if (value?.type !== 'zelo-candidate-web-stop') return;
    if (value.lockSha256 !== lockSha256 || value.contextSha256 !== contextSha256 || value.port !== port) {
      process.stderr.write(JSON.stringify({ type: 'zelo-candidate-web-stop-rejected', reason: 'identity_mismatch' }) + '\n');
      return;
    }
    void close();
  }
  function stopped() { void close(); }
  process.on('message', requested);
  process.once('disconnect', stopped);
  for (const signal of signals) process.once(signal, stopped);
  try {
    assertStarting();
    await message({ type: 'zelo-candidate-web-control', shutdown: 'graceful-v1' });
    assertStarting();
    phase = 'creation';
    const { createServer } = await import(pathToFileURL(entry).href);
    assertStarting();
    const webRoot = path.join(directory, profile.web), configFile = path.join(webRoot, 'vite.config.ts');
    server = await createServer({ root: webRoot, configFile, configLoader: 'runner', mode: profile.webMode,
      server: { host: '127.0.0.1', port, strictPort: true, open: false } });
    assertStarting();
    const requireConfiguration = () => {
      const proxy = server.config.server.proxy?.['/api'];
      if (!samePath(server.config.root, webRoot) || !samePath(server.config.configFile, configFile)
        || server.config.mode !== profile.webMode || server.config.server.https || server.config.server.middlewareMode
        || (typeof proxy === 'string' ? proxy : proxy?.target) !== apiTarget)
        throw Error('Vite 实际配置与本次固定 Web 入口或 API 代理不同');
    };
    requireConfiguration();
    if (!server.httpServer) throw Error('固定候选 Web 未提供原 Vite HTTP 监听器');
    const listenerFailed = reason => {
      failed = true;
      process.exitCode = 1;
      process.stderr.write(JSON.stringify({ type: 'zelo-candidate-web-listener-failed', reason }) + '\n');
      if (process.connected) void message({ type: 'zelo-candidate-web-listener-failed', reason }).catch(() => {
        // 最终关闭仍由原通道和进程退出确认；失应答不补成功，也不重启服务。
      });
      void close();
    };
    // 监听回执不是永久就绪证明。原服务器意外关闭时，即使其它 Vite 资源仍存活，
    // 也须沿同一通道结束本次配对；正常 close 已先设置 stopping。
    server.httpServer.once('error', () => listenerFailed('server_error'));
    server.httpServer.once('close', () => { if (!stopping) listenerFailed('server_closed'); });
    phase = 'listen';
    await server.listen();
    assertStarting();
    requireConfiguration();
    const address = server.httpServer.address();
    if (!server.httpServer.listening || !address || typeof address === 'string' || address.port !== port || address.address !== '127.0.0.1')
      throw Error('固定候选 Web 的实际监听地址与本次所选端口不同');
    phase = 'receipt';
    await message({ type: 'zelo-candidate-web-listening', shutdown: 'graceful-v1' });
    assertStarting();
    server.printUrls();
  } catch (error) {
    failed = true;
    process.stderr.write(JSON.stringify({ type: 'zelo-candidate-web-startup-failed', phase }) + '\n');
    finishStartup();
    await close();
    throw error;
  } finally { finishStartup(); }
}

module.exports = { startCandidateWeb };
if (require.main === module) {
  const [directory, port, ...extra] = process.argv.slice(2);
  (extra.length ? Promise.reject(Error('固定候选 Web 启动参数无效')) : startCandidateWeb(directory, port)).catch(() => {
    console.error('固定候选 Web 未能完成本次同锁启动；请核原入口、代理、端口与材料。');
    process.exitCode = 1;
  });
}
