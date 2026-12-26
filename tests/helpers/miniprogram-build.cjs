'use strict';
// 两端复用正式构建。在本次验证目录内反复构建，保留开发者工具正在使用的 dist。
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { after } = require('node:test');
const { prepareCoreInstall } = require('@rental-os/core-contracts/install');
const { coreDeploymentHostVersions } = require('@rental-os/core-contracts');
const { rentalHostLegacyApiRoutes } = require('@rental-os/rental-api/openapi');
const { readSourceDevelopmentReceipt } = require('../../scripts/rental-platform-baseline.cjs');

module.exports = function isolatedBuild(root) {
  const temp = path.resolve(root, '../../output/.tmp');
  const parent = path.resolve(process.env.AI_OFFLINE_WRITE_ROOT || temp);
  assert.ok(parent === temp || parent.startsWith(temp + path.sep));
  fs.mkdirSync(parent, { recursive: true });
  assert.equal(fs.realpathSync(parent), parent);
  const task = fs.mkdtempSync(path.join(parent, path.basename(root) + '-'));
  const dist = path.join(task, 'build');
  const output = ['--out-dir', dist];
  after(() => {
    assert.equal(fs.realpathSync(task), task);
    fs.rmSync(task, { recursive: true });
    assert.ok(!fs.existsSync(task));
  });
  // 发布模式只接收经过原校验器的标准包和同版锁。这里用同仓开发归档核构建，不上传。
  let selected;
  function packageArgs() {
    if (selected) return selected;
    const { previous: lock, coreArchives } = readSourceDevelopmentReceipt();
    const pin = lock.cores.find(entry => entry.manifest.id === 'rental');
    const host = { ...coreDeploymentHostVersions(lock), node: process.versions.node };
    const installed = prepareCoreInstall(fs.readFileSync(coreArchives.get('rental')), pin.sha256,
      task, host, pin.manifest, rentalHostLegacyApiRoutes());
    const file = path.join(task, 'core.deployment.lock.json');
    fs.writeFileSync(file, JSON.stringify(lock), { flag: 'wx' });
    selected = ['--rental-package', installed.directory, '--rental-lock', file];
    return selected;
  }
  const guard = process.env.AI_OFFLINE_AUDIT
    ? ['--require', path.resolve(__dirname, '../fixtures/ai-native/prisma-offline-preload.cjs')] : [];
  const build = (env, args = []) => spawnSync(process.execPath, [
    ...guard, path.join(root, 'scripts/build.cjs'), ...output, ...args, ...(args.includes('--release') ? packageArgs() : [])
  ], { cwd: root, encoding: 'utf8', env: { ...process.env, TMP: task, TEMP: task, TMPDIR: task,
    AI_OFFLINE_WRITE_ROOT: task, MINIPROGRAM_API_ORIGIN: '', MINIPROGRAM_TENANT_CODE: '',
    MINIPROGRAM_APP_ID: '', MINIPROGRAM_ALLOW_LOCAL_API: '', STAFF_MINIPROGRAM_API_ORIGIN: '',
    STAFF_MINIPROGRAM_APP_ID: '', ...env } });
  return { dist, build };
};
