const assert = require('node:assert/strict');
const { test } = require('node:test');
const { fixture: publicManagementFixture } = require('./fixtures/platform-management.cjs');
const { getRequestIdentity } = require('@rental-os/platform-server/request-identity');
const { rentalPublicManagementCompatibility: compatibility } = require('@rental-os/rental-core/public-management-compatibility');
const { RentalWorkspaceManagementRepository } = require('@rental-os/rental-core/postgres-workspace-management');
const { RentalWorkspaceManagementApplication } = require('@rental-os/rental-core/workspace-management');
const { PlatformManagementController } = require('@rental-os/platform-server/management-http');
const { Guard: ApiAuthGuard } = require('@rental-os/rental-core/http-auth').createRentalAuthorization(require('@rental-os/shared'));
const { prismaRuntime: Prisma } = require('@rental-os/platform-server/prisma-runtime');

test('platform parameter navigation follows explicit server grants without giving other tenant capabilities', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const ts = require('typescript');
  const source = ts.createSourceFile('browser-auth-store.ts', fs.readFileSync(path.join(__dirname, '../packages/rental-core/admin/browser-auth-store.ts'), 'utf8'), ts.ScriptTarget.Latest, true);
  let body;
  function visit(node) {
    if (ts.isMethodDeclaration(node) && node.name.getText(source) === 'hasPermission') body = node.body.getText(source);
    ts.forEachChild(node, visit);
  }
  visit(source);
  assert.ok(body);
  const check = new Function('get', 'permission', body.slice(1, -1));
  for (const permissions of [[], ['system:params:manage'], ['*']]) {
    const user = { ...actor(permissions), isSaasAdmin: true };
    assert.equal(check(() => ({ user }), 'system:params:manage'), permissions.length > 0);
    assert.equal(check(() => ({ user }), 'system:user:manage'), false);
    if (permissions.length) assert.equal(await guardCall(user, 'GET', '/platform/security-baseline'), true);
    else await assert.rejects(guardCall(user, 'GET', '/platform/security-baseline'), forbidden);
  }
});

test('SaaS parameter access permits the baseline but never opens tenant utilities or the legacy AI test', async () => {
  for (const permissions of [['system:params:manage'], ['*']]) {
    const user = { ...actor(permissions), isSaasAdmin: true };
    assert.equal(await guardCall(user, 'GET', '/platform/security-baseline'), true);
    for (const [method, path] of [
      ['GET', '/platform/system-rules'], ['PUT', '/platform/system-rules/memberRegister'],
      ['POST', '/platform/system-rules/ai-test'], ['POST', '/platform/security-baseline/second-confirmation/check'],
      ['GET', '/platform/users'], ['GET', '/platform/dictionaries'], ['GET', '/platform/number-rules'],
      ['GET', '/platform/filter-presets'], ['GET', '/integrations/dashboard'], ['GET', '/files'],
      ['GET', '/notifications/logs'], ['POST', '/jobs/run-due'],
    ]) await assert.rejects(guardCall(user, method, path), forbidden, `${method} ${path}`);
  }
});

