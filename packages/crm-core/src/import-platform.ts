import { crmPlatformData } from "./platform-data-port";
/** 导入自身权限只开放本人批次。领域读/建资格仍从当前原角色产生，不借系统集成管理权或伪造会话。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, type CoreBinding, type CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";

export interface CrmImportAccess {
  tenantId: string; userId: string;
  bindingId: string; bindingRevision: number; executionDataAvailable: boolean;
  revisionDataAvailable?: boolean;
  canRead: { lead: boolean; customer: boolean; contact: boolean };
  canCreate: { lead: boolean; customer: boolean; contact: boolean };
  revalidate(): Promise<void>;
}
export type CrmImportPurpose = "business" | "original_receipt";
export type CrmImportAuthorize<Tx> = (tx: Tx, principal: CorePrincipal, purpose: CrmImportPurpose) => Promise<CrmImportAccess>;
export function createCrmImportAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; access: PlatformCoreAccess<Tx>;
}): { authorize: CrmImportAuthorize<Tx> } {
  return { async authorize(tx, principal, purpose) {
    if (principal.audience !== "operator" || !["business", "original_receipt"].includes(purpose)) throw new CrmError("denied", "导入需要当前后台身份与登记用途");
    const lease = await input.principals.lock(tx, principal, principal.tenantId);
    const flags = (user: SystemUserRow) => {
      const has = (code: string) => hasEffectivePermission(user.permissions, code);
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || !has("crm:data:import")) throw new CrmError("denied", "当前账号缺少本人导入批次资格");
      const canRead = { lead: has("crm:lead:read"), customer: has("crm:customer:read"), contact: has("crm:customer:read") && has("crm:contact:read") };
      return { canRead, canCreate: { lead: canRead.lead && has("crm:lead:create"), customer: canRead.customer && has("crm:customer:create"),
        contact: canRead.contact && has("crm:contact:create") } };
    };
    let original: CoreBinding | undefined, signature: string | undefined;
    const verify = async () => {
      const user = await lease.revalidate(), current = flags(user);
      if (purpose === "business") { await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID); }
      else {
        const rows = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
        const row = rows[0] && MemberCoreAssignmentSchema.parse({ ...rows[0], tenantId: user.tenantId, userId: user.id, coreId: CRM_CORE_ID, revision: Number(rows[0].revision) });
        if (!row || row.state !== "assigned") throw new CrmError("denied", "当前成员无法核对 CRM 导入原操作");
      }
      const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
      if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.28" })
        || original && (original.bindingId !== binding.bindingId || original.revision !== binding.revision || original.dataVersion !== binding.dataVersion))
        throw new CrmError("denied", "当前 CRM 绑定尚未提供导入批次数据或已变化");
      const next = JSON.stringify([user.id, user.tenantId, user.dataScope, current]);
      if (signature && signature !== next) throw new CrmError("denied", "导入的当前身份或字段资格已变化");
      original = binding; signature = next;
      const final = await lease.revalidate();
      if (JSON.stringify([final.id, final.tenantId, final.dataScope, flags(final)]) !== next) throw new CrmError("denied", "导入释放前的当前权限已变化");
      return { tenantId: user.tenantId, userId: user.id, bindingId: binding.bindingId, bindingRevision: binding.revision,
        executionDataAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.29" }),
        revisionDataAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.30" }), ...current };
    };
    const access = await verify(); return { ...access, revalidate: async () => { await verify(); } };
  } };
}
