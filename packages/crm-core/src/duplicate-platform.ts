/** 复用两域原主体/成员/准入/绑定授权。全租户基础读权不扩大联系点或联系人关系的范围。 */
import { isCoreVersionSupported, type CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import type { CrmCustomerAccess, CrmCustomerExecutionRequest } from "./customer-ports";
import type { CrmLeadAccess, CrmLeadRequest } from "./lead-ports";
import type { CrmDuplicateCoverage } from "./duplicate-contracts";
export interface CrmDuplicateAccess { tenantId: string; userId: string; coverage: CrmDuplicateCoverage; revalidate(): Promise<void> }

export function createCrmDuplicateAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; access: PlatformCoreAccess<Tx>;
  customer(tx: Tx, request: CrmCustomerExecutionRequest): Promise<CrmCustomerAccess & { revalidate(): Promise<void> }>;
  lead(tx: Tx, request: CrmLeadRequest): Promise<CrmLeadAccess & { revalidate(): Promise<void> }>;
}) {
  return { async authorize(tx: Tx, principal: CorePrincipal): Promise<CrmDuplicateAccess> {
    if (principal.audience !== "operator") throw new CrmError("denied", "查重需要后台身份");
    const lease = await input.principals.lock(tx, principal, principal.tenantId);
    const verify = (user: SystemUserRow) => {
      const permitted = (code: string) => hasEffectivePermission(user.permissions, code);
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || !permitted("crm:data:deduplicate"))
        throw new CrmError("denied", "当前账号缺少 CRM 查重资格");
      return { customer: permitted("crm:customer:read"), lead: permitted("crm:lead:read"),
        customerPoints: permitted("crm:contact-point:read"), relationships: permitted("crm:contact:read"),
        leadPoints: permitted("crm:lead-contact-point:read") };
    };
    const user = await lease.revalidate(), flags = verify(user);
    if (!flags.customer && !flags.lead) throw new CrmError("denied", "当前账号没有可查重的客户或线索读取范围");
    const customer = flags.customer ? await input.customer(tx, { principal, action: "read", purpose: "business", mutation: false }) : undefined;
    const lead = flags.lead ? await input.lead(tx, { principal, action: "read", purpose: "business" }) : undefined;
    const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
    if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.27" }))
      throw new CrmError("denied", "当前 CRM 绑定尚未提供本版查重所需数据");
    for (const scope of [customer, lead]) if (scope && (scope.tenantId !== user.tenantId || scope.userId !== user.id))
      throw new CrmError("denied", "查重与原业务主体不一致");
    const coverage: CrmDuplicateCoverage = { customers: customer ? customer.profileRead ?? "own" : "unavailable",
      leads: lead ? lead.readTenant ? "tenant" : "own" : "unavailable",
      customerContactPoints: Boolean(customer && flags.customerPoints),
      customerContactRelationships: Boolean(customer && flags.customerPoints && flags.relationships),
      leadContactPoints: Boolean(lead && flags.leadPoints) };
    const revalidate = async () => {
      await customer?.revalidate(); await lead?.revalidate();
      const current = await lease.revalidate();
      const nextBinding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
      if (current.tenantId !== user.tenantId || current.id !== user.id || current.dataScope !== user.dataScope
        || JSON.stringify(verify(current)) !== JSON.stringify(flags) || !nextBinding
        || nextBinding.bindingId !== binding.bindingId || nextBinding.revision !== binding.revision || nextBinding.dataVersion !== binding.dataVersion)
        throw new CrmError("denied", "查重的当前对象、字段或绑定资格已变化");
    };
    await revalidate();
    return { tenantId: user.tenantId, userId: user.id, coverage, revalidate };
  } };
}
