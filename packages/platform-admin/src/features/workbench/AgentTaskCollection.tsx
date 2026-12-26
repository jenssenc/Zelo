/** Optional original task hosts load their reader only when currently admitted.
 * Scope lookup failures retire only that source; retry starts a new read lifetime.
 * Child readers consume the captured container and scopeCurrent guard, never
 * call the host getter directly or reinterpret failure as a tenant-wide scope. */
import { useAssistantWork } from "./AgentResultWorkspace";
import { lazy, Suspense, useCallback, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { coreOriginalReadPage, corePageKey, corePageText, type CoreSessionContext } from '@rental-os/core-contracts';
import { usePlatformApplication, type PlatformAdminApplicationOptions } from '../../application-context';
import { useCoreSession } from '../../core/useCoreSession';
import { useOriginalTaskReadLifetime } from '../../core/useOriginalTaskReadLifetime';
import { useLocale } from '../../app/locale';
import { ActionButton, Alert, Button, Empty } from '../../components/ui';
import { QueryState } from '../../components/QueryState';
import { agentTaskContainerKeyForCore, canReadAgentTaskSource, type PlatformAgentTaskSource } from './agent-task-sources';
import { agentTaskSourcesForView, type AgentTaskCollectionView, type AgentTaskSourceBinding } from './agent-task-collection-scope';
import { agentTaskCollectionLocationScope, useAgentTaskCollectionLocation, useAgentTaskCollectionViewLink, type AgentTaskCollectionLocation } from './agent-task-collection-location';
import { supportsAgentTaskAttention } from './agent-task-attention-source';
import type { MandateLocator } from '../delegations/mandate-types';
import { useAdminRuntime, useAdminSession } from '../../runtime';
import { WorkspaceHeaderActiveContext } from '../../components/workspace/WorkspaceHeaderContext';
const Tasks = lazy(() => import('./AgentTasks').then(module => ({ default: module.AgentTasks })));
const Mandates = lazy(() => import('../delegations/AgentContinuousMandatesPanel')
  .then(module => ({ default: module.AgentContinuousMandatesPanel })));
const Attention = lazy(() => import('./AgentTaskAttention').then(module => ({ default: module.AgentTaskAttention })));
const Recent = lazy(() => import('./AgentTaskRecent').then(module => ({ default: module.AgentTaskRecent })));
const Deliveries = lazy(() => import('./AgentTaskDeliveries').then(module => ({ default: module.AgentTaskDeliveries })));
export function supportsTaskDelivery(source: PlatformAgentTaskSource) {
  return "readDeliveries" in source && typeof source.readDeliveries === "function";
}

export type MandateAttentionTarget = MandateLocator & { sourceKey: string; containerKey: string };
type MandateNavigation = {
  mandateTarget?: MandateAttentionTarget;
  onOpenMandateUpdates?(target?: MandateAttentionTarget): void;
};

export function AgentTaskCollection(props: MandateNavigation & {
  view?: AgentTaskCollectionView; chosen?: string; summary?: boolean; section?: 'deliveries' | 'mandates'; inbox?: boolean;
}) {
  const options = usePlatformApplication(), cores = useCoreSession(), { locale } = useLocale();
  const runtime = useAdminRuntime(), session = useAdminSession(), location = useLocation(), active = useContext(WorkspaceHeaderActiveContext);
  const lifetime = useOriginalTaskReadLifetime(runtime);
  const chosen = props.chosen ?? '*', view = props.view ?? (props.summary ? 'home' : 'tasks');
  const home = view === 'home', mine = home || view === 'tasks';
  const {role} = useAssistantWork();
  const candidates = agentTaskSourcesForView(options.agentTaskSources ?? [], view)
    .filter(source => !role || role.skills.some(skill => skill.configuration && skill.coreId === source.coreId))
    .filter(source => chosen === '*' || source.coreId === chosen);
  const requested = candidates
    .filter(source => props.section === 'mandates' ? Boolean(source.mandates) : props.section === 'deliveries'
      ? supportsTaskDelivery(source) : view !== 'attention' || supportsAgentTaskAttention(source));
  const pages = options.pages ?? new Map();
  const canReadSource = (source: PlatformAgentTaskSource) => canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage);
  const sources = requested.filter(canReadSource);
  const partial = props.section !== 'mandates' && sources.length > 0
    && candidates.some(source => !requested.includes(source) && canReadSource(source));
  const requestedCores = new Set(candidates.map(source => source.coreId));
  const unknown = cores.data?.cores.some(entry => requestedCores.has(entry.core.id) && entry.admission.state === 'unknown') === true;
  const english = locale === 'en-US';
  // A real workspace change advances the host's session epoch. The directory's
  // individual Core grants must not reset filters or unrelated source readers.
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const list = agentTaskCollectionLocationScope(props.section ?? view, location, epoch, session, props.inbox);
  const member = JSON.stringify(session.user);
  // A different role or skill revision cannot reuse the previous query's
  // cursors. Catalogue order alone must not reset a continuing visit.
  const roleScope = role && JSON.stringify([role.id, role.skills.map(item =>
    JSON.stringify([item.coreId, item.id, item.configuration, item.conversationScene])).sort()]);
  const { readerKey, presentation, readCurrent } = useAgentTaskCollectionLocation(list, chosen, () => {
    const now = runtime.getSession();
    return active && lifetime.current() && runtime.currentSessionEpoch() === epoch && now.tenant?.tenantId === tenantId
      && now.user?.id === subjectId && !now.user?.isSaasAdmin && !now.user?.mustChangePassword && JSON.stringify(now.user) === member;
  }, roleScope);
  const owner = JSON.stringify([epoch, tenantId, session.user, readerKey, view, chosen, props.section, roleScope, lifetime.revision]);
  if (!active || !lifetime.visible || !lifetime.current() || !session.sessionVerified || !session.tenant?.tenantId || !session.user?.id
    || session.user.isSaasAdmin || session.user.mustChangePassword) return null;
  return <QueryState loading={cores.isPending} error={cores.error} onRetry={cores.refetch}>
    {unknown && <Alert type="warning" title={english ? 'Access to some original task sources could not be confirmed.' : '部分原任务来源的读取权限暂无法确认。'}
      action={<ActionButton variant="secondary" label={english ? 'Retry' : '重试'} disabled={cores.isFetching}
        onAction={() => cores.refetch({ throwOnError: true })} />} />}
    {partial && <p role="status" className="agent-subtitle">{props.section === 'deliveries'
      ? english ? 'Some sources only provide task records.' : '部分来源仅提供任务记录，需在原任务中核对成果。'
      : english ? 'Some sources do not provide work items. Check their original tasks.' : '部分来源未接入待处理事项，请到原任务核对。'}</p>}
    {sources.length ? <Suspense fallback={<p className="agent-source-empty" role="status">{locale === 'en-US' ? 'Reading task entry…' : '正在读取任务入口…'}</p>}>
      <CollectionReaders key={owner} section={props.section} chosen={chosen} scopeKey={owner} view={view} sources={sources} directory={cores.data}
        onOpenMandateUpdates={props.onOpenMandateUpdates} mandateTarget={props.mandateTarget}
        current={readCurrent} canReadSource={canReadSource} subscribeDirectory={cores.subscribeDirectory} presentation={presentation} />
    </Suspense> : cores.data && !unknown && <Empty description={requested.length ? (english
      ? 'No original task source is available to this member in this scope' : '当前成员在此范围内没有可读取的原任务来源')
      : mine ? (english ? 'No source for My tasks is connected in this scope' : '当前范围尚未接入我的任务来源')
        : (english ? 'Agent tasks are not connected for this business scope' : '当前业务尚未接通 Agent 任务')} />}
  </QueryState>;
}

