/** 仅保存待核原上传定位。分区来自宿主原主体/空间；不保存文件正文、证明、URL、头或凭据。 */
import { attachmentReference, attachmentTargetKey, type AttachmentReferenceStore } from "../../src/attachments/client";
export function createAttachmentReferenceStore(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, ownerKey: string): AttachmentReferenceStore {
  if (!ownerKey || ownerKey.length > 4096) throw new Error("缺少原附件会话范围");
  const prefix = `multimodal:attachment-original:${encodeURIComponent(ownerKey)}:`;
  const key = (target: Parameters<AttachmentReferenceStore["read"]>[0]) => prefix + encodeURIComponent(attachmentTargetKey(target));
  return {
    async read(target) { const raw = storage.getItem(key(target)); return raw === null ? undefined : attachmentReference(JSON.parse(raw), target); },
    async save(reference) {
      const value = JSON.stringify(attachmentReference(reference, reference.target)), slot = key(reference.target);
      const previous = storage.getItem(slot);
      if (previous !== null) {
        const original = attachmentReference(JSON.parse(previous), reference.target);
        if (original.uploadKey !== reference.uploadKey || original.sessionId && (original.sessionId !== reference.sessionId || original.fileId !== reference.fileId))
          throw new Error("已有原上传待核，不能覆盖定位");
      }
      storage.setItem(slot, value);
      if (storage.getItem(slot) !== value) throw new Error("原上传定位未保存");
    },
    async remove(reference) {
      const slot = key(reference.target), raw = storage.getItem(slot);
      if (raw === null) return;
      const current = attachmentReference(JSON.parse(raw), reference.target);
      if (current.uploadKey !== reference.uploadKey || current.sessionId !== reference.sessionId || current.fileId !== reference.fileId)
        throw new Error("原上传定位已变化，不能移除");
      storage.removeItem(slot);
      if (storage.getItem(slot) !== null) throw new Error("原上传定位尚未移除");
    }
  };
}
