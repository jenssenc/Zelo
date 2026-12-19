import { crmPlatformData } from "./platform-data-port";
/** 触达的每次准备/批准核原会话、显式动作权、CRM成员及绑定；读原收据不恢复外发资格。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import type { CrmOutreachAccess, CrmOutreachRequest } from "./outreach-service";
import type { CrmOutreachDeliveryRequest } from "./outreach-delivery-service";
import type { CrmOutreachTemplateAccess, CrmOutreachTemplateRequest } from "./outreach-template-service";
import { CrmOutreachRunSchema } from "./outreach-run-contracts";
import { assertCrmMaintenanceRunAuthority } from "./maintenance-action-observation";
const automaticPermissions = ["crm:outreach:approve", "crm:outreach:send", "crm:outreach-template:use"];

export function createCrmOutreachAuthority<Tx extends PlatformCoreTransaction>(input: { principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">; access: PlatformCoreAccess<Tx> }) {
  return { async authorize(tx: Tx, request: CrmOutreachRequest): Promise<CrmOutreachAccess> {
    if (request.principal.audience !== "operator" || request.templateAuthorization || !["read", "prepare", "approve", "cancel"].includes(request.action)
      || !["business", "original_receipt"].includes(request.purpose) || request.purpose === "original_receipt" && request.action !== "read")
      throw new CrmError("denied", "触达用途与当前正式动作不符");
    const identity = await input.principals.lock(tx, request.principal, request.principal.tenantId);
    const observe = async () => {
      const user = await identity.revalidate(), required = ["crm:customer:read", "crm:contact-point:read", ...(request.scope.contactId ? ["crm:contact:read"] : [])];
      const explicit = ["crm:outreach:read", ...(request.action === "read" ? [] : [`crm:outreach:${request.action}`])];
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || required.some(code => !hasEffectivePermission(user.permissions, code))
        || explicit.some(code => !user.permissions.includes(code))) throw new CrmError("denied", "当前账号缺少显式触达权限或本人联系关系读取权");
      if (request.purpose === "business") {
        await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
      } else {
        const rows = await crmPlatformData(tx).readCrmMemberAssignment6<Array<{ state: string; revision: bigint | number; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
        const member = rows[0] && MemberCoreAssignmentSchema.parse({ ...rows[0], revision: Number(rows[0].revision), tenantId: user.tenantId, coreId: CRM_CORE_ID, userId: user.id });
        if (rows.length !== 1 || member?.state !== "assigned") throw new CrmError("denied", "当前CRM成员无法核对原触达记录");
      }
      const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
      if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.37" }))
        throw new CrmError("denied", "当前CRM数据未提供触达意图与批准记录");
      const automaticApprovalAllowed = automaticPermissions.every(code => user.permissions.includes(code));
      return { user, binding, automaticApprovalAllowed, signature: requestFingerprint([user.id, user.tenantId, user.dataScope, required, explicit, binding, automaticApprovalAllowed]) };
    };
    const initial = await observe();
    const deliveryRecordsAvailable = isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.38" });
    const authorizationsAvailable = isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.39" });
    return { tenantId: initial.user.tenantId, userId: initial.user.id, deliveryRecordsAvailable, authorizationsAvailable,
      persistentOutreachAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.40" }),
      feedbackRecordsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.42" }),
      pendingFeedbackRecordsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.43" }),
      automaticApprovalAllowed: initial.automaticApprovalAllowed, revalidate: async () => {
      if ((await observe()).signature !== initial.signature) throw new CrmError("denied", "触达释放或提交前的当前授权已变化");
    } };
  }, async authorizeDelivery(tx: Tx, request: CrmOutreachDeliveryRequest): Promise<CrmOutreachAccess> {
    const scoped = request.action === "send" || request.action === "delivery_read";
    if (request.principal.audience !== "operator" || !["controls_read", "configure", "delivery_read", "send"].includes(request.action)
      || !["business", "original_receipt"].includes(request.purpose) || scoped !== Boolean(request.scope)
      || request.purpose === "original_receipt" && !["controls_read", "delivery_read"].includes(request.action))
      throw new CrmError("denied", "触达控制或派发未使用正式动作与范围");
    const identity = await input.principals.lock(tx, request.principal, request.principal.tenantId);
    const observe = async () => {
      const user = await identity.revalidate(), required = scoped ? ["crm:customer:read", "crm:contact-point:read", ...(request.scope?.contactId ? ["crm:contact:read"] : [])] : [];
      const explicit = ["crm:outreach:read", ...(request.action === "configure" ? ["crm:outreach:configure"] : request.action === "send" ? ["crm:outreach:send"] : [])];
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || required.some(code => !hasEffectivePermission(user.permissions, code))
        || explicit.some(code => !user.permissions.includes(code)) || request.action === "configure"
          && !(user.isPlatformAdmin || user.dataScope === "all" && hasEffectivePermission(user.permissions, "system:user:manage")))
        throw new CrmError("denied", "当前身份缺少触达专门动作或租户治理资格");
      if (request.purpose === "business") {
        await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
      } else {
        const rows = await crmPlatformData(tx).readCrmMemberAssignment6<Array<{ state: string; revision: bigint | number; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
        const member = rows[0] && MemberCoreAssignmentSchema.parse({ ...rows[0], revision: Number(rows[0].revision), tenantId: user.tenantId, coreId: CRM_CORE_ID, userId: user.id });
        if (rows.length !== 1 || member?.state !== "assigned") throw new CrmError("denied", "当前成员无法核对原外发事实");
      }
      const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
      if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.38" }))
        throw new CrmError("denied", "当前CRM数据未提供触达频控和派发围栏");
      if (request.action === "send" && request.intentId && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.9.0" })) {
        const [fenced] = await tx.$queryRaw<Array<{ id: string }>>`SELECT "intent_id" AS id FROM "crm_outreach_deliveries" WHERE "tenant_id"=${user.tenantId} AND "intent_id"=${request.intentId}`;
        if (!fenced) {
          const [linked] = await tx.$queryRaw<Array<{ value: unknown }>>`SELECT r.value FROM "crm_outreach_runs" r JOIN "crm_outreach_run_steps" s
            ON r."tenant_id"=s."tenant_id" AND r.id=s."run_id" WHERE s."tenant_id"=${user.tenantId} AND s."intent_id"=${request.intentId}`;
          if (linked) await assertCrmMaintenanceRunAuthority(tx, input.access, user, CrmOutreachRunSchema.parse(typeof linked.value === "string" ? JSON.parse(linked.value) : linked.value));
        }
      }
      const automaticApprovalAllowed = automaticPermissions.every(code => user.permissions.includes(code));
      return { user, binding, automaticApprovalAllowed, signature: requestFingerprint([user.id, user.tenantId, user.dataScope, required, explicit, binding, automaticApprovalAllowed]) };
    };
    const initial = await observe();
    return { tenantId: initial.user.tenantId, userId: initial.user.id, deliveryRecordsAvailable: true,
      authorizationsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.39" }),
      persistentOutreachAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.40" }),
      feedbackRecordsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.42" }),
      pendingFeedbackRecordsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.43" }),
      automaticApprovalAllowed: initial.automaticApprovalAllowed, revalidate: async () => {
      if ((await observe()).signature !== initial.signature) throw new CrmError("denied", "原外发提交或释放前的当前授权已变化");
    } };
  }, async authorizeTemplate(tx: Tx, request: CrmOutreachTemplateRequest): Promise<CrmOutreachTemplateAccess> {
    if (request.principal.audience !== "operator" || !["read", "create", "publish", "revoke", "use"].includes(request.action)
      || !["business", "original_receipt"].includes(request.purpose) || request.purpose === "original_receipt" && !["read", "revoke"].includes(request.action))
      throw new CrmError("denied", "触达模板未使用正式动作和当前身份");
    const identity = await input.principals.lock(tx, request.principal, request.principal.tenantId);
    const observe = async () => {
      const user = await identity.revalidate(), required = request.action === "revoke" ? [] : ["crm:customer:read", "crm:contact-point:read",
        ...(request.scope.contactId ? ["crm:contact:read"] : []), ...(request.action === "publish" ? ["system:integration:manage"] : [])];
      const explicit = [request.action === "revoke" ? "crm:outreach-template:revoke" : "crm:outreach-template:read",
        ...(request.action === "read" || request.action === "revoke" ? [] : [`crm:outreach-template:${request.action}`]),
        ...(request.action === "use" ? ["crm:outreach:prepare"] : [])];
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || required.some(code => !hasEffectivePermission(user.permissions, code))
        || explicit.some(code => !user.permissions.includes(code))) throw new CrmError("denied", "当前账号缺少模板专门动作、本人关系权或原发布管理资格");
      if (request.purpose === "business") {
        await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
      } else {
        const rows = await crmPlatformData(tx).readCrmMemberAssignment6<Array<{ state: string; revision: bigint | number; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
        const member = rows[0] && MemberCoreAssignmentSchema.parse({ ...rows[0], revision: Number(rows[0].revision), tenantId: user.tenantId, coreId: CRM_CORE_ID, userId: user.id });
        if (rows.length !== 1 || member?.state !== "assigned") throw new CrmError("denied", "当前CRM成员不能核对或撤回原模板授权");
      }
      const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
      if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.39" }))
        throw new CrmError("denied", "当前CRM数据未提供有界模板授权");
      const automaticApprovalAllowed = automaticPermissions.every(code => user.permissions.includes(code));
      return { user, binding, automaticApprovalAllowed, signature: requestFingerprint([user.id, user.tenantId, user.dataScope, required, explicit, binding, automaticApprovalAllowed]) };
    };
    const initial = await observe();
    return { tenantId: initial.user.tenantId, userId: initial.user.id, deliveryRecordsAvailable: true, authorizationsAvailable: true,
      persistentOutreachAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.40" }),
      feedbackRecordsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.42" }),
      pendingFeedbackRecordsAvailable: isCoreVersionSupported(initial.binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.43" }),
      automaticApprovalAllowed: initial.automaticApprovalAllowed, revalidate: async () => {
        if ((await observe()).signature !== initial.signature) throw new CrmError("denied", "模板提交或释放前的当前授权已变化");
      } };
  } };
}