type SourceBinding = AgentTaskSourceBinding & { grant: string | undefined;
  getter: PlatformAdminApplicationOptions['getCoreContainer'] };
const sourceKey = (source: PlatformAgentTaskSource) => corePageKey(source.coreId, source.id);

function CollectionReaders({ view, section, chosen, scopeKey, sources, directory, current, canReadSource, subscribeDirectory, presentation,
  onOpenMandateUpdates, mandateTarget }: MandateNavigation & {
  chosen: string;
  section?: 'deliveries' | 'mandates';
  view: AgentTaskCollectionView; scopeKey: string; sources: readonly PlatformAgentTaskSource[]; directory?: CoreSessionContext;
  current(): boolean; canReadSource(source: PlatformAgentTaskSource): boolean; subscribeDirectory(listener: () => void): () => void;
  presentation?: AgentTaskCollectionLocation;
}) {
  const options = usePlatformApplication(), runtime = useAdminRuntime(), { locale } = useLocale();
  const {role} = useAssistantWork();
  const english = locale === 'en-US';
  const viewLink = useAgentTaskCollectionViewLink(chosen);
  const target = (view: 'tasks' | 'attention') => viewLink(view, role?.id);
  const [, retryScopes] = useState(0);
  const mounted = useRef(false), activeBindings = useRef<ReadonlySet<SourceBinding>>(new Set());
  // Keep a failed source retired across descriptor refreshes. Only explicit
  // retry may start a new scope generation.
  const failedScopes = useRef(new Set<string>());
  const seenSources = useRef(new Set<string>()), retiredPages = useRef(new Set<string>());
  const retiredGrants = useRef(new WeakSet<SourceBinding>()), grantRevision = useRef(0);
  const failScope = (source: PlatformAgentTaskSource) => {
    const key = sourceKey(source);
    failedScopes.current.add(key); seenSources.current.add(key); retiredPages.current.add(key);
  };
  const retireGrant = (binding: SourceBinding | undefined) => {
    if (!binding || retiredGrants.current.has(binding)) return false;
    retiredGrants.current.add(binding);
    retiredPages.current.add(sourceKey(binding.source));
    grantRevision.current++;
    return true;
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
  // List and record may be different registered pages. A record URL carries
  // no grant and must never switch the source's business container.
  const readContainer = (source: PlatformAgentTaskSource) => {
    const pages = options.pages, page = pages?.get(corePageKey(source.coreId, source.pageId));
    const scope = directory?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
    if (!page || !pages || !scope) return null;
    const keyFor = (id: string) => agentTaskContainerKeyForCore(scope, options.getCoreContainer?.(source.coreId, id));
    const key = keyFor(source.pageId), original = coreOriginalReadPage(pages, page);
    return original && original !== page && keyFor(original.definition.id) !== key ? null : key;
  };
  const containers = useSyncExternalStore(subscribe, () => {
    const keys = sources.map(source => {
      if (!current() || failedScopes.current.has(sourceKey(source))) return null;
      const bound = [...activeBindings.current].find(binding => binding.source === source);
      if (!canReadSource(source)) { retireGrant(bound); return null; }
      try {
        const key = readContainer(source);
        if (key === null) throw new Error('Core container does not match its registered scope');
        if (!bound || bound.containerKey === key && bound.getter === options.getCoreContainer) return key;
      } catch { /* A transient failed sample also ends the previous lifetime. */ }
      failScope(source);
      return null;
    });
    // A briefly withdrawn grant must change the snapshot even if the same
    // container is back before React commits the intermediate state.
    return JSON.stringify([grantRevision.current, keys]);
  });
  // null is unavailable, distinct from the valid tenant-level empty container.
  // Do not retain a failed source's former scope or query generation.
  const [, containerKeys] = JSON.parse(containers) as [number, Array<string | null>];
  const [previous, setPrevious] = useState<{ counter: number; bindings: SourceBinding[] }>({ counter: 0, bindings: [] });
  let counter = previous.counter;
  const bindings = sources.flatMap((source, index) => {
    const containerKey = containerKeys[index];
    if (containerKey === null || failedScopes.current.has(sourceKey(source))) return [];
    const old = previous.bindings.find(binding => binding.source === source && !retiredGrants.current.has(binding));
    const grant = JSON.stringify(directory?.cores.find(entry => entry.core.id === source.coreId));
    if (old && old.grant === grant && old.containerKey === containerKey && old.getter === options.getCoreContainer) return [old];
    const getter = options.getCoreContainer;
    const key = sourceKey(source), first = !seenSources.current.has(key);
    seenSources.current.add(key);
    if (!first) retiredPages.current.add(key);
    const binding: SourceBinding = { source, grant, containerKey, getter, generation: ++counter,
      container: containerKey ? JSON.parse(containerKey) : undefined,
      restoredPage: first ? presentation?.restorePage(key, source.pageId, containerKey) : undefined,
      scopeCurrent() {
        if (!current() || !mounted.current || !activeBindings.current.has(binding) || retiredGrants.current.has(binding)
          || failedScopes.current.has(sourceKey(source))) return false;
        if (!canReadSource(source)) {
          if (retireGrant(binding)) queueMicrotask(() => { if (mounted.current) retryScopes(value => value + 1); });
          return false;
        }
        try {
          if (readContainer(source) === containerKey) return true;
        }
        catch { /* Unavailable is never the legitimate tenant-level empty scope. */ }
        // Mark synchronously so concurrent replies fail closed. Notify after
        // render/event completion; the failed source alone loses its readers.
        failScope(source);
        queueMicrotask(() => { if (mounted.current) retryScopes(value => value + 1); });
        return false;
      } };
    return [binding];
  });
  const changed = bindings.length !== previous.bindings.length || bindings.some((binding, index) => binding !== previous.bindings[index]);
  // A returning source gets a new generation even if its old grant is restored;
  // the previous page and any query still in memory cannot be reused.
  if (changed) setPrevious({ counter, bindings });
  const readers = changed ? bindings : previous.bindings;
  activeBindings.current = new Set(readers);
  const failures = sources.filter(source => failedScopes.current.has(sourceKey(source)));
  return <>
    {failures.map(source => <Alert key={`${source.coreId}:${source.id}`} type="warning"
      title={`${directory?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}`}
      description={english ? 'The business scope for this source changed or could not be read.' : '此任务来源的业务范围已变化或暂无法读取。'}
      action={<Button onClick={() => { failedScopes.current.delete(sourceKey(source)); retryScopes(value => value + 1); }}>{english ? 'Retry' : '重试'}</Button>} />)}
    {readers.length > 0 && (section === 'deliveries' ? <Deliveries paged scopeKey={scopeKey} readers={readers} presentation={presentation} />
      : view === 'attention' ? <Attention scopeKey={scopeKey} readers={readers} presentation={presentation} />
      : view === 'recent' ? <Recent scopeKey={scopeKey} readers={readers} presentation={presentation} />
      : view === 'tasks' ? <>
        {section !== 'mandates' && <Tasks scopeKey={scopeKey} readers={readers} presentation={presentation} />}
        {section === 'mandates' && readers.map(binding => {
          const source = binding.source.mandates, session = runtime.getSession();
          const tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
          if (!source || !tenantId || !subjectId || !session.sessionVerified) return null;
          const key = sourceKey(binding.source);
          const initial = mandateTarget?.sourceKey === key && mandateTarget.containerKey === binding.containerKey ? mandateTarget : undefined;
          return <Suspense key={binding.generation} fallback={null}>
            <Mandates role={role} source={source} identityKey={scopeKey} subjectId={subjectId} sessionSignal={runtime.currentSessionSignal()}
              initial={initial} onOpenUpdates={onOpenMandateUpdates && (target => onOpenMandateUpdates(target && {
                ...target, sourceKey: key, containerKey: binding.containerKey,
              }))}
              tenantId={tenantId} coreId={binding.source.coreId} container={binding.container} current={binding.scopeCurrent} />
          </Suspense>;
        })}
      </> : <>
    <div className="home-progress">
    {readers.some(({ source }) => supportsAgentTaskAttention(source)) && <section aria-label={english ? 'Needs attention' : '等我决定'}>
      <div className="agent-section-heading"><h2>{english ? 'Needs attention' : '等我决定'}</h2>
        <Link {...target('attention')}>{english ? 'View all' : '查看全部'}</Link></div>
      <Suspense fallback={<p role="status">{english ? 'Checking work items…' : '正在核对原事项…'}</p>}>
        <div className="home-work-card"><Attention scopeKey={`preview:${scopeKey}`} readers={readers} preview /></div>
      </Suspense>
    </section>}
    <section aria-label={english ? 'In progress' : '正在推进'}>
      <div className="agent-section-heading"><h2>{english ? 'In progress' : '正在推进'}</h2>
        <Link {...target('tasks')}>{english ? 'View all' : '查看全部'}</Link></div>
      <div className="home-work-card"><Tasks scopeKey={scopeKey} readers={readers} summary /></div>
    </section>
    </div>
    <Deliveries scopeKey={scopeKey} readers={readers} chosen={chosen} />
    <Suspense fallback={null}>
      <Recent scopeKey={scopeKey} readers={readers} preview chosen={chosen} />
    </Suspense>
    </>)}
  </>;
}
