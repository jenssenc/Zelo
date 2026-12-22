import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { isAiTaskMetadataPage } from "@rental-os/platform-contracts";
import { coreOriginalReadPage, corePageKey, corePageText } from "@rental-os/core-contracts";
import { usePlatformApplication } from "../../application-context";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { useCoreSession } from "../../core/useCoreSession";
import { useLocale } from "../../app/locale";
import { LoadingState, QueryState } from "../../shell";
import { Button } from "../../components/ui";
import { useAgentCapabilityDirectory } from "./agent-capability-context";
import { agentTaskContainerKeyForCore, agentTaskSourceIsInitiatorOnly, canReadAgentTaskSource, visibleAgentTaskSources } from "./agent-task-sources";
import { isPermanentHistoryDenial } from "./history-denial";

/** Default entry only. History is checked through the original read port when
 * no configured conversation entry is available. This never checks execution. */
export function SharedAgentLanding({ fallback }: { fallback: string }) {
  const { pages, agentWorkspaceChat, agentTaskSources, getCoreContainer } = usePlatformApplication();
  const runtime = useAdminRuntime(), { tenant, user } = useAdminSession(), cores = useCoreSession();
  const directory = useAgentCapabilityDirectory(), client = useQueryClient();
  const navigate = useNavigate(), { locale } = useLocale();
  const epoch = runtime.currentSessionEpoch(), tenantId = tenant?.tenantId, subjectId = user?.id;
  const currentMember = () => {
    const current = runtime.getSession();
    return Boolean(tenantId && subjectId && runtime.currentSessionEpoch() === epoch && current.sessionVerified
      && current.tenant?.tenantId === tenantId && current.user?.id === subjectId && !current.user.isSaasAdmin && !current.user.mustChangePassword);
  };
  const hasConversationEntry = () => Boolean(agentWorkspaceChat && directory.availability().state === "configured"
    && directory.data.some(preset => preset.configuration && preset.conversationScene && directory.isCurrent(preset)));
  const directoryState = agentWorkspaceChat ? directory.availability() : { state: "inactive" as const };
  const waitingForDirectory = directoryState.state === "loading";
  const directoryFailed = directoryState.state === "failed";
  const registeredSources = agentTaskSources ?? [];
  const coreDirectoryFailed = Boolean(cores.error);
  const unresolvedCoreHistory = currentMember() && registeredSources.length > 0
    && (coreDirectoryFailed || registeredSources.some(source => {
      const entry = cores.data?.cores.find(candidate => candidate.core.id === source.coreId);
      const registered = pages?.get(corePageKey(source.coreId, source.pageId));
      if (!entry || entry.admission.state !== "unknown" || !pages || !registered || !cores.isCurrent(source.coreId)) return false;
      const readPage = coreOriginalReadPage(pages, registered) ?? registered;
      return readPage.definition.permissions.every(permission =>
        entry.permissions.includes(`${source.coreId}:${permission.resource}:${permission.action}`));
    }));
  const sources = currentMember() && !hasConversationEntry()
    ? visibleAgentTaskSources(registeredSources, pages ?? new Map(), cores.canAccess, "*", cores.canReadPage) : [];
  const [, refreshScopes] = useState(0);
  const mounted = useRef(false);
  const owner = JSON.stringify([epoch, tenantId, subjectId]);
  const scopeState = useRef({ owner, failed: new Set<string>(), generations: new Map<string, number>() });
  if (scopeState.current.owner !== owner)
    scopeState.current = { owner, failed: new Set<string>(), generations: new Map<string, number>() };
  const lifetime = scopeState.current;
  const live = useRef({ sources, getter: getCoreContainer, directory: cores.data });
  live.current = { sources, getter: getCoreContainer, directory: cores.data };
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const sourceKey = (source: typeof sources[number]) => JSON.stringify([source.coreId, source.id]);
  const containerSnapshot = useSyncExternalStore(runtime.subscribe, () => JSON.stringify(sources.map(source => {
    const id = sourceKey(source);
    if (lifetime.failed.has(id)) return null;
    try {
      const scope = cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
      const key = agentTaskContainerKeyForCore(scope, getCoreContainer?.(source.coreId, source.pageId));
      if (key !== null) return key;
    } catch { /* The failed source stays unavailable until explicit retry. */ }
    lifetime.failed.add(id);
    return null;
  })));
  const containerKeys: Array<string | null> = JSON.parse(containerSnapshot);
  const entries = sources.map((source, index) => {
    const id = sourceKey(source), containerKey = containerKeys[index];
    const core = cores.data?.cores.find(entry => entry.core.id === source.coreId);
    const grant = JSON.stringify(core), generation = lifetime.generations.get(id) ?? 0;
    const key = ["agent-home-task-read", epoch, tenantId, subjectId, source.coreId, source.id, containerKey, grant, generation];
    const current = () => {
      if (!mounted.current || scopeState.current !== lifetime || lifetime.failed.has(id) || containerKey === null
        || (lifetime.generations.get(id) ?? 0) !== generation || !currentMember()
        || !live.current.sources.includes(source) || live.current.getter !== getCoreContainer
        || JSON.stringify(live.current.directory?.cores.find(entry => entry.core.id === source.coreId)) !== grant
        || !canReadAgentTaskSource(source, pages ?? new Map(), cores.canAccess, cores.canReadPage)) return false;
      try {
        if (agentTaskContainerKeyForCore(core?.core.scope, getCoreContainer?.(source.coreId, source.pageId)) === containerKey) return true;
      } catch { /* Discard replies as soon as their original scope is lost. */ }
      lifetime.failed.add(id);
      queueMicrotask(() => { if (mounted.current && scopeState.current === lifetime) refreshScopes(value => value + 1); });
      return false;
    };
    return { source, id, key, current, containerKey };
  });
  const history = useQueries({ queries: entries.map(({ source, id, key, current, containerKey }) => ({
    queryKey: key, retry: false, gcTime: 0, refetchOnWindowFocus: false, refetchInterval: false,
    enabled: containerKey !== null && !lifetime.failed.has(id),
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const canRead = () => !active.aborted && current();
      if (!canRead() || !subjectId) return false;
      const request = { limit: 1, ...(agentTaskSourceIsInitiatorOnly(source) ? { initiatorId: subjectId } : {}) };
      const result = await source.list(request, active, canRead);
      if (!canRead()) return false;
      if (!isAiTaskMetadataPage(result, request)) throw Error("AI_INVALID_HISTORY_RESPONSE");
      return true;
    },
  })) });
  const hasHistoryEntry = () => entries.some(({ key, current }) => {
    const result = client.getQueryState<boolean>(key);
    return result?.status === "success" && result.data === true && current();
  });
  const available = hasConversationEntry() || hasHistoryEntry();
  const failed = entries.filter(
    ({ id }, index) => lifetime.failed.has(id) || (history[index].isError && !isPermanentHistoryDenial(history[index].error)),
  );
  const waiting = !available && (waitingForDirectory || history.some((query, index) =>
    entries[index].containerKey !== null && !lifetime.failed.has(entries[index].id) && query.isPending && query.fetchStatus !== "paused"));
  const showRetry = !available && (directoryFailed || unresolvedCoreHistory || failed.length > 0);
  const directoryLabel = locale === "en-US" ? "Agent capability directory" : "Agent 能力目录";
  const coreDirectoryLabel = locale === "en-US" ? "Business directory" : "业务目录";
  useEffect(() => {
    if (!currentMember()) return;
    if (hasConversationEntry() || hasHistoryEntry()) navigate("/agent", { replace: true });
    else if (!waiting && !showRetry && !entries.some(({ id }) => lifetime.failed.has(id))) navigate(fallback, { replace: true });
  });
  return waiting || showRetry ? <>{waiting && <LoadingState />}
    {unresolvedCoreHistory && <section aria-label={coreDirectoryLabel}>
      <p>{coreDirectoryFailed
        ? (locale === "en-US" ? "The business directory could not be loaded." : "业务目录暂时无法读取。")
        : (locale === "en-US" ? "Task access for a business could not be confirmed." : "暂无法确认业务的任务读取状态。")}</p>
      <QueryState loading={cores.isFetching} error={true} transitionKey={`${owner}:core-directory`} onRetry={() => {
        if (currentMember()) void cores.refetch().catch(() => undefined);
      }}>{null}</QueryState>
    </section>}
    {directoryFailed && <section aria-label={directoryLabel}>
      <p>{directoryLabel}</p>
      <QueryState loading={false} error={true} transitionKey={`${owner}:capability-directory`} onRetry={() => {
        if (currentMember()) void directory.refetch().catch(() => undefined);
      }}>{null}</QueryState>
    </section>}
    {failed.map(({ source, id }) => <section key={id} aria-label={corePageText(source.label, locale)}>
      <p>{corePageText(source.label, locale)}</p>
      <QueryState loading={false} error={true} transitionKey={`${owner}:${id}`} onRetry={() => {
        if (!currentMember() || scopeState.current !== lifetime || !live.current.sources.includes(source)) return;
        lifetime.failed.delete(id);
        lifetime.generations.set(id, (lifetime.generations.get(id) ?? 0) + 1);
        refreshScopes(value => value + 1);
      }}>{null}</QueryState>
    </section>)}
    <Button onClick={() => {
      if (currentMember()) navigate(fallback, { replace: true });
    }}>{locale === "en-US" ? "Continue to business management" : "继续办理业务"}</Button></> : null;
}
