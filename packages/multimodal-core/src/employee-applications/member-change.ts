/** 岗位变更使用原企业成员修订。核实可接任的管理员时，账号、原 Core 分配和办理权都须仍有效。 */
import type { SystemUserRow } from "@rental-os/platform-contracts";
import type { Enterprise, EnterpriseMember } from "../contracts";
import { MultimodalError } from "../contracts";

export type AdministratorCheck = (enterprise: Enterprise, userId: string) => Promise<boolean>;

export async function administratorAvailable(enterprise: Enterprise, userId: string, user: SystemUserRow | undefined,
  permitted: (user: SystemUserRow, code: string) => boolean, assigned: (user: SystemUserRow) => Promise<boolean>) {
  if (!user || user.id !== userId || user.tenantId !== enterprise.tenantId || !user.isActive || user.isSaasAdmin
    || user.mustChangePassword || user.locationScope?.mode === "selected"
    || !["enterprise:read", "members:read", "members:manage"].every(p => permitted(user, p))) return false;
  if (user.dataScope === "all") {
    if (permitted(user, "supervision:read")) return false;
  } else if (!(user.dataScope === "own" && enterprise.createdBy === user.id
    || user.dataScope === "organization" && user.organizationId && user.organizationId === enterprise.organizationId)) return false;
  return assigned(user);
}

export async function requireAdministrator(enterprise: Enterprise, ids: string[], check?: AdministratorCheck) {
  if (check) for (const id of ids) if (await check(enterprise, id)) return;
  throw new MultimodalError("state_conflict", "须有可登录、已分配本 Core 且可管理本企业成员的管理员，请先核实授权或落实接任人");
}

export async function checkMemberChange(enterprise: Enterprise, members: EnterpriseMember[],
  command: Pick<EnterpriseMember,"userId"|"role"|"active"|"evidence">, check?: AdministratorCheck) {
  if (members.some(m => m.enterpriseId !== enterprise.id)) throw new MultimodalError("denied", "成员范围已变化");
  const original = members.find(m => m.userId === command.userId);
  if (!command.active && (!original?.active || original.role !== command.role || !command.evidence.trim()
    || original.evidence.trim() === command.evidence.trim()))
    throw new MultimodalError("state_conflict", "撤销只针对在岗成员的原岗位，请单独填写本次撤销原因");
  if (command.active && command.role === "administrator") {
    await requireAdministrator(enterprise, [command.userId], check);
  } else if (original?.active && original.role === "administrator") {
    const successors = members.filter(m => m.userId !== original.userId && m.active && m.role === "administrator");
    await requireAdministrator(enterprise, successors.map(m => m.userId), check);
  }
}
