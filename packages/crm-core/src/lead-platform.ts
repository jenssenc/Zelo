import { crmPlatformData } from "./platform-data-port";
/** 线索复用原身份、成员、准入与绑定。公海及租户范围分别需要显式权限，不继承客户共享。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CoreBinding } from "@rental-os/core-contracts";
import { PlatformCoreAccess, type PlatformCoreTransaction } from "@rental-os/platform-core-host";
import { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import type { CrmLeadAccess, CrmLeadRequest } from "./lead-ports";

export function createCrmLeadAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">; access: PlatformCoreAccess<Tx>;
}) {
  return { async authorize(tx: Tx, request: CrmLeadRequest): Promise<CrmLeadAccess & { revalidate(): Promise<void> }> {
    if (request.principal.audience !== "operator" || request.purpose === "original_receipt" && request.action !== "read")
      throw new CrmError("denied", "线索动作与原身份或收据用途不一致");
    const actions = ["read", "create", "update", "follow", "invalidate", "restore", "assign", "return-pool", "pool-read", "claim", "convert", "correct", "handoff-history", "archive", "unarchive"];
    if (!actions.includes(request.action) || !["business", "original_receipt"].includes(request.purpose))
      throw new CrmError("denied", "线索动作未登记");
    if (request.contactPoint && (!["read", "create", "update"].includes(request.contactPoint.action)
      || request.action !== (request.contactPoint.action === "read" ? "read" : "update")
      || request.purpose === "original_receipt" && request.contactPoint.action !== "read"
      || request.contactPoint.wideDenial && request.contactPoint.action !== "update"))
      throw new CrmError("denied", "线索联系方式用途不一致");
    if (request.contactPath && (request.action !== "follow" || request.purpose !== "business" || request.contactPoint))
      throw new CrmError("denied", "联系路径只用于当前线索跟进资格核定");
    if (request.conversion && (!["read", "convert"].includes(request.action) || request.contactPoint || request.contactPath)
      || request.action === "convert" && !request.conversion)
      throw new CrmError("denied", "转化用途与当前线索动作不一致");
    if (request.taskDisposition && (!["invalidate", "assign", "return-pool", "restore"].includes(request.action) || request.purpose !== "business"))
      throw new CrmError("denied", "待办方案只用于明确的线索状态或归属变更");
    if (request.recordHandoff && (request.action !== "read" || request.purpose !== "business" || !request.activity))
      throw new CrmError("denied", "原记录交接必须使用明确的源活动读取授权");
    if (request.outreach && (request.action !== "read" || !["read", "prepare", "approve", "cancel", "delivery_read", "send"].includes(request.outreach.action)
      || request.purpose === "original_receipt" && !["read", "delivery_read"].includes(request.outreach.action)))
      throw new CrmError("denied", "线索触达未使用明确的原动作与读取用途");
    if (request.outreachTemplate && (request.action !== "read" || !["read", "create", "publish", "revoke", "use"].includes(request.outreachTemplate.action)
      || request.purpose === "original_receipt" && !["read", "revoke"].includes(request.outreachTemplate.action)
      || request.outreach || request.contactPoint || request.contactPath || request.conversion || request.task || request.activity || request.attachment
      || request.taskDisposition || request.recordHandoff)) throw new CrmError("denied", "线索模板未使用明确的原动作与独立用途");
    if (request.task && (!["read", "create", "update", "process"].includes(request.task.action) || request.action !== "read"
      || request.purpose === "original_receipt" && request.task.action !== "read")
      || request.activity && (!["read", "create", "update"].includes(request.activity.action) || request.action !== "read"
        || request.purpose === "original_receipt" && request.activity.action !== "read")
      || request.attachment && (!["read", "upload", "download", "detach"].includes(request.attachment.action) || request.action !== "read"
        || request.purpose !== "business")
      || [request.task, request.activity, request.conversion, request.contactPoint, request.contactPath, request.taskDisposition, request.outreach].filter(Boolean).length > 1
      || request.attachment && (request.task || request.conversion || request.contactPoint || request.contactPath || request.taskDisposition || request.outreach))
      throw new CrmError("denied", "线索活动、待办或附件用途不一致");
    const lease = await input.principals.lock(tx, request.principal, request.principal.tenantId);
    const explicit = (user: SystemUserRow, action: string) => user.permissions.includes(`crm:lead:${action}`);
    const effective = (user: SystemUserRow, action: string) => hasEffectivePermission(user.permissions, `crm:lead:${action}`);
    const flags = (user: SystemUserRow): CrmLeadAccess => {
      const readTenant = user.dataScope === "all" && explicit(user, "read-tenant"), assign = explicit(user, "assign");
      return { tenantId: user.tenantId, userId: user.id, readTenant, assign, assignTenant: readTenant && assign && explicit(user, "assign-tenant"),
        readPool: explicit(user, "pool-read"), claim: explicit(user, "pool-read") && explicit(user, "claim")
          && effective(user, "update") && effective(user, "follow"), returnPool: explicit(user, "return-pool"),
        contactPointsAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.21" })
          && hasEffectivePermission(user.permissions, "crm:lead-contact-point:read")),
        leadTasksAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.23" })),
        leadTaskDispositionAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.24" })),
        leadCorrectionsAvailable: Boolean(explicit(user, "correct") && binding
          && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.25" })),
        leadHistoryHandoffAvailable: Boolean(explicit(user, "handoff-history") && binding
          && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.26" })),
        leadArchivesAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.34" })),
        leadOutreachAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.2.0" })),
        leadOutreachDeliveryAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.3.0" })),
        leadOutreachFeedbackAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.4.0" })),
        leadOutreachTemplatesAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.5.0" })),
        leadOutreachRunsAvailable: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.6.0" })),
        outreachTemplateUseAllowed: user.permissions.includes("crm:outreach-template:use"),
        automaticApprovalAllowed: ["crm:outreach:approve", "crm:outreach:send", "crm:outreach-template:use"].every(code => user.permissions.includes(code)),
        archiveTenant: readTenant && explicit(user, "archive-tenant"),
        readTaskHistory: hasEffectivePermission(user.permissions, "crm:task:read"),
        leadRecordActivities: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.27" })
          && hasEffectivePermission(user.permissions, "crm:activity:read")),
        leadRecordAttachments: Boolean(binding && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.27" })
          && hasEffectivePermission(user.permissions, "crm:activity:read") && hasEffectivePermission(user.permissions, "crm:attachment:read")),
        leadRecordHandoff: Boolean(explicit(user, "handoff-records") && binding
          && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.27" })) };
    };
    const permissions = (user: SystemUserRow) => {
      if (!effective(user, "read")) return false;
      if (request.contactPoint && (!hasEffectivePermission(user.permissions, "crm:lead-contact-point:read")
        || !hasEffectivePermission(user.permissions, `crm:lead-contact-point:${request.contactPoint.action}`)
        || request.contactPoint.wideDenial && !user.permissions.includes("crm:lead-contact-point:scope-denial"))) return false;
      if (request.contactPath && !hasEffectivePermission(user.permissions, "crm:lead-contact-point:read")) return false;
      if (request.outreach && (!hasEffectivePermission(user.permissions, "crm:lead-contact-point:read")
        || !["read", request.outreach.action === "delivery_read" ? "read" : request.outreach.action].every(action => user.permissions.includes(`crm:outreach:${action}`)))) return false;
      if (request.outreachTemplate) {
        const action = request.outreachTemplate.action;
        if (!user.permissions.includes(`crm:outreach-template:${action}`) || action !== "revoke" && (
          !user.permissions.includes("crm:outreach-template:read") || !user.permissions.includes("crm:outreach:read")
          || !hasEffectivePermission(user.permissions, "crm:lead-contact-point:read"))
          || action === "publish" && !hasEffectivePermission(user.permissions, "system:integration:manage")
          || action === "use" && !user.permissions.includes("crm:outreach:prepare")) return false;
      }
      if (request.task && !["read", request.task.action, ...(request.task.action === "create" ? ["process"] : [])]
        .every(action => hasEffectivePermission(user.permissions, `crm:task:${action}`))) return false;
      if (request.taskDisposition && !["read", "process"].every(action => hasEffectivePermission(user.permissions, `crm:task:${action}`))) return false;
      if (request.activity && !["read", request.activity.action].every(action => hasEffectivePermission(user.permissions, `crm:activity:${action}`))) return false;
      if (request.attachment && !["read", request.attachment.action].every(action => hasEffectivePermission(user.permissions, `crm:attachment:${action}`))) return false;
      if (request.recordHandoff && !explicit(user, "handoff-records")) return false;
      if (["assign", "claim", "pool-read", "return-pool", "correct", "handoff-history", "archive", "unarchive"].includes(request.action) && !explicit(user, request.action)) return false;
      if (!effective(user, request.action) || request.action === "restore" && !explicit(user, "assign")) return false;
      return request.action !== "claim" || flags(user).claim;
    };
    let binding: CoreBinding | undefined;
    const verify = async (again: boolean) => {
      const user = await lease.revalidate();
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || !permissions(user))
        throw new CrmError("denied", "当前账号缺少线索操作权限或可用范围");
      if (request.purpose === "business") {
        await input.access.requireMember(tx, user, CRM_CORE_ID);
        await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
        if (request.action === "create" || request.contactPoint?.action === "create") await input.access.requireNewBusiness(tx, user.tenantId);
      } else {
        const [row] = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
        const assignment = row && MemberCoreAssignmentSchema.parse({ ...row, revision: Number(row.revision),
          tenantId: user.tenantId, userId: user.id, coreId: CRM_CORE_ID });
        if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "当前成员不能核对 CRM 线索原结果");
      }
      const current = await input.access.binding(tx, { coreId: CRM_CORE_ID, tenantId: user.tenantId });
      // 当前查询使用独立历史管理列；原收据只读旧账，其余线索入口须先完成该前进迁移。
      if (!current || current.container || !isCoreVersionSupported(current.dataVersion,
        { ...CRM_DATA_READABLE, minInclusive: request.purpose === "business" || request.task || request.activity ? "0.1.26"
          : request.conversion ? "0.1.22" : request.contactPoint ? "0.1.21" : "0.1.20" })
        || again && (!binding || binding.bindingId !== current.bindingId || binding.revision !== current.revision || binding.dataVersion !== current.dataVersion))
        throw new CrmError("denied", "当前 CRM 绑定尚未提供线索数据或已经变化");
      binding = current;
      if (request.outreach && !isCoreVersionSupported(current.dataVersion, { ...CRM_DATA_READABLE,
        minInclusive: ["delivery_read", "send"].includes(request.outreach.action) ? "0.3.0" : "0.2.0" }))
        throw new CrmError("denied", "当前绑定尚未提供线索触达主关联");
      if (request.outreachTemplate && !isCoreVersionSupported(current.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.5.0" }))
        throw new CrmError("denied", "当前绑定尚未提供线索模板及有界授权");
      if (request.recordHandoff && !isCoreVersionSupported(current.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.27" }))
        throw new CrmError("denied", "当前绑定尚未提供记录交接");
      if (["archive", "unarchive"].includes(request.action) && !isCoreVersionSupported(current.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.34" }))
        throw new CrmError("denied", "当前绑定尚未提供原记录归档与恢复");
      const final = await lease.revalidate();
      if (final.isSaasAdmin || final.dataScope !== user.dataScope || !permissions(final)) throw new CrmError("denied", "线索授权已变化");
      return flags(final);
    };
    const access = await verify(false);
    return { ...access, revalidate: async () => {
      if (JSON.stringify(await verify(true)) !== JSON.stringify(access)) throw new CrmError("denied", "线索范围已变化，请重新读取");
    } };
  } };
}
