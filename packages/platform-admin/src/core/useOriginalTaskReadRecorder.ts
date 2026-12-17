/** Record a task visit only after a trusted page has read that original task.
 * This stores a scoped locator, never task content or read/execution authority. */
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { coreOriginalReadPage, corePageKey } from '@rental-os/core-contracts';
import { CoreAiTaskWorkspaceReferenceSchema } from '@rental-os/core-contracts/ai';
import { PlatformApplicationContext, type PlatformAgentTaskLocation } from '../application-context';
import { WorkspaceHeaderActiveContext } from '../components/workspace/WorkspaceHeaderContext';
import { agentCapabilityKey, type AgentCapabilityPreset } from '../features/workbench/agent-capabilities';
import { agentRecentTaskKey, rememberAgentRecentTask } from '../features/workbench/agent-task-recent-locators';
import { agentTaskContainerKeyForCore, agentTaskSourceIsInitiatorOnly, canReadAgentTaskSource } from '../features/workbench/agent-task-sources';
import { useAdminRuntime, useAdminSession } from '../runtime';
import { useCoreSession } from './useCoreSession';
import { isCurrentOriginalTaskReadAddress, watchOriginalTaskReadInvalidation } from './useOriginalTaskReadLifetime';

type OriginalTaskVisit = { key: string; lastTaskId?: string; pending?: { taskId: string; signal: AbortSignal } };
type TaskReadOrigin = { kind: 'core'; coreId: string; pageId: string }
  | { kind: 'conversation'; coreId?: string; sourceId: string; capabilityKey?: string };
/** A route entry can remount its reader after browser visibility changes. Keep
 * only the visit marker above that remount; every recorder still reauthorizes. */
export const OriginalTaskReadVisitContext = createContext<{ current?: OriginalTaskVisit } | null>(null);

/** Call with the task ID returned by a successful, still-current original read,
 * not a URL, list selection or notification. The page must have one registered
 * task source (directly or through originalReadPage). Missing/ambiguous sources
 * and unavailable browser storage do not prevent viewing an authorized task. */
export function useOriginalTaskReadRecorder(coreId: string, pageId: string) {
  return useScopedTaskReadRecorder({ kind: 'core', coreId, pageId });
}

const conversationLocator = CoreAiTaskWorkspaceReferenceSchema.shape.conversation.unwrap().shape;

/** Use only after the mounted original conversation reader has confirmed the
 * matching Task. The source is chosen by its host contribution. The URL only
 * identifies the visit; it is never enough to record one. */
export function useAgentConversationTaskReadRecorder(preset: AgentCapabilityPreset | undefined, sourceId: string) {
  const { search } = useLocation();
  const capabilityKey = preset?.configuration && preset.conversationScene ? agentCapabilityKey(preset) : undefined;
  const record = useScopedTaskReadRecorder({ kind: 'conversation', coreId: preset?.coreId, sourceId, capabilityKey });
  return useMemo(() => (original: PlatformAgentTaskLocation, readCurrent: () => boolean): boolean => {
    if (!capabilityKey || !original || typeof readCurrent !== 'function' || !conversationLocator.conversationId.safeParse(original.conversationId).success
      || !conversationLocator.admissionKey.safeParse(original.admissionKey).success) return false;
    const params = new URLSearchParams(search);
    const matches = (name: string, expected: string, optional = false) => {
      const values = params.getAll(name);
      return (optional && values.length === 0) || (values.length === 1 && values[0] === expected);
    };
    const view = params.getAll('view');
    if (params.has('demo') || (view.length > 0 && (view.length !== 1 || !['home', 'new'].includes(view[0])))
      || !matches('capability', capabilityKey) || !matches('conversation', original.conversationId)
      || !matches('admission', original.admissionKey, true) || !matches('task', original.taskId, true)) return false;
    return record(original.taskId, readCurrent);
  }, [capabilityKey, record, search]);
}

