/** Default navigation reads the selected public AI host. Explicit Agent links keep their original page guard. */
import { useEffect, useId, useRef } from "react";
import { useQueries } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router-dom";
import { useLocale } from "../../app/locale";
import { Button } from "../../components/ui";
import { useAdminRuntime, useAdminSession } from "../../runtime";
import { LoadingState, QueryState } from "../../shell";

export type PlatformAgentLandingReaders = Readonly<{
  history(signal: AbortSignal): Promise<boolean>;
  preparation(signal: AbortSignal): Promise<boolean>;
}>;

// An installed reader can fail temporarily. Only definitive denial or an
// absent original route can fall through to ordinary business management.
export function isPermanentHistoryDenial(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | null)?.response;
  const status = response?.status;
  if (typeof status === "number" && (status >= 500 || status === 429)) return false;
  if (status === 401 || status === 403 || status === 404 || status === 410) return true;
  const code = typeof response?.data?.code === "string"
    ? response.data.code
    : error instanceof Error ? error.message : "";
  return ["AI_ACCESS_DENIED", "core_unavailable"].includes(code);
}

export function PublicAgentLanding({ readers, fallback }: { readers: PlatformAgentLandingReaders; fallback: string }) {
  const runtime = useAdminRuntime(), auth = useAdminSession(), location = useLocation();
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === "en-US";
  const visit = useId(), epoch = runtime.currentSessionEpoch();
  const scope = useRef({ auth, readers, epoch, locationKey: location.key, generation: 0, retired: false });
  if (scope.current.auth !== auth || scope.current.readers !== readers || scope.current.epoch !== epoch
    || scope.current.locationKey !== location.key)
    scope.current = { auth, readers, epoch, locationKey: location.key, generation: scope.current.generation + 1, retired: false };
  const basis = scope.current;
  const current = () => scope.current === basis && !basis.retired && runtime.getSession() === auth && runtime.currentSessionEpoch() === epoch
    && auth.sessionVerified && Boolean(auth.tenant?.tenantId && auth.user?.id && !auth.user.isSaasAdmin && !auth.user.mustChangePassword)
    && window.location.pathname === location.pathname && window.location.search === location.search && window.location.hash === location.hash;
  const go = (path: string) => {
    if (!current()) return;
    basis.retired = true;
    navigate(path, { replace: true });
  };
  const ports = [
    { key: "history", label: en ? "Original conversation history" : "原会话记录", read: readers.history },
    { key: "preparation", label: en ? "New work readiness" : "新工作准备", read: readers.preparation },
  ];
  const checks = useQueries({ queries: ports.map(({ key, read }) => ({
    queryKey: ["public-agent-landing", visit, epoch, basis.generation, location.key, key], enabled: current(),
    networkMode: "always", gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      if (active.aborted || !current()) return false;
      try {
        const available = await read(active);
        return !active.aborted && current() && available === true;
      } catch (error) {
        if (active.aborted || !current() || isPermanentHistoryDenial(error)) return false;
        throw error;
      }
    },
  })) });
  const available = checks.some(check => check.isSuccess && check.fetchStatus === "idle" && check.data === true);
  const waiting = checks.some(check => check.isFetching), failed = checks.some(check => check.isError);
  useEffect(() => {
    if (available) go("/agent");
    else if (!waiting && !failed && checks.every(check => check.isSuccess)) go(fallback);
  });
  if (available || !waiting && !failed) return null;
  return <>{waiting && <LoadingState />}
    {ports.map(({ key, label }, index) => checks[index].isError && <section key={key} aria-label={label}>
      <p>{label}</p>
      <QueryState loading={checks[index].isFetching} error={true} onRetry={() => {
        if (current()) void checks[index].refetch();
      }}>{null}</QueryState>
    </section>)}
    <Button onClick={() => go(fallback)}>{en ? "Continue to business management" : "继续办理业务"}</Button></>;
}
