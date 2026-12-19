import { crmPlatformData } from "./platform-data-port";
/** 分群沿原签名身份与公共持久委托核权；基础客户共享不扩大名单或活动/邮件字段范围。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CorePrincipal } from "@rental-os/core-contracts";
import type { AutomationActor, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";
import type { CrmSegmentCriteria } from "./segment-contracts";

export function createCrmSegmentAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
}) {
  async function observe(tx: Tx, actor: AutomationActor, action: "read" | "manage" | "publish" | "run",
    purpose: AutomationObservationPurpose, criteria?: CrmSegmentCriteria) {
    const user = await lockCrmServiceMember(tx, input.users, { tenantId: actor.tenantId, userId: actor.userId });
    const explicit = ["crm:segment:read", ...(action === "read" ? [] : [`crm:segment:${action}`]),
      ...(action === "publish" ? ["crm:segment:run", "crm:automation:read", "crm:automation:publish", "crm:automation:run"] : []),
      ...(action === "run" ? ["crm:automation:run"] : []), ...(criteria?.sinceContactDays ? ["crm:outreach-feedback:read"] : [])];
    const effective = ["crm:customer:read", ...(criteria?.sinceContactDays ? ["crm:activity:read", "crm:opportunity:read", "crm:contact:read"] : []),
      ...(["publish", "run"].includes(action) ? [PLATFORM_AUTOMATION_PERMISSION] : [])];
    if (actor.audience !== "operator" || !["own", "all"].includes(user.dataScope)
      || explicit.some(code => !user.permissions.includes(code)) || effective.some(code => !hasEffectivePermission(user.permissions, code)))
      throw new CrmError("denied", "当前账号缺少本人维护分群或原联系依据的读取/委托资格");
    if (purpose === "business") { await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID); }
    const [row] = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([actor.tenantId, CRM_CORE_ID, actor.userId]);
    const assignment = row && MemberCoreAssignmentSchema.parse({ ...row, revision: Number(row.revision), tenantId: actor.tenantId,
      coreId: CRM_CORE_ID, userId: actor.userId });
    if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "当前CRM分群成员资格已撤回");
    const binding = await input.access.binding(tx, { tenantId: actor.tenantId, coreId: CRM_CORE_ID });
    if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.7.0" }))
      throw new CrmError("denied", "当前CRM绑定未提供动态维护分群数据");
    return { user, signature: requestFingerprint([user.id, user.tenantId, user.dataScope, assignment, binding,
      explicit.map(code => [code, user.permissions.includes(code)]), effective.map(code => [code, hasEffectivePermission(user.permissions, code)])]) };
  }
  async function lease(tx: Tx, actor: AutomationActor, action: "read" | "manage" | "publish" | "run",
    purpose: AutomationObservationPurpose, criteria?: CrmSegmentCriteria) {
    const initial = await observe(tx, actor, action, purpose, criteria);
    return { user: initial.user, signature: initial.signature, revalidate: async () => {
      if ((await observe(tx, actor, action, purpose, criteria)).signature !== initial.signature)
        throw new CrmError("denied", "维护分群释放或提交前的当前资格已变化");
    } };
  }
  return {
    async human(tx: Tx, principal: CorePrincipal, action: "read" | "manage" | "publish",
      purpose: AutomationObservationPurpose = "business", criteria?: CrmSegmentCriteria) {
      if (principal.audience !== "operator") throw new CrmError("denied", "维护分群仅接受原运营会话");
      const signed = await input.principals.lock(tx, principal, principal.tenantId);
      const current = await lease(tx, { tenantId: principal.tenantId, userId: principal.subjectId, audience: "operator" }, action, purpose, criteria);
      return { ...current, revalidate: async () => { await signed.revalidate(); await current.revalidate(); } };
    },
    delegate: (tx: Tx, actor: AutomationActor, purpose: AutomationObservationPurpose, criteria?: CrmSegmentCriteria) =>
      lease(tx, actor, purpose === "business" ? "run" : "read", purpose, criteria)
  };
}
