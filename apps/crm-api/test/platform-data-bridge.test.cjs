"use strict";
/** v1.3 需求 7.4/7.5 CRM 平台事实桥接端口与独立来源故障回归（PG-04）。
 * 验证 CRM 宿主通过正式 CrmPlatformDataFactory 端口隔离平台表访问：
 * 非事务根句柄拒绝锁定、参数缺项 fail closed、独立平台来源故障如实拒绝不返回伪空数组。 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createCrmPlatformData } = require("../dist/crm-platform-data.js");

test("CRM 平台事实端口对根客户端非事务锁定 fail closed 并校验参数完整性", async () => {
  const factory = createCrmPlatformData();
  const rootClient = {
    $transaction: async () => undefined,
    $queryRaw: async () => [],
  };
  const rootPort = factory(rootClient);
  await assert.rejects(
    () => rootPort.lockServiceMember({ tenantId: "t1", userId: "u1" }, async () => null),
    /服务读取必须在原事务内/u
  );
  const txPort = factory({ $queryRaw: async () => [] });
  await assert.throws(() => txPort.readCrmMemberAssignment(["only-one"]), /CRM公共事实参数不完整/u);
  await assert.throws(() => txPort.readPlatformFact(["only-one"]), /CRM公共事实参数不完整/u);
  await assert.throws(() => txPort.readAutomationEvent(["only-one"]), /CRM公共事实参数不完整/u);
  await assert.throws(() => txPort.readCollaborationSteps(["only-one"]), /CRM公共事实参数不完整/u);
});

test("CRM 平台事实端口发送 PG 17 双引号参数化 SQL 且平台源故障时 fail closed 绝不返回空结果", async () => {
  const queries = [];
  const tx = {
    $queryRaw: async query => {
      queries.push({ sql: query.sql.replace(/\s+/gu, " ").trim(), values: query.values });
      return [{ state: "enabled", revision: 3n, operationId: "op-1" }];
    },
  };
  const port = createCrmPlatformData()(tx);
  const grant = await port.readPlatformFact(["tenant-1", "crm"]);
  assert.equal(grant[0].state, "enabled");
  assert.match(queries[0].sql, /FROM "platform_tenant_core_grants"/u);
  assert.deepEqual(queries[0].values, ["tenant-1", "crm"]);

  const outageTx = {
    $queryRaw: async () => { throw new Error("ECONNREFUSED platform-db"); },
  };
  const outagePort = createCrmPlatformData()(outageTx);
  await assert.rejects(() => outagePort.readPlatformFact(["tenant-1", "crm"]), /ECONNREFUSED platform-db/u);
  await assert.rejects(() => outagePort.readCrmMemberAssignment(["tenant-1", "user-1"]), /ECONNREFUSED platform-db/u);
  await assert.rejects(() => outagePort.readAutomationEvent(["tenant-1", "evt-1"]), /ECONNREFUSED platform-db/u);
  await assert.rejects(() => outagePort.readCollaborationSteps(["tenant-1", "exec-1"]), /ECONNREFUSED platform-db/u);
});
