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
      'multimodal:profile:read', 'multimodal:profile:manage', 'multimodal:settlements:self', 'multimodal:invoices:self'];
    const saveRole = (code, permissions) => administrator.run(() => create.saveRole({code, name: '本库 ' + code, scope: RoleScope.Operator, permissions, buttonPermissions: [], dataScope: 'own', enabledBusinessScopes: [], isActive: true}));
    const businessRole = await saveRole('MM_BUSINESS', businessPermissions), customerRole = await saveRole('MM_CUSTOMER', customerPermissions), users = [];
    for (const [name, role] of [['business', businessRole], ['customer', customerRole], ['other', customerRole]]) users.push(await administrator.run(() => create.saveUser({account: name, displayName: '本库 ' + name,
      ...(name === 'customer' ? {phone: '18000000002'} : {}), roleIds: [role.id], isActive: true, isPlatformAdmin: false})));
    const [business, customer, other] = await Promise.all(users.map((user, at) => login(at ? 'client' : 'operator', code, user.account, user.temporaryPassword)));
    for (const who of [administrator, business, customer, other]) await administrator.run(() => members.changeMemberAssignment(administrator.principal, {coreId: 'multimodal', userId: who.user.id, state: 'assigned', expectedRevision: 0, operationId: id()}));
    await step('正式成员分配及 Core 绑定', () => administrator.run(() => binding.bind(administrator.principal, {coreId: 'multimodal', expectedRevision: 0, operationId: id()})));
    const physical = await require('@rental-os/multimodal-core/data').readMultimodalPhysicalData(client);
    assert.equal(physical.version, '0.2.1');
    assert.equal(physical.sha256, 'f1cb2939ad7bc6397702b6ada47632836c54cd45237b7dcb450c589536749f4c');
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

function action(expectedRevision) {
  return {operationId: id(), expectedRevision, evidence};
}
const recorded = (receipt, kind) => {
  const row = receipt.records.find(item => item.kind === kind);
  assert.ok(row, '原收据须含 ' + kind);
  return row;
};
const nowIso = () => new Date().toISOString();
const occurrence = originalReference => ({occurredAt: nowIso(), source: 'direct_record', originalReference, evidence});
const measurement = (net, measuredAt, externalReference) => ({net, gross: null, tare: null, weightUnit: 'tonne', volumeM3: null,
  measuredAt, source: '地磅', externalReference, evidence});

