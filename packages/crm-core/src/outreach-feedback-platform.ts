import { crmPlatformData } from "./platform-data-port";
/** 原会话读取与受信服务反馈分别核权。服务负责人仅是委托归属，绝不制造operator会话。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CorePrincipal } from "@rental-os/core-contracts";
import type { CoreServiceOperationScope, CoreServiceOperationTarget, ServicePrincipal } from "@rental-os/core-contracts/service-identities";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";
import { PostgresCrmContactRepository } from "./contact-postgres";
import { PostgresCrmRepository } from "./postgres";
import { lockCrmLeadParent } from "./lead-postgres";
import type { CrmOutreachFeedbackScope } from "./lead-outreach-feedback-contracts";
import type { SystemUserRow } from "@rental-os/platform-contracts";

export type { CrmOutreachFeedbackScope } from "./lead-outreach-feedback-contracts";
export const CRM_OUTREACH_FEEDBACK_OPERATIONS = ["outreach.feedback", "outreach.bounce", "outreach.feedback.pending", "outreach.bounce.pending",
  "lead.outreach.feedback", "lead.outreach.bounce", "lead.outreach.feedback.pending", "lead.outreach.bounce.pending"] as const;
export type CrmOutreachFeedbackOperation = typeof CRM_OUTREACH_FEEDBACK_OPERATIONS[number];
const suppression = (operation: string) => operation.endsWith("outreach.bounce") || operation.endsWith("outreach.bounce.pending");
export const CRM_OUTREACH_FEEDBACK_FIELDS = ["intentId", "sourceEventId", "dispatchKey", "messageId", "channel", "recipient", "occurredAt", "kind", "text"] as const;
export function assertCrmOutreachFeedbackScope(scope: Readonly<CoreServiceOperationScope>) {
  if (scope.coreId !== CRM_CORE_ID || !(CRM_OUTREACH_FEEDBACK_OPERATIONS as readonly string[]).includes(scope.operation) || scope.version !== 1
    || scope.objects.mode !== "selected" || !scope.objects.ids.length
    || scope.fields.some(field => !CRM_OUTREACH_FEEDBACK_FIELDS.includes(field as typeof CRM_OUTREACH_FEEDBACK_FIELDS[number]))
    || CRM_OUTREACH_FEEDBACK_FIELDS.filter(field => field !== "text").some(field => !scope.fields.includes(field)))
    throw new CrmError("denied", "CRM反馈服务只接受操作所属的明确选定对象和原运输关联字段");
}
export function crmOutreachFeedbackTarget(scope: CrmOutreachFeedbackScope, operation: CrmOutreachFeedbackOperation, reply: boolean): CoreServiceOperationTarget {
  if (operation.startsWith("lead.") !== ("leadId" in scope)) throw new CrmError("denied", "反馈操作与客户或线索主关联不一致");
  return { coreId: CRM_CORE_ID, operation, version: 1, objectId: "leadId" in scope ? scope.leadId : scope.customerId, purpose: "original_receipt",
    fields: CRM_OUTREACH_FEEDBACK_FIELDS.filter(field => field !== "text" || reply) };
}
export function createCrmOutreachFeedbackAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
}) {
  async function observe(tx: Tx, user: SystemUserRow, action: "read" | "receive" | "suppress", scope: CrmOutreachFeedbackScope, grant = false, pendingRequired = false) {
    const lead = "leadId" in scope;
    const required = lead ? ["crm:lead:read", "crm:lead-contact-point:read", ...(action === "read" ? [] : ["crm:lead-contact-point:update"])]
      : ["crm:customer:read", "crm:contact-point:read", ...(scope.contactId || action !== "read" ? ["crm:contact:read"] : []),
        ...(action === "read" ? [] : ["crm:contact-point:update"])];
    const explicit = ["crm:outreach:read", `crm:outreach-feedback:${action}`,
      ...(action === "suppress" ? [lead ? "crm:lead-contact-point:scope-denial" : "crm:contact-point:scope-denial"] : [])];
    if (!user.isActive || user.mustChangePassword || user.isSaasAdmin || !["own", "all"].includes(user.dataScope)
      || required.some(code => !hasEffectivePermission(user.permissions, code)) || explicit.some(code => !user.permissions.includes(code)))
      throw new CrmError("denied", "当前成员缺少原反馈或联系拒绝的显式范围权限");
    if (grant) { await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID); }
    const assignments = await crmPlatformData(tx).readCrmMemberAssignment6<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
    const member = assignments[0] && MemberCoreAssignmentSchema.parse({ ...assignments[0], revision: Number(assignments[0].revision),
      tenantId: user.tenantId, coreId: CRM_CORE_ID, userId: user.id });
    const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
    if (assignments.length !== 1 || member?.state !== "assigned" || !binding || binding.container
      || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: lead ? "0.4.0" : pendingRequired ? "0.1.43" : "0.1.42" }))
      throw new CrmError("denied", "当前CRM成员或绑定未提供原反馈账");
    await new PostgresCrmRepository(tx, user.tenantId, async () => { throw Error("Feedback cannot change settings"); }).lockSettings();
    const pendingAvailable = isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.43" });
    const leadAvailable = isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.4.0" });
    const runsAvailable = isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.6.0" });
    if (lead) {
      const current = await lockCrmLeadParent(tx, user.tenantId, user.id, scope.leadId, false);
      if (grant && (current.archived || !["new", "following"].includes(current.state))) throw new CrmError("not_found", "新反馈委托须指向当前本人有效线索");
      return { signature: requestFingerprint([user.id, user.tenantId, user.isActive, user.mustChangePassword, user.dataScope,
        member, binding, current.revision, current.ownerId, required, explicit]), pendingAvailable, leadAvailable, runsAvailable };
    }
    const repository = new PostgresCrmContactRepository(tx, user.tenantId, async () => { throw Error("Feedback cannot change contacts"); });
    const customer = await repository.customer(scope.customerId, user.id);
    if (!customer || customer.tenantId !== user.tenantId || customer.id !== scope.customerId || customer.ownerId !== user.id
      || grant && (customer.archived || customer.mergedIntoId))
      throw new CrmError("not_found", "反馈目标不在当前本人客户范围");
    const contact = scope.contactId ? (await repository.contact(customer.id, scope.contactId))?.relation : undefined;
    if (scope.contactId && !contact) throw new CrmError("not_found", "原联系关系不可读");
    return { signature: requestFingerprint([user.id, user.tenantId, user.isActive, user.mustChangePassword, user.dataScope,
      member, binding, customer.revision, customer.ownerId, contact?.revision ?? null, required, explicit]),
      pendingAvailable, leadAvailable, runsAvailable };
  }
  async function withService<T>(tx: Tx, principal: ServicePrincipal, scope: CrmOutreachFeedbackScope, operation: CrmOutreachFeedbackOperation,
    work: (revalidate: () => Promise<void>, pendingAvailable: boolean, leadAvailable: boolean, runsAvailable: boolean) => Promise<T>, grant = false) {
    if (principal.kind !== "service" || principal.audience !== "service" || !(CRM_OUTREACH_FEEDBACK_OPERATIONS as readonly string[]).includes(operation))
      throw new CrmError("denied", "反馈必须由正式服务主体接纳");
    if (operation.startsWith("lead.") !== ("leadId" in scope)) throw new CrmError("denied", "服务反馈操作不能改派其他主关联");
    const action = suppression(operation) ? "suppress" : "receive", pendingRequired = operation.endsWith(".pending");
    const read = () => lockCrmServiceMember(tx, input.users, { tenantId: principal.tenantId, userId: principal.ownerUserId });
    const observed = await observe(tx, await read(), action, scope, grant, pendingRequired);
    const revalidate = async () => {
      if ((await observe(tx, await read(), action, scope, grant, pendingRequired)).signature !== observed.signature) throw new CrmError("denied", "反馈提交前的当前委托或关系已变化");
    };
    const result = await work(revalidate, observed.pendingAvailable, observed.leadAvailable, observed.runsAvailable); await revalidate(); return result;
  }
  return { withService,
    async grant(tx: Tx, member: { tenantId: string; userId: string }, scope: Readonly<CoreServiceOperationScope>) {
      assertCrmOutreachFeedbackScope(scope);
      if (scope.objects.mode !== "selected") throw new CrmError("denied", "缺少反馈对象范围");
      const user = await lockCrmServiceMember(tx, input.users, member);
      for (const id of [...scope.objects.ids].sort())
        await observe(tx, user, suppression(scope.operation) ? "suppress" : "receive",
          scope.operation.startsWith("lead.") ? { leadId: id } : { customerId: id }, true, scope.operation.endsWith(".pending"));
    },
    async human<T>(tx: Tx, principal: CorePrincipal, scope: CrmOutreachFeedbackScope,
      work: (pendingAvailable: boolean, leadAvailable: boolean, runsAvailable: boolean) => Promise<T>, pendingRequired = false) {
      if (principal.audience !== "operator") throw new CrmError("denied", "原反馈读取仅开放原运营会话");
      const identity = await input.principals.lock(tx, principal, principal.tenantId);
      const observed = await observe(tx, await identity.revalidate(), "read", scope, false, pendingRequired);
      const result = await work(observed.pendingAvailable, observed.leadAvailable, observed.runsAvailable);
      if ((await observe(tx, await identity.revalidate(), "read", scope, false, pendingRequired)).signature !== observed.signature) throw new CrmError("denied", "反馈释放前的当前关系已变化");
      return result;
    }
  };
}
