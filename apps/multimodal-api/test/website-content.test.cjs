'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
require('reflect-metadata');

const { NestFactory } = require('@nestjs/core');
const { MultimodalError } = require('@rental-os/multimodal-core');
const { isWebsiteContentRead, WebsiteContentController, WEBSITE_CONTENT, addWebsiteContentOpenApi } = require('../dist/website-content');
const { MULTIMODAL_PORTAL_PUBLIC_HTTP: routes,
  PORTAL_PUBLIC_HANDLER_CONTRACTS: contracts } = require('@rental-os/multimodal-core/portal-public-contracts');

test('单站公开官网只读六路绑定、过滤与版本校验', { timeout: 30000 }, async () => {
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
    }
  };

  const document = { paths: {}, components: { schemas: {} } };
  addWebsiteContentOpenApi(document);
  assert.equal(Object.keys(document.paths).length, 6);
  for (const path of Object.keys(document.paths)) {
    assert.deepEqual(document.paths[path].get.security, []);
    assert.ok(document.paths[path].get.responses['503']);
  }
  const member = WebsiteContentController.prototype.page;
  assert.equal(isWebsiteContentRead({getClass: () => WebsiteContentController, getHandler: () => member,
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
    assert.equal(calls.every(call => call.tenantCode === 'demo' && call.address === '127.0.0.1'), true);
  } finally {
    await app.close();
  }
});
