/**
 * PG v1.3 §7.4 / §7.5.2 Core 分库边界门禁与独立来源 fail-closed 回归。
 * 1. 静态门禁：扫描四大独立 L2/L3 候选 Core（crm / multimodal / example-tickets / example-records）全部源码，
 *    断言针对平台 75 张基础表的原始 SQL 直查为 0、针对平台 75 个 Prisma 委托的 Core 内直调为 0。
 * 2. 行为验证：使用不含平台表委托的纯 Core 事务（访问 tx.fileAsset / tx.tenantIntegrationConfig / automation_events 即抛错），
 *    证明四个窄端口（readEvent / fileAssets / readFileAssetIn / PaymentConfigurationAccess & TenantIntegrationReadPort）
 *    可在独立来源下闭环工作，并在跨租户、版本漂移或来源故障时严格 fail closed。
 */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

const ROOT = path.resolve(__dirname, "..");

function walkTsFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkTsFiles(full, out);
    else if (entry.name.endsWith(".ts") || entry.name.endsWith(".mts")) out.push(full);
  }
  return out;
}

test("§7.5.2 静态门禁：四大独立 Core 源码对 75 张平台表 SQL 与 Prisma 委托直查均为 0", () => {
  const migrationSql = fs.readFileSync(
    path.join(ROOT, "apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql"),
    "utf8"
  );
  const platformTables = [...migrationSql.matchAll(/CREATE TABLE "([^"]+)"/g)].map(m => m[1]);
  assert.equal(platformTables.length, 75, `预期平台基础表为 75 张，实际 ${platformTables.length}`);

  const platformSchema = fs.readFileSync(path.join(ROOT, "apps/platform-api/prisma/schema.prisma"), "utf8");
  const models = [...platformSchema.matchAll(/^model\s+([A-Za-z0-9_]+)\s*\{/gm)].map(m => m[1]);
  assert.equal(models.length, 75, `预期平台 Prisma 模型为 75 个，实际 ${models.length}`);
  const delegates = models.map(m => m[0].toLowerCase() + m.slice(1));

  const sqlPlatformRe = new RegExp(`(?:FROM|JOIN|INTO|UPDATE)\\s+"?(?:${platformTables.join("|")})"?\\b`, "i");
  const delegateRe = new RegExp(`\\b(?:tx|transaction|prisma|db|client|native)\\.(?:${delegates.join("|")})\\b`);

  const cores = [
    "packages/crm-core/src",
    "packages/multimodal-core/src",
    "packages/example-tickets-core/src",
    "packages/example-records-core/src"
  ];
  const violations = [];
  for (const relCore of cores) {
    for (const file of walkTsFiles(path.join(ROOT, relCore))) {
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (sqlPlatformRe.test(line)) {
          violations.push(`[SQL] ${path.relative(ROOT, file)}:${index + 1}: ${line.trim()}`);
        }
        if (delegateRe.test(line)) {
          violations.push(`[DELEGATE] ${path.relative(ROOT, file)}:${index + 1}: ${line.trim()}`);
        }
      });
    }
  }
  assert.deepEqual(violations, [], `检测到 Core 源码直查平台表或平台 Prisma 委托:\n${violations.join("\n")}`);
});

test("平台侧受控只读辅助入口在缺平台委托事务下严格 fail closed", async () => {
  const { readStoredFileAsset, hasPendingFileUploads, listPendingFileUploadTargets } = require(
    path.join(ROOT, "packages/platform-server/dist/modules/files/index.js")
  );
  const { readTenantIntegrationConfig, listTenantIntegrationConfigs } = require(
    path.join(ROOT, "packages/platform-server/dist/modules/integrations/integration-store.js")
  );
  const { readAutomationEventEnvelope, readAutomationEventRecord } = require(
    path.join(ROOT, "packages/platform-server/dist/modules/automation/index.js")
  );

  const pureCoreTx = { $queryRaw: async () => [], $executeRaw: async () => 0 };
  await assert.rejects(() => readStoredFileAsset(pureCoreTx, { tenantId: "t1", id: "f1" }), /FileAssetVerificationPort/);
  await assert.rejects(() => hasPendingFileUploads(pureCoreTx, { tenantId: "t1", businessModule: "crm", businessType: "customer", businessIds: ["c1"] }), /PendingFileUploadReadPort/);
  await assert.rejects(() => listPendingFileUploadTargets(pureCoreTx, { tenantId: "t1", businessModule: "crm" }), /PendingFileUploadReadPort/);
  await assert.rejects(() => readTenantIntegrationConfig(pureCoreTx, { tenantId: "t1", capability: "payment", provider: "alipay" }), /integration_config_port_unavailable/);
  await assert.rejects(() => listTenantIntegrationConfigs(pureCoreTx, { tenantId: "t1", capability: "payment" }), /integration_config_port_unavailable/);
  await assert.rejects(() => readAutomationEventEnvelope({}, "t1", "evt1"), /automation_requires_original_transaction/);
  await assert.rejects(() => readAutomationEventRecord({}, "t1", "evt1"), /automation_requires_original_transaction/);
});