test('the current admin session observes permission, capability and membership changes on the same account and workspace', () => {
  const ts = require('typescript');
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '../packages/rental-core/admin/browser-auth-store.ts'), 'utf8');
  const exported = {};
  const window = { localStorage: { getItem: key => key === 'rental_access_token' ? 'synthetic-session' : null },
    addEventListener() {}, removeEventListener() {} };
  new Function('exports', 'require', 'window', ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText)(exported, require, window);
  let refresh;
  const { canManagePublicResource } = require('../packages/platform-admin/src/application-access.ts');
  const store = exported.createRentalAdminAuthStore({ queries: { clearSessionQueryCache() {} },
    onSessionRefreshed: handler => { refresh = handler; return () => { refresh = undefined; }; } });
  const observed = [];
  const unsubscribe = store.useAuthStore.subscribe(state => observed.push([
    state.sessionVerified, state.hasPermission('rental-core:catalog:view'), state.hasCapability('catalog'),
    state.hasTenantMembershipPermission('rental-os:member:manage'),
    canManagePublicResource(state.user, 'tenant', 'rental-os:member:manage'),
    canManagePublicResource(state.user, 'saas', 'system:params:manage')
  ]));
  const issue = (permissions, capabilities, base, saas = false) => refresh({ accessToken: 'synthetic-session',
    currentWorkspaceId: 'workspace-a', tenant: { tenantId, capabilities },
    user: { ...actor(permissions), isSaasAdmin: saas, tenantMembership: { dataScope: 'all', permissions: base } } });
  const catalog = ['rental-core:catalog:view'], capabilities = ['catalog'], members = ['rental-os:member:manage'];
  try {
    issue(catalog, capabilities, members);
    issue([], capabilities, members);
    issue(catalog, [], members);
    issue(catalog, capabilities, []);
    issue(catalog, capabilities, members);
    issue(['system:params:manage'], [], [], true);
    issue([], [], [], true);
    assert.deepEqual(observed, [
      [true, true, true, true, true, false], [true, false, true, true, true, false],
      [true, true, false, true, true, false], [true, true, true, false, false, false],
      [true, true, true, true, true, false], [true, false, false, false, false, true],
      [true, false, false, false, false, false]
    ]);
  } finally { unsubscribe(); store.dispose(); }
  assert.equal(refresh, undefined);
});

const tenantId = 'tenant-a';
const actor = (permissions = ['system:user:manage']) => ({
  id: 'actor', tenantId, account: 'actor', displayName: 'Operator', isActive: true,
  isSaasAdmin: false, isPlatformAdmin: false, dataScope: 'all', permissions,
  locationScope: { mode: 'all', locationIds: [] }, mustChangePassword: false
});
const forbidden = error => error?.status === 403;
const invalid = error => error?.status === 400;

async function guardCall(user, method, path) {
  const guard = new ApiAuthGuard({ resolveAccessContext: async () => ({
    user, tenantUser: user, workspaceId: undefined, workspaceValid: true
  }) });
  const request = { method, url: `/api${path}`, headers: { authorization: 'Bearer test' }, body: {} };
  return guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) });
}

function fixture() {
  const current = publicManagementFixture();
  return { ...current, workspaceRepository: new RentalWorkspaceManagementRepository(current.database) };
}

