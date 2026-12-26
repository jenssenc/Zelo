"use strict";
/** 由独占恢复宿主调用，使用其测试管理员和 HTTP 入口，不接受外部环境地址或登录信息。 */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const ok = label => console.log("  PASS " + label);

module.exports = async function verifyAccess({ adminToken, tenantCode, request, data, assign, workspaceId, otherId, currentLocation, otherLocation }) {
  const created = {};
  const suffix = randomUUID().replace(/-/gu, "").slice(0, 8).toUpperCase();
  created.roleCode = `ACCESS_DB_${suffix}`;
  created.account = `accessdb_${suffix.toLowerCase()}`;

  const rolePayload = {
    code: created.roleCode,
    name: `权限验收-${suffix}`,
    description: "专项测试结束后清理",
    scope: "operator",
    enabledBusinessScopes: [],
    permissions: ["rental-os:member:view"],
    buttonPermissions: [],
    dataScope: "all",
    isActive: true
  };
  const createdRole = await request("POST", "/platform/roles", rolePayload, adminToken);
  assert.ok([200, 201].includes(createdRole.status), `角色创建失败: HTTP ${createdRole.status}`);
  created.roleId = data(createdRole).id;
  const updatedRole = await request("PUT", `/platform/roles/${created.roleId}`, {
    ...rolePayload,
    id: created.roleId,
    permissions: ["rental-os:member:view", "rental-os:member:review", "rental-os:station:view", "rental-os:station:manage"]
  }, adminToken);
  assert.ok([200, 201].includes(updatedRole.status), `角色保存失败: HTTP ${updatedRole.status}`);
  const roles = await request("GET", "/platform/roles", undefined, adminToken);
  const savedRole = data(roles).find((row) => row.id === created.roleId);
  assert.ok(savedRole?.permissions.includes("rental-os:member:review"), "角色保存后必须能读回权限");
  ok("租户角色保存后按权限树读回操作权限");

  const createdUser = await request("POST", "/platform/users", {
    account: created.account,
    displayName: "真库权限验收账号",
    roleIds: [created.roleId],
    isPlatformAdmin: false,
    isActive: true
  }, adminToken);
  assert.ok([200, 201].includes(createdUser.status), `账号创建失败: HTTP ${createdUser.status}`);
  created.userId = data(createdUser).id;
  const temporaryPassword = data(createdUser).temporaryPassword;
  assert.ok(temporaryPassword, "新账号必须返回一次性临时密码");
  const member = await request("PUT", `/platform/workspaces/${workspaceId}/members`, {
    userId: created.userId,
    roleId: created.roleId,
    dataScope: "all",
    isActive: true
  }, adminToken);
  assert.ok([200, 201].includes(member.status), `空间授权失败: HTTP ${member.status}`);

  await assign(created.userId);
  const firstLogin = await request("POST", "/auth/login", { tenantCode, account: created.account, password: temporaryPassword });
  assert.ok([200, 201].includes(firstLogin.status), `验收账号首次登录失败: HTTP ${firstLogin.status}`);
  const password = "Access9-" + randomUUID();
  const changed = await request("POST", "/auth/change-password", { currentPassword: temporaryPassword, newPassword: password }, data(firstLogin).accessToken);
  assert.ok([200, 201].includes(changed.status), `验收账号改密失败: HTTP ${changed.status}`);
  const memberLogin = await request("POST", "/auth/login", { tenantCode, account: created.account, password });
  assert.ok([200, 201].includes(memberLogin.status), `验收账号二次登录失败: HTTP ${memberLogin.status}`);
  const memberToken = data(memberLogin).accessToken;

  const memberRead = await request("GET", "/membership/personal", undefined, memberToken);
  const memberManage = await request("POST", "/membership/personal", {}, memberToken);
  const pricingRead = await request("GET", "/rental/v1/pricing-groups", undefined, memberToken);
  const otherWorkspace = await request("POST", "/auth/switch-workspace", { workspaceId: otherId }, memberToken);
  assert.equal(memberRead.status, 200, "有会员查看权的账号应能读取会员列表");
  assert.equal(memberManage.status, 403, "缺会员管理权的账号不得新增会员");
  assert.equal(pricingRead.status, 403, "缺定价权限的账号不得读取定价分组");
  assert.equal(otherWorkspace.status, 403, "未授权空间不得切换进入");
  ok("普通租户账号按操作权限与空间成员关系访问 API");

  // 当前会员主档是租户级数据，空间撤权须使用实际的空间经营路由。先核有权且非空。
  function checkLocations(result) {
    assert.equal(result.status, 200);
    const ids = data(result).map(row => row.id);
    assert.ok(ids.includes(currentLocation) && !ids.includes(otherLocation));
  }
  const baseline = await request("GET", "/rental/v1/locations", undefined, memberToken);
  checkLocations(baseline);
  {
    const sessionContext = await request("GET", "/auth/session-context", undefined, memberToken);
    assert.equal(data(sessionContext).currentWorkspaceId, workspaceId);
    const revoke = await request(
      "PUT",
      `/platform/workspaces/${workspaceId}/members`,
      { userId: created.userId, roleId: created.roleId, dataScope: "all", isActive: false },
      adminToken
    );
    assert.ok([200, 201].includes(revoke.status), `撤销空间访问失败: HTTP ${revoke.status}`);
    // 2) 撤销后立即 fail-closed：同令牌再读地点列表 → 403/401（拒绝，不是空列表）。
    const deniedRead = await request("GET", "/rental/v1/locations", undefined, memberToken);
    assert.ok([401, 403].includes(deniedRead.status), `撤销后访问必须被拒: HTTP ${deniedRead.status}`);
    // 3) 写操作同样 fail-closed。
    const deniedWrite = await request(
      "POST",
      "/rental/v1/locations",
      { name: "不应存在", code: "denied", type: "store", capabilities: [] },
      memberToken
    );
    assert.ok([401, 403].includes(deniedWrite.status), `撤销后写入必须被拒: ${deniedWrite.status}`);
    ok("撤销空间访问后读/写立即 fail-closed（401/403）");
    // 4) 管理员恢复访问后再验证可读（证明拒绝来自撤权而非账号本身被停用）。
    const restore = await request(
      "PUT",
      `/platform/workspaces/${workspaceId}/members`,
      { userId: created.userId, roleId: created.roleId, dataScope: "all", isActive: true },
      adminToken
    );
    assert.ok([200, 201].includes(restore.status), `恢复访问失败: HTTP ${restore.status}`);
    const allowedRead = await request("GET", "/rental/v1/locations", undefined, memberToken);
    checkLocations(allowedRead);
    assert.ok(data(allowedRead).every(row => row.code !== "denied"));
    ok("恢复空间访问后同令牌可读——拒绝确实来自撤权状态");
  }

  {
    // 5) 跨空间读取：验收账号只被授权一个空间，
    //    服务端以会话空间过滤。
    const wsList = await request("GET", "/platform/workspaces", undefined, adminToken);
    const workspaces = (wsList.body?.data ?? []).filter((row) => row.status === "active");
    assert.ok(workspaces.length > 1, "权限验收夹具必须至少有两个有效经营空间");
    const currentWsId = data((await request("GET", "/auth/session-context", undefined, memberToken))).currentWorkspaceId;
    const otherWs = workspaces.find((row) => row.id !== currentWsId);
    const crossRead = await request(
      "GET",
      `/rental/v1/locations?workspaceId=${otherWs.id}`,
      undefined,
      memberToken
    );
    assert.equal(currentWsId, workspaceId);
    assert.equal(otherWs.id, otherId);
    if (crossRead.status === 200) {
      checkLocations(crossRead);
      assert.deepEqual(data(crossRead), data(baseline));
    } else assert.ok([403, 404].includes(crossRead.status));
    ok("跨空间读取被拒绝或只能返回当前会话空间数据");
    // 6) 恢复原空间不授予其他空间的管理权。
    const crossWrite = await request(
      "PUT",
      `/platform/workspaces/${otherWs.id}/members`,
      { userId: created.userId, roleId: created.roleId, dataScope: "all", isActive: true },
      memberToken
    );
    assert.equal(crossWrite.status, 403, `验收账号不得改写其他空间的成员关系: ${crossWrite.status}`);
    ok("跨空间成员关系写入被服务端拒绝");
  }

  console.log("\n租户权限专用库专项：6 项全部通过");
};
