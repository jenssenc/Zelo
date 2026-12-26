'use strict';
/** 同仓五个实际入口和显式选用的本地镜像验证。没有外部业务渠道、生产配置或上传资格。 */
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const root = path.resolve(__dirname, '..');
const temporary = path.join(root, 'output/.tmp');

test('同次 Rental 归档可装配独立后台，官网、企业门户和两个原生入口可离线构建', async () => {
  fs.mkdirSync(temporary, { recursive: true });
  assert.equal(fs.realpathSync(temporary), temporary);
  const task = fs.mkdtempSync(path.join(temporary, 'rental-clients-'));
  try {
    const material = require('./helpers/rental-workspace-deployment.cjs')();
    const { files, lock } = material;
    const lockBytes = files.get('core.deployment.lock.json');
    const lockPath = path.join(task, 'core.deployment.lock.json');
    fs.writeFileSync(lockPath, lockBytes, { flag: 'wx' });
    const audit = path.join(task, 'audit.log');
    const env = { PATH: process.env.PATH, HOME: task, TEMP: task, TMP: task, TMPDIR: task, XDG_CACHE_HOME: task,
      DATABASE_URL: 'postgresql://offline:offline@127.0.0.1:1/rental_os_offline?schema=public',
      AI_OFFLINE_AUDIT: audit, AI_OFFLINE_WRITE_ROOT: task };
    const run = (cwd, args, extra = {}) => execFileSync(process.execPath, args, {
      cwd, env: { ...env, ...extra }, stdio: 'inherit', timeout: 300000 });
    const guard = ['--require', path.join(root, 'tests/fixtures/ai-native/prisma-offline-preload.cjs')];
    for (const app of ['miniprogram', 'staff-miniprogram']) {
      const out = path.join(task, app);
      run(root, [...guard, 'apps/' + app + '/scripts/build.cjs', '--out-dir', out]);
      assert.ok(fs.statSync(path.join(out, 'app.js')).size);
      const { pages } = JSON.parse(fs.readFileSync(path.join(out, 'app.json')));
      assert.ok(pages.length);
      for (const page of pages) assert.ok(fs.statSync(path.join(out, page + '.js')).size);
    }
    for (const app of ['tenant-website', 'enterprise-portal', 'rental-admin']) {
      const cwd = path.join(root, 'apps', app), out = path.join(task, app);
      run(cwd, [require.resolve('typescript/bin/tsc'), '-p', 'tsconfig.json', '--noEmit']);
      const mode = app === 'enterprise-portal' ? 'offline' : 'ai-offline';
      const loader = app === 'tenant-website' ? [] : ['--configLoader', 'runner'];
      run(cwd, [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', ...loader, '--mode', mode,
        '--outDir', out, '--logLevel', 'warn'], app === 'rental-admin' ? { CORE_DEPLOYMENT_LOCK: lockPath } : {});
      assert.ok(fs.statSync(path.join(out, 'index.html')).size);
      if (app === 'enterprise-portal') assert.ok(fs.statSync(path.join(out, 'brand/skylark-icon.svg')).size);
      const bytes = fs.readdirSync(path.join(out, 'assets')).filter(file => file.endsWith('.js'))
        .map(file => fs.statSync(path.join(out, 'assets', file)).size);
      assert.ok(bytes.length);
      console.log(JSON.stringify({ app, largestJsBytes: Math.max(...bytes) }));
    }
    assert.equal(fs.existsSync(audit), false);
    assert.ok(lockBytes.equals(fs.readFileSync(lockPath)));
    await require('./helpers/rental-workspace-images.cjs')(task, material, process.env.RENTAL_WORKSPACE_VERIFY_IMAGES === '1');
    console.log(JSON.stringify({ baseCommit: lock.platform.source.commit, rental: lock.cores[0].sha256,
      deployment: createHash('sha256').update(lockBytes).digest('hex'), release: false }));
  } finally {
    fs.rmSync(task, { recursive: true, force: true });
    assert.equal(fs.existsSync(task), false);
  }
});
