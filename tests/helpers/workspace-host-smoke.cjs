'use strict';
/** 仅用于独占测试库。按同一入口核登录、首次改密、登记和迁移原件。 */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { createHash } = require('node:crypto'), { setTimeout: delay } = require('node:timers/promises');
const { PrismaClient } = require('../../apps/rental-api/generated/client');
module.exports = async function verifyWorkspaceHost({ pid, port, password, database: url, rentalDirectory }) {
  assert.ok(Number.isInteger(pid) && pid > 0);
  const origin = 'http://127.0.0.1:' + port;
  const started = Date.now();
  async function request(route, method = 'GET', value, token, status = 200) {
    const response = await fetch(origin + route, { method, signal: AbortSignal.timeout(20000),
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(value ? { body: JSON.stringify(value) } : {}) });
    assert.equal(response.status, status, route);
    const body = await response.json(); return body.data ?? body;
  }
  let healthy = false;
  for (let attempt = 0; attempt < 240; attempt++) {
    process.kill(pid, 0);
    try { const response = await fetch(origin + '/api/health', { signal: AbortSignal.timeout(1000) }); healthy = response.ok; }
    catch {}
    if (healthy) break;
    await delay(1000);
  }
  assert(healthy, '当前宿主须真实监听');
  const readyMs = Date.now() - started;
  const session = await request('/api/auth/login', 'POST', { tenantCode: 'platform', account: 'admin',
    password }, undefined, 201);
  assert(session.accessToken);
  const changed = await request('/api/auth/change-password', 'POST', { currentPassword: password,
    newPassword: password + '-Changed8!' }, session.accessToken, 201);
  assert(changed.accessToken);
  await request('/api/auth/me', 'GET', undefined, changed.accessToken);
  const deployment = rentalDirectory || 'apps/rental-api/prisma-development';
  const lock = JSON.parse(fs.readFileSync(path.join(deployment, 'core.deployment.lock.json')));
  assert.deepEqual(lock.cores.map(pin => pin.manifest.id).sort(), rentalDirectory ? ['rental'] : ['crm', 'multimodal', 'rental']);
  const registered = await request('/api/platform/core-host/registered', 'GET', undefined, changed.accessToken);
  assert.deepEqual(registered.map(core => core.id).sort(), lock.cores.map(pin => pin.manifest.id).sort());
  const database = new PrismaClient({ datasourceUrl: url });
  try {
    const rows = await database.$queryRawUnsafe('SELECT migration_name AS "name", checksum, finished_at AS "finishedAt", rolled_back_at AS "rolledBackAt" FROM _prisma_migrations ORDER BY started_at, id');
    const directory = path.join(deployment, 'migrations');
    const names = fs.readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
    assert.deepEqual(rows.map(row => row.name).sort(), names);
    for (const row of rows) {
      assert(row.finishedAt instanceof Date); assert.equal(row.rolledBackAt, null);
      assert.equal(row.checksum, createHash('sha256').update(fs.readFileSync(path.join(directory, row.name, 'migration.sql'))).digest('hex'));
    }
    if (rentalDirectory) {
      assert.equal(new URL(url).pathname, '/rcp_rental_restore');
      await require('../fixtures/rental-access.cjs')({ db: database, origin, platformToken: changed.accessToken,
        dataVersion: lock.cores[0].manifest.data.version });
    }
    console.log(JSON.stringify({ source: process.env.GITHUB_SHA, cores: registered.map(core => core.id).sort(),
      postgres: 17, migrations: rows.length, authenticated: true, deployment: 'test-only', readyMs }));
  } finally { await database.$disconnect(); }
};
