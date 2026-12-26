'use strict';
/** 仅接收恢复用例新建的独占副本与进程。授权夹具只准备测试租户的运行条件，
 * 账号、角色、空间成员和撤权必须经宿主 HTTP 原入口，集群退出统一清除。 */
const assert = require('node:assert/strict');
const { createHash, randomBytes, randomUUID } = require('node:crypto');
const { coreBindingScopeKey } = require('@rental-os/core-host');
const { RENTAL_CORE_ID: coreId, RENTAL_WORKSPACE_CONTAINER_TYPE } = require('@rental-os/rental-core/core-identity');
const { createRentalLegacyPermissionModules } = require('@rental-os/rental-core/permissions');

module.exports = async function verifyTenantAccess({ db, origin, platformToken, dataVersion }) {
  async function request(method, endpoint, body, token) {
    const response = await fetch(origin + '/api' + endpoint, { method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
      ...(body && { body: JSON.stringify(body) }) });
    const result = await response.json();
    return { status: response.status, body: result };
  }
  const data = result => result.body?.data ?? result.body;
  async function post(route, input, auth) {
    const result = await request('POST', route, input, auth);
    assert.equal(result.status, 201, route + ' HTTP ' + result.status);
    return data(result);
  }
  await db.systemParameterSet.create({ data: { tenantId: 'tenant_platform', module: 'core-deployment-admission:' + coreId,
    versionNo: 1, status: 'EFFECTIVE', content: { coreId, state: 'accepting', revision: 1, operationId: randomUUID() }, operator: 'fixture' } });
  await db.permission.createMany({ data: createRentalLegacyPermissionModules().flatMap(group =>
    group.children.map(({ code, name }) => ({ code, name, module: group.code }))), skipDuplicates: true });
  const tenantCode = 'access-test', account = 'access-admin';
  const tenant = await post('/platform/tenant-bootstrap', { tenantCode, tenantName: '摄影回归', categoryCode: 'camera',
    adminAccount: account, adminDisplayName: '摄影管理员' }, platformToken);
  const tenantId = tenant.tenant.tenantId;
  assert.equal(tenant.tenant.categoryCode, 'camera');
  assert.equal(tenant.adminUser.isPlatformAdmin, true);
  assert.equal(tenant.adminUser.isSaasAdmin, false);
  assert.equal(tenant.adminUser.mustChangePassword, true);
  const assign = userId => db.$executeRaw`INSERT INTO platform_member_core_assignments (tenant_id,core_id,user_id,state,revision,operation_id)
    VALUES (${tenantId},${coreId},${userId},'assigned',1,${randomUUID()})`;
  async function bind(id) {
    const container = id ? { type: RENTAL_WORKSPACE_CONTAINER_TYPE, id } : undefined;
    const key = coreBindingScopeKey({ coreId, tenantId, ...(container && { container }) });
    const digest = createHash('sha256').update(key).digest('hex');
    await db.$executeRaw`INSERT INTO platform_core_bindings (tenant_id,core_id,scope_hash,binding_id,revision,data_version,container_type,container_id)
      VALUES (${tenantId},${coreId},${digest},${randomUUID()},1,${dataVersion},${container?.type ?? null},${id ?? null})`;
  }
  await db.$executeRaw`INSERT INTO platform_core_access_locks (tenant_id,core_id) VALUES (${tenantId},${coreId})`;
  await db.$executeRaw`INSERT INTO platform_tenant_core_grants (tenant_id,core_id,state,revision,operation_id)
    VALUES (${tenantId},${coreId},'enabled',1,${randomUUID()})`;
  await assign(tenant.adminUser.id);
  await bind();
  const first = await db.businessWorkspace.findFirstOrThrow({ where: { tenantId, isDefault: true } });
  await bind(first.id);
  const login = await post('/auth/login', { tenantCode, account, password: tenant.temporaryPassword });
  assert.equal(login.user.mustChangePassword, true);
  assert.equal(login.needsTenantOnboarding, true);
  assert.equal((await request('GET', '/platform/workspaces', undefined, login.accessToken)).status, 403);
  const admin = await post('/auth/change-password', { currentPassword: tenant.temporaryPassword,
    newPassword: 'Local9-' + randomBytes(18).toString('hex') }, login.accessToken);
  const adminToken = admin.accessToken;
  assert.equal(admin.user.mustChangePassword, false);
  assert.equal(admin.needsTenantOnboarding, false);
  assert.equal((await request('GET', '/auth/me', undefined, login.accessToken)).status, 401);
  const context = await request('GET', '/auth/session-context', undefined, adminToken);
  assert.equal(context.status, 200);
  assert.equal(data(context).currentWorkspaceId, first.id);
  assert.equal(data(context).tenant.categoryCode, 'camera');
  assert.deepEqual(data(context).tenant.capabilities, admin.tenant.capabilities);
  if (!admin.tenant.capabilities.length) assert.equal(data(context).capabilityProductionReady, false);
  const second = await post('/platform/workspaces', { code: 'studio2', name: '摄影二店', categoryCode: 'camera' }, adminToken);
  assert.ok(second.id && second.id !== first.id);
  await bind(second.id);
  // 两个空间都有可核的实物行。不能让空列表或无 workspaceId 的投影蒙混过关。
  const locations = await Promise.all([first, second].map(({ id: workspaceId }, index) =>
    db.rentalFulfillmentLocation.create({ data: { tenantId, workspaceId, code: 'access-' + index,
      name: '权限验证门店' + index, type: 'store', capabilities: [] }, select: { id: true } })));
  const helpers = { adminToken, tenantCode, request, data, assign, workspaceId: first.id, otherId: second.id,
    currentLocation: locations[0].id, otherLocation: locations[1].id };
  await require('./tenant-access-atomic.cjs')(helpers);
  await require('./tenant-access-db.cjs')(helpers);

  // 同一真实租户的撤销动作放在最后，不能靠预置失效会话使负例通过。
  const resetRoute = '/platform/tenants/' + tenantId + '/admin/reset-password';
  const statusRoute = '/platform/tenants/' + tenantId + '/status';
  const freeze = { status: 'frozen', reason: '隔离库租户停用回归' };
  const sessionStatus = async token => (await request('GET', '/auth/me', undefined, token)).status;
  assert.equal((await request('POST', resetRoute, {}, adminToken)).status, 403);
  assert.equal((await request('PUT', statusRoute, freeze, adminToken)).status, 403);
  assert.equal(await sessionStatus(adminToken), 200);
  const reset = await post(resetRoute, {}, platformToken);
  assert.equal(reset.account, account);
  assert.equal(reset.userId, tenant.adminUser.id);
  assert.equal(await sessionStatus(adminToken), 401);
  const reentry = await post('/auth/login', { tenantCode, account, password: reset.temporaryPassword });
  assert.equal(reentry.user.mustChangePassword, true);
  assert.equal((await request('GET', '/platform/workspaces', undefined, reentry.accessToken)).status, 403);
  const password = 'Local9-' + randomBytes(18).toString('hex');
  const current = await post('/auth/change-password', { currentPassword: reset.temporaryPassword, newPassword: password }, reentry.accessToken);
  assert.equal(await sessionStatus(reentry.accessToken), 401);
  assert.equal(await sessionStatus(current.accessToken), 200);
  assert.equal((await request('PUT', statusRoute, freeze, platformToken)).status, 200);
  assert.equal(await sessionStatus(current.accessToken), 401);
  assert.equal((await request('POST', '/auth/login', { tenantCode, account, password })).status, 401);
  assert.equal(await sessionStatus(platformToken), 200);
  console.log('  PASS 租户开业、改密、角色边界、重置和冻结后的原会话撤销');
};
