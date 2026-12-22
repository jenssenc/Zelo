/** 复用租户人员邀请和原 Core 分配，不从姓名、邮箱查询结果推断接受人。 */
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { SystemRoleRow, SystemUserRow } from "@rental-os/platform-contracts";
import type { InviteTenantOperatorRequest, TenantOperatorInvitationRow } from "@rental-os/platform-contracts/tenant-messaging";
import { MultimodalError } from "../contracts";
import type { StaffRequest } from "./contracts";

type Assignment = { tenantId: string; coreId: string; userId: string; operationId: string; state: string };
export interface StaffPlatform {
  invitations: {
    currentInvitationManager(): Promise<{ tenantId: string; userId: string }>;
    checkEmail(email: string): Promise<{ exists: boolean; pendingInvitation: boolean }>;
    send(input: InviteTenantOperatorRequest): Promise<unknown>;
    readBindingByKey(key: string): Promise<{tenantId: string; invitedBy: string; email: string; organizationId?: string;
      roleIds: string[]; workspaceAccessCount: number; status: TenantOperatorInvitationRow["status"];
      acceptedUserId: string | null; deliveryStatus: string}>;
  };
  directory: { listUsers(tenantId:string): Promise<SystemUserRow[]> };
  roles: { listRoles(tenant: string): Promise<SystemRoleRow[]> };
  /** 服务端按租户配置，禁止表单指定平台角色。 */
  roleId(tenant: string, role: StaffRequest["role"]): string | undefined;
  core: {
    memberAssignment(input: {coreId:string;userId:string}): Promise<
      {status:"recorded";assignment:Assignment}|{status:"unavailable"}>;
    changeMemberAssignment(actor: CorePrincipal, input: unknown): Promise<Assignment>;
    readMemberAssignmentOperation(actor: CorePrincipal, input: unknown): Promise<
      {status: "recorded"; assignment: Assignment} | {status: "unavailable"}>;
  };
}
const domains: Record<StaffRequest["role"], string[]> = {
  administrator: ["members","parties","accounts","qualifications","customer-members"],
  business: ["orders","inquiries","transport","parties","messages","support"],
  dispatch: ["plans","commissions","waybills","transport","handovers","exceptions","resource-safety","messages"],
  operations: ["waybills","transport","handovers","exceptions","resource-safety","messages"],
  finance: ["settlements","invoices","billing","reporting","accounts","messages"]
};
const deny = () => new MultimodalError("denied", "请先核实原邀请、账号和本企业岗位授权");
function permits(role: StaffRequest["role"], codes: string[]) {
  return codes.includes("multimodal:enterprise:read") && codes.every(code => {
    if (code === "multimodal:enterprise:read") return true;
    // 允许原已核准角色显式配置岗位交接读取，不因任职自动授予审批、派单或资金办理权。
    if (role === "administrator" && ["orders","waybills","handovers","settlements"]
      .some(domain => code === "multimodal:" + domain + ":read")) return true;
    if (role === "business" && code === "multimodal:customer-members:read")
      return codes.includes("multimodal:parties:read");
    // 仅接纳受控角色显式配置的本企业客服办理权，不随管理员岗位自动授予公共转交权。
    if (role === "administrator" && ["multimodal:support:read","multimodal:support:manage"].includes(code)) return true;
    const parts = code.split(":"), [core, domain, action] = parts;
    return core === "multimodal" && !code.includes("*") && domains[role].includes(domain) && !!action && parts.length === 3
      && !["self","assign","supervision","supervise","supervision-note","performance-confirm","performance-configure"].includes(action);
  }) && codes.some(code => code !== "multimodal:enterprise:read" && code.endsWith(":read"))
    && (role !== "administrator" || ["members:read","members:manage"].every(key => codes.includes("multimodal:" + key)));
}
export function checkStaffUser(v: StaffRequest, user?: SystemUserRow) {
  if (!user || user.tenantId !== v.tenantId || user.id !== v.targetUserId || user.account !== v.email
    || !user.isActive || user.mustChangePassword || user.isPlatformAdmin || user.isSaasAdmin
    || user.organizationId !== v.organizationId || user.dataScope !== "organization" || user.locationScope?.mode === "selected"
    || user.roleIds.length !== 1 || user.roleIds[0] !== v.platformRoleId || !permits(v.role, user.permissions)) throw deny();
}
export class StaffPlatformAccess {
  constructor(private readonly host: StaffPlatform) {}
  async manager(p: CorePrincipal) {
    const actor = await this.host.invitations.currentInvitationManager();
    if (actor.userId !== p.subjectId || actor.tenantId !== p.tenantId || p.audience !== "operator") throw deny();
  }
  async role(v: StaffRequest) {
    const id = this.host.roleId(v.tenantId, v.role);
    const role = id && (await this.host.roles.listRoles(v.tenantId)).find(r => r.id === id);
    if (!role || role.tenantId !== v.tenantId || !role.isActive || role.fixedAllPermissions || role.code === "TENANT_ADMIN"
      || role.dataScope !== "organization" || !permits(v.role, role.permissions)
      || !permits(v.role,[...role.permissions,...role.buttonPermissions]) || v.platformRoleId && v.platformRoleId !== id)
      throw new MultimodalError("state_conflict", "请配置本租户对应岗位的最小组织范围角色");
    return role.id;
  }
  async existing(p:CorePrincipal,v:StaffRequest) {
    await this.manager(p);
    if(v.tenantId!==p.tenantId || v.state!=="pending" || !v.organizationId || v.invitationKey || v.targetUserId) throw deny();
    const roleId=await this.role(v);
    const matches=(await this.host.directory.listUsers(p.tenantId)).filter(user=>user.tenantId===v.tenantId && user.account===v.email);
    if(matches.length!==1) throw deny();
    const user=matches[0];
    if(user.displayName!==v.name || user.phone!==v.phone || user.id===p.subjectId || user.id===v.applicant) throw deny();
    checkStaffUser({...v,platformRoleId:roleId,targetUserId:user.id},user);
    return {userId:user.id,roleId};
  }
  async preflight(v: StaffRequest) {
    const roleId = await this.role(v), email = await this.host.invitations.checkEmail(v.email);
    if (email.exists || email.pendingInvitation)
      throw new MultimodalError("state_conflict", "邮箱已有账号或待接受邀请，请核对原账号关联");
    return roleId;
  }
  async checkFirstAssignment(p:CorePrincipal, userId:string) {
    await this.manager(p);
    const existing=await this.host.core.memberAssignment({coreId:"multimodal",userId});
    // 正式写入仍带 expectedRevision=0，由公共服务判定首次分配。不能恢复已撤销的授权。
    if(existing.status!=="unavailable")
      throw new MultimodalError("state_conflict","已有分配历史，请核对当前分配或由公共人员管理方办理授权变更");
  }
  async invite(p: CorePrincipal, v: StaffRequest) {
    if (!v.invitationKey || !v.organizationId || !v.platformRoleId || v.approver !== p.subjectId) throw deny();
    await this.manager(p);
    await this.role(v);
    await this.host.invitations.send({ email: v.email, displayName: v.name, organizationId: v.organizationId,
      roleIds: [v.platformRoleId], workspaceAccesses: [], idempotencyKey: v.invitationKey });
  }
  async observe(v: StaffRequest) {
    if (!v.invitationKey || !v.approver || !v.platformRoleId) throw deny();
    const original = await this.host.invitations.readBindingByKey(v.invitationKey);
    if (original.tenantId !== v.tenantId || original.invitedBy !== v.approver || original.email !== v.email
      || original.organizationId !== v.organizationId || original.roleIds.length !== 1 || original.roleIds[0] !== v.platformRoleId
      || original.workspaceAccessCount !== 0) throw deny();
    return original;
  }
  async assignment(p: CorePrincipal, v: StaffRequest, start: boolean) {
    const operationId=v.existingAssignmentKey??v.invitationKey;
    if (!v.targetUserId || !operationId || v.existingAssignmentKey && v.invitationKey || v.assignmentActor !== p.subjectId
      || v.tenantId!==p.tenantId || v.state!=="assigning") throw deny();
    await this.manager(p);
    const key = { coreId: "multimodal", operationId, userId: v.targetUserId };
    const result = start ? await this.host.core.changeMemberAssignment(p, { ...key, expectedRevision: 0, state: "assigned" })
      : await this.host.core.readMemberAssignmentOperation(p, key).then(r => r.status === "recorded" ? r.assignment : undefined);
    if (!result || result.tenantId !== v.tenantId || result.userId !== key.userId || result.operationId !== key.operationId
      || result.coreId !== key.coreId || result.state !== "assigned") throw new MultimodalError("state_conflict", "尚未核实原账号分配，请核对原分配记录");
  }
}