test("v1.4 宿主触点门禁：crm-api assembly 零直调 tx.fileAsset 且 rental-automation 零裸查 automation_events", () => {
  const assembly = fs.readFileSync(path.join(ROOT, "apps/crm-api/src/assembly.ts"), "utf8");
  assert.equal(/\btx\.fileAsset\b/.test(assembly), false, "apps/crm-api/src/assembly.ts 不得再直接调用 tx.fileAsset");
  const rentalAuto = fs.readFileSync(path.join(ROOT, "apps/crm-api/src/rental-automation.ts"), "utf8");
  assert.equal(/FROM\s+"?automation_events"?/i.test(rentalAuto), false, "apps/crm-api/src/rental-automation.ts 不得再裸查 automation_events");
});

test("example-records-core：注入 readEvent 端口后完全不查 automation_events，且跨租户信封 fail closed", async () => {
  const { createRecordsAutomation } = require(path.join(ROOT, "packages/example-records-core/dist/automation.js"));
  const { createManifest } = require(path.join(ROOT, "packages/example-records-core/dist/manifest.js"));
  const { CORE_EVENT_FORMAT } = require(path.join(ROOT, "packages/core-contracts/dist/events.js"));

  const manifest = createManifest({
    repository: "https://github.com/NativArk/Zelo",
    commit: "9ed7412951f59b9672a9170c98669953e2120f5b"
  });

  const item = {
    id: "rec_1", tenantId: "t1", title: "分库测试记录", description: "",
    state: "active", revision: 2, createdBy: "u1",
    createdAt: "2026-12-19T12:00:00.000Z", updatedAt: "2026-12-19T12:05:00.000Z"
  };
  const storedReceipt = { operationId: "op_1", item };

  const makePureCoreTx = () => ({
    $queryRaw: async strings => {
      const sqlText = Array.isArray(strings) ? strings.join("?") : String(strings);
      if (/automation_events/i.test(sqlText)) {
        throw new Error("FORBIDDEN_DIRECT_PLATFORM_SQL_AUTOMATION_EVENTS");
      }
      if (/core_example_records_operations/i.test(sqlText)) {
        return [{ actorId: "u1", fingerprint: "f".repeat(64), result: item }];
      }
      return [];
    },
    $executeRaw: async () => 1
  });

  const expectedEventId = `records:${createHash("sha256").update("op_1").digest("hex")}`;
  const priorEnvelope = {
    format: CORE_EVENT_FORMAT, id: expectedEventId, tenantId: "t1", coreId: "example-records",
    coreVersion: manifest.version, type: "record.changed", version: 1,
    object: { tenantId: "t1", coreId: "example-records", objectType: "record", objectId: "rec_1", revision: "1", sequence: 1 },
    occurredAt: "2026-12-19T12:00:00.000Z", rootEventId: "root_evt_1", causeEventId: "cause_evt_1", depth: 2,
    payload: { recordId: "rec_1", revision: 1 }
  };

  let appended = null;
  const recordsAuto = createRecordsAutomation({
    database: { $transaction: work => work(makePureCoreTx()) },
    identities: {},
    access: {},
    business: { port: {} },
    manifest,
    readEvent: async (_tx, tenantId, eventId) => {
      assert.equal(tenantId, "t1");
      assert.equal(eventId, expectedEventId);
      return priorEnvelope;
    }
  });

  await recordsAuto.afterAudit(makePureCoreTx(), { tenantId: "t1", operationId: "op_1" }, {
    append: async (_tx, env, ref) => { appended = { env, ref }; }
  });
  assert.equal(appended.ref, "op_1");
  assert.equal(appended.env.rootEventId, "root_evt_1");
  assert.equal(appended.env.causeEventId, "cause_evt_1");
  assert.equal(appended.env.depth, 2);

  // 跨租户信封必须 fail closed 拒绝
  const crossTenantAuto = createRecordsAutomation({
    database: { $transaction: work => work(makePureCoreTx()) },
    identities: {},
    access: {},
    business: { port: {} },
    manifest,
    readEvent: async () => ({ ...priorEnvelope, tenantId: "t_other" })
  });
  await assert.rejects(
    () => crossTenantAuto.afterAudit(makePureCoreTx(), { tenantId: "t1", operationId: "op_1" }, { append: async () => {} }),
    /原事件租户与当前记录不一致/
  );
});