async function scheduleRoadTrip({service, business, step}, {call, enterpriseId, iso, past, due, limits, originNode, destinationNode}) {
  const {resourceSafety, transportResources, waybills} = service, {principal} = business;
  const source = {origin: 'self_owned', method: 'manual', provider: '本库星川物流', observedAt: iso(-180000), confirmedAt: iso(-175000),
    confirmation: 'confirmed', externalReference: null, evidence};
  async function resource(resourceType, identifier) {
    const {record} = await call(() => transportResources.save(principal, {operationId: id(), expectedRevision: 0, enterpriseId, title: identifier, source,
      data: {kind: 'resource', resourceType, registry: '星川物流车队', identifier, operatorPartyId: null, controlBasis: 'owned', controlEvidence: evidence,
        qualificationEvidence: evidence, qualificationValidUntil: due, specification: '公路普货', availableFrom: past, availableUntil: due, limits,
        capacities: resourceType === 'road_vehicle' ? [{unit: 'tonne', confirmed: '1', declared: '1'}] : []}}));
    const published = await call(() => transportResources.decide(principal, record.id, {...action(record.revision), action: 'publish'}));
    return {id: record.id, version: published.record.publishedVersion};
  }
  async function safety(title, data, decision = 'activate') {
    const saved = await call(() => resourceSafety.save(principal, {operationId: id(), expectedRevision: 0, enterpriseId, title, data, source}));
    const {safety: confirmed} = await call(() => resourceSafety.decide(principal, saved.safety.id,
      {...action(saved.safety.revision), action: decision, occurredAt: null, reviewInspection: null}));
    if (data.kind === 'inspection') assert.equal(confirmed.data.evaluation.outcome, 'passed');
    return {id: confirmed.id, version: confirmed.revision};
  }
  const vehicle = await resource('road_vehicle', '浙A83219'), driver = await resource('road_driver', '本库驾驶员');
  const standard = await safety('营运前检查', {kind: 'standard', purpose: 'resource_safety', cargoCategories: [], modes: ['road'],
    criteria: [{code: 'ready', title: '出车准备检查', valueType: 'pass_fail', unit: '项', minimum: null, maximum: null, required: true,
      samplesRequired: 1, method: '逐项核实'}], samplingMethod: '全检', validFrom: past, validUntil: due, authorityEvidence: evidence});
  for (const reference of [vehicle, driver]) {
    const target = {kind: 'transport', reference};
    const plan = await safety('当日安全检查', {kind: 'plan', target, standard, nextDueAt: due, intervalDays: null, ownerUserId: business.user.id, instruction: evidence});
    await safety('检查记录', {kind: 'inspection', target, plan, performedAt: iso(-150000), performedBy: '本库检查员', responsiblePartyId: null,
      professionalEvidence: evidence, observations: [{code: 'ready', unit: '项', values: ['pass'], evidence}], evaluation: null}, 'record');
  }
  const policy = await safety('公路工时规则', {kind: 'driver_policy', maximumDutyMinutes24h: 600, maximumDrivingMinutes24h: 480,
    minimumRestMinutesBeforeDuty: 480, validFrom: past, validUntil: due, authorityEvidence: evidence});
  const loadFrom = iso(-60000);
  const rest = (from, until) => safety('驾驶员休息记录', {kind: 'driver_work', driver, phase: 'actual', activity: 'rest', from, until,
    verified: true, verifier: '本库检查员', verificationEvidence: evidence}, 'record');
  const saveTrip = async number => recorded(await call(() => waybills.trips.save(principal, enterpriseId, {operationId: id(), number, expectedRevision: 0,
    assignment: {mode: 'road', vehicle, trailer: null, drivers: [{resource: driver, policy}]}, from: originNode, to: destinationNode,
    loadFrom, departureAt: iso(3700000), arrivalAt: iso(10800000), releaseUntil: iso(13800000), actualCarrierPartyId: null,
    carrierAuthorization: evidence, sourceEvidence: evidence, observedAt: iso(-62000)})), 'trip');
  const schedule = trip => call(() => waybills.trips.schedule(principal, enterpriseId, trip.id, action(trip.revision)));
  const split = iso(-10 * 3600000);
  await rest(iso(-25 * 3600000), split);
  const trip = await saveTrip('XC-公路-01');
  await assert.rejects(schedule(trip), /工作|休息|时段/);
  // 连续休息只到本趟装货起点。实装和发车稍后发生，仍须按本趟整班工时复核。
  await rest(split, loadFrom);
  const receipt = await step('公路司机连续休息、车辆检查及运力预留', () => schedule(trip));
  await assert.rejects(schedule(await saveTrip('XC-公路-02')), /重叠趟次/);
  return {vehicle, trip: recorded(receipt, 'trip')};
}

