/** 原FileLedgerApplication的逐文件读取过滤，不另建台账；候选摘要不能自己授予可读权。 */
import type { FileAssetSummary } from "@rental-os/platform-contracts/files";
import { FileLedgerApplication, type FileLedgerAuthority, type FileStorageAuthority } from "@rental-os/platform-server/files";
import { MultimodalError } from "../contracts";
import { ATTACHMENT_BINDINGS, AttachmentId, AttachmentList, AttachmentFilePage, attachmentBusinessId, type AttachmentTarget } from "./contracts";
import type { AttachmentContext, AttachmentContexts, AttachmentFiles, AttachmentOwner } from "./ports";
import { attachmentDenied, attachmentUnavailable, attachmentSnapshot, attachmentTarget, currentAttachmentActor, inspectAttachmentIn } from "./shared";
export function createAttachmentLedgerAuthority<Native>(contexts: AttachmentContexts<Native>, files: AttachmentFiles<Native>,
  authorities: readonly FileStorageAuthority<AttachmentOwner, Native>[], expectedTarget?: AttachmentTarget): FileLedgerAuthority {
  return { authorityKey: tenantId => contexts.authorityKey(tenantId),
    async filterReadable(tenantId, candidates) {
      return contexts.withActor(undefined, false, async context => {
        currentAttachmentActor(context); if (context.tenantId !== tenantId) return attachmentDenied();
        const key = contexts.authorityKey(tenantId), result: FileAssetSummary[] = [], seen = new Set<string>();
        for (const candidate of candidates) {
          if (candidate.businessModule !== "multimodal" || !AttachmentId.safeParse(candidate.id).success || seen.has(candidate.id)) continue;
          seen.add(candidate.id);
          try {
            const { asset } = await inspectAttachmentIn(files, context, candidate.id, async asset => {
              const target = attachmentTarget(asset), binding = ATTACHMENT_BINDINGS[target.scene];
              if (expectedTarget && attachmentSnapshot(target) !== attachmentSnapshot(expectedTarget)) return attachmentDenied();
              const authority = authorities.find(value => attachmentSnapshot(value.binding) === attachmentSnapshot(binding));
              if (!authority) return attachmentDenied();
              await authority.assertAsset({ tenantId, asset, operation: "receipt", owner: context.selection }, context.native);
            });
            result.push({ id: asset.id, businessModule: asset.businessModule, businessType: asset.businessType, businessId: asset.businessId ?? undefined,
              fileName: asset.fileName, fileExt: asset.fileExt ?? undefined, mimeType: asset.mimeType, sizeBytes: asset.sizeBytes, storageProvider: asset.storageProvider,
              uploadScene: asset.uploadScene, status: asset.status, uploadedBy: asset.uploadedBy ?? undefined, createdAt: asset.createdAt.toISOString() });
          } catch (error) {
            if (!(error instanceof MultimodalError) || !["denied", "not_found"].includes(error.code)) throw error;
          }
        }
        if (contexts.authorityKey(tenantId) !== key) return attachmentDenied("文件列表读取期间授权范围已变化");
        return result;
      });
    }
  };
}

/** 在原Core读事务中完整枚举/逐文件复权，最后才分页；不会调用对象存储或另开读取事务。 */
export function createAttachmentListReader<Native>(contexts: AttachmentContexts<Native>, files: AttachmentFiles<Native>,
  authorities: readonly FileStorageAuthority<AttachmentOwner, Native>[], authorize: (context: AttachmentContext<Native>, target: AttachmentTarget) => Promise<unknown>) {
  return async (input: unknown) => {
    const { target, selection, offset, limit } = AttachmentList.parse(input);
    if (!files.scanFilesIn) return attachmentUnavailable("原文件完整候选读取");
    return contexts.withActor(undefined, false, async context => {
      context = { ...context, selection };
      currentAttachmentActor(context); await authorize(context, target);
      const local: AttachmentContexts<Native> = { authorityKey: tenantId => contexts.authorityKey(tenantId),
        async withActor(native, write, work) {
          if (write || native !== undefined && native !== context.native) return attachmentDenied("文件列表须保持原只读事务");
          return work({ ...context, selection });
        } };
      const ledger = new FileLedgerApplication({ usePersistentStorage: () => true,
        authority: createAttachmentLedgerAuthority(local, files, authorities, target),
        storage: { scanFiles: (tenantId, query, afterId) => {
          if (tenantId !== context.tenantId) return attachmentDenied();
          return files.scanFilesIn!(context.native, tenantId, query, afterId);
        }, listFiles: () => attachmentUnavailable("使用完整范围分页"), createFile: () => attachmentDenied("只读文件列表") },
        recordMetadataCreation: () => attachmentDenied("只读文件列表") });
      const page = await ledger.listFilePage({ ...ATTACHMENT_BINDINGS[target.scene], businessId: attachmentBusinessId(target), status: "active" }, { offset, limit });
      await authorize(context, target);
      return AttachmentFilePage.parse({ target, ...page });
    });
  };
}