test("crm-core：createCrmAttachmentRuntime 注入 fileAssets 端口后零访问 tx.fileAsset，篡改摘要即 fail closed", async () => {
  const { createCrmAttachmentRuntime } = require(path.join(ROOT, "packages/crm-core/dist/attachment-runtime.js"));
  const { frozenFileContentHash } = require(path.join(ROOT, "packages/platform-contracts/dist/file-content-binding.js"));

  const now = new Date("2026-12-19T12:00:00.000Z");
  const checksum = "a".repeat(64);
  const fileId = `file_${"1".repeat(32)}`;
  const staging = `t1/${fileId}/blob`;
  const nonce = "11111111-1111-4111-8111-111111111111";
  const validAsset = {
    id: fileId, tenantId: "t1", businessModule: "crm", businessType: "lead", businessId: "lead_1",
    fileName: "contract.pdf", fileExt: "pdf", mimeType: "application/pdf", sizeBytes: 128,
    storageProvider: "s3_compatible", storageKey: `${staging}.committed/${nonce}/${checksum}`, publicUrl: null,
    checksum, uploadScene: "crm_lead_attachment", status: "active", uploadedBy: "u1",
    metadata: {
      fileUploadVersion: 2, fileContentVersion: 1, contentHash: checksum, stagingStorageKey: staging
    },
    createdAt: now, updatedAt: now
  };
  const contentHash = frozenFileContentHash(validAsset);
  assert.ok(contentHash, "测试夹具须生成合法冻结摘要");

  const makeTrappedCoreTx = () => new Proxy({
    $queryRaw: async query => {
      const text = Array.isArray(query) ? query.join("?") : (query?.strings ? query.strings.join("?") : String(query));
      if (text.includes('SELECT "file_asset_id" AS id FROM "crm_attachment_bindings"')) {
        return [{ id: fileId }];
      }
      if (text.includes('FROM "crm_attachment_bindings"')) {
        return [{
          fileAssetId: fileId, objectType: "lead", objectId: "lead_1",
          contentHash, attachedAt: now.toISOString(), detachedAt: null
        }];
      }
      return [];
    },
    $executeRaw: async () => 1
  }, {
    get(target, prop) {
      if (prop === "fileAsset" || prop === "fileUploadSession") {
        throw new Error(`FORBIDDEN_DIRECT_PLATFORM_DELEGATE_${String(prop)}`);
      }
      return Reflect.get(target, prop, target);
    }
  });

  const principal = { tenantId: "t1", subjectId: "u1", audience: "operator" };
  let portCalls = 0;
  const runtime = createCrmAttachmentRuntime({
    files: {
      store: {},
      transaction: work => work(makeTrappedCoreTx()),
      runtimeConfig: async () => undefined,
      assertEnabled: async () => {},
      isUniqueConflict: () => false
    },
    fileAssets: {
      findAsset: async (_tx, query) => {
        portCalls++;
        assert.equal(query.tenantId, "t1");
        assert.equal(query.id, fileId);
        assert.equal(query.status, "active");
        return validAsset;
      }
    },
    authorize: async () => ({ revalidate: async () => {} }),
    audit: { recordCoreBusinessReceipt: async () => {} }
  });

  const listed = await runtime.list(principal, { objectType: "lead", objectId: "lead_1" }, { limit: 10 });
  assert.equal(portCalls, 1);
  assert.equal(listed.rows.length, 1);
  assert.equal(listed.rows[0].fileAssetId, fileId);

  // 独立来源返回被篡改的元数据（摘要不匹配）必须 fail closed
  const tamperedRuntime = createCrmAttachmentRuntime({
    files: {
      store: {},
      transaction: work => work(makeTrappedCoreTx()),
      runtimeConfig: async () => undefined,
      assertEnabled: async () => {},
      isUniqueConflict: () => false
    },
    fileAssets: {
      findAsset: async () => ({ ...validAsset, checksum: "c".repeat(64) })
    },
    authorize: async () => ({ revalidate: async () => {} }),
    audit: { recordCoreBusinessReceipt: async () => {} }
  });
  await assert.rejects(
    () => tamperedRuntime.list(principal, { objectType: "lead", objectId: "lead_1" }, { limit: 10 }),
    /附件冻结依据已变化/
  );
});

