'use strict';
/** 仅在本次 API 镜像内执行。HTTPS 经过原 Web 镜像，原单读回走镜像内的 Rental 仓储。 */
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const https = require('node:https');
const { setTimeout: delay } = require('node:timers/promises');

async function readback() {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.pathname, '/rcp_rental_restore');
  assert.equal(url.hostname, 'localhost');
  assert.equal(url.search, '?host=%2Ftmp');
  const input = [];
  for await (const chunk of process.stdin) input.push(chunk);
  const { ca, password, webEntry } = JSON.parse(Buffer.concat(input));
  function request(path, body) {
    return new Promise((resolve, reject) => {
      const req = https.request({ hostname: 'web', port: 8080, path, ca, method: body ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000) }, res => {
        const chunks = [];
        res.on('error', reject).on('data', chunk => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, bytes: Buffer.concat(chunks) }));
      });
      req.on('error', reject).end(body && JSON.stringify(body));
    });
  }
  const start = Date.now();
  let health;
  while (Date.now() - start < 100000) {
    try { health = (await request('/api/health')).status; }
    catch (error) { health = error.code ?? error.name; }
    if (health === 200) break;
    await delay(1000);
  }
  if (health !== 200) console.error('Web 转发健康检查未通过', health);
  assert.equal(health, 200);
  const readyMs = Date.now() - start;
  const page = await request('/');
  assert.equal(page.status, 200);
  assert.equal(createHash('sha256').update(page.bytes).digest('hex'), webEntry);
  console.log(JSON.stringify({ webEntry, readyMs, https: true }));
  const login = await request('/api/auth/login', { tenantCode: 'platform', account: 'admin', password });
  assert.equal(login.status, 201);
  const body = JSON.parse(login.bytes);
  assert.ok((body.data ?? body).accessToken);
  console.log('PASS 镜像恢复后通过 Web 代理首次登录');
  const { PrismaClient } = require('../../apps/rental-api/generated/client');
  const db = new PrismaClient();
  try { await require('./rental-in-flight.cjs').verifyRestored(db); }
  finally { await db.$disconnect(); }
  console.log('PASS 镜像内原键、单笔订单、预留、待收金额和旧会话');
}
if (require.main === module) readback().catch(error => {
  console.error('镜像恢复核对失败', error.name, error.code ?? '', error.stack?.split('\n').find(line => line.includes('at readback')));
  process.exitCode = 1;
});