async function roadTransport(input, shipment) {
  const {service, business, step} = input, {principal} = business;
  const {transportPlans, waybills} = service;
  const {call, enterpriseId, orderId, projectId, planId, contract, quoteId, waybill, cargo, cargoId, originNode} = shipment;
  const waybillId = waybill.value.id, {vehicle, trip} = await scheduleRoadTrip(input, shipment);
  const balance = async () => (await call(() => transportPlans.projects.ledger(principal, enterpriseId, projectId))).ledger.balances[0];
  const receivedAt = nowIso();
  const receipt = {operationId: id(), projectId, planId, orderId, expectedOrderRevision: contract.value.revision, node: originNode,
    cargo: cargo[0], batchTitle: '首批', receivedAt, measurement: measurement('1', receivedAt, '衡-01'), evidence};
  await step('唯一首接、原号复核及超量拒绝', async () => {
    const receive = command => call(() => transportPlans.projects.cargo.receive(principal, enterpriseId, command));
    const result = await receive(receipt);
    assert.deepEqual(await receive(receipt), result);
    await assert.rejects(receive({...receipt, operationId: id()}), /首段分配量/);
    assert.equal((await balance()).received, '1');
  });
  const [choice] = (await call(() => waybills.cargoOptions(principal, enterpriseId, waybillId))).rows;
  assert.equal(choice.available, '1');
  const assignment = {...action(waybill.value.revision), tripId: trip.id, expectedTripRevision: trip.revision,
    allocations: [{positionId: choice.positionId, expectedRevision: choice.revision, lineId: cargoId, quantity: '1'}],
    capacities: [{target: vehicle, unit: 'tonne', quantity: '1'}]};
  const planned = await call(() => waybills.lifecycle.assign(principal, enterpriseId, waybillId, assignment));
  assert.equal((await balance()).reserved, '1');
  const load = net => {
    const event = occurrence('装载-01');
    return call(() => waybills.lifecycle.load(principal, enterpriseId, waybillId, {...action(recorded(planned, 'waybill').revision), occurrence: event,
      measurements: [{lineId: cargoId, measurement: measurement(net, event.occurredAt, '装载磅单')}]}));
  };
  await step('超装拒绝及按原安排装载', async () => {
    await assert.rejects(load('1.1'), /超装/);
    await load('1');
    assert.equal((await balance()).inCustody, '1');
  });
  const departure = {...action(trip.revision), occurrence: occurrence('发车单')};
  const depart = () => call(() => waybills.trips.depart(principal, enterpriseId, trip.id, departure));
  const departed = await depart();
  assert.deepEqual(await depart(), departed);
  assert.equal((await balance()).inCustody, '1');
  const arrived = await call(() => waybills.trips.arrive(principal, enterpriseId, trip.id,
    {...action(recorded(departed, 'trip').revision), occurrence: occurrence('到达单')}));
  const finish = () => call(() => waybills.trips.finish(principal, enterpriseId, trip.id, action(recorded(arrived, 'trip').revision)));
  await assert.rejects(finish(), /未结束运单/);
  assert.equal((await balance()).delivered, '0');
  await step('成交原收据、订舱筛选与承运单按运单及原号回查', async () => {
    const accepted = await call(() => service.orders.acceptance.read(principal, enterpriseId, orderId, {expectedOrderRevision: contract.value.revision}));
    assert.equal(accepted.status, 'recorded');
    assert.equal(accepted.confirmed.quoteId, quoteId);
    for (const bookingType of ['schedule', 'railway_bulk']) {
      const bookings = await call(() => waybills.page(principal, enterpriseId, {kind: 'booking', bookingType}));
      assert.equal(bookings.total, 0);
    }
    const original = {operationId: id(), mode: 'road', documentType: 'road_original', issuer: '本库星川物流', number: 'XC08343',
      issuedAt: nowIso(), evidence, allocations: [{waybillId, cargo}], parentDocumentId: null};
    const register = () => call(() => waybills.documents.register(principal, enterpriseId, original));
    const saved = await register();
    assert.deepEqual(await register(), saved);
    const documents = await call(() => waybills.carrierDocuments(principal, enterpriseId, waybillId));
    assert.deepEqual(documents.rows.map(row => row.id), [recorded(saved, 'document').id]);
    const found = await call(() => waybills.page(principal, enterpriseId, {kind: 'waybill', search: original.number}));
    assert.equal(found.total, 1);
    assert.equal(found.rows[0].value.id, waybillId);
  });
  return {balance, finish};
}

