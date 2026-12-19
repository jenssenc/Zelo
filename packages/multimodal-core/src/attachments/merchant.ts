/** 商户证据复用原场景权威/冻结读取；公共入口另核原资料逐文件引用，企业读权不能放开全部附件。 */
import type { FileStorageAuthority, StoredFileAsset } from "@rental-os/platform-server/files";
import { createMerchantVerificationFileAuthority, createMerchantVerificationFiles } from "../integrations/merchant-verification/files";
import type { MerchantVerificationFileSource } from "../integrations/merchant-verification/ports";
import { assertMerchantRecord } from "../integrations/merchant-verification/rules";
import type { AttachmentContext, AttachmentContexts, AttachmentFiles, AttachmentOwner } from "./ports";
import { attachmentDenied, attachmentUnavailable, currentAttachmentActor, frozenAttachmentProof } from "./shared";

export function createMerchantAttachmentParticipants<Native>(contexts: AttachmentContexts<Native>, files: AttachmentFiles<Native>) {
  const original = createMerchantVerificationFileAuthority<Native>({ authorityKey: tenant => contexts.authorityKey(tenant),
    withContext: (native, write, work) => contexts.withActor(native, write, context => {
      currentAttachmentActor(context);
      if (native !== undefined && context.native !== native) return attachmentDenied("商户文件须参加原Native");
      return work(context);
    }) });
  const selection = async (context: AttachmentContext<Native>, asset: StoredFileAsset, operation: "receipt" | "complete" | "download", owner?: AttachmentOwner) => {
    currentAttachmentActor(context);
    const recordId = owner?.merchantRecordId ?? context.selection?.merchantRecordId;
    if (operation === "complete" || asset.status !== "active" || !recordId) {
      if (asset.uploadedBy !== context.access.userId) return attachmentDenied("未归入所选核验资料的文件仅供原上传人办理");
      return;
    }
    const value = await context.store.merchantVerifications.get(recordId);
    if (!value || value.id !== recordId || value.tenantId !== context.tenantId || value.enterpriseId !== asset.businessId) return attachmentDenied();
    assertMerchantRecord(value);
    if (!value.files.some(file => file.fileId === asset.id)) {
      // 当前制单人可先核对自己新上传的材料再选入草稿；已核原记录仍只读其固定文件。
      if (value.state === "draft" && asset.uploadedBy === context.access.userId) return;
      return attachmentDenied();
    }
    // 草稿中的客户端文件ID不能授予同事读取权；未核材料须出自原制单人或当前上传人。
    if (!value.verification && asset.uploadedBy !== value.createdBy && asset.uploadedBy !== context.access.userId) return attachmentDenied("原草稿尚未证明该上传材料的归属");
    const frozen = value.verification?.files.find(file => file.fileId === asset.id), proof = frozenAttachmentProof(asset);
    if (value.verification && (!frozen || frozen.contentHash !== proof.sha256 || frozen.version !== proof.version || frozen.fileName !== proof.fileName
      || frozen.mimeType !== proof.mimeType || frozen.sizeBytes !== proof.sizeBytes)) return attachmentDenied("原核验记录与冻结文件不符");
  };
  const authority: FileStorageAuthority<AttachmentOwner, Native> = { ...original,
    validateConfiguration(context, config) {
      original.validateConfiguration?.(context, config);
      if (!config) return attachmentUnavailable("已核准的真实公共文件存储配置");
    },
    async assertUpload(input, native) {
      await original.assertUpload(input, native);
      await contexts.withActor(native, true, async context => {
        currentAttachmentActor(context);
        if (context.tenantId !== input.tenantId || native !== undefined && context.native !== native
          || !input.owner?.actorUserId || input.owner.actorUserId !== context.access.userId) return attachmentDenied("上传须绑定当前真实人工身份");
      }, true);
    },
    async assertAsset(input, native) {
      if (input.asset.storageProvider === "local_mock") return attachmentUnavailable("真实商户文件原收据");
      await original.assertAsset(input, native);
      await contexts.withActor(native, input.operation === "complete", async context => {
        if (context.tenantId !== input.tenantId || native !== undefined && context.native !== native) return attachmentDenied();
        await selection(context, input.asset, input.operation, input.owner);
      });
    }
  };
  // 不连接缺失的原子持有口。普通公共上传/原号回读/下载权威仍可独立注册。
  let source: MerchantVerificationFileSource<Native> | undefined;
  if (files.holdActiveFileVersionIn) {
    const held = createMerchantVerificationFiles({ transaction: files.transaction,
      ...(files.readFileAssetIn ? { readFileAssetIn: files.readFileAssetIn } : {}), authority,
      holdIn: (context, asset) => files.holdActiveFileVersionIn!(context.native, context.tenantId, asset) });
    source = held;
  }
  return { authority, source };
}
