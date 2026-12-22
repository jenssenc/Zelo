/** 页面读取已获权Core自己的绑定/就绪，调用时复核原范围投影；失效观察不提供旧准入结果。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import type { CoreScopeReference, CoreScopeObservation } from "@rental-os/core-contracts";
import { useAdminSession, useAdminRuntime } from "../runtime";
import { useCoreManagementApi } from "./management-client";
import { projectQuery } from "../runtime/project-query";
import { coreAccessRefresh, useCoreSession } from "./useCoreSession";

export function useCoreScope(coreId: string, container?: CoreScopeReference["container"]) {
  const session = useCoreSession();
  return useMemberCoreScope(session, coreId, container);
}

/** 原路由或工作来源从容器选择到结果导航共用上层的目录订阅。 */
export function useMemberCoreScope(session: ReturnType<typeof useCoreSession>, coreId: string, container?: CoreScopeReference["container"]) {
  const runtime = useAdminRuntime(), client = useQueryClient(), coreManagementApi = useCoreManagementApi();
  const { tenant, user, sessionVerified } = useAdminSession();
  const epoch = runtime.currentSessionEpoch();
  const entry = session.data?.cores.find(item => item.core.id === coreId);
  const permitted = session.canAccess(coreId, []);
  const queryKey = useMemo(() => ["platform-core-scope", epoch, tenant?.tenantId, user?.id, coreId,
    container?.type, container?.id, JSON.stringify(entry)], [epoch, tenant?.tenantId, user?.id, coreId, container?.type, container?.id, entry]);
  const queryHash = useMemo(() => client.defaultQueryOptions({ queryKey }).queryHash, [client, queryKey]);
  const query = useQuery({
    ...coreAccessRefresh,
    queryKey, queryHash,
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const check = () => {
        if (active.aborted || runtime.currentSessionEpoch() !== epoch || !session.canAccess(coreId, []))
          throw new DOMException("原业务范围已变化", "AbortError");
      };
      check();
      const observed = await coreManagementApi.scope({ coreId, ...(container ? { container } : {}) }, active);
      check();
      if (observed.status === "bound" && (observed.binding.tenantId !== tenant?.tenantId || observed.binding.coreId !== coreId
        || observed.binding.container?.type !== container?.type || observed.binding.container?.id !== container?.id))
        throw new Error("Core范围响应与当前页面不一致");
      return observed;
    },
    enabled: sessionVerified && Boolean(tenant && user) && permitted
  });
  const scopeSnapshot = useMemo(() => JSON.stringify(query.data), [query.data]);
  return projectQuery(query, { data: permitted && !session.error && !query.error ? query.data : undefined,
    isPending: session.isPending || permitted && query.isPending, error: session.error ?? query.error,
    isCurrent: () => {
      const current = runtime.getSession();
      const cached = client.getQueryCache().get<CoreScopeObservation>(queryHash)?.state;
      return Boolean(sessionVerified && current.sessionVerified && session.canAccess(coreId, []) && runtime.currentSessionEpoch() === epoch
        && current.tenant?.tenantId === tenant?.tenantId && current.user?.id === user?.id
        && query.data && !query.error && cached?.status === "success" && !cached.error
        && scopeSnapshot === JSON.stringify(cached.data));
    },
    ready: Boolean(permitted && !session.error && !query.error && query.data?.status === "bound" && query.data.readiness.status === "ready") });
}
