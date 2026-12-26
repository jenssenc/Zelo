"use strict";
/** 由独占恢复宿主调用，使用其测试管理员和 HTTP 入口，不接受外部环境地址或登录信息。 */
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const ok = label => console.log("  PASS " + label);

module.exports = async function verifyAccess({ adminToken: token, request, data }) {
  const created = {};
  const workspaces = data(await request("GET", "/platform/workspaces", undefined, token));
  const activeWorkspaces = workspaces.filter((workspace) => workspace.status === "active");
  assert.ok(activeWorkspaces.length >= 2, "需要至少两个启用经营空间验证批量授权");
  const roles = data(await request("GET", "/platform/roles", undefined, token));
  const role = roles.find((item) => item.isActive && !item.fixedAllPermissions);
  assert.ok(role, "需要一个可分配的普通启用角色");

  const suffix = randomUUID().replace(/-/gu, "").slice(0, 8).toLowerCase();
  created.account = `atomic_${suffix}`;
  const basePayload = {
    account: created.account,
    displayName: "权限原子提交验收账号",
    roleIds: [role.id],
    isPlatformAdmin: false,
    isActive: true
  };
  const validAccess = {
    workspaceId: activeWorkspaces[0].id,
    roleId: role.id,
    dataScope: "store",
    isActive: true
  };

  const failedCreate = await request("POST", "/platform/users/access", {
    ...basePayload,
    workspaceAccesses: [validAccess, { ...validAccess, workspaceId: "workspace_not_belongs_to_demo" }]
  }, token);
  assert.ok(failedCreate.status >= 400 && failedCreate.status < 500, `非法空间授权应拒绝: HTTP ${failedCreate.status}`);
  const afterFailedCreate = data(await request("GET", "/platform/users", undefined, token));
  assert.equal(afterFailedCreate.some((user) => user.account === created.account), false, "空间授权失败时账号也必须回滚");
  ok("创建账号时任一空间授权失败会整体回滚");

  const createdUser = await request("POST", "/platform/users/access", {
    ...basePayload,
    workspaceAccesses: [
      validAccess,
      { workspaceId: activeWorkspaces[1].id, roleId: role.id, dataScope: "organization", isActive: true }
    ]
  }, token);
  assert.ok([200, 201].includes(createdUser.status), `原子创建失败: HTTP ${createdUser.status}`);
  created.userId = data(createdUser).id;
  const members = await Promise.all(activeWorkspaces.slice(0, 2).map((workspace) => request("GET", `/platform/workspaces/${workspace.id}/members`, undefined, token)));
  assert.equal(members.every((result) => data(result).some((member) => member.userId === created.userId && member.isActive)), true, "成功提交后两个空间都应有启用成员关系");
  ok("账号与多个经营空间授权一次提交成功");

  const failedUpdate = await request("PUT", `/platform/users/${created.userId}/access`, {
    ...basePayload,
    id: created.userId,
    displayName: "不应落库的更新",
    workspaceAccesses: [
      { ...validAccess, isActive: false },
      { ...validAccess, workspaceId: "workspace_not_belongs_to_demo" }
    ]
  }, token);
  assert.ok(failedUpdate.status >= 400 && failedUpdate.status < 500, `更新中的非法空间授权应拒绝: HTTP ${failedUpdate.status}`);
  const afterFailedUpdate = data(await request("GET", "/platform/users", undefined, token)).find((user) => user.id === created.userId);
  assert.equal(afterFailedUpdate?.displayName, basePayload.displayName, "更新失败时账号资料必须回滚");
  const firstMembersAfterFailure = data(await request("GET", `/platform/workspaces/${activeWorkspaces[0].id}/members`, undefined, token));
  assert.equal(firstMembersAfterFailure.find((member) => member.userId === created.userId)?.isActive, true, "更新失败时已有空间授权必须回滚");
  ok("编辑账号时任一空间授权失败会回滚账号与既有授权");

  console.log("\n租户权限原子提交专项：3 项全部通过");
};
