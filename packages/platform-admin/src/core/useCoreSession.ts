/** 登录成员的Core目录沿原认证和缓存读取，旧回调即时核对当前主体、本Core授权及部署准入修订。
 * 页面就绪/对象范围仍由宿主及所属Core处理，目录不授予服务端业务执行权。 */
import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { canReadCorePage, canUseCorePage, type CoreRegisteredPage, type CoreSessionContext } from "@rental-os/core-contracts";
import { isTransientRefreshError, useAdminSession, useAdminRuntime } from "../runtime";
import { useCoreManagementApi } from "./management-client";
import { projectQuery } from "../runtime/project-query";

// Match the shared 30 s freshness window. Anchor observers to the last read
// so a sidebar, a page and its drawers do not run staggered refresh loops.
export const coreAccessRefresh = {
  refetchIntervalInBackground: false,
  refetchOnWindowFocus: "always" as const,
  refetchOnReconnect: "always" as const,
  retry: (failureCount: number, error: unknown) => failureCount < 1 && isTransientRefreshError(error),
  refetchInterval: ({ state }: { state: { dataUpdatedAt: number; error: unknown; fetchStatus: string } }) => {
    if (state.fetchStatus !== "idle") return false;
    if (state.error) return isTransientRefreshError(state.error) ? 15_000 : false;
    if (!state.dataUpdatedAt) return false;
    return Math.max(1_000, Math.min(30_000, state.dataUpdatedAt + 30_000 - Date.now()));
  }
};

export function useCoreSession() {
  const runtime = useAdminRuntime(), client = useQueryClient(), coreManagementApi = useCoreManagementApi();
  const { tenant, user, sessionVerified } = useAdminSession();
  const epoch = runtime.currentSessionEpoch();
  const tenantId = tenant?.tenantId, subjectId = user?.id;
  const enabled = Boolean(sessionVerified && tenantId && subjectId && !user?.mustChangePassword);
  const currentMember = () => {
    const active = runtime.getSession();
    return enabled && active.sessionVerified && runtime.currentSessionEpoch() === epoch
      && active.tenant?.tenantId === tenantId && active.user?.id === subjectId && !active.user?.mustChangePassword
      && active.user?.isSaasAdmin === user?.isSaasAdmin;
  };
  const queryKey = useMemo(() => ["platform-core-session", epoch, tenantId, subjectId] as const, [epoch, tenantId, subjectId]);
  // Only retain the key. Every permission check must see removal, failure or replacement immediately.
  const queryHash = useMemo(() => client.defaultQueryOptions({ queryKey }).queryHash, [client, queryKey]);
  const subscribeDirectory = useCallback((listener: () => void) => client.getQueryCache().subscribe(event => {
    if (event.type !== "updated" && event.type !== "removed") return;
    const key = event.query.queryKey;
    if (key.length === queryKey.length && queryKey.every((part, index) => part === key[index])) listener();
  }), [client, queryKey]);
  const query = useQuery({
    ...coreAccessRefresh,
    queryKey, queryHash,
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const check = () => {
        if (active.aborted || !currentMember()) throw new DOMException("原Core目录会话已变化", "AbortError");
      };
      check();
      const context = await coreManagementApi.sessionContext(active);
      check();
      if (context.tenantId !== tenantId || context.subjectId !== subjectId)
        throw new Error("Core目录与当前原会话不一致");
      return context;
    },
    enabled
  });
  const currentContext = () => {
    const cached = client.getQueryCache().get<CoreSessionContext>(queryHash)?.state;
    if (!currentMember() || cached?.status !== "success" || cached.error) return;
    return cached.data;
  };
  const contextSnapshot = useMemo(() => JSON.stringify(query.data), [query.data]);
  // React Query shares unchanged entries. Only compare their contents when
  // the live entry differs from the one used to render this page.
  const originalById = useMemo(() => new Map(query.data?.cores.map(entry => [entry.core.id, entry])), [query.data]);
  const matchesCore = (current: CoreSessionContext, coreId: string) => {
    const original = originalById.get(coreId);
    if (current === query.data) return true;
    const granted = current.cores.find(entry => entry.core.id === coreId);
    return original === granted || JSON.stringify(original) === JSON.stringify(granted);
  };
  return projectQuery(query, {
    data: currentMember() && !query.error ? query.data : undefined,
    /** Observe this member's cached grant before the route commits a render. */
    subscribeDirectory,
    /** 目录管理核原投影，指定Core时只绑定当前管理资格及该Core的授权修订。 */
    isCurrent(coreId?: string): boolean {
      const current = currentContext();
      if (!query.data || !current || query.error || query.data.canManageMembers !== current.canManageMembers) return false;
      return coreId === undefined ? contextSnapshot === JSON.stringify(current) : matchesCore(current, coreId);
    },
    canAccess(coreId: string, permissions: readonly { resource: string; action: string }[]): boolean {
      const current = currentContext();
      // 只绑定本Core的授权/分配修订，其他Core变化不释放当前页的草稿和原操作。
      return Boolean(current && !query.error && originalById.has(coreId)
        && matchesCore(current, coreId) && canUseCorePage(current, coreId, permissions));
    },
    /** 仅供受控注册表明确登记的原记录读页；与普通页面/执行准入保持独立。 */
    canReadPage(page: CoreRegisteredPage<unknown>): boolean {
      const current = currentContext();
      return Boolean(current && !query.error && originalById.has(page.coreId)
        && matchesCore(current, page.coreId) && canReadCorePage(current, page));
    }
  });
}