test('SaaS workspace management reads the tenant identity before Core delegation', async () => {
  const current = fixture();
  const tenant = {
    id: tenantId, code: 'TENANT_A', name: 'Tenant A', status: 'ACTIVE',
    createdAt: new Date('2024-01-01T00:00:00Z'), updatedAt: new Date('2024-01-01T00:00:00Z'),
    _count: { users: 3, organizations: 0, rentalOrders: 2 }, rentalProfile: null, businessWorkspaces: []
  };
  const tenantReads = [], workspaceCalls = [];
  let tenantExists = true;
  current.tx.tenant.findUnique = async (query) => {
    tenantReads.push(query);
    return tenantExists ? tenant : null;
  };
  const workspace = { id: 'workspace-a', tenantId };
  const repository = {
    getTenant: id => current.workspaceRepository.getTenant(id),
    async listBusinessWorkspacesForTenant(id) {
      workspaceCalls.push(['list', id]);
      return [workspace];
    },
    async createBusinessWorkspaceForTenant(id, input, onBeforeCommit, actorId) {
      assert.equal(typeof onBeforeCommit, 'function');
      workspaceCalls.push(['create', id, input, actorId]);
      return workspace;
    },
    async updateBusinessWorkspaceForTenant(id, workspaceId, input) {
      workspaceCalls.push(['update', id, workspaceId, input]);
      return workspace;
    }
  };
  const platform = new RentalWorkspaceManagementApplication({ configService: { get: () => 'postgresql' },
    repository, rentalCoreService: { async warmCreatedWorkspace(owner, id) { assert.equal(owner, tenantId); assert.equal(id, workspace.id); } } });
  const user = { ...current.operators.saas };
  const createInput = { code: 'CAMERA', name: 'Camera', categoryCode: 'camera' };
  const updateInput = { name: 'Updated workspace' };
  const operations = [
    () => platform.listTenantBusinessWorkspaces(tenantId, user),
    () => platform.createTenantBusinessWorkspace(tenantId, createInput, user),
    () => platform.updateTenantBusinessWorkspace(tenantId, workspace.id, updateInput, user)
  ];
  for (const operation of operations) await current.as('saas', operation);
  assert.deepEqual(workspaceCalls, [
    ['list', tenantId], ['create', tenantId, createInput, user.id], ['update', tenantId, workspace.id, updateInput]
  ]);
  assert.deepEqual(tenantReads.map(q => q.where), [{ id: tenantId }, { id: tenantId }, { id: tenantId }]);
  await assert.rejects(current.as('actor', () => platform.listTenantBusinessWorkspaces(tenantId, current.operators.actor)), forbidden);
  assert.equal(tenantReads.length, 3, 'ordinary tenant accounts fail before reading the tenant');
  // 经营空间只读租户身份。公共管理的兼容投影另由原服务在锁内复验。
  current.tx.tenant.findMany = async query => { tenantReads.push(query); return [tenant]; };
  const getTenant = () => current.service.getTenant(tenantId, compatibility);
  await current.as('saas', getTenant);
  assert.deepEqual(tenantReads[3].where, { id: tenantId });
  assert.deepEqual(tenantReads[4].where, { id: { in: [tenantId] } });
  assert.ok(tenantReads[4].include.rentalProfile);
  current.operators.saas.isSaasAdmin = false;
  await assert.rejects(current.as('saas', getTenant), forbidden);
  await assert.rejects(platform.listTenantBusinessWorkspaces(tenantId, current.operators.saas), forbidden);
  assert.equal(tenantReads.length, 5);
  current.operators.saas.isSaasAdmin = true;
  tenantExists = false;
  for (const operation of operations) await assert.rejects(current.as('saas', operation), error => error?.status === 404);
  assert.equal(workspaceCalls.length, 3, 'a missing tenant fails before every Core workspace delegate');
  const unavailable = new RentalWorkspaceManagementApplication({ configService: { get: () => 'postgresql' }, repository });
  await assert.rejects(unavailable.createTenantBusinessWorkspace(tenantId, createInput, user), error => error?.status === 409);
  const memory = new RentalWorkspaceManagementApplication({ configService: { get: () => 'memory' }, repository });
  await assert.rejects(memory.listTenantBusinessWorkspaces(tenantId, user), invalid);
});

const legacyManagementWrites = [
  { name: 'saveUser', permission: 'system:user:manage', execute: current => current.service.saveUser({
    id: 'target', tenantId, account: 'target', displayName: 'Target', roleIds: ['role-a'], isPlatformAdmin: false, isActive: true
  }, compatibility) },
  { name: 'userStatus', permission: 'system:user:manage', execute: current => current.service.userStatus('target', false, tenantId, compatibility) },
  { name: 'resetUserPassword', permission: 'system:user:manage', execute: current => current.service.resetUserPassword('target', tenantId, compatibility) },
  { name: 'saveRole', permission: 'system:role:manage', execute: current => current.service.saveRole({
    id: 'role-a', tenantId, code: 'OPERATOR', name: 'Updated role', scope: 'operator', permissions: []
  }, compatibility) },
  { name: 'saveRolePermissions', permission: 'system:role:manage', execute: current => current.service.saveRolePermissions(
    'role-a', ['rental-os:order:view'], tenantId
  , compatibility) },
  { name: 'deleteRole', permission: 'system:role:manage', execute: current => current.service.deleteRole('role-a', tenantId, compatibility) }
];

