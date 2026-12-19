/** 后台文件消费者复用当前Core页/会话/HTTP寿命。路由和运输由中心实际注册后注入。 */
import { useLayoutEffect, useMemo, useRef } from "react";
import type { CorePageDescriptor } from "@rental-os/core-contracts";
import { useCorePageHost, useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { useAdminRuntime, useAdminSession } from "@rental-os/platform-admin/runtime";
import { createAttachmentBrowser, createAttachmentHttpApi, type AttachmentBoundary, type AttachmentBrowserApi, type AttachmentBrowserTransfer,
  type AttachmentHttpRoutes, type AttachmentLocator, type AttachmentReferenceStore, type AttachmentTask } from "../../src/attachments/client";
import { createAttachmentReferenceStore } from "./originals";

export interface AdminAttachmentConnection {
  /** 二选一：正式应用方法适配，或已注册的本Core固定HTTP映射。缺省即未接。 */
  api?: AttachmentBrowserApi;
  routes?: AttachmentHttpRoutes;
  transfer?: AttachmentBrowserTransfer;
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  /** 由当前对象页面的既有权限决定；并不代替服务端对象ACL。 */
  permissions?: Partial<Record<AttachmentTask, CorePageDescriptor["permissions"]>>;
}
export function useAdminAttachmentBrowser(locator: AttachmentLocator, connection: AdminAttachmentConnection) {
  const host = useCorePageHost(), core = useCoreSession(), runtime = useAdminRuntime(), session = useAdminSession(), http = useCoreRequest();
  const epoch = runtime.currentSessionEpoch(), key = JSON.stringify([host.lifetimeKey, host.page.key, epoch, locator, core.data?.cores.find(value => value.core.id === "multimodal"), Boolean(core.error)]);
  const live = useRef({ host, core, key, connection }); live.current = { host, core, key, connection };
  const controller = useRef<AbortController | undefined>(undefined);
  useLayoutEffect(() => { const value = new AbortController(); controller.current = value; return () => value.abort(); }, [key]);
  const boundary = useMemo<AttachmentBoundary>(() => ({ key, async run(task, work) {
    const signal = AbortSignal.any([controller.current?.signal ?? AbortSignal.abort(), runtime.currentSessionSignal()]);
    const current = () => !signal.aborted && key === live.current.key && runtime.currentSessionEpoch() === epoch
      && live.current.core.isCurrent("multimodal") && live.current.host.page.coreId === "multimodal"
      && live.current.host.canAccess("multimodal", [...live.current.host.page.definition.permissions, ...(live.current.connection.permissions?.[task] ?? [])]);
    const assertCurrent = () => { if (!current()) throw new DOMException("当前附件页面或会话已失效", "AbortError"); };
    const life = { current, assertCurrent, onCancel(listener: () => void) {
      if (!current()) { listener(); return () => {}; } signal.addEventListener("abort", listener, { once: true }); return () => signal.removeEventListener("abort", listener);
    } };
    assertCurrent(); const value = await work(life); assertCurrent(); return value;
  } }), [key, epoch, runtime]);
  const api = useMemo(() => {
    if (connection.api && connection.routes) throw new Error("附件只能绑定一个正式应用入口");
    return connection.api ?? createAttachmentHttpApi({ async send(endpoint, input, life) {
      const abort = new AbortController(), stop = life.onCancel(() => abort.abort());
      try { life.assertCurrent(); const value = await http.request(endpoint.path, { method: endpoint.method,
        ...(endpoint.method === "get" ? { params: input } : { data: input }), signal: abort.signal, retryAuthentication: false }); life.assertCurrent(); return value as never; }
      finally { stop(); }
    } }, connection.routes ?? {});
  }, [connection.api, connection.routes, http.request]);
  const originals = useMemo<AttachmentReferenceStore | undefined>(() => {
    if (!connection.storage || !session.sessionVerified || !session.tenant || !session.user) return undefined;
    return createAttachmentReferenceStore(connection.storage, JSON.stringify(["operator", session.tenant.tenantId, session.user.id, host.binding?.container ?? null]));
  }, [connection.storage, session.sessionVerified, session.tenant?.tenantId, session.user?.id, JSON.stringify(host.binding)]);
  return useMemo(() => createAttachmentBrowser({ locator, boundary, api, transfer: connection.transfer, originals }),
    [key, boundary, api, connection.transfer, originals]);
}
