'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const cp = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
require('reflect-metadata');

const { NestFactory } = require('@nestjs/core');
const { MultimodalError, EnterpriseSchema } = require('@rental-os/multimodal-core');
const { createPostgresMultimodalRepository } = require('@rental-os/multimodal-core/postgres');
const { isWebsiteContentRead, WebsiteContentController, WEBSITE_CONTENT, addWebsiteContentOpenApi } = require('../dist/website-content');
const { MULTIMODAL_PORTAL_PUBLIC_HTTP: routes,
  PORTAL_PUBLIC_HANDLER_CONTRACTS: contracts,
  readPublicTrackingIn } = require('@rental-os/multimodal-core/portal-public-contracts');

test('单站公开官网只读八路（含脱敏运踪与受控媒体）绑定、过滤与版本校验', { timeout: 30000 }, async () => {
  const calls = [];
  const unavailable = new MultimodalError('not_found', '当前发布不可见');
  const site = {
    code: 'demo',
    read: async (tenantCode, address, operation, params, query) => {
      calls.push({ tenantCode, address, operation, params, query });
      if (operation === 'detail' && params.id === '11111111-1111-4111-8111-111111111111') throw unavailable;
      if (operation === 'page') return contracts.page.output.parse({rows: [], total: 0, ordering: query.sort, window: null});
      if (operation === 'categories') return contracts.categories.output.parse({rows: [], total: 0});
      if (operation === 'comments') return contracts.comments.output.parse([]);
      if (operation === 'target') return contracts.target.output.parse({status: 'unavailable'});
      if (operation === 'schedules') return contracts.schedules.output.parse({rows: [], total: 0});
      if (operation === 'detail') return contracts.detail.output.parse({
        id: params.id, revision: query.revision ?? 7, categoryId: '22222222-2222-4222-8222-222222222222',
        categoryName: '公告', title: '已发布公告', summary: '公开摘要', body: '公开正文', contentKind: 'news', enterpriseId: null,
        sourceName: '官网运营', sourceObservedAt: '2026-01-01T00:00:00.000Z',
        publishedAt: '2026-01-01T00:00:00.000Z', originalPublishedAt: '2026-01-01T00:00:00.000Z', expiresAt: null,
        archived: false, priority: 0, commentsEnabled: true, details: [], media: [], target: null, targetAvailable: false,
        recommendation: '公共发布顺序', opportunity: null, serviceRequest: null
      });
      throw new Error('unexpected operation');
    },
    tracking: async (tenantCode, address, query) => {
      calls.push({ tenantCode, address, operation: 'tracking', params: {}, query });
      if (query.code !== '8899') throw unavailable;
      return contracts.tracking.output.parse({
        orderNo: query.orderNo,
        tradeMode: '单主承运模式',
        origin: '浙江省杭州市',
        destination: '上海市浦东新区',
        currentStatus: '运输途中',
        etaLabel: '2026-12-28T08:00:00.000Z',
        etaStatus: '按合同约定窗口',
        updatedAt: '2026-12-24T08:00:00.000Z',
        nodes: [{
          id: 'wb-1-occ-0',
          occurredAt: '2026-12-24T06:00:00.000Z',
          updatedAt: '2026-12-24T08:00:00.000Z',
          mode: '公路',
          location: '浙江省杭州市',
          statusLabel: '已发运在途',
          sourceLabel: '平台执行登记',
          detail: '运单 WB-2026-01（公路段）已发运在途'
        }]
      });
    },
    media: async (tenantCode, address, params) => {
      calls.push({ tenantCode, address, operation: 'media', params, query: {} });
      if (params.index === 9) throw unavailable;
      const content = Buffer.from('fake-webp-bytes');
      return { content, fileAssetId: 'file-1', fileName: 'hero.webp', mimeType: 'image/webp', sizeBytes: content.length, sha256: '0'.repeat(64) };
    }
  };

  const document = { paths: {}, components: { schemas: {} } };
  addWebsiteContentOpenApi(document);
  assert.equal(Object.keys(document.paths).length, 8);
  for (const path of Object.keys(document.paths)) {
    assert.deepEqual(document.paths[path].get.security, []);
    assert.ok(document.paths[path].get.responses['503']);
  }
  const member = WebsiteContentController.prototype.page;
  assert.equal(isWebsiteContentRead({getClass: () => WebsiteContentController, getHandler: () => member,
    switchToHttp: () => ({getRequest: () => ({method: 'GET'})})}), true);
  assert.equal(isWebsiteContentRead({getClass: () => WebsiteContentController, getHandler: () => WebsiteContentController.prototype.tracking,
    switchToHttp: () => ({getRequest: () => ({method: 'GET'})})}), true);
  assert.equal(isWebsiteContentRead({getClass: () => WebsiteContentController, getHandler: () => WebsiteContentController.prototype.media,
    switchToHttp: () => ({getRequest: () => ({method: 'GET'})})}), true);
  assert.equal(isWebsiteContentRead({getClass: () => WebsiteContentController, getHandler: () => member,
    switchToHttp: () => ({getRequest: () => ({method: 'POST'})})}), false);
  assert.equal(isWebsiteContentRead({getClass: () => class SimilarController {}, getHandler: () => member,
    switchToHttp: () => ({getRequest: () => ({method: 'GET'})})}), false);

  const app = await NestFactory.create({
    module: class WebsiteReadTestModule {}, controllers: [WebsiteContentController],
    providers: [{ provide: WEBSITE_CONTENT, useValue: site }]
  }, { logger: false });
  try {
    app.setGlobalPrefix('api');
    await app.listen(0, '127.0.0.1');
    const address = app.getHttpServer().address();
    assert.ok(address && typeof address === 'object');
    const base = 'http://127.0.0.1:' + address.port + '/api/cores/multimodal/' + 'public/portal/';
    async function get(path) {
      const response = await fetch(base + path);
      assert.equal(response.headers.get('cache-control'), 'private, no-store');
      return {status: response.status, data: response.headers.get('content-type')?.includes('json')
        ? await response.json() : await response.text()};
    }

    const page = await get('content?contentKind=news&offset=2&limit=3&sort=latest');
    assert.equal(page.status, 200);
    assert.equal(page.data.ordering, 'latest');
    assert.deepEqual(calls.at(-1), {tenantCode: 'demo', address: '127.0.0.1', operation: 'page', params: {},
      query: {contentKind: 'news', offset: 2, limit: 3, sort: 'latest', archive: false, windowDays: '7'}});

    const detailId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const detail = await get('content/' + detailId + '?revision=7');
    assert.equal(detail.status, 200);
    assert.equal(detail.data.revision, 7);
    assert.deepEqual([calls.at(-1).operation, calls.at(-1).params, calls.at(-1).query],
      ['detail', {id: detailId}, {archive: false, revision: 7}]);
    await get('content/' + detailId);
    assert.deepEqual(calls.at(-1).query, {archive: false});

    assert.equal((await get('categories')).data.rows.length, 0);
    assert.equal((await get('content/' + detailId + '/comments')).status, 200);
    assert.equal((await get('content/' + detailId + '/versions/7/target')).data.status, 'unavailable');
    assert.equal((await get('schedules?mode=water&limit=4&fromTime=2026-12-21T00%3A00%3A00.000Z')).status, 200);
    assert.deepEqual([calls.at(-1).operation, calls.at(-1).query.mode, calls.at(-1).query.limit, calls.at(-1).query.sort],
      ['schedules', 'water', 4, 'departure_asc']);

    assert.equal((await get('content?tenantCode=other')).status, 400);
    assert.equal((await get('content?state=draft')).status, 400);
    assert.equal((await get('content?from=2026-12-23T00%3A00%3A00.000Z&until=2026-12-21T00%3A00%3A00.000Z')).status, 400);
    assert.equal((await get('schedules?fromTime=2026-12-23T00%3A00%3A00.000Z&toTime=2026-12-21T00%3A00%3A00.000Z')).status, 400);
    assert.equal((await get('content/11111111-1111-4111-8111-111111111111')).status, 404);

    const trackingOk = await get('tracking?orderNo=MM-ORD-001&code=8899');
    assert.equal(trackingOk.status, 200);
    assert.equal(trackingOk.data.orderNo, 'MM-ORD-001');
    assert.equal(trackingOk.data.nodes.length, 1);
    assert.equal((await get('tracking?orderNo=MM-ORD-001&code=0000')).status, 404);
    assert.equal((await get('tracking?orderNo=ab&code=8899')).status, 400);

    const mediaRes = await fetch(base + 'content/' + detailId + '/versions/7/media/0');
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get('content-type'), 'image/webp');
    assert.equal(mediaRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(mediaRes.headers.get('cache-control'), 'private, no-store');
    assert.equal(await mediaRes.text(), 'fake-webp-bytes');
    assert.equal((await fetch(base + 'content/' + detailId + '/versions/7/media/9')).status, 404);

    assert.equal(calls.every(call => call.tenantCode === 'demo' && call.address === '127.0.0.1'), true);
  } finally {
    await app.close();
  }
});

