/** 原文件授权引用的浏览器传输。只发送一次，不携带业务凭据；打开下载不等于传输完成。 */
import type { FileDownloadUrlSummary, FileUploadSessionSummary } from "@rental-os/platform-contracts/files";

export interface BrowserFileTransferScope { signal: AbortSignal; assertCurrent(): void }
export function originalFileUrl(value: string): string {
  const url = new URL(value);
  if (url.username || url.password || url.hash || /[\u0000-\u0020\u007f\\]/.test(value)
    || url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
    throw new Error("文件引用需要HTTPS或本机独占开发入口");
  return url.href;
}
function assertLive(scope: BrowserFileTransferScope) {
  scope.signal.throwIfAborted(); scope.assertCurrent();
}
function expires(value: string | undefined) {
  if (!value || !Number.isFinite(Date.parse(value)) || Date.parse(value) <= Date.now()) throw new Error("原文件授权引用已失效");
}
export async function putOriginalFile(session: FileUploadSessionSummary, file: File, scope: BrowserFileTransferScope): Promise<void> {
  assertLive(scope); expires(session.expiresAt);
  if (session.mode !== "provider" || session.provider === "local_mock" || session.status !== "pending_upload" || !session.uploadUrl)
    throw new Error("原上传准备尚未确认");
  const headers = new Headers(session.uploadHeaders);
  if ([...headers.keys()].some(name => /^(authorization|proxy-authorization|cookie|x-tenant.*|x-workspace.*|x-location.*)$/i.test(name)))
    throw new Error("文件传输不能携带业务身份");
  const response = await fetch(originalFileUrl(session.uploadUrl), { method: "PUT", headers, body: file, signal: scope.signal,
    credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
  assertLive(scope);
  if (!response.ok) throw new Error("上传结果待核对，请保留原会话");
}
export function openOriginalFileDownload(reference: FileDownloadUrlSummary, scope: BrowserFileTransferScope): void {
  assertLive(scope); expires(reference.expiresAt);
  if (reference.mode !== "provider" || reference.provider === "local_mock") throw new Error("原文件下载引用不可用");
  const anchor = document.createElement("a");
  anchor.href = originalFileUrl(reference.downloadUrl); anchor.target = "_blank"; anchor.rel = "noopener noreferrer";
  anchor.referrerPolicy = "no-referrer"; assertLive(scope); anchor.click();
}
