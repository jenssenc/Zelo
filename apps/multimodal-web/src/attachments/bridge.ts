/** 官网只消费Core正式浏览器出口。原定位存储保存安全标识，不存正文、URL或第二份身份。 */
import { createAttachmentBrowser, createAttachmentHttpApi, attachmentProof, attachmentTargetKey, attachmentReference,
  type AttachmentReferenceStore } from "@rental-os/multimodal-core/client-attachments";
export interface AttachmentClientBridge {
  createBrowser: typeof createAttachmentBrowser;
  createHttpApi: typeof createAttachmentHttpApi;
  originalStore(storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, ownerKey: string): AttachmentReferenceStore;
  targetKey: typeof attachmentTargetKey;
  proof: typeof attachmentProof;
}
export const customerAttachmentBridge: AttachmentClientBridge = {
  createBrowser: createAttachmentBrowser, createHttpApi: createAttachmentHttpApi, targetKey: attachmentTargetKey, proof: attachmentProof,
  originalStore(storage, ownerKey) {
    if (!ownerKey || ownerKey.length > 4096) throw new Error("缺少原客户上传范围");
    // 与已移交面板使用同一原定位格式/键，接任和重登录都能继续查询原上传。
    const prefix = `multimodal:attachment-original:${encodeURIComponent(ownerKey)}:`;
    const key = (target: Parameters<AttachmentReferenceStore["read"]>[0]) => prefix + encodeURIComponent(attachmentTargetKey(target));
    return {
      async read(target) { const raw = storage.getItem(key(target)); return raw === null ? undefined : attachmentReference(JSON.parse(raw), target); },
      async save(reference) {
        const next = attachmentReference(reference, reference.target), slot = key(next.target), previous = storage.getItem(slot);
        if (previous !== null) { const prior = attachmentReference(JSON.parse(previous), next.target);
          if (prior.uploadKey !== next.uploadKey || prior.sessionId && (prior.sessionId !== next.sessionId || prior.fileId !== next.fileId)) throw new Error("已有原上传待核，不能覆盖定位"); }
        const value = JSON.stringify(next); storage.setItem(slot, value);
        if (storage.getItem(slot) !== value) throw new Error("原上传定位未保存");
      },
      async remove(reference) {
        const slot = key(reference.target), raw = storage.getItem(slot); if (raw === null) return;
        const prior = attachmentReference(JSON.parse(raw), reference.target);
        if (prior.uploadKey !== reference.uploadKey || prior.sessionId !== reference.sessionId || prior.fileId !== reference.fileId) throw new Error("原上传定位已变化");
        storage.removeItem(slot); if (storage.getItem(slot) !== null) throw new Error("原上传定位尚未移除");
      }
    };
  }
};
