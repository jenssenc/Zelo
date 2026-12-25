/** 原消息／监管详情的待办读取装配；只接原会话、当前Core请求及登记导航，不办理业务或生成权限。 */
import { useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { useCoreRequest, useCoreSession } from "@rental-os/platform-admin/core";
import { EventWorkItems, type EventWorkItem } from "@rental-os/multimodal-core/event-work-items";
import { EventWorkItemsPanel } from "../assistant/event-work-items";
import { useCommunicationNavigation } from "./shared";

type Origin = { kind: "message"; recordId: string; revision: number }
  | { kind: "supervision"; enterpriseId: string; caseId: string; revision: number; responsibility: "unclaimed" | "mine" };
export function OriginalEventWorkItems({ origin, disabled = false }: { origin: Origin; disabled?: boolean }) {
  const { request, queryKey } = useCoreRequest(), session = useCoreSession(), { host, navigate } = useCommunicationNavigation();
  const tenantId = session.isCurrent("multimodal") ? session.data?.tenantId ?? "" : "";
  const allowed = Boolean(tenantId && host.canAccess("multimodal", [{ resource: origin.kind === "message" ? "messages" : "reporting", action: "read" }]));
  const readKey = JSON.stringify([queryKey, tenantId, origin]);
  const path = origin.kind === "message" ? `/messages/${encodeURIComponent(origin.recordId)}/work-items`
    : `/enterprises/${encodeURIComponent(origin.enterpriseId)}/reporting/supervision-cases/${encodeURIComponent(origin.caseId)}/work-items`;
  const query = useQuery({ queryKey: [...queryKey, "ordinary-work-items", tenantId, origin], enabled: allowed,
    gcTime: 0, refetchOnMount: "always", retry: false,
    queryFn: async ({ signal }) => {
      const value = EventWorkItems.parse(await request(path, { signal, params: { include: "responsibility" } }));
      if (value.items.some(item => item.tenantId !== tenantId || item.audience !== "operator"
        || origin.kind === "supervision" && (item.enterpriseId !== origin.enterpriseId || item.target.kind !== "supervision_case"
          || item.target.id !== origin.caseId || item.currentRevision !== origin.revision
          || item.responsibility !== origin.responsibility)))
        throw new Error("原待办结果与当前企业、事项或经办归属不一致");
      return { readKey, value };
    } });
  const result = allowed && query.isSuccess && query.isFetchedAfterMount && !query.isPlaceholderData && query.fetchStatus === "idle" ? query.data : undefined;
  const current = useRef({ readKey, allowed, disabled, result });
  current.current = { readKey, allowed, disabled, result };
  const open = (item: EventWorkItem) => {
    const live = current.current, found = live.result?.value.items.find(value => value.key === item.key);
    if (live.readKey !== readKey || !live.allowed || live.disabled || !session.isCurrent("multimodal")
      || live.result?.readKey !== readKey || !found || JSON.stringify(found) !== JSON.stringify(item))
      throw new Error("原待办已变化，请重新读取当前详情");
    if (item.target.kind === "support") return navigate("support-detail", { recordId: item.target.id });
    if (item.target.kind === "supervision_case" && item.enterpriseId)
      return navigate("reporting-governance", { enterpriseId: item.enterpriseId, kind: "supervision-cases", recordId: item.target.id });
    if (["inquiry", "quote"].includes(item.target.kind) && item.enterpriseId)
      return navigate("orders-detail", { enterpriseId: item.enterpriseId, kind: item.target.kind, recordId: item.target.id });
    throw new Error("当前待办没有已登记的原业务入口");
  };
  return <EventWorkItemsPanel current={{ readKey, tenantId }} result={result} loading={allowed && (query.isPending || query.isFetching)}
    error={allowed ? query.error : { code: "denied" }} disabled={disabled || !allowed}
    navigation={origin.kind === "message" ? { inquiry: open, support: open, supervision_case: open } : undefined}
    onRetry={async () => query.refetch({ throwOnError: true })} />;
}
