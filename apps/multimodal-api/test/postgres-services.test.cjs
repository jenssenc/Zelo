'use strict';
const test = require('node:test');
// 独占 PG 库：真实平台登录/授权/绑定与 MM 服务；不插业务表、不构造成功权威。
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const cp = require('node:child_process'), os = require('node:os'), crypto = require('node:crypto'), Module = require('node:module');
require('reflect-metadata');
const root = path.resolve(__dirname, '../../..'), task = path.join(root, 'output/.tmp/pg-05-mm'), temporary = path.join(task, 'service-tests');
const base = process.env.MM_POSTGRES_PLATFORM_SOURCE, repository = 'https://github.com/jenssenc/Zelo';
const sessionTimeZone = 'Asia/Shanghai';
const psql = process.env.MM_POSTGRES_PSQL_BIN || (process.platform === 'darwin' ? '/Applications/Postgres.app/Contents/Versions/17/bin/psql' : 'psql'), username = os.userInfo().username;
const query = (database, sql) => cp.execFileSync(psql, ['-X', '-h', '127.0.0.1', '-p', '5432', '-U', username, '-d', database,
  '-v', 'ON_ERROR_STOP=1', '-q', '-At'], {input: sql, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024}).trim();
const id = () => crypto.randomUUID(), evidence = '仅本进程独占 PG17 库的原服务回归输入';
const originalResolve = Module._resolveFilename;
let installed, metadata, createdTemporary = false, createdTask = false;
const live = new Map();
Module._resolveFilename = function(specifier, parent, ...rest) {
  let result;
  if (installed && (specifier === '@rental-os/multimodal-core' || specifier.startsWith('@rental-os/multimodal-core/'))) {
    const suffix = specifier.slice('@rental-os/multimodal-core'.length), selected = metadata.exports[suffix ? '.' + suffix : '.'];
    const file = typeof selected === 'string' ? selected : selected?.default ?? selected?.require;
    if (!file) throw new Error('标准 MM 包缺少对应正式运行出口');
    result = path.resolve(installed, file);
  } else result = originalResolve.call(this, specifier, parent, ...rest);
  if (path.isAbsolute(result) && !fs.realpathSync(result).startsWith(root + path.sep)) throw new Error('服务依赖越出本任务树：' + result);
  return result;
};
// 在建库/生成标准包前确定退出清理；只删除本脚本独占资源，保留提供方目录。
async function releaseDatabase(database, client) {
  const errors = []; let absent = false;
  try { if (client) await client.$disconnect(); } catch (error) { errors.push(error); }
  finally {
    try { query('postgres', 'DROP DATABASE IF EXISTS "' + database + '" WITH (FORCE)'); }
    catch (error) { errors.push(error); }
    finally {
      try { absent = query('postgres', "SELECT datname FROM pg_database WHERE datname='" + database + "'") === ''; assert.equal(absent, true); }
      catch (error) { errors.push(error); }
    }
  }
  console.log(JSON.stringify({database, databaseDropped: absent, cleanupErrors: errors.length}));
  if (errors.length) throw new AggregateError(errors, '本库释放有未解决项');
  live.delete(database);
}
async function cleanup() {
  const errors = [];
  try {
    const results = await Promise.allSettled([...live].map(([database, client]) => releaseDatabase(database, client)));
    for (const result of results) if (result.status === 'rejected') errors.push(result.reason);
  } finally {
    try {
      if (createdTemporary && fs.existsSync(temporary)) {
        assert.equal(fs.realpathSync(temporary), temporary); assert.equal(fs.lstatSync(temporary).isSymbolicLink(), false);
        fs.rmSync(temporary, {recursive: true, force: true}); assert.equal(fs.existsSync(temporary), false);
        if (createdTask && fs.existsSync(task) && fs.readdirSync(task).length === 0) fs.rmdirSync(task);
      }
    } catch (error) { errors.push(error); }
    finally { Module._resolveFilename = originalResolve; }
    console.log(JSON.stringify({serviceTemporaryRemoved: !fs.existsSync(temporary), resolverRestored: Module._resolveFilename === originalResolve, cleanupErrors: errors.length}));
  }
  if (errors.length) throw new AggregateError(errors, '全部独占资源已逐项尝试清理');
}
async function prepare() {
  assert.match(base ?? '', /^[a-f0-9]{40}$/, '须显式选择已核平台源');
  assert.equal(fs.existsSync(temporary), false); if (!fs.existsSync(task)) {fs.mkdirSync(task, {recursive: true}); createdTask = true;} fs.mkdirSync(temporary); createdTemporary = true;
  const commit = cp.execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim();
  cp.execFileSync('git', ['diff', '--quiet', commit, '--', 'packages/multimodal-core', 'packages/core-contracts'], {cwd: root});
  const {readPlatformSourceFromGit, packPlatformSource} = require('@rental-os/core-contracts/platform-source');
  const {CORE_CONTRACT_VERSION, CORE_GUIDE_SOURCE_FILE} = require('@rental-os/core-contracts');
  const {createPublicPlatformDataPlan} = require('@rental-os/platform-api/data-plan');
  const source = await readPlatformSourceFromGit(root, {repository, commit: base}), archive = packPlatformSource(source);
  const versions = {platform: source.version, contract: CORE_CONTRACT_VERSION, node: process.versions.node, capabilities: {}};
  const platform = createPublicPlatformDataPlan();
  const guide = cp.execFileSync('git', ['show', base + ':' + CORE_GUIDE_SOURCE_FILE], {cwd: root, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024});
  const {packMultimodalPackage} = require(path.join(root, 'packages/multimodal-core/dist/package'));
  const core = packMultimodalPackage({directory: path.join(root, 'packages/multimodal-core'), source: {repository, commit},
    sourceDirectory: 'packages/multimodal-core', platformSource: {repository, commit: base}, platformTask: guide, host: versions});
  const {readCoreArchive} = require('@rental-os/core-contracts/archive');
  const {prepareCoreInstall} = require('@rental-os/core-contracts/install');
  const installations = path.join(temporary, 'installations'); fs.mkdirSync(installations);
  installed = prepareCoreInstall(core.bytes, core.sha256, installations, versions, core.manifest).directory;
  metadata = JSON.parse(fs.readFileSync(path.join(installed, 'package.json'), 'utf8'));
  const lock = {lockVersion: 1, platform: {versions, source: {repository, commit: base}, sha256: archive.sha256, data: platform.data},
    cores: [{manifest: core.manifest, sha256: core.sha256}]};
  const {createCoreMigrationDeployment, writeCoreMigrationDeployment} = require('@rental-os/core-contracts/deployment');
  const platformRoot = path.resolve(path.dirname(require.resolve('@rental-os/platform-api/data-plan')), '..');
  const files = createCoreMigrationDeployment({lock, cores: new Map([['multimodal', readCoreArchive(core.bytes, core.sha256).files]]),
    platform: platform.migrationNames.map((name, at) => ({name, sql: fs.readFileSync(path.resolve(platformRoot, platform.data.migrations[at].file))}))});
  const deployment = path.join(temporary, 'deployment'); writeCoreMigrationDeployment(deployment, files);
  const runtimeFiles = ['@rental-os/platform-contracts', '@rental-os/core-contracts', '@rental-os/platform-server', '@rental-os/ai-native-server/task-steps'].map(specifier => {
    const file = fs.realpathSync(require.resolve(specifier)); return {specifier, file, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
  });
  console.log(JSON.stringify({stage: '标准包及原迁移组合', coreCommit: commit, coreSha256: core.sha256, coreFiles: core.fileCount,
    platformSource: base, platformSha256: archive.sha256, runtimeFiles, publication: 'not_executed',
    runtimeState: runtimeFiles.some(item => item.file.startsWith(path.join(root, 'output/.tmp') + path.sep)) ? 'candidate_only' : 'local_workspace', migrations: [...files.keys()].filter(file => file.endsWith('/migration.sql'))}));
  return {lock, deployment, manifest: core.manifest};
}

// 只有完整宿主会构造服务身份登记器，单独装配领域服务无法发现字段超限。
async function initializeHost(lock, connection, database, schema) {
  const {NestFactory} = require('@nestjs/core');
  const {PlatformDatabaseClient} = require('@rental-os/platform-api/database');
  const {PLATFORM_SERVICE_IDENTITIES} = require('@rental-os/platform-server/service-identities');
  const {multimodalApplicationModule} = require(path.join(root, 'apps/multimodal-api/dist/app.module'));
  const environment = {DATABASE_URL: connection, PLATFORM_DATA_SOURCE: 'postgresql', NODE_ENV: 'test',
    AUTH_TOKEN_SECRET: crypto.randomBytes(32).toString('hex')};
  const previous = new Map(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  try {
    const app = await NestFactory.create(multimodalApplicationModule(lock), {rawBody: true, logger: false, abortOnError: false});
    try {
      // 在权限登记前确认宿主独立连接池也选用了本次临时库和目标 Schema。
      const [target] = await app.get(PlatformDatabaseClient).$queryRaw`SELECT current_database() AS db, current_schema() AS namespace`;
      assert.deepEqual(target, {db: database, namespace: schema});
      app.setGlobalPrefix('api');
      await app.init();
      const identities = app.get(PLATFORM_SERVICE_IDENTITIES);
      for (const operation of ['carrier.query', 'carrier.logistics.original', 'carrier.logistics.outbound']) {
        assert.equal(identities.registered('POST', '/integrations/services/multimodal/' + operation + '/v1'), true, operation);
      }
    } finally {
      await app.close();
    }
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function runSchema(schema, prepared) {
  const database = 'zelo_pg_pm_mm_service_' + schema + '_' + process.pid;
  let client;
  assert.equal(query('postgres', "SELECT datname FROM pg_database WHERE datname='" + database + "'"), '');
  query('postgres', 'CREATE DATABASE "' + database + '"'); live.set(database, null);
  query('postgres', 'ALTER DATABASE "' + database + '" SET timezone TO ' + "'Asia/Shanghai'");
  const connection = 'postgresql://' + encodeURIComponent(username) + '@127.0.0.1:5432/' + database + '?schema=' + schema + '&connection_limit=3&pool_timeout=10&connect_timeout=5';
  const stages = [], step = async (name, work) => {const result = await work(); stages.push(name); console.log(JSON.stringify({schema, step: name, status: 'passed'})); return result;};
  try {
    const migrated = cp.spawnSync(process.execPath, [path.join(root, 'node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--schema', path.join(prepared.deployment, 'schema.prisma')],
      {cwd: prepared.deployment, encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024, env: {...process.env, DATABASE_URL: connection, PRISMA_HIDE_UPDATE_MESSAGE: '1'}});
    assert.equal(migrated.status, 0, migrated.stderr + migrated.stdout);
    assert.equal(query(database, 'SET search_path TO "' + schema + '"; SELECT COUNT(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'), '3');
    const {PlatformDatabaseClient} = require('@rental-os/platform-api/database'), queries = [];
    client = new PlatformDatabaseClient({datasources: {db: {url: connection}}, log: [{level: 'query', emit: 'event'}]}); live.set(database, client);
    client.$on('query', item => queries.push(item.query));
    await client.$transaction(async native => {
      const rows = await native.$queryRawUnsafe('SHOW timezone');
      assert.equal(rows[0].TimeZone, sessionTimeZone);
      console.log(JSON.stringify({schema, nativeSessionTimeZone: rows[0].TimeZone}));
    });
    const writes = () => queries.filter(sql => ['INSERT', 'UPDATE', 'DELETE'].includes(sql.trimStart().match(/^[A-Za-z]+/)?.[0].toUpperCase())).length;
    const {initializePublicPlatform, PlatformAuthenticationRepository, PlatformAuthService, PlatformManagementService,
      TenantAppearanceProfileService, AccountAppearanceService, runWithRequestIdentity} = require('@rental-os/platform-server');
    const {PlatformClientAuthService} = require('@rental-os/platform-server/client-auth'), {ConfigService} = require('@nestjs/config');
    const {RoleScope} = require('@rental-os/platform-contracts'), {corePermissionCode} = require('@rental-os/core-contracts');
    const config = new ConfigService({AUTH_TOKEN_SECRET: crypto.randomBytes(32).toString('hex'), NODE_ENV: 'test', PLATFORM_DATA_SOURCE: 'postgresql'});
    const identity = new PlatformAuthenticationRepository(client), appearance = new TenantAppearanceProfileService(client), accountAppearance = new AccountAppearanceService(client);
    const operatorAuth = new PlatformAuthService(identity, config, appearance, accountAppearance, client), clientAuth = new PlatformClientAuthService(identity, config, appearance, accountAppearance, client);
    const password = () => 'Pg17-' + crypto.randomBytes(16).toString('hex'), initialPassword = password();
    await step('正式 SaaS 初始化', () => initializePublicPlatform(client, initialPassword));
    async function login(type, tenantCode, account, originalPassword) {
      const service = type === 'client' ? clientAuth : operatorAuth;
      let response = type === 'client' ? await service.clientLogin({tenantCode, account, password: originalPassword}) : await service.login({tenantCode, account, password: originalPassword});
      const input = {currentPassword: originalPassword, newPassword: password()};
      response = type === 'client' ? await service.clientChangePassword('Bearer ' + response.accessToken, input) : await service.changePassword('Bearer ' + response.accessToken, input);
      const context = await service.resolveAccessContext('Bearer ' + response.accessToken); assert.ok(context); assert.equal(context.user.mustChangePassword, false);
      const user = context.user, who = {tenantId: user.tenantId, userId: user.id, audience: type, accessSession: context.accessSession,
        isSaasAdmin: Boolean(user.isSaasAdmin), isPlatformAdmin: user.isPlatformAdmin, permissions: user.permissions, dataScope: user.dataScope,
        ...(user.organizationId ? {organizationId: user.organizationId} : {})};
      return {user, principal: {tenantId: user.tenantId, subjectId: user.id, audience: type}, run: work => runWithRequestIdentity(who, work)};
    }
    const saas = await step('真实 SaaS 登录改密', () => login('operator', 'platform', 'admin', initialPassword));
    const {composeMultimodalApplication} = require(path.join(root, 'apps/multimodal-api/dist/assembly'));
    const composed = composeMultimodalApplication(client, prepared.lock), {service} = composed.multimodal;
    const management = composed.application.management, members = management.management.service, binding = management.bindings.service, admission = management.admission.service;
    const create = new PlatformManagementService(client), code = 'mm_' + schema;
    const tenant = await step('真实租户创建', () => saas.run(() => create.createTenant({tenantCode: code, tenantName: 'PG17 MM 服务回归租户', adminAccount: 'owner', adminDisplayName: '本库租户管理员'})));
    const administrator = await step('租户管理员原登录改密', () => login('operator', code, 'owner', tenant.temporaryPassword));
    await step('完整宿主初始化、权限登记和承运商服务身份操作注册', () => initializeHost(prepared.lock, connection, database, schema));
    await step('正式部署准入', () => saas.run(() => admission.change(saas.principal, {coreId: 'multimodal', state: 'accepting', operationId: id(), expectedRevision: 0})));
    await step('正式租户 Core 授权', () => saas.run(() => members.changeTenantGrant(saas.principal, {coreId: 'multimodal', tenantId: tenant.tenant.tenantId, state: 'enabled', operationId: id(), expectedRevision: 0})));
    const businessPermissions = prepared.manifest.permissions.filter(item => !['supervision', 'onboarding', 'platform-operations', 'transport-public'].includes(item.resource)).map(item => corePermissionCode('multimodal', item));
    const customerPermissions = ['multimodal:orders:self', 'multimodal:waybills:self', 'multimodal:operations:read',
      'multimodal:profile:read', 'multimodal:profile:manage'];
    const saveRole = (code, permissions) => administrator.run(() => create.saveRole({code, name: '本库 ' + code, scope: RoleScope.Operator, permissions, buttonPermissions: [], dataScope: 'own', enabledBusinessScopes: [], isActive: true}));
    const businessRole = await saveRole('MM_BUSINESS', businessPermissions), customerRole = await saveRole('MM_CUSTOMER', customerPermissions), users = [];
    for (const [name, role] of [['business', businessRole], ['customer', customerRole], ['other', customerRole]]) users.push(await administrator.run(() => create.saveUser({account: name, displayName: '本库 ' + name,
      ...(name === 'customer' ? {phone: '18000000002'} : {}), roleIds: [role.id], isActive: true, isPlatformAdmin: false})));
    const [business, customer, other] = await Promise.all(users.map((user, at) => login(at ? 'client' : 'operator', code, user.account, user.temporaryPassword)));
    for (const who of [administrator, business, customer, other]) await administrator.run(() => members.changeMemberAssignment(administrator.principal, {coreId: 'multimodal', userId: who.user.id, state: 'assigned', expectedRevision: 0, operationId: id()}));
    await step('正式成员分配及 Core 绑定', () => administrator.run(() => binding.bind(administrator.principal, {coreId: 'multimodal', expectedRevision: 0, operationId: id()})));
    const physical = await require('@rental-os/multimodal-core/data').readMultimodalPhysicalData(client); assert.equal(physical.sha256, 'f1cb2939ad7bc6397702b6ada47632836c54cd45237b7dcb450c589536749f4c');
    await businessFlow({schema, client, prepared, service, business, customer, other, administrator, saas, create, admission, tenant, businessRole, businessPermissions, queries, writes, step});
    console.log(JSON.stringify({schema, serviceStages: stages, physicalSha256: physical.sha256, result: 'passed'}));
  } finally { await releaseDatabase(database, client); }
}

async function applicationFlow({service, business, customer, administrator, other}, enterprise) {
  const review = service.accountApplications, applicant = review.applicant;
  const send = command => customer.run(() => applicant.submit(customer.principal, command));
  const check = command => administrator.run(() => review.review(administrator.principal, applicationNo, command));
  const submission = {operationId: id(), applicantType: 'individual', entityName: '本库客户', contactName: '本库客户',
    phone: '18000000002', businessSummary: '申请本人货物运输服务', serviceCode: enterprise.creditCode};
  const first = await send(submission);
  assert.equal(first.status, 'recorded');
  const {applicationNo} = first.value;
  assert.deepEqual(await send(submission), first);
  const duplicate = await send({...submission, operationId: id()});
  assert.equal(duplicate.status, 'existing');
  assert.equal(duplicate.operationId, submission.operationId);
  await assert.rejects(send({...submission, contactName: '其他人'}), error => error.code === 'operation_conflict');
  await assert.rejects(other.run(() => applicant.progress(other.principal, submission.operationId)),
    error => ['denied', 'state_conflict', 'not_found', 'operation_conflict'].includes(error.code));
  assert.equal((await other.run(() => applicant.page(other.principal))).rows.length, 0);
  const returned = await check({operationId: id(), expectedRevision: 1, action: 'return', reason: 'business', evidence});
  assert.equal(returned.value.state, 'returned');
  const amended = await send({...submission, operationId: id(), previous: {applicationNo, revision: 2},
    businessSummary: '申请本人货物公铁联运服务'});
  assert.equal(amended.value.applicationNo, applicationNo);
  assert.equal(amended.value.revision, 3);
  const approval = await check({operationId: id(), expectedRevision: 3, action: 'approve', evidence});
  assert.equal(approval.value.state, 'approved');
  assert.deepEqual((await administrator.run(() => review.lookup(administrator.principal, applicationNo, approval.operationId))).receipt, approval);
  const previous = await customer.run(() => applicant.version(customer.principal, submission.operationId, 1));
  assert.deepEqual([previous.currentRevision, previous.submitted.businessSummary], [4, submission.businessSummary]);
  const queue = await business.run(() => review.registrations(business.principal, enterprise.id));
  assert.equal(queue.rows.length, 1);
  assert.equal(queue.rows[0].applicationNo, applicationNo);
  return {applicationNo, revision: approval.value.revision};
}

async function customerProfileFlow({service, customer, other, queries}, enterpriseId, partyId) {
  const profile = service.customerProfile, verification = service.customerVerification;
  const mine = work => customer.run(() => work(customer.principal));
  const before = await mine(p => profile.account(p));
  assert.equal(before.businessContact.canEdit, true);
  const change = {operationId: id(), expectedRevision: String(before.businessContact.revision),
    changes: {businessContact: {nickname: '本库收货联系人', businessEmail: 'contact@example.invalid'}}};
  const saved = await mine(p => profile.saveAccountProfile(p, change));
  const afterSave = queries.length;
  assert.deepEqual(await mine(p => profile.saveAccountProfile(p, change)), saved);
  assert.deepEqual(await mine(p => profile.originalReceipt(p, change.operationId, 'account')), {status: 'recorded', receipt: saved});
  await assert.rejects(other.run(() => profile.originalReceipt(other.principal, change.operationId, 'account')), error => error.code === 'denied');
  await assert.rejects(mine(p => profile.saveAccountProfile(p, {...change, operationId: id()})), error => error.code === 'revision_conflict');
  const updated = await mine(p => profile.account(p));
  assert.equal(updated.businessContact.revision, before.businessContact.revision + 1);
  assert.equal(updated.businessContact.nickname, change.changes.businessContact.nickname);
  assert.deepEqual(updated.fields, before.fields);

  // 本套件未配置对象存储。核准开户只赋予本人查询资格，不能代替认证或文件版本持有。
  const {rows} = await mine(p => verification.mine(p));
  assert.equal(rows.length, 1);
  const subject = rows[0];
  assert.deepEqual([subject.enterpriseId, subject.partyId, subject.kind], [enterpriseId, partyId, 'individual']);
  assert.deepEqual([subject.latest, subject.fileReady, subject.canSubmit], [null, false, false]);
  assert.deepEqual((await other.run(() => verification.mine(other.principal))).rows, []);
  const command = {operationId: id(), enterpriseId, partyId, partyRevision: subject.partyRevision, expectedRevision: 0,
    documents: [{kind: 'personal_identity', fileId: 'file_' + crypto.randomBytes(16).toString('hex')}]};
  await assert.rejects(mine(p => verification.submit(p, command)), error => error.code === 'state_conflict');
  assert.equal((await mine(p => verification.lookup(p, command.operationId, false))).status, 'unavailable');
  // 重放、旧版本和缺原件各参加一次写事务。仅允许确保租户锁存在的幂等语句。
  const mutations = queries.slice(afterSave).filter(sql => /^\s*(INSERT|UPDATE|DELETE|MERGE)\b/i.test(sql));
  assert.equal(mutations.length, 3);
  for (const sql of mutations) {
    assert.match(sql, /^INSERT INTO "multimodal_tenant_locks" .* ON CONFLICT \(tenant_id\) DO NOTHING$/i);
  }
}

async function businessFlow(input) {
  const {client, service, business, customer, other, administrator, saas, create, admission, tenant, businessRole, businessPermissions, queries, writes, step} = input;
  const call = work => business.run(work), customerCall = work => customer.run(work), adminCall = work => administrator.run(work);
  const beforeMissing = writes(), missing = await call(() => service.receipt(business.principal, id()));
  assert.equal(missing.status, 'unavailable'); assert.equal(writes(), beforeMissing);
  const submitted = await step('企业原服务提交', () => call(() => service.submit(business.principal, {operationId: id(), legalName: '本库星川物流',
    creditCode: '91330100MA00000001', contactName: '本库办理人', contactPhone: '18000000001', evidence})));
  const enterpriseId = submitted.enterprise.id;
  const reviewed = await adminCall(() => service.review(administrator.principal, enterpriseId, {operationId: id(), expectedRevision: submitted.enterprise.revision, decision: 'approve', note: evidence}));
  const activated = await step('原审核及当前企业管理员启用', () => adminCall(() => service.activate(administrator.principal, enterpriseId,
    {operationId: id(), expectedRevision: reviewed.enterprise.revision, administratorId: business.user.id, evidence})));
  assert.equal(activated.enterprise.state, 'active');
  const application = await step('本人递件、重试防重、跨账号拒绝、退补核准及原件回查', () => applicationFlow(input, activated.enterprise));
  const party = await call(() => service.directory.saveParty(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, application, kind: 'customer', entityKind: 'individual',
    legalName: '本库客户', registrationCode: null, contactName: '本库客户', contactPhone: '18000000002', address: '仅本库测试地址', serviceScopes: [], evidence}));
  await call(() => service.directory.decideParty(business.principal, enterpriseId, party.party.id, {operationId: id(), expectedRevision: party.party.revision, state: 'active', evidence}));
  const member = await call(() => service.directory.setCustomerMember(business.principal, enterpriseId, party.party.id,
    {operationId: id(), expectedRevision: 0, userId: customer.user.id, role: 'administrator', active: true, evidence}));
  await step('按核准原件建档、核对账号与成员原收据、确认开通', async () => {
    const accounts = service.accountApplications;
    assert.equal((await call(() => accounts.registrations(business.principal, enterpriseId))).rows.length, 0);
    const page = await call(() => accounts.customers(business.principal, enterpriseId, {offset: 0, limit: 10}));
    assert.equal(page.rows[0].source, 'application');
    assert.equal(page.rows[0].identity.maskedPhone, '***0002');
    const candidates = await adminCall(() => accounts.choices(administrator.principal, application.applicationNo, application.revision));
    assert.equal(candidates.rows[0].sourceOperationId, member.operationId);
    const bind = {operationId: id(), expectedRevision: application.revision, sourceOperationId: member.operationId, evidence};
    const bound = await adminCall(() => accounts.confirmBinding(administrator.principal, application.applicationNo, bind));
    assert.equal(bound.value.state, 'bound');
    assert.deepEqual(await adminCall(() => accounts.confirmBinding(administrator.principal, application.applicationNo, bind)), bound);
    const mine = await customerCall(() => accounts.applicant.page(customer.principal));
    const progress = await customerCall(() => accounts.applicant.progress(customer.principal, mine.rows[0].operationId));
    assert.deepEqual(progress.customerOpening, {state: 'current', role: 'administrator'});
  });
  await step('本人业务资料防重及旧版本拒写、认证主体隔离及缺文件服务拒绝',
    () => customerProfileFlow(input, enterpriseId, party.party.id));
  const qualification = await call(() => service.directory.saveQualification(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, partyId: null,
    category: 'business-license', title: '仅本库主体及 road 范围输入', certificateNumber: 'PG-MM-TEST', issuer: '本库测试输入', scopes: ['road'], validFrom: '2020-01-01', validUntil: null, validityNote: evidence, evidence}));
  await call(() => service.directory.verifyQualification(business.principal, enterpriseId, qualification.qualification.id, {operationId: id(), expectedRevision: qualification.qualification.revision, decision: 'verify', evidence}));
  const account = await call(() => service.directory.saveAccount(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, partyId: null,
    accountName: activated.enterprise.legalName, bankName: '本库测试银行', accountNumber: '0000012345', currency: 'CNY', evidence}));
  await call(() => service.directory.verifyAccount(business.principal, enterpriseId, account.account.id, {operationId: id(), expectedRevision: account.account.revision, decision: 'verify', evidence}));
  const now = Date.now(), iso = offset => new Date(now + offset).toISOString(), past = iso(-86400000), due = iso(7 * 86400000);
  const limits = {cargoDescription: '本库一般货物', maximumWeightTonnes: null, maximumVolumeM3: null, containerTypes: [], dangerousGoods: 'not_supported', temperatureRequirements: '', evidence};
  const node = async (title, nodeType) => {
    const saved = await adminCall(() => service.transportResources.save(administrator.principal, {operationId: id(), expectedRevision: 0, enterpriseId: null, title,
      data: {kind: 'node', nodeType, region: '本库区域', address: title, modes: ['road'], operatorName: '本库节点', operatingHours: '本库约定窗口', handlingConditions: evidence,
        latitude: null, longitude: null, coordinateSystem: null, limits}, source: {origin: 'enterprise_report', method: 'manual', provider: '本库人工回归输入', observedAt: iso(-120000),
        evidence, externalReference: null, confirmation: 'unconfirmed', confirmedAt: null}}));
    const published = await adminCall(() => service.transportResources.decide(administrator.principal, saved.record.id, {operationId: id(), expectedRevision: saved.record.revision, action: 'publish', evidence}));
    return {id: published.record.id, version: published.record.publishedVersion};
  };
  const originNode = await node('本库起点', 'factory'), destinationNode = await node('本库终点', 'delivery');
  const address = (name, node) => ({region: '本库区域', address: name, contactName: '本库联系人', contactPhone: '18000000003', node});
  const origin = address('本库起点', originNode), destination = address('本库终点', destinationNode), cargoId = id();
  const payload = {kind: 'transport', cargo: [{lineId: cargoId, title: '本库一般货物', category: '普通货物', unit: 'tonne', quantity: '1', weightTonnes: '1', volumeM3: null,
    cargoSaleValue: null, declaredValue: null, dangerousGoods: 'no', coldChain: 'no', oversize: 'no', specialRequirements: '', evidence}], origin, destination,
    readyFrom: iso(3600000), readyUntil: iso(7200000), requestedArrivalAt: iso(14400000), serviceRoute: null, preferredModes: ['road'], servicePreferences: []};
  const draft = await customerCall(() => service.orders.demands.save(customer.principal, {operationId: id(), expectedRevision: 0, payload, evidence}));
  const demandId = draft.records[0].id, demand = await customerCall(() => service.orders.get(customer.principal, 'demand', demandId, 'customer'));
  const invitation = await step('客户原需求提交及真实事件交接', () => customerCall(() => service.orders.demands.submit(customer.principal, demandId,
    {operationId: id(), expectedRevision: demand.value.revision, targetEnterpriseId: null, evidence})));
  const rootShare = invitation.records.find(item => item.kind === 'share'), submittedDemand = invitation.records.find(item => item.kind === 'demand');
  const projectSegmentId = id(), fullScopeId = id(), includedScopeId = id();
  const boundary = {from: originNode, to: destinationNode, fromAt: payload.readyFrom, untilAt: payload.requestedArrivalAt, boundaryEvidence: evidence};
  const configured = await step('客户原服务确认 SINGLE_LEAD 与结构化范围', () => customerCall(() => service.orders.projects.configure(customer.principal,
    {operationId: id(), demandId, sourceShareId: rootShare.id, expectedDemandRevision: submittedDemand.revision, expectedShareRevision: rootShare.revision,
      expectedProjectRevision: 0, mode: 'SINGLE_LEAD', coordinator: null, segments: [{...boundary, id: projectSegmentId, title: '本库原 road 项目段', mode: 'road'}],
      services: [{...boundary, id: fullScopeId, title: '本库唯一全程范围', category: 'full_transport', segmentId: null, serviceCode: null, includedInScopeId: null},
        {...boundary, id: includedScopeId, title: '本库包含 road 范围', category: 'transport_segment', segmentId: projectSegmentId, serviceCode: null, includedInScopeId: fullScopeId}], evidence})));
  const scopedShare = configured.records.find(item => item.kind === 'share' && item.state === 'open'), projectId = configured.projects[0].id;
  assert.ok(scopedShare);
  const assigned = await step('原范围正式派单', () => adminCall(() => service.orders.demands.assign(administrator.principal, scopedShare.id,
    {operationId: id(), expectedRevision: scopedShare.revision, enterpriseIds: [enterpriseId], evidence})));
  const shareId = scopedShare.id, inquiry = assigned.records.find(item => item.kind === 'inquiry'), inquiryId = inquiry.id;
  const received = await step('企业受理生成原合同', () => call(() => service.orders.quotes.receive(business.principal, enterpriseId, inquiryId,
    {operationId: id(), expectedRevision: inquiry.revision, customerId: party.party.id, evidence})));
  const orderId = received.records.find(item => item.kind === 'order').id;
  const page = await call(() => service.orders.page(business.principal, {kind: 'inquiry', enterpriseId}, 'enterprise'));
  assert.equal(page.total, 1); assert.equal(page.rows[0].value.id, inquiryId);
  await client.$transaction(async native => {
    const repo = require('@rental-os/multimodal-core/postgres').createPostgresMultimodalRepository(native, tenant.tenant.tenantId);
    const {OrdersQuery} = require(path.join(installed, 'dist/orders/contracts'));
    for (const [kind, expected] of [['demand', demandId], ['share', shareId]]) {
      const result = await repo.orders.page(OrdersQuery.parse({kind}), {kind: 'enterprise', enterpriseId}); assert.equal(result.total, 1); assert.equal(result.rows[0].value.id, expected);
    }
  }, {isolationLevel: 'ReadCommitted'});

  const charge = await call(() => service.billing.saveCharge(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, code: 'PG_ROAD', name: '本库原 road 收费项',
    category: 'transport', serviceScope: 'road', revenueAccount: 'PG-TEST-SALES', expenseAccount: 'PG-TEST-COST', evidence}));
  await call(() => service.billing.changeChargeState(business.principal, enterpriseId, charge.billing.value.id, {operationId: id(), expectedRevision: charge.billing.value.revision, state: 'active', evidence}));
  const tax = await call(() => service.billing.saveTax(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, baseVersionId: null, code: 'PG_TAX', name: '本库税务版本',
    sellerPartyId: null, taxpayerIdentity: '本库测试身份', taxCategory: '本库测试运输', treatment: 'standard', rate: '0.09', rounding: 'half_up', validFrom: past, validUntil: null, evidence}));
  await call(() => service.billing.changeTaxState(business.principal, enterpriseId, tax.billing.value.id, {operationId: id(), expectedRevision: tax.billing.value.revision, decision: 'publish', evidence}));
  const pricing = await call(() => service.billing.saveRule(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, baseVersionId: null, code: 'PG_RULE', name: '本库原收费规则',
    direction: 'sales', chargeDefinitionId: charge.billing.value.id, taxProfileId: tax.billing.value.id, currency: 'CNY', unit: 'fixed', quantityScale: 0, quantityRounding: 'half_up', quantityIncrement: '1',
    volumetricKgPerCubicMetre: null, storage: null, pricing: {kind: 'fixed', amount: '1000'}, minimumAmount: null, priceBasis: 'exclusive', amountRounding: 'half_up', validFrom: past, validUntil: null, evidence}));
  await call(() => service.billing.changeRuleState(business.principal, enterpriseId, pricing.billing.value.id, {operationId: id(), expectedRevision: pricing.billing.value.revision, decision: 'publish', evidence}));
  const measurements = {quantity: null, weightTonnes: null, actualWeightKg: null, volumeCubicMetres: null, distanceKm: null, storageStart: null, storageEnd: null, evidence};
  const billingInput = {lineId: 'transport_fee', ruleId: pricing.billing.value.id, measurements};
  const calculation = await step('原计费服务及发布快照', () => call(() => service.billing.calculate(business.principal, enterpriseId, {direction: 'sales', lines: [billingInput]})));
  assert.equal(calculation.status, 'ready'); assert.ok(calculation.totals);
  const quote = await call(() => service.orders.quotes.save(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, inquiryId, customerId: party.party.id, customerUserId: customer.user.id,
    baseQuoteId: null, validUntil: iso(86400000), planSummary: evidence, promisedArrivalAt: payload.requestedArrivalAt, collectionAccountId: account.account.id,
    terms: {paymentMode: 'monthly', paymentMilestones: [{code: 'DUE', title: '本库原月结节点', gate: 'due', amount: calculation.totals.gross, dueAt: due, terms: evidence}],
      invoiceAgreement: evidence, lossAndCompensation: evidence, insuranceArrangement: '本库未购买外部保险', customerSignatureRequired: false, enterpriseSignatureRequired: false, completionCondition: evidence},
    lines: [{lineId: 'transport_fee', title: '本库原收费', demandLineIds: [cargoId], routeReferences: [], billingInput,
      contractPricing: {kind: 'fixed_total', quantityReduction: 'keep_original_total', dueAt: due, evidence}}]}));
  const quoteId = quote.records[0].id;
  const ready = await call(() => service.orders.quotes.submit(business.principal, enterpriseId, quoteId, {operationId: id(), expectedRevision: quote.records[0].revision, couponIds: [], evidence}));
  const published = await call(() => service.orders.quotes.review(business.principal, enterpriseId, quoteId, {operationId: id(), expectedRevision: ready.records[0].revision, decision: 'approve', evidence}));
  const share = await customerCall(() => service.orders.get(customer.principal, 'share', shareId, 'customer'));
  const acceptanceCommand = {operationId: id(), expectedRevision: published.records[0].revision, expectedShareRevision: share.value.revision, evidence};
  await step('客户接受真实报价及原合同', () => customerCall(() => service.orders.quotes.accept(customer.principal, quoteId, acceptanceCommand)));
  const contract = await call(() => service.orders.get(business.principal, 'order', orderId, 'enterprise', enterpriseId));
  assert.equal(contract.value.state, 'customer_confirmed'); assert.equal(contract.value.acceptedQuote.id, quoteId);
  const customerContract = await customerCall(() => service.orders.get(customer.principal, 'order', orderId, 'customer'));
  assert.equal(customerContract.value.gateProjection.contract, 'effective');
  const beforeAcceptance = writes();
  assert.equal((await customerCall(() => service.orders.quotes.observeAcceptance(customer.principal, quoteId, acceptanceCommand))).status, 'recorded');
  assert.equal(writes(), beforeAcceptance);

  const segmentId = projectSegmentId, flowId = id(), cargo = [{lineId: cargoId, unit: 'tonne', quantity: '1'}];
  const project = await customerCall(() => service.orders.projects.lookup(customer.principal, rootShare.id)); assert.equal(project.status, 'configured');
  const plan = await call(() => service.transportPlans.projects.plans.save(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0,
    projectId, expectedProjectRevision: project.project.revision, basePlanId: null,
    segments: [{id: segmentId, title: '本库 road 段', from: originNode, to: destinationNode, mode: 'road', departureFrom: payload.readyFrom, departureUntil: payload.readyUntil,
      arrivalUntil: payload.requestedArrivalAt, handlingEvidence: evidence}], flows: [{id: flowId, title: '本库批次流', segmentId, sources: [], cargo}],
    bindings: [{orderId, orderRevision: contract.value.revision, quoteId, quoteVersion: contract.value.quoteVersion,
      scopeId: contract.value.projectScope.scopeId, scopeRevision: contract.value.projectScope.scopeRevision, flowIds: [flowId]}], evidence}));
  const planId = plan.records[0].id;
  await call(() => service.transportPlans.projects.plans.confirm(business.principal, enterpriseId, planId, {operationId: id(), expectedRevision: plan.records[0].revision, orderIds: [orderId], evidence}));
  const commission = await call(() => service.transportPlans.commissions.save(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, orderId, planId, segmentId,
    arrangement: 'self', supplierPartyId: null, baseCommissionId: null, cargo, pricingLines: [], evidenceRequirements: evidence, responsibility: evidence, evidence}));
  const commissionId = commission.records[0].id;
  await step('原确认计划及自营执行依据', () => call(() => service.transportPlans.commissions.issue(business.principal, enterpriseId, commissionId,
    {operationId: id(), expectedRevision: commission.records[0].revision, evidence})));
  const confirmedPlan = await call(() => service.transportPlans.projects.plan(business.principal, enterpriseId, planId));
  const issuedCommission = await call(() => service.transportPlans.get(business.principal, enterpriseId, 'commission', commissionId));
  const waybillCommand = {operationId: id(), expectedRevision: 0, orderId, flowId, commissionId, number: 'PG-MM-ORIGINAL',
    projectExecution: {projectId, orderId, planId, planVersion: confirmedPlan.version, flowId,
      basis: {kind: 'commission', id: commissionId, version: issuedCommission.value.version}},
    cargo: [{...cargo[0], title: '本库一般货物', packaging: '本库测试包装', weightTonnes: '1', volumeM3: null, pieces: null, containerIds: [], containerType: null}],
    sender: origin, receiver: destination, airChargeableWeightKg: null, chargeableWeightEvidence: null, evidence};
  await call(() => service.waybills.lifecycle.prepareCreation(business.principal, enterpriseId, waybillCommand));
  const created = await step('真实运单草稿服务写入', () => call(() => service.waybills.lifecycle.save(business.principal, enterpriseId, waybillCommand)));
  const waybillId = created.records[0].id, waybill = await call(() => service.waybills.get(business.principal, enterpriseId, 'waybill', waybillId));
  assert.equal(waybill.value.number, waybillCommand.number); assert.equal(waybill.value.state, 'draft');
  const beforeOriginal = writes(), original = await call(() => service.waybills.lifecycle.observeCreation(business.principal, enterpriseId, waybillCommand));
  assert.equal(original.status, 'recorded'); assert.equal(original.receipt.operationId, waybillCommand.operationId); assert.equal(writes(), beforeOriginal);
  assert.equal((await call(() => service.waybills.lifecycle.observeCreation(business.principal, enterpriseId, {...waybillCommand, operationId: id()}))).status, 'unknown');
  assert.equal(writes(), beforeOriginal);
  await assert.rejects(other.run(() => service.orders.get(other.principal, 'order', orderId, 'customer')), error => error.code === 'denied');
  await assert.rejects(call(() => service.billing.calculate(business.principal, enterpriseId, {direction: 'sales', lines: [{...billingInput, ruleId: id()}]})), error => error.code === 'not_found');
  const unpublished = await call(() => service.billing.saveRule(business.principal, enterpriseId, {operationId: id(), expectedRevision: 0, baseVersionId: null,
    code: 'PG_UNPUBLISHED', name: '本库尚无发布快照的计费版本', direction: 'sales', chargeDefinitionId: charge.billing.value.id,
    taxProfileId: tax.billing.value.id, currency: 'CNY', unit: 'fixed', quantityScale: 0, quantityRounding: 'half_up', quantityIncrement: '1',
    volumetricKgPerCubicMetre: null, storage: null, pricing: {kind: 'fixed', amount: '1000'}, minimumAmount: null, priceBasis: 'exclusive',
    amountRounding: 'half_up', validFrom: past, validUntil: null, evidence}));
  const unavailable = await call(() => service.billing.calculate(business.principal, enterpriseId, {direction: 'sales', lines: [{...billingInput, ruleId: unpublished.billing.value.id}]}));
  assert.equal(unavailable.status, 'incomplete'); assert.equal(unavailable.lines[0].status, 'unavailable'); assert.equal(unavailable.totals, null);
  const readOnly = businessPermissions.filter(code => !['multimodal:waybills:manage', 'multimodal:orders:manage', 'multimodal:plans:manage'].includes(code));
  await adminCall(() => create.saveRolePermissions(businessRole.id, readOnly));
  await assert.rejects(call(() => service.waybills.lifecycle.save(business.principal, enterpriseId, {...waybillCommand, operationId: id(), number: 'REJECTED'})), error => error.code === 'denied');
  const readAfterRevocation = writes();
  assert.equal((await call(() => service.waybills.lifecycle.observeCreation(business.principal, enterpriseId, waybillCommand))).status, 'recorded'); assert.equal(writes(), readAfterRevocation);
  await saas.run(() => admission.change(saas.principal, {coreId: 'multimodal', state: 'stopped', expectedRevision: 1, operationId: id()}));
  await assert.rejects(call(() => service.waybills.page(business.principal, enterpriseId, {kind: 'waybill'})));
  assert.equal((await call(() => service.waybills.lifecycle.observeCreation(business.principal, enterpriseId, waybillCommand))).status, 'recorded');
  console.log(JSON.stringify({schema: input.schema, contractId: orderId, waybillId, originalOperationId: waybillCommand.operationId,
    originalReceiptAfterWriteRevocation: true, stoppedAdmissionDeniedBusiness: true, unpublishedPrice: 'unavailable_line/incomplete_total', missingPricingVersion: 'not_found', otherCustomerDenied: true,
    serviceBoundary: '原月结合同与自营运单草稿；未伪造实物收货、调度、支付、保险或外部签署', sqlQueries: queries.length}));
}

async function main() {
  let failure;
  try { const prepared = await prepare(); for (const schema of ['public', 'core_multimodal']) await runSchema(schema, prepared); }
  catch (error) { failure = error; }
  finally { try { await cleanup(); } catch (error) { failure = failure ? new AggregateError([failure, error], '服务验证及清理均有错误') : error; } }
  if (failure) throw failure;
}
test('MM 原身份、准入与绑定下的双 schema 非 UTC 合同和运单服务', {timeout: 300000}, main);