async function signDeliveries(input, shipment, {balance, finish}) {
  const {service, business, customer, other, writes, step} = input, {principal} = business;
  const {call, customerCall, enterpriseId, orderId, contract, waybill, cargoId, destination, due} = shipment;
  const {exceptions} = service, {deliveries} = exceptions, waybillId = waybill.value.id;
  const validFrom = nowIso();
  const delegated = await customerCall(() => deliveries.grantAuthority(customer.principal, null, {operationId: id(), orderId,
    expectedOrderRevision: contract.value.revision, signerName: destination.contactName, signerUserId: customer.user.id, lineIds: [cargoId],
    validFrom, validUntil: due, basis: 'contract_receiver', authorityEvidence: evidence, customerSignedBy: destination.contactName,
    customerSignedAt: validFrom, identityEvidence: evidence}));
  const original = recorded(delegated, 'authority');
  const authority = {authorityId: original.id, expectedAuthorityRevision: original.revision};
  const fulfillment = () => customerCall(() => exceptions.fulfillment(customer.principal, null, orderId));
  async function handOver(quantity, label) {
    const [option] = (await call(() => exceptions.deliveryOptions(principal, enterpriseId, orderId, waybillId))).rows;
    const [position] = option.positions;
    assert.equal(position.lineId, cargoId);
    const offered = await call(() => deliveries.offer(principal, enterpriseId, {operationId: id(), waybillId,
      expectedWaybillRevision: option.waybillRevision, occurredAt: nowIso(), evidence,
      lines: [{positionId: position.positionId, expectedRevision: position.revision, quantity}]}));
    const batch = recorded(offered, 'delivery');
    const confirm = (actor, command) => actor.run(() => deliveries.confirm(actor.principal, null, batch.id, command));
    function signature(revision) {
      const signedAt = nowIso();
      return {...action(revision), ...authority, signedAt, signatureEvidence: evidence, identityEvidence: evidence,
        lines: [{positionId: position.positionId, delivered: quantity, refused: '0', shortage: '0', damagedDelivered: '0',
          measurement: measurement(quantity, signedAt, label), evidence}]};
    }
    await assert.rejects(confirm(customer, signature(batch.revision)), {code: 'state_conflict'});
    const released = await call(() => deliveries.issueRelease(principal, enterpriseId, batch.id, {...action(batch.revision), ...authority}));
    const page = await customerCall(() => exceptions.deliveryPreparation(customer.principal, null, batch.id));
    assert.equal(page.delivery.id, batch.id);
    assert.equal(page.lines[0].quantity, quantity);
    const command = signature(recorded(released, 'delivery').revision);
    await assert.rejects(confirm(other, command), {code: 'denied'});
    const signed = await confirm(customer, command);
    assert.equal(recorded(signed, 'delivery').state, 'confirmed');
    const before = writes();
    const observed = await customerCall(() => exceptions.readReceipt(customer.principal, null, command.operationId));
    assert.deepEqual(observed.receipt, signed);
    assert.equal(writes(), before);
    assert.deepEqual(await confirm(customer, command), signed);
    return batch.id;
  }
  await step('首批放货前拒签、错人拒签、本人签收及原号恢复', () => handOver('0.4', '签收1'));
  const partial = await balance();
  assert.equal(partial.delivered, '0.4');
  assert.equal(partial.inCustody, '0.6');
  assert.equal((await fulfillment()).fulfillmentComplete, false);
  const finalDelivery = await step('剩余货量签收及重放', () => handOver('0.6', '签收2'));
  const settled = await balance();
  assert.equal(settled.delivered, '1');
  assert.equal(settled.inCustody, '0');
  assert.equal(settled.received, '1');
  await finish();
  assert.equal((await fulfillment()).fulfillmentComplete, true);
  const status = await call(() => exceptions.fulfillment(principal, enterpriseId, orderId));
  assert.equal(status.quantitySettled, true);
  assert.equal(status.fulfillmentComplete, true);
  return finalDelivery;
}

