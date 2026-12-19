/** 证据仅消费原冻结文件和当前业务 ACL；不输出 storageKey/publicUrl，不从文件名或 metadata 自授权。 */
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";
import { frozenFileContentHash } from "@rental-os/platform-contracts/file-content-binding";
import { readStoredFileAsset, type FileActivationTransaction, type FileStorageAuthority, type FileStorageOwner, type StoredFileAsset } from "@rental-os/platform-server/files";
import { MerchantEvidenceProof, MerchantEvidenceReferences } from "./contracts";
import type { MerchantVerificationFileSource, MerchantVerificationManagementContext } from "./ports";
import { assertMerchantEnterprise, merchantFail } from "./rules";
import { MERCHANT_VERIFICATION_FILE_BINDING } from "./binding";
export { MERCHANT_VERIFICATION_FILE_BINDING } from "./binding";
export function createMerchantVerificationFiles<Native>(input: {
  transaction(native: Native): Pick<FileActivationTransaction, "fileAsset">;
  /** 独立平台文件只读窄端口；L2/L3 分库宿主可注入远端桥接实现，避免 Core 事务直查平台 FileAsset 表。 */
  readFileAssetIn?(native: Native, tenantId: string, fileId: string): Promise<StoredFileAsset | null>;
  authority: FileStorageAuthority<FileStorageOwner & { merchantRecordId?: string }, Native>;
  /** 公共文件拥有者在相同 Native 持有原行版本至提交；仅发送前/保存前再比一次不满足此约定。 */
  holdIn(context: MerchantVerificationManagementContext<Native>, asset: StoredFileAsset): Promise<void>;
}): MerchantVerificationFileSource<Native> {
  if (requestFingerprint(input.authority.binding) !== requestFingerprint(MERCHANT_VERIFICATION_FILE_BINDING)) throw new Error("商户证据须登记固定公共文件场景");
  return { async inspectIn(context, enterpriseId, raw, merchantRecordId) {
    await assertMerchantEnterprise(context, enterpriseId, "payment-integrations:read");
    const files = MerchantEvidenceReferences.parse(raw), result: MerchantEvidenceProof[] = [];
    const readAsset = (fileId: string) => input.readFileAssetIn
      ? input.readFileAssetIn(context.native, context.tenantId, fileId)
      : readStoredFileAsset(input.transaction(context.native), { id: fileId, tenantId: context.tenantId });
    const authorityKey = input.authority.authorityKey(context.tenantId);
    for (const file of files) {
      const asset = await readAsset(file.fileId);
      if (!asset || asset.id !== file.fileId || asset.tenantId !== context.tenantId || asset.status !== "active" || asset.businessId !== enterpriseId || asset.storageProvider === "local_mock"
        || asset.businessModule !== MERCHANT_VERIFICATION_FILE_BINDING.businessModule || asset.businessType !== MERCHANT_VERIFICATION_FILE_BINDING.businessType
        || asset.uploadScene !== MERCHANT_VERIFICATION_FILE_BINDING.uploadScene) return merchantFail("denied", "证据未完成真实归档或不属于本企业商户资料");
      await input.authority.assertAsset({ tenantId: context.tenantId, asset, operation: "receipt", owner: { businessType: asset.businessType,
        businessId: enterpriseId, uploadScene: asset.uploadScene,
        ...(merchantRecordId ? { merchantRecordId } : { actorUserId: context.access.userId }) } }, context.native);
      await input.holdIn(context, asset);
      const hash = frozenFileContentHash(asset);
      if (!hash) return merchantFail("state_conflict", "原证据缺少公共文件冻结内容摘要");
      const after = await readAsset(file.fileId);
      if (!after || requestFingerprint(JSON.parse(JSON.stringify(after))) !== requestFingerprint(JSON.parse(JSON.stringify(asset))) || input.authority.authorityKey(context.tenantId) !== authorityKey)
        return merchantFail("revision_conflict", "证据或读取权限已变化");
      result.push(MerchantEvidenceProof.parse({ ...file, contentHash: hash, version: asset.updatedAt.toISOString(), fileName: asset.fileName, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes }));
    }
    return result;
  } };
}
/** 交公共 FileStorageApplication 登记；withContext 由原宿主解析现有 Native/会话，不能用 owner 字段制造身份。 */
export function createMerchantVerificationFileAuthority<Native>(input: {
  authorityKey(tenantId: string): string;
  withContext<T>(transaction: Native | undefined, write: boolean, work: (context: MerchantVerificationManagementContext<Native>) => Promise<T>): Promise<T>;
}): FileStorageAuthority<FileStorageOwner, Native> {
  return { binding: MERCHANT_VERIFICATION_FILE_BINDING, authorityKey: input.authorityKey, isTenantSharedBinding: () => false,
    async assertUpload({ tenantId, request }, transaction) {
      if (request.businessModule !== MERCHANT_VERIFICATION_FILE_BINDING.businessModule || request.businessType !== MERCHANT_VERIFICATION_FILE_BINDING.businessType
        || request.uploadScene !== MERCHANT_VERIFICATION_FILE_BINDING.uploadScene) return merchantFail("denied", "商户证据文件场景不匹配");
      return input.withContext(transaction, true, async context => {
        if (context.tenantId !== tenantId) return merchantFail("denied", "商户证据租户不匹配");
        await assertMerchantEnterprise(context, request.businessId, "payment-integrations:manage", true);
      });
    },
    async assertAsset({ tenantId, asset, operation }, transaction) {
      if (asset.tenantId !== tenantId || !asset.businessId || asset.businessModule !== MERCHANT_VERIFICATION_FILE_BINDING.businessModule
        || asset.businessType !== MERCHANT_VERIFICATION_FILE_BINDING.businessType || asset.uploadScene !== MERCHANT_VERIFICATION_FILE_BINDING.uploadScene)
        return merchantFail("denied", "原商户证据归属不匹配");
      const write = operation === "complete";
      return input.withContext(transaction, write, async context => {
        if (context.tenantId !== tenantId) return merchantFail("denied", "商户证据租户不匹配");
        await assertMerchantEnterprise(context, asset.businessId!, write ? "payment-integrations:manage" : "payment-integrations:read", write);
      });
    }
  };
}
