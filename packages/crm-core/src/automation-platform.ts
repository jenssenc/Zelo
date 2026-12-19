import { crmPlatformData } from "./platform-data-port";
/** 人类管理沿原签名会话；后台仅核已发布规则的原委托账号和当前CRM资格，不制造会话。 */
import { ForbiddenException } from "@nestjs/common";
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CorePrincipal } from "@rental-os/core-contracts";
import type { AutomationActor, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { CRM_CORE_ID, CRM_DATA_READABLE } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";

export type CrmAutomationManagementAction = "read" | "manage" | "publish" | "control";
export function createCrmAutomationAuthority<Tx extends PlatformCoreTransaction>(input: {
  users: AutomationIdentityReader<Tx>; principals: PlatformPrincipalAuthority<Tx>; access: PlatformCoreAccess<Tx>;
}) {
  async function observe(tx: Tx, actor: AutomationActor, purpose: AutomationObservationPurpose,
    action: CrmAutomationManagementAction | "run", minimumDataVersion = "0.1.35") {
    const user = await lockCrmServiceMember(tx, input.users, { tenantId: actor.tenantId, userId: actor.userId });
    const required = ["crm:automation:read", PLATFORM_AUTOMATION_PERMISSION,
      ...(action === "read" ? [] : [`crm:automation:${action}`]),
      ...(action === "run" ? ["crm:customer:read", "crm:task:read", ...(purpose === "business" ? ["crm:task:create", "crm:task:process"] : [])] : [])];
    if (actor.audience !== "operator" || !["own", "all"].includes(user.dataScope)
      || required.some(code => code.startsWith("crm:automation:") ? !user.permissions.includes(code) : !hasEffectivePermission(user.permissions, code)))
      throw new ForbiddenException("当前账号缺少原自动化委托权限或CRM本人范围");
    if (purpose === "business") {
      await input.access.requireMember(tx, user, CRM_CORE_ID);
      await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
    } else {
      const rows = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: bigint | number; operationId: string }>>([actor.tenantId, CRM_CORE_ID, actor.userId]);
      const assignment = rows[0] && MemberCoreAssignmentSchema.parse({ ...rows[0], revision: Number(rows[0].revision),
        tenantId: actor.tenantId, coreId: CRM_CORE_ID, userId: actor.userId });
      if (rows.length !== 1 || assignment?.state !== "assigned") throw new ForbiddenException("当前CRM原结果成员资格已撤回");
    }
    const binding = await input.access.binding(tx, { tenantId: actor.tenantId, coreId: CRM_CORE_ID });
    if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: minimumDataVersion }))
      throw new ForbiddenException("当前CRM绑定未提供自动化数据");
    return { user, signature: requestFingerprint([binding, user.id, user.tenantId, user.isActive, user.mustChangePassword,
      user.dataScope, required.map(code => [code, user.permissions.includes(code), hasEffectivePermission(user.permissions, code)])]) };
  }
  return {
    async delegate(tx: Tx, actor: AutomationActor, purpose: AutomationObservationPurpose) {
      // 停用后只读原任务结果，不要求仍可发起新动作。
      const action = purpose === "original_receipt" ? "read" : "run", initial = await observe(tx, actor, purpose, action);
      if (purpose === "original_receipt" && ["crm:customer:read", "crm:task:read"].some(code => !hasEffectivePermission(initial.user.permissions, code)))
        throw new ForbiddenException("当前客户或待办原结果不可读");
      return { bindingSignature: initial.signature, revalidate: async () => {
        const current = await observe(tx, actor, purpose, action);
        if (current.signature !== initial.signature || purpose === "original_receipt"
          && ["crm:customer:read", "crm:task:read"].some(code => !hasEffectivePermission(current.user.permissions, code)))
          throw new ForbiddenException("自动化释放或提交前的当前授权已变化");
      } };
    },
    async management(tx: Tx, principal: CorePrincipal, action: CrmAutomationManagementAction, purpose: AutomationObservationPurpose = "business",
      minimumDataVersion = "0.1.35") {
      const signed = await input.principals.lock(tx, principal, principal.tenantId);
      const actor: AutomationActor = { tenantId: principal.tenantId, userId: principal.subjectId, audience: "operator" };
      if (principal.audience !== "operator") throw new ForbiddenException("CRM自动化仅接受原运营会话");
      const initial = await observe(tx, actor, purpose, action, minimumDataVersion);
      return { user: initial.user, revalidate: async () => {
        await signed.revalidate();
        if ((await observe(tx, actor, purpose, action, minimumDataVersion)).signature !== initial.signature)
          throw new ForbiddenException("CRM自动化管理权限已变化");
      } };
    }
  };
}
