/** Optional original task hosts load their reader only when currently admitted.
 * Scope lookup failures retire only that source; retry starts a new read lifetime.
 * Child readers consume the captured container and scopeCurrent guard, never
 * call the host getter directly or reinterpret failure as a tenant-wide scope. */
import { lazy, Suspense, useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router-dom';
import { corePageKey, corePageText, type CoreSessionContext } from '@rental-os/core-contracts';
import { usePlatformApplication, type PlatformAdminApplicationOptions } from '../../application-context';
import { useCoreSession } from '../../core/useCoreSession';
import { useOriginalTaskReadLifetime } from '../../core/useOriginalTaskReadLifetime';
import { useLocale } from '../../app/locale';
import { ActionButton, Alert, Button, Empty } from '../../components/ui';
import { QueryState } from '../../components/QueryState';
import { agentTaskContainerKeyForCore, canReadAgentTaskSource, hasUnconfirmedAgentTaskSourceAdmission, isAgentTaskAccessDenied,
  type PlatformAgentTaskSource } from './agent-task-sources';
import { agentTaskSourcesForView, type AgentTaskCollectionView, type AgentTaskSourceBinding } from './agent-task-collection-scope';
import { agentTaskCollectionLocationScope, useAgentTaskCollectionLocation, useAgentTaskCollectionViewLink,
  type AgentTaskCollectionLocation } from './agent-task-collection-location';
import { supportsAgentTaskAttention } from './agent-task-attention-source';
import { useAdminRuntime, useAdminSession } from '../../runtime';
import { WorkspaceHeaderActiveContext } from '../../components/workspace/WorkspaceHeaderContext';
const Tasks = lazy(() => import('./AgentTasks').then(module => ({ default: module.AgentTasks })));
const Attention = lazy(() => import('./AgentTaskAttention').then(module => ({ default: module.AgentTaskAttention })));
const Recent = lazy(() => import('./AgentTaskRecent').then(module => ({ default: module.AgentTaskRecent })));
const Deliveries = lazy(() => import('./AgentTaskDeliveries').then(module => ({ default: module.AgentTaskDeliveries })));
export function AgentTaskCollection(props: { view?: AgentTaskCollectionView; chosen?: string; summary?: boolean }) {
  const options = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale();
  const runtime = useAdminRuntime(), session = useAdminSession(), client = useQueryClient(), location = useLocation(), active = useContext(WorkspaceHeaderActiveContext);
  const lifetime = useOriginalTaskReadLifetime(runtime);
  const chosen = props.chosen ?? '*', view = props.view ?? (props.summary ? 'home' : 'tasks');
  const home = view === 'home', mine = home || view === 'tasks';
  const requested = agentTaskSourcesForView(options.agentTaskSources ?? [], view)
    .filter(source => chosen === '*' || source.coreId === chosen);
  const pages = options.pages ?? new Map();
  const canReadSource = (source: PlatformAgentTaskSource) => canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage);
  const sources = requested.filter(canReadSource);
  const unknown = hasUnconfirmedAgentTaskSourceAdmission(requested, pages, cores.data, cores.isCurrent);
  const english = locale === 'en-US';
  const empty = requested.length ? (english ? 'No original task source is available to this member in this scope' : '当前成员在此范围内没有可读取的原任务来源')
    : view === 'attention' ? (english ? 'Original work items are not connected in this scope' : '当前范围尚未接入原待处理事项')
      : mine ? (english ? 'No source for My tasks is connected in this scope' : '当前范围尚未接入我的任务来源')
        : (english ? 'Agent tasks are not connected for this business scope' : '当前业务尚未接通 Agent 任务');
  // A real workspace change advances the host's session epoch. The directory's
  // individual Core grants must not reset filters or unrelated source readers.
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const temporaryDirectoryFailure = () => {
    // Read the original directory cache at the callback, not this render's
    // error flag. Its failure can reach a child before React withdraws it.
    const state = client.getQueryState<CoreSessionContext>(['platform-core-session', epoch, tenantId, subjectId]);
    return (!state || state.status !== 'success' || !!state.error) && !isAgentTaskAccessDenied(state?.error);
  };
  const list = agentTaskCollectionLocationScope(view, location, epoch, session, { coreId: chosen, pages: options.pages });
  const member = JSON.stringify(session.user);
  const { readerKey, presentation, readCurrent } = useAgentTaskCollectionLocation(list, chosen, () => {
    const now = runtime.getSession();
    return active && lifetime.current() && runtime.currentSessionEpoch() === epoch && now.tenant?.tenantId === tenantId
      && now.user?.id === subjectId && !now.user?.isSaasAdmin && !now.user?.mustChangePassword && JSON.stringify(now.user) === member;
  });
  const owner = JSON.stringify([epoch, tenantId, session.user, readerKey, view, chosen, lifetime.revision]);
  if (!active || !lifetime.visible || !lifetime.current() || !session.sessionVerified || !session.tenant?.tenantId || !session.user?.id
    || session.user.isSaasAdmin || session.user.mustChangePassword) return null;
  const directoryReady = !!cores.data && !cores.error && !cores.isPending;
  return <>
    {(!directoryReady || unknown || !sources.length) && <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>
      {unknown && <Alert type="warning" title={english ? 'Access to some original task sources could not be confirmed.' : '部分原任务来源的读取权限暂无法确认。'}
        action={<ActionButton variant="secondary" label={english ? 'Retry' : '重试'} disabled={cores.isFetching}
          onAction={() => cores.refetch({ throwOnError: true })} />} />}
      {directoryReady && !sources.length && !unknown && <Empty description={empty} />}
    </QueryState>}
    {/* A directory failure or temporary loss of the last source removes its
        readers, but must not discard an already latched scope failure. */}
    <Suspense fallback={<p className="agent-source-empty" role="status">{locale === 'en-US' ? 'Reading task entry…' : '正在读取任务入口…'}</p>}>
      <CollectionReaders key={owner} scopeKey={owner} view={view} chosen={chosen} knownSources={directoryReady ? requested : []}
        sources={directoryReady ? sources : []} directory={cores.data} directoryReady={directoryReady}
        temporaryDirectoryFailure={temporaryDirectoryFailure}
        current={readCurrent} canReadSource={canReadSource} subscribeDirectory={cores.subscribeDirectory} presentation={presentation} />
    </Suspense>
  </>;
}