test("multimodal-core：文件与集成配置窄端口在纯 Core Native 下工作，并发漂移与错版本 fail closed", async () => {
  const { inspectAttachmentIn } = require(path.join(ROOT, "packages/multimodal-core/dist/attachments/shared.js"));
  const { PaymentConfigurations } = require(path.join(ROOT, "packages/multimodal-core/dist/integrations/payments/configuration.js"));
  const { MerchantVerificationConfigurations } = require(path.join(ROOT, "packages/multimodal-core/dist/integrations/merchant-verification/configuration.js"));

  const now = new Date("2026-12-19T12:00:00.000Z");
  const checksum = "b".repeat(64);
  const mmStaging = "t1/mm_file_1/blob";
  const mmNonce = "22222222-2222-4222-8222-222222222222";
  const activeAsset = {
    id: "mm_file_1", tenantId: "t1", businessModule: "multimodal", businessType: "order", businessId: "ord_1",
    fileName: "pod.jpg", fileExt: "jpg", mimeType: "image/jpeg", sizeBytes: 256,
    storageProvider: "s3_compatible", storageKey: `${mmStaging}.committed/${mmNonce}/${checksum}`, publicUrl: null,
    checksum, uploadScene: "multimodal_delivery", status: "active", uploadedBy: "u1",
    metadata: {
      fileUploadVersion: 2, fileContentVersion: 1, contentHash: checksum, stagingStorageKey: mmStaging
    },
    createdAt: now, updatedAt: now
  };

  const forbiddenTx = new Proxy({}, {
    get(_t, prop) { throw new Error(`FORBIDDEN_PLATFORM_TX_${String(prop)}`); }
  });

  // 1. inspectAttachmentIn 经 readFileAssetIn 成功闭环且不访问 tx.fileAsset
  let readCount = 0;
  const ok = await inspectAttachmentIn(
    {
      transaction: () => forbiddenTx,
      readFileAssetIn: async (_native, tenantId, fileId) => {
        readCount++;
        assert.equal(tenantId, "t1");
        assert.equal(fileId, "mm_file_1");
        return activeAsset;
      },
      holdActiveFileVersionIn: async () => {}
    },
    { native: { corePoolOnly: true }, tenantId: "t1" },
    "mm_file_1",
    async () => {},
    true
  );
  assert.equal(readCount, 3);
  assert.equal(ok.proof.fileId, "mm_file_1");

  // 2. 并发读取期间原文件变化必须 fail closed
  let calls = 0;
  await assert.rejects(
    () => inspectAttachmentIn(
      {
        transaction: () => forbiddenTx,
        readFileAssetIn: async () => (++calls === 1 ? activeAsset : { ...activeAsset, updatedAt: new Date("2026-12-19T12:01:00.000Z") })
      },
      { native: { corePoolOnly: true }, tenantId: "t1" },
      "mm_file_1",
      async () => {},
      false
    ),
    /原文件版本在读取期间变化/
  );

  // 3. PaymentConfigurations & MerchantVerificationConfigurations 经独立只读端口工作且错版本 fail closed
  const paymentRow = {
    id: "cfg_1", tenantId: "t1", capability: "payment", provider: "alipay",
    enabled: true, isDefault: true, settings: { appId: "app_123" },
    credentialsEncrypted: null, secretFields: [],
    lastTestStatus: "passed", lastTestMode: "live", lastTestAt: now, lastTestError: null,
    updatedAt: now
  };
  let assertEnabledCalls = 0;
  const integrationStub = {
    assertEnabledInTransaction: async () => { assertEnabledCalls++; }
  };
  const paymentConfigs = new PaymentConfigurations(integrationStub, {
    transaction: () => forbiddenTx,
    listConfigsIn: async () => [paymentRow],
    readConfigIn: async () => paymentRow
  });
  const catalog = await paymentConfigs.catalogIn({ native: {}, tenantId: "t1", store: {} });
  assert.equal(catalog.length, 1);
  assert.equal(catalog[0].id, "cfg_1");
  assert.equal(catalog[0].appId, "app_123");

  await paymentConfigs.currentIn(
    { native: {}, tenantId: "t1", store: {} },
    {
      tenantId: "t1", provider: "alipay", configurationId: "cfg_1",
      configurationVersion: now.toISOString(), appId: "app_123", merchantId: null
    },
    true
  );
  assert.equal(assertEnabledCalls, 1);

  await assert.rejects(
    () => paymentConfigs.currentIn(
      { native: {}, tenantId: "t1", store: {} },
      {
        tenantId: "t1", provider: "alipay", configurationId: "cfg_1",
        configurationVersion: "2026-12-19T11:00:00.000Z", appId: "app_123", merchantId: null
      },
      true
    ),
    /当前底座配置与企业商户绑定版本不符/
  );

  const merchantConfigs = new MerchantVerificationConfigurations(
    integrationStub,
    () => forbiddenTx,
    {
      listConfigs: async () => [paymentRow],
      findConfig: async () => paymentRow
    }
  );
  const mCatalog = await merchantConfigs.catalogIn({ native: {}, tenantId: "t1" });
  assert.equal(mCatalog.length, 1);
  await assert.rejects(
    () => merchantConfigs.assertCurrentIn(
      { native: {}, tenantId: "t1" },
      {
        provider: "alipay", configurationId: "cfg_1",
        configurationVersion: "2026-12-19T11:00:00.000Z", appId: "app_123", merchantId: null
      }
    ),
    /原支付配置版本已变化/
  );
});
