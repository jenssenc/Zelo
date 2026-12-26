'use strict';
/** 同仓开发镜像只用于一次性构建核验。复用独立宿主的依赖闭包、Dockerfile 和字节复验，
 * 不产生正式发行证明，不推镜像、不连接业务库，也不向镜像传递用户环境或本机依赖。 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { readOrdinary, readTree, checkRuntimeClosure, createRuntimeVerifier, rentalWorkspaceDockerfile } = require('../../scripts/package-rental-host.cjs');
const { selectWorkspaces, projectHostLock } = require('../../scripts/rental-host-lock.cjs');
const root = path.resolve(__dirname, '../..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value) + '\n');

function inputs({ files: deployment, coreFiles, lock }) {
  const npm = JSON.parse(readOrdinary(path.join(root, 'package-lock.json')));
  const metadata = dir => JSON.parse(readOrdinary(path.join(root, dir, 'package.json')));
  const selected = selectWorkspaces(npm, metadata, 'disabled');
  // 本仓的 API 以不同包名引用公共数据的本地开发依赖。只保留锁定清单，不装配 AI 服务。
  const data = 'packages/ai-native-data';
  assert.equal(npm.packages['node_modules/@rental-os/public-ai-data'].resolved, data);
  assert.equal(metadata(data).version, npm.packages[data].version);
  selected.set(data, metadata(data));
  const files = new Map([['LICENSE', readOrdinary(path.join(root, 'LICENSE'))]]);
  for (const [dir, pkg] of selected) {
    if (dir === 'packages/rental-core') {
      assert.deepEqual(JSON.parse(coreFiles.get('package.json')), pkg);
      for (const [name, bytes] of coreFiles) files.set(dir + '/' + name, bytes);
    } else {
      files.set(dir + '/package.json', json(pkg));
      if (dir === data) continue;
      const dist = readTree(path.join(root, dir, 'dist'), name => /[.](js|cjs|json|d[.]ts)$/.test(name));
      for (const [name, bytes] of dist) files.set(dir + '/dist/' + name, bytes);
    }
  }
  const platform = 'apps/platform-api/prisma/schema.prisma';
  files.set(platform, readOrdinary(path.join(root, platform)));
  for (const [name, bytes] of deployment) files.set('apps/rental-api/prisma-deployment/' + name, bytes);
  const runtime = checkRuntimeClosure(files, selected, npm, 'apps/rental-api/dist/main.js', require('typescript'));
  const projected = projectHostLock(npm, selected, 'disabled', runtime.runtimePeers);
  files.set('package.json', json(projected.root));
  files.set('package-lock.json', json(projected.lock));
  files.set('verify-runtime.cjs', Buffer.from(createRuntimeVerifier('workspace.context.json')));
  const clients = ['platform', 'rental'].map(mode => ({ mode, directory: 'apps/' + mode + '-api/generated/client',
    schemaSha256: hash(files.get(mode === 'platform' ? platform : 'apps/rental-api/prisma-deployment/schema.prisma')) }));
  files.set('workspace.context.json', json({ release: false, commit: lock.platform.source.commit, aiMode: 'disabled',
    prismaVersion: npm.packages['node_modules/prisma'].version, clients, runtime,
    files: [...files].map(([file, bytes]) => ({ file, sha256: hash(bytes) })) }));
  return files;
}

module.exports = async function verifyImages(task, material, build) {
  const files = inputs(material);
  const api = path.join(task, 'api'), web = path.join(task, 'rental-admin');
  const revision = material.lock.platform.source.commit;
  const deployment = hash(material.files.get('core.deployment.lock.json'));
  const webEntry = hash(readOrdinary(path.join(web, 'index.html')));
  console.log(JSON.stringify({ revision, deployment, webEntry, apiFiles: files.size, release: false }));
  const dockerfile = rentalWorkspaceDockerfile();
  assert.ok(dockerfile.includes('apps/rental-api/dist/main.js'));
  if (!build) return;
  assert.equal(process.env.GITHUB_SHA, revision);
  assert.equal(process.versions.node, material.lock.platform.versions.node);
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), revision);
  fs.mkdirSync(api);
  files.set('Dockerfile', Buffer.from(dockerfile));
  for (const [name, bytes] of files) {
    const dest = path.resolve(api, name);
    assert.ok(dest.startsWith(api + path.sep));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, bytes, { flag: 'wx' });
  }
  const prefix = 'skylark-ci-' + randomUUID(), built = [], images = {};
  const config = path.join(root, 'scripts/ops/deployment');
  const docker = (...args) => execFileSync('docker', args, { cwd: task, encoding: 'utf8', timeout: 480000,
    stdio: ['ignore', args[0] === 'build' ? 'inherit' : 'pipe', 'inherit'] });
  try {
    for (const [kind, directory, flags] of [['api', api, []], ['web', web, ['--file', path.join(config, 'Dockerfile.rental-web'),
      '--build-context', 'release_config=' + config]]]) {
      const tag = prefix + ':' + kind;
      docker('build', ...flags, '--label', 'org.opencontainers.image.revision=' + revision,
        '--label', 'skylark.ci.lock=' + deployment, '--tag', tag, directory);
      built.push(tag);
      const [image] = JSON.parse(docker('image', 'inspect', tag));
      images[kind] = image.Id;
      assert.equal(image.Config.Labels['org.opencontainers.image.revision'], revision);
      assert.equal(image.Config.Labels['skylark.ci.lock'], deployment);
      if (kind === 'api') {
        const node = docker('run', '--rm', '--network', 'none', '--entrypoint', 'node', image.Id, '-p', 'process.versions.node').trim();
        assert.equal(node, material.lock.platform.versions.node);
      }
      const file = kind === 'web' ? '/usr/share/nginx/html/index.html' : '/app/apps/rental-api/prisma-deployment/core.deployment.lock.json';
      const digest = docker('run', '--rm', '--network', 'none', '--entrypoint', 'sha256sum', image.Id, file).split(' ')[0];
      assert.equal(digest, kind === 'web' ? webEntry : deployment);
      console.log(JSON.stringify({ kind, revision, deployment, image: image.Id, digest, release: false }));
    }
    let verified = false;
    await require('./pg17-workspace-restore.cjs')(({ pg, target, password, lock }) => {
      assert.equal(hash(lock), deployment);
      assert.equal(target, 'rcp_rental_restore');
      verifyRestoredPair({ task, prefix, docker, images, pg, target, password, webEntry });
      verified = true;
    });
    assert.ok(verified, '独立 Rental 恢复库必须由本次镜像实际启动');
  } finally {
    if (built.length) docker('image', 'rm', ...built);
  }
};

// 仅挂载本任务的 PG 套接字和两份用例。使用镜像原 CMD、默认用户和内网 DNS，不开放端口。
function verifyRestoredPair({ task, prefix, docker, images, pg, target, password, webEntry }) {
  const socket = '.s.PGSQL.' + pg.port, source = path.join(pg.dir, socket);
  assert.ok(fs.lstatSync(source).isSocket());
  const database = new URL(pg.url(target));
  assert.equal(database.pathname, '/rcp_rental_restore');
  assert.equal(database.searchParams.get('host'), pg.dir);
  database.searchParams.set('host', '/tmp');
  const tls = path.join(task, 'tls');
  fs.mkdirSync(tls, { mode: 0o700 });
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=web',
    '-addext', 'subjectAltName=DNS:web', '-keyout', 'private.key', '-out', 'fullchain.pem'], { cwd: tls, stdio: 'ignore' });
  const env = { DATABASE_URL: database.href, AUTH_TOKEN_SECRET: randomBytes(32).toString('hex'),
    INTEGRATION_ENCRYPTION_KEY: randomBytes(32).toString('hex'), DATABASE_CONNECT_ON_START: 'true',
    RENTAL_DUE_JOBS_DISABLED: 'true', FILE_UPLOAD_CLEANUP_DISABLED: 'true', API_HOST: '0.0.0.0' };
  const mount = (src, dst) => ['--mount', 'type=bind,readonly,src=' + src + ',dst=' + dst];
  const containers = [];
  const network = docker('network', 'create', '--internal', prefix).trim();
  try {
    for (const kind of ['api', 'web']) {
      const options = kind === 'web' ? mount(tls, '/etc/nativark/tls') : [
        ...mount(source, '/tmp/' + socket), ...Object.keys(env).flatMap(key => ['--env', key]),
        ...['rental-image-readback.cjs', 'rental-in-flight.cjs'].flatMap(name =>
          mount(path.join(root, 'tests/fixtures', name), '/app/tests/fixtures/' + name))];
      const id = execFileSync('docker', ['create', '--network', prefix, '--network-alias', kind, ...options, images[kind]],
        { cwd: task, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 30000 }).trim();
      containers.push(id);
      docker('start', id);
    }
    // 首登口令只走 stdin。只输出固定步骤和摘要，禁止转储登录响应或容器环境。
    execFileSync('docker', ['exec', '-i', containers[0], 'node', '/app/tests/fixtures/rental-image-readback.cjs'], {
      input: json({ password, webEntry, ca: fs.readFileSync(path.join(tls, 'fullchain.pem'), 'utf8') }),
      timeout: 150000, stdio: ['pipe', 'inherit', 'inherit'] });
    for (const id of containers) assert.equal(docker('inspect', '--format', '{{.State.Running}}', id).trim(), 'true');
  } finally {
    try { if (containers.length) docker('rm', '--force', '--volumes', ...containers); }
    finally { docker('network', 'rm', network); }
  }
}