test('PG17 双 Schema 公开匿名运踪查询脱敏与后 4 位验证码核验', { timeout: 60000 }, async () => {
  const root = path.resolve(__dirname, '../../..');
  const psql = process.env.MM_POSTGRES_PSQL_BIN || (process.platform === 'darwin'
    ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql');
  const username = os.userInfo().username;
  const query = (database, sqlText) => cp.execFileSync(psql, [
    '-X', '-h', '127.0.0.1', '-p', '5432', '-U', username, '-d', database,
    '-v', 'ON_ERROR_STOP=1', '-q', '-At'
  ], { input: sqlText, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim();
  const { PrismaClient } = require(path.join(root, 'apps/platform-api/generated/client'));
  const database = `zelo_pg_mm_pub_track_${process.pid}`;
  query('postgres', `CREATE DATABASE "${database}"`);
  let failure;
  try {
    const baseline = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/001-postgres-baseline.sql'), 'utf8');
    const business = fs.readFileSync(path.join(root, 'packages/multimodal-core/migrations/002-postgres-business.sql'), 'utf8');
    for (const schema of ['public', 'core_multimodal']) {
      query(database, (schema === 'public' ? '' : `CREATE SCHEMA "${schema}"; SET search_path TO "${schema}";\n`) + baseline + '\n' + business);
      const connection = `postgresql://${encodeURIComponent(username)}@127.0.0.1:5432/${database}?schema=${encodeURIComponent(schema)}`;
      const client = new PrismaClient({ datasources: { db: { url: connection } } });
      try {
        const tenantId = 'pg17-pub-track';
        const enterpriseId = crypto.randomUUID();
        const orderId = crypto.randomUUID();
        const demandId = crypto.randomUUID();
        const shareId = crypto.randomUUID();
        const customerId = crypto.randomUUID();
        const cargoId = crypto.randomUUID();
        const now = '2026-12-24T08:00:00.000Z';
        const secretPhone = '13912345678';
        const secretName = '王密秘联系人';
        const secretStreet = '绝密仓库门牌88号';

        await client.$transaction(async native => {
          const repo = createPostgresMultimodalRepository(native, tenantId, true, { audit: async () => {} });
          await repo.insert(EnterpriseSchema.parse({
            tenantId, id: enterpriseId, legalName: '星川多式联运', creditCode: '91330100MA00000099',
            contactName: '林川', contactPhone: '18000000099', evidence: '测试企业', createdBy: 'u1',
            organizationId: null, state: 'active', revision: 1, reviewNote: null, reviewedBy: 'u1',
            reviewedAt: now, administratorId: 'u1', createdAt: now, updatedAt: now
          }));
          await repo.directory.saveParty({
            id: customerId, tenantId, enterpriseId, kind: 'customer', state: 'active',
            entityKind: 'organization', legalName: '测试货主企业', registrationCode: '91330100MA00000077',
            contactName: secretName, contactPhone: secretPhone, address: '浙江省宁波市北仑区测试路1号',
            serviceScopes: ['road'], evidence: '测试客户档案', linkedEnterpriseId: null,
            linkageEvidence: '测试建档关联依据', activatedAt: now, source: 'manual', revision: 1,
            createdBy: 'u1', createdAt: now, updatedBy: 'u1', updatedAt: now
          }, 0);
          const payload = {
            kind: 'transport',
            cargo: [{
              lineId: cargoId, title: '机电设备', category: 'general', unit: 'tonne', quantity: '10',
              weightTonnes: '10', volumeM3: null, cargoSaleValue: null, declaredValue: null,
              dangerousGoods: 'no', coldChain: 'no', oversize: 'no', specialRequirements: '', evidence: '测试货品'
            }],
            origin: { region: '浙江省宁波市', address: '起始敏感地址1号', contactName: '发货张某', contactPhone: '13800001111', node: null },
            destination: { region: '江苏省苏州市', address: secretStreet, contactName: secretName, contactPhone: secretPhone, node: null },
            readyFrom: now, readyUntil: '2026-12-25T08:00:00.000Z', requestedArrivalAt: '2026-12-28T08:00:00.000Z',
            serviceRoute: null, preferredModes: ['road', 'rail'], servicePreferences: []
          };
          await repo.orders.save({
            kind: 'demand',
            value: {
              id: demandId, tenantId, revision: 1, createdBy: 'c1', createdAt: now, updatedBy: 'c1', updatedAt: now,
              requesterUserId: 'c1', state: 'accepted', payload, sourceDemandId: null,
              recurringTemplateId: null, recurringBatch: null, evidence: '测试需求', submittedAt: now
            }
          }, 0);
          await repo.orders.save({
            kind: 'share',
            value: {
              id: shareId, tenantId, revision: 1, createdBy: 'u1', createdAt: now, updatedBy: 'u1', updatedAt: now,
              demandId, parentShareId: null, allocations: [{ lineId: cargoId, unit: 'tonne', quantity: '10' }],
              state: 'accepted', acceptedQuoteId: null, orderId: null,
              confirmedBy: 'u1', confirmationEvidence: '测试份额'
            }
          }, 0);
          await repo.orders.save({
            kind: 'order',
            value: {
              id: orderId, tenantId, revision: 1, createdBy: 'u1', createdAt: now, updatedBy: 'u1', updatedAt: now,
              enterpriseId, customerId, customerUserId: 'c1', kind: 'transport',
              internalNumber: 'MM-PUB-TRACK-01', demandId, shareId, quoteId: null, quoteVersion: null,
              state: 'customer_confirmed', currency: 'CNY',
              payload,
              allocations: [{ lineId: cargoId, unit: 'tonne', quantity: '10' }],
              acceptedQuote: null, benefitReservation: null, signatures: [],
              acceptedAt: now, acceptedBy: 'c1', acceptanceEvidence: '已确认',
              externalSignatureConnection: 'not_connected', gateProjection: null
            }
          }, 0);
        }, { isolationLevel: 'ReadCommitted' });

        await client.$transaction(async native => {
          const repo = createPostgresMultimodalRepository(native, tenantId, false);
          const hit = await readPublicTrackingIn({ tenantId, store: repo }, { orderNo: 'MM-PUB-TRACK-01', code: '5678' });
          assert.equal(hit.orderNo, 'MM-PUB-TRACK-01');
          assert.equal(hit.origin, '浙江省宁波市');
          assert.equal(hit.destination, '江苏省苏州市');
          const serialized = JSON.stringify(hit);
          assert.equal(serialized.includes(secretPhone), false);
          assert.equal(serialized.includes(secretName), false);
          assert.equal(serialized.includes(secretStreet), false);

          await assert.rejects(
            readPublicTrackingIn({ tenantId, store: repo }, { orderNo: 'MM-PUB-TRACK-01', code: '9999' }),
            error => error.code === 'not_found'
          );
          await assert.rejects(
            readPublicTrackingIn({ tenantId, store: repo }, { orderNo: 'NON-EXISTENT', code: '5678' }),
            error => error.code === 'not_found'
          );
        }, { isolationLevel: 'ReadCommitted' });
      } finally {
        await client.$disconnect();
      }
    }
  } catch (error) {
    failure = error;
  } finally {
    query('postgres', `DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    assert.equal(query('postgres', `SELECT datname FROM pg_database WHERE datname='${database}'`), '');
  }
  if (failure) throw failure;
});
