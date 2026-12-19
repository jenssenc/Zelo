/** 浏览器只保留主体内的原操作定位及内容摘要，不缓存分配人员、配置正文或执行权限。
 * 一个未核定操作阻止本页继续写入；刷新、切模板和重登均不能把 unknown 当作未提交。 */
import { z } from "zod";
import { CORE_AI_CONFIGURATION_MAX_REVISION, CoreAiConfigurationOperationQuerySchema, type ChangeCoreAiTenantConfiguration,
  type CoreAiTenantConfiguration } from "@rental-os/core-contracts/ai";
import { formSnapshotFingerprint } from "../../app/serverFormSnapshot";

const digest = z.string().length(64).regex(/^[a-f0-9]{64}$/);
export const ConfigurationRecoverySchema = CoreAiConfigurationOperationQuerySchema.extend({
  expectedRevision: z.number().int().min(0).max(CORE_AI_CONFIGURATION_MAX_REVISION - 1), payloadDigest: digest, templateDigest: digest,
}).strict();
export type ConfigurationRecovery = z.infer<typeof ConfigurationRecoverySchema>;
export const recoveryKey = (tenantId: string, userId: string) => JSON.stringify(["agent-configuration-operation", tenantId, userId]);
export function readRecovery(key: string): { original?: ConfigurationRecovery; corrupt: boolean } {
  try {
    const raw = sessionStorage.getItem(key);
    return { original: raw ? ConfigurationRecoverySchema.parse(JSON.parse(raw)) : undefined, corrupt: false };
  } catch { return { corrupt: true }; }
}
async function payloadDigest(input: ChangeCoreAiTenantConfiguration) {
  const bytes = new TextEncoder().encode(formSnapshotFingerprint(input));
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), byte => byte.toString(16).padStart(2, "0")).join("");
}
export async function recoveryFor(input: ChangeCoreAiTenantConfiguration, templateDigest: string): Promise<ConfigurationRecovery> {
  return ConfigurationRecoverySchema.parse({ coreId: input.coreId, presetId: input.presetId, templateVersion: input.templateVersion,
    operationId: input.operationId, expectedRevision: input.expectedRevision, payloadDigest: await payloadDigest(input), templateDigest });
}
export async function verifyConfigurationReceipt(original: ConfigurationRecovery, result: CoreAiTenantConfiguration) {
  const { revision, templateDigest, ...fields } = result;
  if (result.coreId !== original.coreId || result.presetId !== original.presetId || result.templateVersion !== original.templateVersion
    || result.operationId !== original.operationId || revision !== original.expectedRevision + 1 || templateDigest !== original.templateDigest
    || await payloadDigest({ ...fields, expectedRevision: revision - 1 }) !== original.payloadDigest)
    throw new Error("原配置收据与提交不一致");
}

/** 服务端明确在提交前拒绝才可解除本次写锁。原操作冲突可能已有收据，必须保留定位。 */
export function configurationRejectedBeforeCommit(error: unknown) {
  const response = (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response;
  return Boolean(response && ([400, 401, 403].includes(response.status ?? 0)
    || response.status === 409 && response.data?.code === "revision_conflict"
    || response.status === 503 && response.data?.code === "core_unavailable"));
}