test('the six legacy management writes retain exact permissions and current administrator authority', async () => {
  for (const write of legacyManagementWrites) {
    const exact = fixture();
    exact.operators.actor.permissions = [write.permission];
    await exact.as('actor', () => write.execute(exact));
    assert.equal(exact.state.logs.length, 1, write.name + ' exact permission commits the original audit');
    const admin = fixture();
    admin.operators.admin.permissions = [];
    await admin.as('admin', () => write.execute(admin));
    assert.equal(admin.state.logs.length, 1, write.name + ' current tenant administrator remains authorized');
    for (const wildcard of ['*', 'system:*']) {
      const denied = fixture();
      denied.operators.actor.permissions = [wildcard];
      await assert.rejects(denied.as('actor', () => write.execute(denied)), forbidden, write.name + ' rejects ' + wildcard);
      assert.deepEqual(denied.state.userWrites, [], write.name);
      assert.deepEqual(denied.state.roles, [], write.name);
      assert.deepEqual(denied.state.revoked, [], write.name);
      assert.deepEqual(denied.state.logs, [], write.name);
      assert.deepEqual(denied.state.permissions, ['old'], write.name);
    }
  }
});

test('loss of the legacy exact permission before commit rolls back all six writes and their audit', async () => {
  for (const write of legacyManagementWrites) {
    const current = fixture();
    current.operators.actor.permissions = [write.permission];
    current.tx.operationLog.create = async ({ data }) => {
      current.state.logs.push(structuredClone(data));
      current.operators.actor.permissions = ['*'];
      return {};
    };
    await assert.rejects(current.as('actor', () => write.execute(current)), forbidden, write.name);
    assert.deepEqual(current.state.userWrites, [], write.name);
    assert.deepEqual(current.state.roles, [], write.name);
    assert.deepEqual(current.state.revoked, [], write.name);
    assert.deepEqual(current.state.logs, [], write.name);
    assert.deepEqual(current.state.permissions, ['old'], write.name);
    assert.deepEqual(current.operators.actor.permissions, [write.permission], write.name);
  }
});

test('the original self-revocation checkpoints retain legal status, password and role permission changes', async () => {
  const status = fixture();
  status.operators.actor.permissions = ['system:user:manage'];
  await status.as('actor', () => status.service.userStatus('actor', false, tenantId, compatibility));
  assert.equal(status.operators.actor.isActive, false);
  assert.deepEqual(status.state.revoked, ['actor']);
  assert.equal(status.state.logs.length, 1);

  const password = fixture();
  password.operators.actor.permissions = ['system:user:manage'];
  const result = await password.as('actor', () => password.service.resetUserPassword('actor', tenantId, compatibility));
  assert.ok(result.temporaryPassword);
  assert.equal(password.operators.actor.mustChangePassword, true);
  assert.deepEqual(password.state.revoked, ['actor']);
  assert.equal(password.state.logs.length, 1);

  const role = fixture();
  role.operators.actor.roleIds = ['role-a'];
  role.state.permissions = ['p-role'];
  await role.as('actor', () => role.service.saveRolePermissions('role-a', [], tenantId, compatibility));
  assert.deepEqual(role.state.permissions, []);
  assert.equal(role.state.logs.length, 1);
});

test('the legacy hook retains public permissions, selected-location rejection and existing role reads', async () => {
  const generic = fixture();
  generic.operators.actor.permissions = ['*'];
  await generic.as('actor', () => generic.service.resetUserPassword('target', tenantId));
  assert.equal(generic.state.userWrites.length, 1, 'the original public global wildcard remains effective');
  const prefix = fixture();
  prefix.operators.actor.permissions = ['system:*'];
  await assert.rejects(prefix.as('actor', () => prefix.service.resetUserPassword('target', tenantId)), forbidden);
  assert.deepEqual(prefix.state.userWrites, [], 'the original public matcher already rejects prefix wildcards');
  const missing = fixture();
  missing.operators.actor.permissions = [];
  await assert.rejects(missing.as('actor', () => missing.service.userStatus('target', false, tenantId, {
    ...compatibility, allowsTenantAccess: () => true
  })), forbidden, 'a compatibility predicate cannot provide missing public permission');
  assert.deepEqual(missing.state.logs, []);
  const selected = fixture();
  await assert.rejects(selected.as('admin', () => {
    getRequestIdentity().locationScope = { mode: 'selected', locationIds: ['location-a'] };
    return selected.service.resetUserPassword('target', tenantId, compatibility);
  }), forbidden, 'the original selected-location restriction precedes the legacy predicate');
  assert.deepEqual(selected.state.userWrites, []);
  assert.deepEqual(selected.state.logs, []);
  const reads = fixture();
  reads.operators.actor.permissions = ['system:user:manage'];
  assert.equal((await reads.as('actor', () => reads.service.listRoles(tenantId, compatibility))).length, 2);
  reads.operators.actor.permissions = ['system:role:manage'];
  reads.operators.actor.dataScope = 'organization';
  assert.ok((await reads.as('actor', () => reads.service.permissionTree(compatibility))).length);
  assert.deepEqual(reads.state.logs, []);
});

