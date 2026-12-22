/** T48准备原权限与业务关系差异；不创建申请，不调用成员/角色写方法，不把分析变成批准。 */
import { MultimodalError } from "../../src/contracts";
import { PermissionChangeOutput, PermissionIdentitySnapshot, PermissionTaskImpact, type PermissionChangeInput } from "./contracts";
import type { CommonToolCall, CommonToolLimits } from "./ports";
import { permissionManualEntry } from "./navigation";
export async function preparePermissionChange(input: PermissionChangeInput, call: CommonToolCall, limits: CommonToolLimits) {
  if (call.principal.audience !== "operator") throw new MultimodalError("denied", "当前没有client受限身份权限管理投影");
  const base = { persisted: false, executable: false, identityRevision: null, relation: null, desired: null, difference: null,
    impacts: [], tasks: { status: "not_connected" }, reviewOwners: [], materials: null, manualEntry: permissionManualEntry(input), identityEntries: [] };
  const unavailable = (status: "not_connected" | "unavailable", missing: string) => PermissionChangeOutput.parse({ ...base, status, missing: [missing] });
  const add = input.permissions.add, remove = input.permissions.remove, asked = [...new Set([...add, ...remove])];
  if (new Set(add).size !== add.length || new Set(remove).size !== remove.length || add.some(code => remove.includes(code)) || asked.length > 20)
    throw new MultimodalError("state_conflict", "每次准备至多20项互不重复的权限调整");
  if (!call.identity) return unavailable("not_connected", "target_identity_permission_read");
  const observed = await call.identity.readIn(call, input);
  if (!observed) return unavailable("unavailable", "current_identity_access");
  const identity = PermissionIdentitySnapshot.parse(observed), expectedAudience = input.scope === "customer_member" ? "client" : "operator";
  if (identity.userId !== input.targetUserId || identity.tenantId !== call.principal.tenantId || identity.audience !== expectedAudience
    || new Set(identity.inspectedPermissions).size !== asked.length || asked.some(code => !identity.inspectedPermissions.includes(code))
    || identity.effectivePermissions.some(code => !asked.includes(code))) return unavailable("unavailable", "current_identity_access");
  // 业务成员读取再次走MM02自己的企业/客户当前权限，公共账号可见并不等于该业务关系可见。
  const members = input.scope === "enterprise_member" ? await call.core.enterprise.members(call.principal, input.enterpriseId)
    : await call.core.directory.customerMembers(call.principal, input.enterpriseId, input.customerId);
  if (members.length > limits.maxSourceRows) return unavailable("not_connected", "bounded_member_read");
  if (members.some(row => row.enterpriseId !== input.enterpriseId || input.scope === "customer_member" && (!("partyId" in row) || row.partyId !== input.customerId))
    || new Set(members.map(row => row.userId)).size !== members.length) throw new MultimodalError("denied", "原业务成员范围或版本无法核定");
  const previous = members.find(row => row.userId === input.targetUserId);
  if ((previous?.revision ?? 0) !== input.expectedRelationRevision) throw new MultimodalError("revision_conflict", "原成员版本已变化，请读取后重新准备");
  if (!previous && !input.desired.active) throw new MultimodalError("not_found", "不存在可停用的原成员关系");
  const current = previous ? { role: previous.role, active: previous.active, revision: previous.revision } : null;
  const changed = !current || current.active !== input.desired.active || current.role !== input.desired.role;
  const administrators = members.filter(row => row.active && row.role === "administrator");
  const impacts: Array<"current_tasks_require_reauthorization" | "business_relationship_only" | "last_administrator_requires_review" | "account_not_ready" | "permission_scope_requires_manual_review"> = ["business_relationship_only", "permission_scope_requires_manual_review"];
  const changes = { add: add.filter(code => !identity.effectivePermissions.includes(code)), remove: remove.filter(code => identity.effectivePermissions.includes(code)), relationChanged: changed };
  if (changes.add.length || changes.remove.length || changed) impacts.push("current_tasks_require_reauthorization");
  if (previous?.active && previous.role === "administrator" && (!input.desired.active || input.desired.role !== "administrator") && administrators.length <= 1)
    impacts.push("last_administrator_requires_review");
  if (!identity.active || identity.mustChangePassword || !identity.coreAssigned) impacts.push("account_not_ready");
  const tasks = PermissionTaskImpact.parse(call.identity.taskImpactsIn ? await call.identity.taskImpactsIn(call, input) : { status: "not_connected" });
  if (tasks.status === "available" && tasks.taskIds.length > limits.maxSourceRows) throw new MultimodalError("denied", "原任务影响源超出本次读取限额");
  return PermissionChangeOutput.parse({ ...base, status: "prepared", identityRevision: identity.sourceRevision, relation: current, desired: input.desired,
    difference: changes, impacts, tasks, reviewOwners: administrators.slice(0, 20).map(row => row.userId),
    materials: { targetUserId: input.targetUserId, enterpriseId: input.enterpriseId, customerId: input.scope === "customer_member" ? input.customerId : null,
      reason: input.reason, identityRoleIds: identity.roleIds }, missing: tasks.status === "not_connected" ? ["task_impact_read"] : [],
    identityEntries: identity.managementEntries.map(path => ({ kind: "platform_page", audience: "operator", path })) });
}
