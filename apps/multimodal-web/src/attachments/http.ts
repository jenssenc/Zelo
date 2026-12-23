/** 沿已存在的客户Auth HTTP；不读取token、不创建会话，POST沿原运输禁止自动重发。 */
import { ClientError, clientOperationOwnerKey, clientScopeKey, type ClientLifetime, type ClientScope, type ClientSessionPort } from "@rental-os/platform-client-contracts";
import type { createBrowserClientSession } from "@rental-os/platform-client-auth-web";
import type { AttachmentHttpRoutes } from "@rental-os/multimodal-core/client-attachments";
import type { AttachmentClientBridge } from "./bridge";
import { openOriginalFileDownload, putOriginalFile } from "@rental-os/platform-admin/files";
import type { AttachmentBrowserTransfer } from "@rental-os/multimodal-core/client-attachments";
export function createCustomerAttachmentHttp(bridge: AttachmentClientBridge, identity: Pick<ReturnType<typeof createBrowserClientSession>, "request" | "session">, routes: AttachmentHttpRoutes, scope?: ClientScope) {
  const expected = scope && clientScopeKey(scope);
  const api = bridge.createHttpApi({ async send(endpoint, input, life) {
    life.assertCurrent(); const before = identity.session.getSnapshot();
    if (before.status !== "authenticated" || before.scope.principal.audience !== "client") throw new ClientError("denied");
    const key = clientScopeKey(before.scope);
    if (expected && key !== expected) throw new ClientError("stale");
    const value = await identity.request(`/cores/multimodal${endpoint.path}`, life, { method: endpoint.method,
      ...(endpoint.method === "get" ? { params: input } : { data: input }) });
    life.assertCurrent(); const after = identity.session.getSnapshot();
    if (after.status !== "authenticated" || clientScopeKey(after.scope) !== key) throw new ClientError("stale");
    return value as never;
  } }, routes);
  // HTTP信封的无原键记录是null；浏览器恢复合同用undefined表示unknown，不重放create。
  if (api.readUploadKey) { const read = api.readUploadKey; api.readUploadKey = async (...args) => (await read(...args)) ?? undefined; }
  return api;
}
export function createCustomerAttachmentOriginals(bridge: AttachmentClientBridge, session: ClientSessionPort, scope: ClientScope,
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">, verificationKind?: string) {
  if (scope.principal.audience !== "client") throw new ClientError("denied");
  const key = clientScopeKey(scope), owner = clientOperationOwnerKey(scope);
  // 营业执照与授权书属于同一客户、同一文件场景，需要各自保留原上传定位。
  const store = bridge.originalStore(storage, verificationKind ? JSON.stringify([owner, "customer-verification", verificationKind]) : owner);
  const current = () => { const value = session.getSnapshot();
    if (value.status !== "authenticated" || clientScopeKey(value.scope) !== key) throw new ClientError("stale"); };
  return {
    async read(target: Parameters<typeof store.read>[0]) { current(); const value = await store.read(target); current(); return value; },
    async save(reference: Parameters<typeof store.save>[0]) { current(); await store.save(reference); current(); },
    async remove(reference: Parameters<typeof store.remove>[0]) { current(); await store.remove(reference); current(); }
  };
}

async function withTransfer<T>(life: ClientLifetime, work: (scope: { signal: AbortSignal; assertCurrent(): void }) => Promise<T> | T) {
  const controller = new AbortController(), stop = life.onCancel(() => controller.abort());
  try { life.assertCurrent(); const value = await work({ signal: controller.signal, assertCurrent: () => life.assertCurrent() }); life.assertCurrent(); return value; }
  finally { stop(); }
}

/** 官网沿公共文件运输一次发送；不携带业务凭据，打开不产生下载完成收据。 */
export const customerAttachmentTransfer: AttachmentBrowserTransfer = {
  putOriginal: (session, file, life) => withTransfer(life, scope => putOriginalFile(session, file, scope)),
  openPrivate: (reference, life) => withTransfer(life, scope => openOriginalFileDownload(reference, scope))
};