test('global security writes require an explicitly permitted SaaS identity', async () => {
  await assert.rejects(guardCall(actor(['system:params:manage']), 'PUT', '/platform/security-baseline'), forbidden);
  await assert.rejects(guardCall({ ...actor(), isPlatformAdmin: true }, 'PUT', '/platform/security-baseline'), forbidden);
  await assert.rejects(guardCall({ ...actor([]), isSaasAdmin: true }, 'PUT', '/platform/security-baseline'), forbidden);
  assert.equal(await guardCall({ ...actor(['system:params:manage']), isSaasAdmin: true }, 'PUT', '/platform/security-baseline'), true);
  assert.equal(await guardCall(actor(['system:params:manage']), 'GET', '/platform/security-baseline'), true);
  const current = fixture();
  await assert.rejects(current.as('actor', () => current.service.saveSecurityBaseline({})), forbidden);
  const user = { ...actor(['system:params:manage']), isSaasAdmin: true };
  let received;
  const controller = new PlatformManagementController({ saveSecurityBaseline: (...args) => { received = args; } });
  controller.saveSecurityBaseline({ config: {}, operator: 'forged' }, { user });
  assert.deepEqual(received, [{}], 'identity comes from ALS and cannot be supplied in the body');
});

test('user manager can read roles but cannot use the collection POST to modify one', async () => {
  assert.equal(await guardCall(actor(), 'GET', '/platform/roles'), true);
  await assert.rejects(guardCall(actor(), 'POST', '/platform/roles'), forbidden);
  assert.equal(await guardCall(actor(['system:role:manage']), 'POST', '/platform/roles'), true);
  const current = fixture();
  current.operators.actor.permissions = ['system:user:manage'];
  const controller = new PlatformManagementController(current.service);
  await assert.rejects(current.as('actor', () => controller.createRole({ id: 'role-a', name: 'Changed', tenantId })), forbidden);
  assert.deepEqual(current.state.roles, []);
});

test('special account writes reject base and workspace administrators for an ordinary manager', async () => {
  const f = fixture();
  await assert.rejects(f.as('actor', () => f.service.resetUserPassword('admin', tenantId, compatibility)), forbidden);
  await assert.rejects(f.as('actor', () => f.service.userStatus('admin', false, tenantId, compatibility)), forbidden);
  f.workspaceAdmin();
  await assert.rejects(f.as('actor', () => f.service.resetUserPassword('target', tenantId, compatibility)), forbidden);
  await assert.rejects(f.as('actor', () => f.service.userStatus('target', false, tenantId, compatibility)), forbidden);
  assert.deepEqual(f.state.userWrites, []);
  assert.deepEqual(f.state.revoked, []);
});

test('authorized reset and disable keep password/state and session revocation in one transaction', async () => {
  const f = fixture();
  const result = await f.as('actor', () => f.service.resetUserPassword('target', tenantId, compatibility));
  assert.ok(result.temporaryPassword);
  assert.equal(f.state.userWrites[0].mustChangePassword, true);
  assert.deepEqual(f.state.revoked, ['target']);
  await f.as('admin', () => f.service.userStatus('target', false, tenantId, compatibility));
  assert.equal(f.state.userWrites[1].isActive, false);
  assert.deepEqual(f.state.revoked, ['target', 'target']);
  assert.ok(f.options.every(o => o.isolationLevel === Prisma.TransactionIsolationLevel.Serializable));
  const rollback = fixture();
  rollback.tx.authSession.updateMany = async () => { throw Error('revocation failed'); };
  await assert.rejects(rollback.as('actor', () => rollback.service.resetUserPassword('target', tenantId, compatibility)), /revocation failed/);
  assert.deepEqual(rollback.state.userWrites, []);
});

