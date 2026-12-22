/** Core请求复用原HTTP认证/信封，仅限定本Core路径和页面/会话代次；不创建凭据或重试写入。 */
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { useAdminRuntime, type AdminRequestOptions } from "../runtime";
import { useCorePageHost } from "./CorePage";

type Options = AdminRequestOptions;

export function useCoreRequest() {
  const { request, currentSessionEpoch } = useAdminRuntime();
  const epoch = currentSessionEpoch();
  const host = useCorePageHost();
  const live = useRef(host); live.current = host;
  const lifetimeKey = host.lifetimeKey, pageKey = host.page.key;
  const lifecycle = useRef<{ lifetimeKey: string; pageKey: string; controller: AbortController } | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifecycle.current = { lifetimeKey, pageKey, controller };
    return () => controller.abort();
  }, [lifetimeKey, pageKey, epoch]);
  const send = useCallback(async <T,>(path: string, options: Options = {}): Promise<T> => {
    // 路径由Core自身登记的API拼成，不接受URL、查询或上级目录；参数单独通过options传递。
    const parts = path.split("/");
    if (parts.shift() !== "" || !parts.length || parts.some(part => {
      const decoded = decodeURIComponent(part);
      return !part || /[/\?#\\\u0000-\u0020]/.test(decoded) || decoded === "." || decoded === "..";
    })) throw new Error("Core请求必须使用本Core内的规范路径");
    const current = live.current;
    const boundary = lifecycle.current;
    if (currentSessionEpoch() !== epoch || !boundary || boundary.lifetimeKey !== lifetimeKey || boundary.pageKey !== pageKey
      || current.lifetimeKey !== lifetimeKey || current.page.key !== pageKey || boundary.controller.signal.aborted
      || !current.canAccess(current.page.coreId, current.page.definition.permissions))
      throw new DOMException("当前Core页面已失效", "AbortError");
    const signal = options.signal ? AbortSignal.any([options.signal, boundary.controller.signal]) : boundary.controller.signal;
    const result = await request<T>(`/cores/${current.page.coreId}${path}`, { ...options, signal });
    if (signal.aborted || currentSessionEpoch() !== epoch || live.current.lifetimeKey !== lifetimeKey || live.current.page.key !== pageKey
      || !live.current.canAccess(current.page.coreId, current.page.definition.permissions))
      throw new DOMException("原Core请求不能写入已变化的页面", "AbortError");
    return result;
  }, [lifetimeKey, pageKey, epoch, request, currentSessionEpoch]);
  return {
    request: send,
    queryKey: useMemo(() => ["core", host.page.coreId, host.lifetimeKey, host.page.key] as const,
      [host.page.coreId, host.lifetimeKey, host.page.key])
  };
}
