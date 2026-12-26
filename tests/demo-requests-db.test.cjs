"use strict";
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const test = require("node:test");
require("reflect-metadata");
const { withPlatformPostgres } = require("./fixtures/platform-pg17.cjs");
const { ValidationPipe } = require("@nestjs/common");
const { DemoRequestService, CreateDemoRequestDto } = require("@rental-os/platform-server/demo-requests");
const { runWithRequestIdentity } = require("@rental-os/platform-server/request-identity");
const { DemoRequestRateLimitService } = require("@rental-os/platform-server/public-rate-limit");

test("公开演示申请在 PG17 上跨连接共用原收据和限流计数", () =>
  withPlatformPostgres(async connect => {
    const client = connect(), second = connect();
    const service = new DemoRequestService(client);
    const otherService = new DemoRequestService(second);
    const pipe = new ValidationPipe({ transform: true, whitelist: true });
    const dto = await pipe.transform({
      requestKey: randomUUID(), name: "数据库专项客户", contactType: "email", contactValue: "demo@example.test",
      company: "测试门店", message: "第一行\n第二行", language: "zh"
    }, { type: "body", metatype: CreateDemoRequestDto });
    const receipts = await Promise.all([service.create(dto), otherService.create(dto)]);
    receipts.forEach((receipt) => assert.deepEqual(receipt, { received: true }));
    assert.equal(await client.demoRequest.count(), 1, "两个连接并发提交只写一条");
    await assert.rejects(otherService.create({ ...dto, company: "另一家门店" }), (error) => error.getStatus?.() === 409);
    await otherService.create({ ...dto, requestKey: randomUUID(), name: "第二位客户" });
    const tenantId = randomUUID(), userId = randomUUID(), sessionId = randomUUID();
    await client.tenant.create({ data: { id: tenantId, code: "demo-platform", name: "演示预约回归" } });
    await client.user.create({ data: { id: userId, tenantId, account: userId, displayName: "管理员",
      passwordHash: "test-not-for-login", mustChangePassword: false, isSaasAdmin: true } });
    await client.authSession.create({ data: { id: sessionId, userId, refreshTokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 900000) } });
    const list = (reader, page) => runWithRequestIdentity({ tenantId, userId, audience: "operator",
      accessSession: { sessionId, expiresAt: Math.floor(Date.now() / 1000) + 900 } },
      () => reader.list({ page, pageSize: 1 }));
    await assert.rejects(service.list({ page: 1, pageSize: 1 }), error => error.getStatus?.() === 401);
    const firstPage = await list(service, 1);
    const secondPage = await list(otherService, 2);
    assert.equal(firstPage.total, 2);
    assert.equal(secondPage.total, 2);
    assert.notEqual(firstPage.items[0].id, secondPage.items[0].id);
    assert.equal(firstPage.items[0].message, "第一行\n第二行");
    assert.equal("payloadHash" in firstPage.items[0], false);
    assert.equal("requestKey" in firstPage.items[0], false);
    await second.user.update({ where: { id: userId }, data: { isSaasAdmin: false } });
    await assert.rejects(list(service, 1), error => error.getStatus?.() === 403);
    await second.authSession.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
    await assert.rejects(list(service, 1), error => error.getStatus?.() === 401);
    const limiters = [new DemoRequestRateLimitService(client), new DemoRequestRateLimitService(second)];
    const request = { method: "POST", path: "/public/demo-requests", ip: "203.0.113.20" };
    for (let i = 0; i < 5; i++) await limiters[i % 2].assertAllowed(request);
    await assert.rejects(limiters[1].assertAllowed(request), (error) => error.getStatus?.() === 429);
    await limiters[0].assertAllowed({ ...request, ip: "203.0.113.21" });
    console.log("PASS real PostgreSQL: migration, cross-connection idempotency, conflict, pagination, receipt privacy and shared rate limit");
  }));
