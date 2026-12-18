import { crmPlatformData } from "./platform-data-port";
/** 计划是本人范围；发布冻结真实成员/准入修订，原服务接纳不伪造人类会话或借用Rental空间。 */
import { isCoreVersionSupported, MemberCoreAssignmentSchema, TenantCoreGrantSchema, type CorePrincipal } from "@rental-os/core-contracts";
import { createPostgresCoreDeploymentAdmission } from "@rental-os/core-host/postgres-deployment-admission";
import type { PlatformCoreAccess, PlatformCoreTransaction } from "@rental-os/platform-core-host";
import type { PlatformPrincipalAuthority } from "@rental-os/platform-server/principal";
import type { AutomationIdentityReader } from "@rental-os/platform-server/automation";
import type { SystemUserRow } from "@rental-os/platform-contracts";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { CRM_CORE_ID, CRM_DATA_READABLE, CrmError } from "./contracts";
import { lockCrmServiceMember } from "./collaboration-services";

export type CrmAcquisitionAction = "read" | "manage" | "publish" | "receive" | "review" | "control" | "verify" | "score" | "admit" | "discover";
export type CrmAcquisitionProof = { user: SystemUserRow; delegationHash?: string; verificationAvailable: boolean; scoringAvailable: boolean;
  admissionAvailable: boolean; discoveryAvailable: boolean; revalidate(): Promise<void> };
export function createCrmAcquisitionAuthority<Tx extends PlatformCoreTransaction>(input: {
  principals: PlatformPrincipalAuthority<Tx>; users: AutomationIdentityReader<Tx>; access: PlatformCoreAccess<Tx>;
}) {
  async function observe(tx: Tx, user: SystemUserRow, action: CrmAcquisitionAction, purpose: "business" | "original_receipt") {
    const required = ["read", ...(action === "read" ? [] : [action]), ...(action === "publish" || (action === "receive" || action === "discover") && purpose === "business" ? ["publish", "receive"] : [])];
    if (!user.isActive || user.isSaasAdmin || user.mustChangePassword || !["own", "all"].includes(user.dataScope)
      || required.some(code => !user.permissions.includes(`crm:acquisition:${code}`)))
      throw new CrmError("denied", "当前成员缺少本人获客动作的显式权限");
    if (purpose === "business") {
      await input.access.requireMember(tx, user, CRM_CORE_ID); await input.access.requireBusinessAdmission(tx, CRM_CORE_ID);
    }
    const assignments = await crmPlatformData(tx).readCrmMemberAssignment2<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID, user.id]);
    const assignment = assignments[0] && MemberCoreAssignmentSchema.parse({ ...assignments[0], revision: Number(assignments[0].revision),
      tenantId: user.tenantId, coreId: CRM_CORE_ID, userId: user.id });
    const binding = await input.access.binding(tx, { tenantId: user.tenantId, coreId: CRM_CORE_ID });
    if (assignments.length !== 1 || assignment?.state !== "assigned" || !binding || binding.container
      || !isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: action === "discover" ? "0.1.48" : action === "admit" ? "0.1.47" : action === "score" ? "0.1.46" : action === "verify" ? "0.1.45" : "0.1.44" }))
      throw new CrmError("denied", "当前CRM成员或数据未提供获客原账");
    let business;
    if (purpose === "business") {
      const grants = await crmPlatformData(tx).readPlatformFact<Array<{ state: string; revision: number | bigint; operationId: string }>>([user.tenantId, CRM_CORE_ID]);
      const grant = grants[0] && TenantCoreGrantSchema.parse({ ...grants[0], revision: Number(grants[0].revision), tenantId: user.tenantId, coreId: CRM_CORE_ID });
      const admission = await createPostgresCoreDeploymentAdmission(tx).readCurrent(CRM_CORE_ID);
      if (grants.length !== 1 || grant?.state !== "enabled" || admission.state !== "accepting") throw new CrmError("denied", "获客原准入已停用");
      business = { grant, admission };
    }
    const base = [user.id, user.tenantId, user.dataScope, user.isActive, user.mustChangePassword, assignment, binding, business];
    return { verificationAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.45" }),
      scoringAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.46" }),
      admissionAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.47" }),
      discoveryAvailable: isCoreVersionSupported(binding.dataVersion, { ...CRM_DATA_READABLE, minInclusive: "0.1.48" }),
      signature: requestFingerprint([...base, [...new Set(required)].sort().map(code => [code, user.permissions.includes(`crm:acquisition:${code}`)])]),
      delegationHash: purpose === "business" && (action === "publish" || action === "receive" || action === "discover")
        ? requestFingerprint([...base, ["publish", "read", "receive"].map(code => [code, user.permissions.includes(`crm:acquisition:${code}`)])]) : undefined };
  }
  async function member<T>(tx: Tx, tenantId: string, userId: string, action: CrmAcquisitionAction, purpose: "business" | "original_receipt",
    work: (proof: CrmAcquisitionProof) => Promise<T>) {
    const read = () => lockCrmServiceMember(tx, input.users, { tenantId, userId });
    const user = await read(), initial = await observe(tx, user, action, purpose);
    const revalidate = async () => { if ((await observe(tx, await read(), action, purpose)).signature !== initial.signature)
      throw new CrmError("denied", "获客释放或提交前的原成员、准入或权限已变化"); };
    const result = await work({ user, delegationHash: initial.delegationHash, verificationAvailable: initial.verificationAvailable,
      scoringAvailable: initial.scoringAvailable, admissionAvailable: initial.admissionAvailable, discoveryAvailable: initial.discoveryAvailable, revalidate }); await revalidate(); return result;
  }
  return { member,
    async human<T>(tx: Tx, principal: CorePrincipal, action: CrmAcquisitionAction, purpose: "business" | "original_receipt",
      work: (proof: CrmAcquisitionProof) => Promise<T>) {
      if (principal.audience !== "operator" || purpose === "original_receipt" && action !== "read")
        throw new CrmError("denied", "获客管理仅使用原运营会话及明确的原结果用途");
      const signed = await input.principals.lock(tx, principal, principal.tenantId);
      return member(tx, principal.tenantId, principal.subjectId, action, purpose, async proof => {
        const revalidate = async () => { await signed.revalidate(); await proof.revalidate(); };
        const result = await work({ ...proof, revalidate }); await revalidate(); return result;
      });
    },
    requireNewBusiness: (tx: Tx, tenantId: string) => input.access.requireNewBusiness(tx, tenantId)
  };
}
