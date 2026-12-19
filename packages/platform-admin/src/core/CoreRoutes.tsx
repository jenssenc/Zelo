/** 已登记Core路由消费原会话、真实范围与就绪；沿原Router和页头运行，不重建后台外壳。 */
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType, type ReactNode } from "react";
import { matchPath, Route, useLocation, useNavigate, useParams } from "react-router-dom";
import { CoreScopeReferenceSchema, coreOriginalReadPage, corePageKey, corePageText, matchesCoreScope, resolveCorePageLocation,
  type CoreRegisteredPage, type CoreScopeReference } from "@rental-os/core-contracts";
import { useLocale } from "../app/locale";
import { isTransientRefreshError, useAdminRuntime } from "../runtime";
import { PageHeading } from "../components/PageHeading";
import { QueryState } from "../components/QueryState";
import { Alert, Button, Result } from "../components/ui";
import { AGENT_TASK_ATTENTION_PARAM } from "../features/workbench/agent-task-attention-source";
import { usePreservedAgentTaskNavigationState } from "./AgentTaskNavigation";
import { CorePageHostProvider } from "./CorePage";
import { BusinessAgentPage } from "./BusinessAgent";
import { OriginalTaskAttentionRoute } from "./OriginalTaskAttentionRoute";
import { useCoreSession } from "./useCoreSession";
import { useCoreScope } from "./useCoreScope";
import { OriginalTaskReadVisitContext } from "./useOriginalTaskReadRecorder";
import { WorkspaceHeaderActiveContext } from "../components/workspace/WorkspaceHeaderContext";

export interface CoreRouteOptions {
  brandName: string;
  /** 可信宿主保留旧地址；只重定向到同一注册表，再经过原 Core 授权与范围检查。 */
  aliases?: readonly CoreRouteAlias[];
  /** 原宿主按当前Core业务上下文提供；租户范围Core可以省略，不补Rental空间默认值。 */
  containers?: Readonly<Record<string, CoreScopeReference["container"]>>;
  /** 动态业务容器来自当前宿主投影，通过同一 Runtime 订阅通知，优先于固定 containers。 */
  getContainer?: (coreId: string, pageId: string) => CoreScopeReference["container"];
  getPageIcon?: (coreId: string, pageId: string) => ReactNode;
}
export interface CoreRouteAlias { path: string; coreId: string; pageId: string }
export type CoreRouteComponent = ComponentType<{ routeParams?: Readonly<Record<string, string>> }>;
type Pages = ReadonlyMap<string, CoreRegisteredPage<CoreRouteComponent>>;

/** 在原Routes内部展开登记页面，使用Core键固定全局路由ID，避免Data Router合并时与宿主自动ID冲突。
 * 注册表由受控组合创建，身份/容器变化时重新取当前参数。 */
export function createCoreRouteElements(pages: Pages, options: CoreRouteOptions) {
  const routes = [...pages.values()].map(page => <Route key={page.key} id={`core:${page.key}`} path={page.path}
    element={<RegisteredCoreRoute page={page} pages={pages} options={options} />} />);
  for (const alias of options.aliases ?? []) {
    const page = pages.get(corePageKey(alias.coreId, alias.pageId));
    if (!page) throw new Error("旧地址对应的 Core 页面未登记");
    routes.push(<Route key={`alias:${alias.path}`} id={`core-alias:${alias.path}`} path={alias.path}
      element={<CoreAliasRoute page={page} pages={pages} />} />);
  }
  return routes;
}

const readDocumentVisibility = () => !document.hidden;
const unavailableContainerSnapshot = '{"state":"unavailable"}';
function subscribeDocumentVisibility(change: () => void) {
  document.addEventListener("visibilitychange", change);
  return () => document.removeEventListener("visibilitychange", change);
}

/** Reactivating a retained tab starts a new lifetime even if its URL and
 * member are identical. Previously captured callbacks cannot resume. */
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
    // A hide/show pair may be batched with the same final visibility. Close the
    // captured lifetime synchronously and create a new one for every event.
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
      // React Router already decodes captured params. Decoding again would
      // change literal percent sequences (for example an ID containing "%2F").
      const params = Object.fromEntries(Object.entries(match.params).map(([name, value]) => [name, value ?? ""]));
      return resolveCorePageLocation(pages, { coreId: page.coreId, pageId: page.definition.id, params }) === pathname;
    } catch { return false; }
  });
}

