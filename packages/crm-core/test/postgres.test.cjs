'use strict';
/** PG17 的 CRM 服务与原收据实库自检。Auth 入口为明确夹具，当前用户、角色、成员和审计来自原公共表与同一事务。
 * 双 Schema 仅验证本地组合，完整 Auth、独立角色/RPC、模型、渠道及浏览器另验。
 * 本测试只创建 zelo_pg_pm_crm_* 库和本树任务 Client，finally 全部清理，不启动应用或读取环境文件。 */
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const cp = require('node:child_process'), os = require('node:os'), { randomUUID } = require('node:crypto');
const root = path.resolve(__dirname, '../../..'), temporary = path.join(root, 'output/.tmp/pg-04-crm/service-test');
const psql = process.env.CRM_PG_PSQL || 'psql', userName = os.userInfo().username, created = [], clients = [];
const execute = (db, input) => cp.execFileSync(psql, ['-X','-w','-h','127.0.0.1','-p','5432','-U',userName,'-d',db,'-v','ON_ERROR_STOP=1','-At'],
  { input, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: { PATH: process.env.PATH, PGCLIENTENCODING: 'UTF8', PGOPTIONS: '-c timezone=UTC' } });
function generateClient() {
  assert.equal(fs.existsSync(temporary), false); fs.mkdirSync(temporary, { recursive: true });
  let schema = fs.readFileSync(path.join(root, 'apps/platform-api/prisma/schema.prisma'), 'utf8');
  schema = schema.replace('output = "../generated/client"', 'output = "./client"\n  previewFeatures = ["multiSchema"]')
    .replace('provider = "postgresql"', 'provider = "postgresql"\n  schemas = ["public", "core_crm"]')
    .replace(/(^\s*(?:model|enum)\s+\w+\s*\{)([\s\S]*?)(^\})/gm, (_, head, body, end) => head + body + '\n  @@schema("public")\n' + end);
  const file = path.join(temporary, 'schema.prisma'); fs.writeFileSync(file, schema);
  cp.execFileSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'generate','--schema',file], {
    cwd: temporary, stdio: 'pipe', env: { ...process.env, DATABASE_URL: 'postgresql://offline:offline@127.0.0.1:1/rental_os_offline?schema=public',
      PRISMA_GENERATE_SKIP_AUTOINSTALL: 'true', PRISMA_HIDE_UPDATE_MESSAGE: 'true' } });
  return require(path.join(temporary, 'client'));
}
(async () => {
  try {
    const { PrismaClient } = generateClient(), { Sql } = require('@prisma/client/runtime/library');
    const { CrmError } = require('../dist/contracts');
    const { CrmSettingsService, initializeCrmConfiguration } = require('../dist/service');
    const { PostgresCrmRepository, createPostgresCrmExecution, readCrmPhysicalData } = require('../dist/postgres');
    const { CrmCustomerService } = require('../dist/customer-service'), { createPostgresCrmCustomerExecution } = require('../dist/customer-postgres');
    const { CrmLeadService } = require('../dist/lead-service'), { createPostgresCrmLeadExecution } = require('../dist/lead-postgres');
    const { bindCrmPlatformDataClient } = require('../dist/platform-data-port');
    const { createCrmPlatformData } = require('../../../apps/crm-api/dist/crm-platform-data');
    const { PlatformIdentityRepository } = require('@rental-os/platform-server');
    const { PlatformCoreAccess, createPlatformCoreAudit } = require('@rental-os/platform-core-host');
    const { postgresStructureFromMigrations } = require('@rental-os/platform-core-host/postgres-structure');
    const platform = fs.readFileSync(path.join(root, 'apps/platform-api/prisma/migrations/20261219000000_pg_public_foundation/migration.sql'),'utf8');
    const crm = fs.readFileSync(path.join(root, 'packages/crm-core/migrations/001-crm-pg17.sql'),'utf8');
    const publicTables = new Set(postgresStructureFromMigrations([platform]).map(table => table.name));
    for (const schema of ['public','core_crm']) {
      const name = 'zelo_pg_pm_crm_service_' + (schema === 'public' ? 'default' : 'custom') + '_' + process.pid;
      assert.equal(execute('postgres', "SELECT datname FROM pg_database WHERE datname='" + name + "';").trim(), '');
      execute('postgres', 'CREATE DATABASE "' + name + '";'); created.push(name); execute(name, platform);
      if (schema !== 'public') execute(name, 'CREATE SCHEMA "core_crm";'); execute(name, 'SET search_path = "' + schema + '";\n' + crm);
      const url = 'postgresql://' + encodeURIComponent(userName) + '@127.0.0.1:5432/' + name;
      const db = new PrismaClient({ datasources: { db: { url: url + '?schema=' + schema + '&connection_limit=4' } } });
      const publicDb = new PrismaClient({ datasources: { db: { url: url + '?schema=public&connection_limit=2' } } }); clients.push(db, publicDb);
      const [{ schema: publicSchema }] = await publicDb.$queryRaw`SELECT current_schema() AS schema`;
      const quote = value => '"' + value.replaceAll('"','""') + '"';
      // 测试宿主按原公共连接元数据定位公共表，保留同一物理事务；Core SQL 始终使用自身固定 search_path。
      const publicTransaction = tx => new Proxy(tx, { get(target, key) {
        if (key !== '$queryRaw' && key !== '$executeRaw') return Reflect.get(target, key, target);
        return (query, ...values) => { const parsed = Array.isArray(query) ? new Sql(query, values) : query;
          const strings = parsed.strings.map(part => part.replace(/\b(FROM|JOIN|INTO|UPDATE)\s+("[^"]+"|[a-zA-Z_][\w]*)/gi,
            (match, keyword, table) => publicTables.has(table.replaceAll('"','')) ? keyword + ' ' + quote(publicSchema) + '.' + quote(table.replaceAll('"','')) : match));
          return target[key](new Sql(strings, parsed.values)); };
      } });
      const data = createCrmPlatformData(), database = bindCrmPlatformDataClient(db, tx => data(publicTransaction(tx)));
      const originalIdentities = new PlatformIdentityRepository(database);
      const identities = { findUserById: (id, tx) => originalIdentities.findUserById(id, tx ? publicTransaction(tx) : undefined),
        findUserByIdInPostgresTransaction: (id, tx) => originalIdentities.findUserByIdInPostgresTransaction(id, publicTransaction(tx)) };
      const tenantId = randomUUID(), roleId = randomUUID();
      const aliceId = 'user_' + randomUUID().replaceAll('-',''), bobId = 'user_' + randomUUID().replaceAll('-','');
      await publicDb.tenant.create({ data: { id: tenantId, code: 'crm-' + schema, name: 'CRM PG 验证' } });
      await publicDb.role.create({ data: { id: roleId, tenantId, code: 'sales', name: 'PG销售', scope: "OPERATOR", enabledBusinessScopes: ['crm'], dataScope: "OWN" } });
      const permissions = ['crm:settings:manage', ...['read','create','update'].map(a => 'crm:customer:' + a),
        ...['read','create','update','follow','invalidate','restore'].map(a => 'crm:lead:' + a), ...['read','create','process'].map(a => 'crm:task:' + a)];
      for (const code of permissions) { const permissionId = randomUUID();
        await publicDb.permission.create({ data: { id: permissionId, code, name: code, module: 'crm' } });
        await publicDb.rolePermission.create({ data: { roleId, permissionId } }); }
      for (const id of [aliceId,bobId]) await publicDb.user.create({ data: { id, tenantId, roleId, account: id,
        displayName: id === aliceId ? 'Alice' : 'Bob', passwordHash: 'test-not-for-login', mustChangePassword: false } });
      await publicDb.$executeRaw`INSERT INTO "platform_tenant_core_grants" ("tenant_id","core_id",state,revision,"operation_id") VALUES (${tenantId},'crm','enabled',1,${randomUUID()})`;
      for (const id of [aliceId,bobId]) await publicDb.$executeRaw`INSERT INTO "platform_member_core_assignments" ("tenant_id","core_id","user_id",state,revision,"operation_id") VALUES (${tenantId},'crm',${id},'assigned',1,${randomUUID()})`;
      const alice = { tenantId, subjectId: aliceId, audience: 'operator' }, bob = { ...alice, subjectId: bobId }, audit = createPlatformCoreAudit();
      let revokeAtAudit = false;
      const record = async (tx, receipt) => { await audit.recordCoreBusinessReceipt(tx, { tenantId, userId: receipt.actorId, coreId: 'crm', targetType: 'crm-customer',
        targetId: receipt.customerId, operationId: receipt.operationId, revision: receipt.revision, fingerprint: receipt.fingerprint, state: receipt.action });
        if (revokeAtAudit) { revokeAtAudit = false; await publicDb.user.update({ where: { id: aliceId }, data: { isActive: false } }); } };
      const authorize = async (tx, principal, code) => { const observe = async () => {
        const user = await identities.findUserByIdInPostgresTransaction(principal.subjectId, tx);
        const [assignment] = await data(publicTransaction(tx)).readCurrentCrmAssignment([tenantId, principal.subjectId]);
        if (principal.audience !== 'operator' || principal.tenantId !== tenantId || !user || user.tenantId !== tenantId || !user.isActive
          || user.mustChangePassword || user.dataScope !== 'own' || !user.permissions.includes(code) || assignment?.state !== 'assigned') throw new CrmError('denied','当前账号、角色或 CRM 成员已失效');
        return JSON.stringify([user.id,user.tenantId,user.isActive,user.dataScope,user.permissions,String(assignment.revision)]); };
        const original = await observe(); return { tenantId, userId: principal.subjectId, scope: 'own', revalidate: async () => {
          if (await observe() !== original) throw new CrmError('denied','当前权限在交付前变化'); } }; };
      await database.$transaction(tx => initializeCrmConfiguration(new PostgresCrmRepository(tx, tenantId, async () => { throw Error('初始化不伪造修改收据'); }),
        alice, { timeZone: 'Asia/Shanghai', defaultCurrency: 'CNY' }), { isolationLevel: 'ReadCommitted' });
      const settings = new CrmSettingsService(createPostgresCrmExecution(database, {
        authorize: (tx, request) => authorize(tx, request.principal, 'crm:settings:manage'), audit: (tx, receipt) => audit.recordCoreBusinessReceipt(tx,
          { tenantId, userId: receipt.actorId, coreId: 'crm', targetType: 'crm-settings', targetId: tenantId, operationId: receipt.operationId,
            revision: receipt.settings.revision, fingerprint: receipt.fingerprint, state: receipt.action || 'configured' }) }));
      assert.equal((await settings.read(alice)).settings.pipelineVersion, 1);
      const settingInput = { operationId: randomUUID(), expectedRevision: 1, timeZone: 'UTC', defaultCurrency: 'USD' }, settingReceipt = await settings.update(alice, settingInput);
      assert.deepEqual(await settings.update(alice, settingInput), settingReceipt);
      const customers = new CrmCustomerService(createPostgresCrmCustomerExecution(database, {
        authorize: (tx, request) => authorize(tx, request.principal, 'crm:customer:' + request.action), audit: record }));
      const input = { operationId: randomUUID(), kind: 'organization', name: '测试客户', sourceId: 'manual', lifecycle: 'prospect', region: '', industry: '', tags: [] };
      const customerReceipt = await customers.create(alice, input); assert.deepEqual(await customers.create(alice, input), customerReceipt);
      assert.equal((await customers.read(alice, customerReceipt.customerId)).name, input.name);
      const list = await customers.list(alice, { search: '测试' }); assert.equal(list.total, 1); assert.equal(typeof list.total, 'number');
      await assert.rejects(customers.read(bob, customerReceipt.customerId), e => e.code === 'not_found');
      await assert.rejects(customers.create(alice, { ...input, name: '同键不同内容' }), e => e.code === 'operation_conflict');
      await assert.rejects(customers.create({ ...alice, tenantId: randomUUID() }, { ...input, operationId: randomUUID() }), e => e.code === 'denied');
      assert.throws(() => customers.create(alice, { ...input, operationId: randomUUID(), name: '空\0字节' }), e => e.name === 'ZodError');
      const update = { ...input, operationId: randomUUID(), expectedRevision: 1, name: '更新客户' }; delete update.kind;
      await customers.update(alice, customerReceipt.customerId, update);
      await assert.rejects(customers.update(alice, customerReceipt.customerId, { ...update, operationId: randomUUID() }), e => e.code === 'revision_conflict');
      const access = new PlatformCoreAccess({ requireNewBusiness: async () => { throw Error('本测试不伪造订阅许可'); } }, {
        requireRegistered: async core => { assert.equal(core, 'crm'); }, requireAvailable: async (core, tenant) => {
          assert.equal(core, 'crm'); const [grant] = await publicDb.$queryRaw`SELECT state FROM "platform_tenant_core_grants" WHERE "tenant_id"=${tenant} AND "core_id"=${core}`;
          if (grant?.state !== 'enabled') throw new CrmError('denied','当前 Core 授权不可用'); } });
      const leadAccess = Object.fromEntries(['requireMember','requireBusinessAdmission','requireNewBusiness','binding'].map(method => [method, (tx, ...args) => access[method](publicTransaction(tx), ...args)]));
      const leads = new CrmLeadService(createPostgresCrmLeadExecution({ database, users: identities, access: leadAccess, audit,
        authorize: async (tx, request) => ({ ...await authorize(tx, request.principal, 'crm:lead:' + request.action),
          readTenant: false, assignTenant: false, assign: false, readPool: false, claim: false, returnPool: false }) }));
      const leadInput = { operationId: randomUUID(), name: 'PG线索', kind: 'unknown', sourceId: 'manual', demand: '了解产品', nextContactAt: null };
      const leadReceipt = await leads.create(alice, leadInput); assert.deepEqual(await leads.create(alice, leadInput), leadReceipt);
      assert.equal((await leads.read(alice, leadReceipt.leadId)).name, leadInput.name); assert.equal((await leads.list(alice, {})).total, 1);
      await assert.rejects(leads.read(bob, leadReceipt.leadId), e => e.code === 'not_found');
      await assert.rejects(leads.create(alice, { ...leadInput, demand: '同键改变' }), e => e.code === 'operation_conflict');
      const rolledBackOperation = randomUUID(); revokeAtAudit = true;
      await assert.rejects(customers.create(alice, { ...input, operationId: rolledBackOperation, name: '末次撤权' }), e => e.code === 'denied');
      assert.equal((await db.$queryRaw`SELECT COUNT(*)::int AS count FROM "crm_customer_operations" WHERE "tenant_id"=${tenantId} AND "operation_id"=${rolledBackOperation}`)[0].count, 0);
      assert.equal((await db.$queryRaw`SELECT COUNT(*)::int AS count FROM "crm_customers" WHERE "tenant_id"=${tenantId}`)[0].count, 1);
      await publicDb.user.update({ where: { id: aliceId }, data: { isActive: true } });
      assert.equal((await customers.receipt(alice, customerReceipt.operationId)).status, 'recorded');
      assert.equal((await leads.receipt(alice, leadReceipt.operationId)).status, 'recorded');
      const physical = await readCrmPhysicalData(db); assert(physical?.sha256);
      const logs = await publicDb.operationLog.count({ where: { tenantId } }); assert.equal(logs, 4);
      console.log(JSON.stringify({ schema, physicalSha256: physical.sha256, customers: 1, leads: 1, auditRecords: logs,
        checked: ['真实服务读写','JSONB 对象','安全计数','同键原收据','异主及跨租户拒绝','修订冲突','空字节拒绝','末次撤权回滚'] }));
      await db.$disconnect(); await publicDb.$disconnect();
    }
  } finally {
    await Promise.all(clients.map(client => client.$disconnect()));
    for (const db of created) execute('postgres', 'DROP DATABASE "' + db + '";');
    for (const db of created) assert.equal(execute('postgres', "SELECT datname FROM pg_database WHERE datname='" + db + "';").trim(), '');
    if (fs.existsSync(temporary)) fs.rmSync(temporary, { recursive: true }); assert.equal(fs.existsSync(temporary), false);
    console.log(JSON.stringify({ droppedDatabases: created, temporaryRemoved: true }));
  }
})().catch(error => { console.error(error.stderr?.toString() || error); process.exitCode = 1; });
