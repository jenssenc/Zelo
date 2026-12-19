import { crmPlatformData } from "./platform-data-port";
/** 合并资格不扩大对象范围。原主体、成员、准入与绑定租约之外，专门合并权必须显式授予。 */
import { isCoreVersionSupported, type CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import type { CrmCustomerAccess, CrmCustomerExecutionRequest } from "./customer-ports";

export type CrmCustomerMergePurpose = "business" | "original_receipt";
export interface CrmCustomerMergeAccess {
  tenantId: string; userId: string; authorization: string;
  contacts: boolean; points: boolean; opportunities: boolean; activities: boolean; tasks: boolean; attachments: boolean; leads: boolean;
  resultsAvailable: boolean; canCommit: boolean; writeContacts: boolean; writePoints: boolean; writeOpportunities: boolean; writeActivities: boolean; writeTasks: boolean;
  outreachIntentsAvailable?: boolean;
  outreachDeliveryAvailable?: boolean;
  outreachRunsAvailable?: boolean;
  outreachRulesAvailable?: boolean;
  outreachPendingFeedbackAvailable?: boolean;
  maintenanceAvailable?: boolean;
  maintenanceDateMergeAvailable?: boolean;
  readMaintenanceDates?: boolean;
  writeMaintenanceDates?: boolean;
  revalidate(): Promise<void>;
}
export type CrmCustomerMergeAuthorize<Tx> = (tx: Tx, principal: CorePrincipal, purpose: CrmCustomerMergePurpose) => Promise<CrmCustomerMergeAccess>;
export function createCrmCustomerMergeAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; access: PlatformCoreAccess<Tx>;
  customer(tx: Tx, request: CrmCustomerExecutionRequest): Promise<CrmCustomerAccess & { revalidate(): Promise<void> }>;
}): { authorize: CrmCustomerMergeAuthorize<Tx> } {
  return { async authorize(tx, principal, purpose) {
    if (principal.audience !== "operator" || !["business", "original_receipt"].includes(purpose))
      throw new CrmError("denied", "合并预览需要当前租户后台身份与登记用途");
    const lease = await input.principals.lock(tx, principal, principal.tenantId);
    const flags = (user: SystemUserRow) => {
      const has = (resource: string) => hasEffectivePermission(user.permissions, `crm:${resource}:read`);
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || !user.permissions.includes("crm:data:merge") || !has("customer"))
        throw new CrmError("denied", "当前账号缺少显式合并资格及客户读权");
      return { contacts: has("contact"), points: has("contact-point"), opportunities: has("opportunity"), activities: has("activity"),
        tasks: has("task"), attachments: has("attachment"), leads: has("lead"),
        writeContacts: hasEffectivePermission(user.permissions, "crm:contact:update"), writePoints: hasEffectivePermission(user.permissions, "crm:contact-point:update"),
        writeOpportunities: hasEffectivePermission(user.permissions, "crm:opportunity:update"), writeActivities: hasEffectivePermission(user.permissions, "crm:activity:update"),
        writeTasks: hasEffectivePermission(user.permissions, "crm:task:process"),
        customerUpdate: hasEffectivePermission(user.permissions, "crm:customer:update"),
        readMaintenanceDates: user.permissions.includes("crm:maintenance-date:read"),
        writeMaintenanceDates: user.permissions.includes("crm:maintenance-date:manage") };
    };
    const user = await lease.revalidate(), current = flags(user);
    const member = async (who: SystemUserRow) => {
      if (purpose === "business") {
        await input.access.requireMember(tx, who, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
      } else {
        const [assignment] = await crmPlatformData(tx).readCrmMemberAssignment5<Array<{ state: string }>>([who.tenantId, CRM_CORE_ID, who.id]);
        if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "当前成员无法读取原合并预览收据");
      }
    };
    await member(user);
    const binding = await input.access.binding(tx, { coreId: CRM_CORE_ID, tenantId: user.tenantId });
    if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.32" }))
      throw new CrmError("denied", "当前 CRM 绑定尚未提供合并预览数据");
    const customer = await input.customer(tx, { principal, action: "read", mutation: false, purpose });
    const authorization = requestFingerprint([user.id, user.tenantId, user.dataScope, current, binding.bindingId, binding.revision, binding.dataVersion]);
    const revalidate = async () => {
      await customer.revalidate(); const next = await lease.revalidate(); await member(next);
      const nextBinding = await input.access.binding(tx, { coreId: CRM_CORE_ID, tenantId: user.tenantId });
      if (next.id !== user.id || next.tenantId !== user.tenantId || next.dataScope !== user.dataScope || requestFingerprint(flags(next)) !== requestFingerprint(current)
        || !nextBinding || nextBinding.bindingId !== binding.bindingId || nextBinding.revision !== binding.revision || nextBinding.dataVersion !== binding.dataVersion)
        throw new CrmError("denied", "合并预览释放前的成员、对象字段或绑定资格已变化");
    };
    await revalidate(); return { tenantId: user.tenantId, userId: user.id, authorization, ...current, revalidate,
      outreachIntentsAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.37" }),
      outreachDeliveryAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.38" }),
      outreachRunsAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.40" }),
      outreachRulesAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.41" }),
      outreachPendingFeedbackAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.43" }),
      maintenanceAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.8.0" }),
      maintenanceDateMergeAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.10.0" }),
      resultsAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.33" }),
      canCommit: current.customerUpdate && isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.33" }) };
  } };
}