test('single workspace grants use fixed-role and existing-admin protection before writes', async () => {
  const f = fixture();
  await assert.rejects(f.workspaceRepository.saveWorkspaceMember('ws-a', { userId: 'target', roleId: 'fixed' }, actor()), forbidden);
  f.workspaceAdmin();
  await assert.rejects(f.workspaceRepository.saveWorkspaceMember('ws-a', { userId: 'target', isActive: false }, actor()), forbidden);
  assert.deepEqual(f.state.members, []);
  const allowed = fixture();
  await allowed.workspaceRepository.saveWorkspaceMember('ws-a', { userId: 'target', roleId: 'fixed' }, allowed.operators.admin);
  assert.equal(allowed.state.members.length, 1);
});

test('SaaS reset uses its separate authority and ordinary reset cannot borrow it', async () => {
  const f = fixture();
  await assert.rejects(f.as('saas', () => f.service.resetUserPassword('target', tenantId, compatibility)), forbidden);
  await assert.rejects(f.as('actor', () => f.service.resetTenantAdminPassword(tenantId)), forbidden);
  const result = await f.as('saas', () => f.service.resetTenantAdminPassword(tenantId));
  assert.equal(result.userId, 'admin');
  assert.deepEqual(f.state.revoked, ['admin']);
});

test('repository rechecks current base tenant permission even when a caller bypasses Guard', async () => {
  const f = fixture();
  f.operators.actor.permissions = ['system:user:manage'];
  await assert.rejects(f.as('actor', () => f.service.saveRole({ code: 'OPERATOR', name: 'Operator', tenantId }, compatibility)), forbidden);
  await assert.rejects(f.as('actor', () => f.service.saveRolePermissions('role-a', [], tenantId, compatibility)), forbidden);
  f.operators.actor.permissions = ['*'];
  await assert.rejects(f.as('actor', () => f.service.resetUserPassword('target', tenantId, compatibility)), forbidden);
  assert.deepEqual(f.state.userWrites, []);
  assert.deepEqual(f.state.roles, []);
});

test('role saves reject wildcard, unknown and incorrectly classified permissions', async () => {
  const f = fixture();
  const input = { id: 'role-a', code: 'OPERATOR', name: 'Operator', scope: 'operator', permissions: [] };
  await assert.rejects(f.as('actor', () => f.service.saveRole({ ...input, buttonPermissions: ['*'], tenantId }, compatibility)), invalid);
  await assert.rejects(f.as('actor', () => f.service.saveRole({ ...input, permissions: ['invented'], tenantId }, compatibility)), invalid);
  await assert.rejects(f.as('actor', () => f.service.saveRole({ ...input, buttonPermissions: ['rental-os:order:view'], tenantId }, compatibility)), invalid);
  await assert.rejects(f.as('actor', () => f.service.saveRole({ ...input, code: 'TENANT_ADMIN', tenantId }, compatibility)), invalid);
  assert.deepEqual(f.state.roles, []);
  assert.deepEqual(f.state.permissions, ['old']);
});

test('role metadata and complete permission set roll back together on insert failure', async () => {
  const f = fixture();
  f.failPermissions();
  await assert.rejects(f.as('actor', () => f.service.saveRole({ id: 'role-a', code: 'OPERATOR', name: 'Changed', scope: 'operator',
    permissions: ['rental-os:order:view'], tenantId }, compatibility)), /injected permission failure/);
  assert.deepEqual(f.state.roles, []);
  assert.deepEqual(f.state.permissions, ['old']);
  const good = fixture();
  await good.as('actor', () => good.service.saveRolePermissions('role-a', ['rental-os:order:view', 'rental-os:order:pickup'], tenantId, compatibility));
  assert.deepEqual(good.state.permissions, ['p-view', 'p-pickup']);
  assert.deepEqual(good.state.roles, [{ buttonPermissions: ['rental-os:order:pickup'] }]);
  assert.equal(good.options[0].isolationLevel, Prisma.TransactionIsolationLevel.Serializable);
});