async function verifySettlement(input, shipment, deliveryId) {
  const {service, business, customer, other, step} = input, {principal} = business;
  const {call, customerCall, enterpriseId, orderId, accountId, partyId} = shipment;
  const {charges, statements, customer: account, money} = service.settlements;
  const prepare = {operationId: id(), source: {kind: 'order', id: orderId, lineId: 'transport_fee'}, evidence};
  const prepareFee = () => call(() => charges.prepare(principal, enterpriseId, prepare));
  const prepared = await prepareFee(), draft = prepared.settlement.value;
  assert.equal(draft.state, 'draft');
  assert.deepEqual(draft.amounts, {net: '1000.00', tax: '90.00', gross: '1090.00'});
  assert.deepEqual(await prepareFee(), prepared);
  const fee = (await call(() => charges.decide(principal, enterpriseId, draft.id, {...action(draft.revision), decision: 'confirm'}))).settlement.value;
  assert.equal(fee.state, 'confirmed');
  const lines = [{chargeId: fee.id, amount: fee.amounts.gross}];
  await step('企业及本人双边确认账单、跨账号拒绝', async () => {
    const statement = (await call(() => statements.save(principal, enterpriseId, {...action(0), counterpartyId: partyId,
      direction: 'receivable', currency: 'CNY', lines, replacesId: null}))).settlement.value;
    const sent = (await call(() => statements.submit(principal, enterpriseId, statement.id, action(statement.revision)))).settlement.value;
    const owner = (await call(() => statements.confirm(principal, enterpriseId, statement.id, {...action(sent.revision),
      side: 'owner', confirmedName: fee.seller.legalName, confirmedAt: nowIso()}))).settlement.value;
    assert.equal(owner.state, 'pending');
    const list = await call(() => statements.page(principal, enterpriseId, {businessId: orderId}));
    assert.deepEqual(list.rows.map(item => item.id), [statement.id]);
    const read = actor => actor.run(() => account.getStatement(actor.principal, enterpriseId, partyId, statement.id));
    assert.equal((await read(customer)).revision, owner.revision);
    await assert.rejects(read(other), error => ['denied', 'not_found'].includes(error.code));
    const approval = action(owner.revision);
    const agree = () => customerCall(() => account.confirmStatement(customer.principal, enterpriseId, partyId, statement.id, approval));
    const agreement = await agree();
    assert.deepEqual(await agree(), agreement);
    assert.equal((await read(customer)).state, 'confirmed');
  });
  await step('收款待核与未知结果禁止核销，确认后按原号核销一次', async () => {
    const payment = {operationId: id(), expectedRevision: 0, kind: 'receipt', amount: fee.amounts.gross, counterpartyId: partyId,
      accountId, currency: 'CNY', business: fee.business, actualPayer: fee.buyer.legalName, actualPayee: fee.seller.legalName,
      occurredAt: nowIso(), voucherEvidence: evidence};
    const save = () => call(() => money.save(principal, enterpriseId, payment));
    const receipt = await save(), saved = receipt.settlement.value;
    assert.equal(saved.state, 'pending');
    assert.deepEqual(await save(), receipt);
    const allocation = {operationId: id(), movementId: saved.id, lines, evidence};
    const allocate = command => call(() => money.allocate(principal, enterpriseId, command));
    const verify = (revision, decision, bankReference) => call(() => money.verify(principal, enterpriseId, saved.id,
      {...action(revision), decision, bankReference}));
    await assert.rejects(allocate(allocation), {code: 'state_conflict'});
    const unclear = (await verify(saved.revision, 'unknown', null)).settlement.value;
    assert.equal(unclear.state, 'unknown');
    await assert.rejects(allocate(allocation), {code: 'state_conflict'});
    const verified = await verify(unclear.revision, 'confirm', '本库已核流水-1');
    assert.equal(verified.settlement.value.state, 'confirmed');
    const allocated = await allocate(allocation);
    assert.deepEqual(await allocate(allocation), allocated);
    await assert.rejects(allocate({...allocation, operationId: id()}), {code: 'state_conflict'});
    const {balance} = await call(() => money.get(principal, enterpriseId, saved.id));
    assert.equal(balance.allocatedAmount, fee.amounts.gross);
    assert.equal(balance.availableAmount, '0.00');
  });
  await step('按最后一批签收确认未税收入，拒绝超额确认', async () => {
    const preview = () => call(() => service.settlementRevenuePerformance.get(principal, enterpriseId, fee.id));
    const performance = await preview();
    assert.equal(performance.status, 'ready');
    assert.equal(performance.availableNet, fee.amounts.net);
    assert.equal(performance.options[0].basis.source.id, deliveryId);
    const command = {operationId: id(), chargeId: fee.id, performanceId: deliveryId, amountNet: performance.availableNet,
      recognizedAt: nowIso(), evidence};
    const recognize = input => call(() => charges.recognize(principal, enterpriseId, input));
    await assert.rejects(recognize({...command, operationId: id(), amountNet: fee.amounts.gross}), {code: 'state_conflict'});
    const revenue = await recognize(command);
    assert.equal(revenue.settlement.value.amountNet, '1000.00');
    assert.deepEqual(await recognize(command), revenue);
    assert.equal((await preview()).availableNet, '0.00');
  });
  return fee;
}