function useScopedTaskReadRecorder(origin: TaskReadOrigin) {
  const options = useContext(PlatformApplicationContext), active = useContext(WorkspaceHeaderActiveContext);
  const routeVisit = useContext(OriginalTaskReadVisitContext), fallbackVisit = useRef<{ current?: OriginalTaskVisit }>({});
  const visitScope = routeVisit ?? fallbackVisit.current;
  const runtime = useAdminRuntime(), session = useAdminSession(), cores = useCoreSession(), location = useLocation();
  const { coreId } = origin, pages = options?.pages;
  const page = origin.kind === 'core' ? pages?.get(corePageKey(origin.coreId, origin.pageId)) : undefined;
  const candidates = pages && coreId ? options?.agentTaskSources?.filter(source => {
    if (source.coreId !== coreId) return false;
    const registered = pages.get(corePageKey(source.coreId, source.pageId));
    if (!registered) return false;
    return origin.kind === 'core' ? !!page && (registered === page || coreOriginalReadPage(pages, registered) === page)
      : source.id === origin.sourceId && agentTaskSourceIsInitiatorOnly(source);
  }) ?? [] : [];
  const source = candidates.length === 1 ? candidates[0] : undefined;
  const sourcePage = source && pages?.get(corePageKey(source.coreId, source.pageId));
  const coreScope = source && cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.scope;
  const scopeRead = useMemo(() => ({ key: undefined as string | undefined, revision: 0, snapshot: '' }),
    [coreScope, options, source]);
  const readContainerSnapshot = () => {
    let key: string | undefined;
    try {
      const value = source && agentTaskContainerKeyForCore(coreScope, options?.getCoreContainer?.(source.coreId, source.pageId));
      key = value === null ? undefined : value;
    } catch { key = undefined; }
    // Returning to the same container after a failed sample is a new read
    // lifetime. A queued recent-visit write cannot revive on string equality.
    if (!scopeRead.snapshot || scopeRead.key !== key) {
      scopeRead.key = key;
      scopeRead.snapshot = JSON.stringify([++scopeRead.revision, key]);
    }
    return scopeRead.snapshot;
  };
  const containerSnapshot = useSyncExternalStore(runtime.subscribe, readContainerSnapshot);
  const container = scopeRead.key;
  const admittedRoute = origin.kind === 'core' ? page?.path === location.pathname
    : !!(origin.capabilityKey && options?.agentWorkspace && options.agentWorkspaceChat && !options.agentPage && matchPath('/agent', location.pathname));
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const member = JSON.stringify(session.user);
  const [visibility, setVisibility] = useState(0);
  const pathOwner = origin.kind === 'core' ? origin.pageId : origin.capabilityKey;
  const visitKey = JSON.stringify([epoch, tenantId, subjectId, origin.kind, coreId, pathOwner, source?.id, container, location.key, location.pathname]);
  const owner = JSON.stringify([visitKey, containerSnapshot, member, active, visibility, admittedRoute, location.search, location.hash,
    cores.data?.cores.find(entry => entry.core.id === coreId)]);
  const lifetime = useMemo(() => ({ controller: undefined as AbortController | undefined }),
    [owner, options, page, pages, source, sourcePage]);
  const latest = useRef(lifetime);
  latest.current = lifetime;
  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.controller = controller;
    // A lock wait cannot survive a visibility or verification gap even when
    // the same original route and member return before React commits.
    const changed = () => { controller.abort(); setVisibility(value => value + 1); };
    const unsubscribe = watchOriginalTaskReadInvalidation(runtime, changed);
    return () => { controller.abort(); unsubscribe(); };
  }, [lifetime, runtime]);

  return useMemo(() => (taskId: string, readCurrent?: () => boolean): boolean => {
    const signal = lifetime.controller?.signal;
    if (!signal || !admittedRoute || !options || !pages || !source || !sourcePage || container === undefined || !tenantId || !subjectId
      || !CoreAiTaskWorkspaceReferenceSchema.shape.taskId.safeParse(taskId).success) return false;
    const activeSignal = AbortSignal.any([signal, runtime.currentSessionSignal()]);
    const current = () => {
      if (activeSignal.aborted || lifetime.controller?.signal !== signal || latest.current !== lifetime || !active || document.hidden
        || !isCurrentOriginalTaskReadAddress(location) || epoch !== runtime.currentSessionEpoch()
        || (page && pages.get(page.key) !== page) || options.pages !== pages
        || pages.get(sourcePage.key) !== sourcePage || !options.agentTaskSources?.includes(source)
        || containerSnapshot !== readContainerSnapshot()
        || !cores.isCurrent(source.coreId)
        || !canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) return false;
      const now = runtime.getSession();
      if (!now.sessionVerified || now.tenant?.tenantId !== tenantId || now.user?.id !== subjectId
        || now.user.isSaasAdmin || now.user.mustChangePassword || JSON.stringify(now.user) !== member) return false;
      try { return !readCurrent || readCurrent(); } catch { return false; }
    };
    if (!current()) return false;
    const visit = visitScope.current?.key === visitKey ? visitScope.current : (visitScope.current = { key: visitKey });
    if (visit.pending?.taskId !== taskId) visit.pending = undefined;
    if (visit.lastTaskId === taskId || visit.pending?.signal === signal) return true;
    const pending = { taskId, signal };
    visit.pending = pending;
    const done = (stored: boolean) => {
      if (visit.pending !== pending) return;
      if (stored) visit.lastTaskId = taskId;
      visit.pending = undefined;
    };
    try {
      void rememberAgentRecentTask(window.localStorage, agentRecentTaskKey(tenantId, subjectId, source, container), taskId,
        () => visitScope.current === visit && visit.pending === pending && current(), activeSignal).then(done, () => done(false));
      return true;
    } catch { done(false); return false; }
  }, [lifetime, visitScope]);
}
