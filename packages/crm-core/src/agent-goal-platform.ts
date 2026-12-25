/** 目标草稿沿当前原签名身份和CRM成员核权；保存目标不授执行、批准或后台委托。 */
import { isCoreVersionSupported } from "@rental-os/core-contracts";
import type { CorePrincipal } from "@rental-os/core-contracts";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import { hasEffectivePermission } from "@rental-os/platform-server/permission-match";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_DATA_READABLE, CrmError } from "./contracts";

export function createCrmAgentGoalAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: Pick<PlatformPrincipalAuthority<Tx>, "lock">; access: PlatformCoreAccess<Tx>;
}) {
  return { async human(tx: Tx, principal: CorePrincipal, action: "read" | "manage" | "run", purpose: "business" | "original_receipt" = "business",
    minimumDataVersion = "0.12.0") {
    if (principal.audience !== "operator") throw new CrmError("denied", "CRM目标仅接受当前运营会话");
    const signed = await input.principals.lock(tx, principal, principal.tenantId);
    let boundaryAvailable = false;
    const observe = async () => {
      const user = await signed.revalidate();
      if (user.isSaasAdmin || !["own", "all"].includes(user.dataScope) || !hasEffectivePermission(user.permissions, "crm:agent:read")
        || action !== "read" && !user.permissions.includes("crm:agent:" + action)) throw new CrmError("denied", "当前目标读写或研究任务资格不可用");
      await input.access.requireMember(tx, user, "crm");
      if (purpose === "business") await input.access.requireBusinessAdmission(tx, "crm");
      const binding = await input.access.binding(tx, { coreId: "crm", tenantId: principal.tenantId });
      if (!binding || binding.container || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: minimumDataVersion }))
        throw new CrmError("denied", "当前CRM绑定尚未提供Agent目标数据");
      boundaryAvailable = isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.13.0" });
      return requestFingerprint([user.id, user.tenantId, user.dataScope, [...user.permissions].sort(), binding]);
    };
    const proof = await observe();
    return { boundaryAvailable, revalidate: async () => { if (await observe() !== proof) throw new CrmError("denied", "目标释放或提交前的原资格已变化"); } };
  } };
}