async function verifyCustomerEvaluation({service, business, customer, other}, {customerCall, orderId, contract}, deliveryId) {
  const original = await customerCall(() => service.exceptions.get(customer.principal, null, 'delivery', deliveryId));
  const source = {kind: 'transport', orderId, orderRevision: contract.value.revision,
    deliveryId, deliveryRevision: original.value.revision};
  const preparation = await customerCall(() => service.customerEvaluations.prepare(customer.principal, source));
  assert.equal(preparation.userId, customer.user.id);
  const command = {operationId: id(), source, scores: {cargoCondition: 9, delivery: 8, packaging: null, service: 9},
    explanation: '对原第二批已交付货物评价，包装维度不适用'};
  const submitted = await customerCall(() => service.customerEvaluations.submit(customer.principal, command));
  assert.deepEqual(await customerCall(() => service.customerEvaluations.submit(customer.principal, command)), submitted);
  const observed = await customerCall(() => service.customerEvaluations.receipt(customer.principal, command.operationId));
  assert.equal(observed.status, 'recorded');
  assert.deepEqual(observed.receipt, submitted);
  const value = await customerCall(() => service.customerEvaluations.get(customer.principal, submitted.evaluationId));
  assert.equal(value.scores.packaging, null);
  assert.equal(value.deliveredAt, original.value.signature.signedAt);
  const history = await customerCall(() => service.customerEvaluations.history(customer.principal,
    {kind: source.kind, orderId, deliveryId}));
  assert.equal(history.total, 1);
  assert.deepEqual(history.rows[0], value);
  await assert.rejects(other.run(() => service.customerEvaluations.get(other.principal, submitted.evaluationId)), {code: 'denied'});
  await assert.rejects(business.run(() => service.customerEvaluations.submit(business.principal, command)), {code: 'denied'});
  await assert.rejects(customerCall(() => service.customerEvaluations.submit(customer.principal, {...command, explanation: '改动原号内容'})), {code: 'operation_conflict'});
}

async function verifyInvoiceQuota({service, business, customer, other}, {call, customerCall, enterpriseId, partyId}, fee) {
  const {invoices} = service, {principal} = business;
  const basis = await call(() => invoices.basis.prepare(principal, enterpriseId, fee.id));
  const party = (value, taxpayerIdentity) => ({...value, taxpayerIdentity, addressAndPhone: '', bankDetails: ''});
  const header = {seller: party(basis.seller, basis.sellerTaxpayerIdentity), buyer: party(basis.buyer, '本库个人'), currency: 'CNY',
    invoiceType: 'digital_ordinary', channel: '本库人工登记', mergeBasis: '单笔运输', agencyEvidence: null};
  const approval = await call(() => invoices.basis.confirm(principal, enterpriseId, {operationId: id(), chargeId: fee.id,
    expectedChargeRevision: basis.chargeRevision, expectedVersion: 0, sourceFingerprint: basis.sourceFingerprint, header,
    serviceName: basis.serviceName, unit: basis.unit, quantity: basis.quantity, tax: basis.tax, priceBasis: basis.priceBasis, eligible: basis.amounts, evidence}));
  assert.equal(approval.invoice.value.version, 1);
  const options = actor => actor.run(() => invoices.customer.options(actor.principal, enterpriseId, partyId, fee.business));
  const quota = async () => (await options(customer)).charges[0].quota;
  await assert.rejects(options(other), error => ['denied', 'not_found'].includes(error.code));
  assert.deepEqual((await quota()).available, fee.amounts);
  const amounts = {net: '600.00', tax: '54.00', gross: '654.00'};
  const apply = command => customerCall(() => invoices.customer.submit(customer.principal, enterpriseId, partyId, command));
  const commands = [0, 1].map(() => ({operationId: id(), lines: [{chargeId: fee.id, amounts}], evidence}));
  const requests = await Promise.all(commands.map(apply));
  assert.notEqual(requests[0].recordId, requests[1].recordId);
  assert.deepEqual(await apply(commands[0]), requests[0]);
  const listed = await call(() => invoices.requests.page(principal, enterpriseId, {chargeId: fee.id}));
  assert.equal(listed.total, 2);
  assert.deepEqual((await quota()).available, fee.amounts);
  // 两笔申请都能提交，只有企业核准时才按原费用占额，两笔合计超过价税上限。
  const decide = (requestId, revision, decision, externalReference = null) => call(() => invoices.requests.decide(principal,
    enterpriseId, requestId, {...action(revision), decision, externalReference}));
  const results = await Promise.allSettled(requests.map(row => decide(row.recordId, row.revision, 'approve')));
  const approved = results.filter(result => result.status === 'fulfilled');
  assert.equal(approved.length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'state_conflict');
  const ticket = approved[0].value.invoice.value;
  assert.equal(ticket.state, 'approved');
  const issued = (await decide(ticket.id, ticket.revision, 'start_external', '本库人工受理引用-01')).invoice.value;
  const pending = (await decide(ticket.id, issued.revision, 'unknown')).invoice.value;
  assert.equal(pending.state, 'unknown');
  assert.ok(issued.externalOperationId);
  assert.equal(pending.externalOperationId, issued.externalOperationId);
  await assert.rejects(decide(ticket.id, pending.revision, 'withdraw'), {code: 'state_conflict'});
  const held = await quota();
  assert.deepEqual(held.reserved, amounts);
  assert.deepEqual(held.available, {net: '400.00', tax: '36.00', gross: '436.00'});
}

