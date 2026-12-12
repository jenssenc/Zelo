/** 原主体和本企业岗位决定办理资格；签约身份哈希与人工结论版本分开，不将配置存在当核验通过。 */
import { createHash } from "node:crypto";
import { getRequestIdentity } from "@rental-os/platform-server/request-identity";
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { MultimodalError } from "../../contracts";
import type { PaymentIntegrationPermission } from "../payments/contracts";
import { Id, MerchantEvidencePurpose, MerchantVerificationFields, MerchantVerificationRecord, type MerchantManualDecision } from "./contracts";
import type { MerchantVerificationManagementContext } from "./ports";
export const merchantFail = (code: ConstructorParameters<typeof MultimodalError>[0], message: string): never => { throw new MultimodalError(code, message); };
export const accountNumberHash = (value: string) => createHash("sha256").update(value).digest("hex");
export const merchantVerificationReference = (id: string, revision: number) => `multimodal-merchant-verification:${Id.parse(id)}:${revision}`;
export function readMerchantVerificationReference(reference: string) {
  const match = /^multimodal-merchant-verification:([0-9a-f-]{36}):([1-9]\d*)$/i.exec(reference);
  if (!match || !Number.isSafeInteger(Number(match[2]))) return undefined;
  const id = Id.safeParse(match[1]); return id.success ? { id: id.data, revision: Number(match[2]) } : undefined;
}
export function merchantDecisionHash(record: Pick<MerchantVerificationRecord, "id" | "tenantId" | "enterpriseId">, decision: Omit<MerchantManualDecision, "sourceVersion">) {
  return requestFingerprint({ id: record.id, tenantId: record.tenantId, enterpriseId: record.enterpriseId, decision });
}
export function assertMerchantRecord(raw: MerchantVerificationRecord) {
  const value = MerchantVerificationRecord.parse(raw), proof = value.verification;
  if ((value.state === "draft") !== (proof === null) || (value.state === "disabled") !== (value.disabledReason !== null)) merchantFail("state_conflict", "商户核验状态与原结论不符");
  if (proof) {
    const { sourceVersion, ...decision } = proof;
    if (proof.reference !== merchantVerificationReference(value.id, proof.verifiedRevision) || proof.verifiedRevision > value.revision
      || value.state === "verified" && proof.verifiedRevision !== value.revision || sourceVersion !== merchantDecisionHash(value, decision)
      || ["accountId", "provider", "configurationId", "configurationVersion", "appId", "merchantId", "maximumAmount"].some(key => value[key as keyof MerchantVerificationFields] !== proof.identity[key as keyof typeof proof.identity])
      || requestFingerprint(proof.files.map(({ fileId, purposes }) => ({ fileId, purposes }))) !== requestFingerprint(value.files)) merchantFail("state_conflict", "商户核验原证据或版本被改变");
    if (MerchantEvidencePurpose.options.some(purpose => !proof.files.some(file => file.purposes.includes(purpose)))) merchantFail("state_conflict", "原人工核验依据不完整");
  }
  return value;
}
export function assertInteractiveMerchantReviewer<Native>(context: MerchantVerificationManagementContext<Native>, now: Date) {
  const identity = getRequestIdentity();
  if (!identity || identity.kind === "service" || identity.audience !== "operator" || identity.tenantId !== context.tenantId
    || identity.userId !== context.principal.subjectId || !identity.accessSession?.sessionId || !Number.isFinite(identity.accessSession.expiresAt)
    || identity.accessSession.expiresAt * 1000 <= now.getTime())
    return merchantFail("denied", "人工核验须从原已认证后台会话办理");
  return requestFingerprint({ tenantId: identity.tenantId, userId: identity.userId, session: identity.accessSession, workspaceId: identity.workspaceId,
    dataScope: identity.dataScope, organizationId: identity.organizationId, locationScope: identity.locationScope, permissions: identity.permissions });
}
export async function assertMerchantEnterprise<Native>(context: MerchantVerificationManagementContext<Native>, enterpriseId: string, permission: PaymentIntegrationPermission, write = false) {
  const { access, principal } = context;
  if (principal.audience !== "operator" || principal.tenantId !== context.tenantId || access.tenantId !== context.tenantId || access.userId !== principal.subjectId
    || !access.paymentIntegrationPermissions.includes(permission)) return merchantFail("denied", "缺少企业商户当前办理权限");
  const enterprise = await context.store.find(Id.parse(enterpriseId));
  if (!enterprise || enterprise.id !== enterpriseId || enterprise.tenantId !== context.tenantId) return merchantFail("not_found", "企业不存在或不可见");
  if (!write && access.supervisionRead && access.dataScope === "all") return enterprise;
  const member = (await context.store.members(enterpriseId)).find(row => row.userId === access.userId && row.active);
  const scope = access.dataScope === "all" || access.dataScope === "own" && enterprise.createdBy === access.userId
    || access.dataScope === "organization" && access.organizationId !== null && access.organizationId === enterprise.organizationId;
  if (!scope || !member || write && (access.supervisionRead || access.operationsRead || !["administrator", "finance"].includes(member.role))) return merchantFail("denied", "仅本企业获权财务或管理员可办理，政府不得代核");
  if (write && !["active", "suspended"].includes(enterprise.state)) return merchantFail("state_conflict", "企业当前不可办理商户资料");
  return enterprise;
}