type SourceBinding = AgentTaskSourceBinding & { grant: string | undefined;
  getter: PlatformAdminApplicationOptions['getCoreContainer'] };
const sourceKey = (source: PlatformAgentTaskSource) => corePageKey(source.coreId, source.id);

function CollectionReaders({ view, scopeKey, chosen, knownSources, sources, directory, directoryReady, temporaryDirectoryFailure,
  current, canReadSource, subscribeDirectory, presentation }: {
  view: AgentTaskCollectionView; scopeKey: string; chosen: string; knownSources: readonly PlatformAgentTaskSource[];
  sources: readonly PlatformAgentTaskSource[]; directory?: CoreSessionContext;
  directoryReady: boolean; temporaryDirectoryFailure(): boolean;
  current(): boolean; canReadSource(source: PlatformAgentTaskSource): boolean; subscribeDirectory(listener: () => void): () => void;
  presentation?: AgentTaskCollectionLocation;
}) {
  const options = usePlatformApplication(), runtime = useAdminRuntime(), { locale } = useLocale();
  const collectionLink = useAgentTaskCollectionViewLink(chosen);
  const english = locale === 'en-US';
  const [, retryScopes] = useState(0);
  const mounted = useRef(false), activeBindings = useRef<ReadonlySet<SourceBinding>>(new Set());
  // Keep a failed source retired across descriptor refreshes. Only explicit
  // retry may start a new scope generation.
  const failedScopes = useRef(new Map<string, number>()), failureRevision = useRef(0);
  const retiredGrants = useRef(new WeakSet<SourceBinding>()), grantRevision = useRef(0);
  const suspendedGrants = useRef(new Map<string, SourceBinding>());
  const seenSources = useRef(new Set<string>()), retiredPages = useRef(new Set<string>());
  const retireGrant = (binding: SourceBinding | undefined, keepPage = false) => {
    if (!binding || retiredGrants.current.has(binding)) return false;
    retiredGrants.current.add(binding);
    const key = sourceKey(binding.source);
    if (keepPage) suspendedGrants.current.set(key, binding);
    else { suspendedGrants.current.delete(key); retiredPages.current.add(key); }
    grantRevision.current++;
    return true;
  };
  const failScope = (source: PlatformAgentTaskSource, binding: SourceBinding | undefined) => {
    const key = sourceKey(source);
    // Retry clears the failure, never the binding that first observed it.
    retireGrant(binding);
    suspendedGrants.current.delete(key);
    if (!failedScopes.current.has(key)) failedScopes.current.set(key, ++failureRevision.current);
    seenSources.current.add(key); retiredPages.current.add(key);
  };
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useLayoutEffect(() => {
    if (retiredPages.current.size) {
      presentation?.discardPages(retiredPages.current);
      retiredPages.current.clear();
    }
  });
  const subscribe = useCallback((listener: () => void) => {
    const stopSession = runtime.subscribe(listener), stopDirectory = subscribeDirectory(listener);
    return () => { stopSession(); stopDirectory(); };
  }, [runtime, subscribeDirectory]);
  const containers = useSyncExternalStore(subscribe, () => {
    const keys = sources.map(source => {
      if (!current() || failedScopes.current.has(sourceKey(source))) return null;
      const bound = [...activeBindings.current].find(binding => binding.source === source);
      if (!canReadSource(source)) { retireGrant(bound, temporaryDirectoryFailure()); return null; }
      try {
        const coreScope = directory?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
        const key = agentTaskContainerKeyForCore(coreScope, options.getCoreContainer?.(source.coreId, source.pageId));
        if (key === null) throw new Error('Core container does not match its registered scope');
        if (bound && (bound.containerKey !== key || bound.getter !== options.getCoreContainer)) retireGrant(bound);
        return key;
      } catch { failScope(source, bound); return null; }
    });
    // A -> B -> A can finish before React commits. Even though the final
    // container key is A again, the old binding and its cursor are retired.
    return JSON.stringify({ keys, revision: grantRevision.current });
  });
  // null is unavailable, distinct from the valid tenant-level empty container.
  // Do not retain a failed source's former scope or query generation.
  const { keys: containerKeys }: { keys: Array<string | null> } = JSON.parse(containers);
  const [previous, setPrevious] = useState<{ counter: number; bindings: SourceBinding[] }>({ counter: 0, bindings: [] });
  if (current()) {
    // A source filtered out by the current directory never enters the scope
    // sampler. Retire its saved page here, including on a returning visit.
    const available = new Set(sources.map(sourceKey));
    for (const source of knownSources) if (!available.has(sourceKey(source))) {
      seenSources.current.add(sourceKey(source));
      suspendedGrants.current.delete(sourceKey(source));
      retiredPages.current.add(sourceKey(source));
    }
    if (directoryReady) {
      const registered = new Set(knownSources.map(sourceKey));
      for (const key of suspendedGrants.current.keys()) if (!registered.has(key)) {
        suspendedGrants.current.delete(key); retiredPages.current.add(key);
      }
    }
    for (const binding of previous.bindings) if (!sources.includes(binding.source))
      retireGrant(binding, !directoryReady && temporaryDirectoryFailure());
  }
  let counter = previous.counter;
  const bindings = sources.flatMap((source, index) => {
    const containerKey = containerKeys[index];
    if (containerKey === null || failedScopes.current.has(sourceKey(source))) return [];
    const old = previous.bindings.find(binding => binding.source === source && !retiredGrants.current.has(binding));
    const grant = JSON.stringify(directory?.cores.find(entry => entry.core.id === source.coreId));
    if (old && old.grant === grant && old.containerKey === containerKey && old.getter === options.getCoreContainer) return [old];
    const getter = options.getCoreContainer;
    const key = sourceKey(source), first = !seenSources.current.has(key);
    const suspended = suspendedGrants.current.get(key);
    const restoreSuspended = suspended?.source === source && suspended.grant === grant
      && suspended.containerKey === containerKey && suspended.getter === getter;
    suspendedGrants.current.delete(key);
    seenSources.current.add(key);
    if (!first && !restoreSuspended) retiredPages.current.add(key);
    const binding: SourceBinding = { source, grant, containerKey, getter, generation: ++counter,
      container: containerKey ? JSON.parse(containerKey) : undefined,
      // A transport failure never makes an old binding current again. Only
      // presentation can resume under the same newly confirmed registration,
      // grant and container; the original reader reauthorizes its cursor.
      restoredPage: first || restoreSuspended ? presentation?.restorePage(key, source.pageId, containerKey) : undefined,
      scopeCurrent() {
        if (!current() || !mounted.current || !activeBindings.current.has(binding) || retiredGrants.current.has(binding)
          || failedScopes.current.has(sourceKey(source))) return false;
        if (!canReadSource(source)) {
          if (retireGrant(binding, temporaryDirectoryFailure())) queueMicrotask(() => { if (mounted.current) retryScopes(value => value + 1); });
          return false;
        }
        try {
          const coreScope = directory?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
          const key = agentTaskContainerKeyForCore(coreScope, getter?.(source.coreId, source.pageId));
          if (key !== null) {
            if (key === containerKey) return true;
            if (retireGrant(binding)) queueMicrotask(() => { if (mounted.current) retryScopes(value => value + 1); });
            return false;
          }
        }
        catch { /* Unavailable is never the legitimate tenant-level empty scope. */ }
        // Mark synchronously so concurrent replies fail closed. Notify after
        // render/event completion; the failed source alone loses its readers.
        failScope(source, binding);
        queueMicrotask(() => { if (mounted.current) retryScopes(value => value + 1); });
        return false;
      } };
    return [binding];
  });
  const changed = bindings.length !== previous.bindings.length || bindings.some((binding, index) => binding !== previous.bindings[index]);
  // A returning source always gets a new generation. A suspended directory
  // read can retain a cursor, but never the old query or its callbacks.
  if (changed) setPrevious({ counter, bindings });
  const readers = changed ? bindings : previous.bindings;
  activeBindings.current = new Set(readers);
  const failures = sources.flatMap(source => {
    const key = sourceKey(source), failure = failedScopes.current.get(key);
    return failure === undefined ? [] : [{ source, key, failure }];
  });
  return <>
    {failures.map(({ source, key, failure }) => <Alert key={key} type="warning"
      title={`${directory?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}`}
      description={english ? 'The business scope for this source could not be read.' : '此任务来源的业务范围暂无法读取。'}
      action={<Button onClick={() => {
        if (!mounted.current || !current() || failedScopes.current.get(key) !== failure || !canReadSource(source)) return;
        failedScopes.current.delete(key); retryScopes(value => value + 1);
      }}>{english ? 'Retry' : '重试'}</Button>} />)}
    {readers.length > 0 && (view === 'attention' ? <Attention scopeKey={scopeKey} readers={readers} presentation={presentation} />
      : view === 'recent' ? <Recent scopeKey={scopeKey} readers={readers} presentation={presentation} />
      : view === 'tasks' ? <Tasks scopeKey={scopeKey} readers={readers} presentation={presentation} /> : <>
    {readers.some(({ source }) => supportsAgentTaskAttention(source)) && <Suspense fallback={null}><section aria-label={english ? 'Needs attention' : '需要你决定'}>
      <div className="agent-section-heading"><h3>{english ? 'Needs attention' : '需要你决定'}</h3>
        <Link {...collectionLink('attention')}>{english ? 'View all' : '查看全部'}</Link></div>
      <Attention scopeKey={`preview:${scopeKey}`} readers={readers} preview />
    </section></Suspense>}
    <section aria-label={english ? 'In progress' : '正在推进'}>
      <div className="agent-section-heading"><h3>{english ? 'In progress' : '正在推进'}</h3>
        <Link {...collectionLink('tasks')}>{english ? 'My tasks' : '我的任务'}</Link></div>
      <Tasks scopeKey={scopeKey} readers={readers} summary />
      <Suspense fallback={null}>
        <Recent scopeKey={scopeKey} readers={readers} preview previewLink={collectionLink('recent')} />
      </Suspense>
    </section>
    <Deliveries scopeKey={scopeKey} readers={readers} />
    </>)}
  </>;
}