async function verifyCloseout({service, business}, {call, enterpriseId}, fee) {
  const {closeout} = service.settlements, {principal} = business;
  const preview = await call(() => closeout.get(principal, enterpriseId, fee.business));
  const {current} = preview;
  assert.equal(current.fulfillmentComplete, true);
  assert.equal(current.financialState, 'open');
  assert.equal(current.invoicesComplete, false);
  assert.equal(current.balances[0].recognizedNet, '1000.00');
  assert.equal(current.balances[0].outstandingGross, '0.00');
  assert.equal(preview.movementUses[0].allocated, '1090.00');
  assert.equal(preview.movementUses[0].undisposed, '0.00');
  // 申请只占用可申请额度。没有取得真实税票时，已核销款项依然有全额待开义务。
  const obligation = current.details.invoiceObligations.find(row => row.chargeId === fee.id);
  assert.equal(obligation.state, 'request_pending');
  assert.equal(obligation.remainingGross, '1090.00');
  const report = {operationId: id(), business: fee.business, confirmFinancialSettlement: false, evidence, sourceFingerprint: current.sourceFingerprint};
  const save = command => call(() => closeout.create(principal, enterpriseId, command));
  const first = await save(report);
  assert.equal(first.settlement.value.version, 1);
  assert.equal(first.settlement.value.financialState, 'open');
  assert.deepEqual(await save(report), first);
  const snapshot = await call(() => closeout.export(principal, enterpriseId, {...fee.business, reportId: first.settlement.value.id}));
  assert.deepEqual(JSON.parse(snapshot.content).report, first.settlement.value);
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
  const shipment = {call, customerCall, enterpriseId, orderId, projectId, planId, contract, quoteId, waybill, cargo, cargoId,
    partyId: party.party.id, accountId: account.account.id, originNode, destinationNode, destination, limits, iso, past, due};
  const trip = await roadTransport(input, shipment);
  const delivery = await signDeliveries(input, shipment, trip);
  await step('原 client 身份评价、真实审计、跨账号拒绝与同号恢复', () => verifyCustomerEvaluation(input, shipment, delivery));
  const fee = await verifySettlement(input, shipment, delivery);
  await step('两份蓝票申请并发核准防超额、未知结果保留原占用', () => verifyInvoiceQuota(input, shipment, fee));
  await step('履约与财务分列、未开票余额及原结单版本回查', () => verifyCloseout(input, shipment, fee));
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
    serviceBoundary: '独占库内自营公路运输、分批签收、月结核销、票据占额与阶段报告。外部银行、税务和签署仅有测试输入。', sqlQueries: queries.length}));
}

async function main() {
  let failure;
  try { const prepared = await prepare(); for (const schema of ['public', 'core_multimodal']) await runSchema(schema, prepared); }
  catch (error) { failure = error; }
  finally { try { await cleanup(); } catch (error) { failure = failure ? new AggregateError([failure, error], '服务验证及清理均有错误') : error; } }
  if (failure) throw failure;
}
test('MM 双 Schema 非 UTC 单主承运合同、分批签收及账票核对', {timeout: 600000}, main);