function CoreAliasRoute({ page, pages, canRedirect }: { page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; canRedirect?: () => boolean }) {
  const matched = useParams(), location = useLocation(), navigate = useNavigate();
  const { isCurrent } = useCoreRouteLifetime(JSON.stringify([location.key, page.key]));
  // 原 members/:id 等历史入口指向列表，仅传目标真正声明的参数。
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

function RegisteredCoreRoute({ page, pages, options }: { page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; options: CoreRouteOptions }) {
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
      // A getter can fail after the external-store snapshot was sampled by a
      // permission callback. Render the retired state without reviving its page.
      queueMicrotask(() => { if (mounted.current) setContainerGeneration(value => value + 1); });
    }
    return unavailableContainerSnapshot;
  };
  // Getter 可以返回新对象；订阅其稳定值，避免新引用循环，也不捕获创建 Router 时的旧容器。
  const readContainer = (): string => {
    // Only a current, trusted Core directory can give an empty container its
    // tenant-scope meaning. Loading/stale directories must not sample the host.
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
  // Details release their entire reader on hide/show. The current route entry
  // retains only its visit marker; it never preserves the old read authority.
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
  // A successful directory without this Core is a real denial. A failed
  // directory/scope read cannot establish denial or keep the previous UI alive.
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
        page={page} pages={pages} options={options} container={container} context={session.data} canAccess={session.canAccess}
        pageCurrent={pageCurrent} canReadOriginal={canReadOriginal} original={readPermitted ? original : undefined} />
      : <><PageHeading title={corePageText(page.definition.title, locale)} brandName={options.brandName} />
        <Result status={admission?.state === "stopped" || admission?.state === "unknown" ? "warning" : "403"}
          title={unavailableTitle} subTitle={unavailableDescription} /></>}
  </OriginalTaskReadVisitContext.Provider>;
}

/** 只挂载受信任的纯读取组件，不伪造ready/binding；原读口继续核实际空间、字段和对象授权。
 * 该宿主回调不授予其他页或附加动作权限，普通业务路由仍走ScopedCoreRoute。 */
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
  }}>{attention ? <OriginalTaskAttentionRoute search={location.search} routeCurrent={mayRead} /> : <Page routeParams={params} />}</CorePageHostProvider>;
}

function ScopedCoreRoute({ page, pages, options, container, context, canAccess, pageCurrent, canReadOriginal, original }: {
  page: CoreRegisteredPage<CoreRouteComponent>; pages: Pages; options: CoreRouteOptions;
  container: CoreScopeReference["container"];
  context: NonNullable<ReturnType<typeof useCoreSession>["data"]>; canAccess: ReturnType<typeof useCoreSession>["canAccess"];
  pageCurrent: () => boolean;
  canReadOriginal: (target: CoreRegisteredPage<CoreRouteComponent>) => boolean;
  original?: CoreRegisteredPage<CoreRouteComponent>;
}) {
  const { currentSessionEpoch } = useAdminRuntime();
  const scope = useCoreScope(page.coreId, container);
  const navigate = useNavigate(), matched = useParams(), location = useLocation(), { locale } = useLocale();
  const preserveTaskState = usePreservedAgentTaskNavigationState();
  const params = Object.fromEntries([...page.path.matchAll(/:([a-z][a-zA-Z0-9]*)/g)]
    .map(match => [match[1], matched[match[1]]])) as Record<string, string>;
  // 只把原Router当前已匹配的登记参数交给Core；缺参数在渲染业务前明确拒绝。
  resolveCorePageLocation(pages, { coreId: page.coreId, pageId: page.definition.id, params });
  const granted = context.cores.find(entry => entry.core.id === page.coreId)!;
  const binding = scope.data?.status === "bound" ? scope.data.binding : undefined;
  const lifetimeKey = JSON.stringify([currentSessionEpoch(), context.tenantId, context.subjectId, page.coreId,
    granted.grant.revision, granted.assignment.revision, granted.admission, granted.permissions, params, binding?.bindingId, binding?.revision]);
  const { isCurrent } = useCoreRouteLifetime(JSON.stringify([lifetimeKey, location.key]));
  const Page = page.definition.component;
  const configuration = page.definition.purpose === "configuration";
  const permitted = (coreId: string, permissions: CoreRegisteredPage<unknown>["definition"]["permissions"]) => {
    try { return pageCurrent() && canAccess(coreId, permissions)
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
