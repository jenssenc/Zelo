/**
 * ACCESS-01C-PAGE 专项：账号/角色/空间权限页面的**变异测试**。
 *
 * 任务书验收要求四类变异必须报红：
 *   1. 漏 tenant/workspace（跨空间读写不被隔离）；
 *   2. 把数据权限当操作权限；
 *   3. SaaS 路由混入租户菜单；
 *   4. 撤销空间仍可写入。
 *
 * 菜单和操作权限执行内存中的变异函数。成员查询、停用与撤权检查源码条件，实库拒绝由独立用例核验。
 */
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");

const ts = require("typescript");
const ROOT = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(ROOT, file), "utf8");
const navSource = read("packages/platform-admin/src/application-access.ts");
const pageSource = read("packages/platform-admin/src/features/access/PublicOperationsAccountPage.tsx")
  + read("packages/rental-core/admin/access/OperationsAccountPage.tsx");
const memberRepoSource = read("packages/rental-core/src/postgres-workspace-principal.ts");
let passed = 0;
const ok = (message) => {
  passed += 1;
  console.log(`  PASS  ${message}`);
};

// 菜单和路由同用公共管理判定。只对内存中的实际函数做变异。
function loadAccess(source) {
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  });
  const scope = { exports: {} };
  require("node:vm").runInNewContext(outputText, scope);
  return scope.exports.canManagePublicResource;
}
const user = { isSaasAdmin: false, permissions: ["system:tenant:manage"],
  tenantMembership: { dataScope: "all", permissions: ["system:user:manage"] } };
const original = loadAccess(navSource);
assert.equal(original(user, "saas", "system:tenant:manage"), false);
assert.equal(original(user, "tenant", "system:user:manage"), true);
const mixed = loadAccess(navSource.replace("if (!user.isSaasAdmin) return false;", ""));
assert.equal(mixed(user, "saas", "system:tenant:manage"), true);
ok("删除 SaaS 受众检查会向租户账号开放平台路由");

/* ---------- 变异 2：把数据权限当操作权限 ---------- */

const noGrant = { ...user, tenantMembership: { dataScope: "all", permissions: [] } };
assert.equal(original(noGrant, "tenant", "system:user:manage"), false);
const dataOnly = loadAccess(navSource.replace("membership.permissions.includes(permission)", "true"));
assert.equal(dataOnly(noGrant, "tenant", "system:user:manage"), true);
assert.ok(
  !/dataScope[^\n]*(setVisible|canOperate|canManage\b)/.test(pageSource),
  "数据范围不得被用作操作按钮的门禁"
);
// 入口按权限显示的门禁在两层：路由层 canManagePublicResource与业务页消费层。
// 会员审核/账号管理/企业员工三个入口必须消费各自的操作权限码（任务书点名）。
const membershipPage = read("packages/rental-core/admin/membership/PersonalMembershipPage.tsx");
assert.match(membershipPage, /hasTenantMembershipPermission\("rental-os:member:review"\)/, "会员审核入口必须消费 member:review 操作权限");
assert.match(membershipPage, /hasTenantMembershipPermission\("rental-os:member:account-manage"\)/, "账号管理入口必须消费 member:account-manage 操作权限");
const corporatePage = read("packages/rental-core/admin/membership/CorporateMembershipPage.tsx");
assert.match(corporatePage, /hasTenantMembershipPermission\("rental-os:corporate:employee-manage"\)/, "企业员工入口必须消费 corporate:employee-manage 操作权限");
ok("权限区分：操作可见性只来自 permission 判断，dataScope 不被当作操作门禁");

/* ---------- 企业授信账务入口：读写权限分离且不伪造账单回款 ---------- */
assert.match(corporatePage, /const canViewCredit = hasTenantMembershipPermission\("rental-os:corporate:view"\) \|\| canManage/u, "授信账务读取需企业查看或管理权限");
assert.match(corporatePage, /enabled: canViewCredit && Boolean\(selected\) && panel === "credit"/u, "无权或未打开授信账务时不得发查询请求");
assert.match(corporatePage, /const saveCreditDraft = [^]*?if \(!canManage\) throw [^]*?saveCredit\.mutateAsync/u);
assert.match(corporatePage, /!getSession\(\)\.hasTenantMembershipPermission\("rental-os:corporate:manage"\)[^]*?throw new Error[^]*?return customerApi\.saveCredit\(/u);
assert.match(corporatePage, /!auth\.hasTenantMembershipPermission\("rental-os:corporate:manage"\) \|\|\s*!auth\.hasPermission\("rental-os:finance:manage"\)[^]*?customerApi\.reverseCreditPayment\(\s*reference\.customerId,\s*reference\.paymentId,/u);
assert.match(corporatePage, /customerApi\.creditAccount\(selected!\.customerId\)/u, "企业详情展示服务端授信余额摘要");
assert.match(corporatePage, /customerApi\.creditLedger\(selected!\.customerId\)/u, "企业详情展示追加式账务流水");
assert.doesNotMatch(corporatePage, /recordCustomerCreditPayment|\bcreditPayment\b|回款金额/u, "未建立账单关联前，管理端不得伪装成账单级回款入口");
ok("企业授信账务：权限拆分、按需加载、冲正复核企业及财务权限和原款项，未暴露无账单关联的回款表单");

/* ---------- 变异 1：漏 tenant/workspace ---------- */

// 租户身份由原会话与账号核对，空间成员查询同时约束两个 ID 和两处有效状态。
const scopedStart = memberRepoSource.indexOf("async findWorkspaceScopedUser(userId");
assert.notEqual(scopedStart, -1);
const scopedBody = memberRepoSource.slice(scopedStart, scopedStart + 900);
const filter = /workspaceMember\.findFirst\(\{\s*where: \{\s*userId,\s*workspaceId,\s*isActive: true,\s*workspace: \{ status: \("ACTIVE" as const\) \}/u;
assert.match(scopedBody, filter);
const start = memberRepoSource.indexOf("async readMemberSessionUser(");
assert.notEqual(start, -1);
const session = memberRepoSource.slice(start);
const tenant = /base\.tenantId !== expected\.tenantId/u;
assert.match(session, tenant);
assert.doesNotMatch(session.replace("base.tenantId !== expected.tenantId", "false"), tenant);
assert.doesNotMatch(scopedBody.replace(/workspaceId,\s*isActive:/u, "isActive:"), filter);
ok("缺租户或空间 ID 时隔离断言会失败");

for (const clause of ["isActive: true", 'status: ("ACTIVE" as const)']) {
  assert.doesNotMatch(scopedBody.replace(clause, ""), filter);
}
assert.match(scopedBody, /if \(!member\) return undefined/u);
assert.equal((session.match(/findWorkspaceScopedUser\(/gu) ?? []).length, 1);
assert.match(session, /if \(!scoped && !expected\.allowInvalidWorkspace\) throw new RentalWorkspaceUnavailableError/u);
assert.match(memberRepoSource, /projection: "workspace", allowInvalidWorkspace: false/u);
ok("失效成员或停用空间不能沿原会话继续办理");

const menu = read("packages/platform-admin/src/application-navigation.tsx");
const routes = read("packages/platform-admin/src/features/access/PublicManagementPages.tsx");
for (const source of [menu, routes]) {
  assert.match(source, /canManagePublicResource\(user, "saas",/u);
  assert.match(source, /canManagePublicResource\(user, "tenant",/u);
}
ok("菜单与路由共用公共管理权限判定");

console.log(`\nACCESS-01C-PAGE 变异测试通过：${passed} 组（4 类变异均有真实报红路径）。`);
