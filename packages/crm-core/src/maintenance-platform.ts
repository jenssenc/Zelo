import { crmPlatformData } from "./platform-data-port";
/** 维护沿原签名身份或公共持久委托核权；配方管理不授执行权，基础共享不开放维护名单。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CorePrincipal } from "@rental-os/core-contracts";
import type { AutomationActor, AutomationObservationPurpose } from "@rental-os/core-contracts/automation";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { PLATFORM_AUTOMATION_PERMISSION } from "@rental-os/platform-contracts/automation";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";
import type { CrmMaintenanceInput } from "./maintenance-contracts";
type Action = "read" | "manage" | "publish" | "run" | "date-read" | "date-manage" | "takeover" | "resume" | "control-read";
async function observeCurrent<Tx extends PlatformCoreTransaction>(tx: Tx, access: PlatformCoreAccess<Tx>, actor: AutomationActor,
  user: SystemUserRow, action: Action, purpose: AutomationObservationPurpose, definition?: CrmMaintenanceInput) {
    const dates = action.startsWith("date-"), scenario = definition?.scenario.kind;
    const contacts = Boolean(definition?.criteria.sinceContactDays || scenario && scenario !== "renewal");
    const control = ["takeover", "resume", "control-read"].includes(action);
    const actionKind = definition?.action?.kind, executing = ["publish", "run", "resume"].includes(action);
    const explicit = dates ? ["crm:maintenance-date:read", ...(action === "date-manage" ? ["crm:maintenance-date:manage"] : [])]
      : ["crm:maintenance:read", ...(action === "read" || control ? [] : [`crm:maintenance:${action}`]),
        ...(control ? ["crm:automation:read", ...(action === "control-read" ? [] : ["crm:automation:takeover"])] : []),
        ...(executing ? ["crm:automation:read", "crm:automation:run"] : []),
        ...(["publish", "resume"].includes(action) ? ["crm:maintenance:publish", "crm:maintenance:run", "crm:automation:publish"] : []),
        ...(action === "resume" ? ["crm:maintenance:manage"] : []),
        ...(contacts ? ["crm:outreach-feedback:read"] : []), ...(scenario === "renewal" ? ["crm:maintenance-date:read"] : []),
        ...(actionKind && executing ? ["crm:maintenance:act"] : []),
        ...(actionKind === "outreach" ? ["crm:outreach-run:read", "crm:outreach:read", "crm:outreach-template:read",
          ...(executing ? ["crm:outreach-run:schedule", "crm:outreach:prepare", "crm:outreach:send", "crm:outreach-template:use"] : [])] : [])];
    const effective = ["crm:customer:read", ...(action === "date-manage" ? ["crm:customer:update"] : []),
      ...(contacts ? ["crm:activity:read", "crm:opportunity:read", "crm:contact:read"] : []),
      ...(["opportunity-stalled", "post-win", "dormant"].includes(scenario ?? "") ? ["crm:opportunity:read"] : []),
      ...(scenario === "follow-up-due" ? ["crm:task:read"] : []),
      ...(actionKind === "task" ? ["crm:task:read"] : []),
      ...(actionKind === "outreach" ? ["crm:contact-point:read", ...(definition!.action!.kind === "outreach" && definition!.action!.targets.some(target => target.contactId) ? ["crm:contact:read"] : [])] : []),
      ...(executing ? [PLATFORM_AUTOMATION_PERMISSION, "crm:task:read", "crm:task:create", "crm:task:process"] : []),
      ...(action === "takeover" ? [PLATFORM_AUTOMATION_PERMISSION] : [])];
    if (actor.audience !== "operator" || user.id !== actor.userId || user.tenantId !== actor.tenantId || user.isSaasAdmin || !user.isActive || user.mustChangePassword || !["own", "all"].includes(user.dataScope)
      || explicit.some(code => !user.permissions.includes(code)) || effective.some(code => !hasEffectivePermission(user.permissions, code)))
      throw new CrmError("denied", "当前账号缺少本人维护配方、原事实或发布执行资格");
    if (purpose === "business") { await access.requireMember(tx, user, CRM_CORE_ID); await access.requireBusinessAdmission(tx, CRM_CORE_ID); }
    const [row] = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([actor.tenantId, CRM_CORE_ID, actor.userId]);
    const assignment = row && MemberCoreAssignmentSchema.parse({ ...row, revision: Number(row.revision), tenantId: actor.tenantId,
      coreId: CRM_CORE_ID, userId: actor.userId });
    if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "当前CRM维护成员资格已撤回");
    const binding = await access.binding(tx, { tenantId: actor.tenantId, coreId: CRM_CORE_ID });
    if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: control ? "0.11.0" : actionKind ? "0.9.0" : "0.8.0" }))
      throw new CrmError("denied", "当前CRM绑定未提供事件与时间维护数据");
    return { user, takeoverAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.11.0" }),
      signature: requestFingerprint([user.id, user.tenantId, user.dataScope, assignment, binding,
      explicit.map(code => [code, user.permissions.includes(code)]), effective.map(code => [code, hasEffectivePermission(user.permissions, code)])]) };
}
/** 只消费原Auth/后台委托刚锁定的当前user；手工派发与后台复用同一维护委托指纹。 */
export async function readCrmMaintenanceExecutionSignature<Tx extends PlatformCoreTransaction>(tx: Tx, access: PlatformCoreAccess<Tx>,
  user: SystemUserRow, definition: CrmMaintenanceInput) {
  return (await observeCurrent(tx, access, { tenantId: user.tenantId, userId: user.id, audience: "operator" }, user, "run", "business", definition)).signature;
}
export function createCrmMaintenanceAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
}) {
  const observe = async (tx: Tx, actor: AutomationActor, action: Action, purpose: AutomationObservationPurpose, definition?: CrmMaintenanceInput) =>
    observeCurrent(tx, input.access, actor, await lockCrmServiceMember(tx, input.users, { tenantId: actor.tenantId, userId: actor.userId }), action, purpose, definition);
  async function lease(tx: Tx, actor: AutomationActor, action: Action, purpose: AutomationObservationPurpose, definition?: CrmMaintenanceInput) {
    const initial = await observe(tx, actor, action, purpose, definition);
    return { ...initial, revalidate: async () => {
      if ((await observe(tx, actor, action, purpose, definition)).signature !== initial.signature)
        throw new CrmError("denied", "维护释放或提交前的当前身份与字段资格已变化");
    } };
  }
  return {
    async human(tx: Tx, principal: CorePrincipal, action: Exclude<Action, "run">,
      purpose: AutomationObservationPurpose = "business", definition?: CrmMaintenanceInput) {
      if (principal.audience !== "operator") throw new CrmError("denied", "维护仅接受原运营会话");
      const signed = await input.principals.lock(tx, principal, principal.tenantId);
      const current = await lease(tx, { tenantId: principal.tenantId, userId: principal.subjectId, audience: "operator" }, action, purpose, definition);
      return { ...current, revalidate: async () => { await signed.revalidate(); await current.revalidate(); } };
    },
    delegate: (tx: Tx, actor: AutomationActor, purpose: AutomationObservationPurpose, definition?: CrmMaintenanceInput) =>
      lease(tx, actor, purpose === "business" ? "run" : "read", purpose, definition)
  };
}
