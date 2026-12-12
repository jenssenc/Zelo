/** 原后台对象页的正式附件接线；只持久化本主体原上传定位，不保存提供者地址。 */
import { useMemo } from "react";
import { openOriginalFileDownload, putOriginalFile } from "@rental-os/platform-admin/files";
import type { ClientLifetime } from "@rental-os/platform-client-contracts";
import { attachmentTargetKey, type AttachmentBrowserTransfer, type AttachmentTarget } from "../../src/attachments/client";
import { attachmentHttpRoutes } from "../../src/attachments/client-routes";
import type { AdminAttachmentConnection } from "./runtime";

async function transfer<T>(life: ClientLifetime, work: (scope: { signal: AbortSignal; assertCurrent(): void }) => T | Promise<T>) {
  const abort = new AbortController(), stop = life.onCancel(() => abort.abort());
  try { life.assertCurrent(); const value = await work({ signal: abort.signal, assertCurrent: () => life.assertCurrent() }); life.assertCurrent(); return value; }
  finally { stop(); }
}
export const originalAttachmentTransfer: AttachmentBrowserTransfer = {
  putOriginal: (session, file, life) => transfer(life, scope => putOriginalFile(session, file, scope)),
  openPrivate: (reference, life) => transfer(life, scope => openOriginalFileDownload(reference, scope))
};
export function useOriginalAttachmentConnection(target: AttachmentTarget): AdminAttachmentConnection {
  const key = attachmentTargetKey(target);
  return useMemo(() => {
    let storage: Storage | undefined;
    try { storage = window.localStorage; } catch { /* 禁用存储时只读可用，不能无原定位上传。 */ }
    return { routes: attachmentHttpRoutes(target, "operator"), transfer: originalAttachmentTransfer, storage };
  }, [key]);
}
