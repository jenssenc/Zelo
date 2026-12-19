import { crmPlatformData } from "./platform-data-port";
/** 导出专门权限与原领域权限取交集。普通 all/通配角色不自动授予导出、金额或关系读取。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import type { CrmCustomerAccess, CrmCustomerExecutionRequest } from "./customer-ports";
import type { CrmLeadAccess, CrmLeadRequest } from "./lead-ports";
import type { CrmExportSelection } from "./export-contracts";
export type CrmExportPurpose = "business" | "original_receipt";
export interface CrmExportAccess {
  tenantId: string; userId: string; authorization: string;
  customer?: CrmCustomerAccess; lead?: CrmLeadAccess;
  recordTypes: Array<CrmExportSelection["recordType"]>;
  contactValuesAvailable: boolean; amountAvailable: boolean; probabilityAvailable: boolean;
  revalidate(): Promise<void>;
}
export type CrmExportAuthorize<Tx> = (tx: Tx, principal: CorePrincipal, purpose: CrmExportPurpose, selection?: CrmExportSelection) => Promise<CrmExportAccess>;
export function createCrmExportAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; access: PlatformCoreAccess<Tx>;
  customer(tx: Tx, request: CrmCustomerExecutionRequest, resource?: "customer" | "contact" | "opportunity"): Promise<CrmCustomerAccess & { revalidate(): Promise<void> }>;
  lead(tx: Tx, request: CrmLeadRequest): Promise<CrmLeadAccess & { revalidate(): Promise<void> }>;
}): { authorize: CrmExportAuthorize<Tx> } {
  return { async authorize(tx, principal, purpose, selection) {
    if (principal.audience !== "operator" || !["business", "original_receipt"].includes(purpose) || purpose === "original_receipt" && selection)
      throw new CrmError("denied", "导出需要当前后台身份与登记用途");
    const lease = await input.principals.lock(tx, principal, principal.tenantId);
    const flags = (user: SystemUserRow) => {
      const has = (code: string) => hasEffectivePermission(user.permissions, code);
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || !user.permissions.includes("crm:data:export"))
        throw new CrmError("denied", "当前账号缺少显式 CRM 导出资格");
      const recordTypes: CrmExportAccess["recordTypes"] = [];
      if (has("crm:lead:read")) recordTypes.push("lead");
      if (has("crm:customer:read")) {
        recordTypes.push("customer"); if (has("crm:contact:read")) recordTypes.push("contact");
        if (has("crm:opportunity:read")) recordTypes.push("opportunity");
      }
      return { recordTypes, contactValuesAvailable: recordTypes.includes("contact") && has("crm:contact-point:read"),
        amountAvailable: user.permissions.includes("crm:opportunity:amount-read"), probabilityAvailable: user.permissions.includes("crm:opportunity:probability-read") };
    };
    const user = await lease.revalidate(), current = flags(user);
    if (purpose === "business") { await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID); }
    else {
      const [row] = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
      const assignment = row && MemberCoreAssignmentSchema.parse({ ...row, tenantId: user.tenantId, userId: user.id, coreId: CRM_CORE_ID, revision: Number(row.revision) });
      if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "当前成员无法核对原导出请求");
    }
    const binding = await input.access.binding(tx, { coreId: CRM_CORE_ID, tenantId: user.tenantId });
    if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.31" }))
      throw new CrmError("denied", "当前 CRM 数据尚未提供受权导出任务");
    if (selection && (!current.recordTypes.includes(selection.recordType)
      || selection.recordType === "contact" && selection.fields.some(field => field === "email" || field === "phone") && !current.contactValuesAvailable
      || selection.recordType === "opportunity" && (selection.fields.some(field => field === "expectedAmount" || field === "expectedCurrency") && !current.amountAvailable
        || selection.fields.includes("probability") && !current.probabilityAvailable))) throw new CrmError("denied", "所选导出对象或字段当前不可读");
    const customer = selection && selection.recordType !== "lead" ? await input.customer(tx, { principal, action: "read", mutation: false, purpose: "business",
      ...(selection.recordType === "opportunity" ? { opportunityLifecycle: "board" as const } : {}) }, selection.recordType === "contact" ? "contact" : selection.recordType) : undefined;
    const lead = selection?.recordType === "lead" ? await input.lead(tx, { principal, action: "read", purpose: "business" }) : undefined;
    if (selection?.recordType === "lead" && selection.filters.scope === "tenant" && !lead?.readTenant) throw new CrmError("denied", "导出不能扩大线索读取范围");
    const authorization = requestFingerprint([user.id, user.tenantId, user.dataScope, current, binding.bindingId, binding.revision, binding.dataVersion,
      customer?.profileRead ?? "own", customer?.opportunityFields ?? null, lead?.readTenant ?? false]);
    const revalidate = async () => {
      await customer?.revalidate(); await lead?.revalidate();
      const next = await lease.revalidate(), nextBinding = await input.access.binding(tx, { coreId: CRM_CORE_ID, tenantId: user.tenantId });
      if (purpose === "business") {
        await input.access.requireMember(tx, next, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
      } else {
        const [assignment] = await crmPlatformData(tx).readCrmMemberAssignment5<Array<{ state: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
        if (!assignment || assignment.state !== "assigned") throw new CrmError("denied", "释放原导出收据前成员资格已变化");
      }
      if (next.id !== user.id || next.tenantId !== user.tenantId || next.dataScope !== user.dataScope || requestFingerprint(flags(next)) !== requestFingerprint(current)
        || !nextBinding || nextBinding.bindingId !== binding.bindingId || nextBinding.revision !== binding.revision || nextBinding.dataVersion !== binding.dataVersion)
        throw new CrmError("denied", "导出释放前的成员、字段或绑定资格已变化");
    };
    await revalidate(); return { tenantId: user.tenantId, userId: user.id, authorization, customer, lead, ...current, revalidate };
  } };
}
