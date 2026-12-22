/** 已登记Core路由运行时：消费原会话、真实范围与就绪；沿原Router和页头运行，不重建后台外壳。 */
import { Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { matchPath, useLocation, useNavigate, useParams } from "react-router-dom";
import { CoreScopeReferenceSchema, coreOriginalReadPage, corePageText, matchesCoreScope, resolveCorePageLocation,
  type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
import { useLocale } from "../app/locale";
import { isTransientRefreshError, useAdminRuntime } from "../runtime";
import { LoadingState } from "../components/LoadingState";
import { PageHeading } from "../components/PageHeading";
import { QueryState } from "../components/QueryState";
import { Alert, Button, Result } from "../components/ui";
import { AGENT_TASK_ATTENTION_PARAM } from "../features/workbench/agent-task-attention-source";
import { lazyAdminPage } from "../lazyAdminPage";
import { usePreservedAgentTaskNavigationState } from "./AgentTaskNavigation";
import { CorePageHostProvider } from "./CorePage";
import { BusinessAgentPage } from "./business-agent-context";
import type { CoreRouteComponent, CoreRouteOptions } from "./CoreRoutes";
import { useCoreSession } from "./useCoreSession";
import { useMemberCoreScope } from "./useCoreScope";
import { OriginalTaskReadVisitContext } from "./useOriginalTaskReadRecorder";
import { WorkspaceHeaderActiveContext } from "../components/workspace/WorkspaceHeaderContext";

const OriginalTaskAttentionRoute = lazyAdminPage(() => import("./OriginalTaskAttentionRoute").then(m => m.OriginalTaskAttentionRoute));
type Pages = ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>>;

const readDocumentVisibility = () => !document.hidden;
const unavailableContainerSnapshot = '{"state":"unavailable"}';
function subscribeDocumentVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

function useCoreRouteLifetime(key: string) {
  const workspaceActive = useContext(WorkspaceHeaderActiveContext);
  const visible = useSyncExternalStore(subscribeDocumentVisibility, readDocumentVisibility, () => true);
  const [visibilityEpoch, setVisibilityEpoch] = useState(0);
  const active = workspaceActive && visible;
  const lifetime = useMemo(() => ({ active, live: true }), [active, key, visibilityEpoch]);
  const current = useRef(lifetime);
  current.current = lifetime;
  useLayoutEffect(() => {
    lifetime.live = true;
    const invalidate = () => { lifetime.live = false; setVisibilityEpoch(value => value + 1); };
    document.addEventListener("visibilitychange", invalidate);
    return () => { lifetime.live = false; document.removeEventListener("visibilitychange", invalidate); };
  }, [lifetime]);
  return { active, visibilityEpoch,
    isCurrent: useCallback(() => current.current === lifetime && lifetime.active && lifetime.live, [lifetime]) };
}

function isRegisteredCoreDestination(pages: Pages, target: string): boolean {
  const [pathname] = target.split(/[?#]/u, 1);
  if (!pathname.startsWith("/") || pathname.startsWith("//") || /[\\\u0000-\u001f\u007f]/u.test(target)) return false;
  return [...pages.values()].some(page => {
    const match = matchPath({ path: page.path, caseSensitive: true }, pathname);
    if (!match) return false;
    try {
      const params = Object.fromEntries(Object.entries(match.params).map(([name, value]) => [name, value ?? ""]));
      return resolveCorePageLocation(pages, { coreId: page.coreId, pageId: page.definition.id, params }) === pathname;
    } catch { return false; }
  });
}

export function CoreAliasRoute({ page, pages, canRedirect }: { page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; canRedirect?: () => boolean }) {
  const matched = useParams(), location = useLocation(), navigate = useNavigate();
  const { isCurrent } = useCoreRouteLifetime(JSON.stringify([location.key, page.key]));
  const params = Object.fromEntries([...page.path.matchAll(/:([a-z][a-zA-Z0-9]*)/g)]
    .map(match => [match[1], matched[match[1]]])) as Record<string, string>;
  const path = resolveCorePageLocation(pages, { coreId: page.coreId, pageId: page.definition.id, params });
  useEffect(() => {
    let permitted = false;
    try { permitted = !canRedirect || canRedirect(); } catch { permitted = false; }
    if (!isCurrent() || document.hidden || location.pathname === path || pages.get(page.key) !== page || !permitted) return;
    navigate(`${path}${location.search}${location.hash}`, { state: location.state, replace: true });
  }, [canRedirect, isCurrent, location, navigate, page, pages, path]);
  return null;
}

export function RegisteredCoreRoute({ page, pages, options }: { page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; options: CoreRouteOptions }) {
  const { currentSessionEpoch, subscribe } = useAdminRuntime(), epoch = currentSessionEpoch();
  const [, setContainerGeneration] = useState(0), [retryGeneration, setRetryGeneration] = useState(0);
  const containerFailureOwner = useRef<string | undefined>(undefined), mounted = useRef(false);
  const containerOwner = JSON.stringify([epoch, page.key]);
  const session = useCoreSession(), location = useLocation(), { locale } = useLocale();
  const coreScope = session.data?.cores.find(entry => entry.core.id === page.coreId)?.core.scope;
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const failContainer = () => {
    if (containerFailureOwner.current !== containerOwner) {
      containerFailureOwner.current = containerOwner;
      queueMicrotask(() => { if (mounted.current) setContainerGeneration(value => value + 1); });
    }
    return unavailableContainerSnapshot;
  };
  const readContainer = (): string => {
    if (!coreScope || !session.isCurrent(page.coreId)) return unavailableContainerSnapshot;
    if (containerFailureOwner.current === containerOwner) return unavailableContainerSnapshot;
    try {
      const value = options.getContainer
        ? options.getContainer(page.coreId, page.definition.id) : options.containers?.[page.coreId];
      const parsed = CoreScopeReferenceSchema.shape.container.safeParse(value);
      if (!parsed.success || !matchesCoreScope(coreScope, parsed.data)) return failContainer();
      const snapshot = JSON.stringify({ state: "available", owner: containerOwner, generation: retryGeneration, container: parsed.data });
      if (typeof snapshot !== "string") return failContainer();
      containerFailureOwner.current = undefined;
      return snapshot;
    } catch { return failContainer(); }
  };
  const containerSnapshot = useSyncExternalStore(subscribe, readContainer, readContainer);
  const decodedContainer = containerSnapshot === unavailableContainerSnapshot ? undefined : JSON.parse(containerSnapshot) as {
    state: "available"; owner: string; generation: number; container?: CoreScopeReference["container"] };
  const parsedContainer = CoreScopeReferenceSchema.shape.container.safeParse(decodedContainer?.container);
  const containerUnavailable = !coreScope || !session.isCurrent(page.coreId)
    || containerFailureOwner.current === containerOwner || decodedContainer?.owner !== containerOwner
    || !parsedContainer.success || !matchesCoreScope(coreScope, parsedContainer.data);
  const container: CoreScopeReference["container"] = containerUnavailable ? undefined : decodedContainer.container;
  const retryContainer = () => {
    if (containerFailureOwner.current === containerOwner) containerFailureOwner.current = undefined;
    setRetryGeneration(value => value + 1);
    return session.refetch({ throwOnError: true });
  };
  const attention = new URLSearchParams(location.search).has(AGENT_TASK_ATTENTION_PARAM);
  const taskVisit = useMemo(() => ({}), [epoch, page.key, container?.type, container?.id, location.key]);
  const original = coreOriginalReadPage(pages, page);
  const pageCurrent = () => !containerUnavailable && session.isCurrent(page.coreId) && currentSessionEpoch() === epoch
    && readContainer() === containerSnapshot && pages.get(page.key) === page;
  const canReadPage = (target: CoreRegisteredPage<CoreRouteComponent>) => {
    try { return !containerUnavailable && pages.get(target.key) === target && pageCurrent() && session.canReadPage(target); }
    catch { return false; }
  };
  const readPermitted = original && canReadPage(original);
  let permitted = false;
  try { permitted = !containerUnavailable && page.definition.purpose !== "original_read"
    && session.canAccess(page.coreId, page.definition.permissions); } catch { permitted = false; }
  const canReadOriginal = (target: CoreRegisteredPage<CoreRouteComponent>) => canReadPage(target);
  const admission = session.data?.cores.find(entry => entry.core.id === page.coreId)?.admission;
  let unavailableTitle = locale === "en-US" ? "This Core page is unavailable" : "当前Core页面不可用";
  let unavailableDescription = locale === "en-US" ? "Ask your tenant administrator to check Core assignment and page access." : "请联系租户管理员核对Core分配及页面权限。";
  if (admission?.state === "stopped") {
    unavailableTitle = locale === "en-US" ? "New business is paused for this Core" : "该Core已暂停新业务";
    unavailableDescription = locale === "en-US" ? "Your SaaS administrator manages deployment admission. Existing Core assignments and bindings are retained." : "部署准入由SaaS管理员管理，原Core分配与绑定保留。";
  } else if (admission?.state === "unknown") {
    unavailableTitle = locale === "en-US" ? "Core deployment admission is unavailable" : "无法确认Core部署准入";
    unavailableDescription = admission.reason;
  }
  const directoryCurrent = session.isCurrent(page.coreId);
  const missingScope = !session.isPending && !session.error && (!directoryCurrent || Boolean(coreScope && containerUnavailable));
  if (session.isPending || session.error || missingScope) return <>
    <PageHeading title={corePageText(page.definition.title, locale)} brandName={options.brandName} />
    <QueryState loading={session.isPending} error={session.error ?? (missingScope ? new Error("Core业务范围暂不可读取") : undefined)}
      onRetry={retryContainer}>{null}</QueryState>
  </>;
  return <OriginalTaskReadVisitContext.Provider value={taskVisit}>
    {readPermitted && page === original && session.data
      ? <OriginalReadCoreRoute page={page} pages={pages} options={options} session={session} containerSnapshot={containerSnapshot}
        readContainer={readContainer} attention={attention} />
      : (attention || !permitted) && readPermitted && original
      ? <CoreAliasRoute page={original} pages={pages}
        canRedirect={() => canReadOriginal(original)} />
      : !attention && permitted && session.data
      ? <ScopedCoreRoute key={JSON.stringify([epoch, page.key, containerSnapshot, admission])}
        page={page} pages={pages} options={options} container={container} session={session}
        pageCurrent={pageCurrent} canReadOriginal={canReadOriginal} original={readPermitted ? original : undefined} />
      : <><PageHeading title={corePageText(page.definition.title, locale)} brandName={options.brandName} />
        <Result status={admission?.state === "stopped" || admission?.state === "unknown" ? "warning" : "403"}
          title={unavailableTitle} subTitle={unavailableDescription} /></>}
  </OriginalTaskReadVisitContext.Provider>;
}

function OriginalReadCoreRoute({ page, pages, options, session, containerSnapshot, readContainer, attention }: {
  page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; options: CoreRouteOptions;
  session: ReturnType<typeof useCoreSession>; containerSnapshot: string; readContainer: () => string; attention: boolean;
}) {
  const runtime = useAdminRuntime(), epoch = runtime.currentSessionEpoch();
  const navigate = useNavigate(), matched = useParams(), location = useLocation();
  const preserveTaskState = usePreservedAgentTaskNavigationState();
  const params = Object.fromEntries([...page.path.matchAll(/:([a-z][a-zA-Z0-9]*)/g)]
    .map(match => [match[1], matched[match[1]]])) as Record<string, string>;
  resolveCorePageLocation(pages, { coreId: page.coreId, pageId: page.definition.id, params });
  const granted = session.data?.cores.find(entry => entry.core.id === page.coreId);
  const lifetimeKey = JSON.stringify([epoch, session.data?.tenantId, session.data?.subjectId, page.key,
    granted, containerSnapshot, params, location.key]);
  const { active, isCurrent, visibilityEpoch } = useCoreRouteLifetime(lifetimeKey);
  const mayRead = () => {
    try { return isCurrent() && runtime.currentSessionEpoch() === epoch && pages.get(page.key) === page
      && readContainer() === containerSnapshot && session.canReadPage(page); } catch { return false; }
  };
  const Page = page.definition.component;
  if (!active) return null;
  return <CorePageHostProvider host={{ page, pages, brandName: options.brandName,
    lifetimeKey: JSON.stringify([lifetimeKey, visibilityEpoch]), params,
    icon: options.getPageIcon?.(page.coreId, page.definition.id), navigate: target => {
      if (mayRead() && !document.hidden && isRegisteredCoreDestination(pages, target)) {
        const preserved = preserveTaskState(location.state);
        navigate(target, preserved ? { state: preserved } : undefined);
      }
    },
    canAccess: (coreId, permissions) => coreId === page.coreId && mayRead()
      && permissions.every(permission => page.definition.permissions.some(declared =>
        declared.resource === permission.resource && declared.action === permission.action)),
  }}>{attention ? <Suspense fallback={<LoadingState />}><OriginalTaskAttentionRoute search={location.search} routeCurrent={mayRead} /></Suspense> : <Page routeParams={params} />}</CorePageHostProvider>;
}

function ScopedCoreRoute({ page, pages, options, container, session, pageCurrent, canReadOriginal, original }: {
  page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; options: CoreRouteOptions;
  container: CoreScopeReference["container"];
  session: ReturnType<typeof useCoreSession>;
  pageCurrent: () => boolean;
  canReadOriginal: (target: CoreRegisteredPage<CoreRouteComponent>) => boolean;
  original?: CoreRegisteredPage<CoreRouteComponent>;
}) {
  const { currentSessionEpoch } = useAdminRuntime();
  const scope = useMemberCoreScope(session, page.coreId, container);
  const context = session.data!;
  const navigate = useNavigate(), matched = useParams(), location = useLocation(), { locale } = useLocale();
  const preserveTaskState = usePreservedAgentTaskNavigationState();
  const params = Object.fromEntries([...page.path.matchAll(/:([a-z][a-zA-Z0-9]*)/g)]
    .map(match => [match[1], matched[match[1]]])) as Record<string, string>;
  resolveCorePageLocation(pages, { coreId: page.coreId, pageId: page.definition.id, params });
  const granted = context.cores.find(entry => entry.core.id === page.coreId)!;
  const binding = scope.data?.status === "bound" ? scope.data.binding : undefined;
  const lifetimeKey = JSON.stringify([currentSessionEpoch(), context.tenantId, context.subjectId, page.coreId,
    granted.grant.revision, granted.assignment.revision, granted.admission, granted.permissions, params, binding?.bindingId, binding?.revision]);
  const { isCurrent } = useCoreRouteLifetime(JSON.stringify([lifetimeKey, location.key]));
  const Page = page.definition.component;
  const configuration = page.definition.purpose === "configuration";
  const permitted = (coreId: string, permissions: CoreRegisteredPage<unknown>["definition"]["permissions"]) => {
    try { return pageCurrent() && session.canAccess(coreId, permissions)
      && (coreId !== page.coreId || scope.isCurrent() && (scope.ready || configuration)); } catch { return false; }
  };
  const originalOnScopeError = original && isTransientRefreshError(scope.error) && canReadOriginal(original) ? original : undefined;
  let content: ReactNode;
  if (scope.isPending || scope.error) content = null;
  else if (pageCurrent() && scope.isCurrent() && scope.data && (scope.ready || configuration)) content = <CorePageHostProvider host={{ page, pages, brandName: options.brandName,
    lifetimeKey, params, binding, icon: options.getPageIcon?.(page.coreId, page.definition.id), canAccess: permitted,
    navigate: target => {
      if (isCurrent() && !document.hidden && permitted(page.coreId, page.definition.permissions) && isRegisteredCoreDestination(pages, target)) {
        const preserved = preserveTaskState(location.state);
        navigate(target, preserved ? { state: preserved } : undefined);
      }
    } }}><BusinessAgentPage value={{ lifetime: lifetimeKey, coreId: page.coreId, pageId: page.definition.id,
      current: () => isCurrent() && permitted(page.coreId, page.definition.permissions) }}>
      <Page routeParams={params} />
    </BusinessAgentPage></CorePageHostProvider>;
  else if (scope.data && original) content = <CoreAliasRoute page={original} pages={pages}
    canRedirect={() => scope.isCurrent() && canReadOriginal(original)} />;
  else content = <><PageHeading title={corePageText(page.definition.title, locale)} brandName={options.brandName} />
    {scope.data?.status === "bound" && scope.data.readiness.status === "configuration_required"
      ? <Alert type="warning" title={locale === "en-US" ? "Core configuration is incomplete" : "Core配置尚未完成"}
        description={<ul>{scope.data.readiness.missing.map(item => <li key={item.code}>{item.message}</li>)}</ul>} />
      : <Result status="warning" title={locale === "en-US" ? "This Core is not ready" : "Core尚未就绪"}
        subTitle={scope.data?.status === "bound" && scope.data.readiness.status === "unavailable" ? scope.data.readiness.message
          : locale === "en-US" ? "Ask your tenant administrator to complete Core setup." : "请联系租户管理员完成Core配置。"} />}</>;
  return <>
    {(scope.isPending || scope.error) && <PageHeading title={corePageText(page.definition.title, locale)} brandName={options.brandName} />}
    <QueryState loading={scope.isPending} error={scope.error} onRetry={scope.refetch}>{content}</QueryState>
    {originalOnScopeError && <Button onClick={() => {
      if (!isCurrent() || document.hidden || !canReadOriginal(originalOnScopeError)) return;
      const path = resolveCorePageLocation(pages, { coreId: originalOnScopeError.coreId, pageId: originalOnScopeError.definition.id, params });
      navigate(`${path}${location.search}${location.hash}`);
    }}>{locale === "en-US" ? "Open original records" : "查看原记录"}</Button>}
  </>;
}
