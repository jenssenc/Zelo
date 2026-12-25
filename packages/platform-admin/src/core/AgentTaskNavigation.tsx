/** GUI return stays within the verified browser session that opened the business page.
 * Registered readers still reauthorize the Task and its original result. */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useHref, useLocation, useNavigate } from 'react-router-dom';
import { coreOriginalReadPage, corePageKey, CorePageDescriptorSchema, CoreScopeReferenceSchema, resolveCorePageLocation, type CoreRegisteredPage, type CoreScopeReference } from '@rental-os/core-contracts';
import { useCorePageHost } from './CorePage';
import { useAdminRuntime, useAdminSession, type AdminRuntime } from '../runtime';
import { useCoreSession } from './useCoreSession';
import { PlatformApplicationContext } from '../application-context';
import { useAgentCapabilityDirectory } from '../features/workbench/agent-capability-context';
import {
  agentTaskContainerKeyForCore,
  canReadAgentTaskSource,
  isAgentTaskAccessDenied,
  resolveAgentTaskGuiReturn,
  type PlatformAgentTaskSource,
} from '../features/workbench/agent-task-sources';
import { ActionButton, Tooltip } from '../components/ui';
import { useLocale } from '../app/locale';

export type AgentTaskLocator = { coreId: string; sourceId: string; taskId: string };
type Origin = AgentTaskLocator & { version: 'agent-task-origin-2'; tenantId: string; subjectId: string;
  sessionStamp: string; container: CoreScopeReference['container'] | null };
export type AgentTaskNavigationState = { zeloAgentTask: Origin };
type TaskAvailability = 'ready' | 'retry' | 'unavailable';
type Navigation = { sources: readonly PlatformAgentTaskSource[]; pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>;
  createState(locator: AgentTaskLocator): AgentTaskNavigationState | null;
  preserveState(state: unknown): Record<string, unknown> | undefined;
  sameMember(origin: Origin): boolean;
  canReadPage(page: CoreRegisteredPage<unknown>): boolean;
  availability(origin: Origin, source?: PlatformAgentTaskSource, page?: CoreRegisteredPage<unknown>): TaskAvailability };
const Context = createContext<Navigation | null>(null);
const noOrigin = () => null;
// The router retains a local marker, never session credentials. A new runtime
// or session generation cannot adopt old browser history, even for the same user.
const originSessions = new WeakMap<AdminRuntime, { epoch: number; signal: AbortSignal; stamp: string }>();
function originalSessionStamp(runtime: AdminRuntime, epoch: number, signal: AbortSignal, issue = false): string | undefined {
  if (signal.aborted || runtime.currentSessionEpoch() !== epoch || runtime.currentSessionSignal() !== signal) return undefined;
  const current = originSessions.get(runtime);
  if (current?.epoch === epoch && current.signal === signal) return current.stamp;
  if (!issue || !globalThis.crypto?.getRandomValues) return undefined;
  const stamp = Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, '0')).join('');
  originSessions.set(runtime, { epoch, signal, stamp });
  return stamp;
}
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const sameContainer = (left: Origin['container'], right: Origin['container']) => left?.type === right?.type && left?.id === right?.id;
function readOrigin(state: unknown): Origin | null {
  if (!state || typeof state !== 'object' || !Object.hasOwn(state, 'zeloAgentTask')) return null;
  const value = (state as AgentTaskNavigationState).zeloAgentTask;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'container,coreId,sessionStamp,sourceId,subjectId,taskId,tenantId,version'
    || value.version !== 'agent-task-origin-2' || typeof value.sessionStamp !== 'string' || !/^[0-9a-f]{32}$/u.test(value.sessionStamp)
    || !identifier(value.taskId) || !identifier(value.tenantId) || !identifier(value.subjectId)
    || !CoreScopeReferenceSchema.shape.coreId.safeParse(value.coreId).success || !CorePageDescriptorSchema.shape.id.safeParse(value.sourceId).success
    || value.container !== null && (!value.container || typeof value.container !== 'object' || Array.isArray(value.container)
      || Object.keys(value.container).sort().join(',') !== 'id,type' || !CoreScopeReferenceSchema.shape.container.safeParse(value.container).success)) return null;
  return value;
}

function isLocationUnavailable(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status !== undefined) return [401, 403, 404, 410].includes(status);
  // An unavailable reader cannot prove denial. Keep the original retry visible.
  return isAgentTaskAccessDenied(error);
}

/** Optional shared host bridge. A Core can attach the locator after reading its
 * own receipt. Hosts without the original task source keep normal GUI access. */
export function useAgentTaskNavigation(): (locator: AgentTaskLocator) => AgentTaskNavigationState | null {
  return useContext(Context)?.createState ?? noOrigin;
}

/** 只交接当前已登记来源的任务和原操作定位。目标页须向自己的服务重读收据。 */
export function useOriginalTaskRoute(sourceId: string) {
  const host = useCorePageHost(), context = useContext(Context), location = useLocation(), navigate = useNavigate();
  const coreId = host.page.coreId;
  const source = context?.sources.find(item => item.coreId === coreId && item.id === sourceId);
  const cores = useCoreSession();
  const registered = source && host.pages.get(corePageKey(coreId, source.pageId));
  const original = registered && coreOriginalReadPage(host.pages, registered);
  const search = new URLSearchParams(location.search), ids = search.getAll('taskId');
  const taskId = (registered === host.page || original === host.page) && ids.length === 1 && identifier(ids[0]) ? ids[0] : undefined;
  const mayManage = () => registered && original === host.page && registered !== original && taskId
    && !registered.path.includes(':') && cores.canAccess(coreId, registered.definition.permissions);
  const openManagement = mayManage() ? () => {
    if (!mayManage() || !registered || !taskId || document.hidden) throw Error('AI_SCOPE_CHANGED');
    host.navigate(registered.path + '?' + new URLSearchParams({ taskId }));
  } : undefined;
  const origin = readOrigin(location.state);
  const fromTask = source && origin?.coreId === coreId && origin.sourceId === sourceId && context?.preserveState(location.state);
  const operationId = fromTask && location.state?.receiptPage === host.page.definition.id
    && identifier(location.state?.operationId) ? String(location.state.operationId) : undefined;
  const takeoverTaskId = fromTask && location.state?.takeoverPage === host.page.definition.id ? origin?.taskId : undefined;
  const open = (pageId: string, params: Record<string, string>, fields: Record<string, string>) => {
    const page = host.pages.get(corePageKey(coreId, pageId));
    const state = taskId && context?.createState({ coreId, sourceId, taskId });
    if (!state || !page || !host.canAccess(coreId, page.definition.permissions)) return false;
    navigate(resolveCorePageLocation(host.pages, { coreId, pageId, params }), { state: { ...state, ...fields } });
    return true;
  };
  return { taskId, operationId, takeoverTaskId, openManagement, search,
    openReceipt: (pageId: string, params: Record<string, string>, operationId: string) =>
      identifier(operationId) && open(pageId, params, { receiptPage: pageId, operationId }),
    openTakeover: (pageId: string, params: Record<string, string>) => open(pageId, params, { takeoverPage: pageId }),
  };
}

/** Preserve an existing valid return locator across registered intra-Core GUI
 * jumps (for example Create Order -> View Order) within the same verified session.
 * Router state never grants authority; AgentTaskReturn still re-authorizes. */
export function usePreservedAgentTaskNavigationState(): (state: unknown) => Record<string, unknown> | undefined {
  return useContext(Context)?.preserveState ?? (() => undefined);
}

export function AgentTaskNavigationProvider({ children, sources, pages, getContainer }: {
  children: ReactNode; sources: readonly PlatformAgentTaskSource[]; pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>;
  getContainer?: (coreId: string, pageId: string) => CoreScopeReference['container'];
}) {
  const runtime = useAdminRuntime(), session = useAdminSession(), cores = useCoreSession(), epoch = runtime.currentSessionEpoch();
  const sessionSignal = runtime.currentSessionSignal();
  const resolveSourceContainer = (
    source: PlatformAgentTaskSource,
  ): { state: 'ready'; key: string; container: Origin['container']; scope: NonNullable<typeof cores.data>['cores'][number]['core']['scope'] }
    | { state: 'retry' }
    | { state: 'unavailable' } => {
    if (!cores.isCurrent(source.coreId) || !cores.data) return { state: 'retry' };
    const coreEntry = cores.data.cores.find(entry => entry.core.id === source.coreId);
    if (!coreEntry) return { state: 'unavailable' };
    try {
      const raw = getContainer?.(source.coreId, source.pageId);
      const key = agentTaskContainerKeyForCore(coreEntry.core.scope, raw);
      if (key === null) return { state: 'retry' };
      return {
        state: 'ready',
        key,
        container: raw ? { type: raw.type, id: raw.id } : null,
        scope: coreEntry.core.scope,
      };
    } catch {
      return { state: 'retry' };
    }
  };
  const sameMember: Navigation['sameMember'] = origin => {
    const now = runtime.getSession();
    return now.sessionVerified && session.sessionVerified && !now.user?.isSaasAdmin
      && origin.sessionStamp === originalSessionStamp(runtime, epoch, sessionSignal)
      && now.tenant?.tenantId === origin.tenantId && now.user?.id === origin.subjectId
      && session.tenant?.tenantId === origin.tenantId && session.user?.id === origin.subjectId;
  };
  const availability: Navigation['availability'] = (origin, source, page) => {
    if (!sameMember(origin) || !source || !page || page.path.includes(':') || !sources.includes(source)
      || source.coreId !== origin.coreId || source.id !== origin.sourceId
      || pages.get(corePageKey(source.coreId, source.pageId)) !== page) return 'unavailable';
    if (cores.error) return isLocationUnavailable(cores.error) ? 'unavailable' : 'retry';
    if (!cores.isCurrent(source.coreId)) return 'retry';
    if (!canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) return 'unavailable';
    const resolved = resolveSourceContainer(source);
    if (resolved.state !== 'ready') return resolved.state;
    if (agentTaskContainerKeyForCore(resolved.scope, origin.container ?? undefined) === null) return 'unavailable';
    return sameContainer(origin.container, resolved.container) && sameMember(origin) ? 'ready' : 'unavailable';
  };
  const createState: Navigation['createState'] = locator => {
    const now = runtime.getSession(), source = sources.find(item => item.coreId === locator.coreId && item.id === locator.sourceId);
    const page = source && pages.get(corePageKey(source.coreId, source.pageId));
    if (document.hidden || !session.sessionVerified || !now.sessionVerified || now.user?.isSaasAdmin
      || !source || !page || !now.tenant?.tenantId || !now.user?.id || !identifier(locator.taskId)) return null;
    const sessionStamp = originalSessionStamp(runtime, epoch, sessionSignal, true);
    if (!sessionStamp) return null;
    const resolved = resolveSourceContainer(source);
    if (resolved.state !== 'ready') return null;
    const origin: Origin = { ...locator, version: 'agent-task-origin-2', tenantId: now.tenant.tenantId,
      subjectId: now.user.id, container: resolved.container, sessionStamp };
    return readOrigin({ zeloAgentTask: origin }) && availability(origin, source, page) === 'ready'
      ? { zeloAgentTask: origin } : null;
  };
  const preserveState: Navigation['preserveState'] = state => {
    const origin = readOrigin(state);
    if (!origin || document.hidden || !sameMember(origin)) return undefined;
    const source = sources.find(item => item.coreId === origin.coreId && item.id === origin.sourceId);
    const page = source ? pages.get(corePageKey(source.coreId, source.pageId)) : undefined;
    if (availability(origin, source, page) === 'unavailable') return undefined;
    const listPresentation = source && source.taskListReturnState
      ? (() => { try { return source.taskListReturnState(state, origin.taskId); } catch { return undefined; } })()
      : undefined;
    if (!sameMember(origin)) return undefined;
    return listPresentation ? { ...listPresentation, zeloAgentTask: origin } : { zeloAgentTask: origin };
  };
  return <Context.Provider value={{ sources, pages, createState, preserveState, sameMember, canReadPage: cores.canReadPage, availability }}>{children}</Context.Provider>;
}

export function AgentTaskReturn({ workbenchPath = '/work' }: { workbenchPath?: '/agent' | '/work' }) {
  const context = useContext(Context), location = useLocation(), navigate = useNavigate(), runtime = useAdminRuntime();
  const { pathname, search, hash } = location;
  const browserHref = useHref({ pathname, search, hash });
  const conversationHost = useContext(PlatformApplicationContext) ?? undefined;
  const capabilities = useAgentCapabilityDirectory(), { locale } = useLocale(), epoch = runtime.currentSessionEpoch();
  const candidate = readOrigin(location.state);
  const origin = candidate && context?.sameMember(candidate) ? candidate : null;
  const source = origin ? context?.sources.find(item => item.coreId === origin.coreId && item.id === origin.sourceId) : undefined;
  const page = source ? context?.pages.get(corePageKey(source.coreId, source.pageId)) : undefined;
  const owner = JSON.stringify([epoch, location.key, browserHref, origin]);
  const [failure, setFailure] = useState(false), flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const traversal = useRef(0);
  const latest = useRef({ owner, context, workbenchPath }); latest.current = { owner, context, workbenchPath };
  useEffect(() => {
    mounted.current = true; setFailure(false);
    const retract = () => flight.current?.abort();
    const onPop = () => { traversal.current++; retract(); };
    const signal = runtime.currentSessionSignal();
    window.addEventListener('popstate', onPop, true);
    document.addEventListener('visibilitychange', retract); signal.addEventListener('abort', retract);
    return () => { mounted.current = false; retract(); flight.current = null;
      window.removeEventListener('popstate', onPop, true);
      document.removeEventListener('visibilitychange', retract); signal.removeEventListener('abort', retract); };
  }, [owner, runtime]);
  const availabilitySnapshot = useSyncExternalStore(
    runtime.subscribe,
    () => (context && origin ? context.availability(origin, source, page) : 'unavailable'),
  );
  useEffect(() => {
    if (availabilitySnapshot !== 'ready') flight.current?.abort();
  }, [availabilitySnapshot]);
  if (!context || !origin || location.pathname === '/agent' || !context.sameMember(origin)) return null;
  const unavailable = availabilitySnapshot === 'unavailable';
  const en = locale === 'en-US';
  const unavailableHint = en ? 'The original task is unavailable. Return to your workbench.' : '原任务当前不可用，请返回工作台。';
  const retryHint = en ? 'The original task could not be read. Try reading it again.' : '原任务暂时无法读取，请重试。';
  return <Tooltip title={unavailable ? unavailableHint : failure ? retryHint
    : en ? 'Return to the original task using current permissions' : '按当前权限返回原任务'}>
    <ActionButton variant="secondary" label={unavailable ? en ? 'Return to workbench' : '返回工作台' : en ? 'Return to task' : '返回原任务'}
      pendingLabel={en ? 'Checking task' : '正在核对任务'} successLabel={en ? 'Returned' : '已返回'} onAction={async () => {
        const originalTraversal = traversal.current;
        const onOriginalPage = () => {
          // Browser history changes before the old React route leaves the screen.
          const { pathname, search, hash } = window.location;
          return mounted.current && latest.current.owner === owner && !document.hidden
            && traversal.current === originalTraversal && `${pathname}${search}${hash}` === browserHref
            && runtime.currentSessionEpoch() === epoch && Boolean(latest.current.context?.sameMember(origin));
        };
        const check = () => latest.current.context?.availability(origin, source, page);
        const returnToWorkbench = () => {
          if (!onOriginalPage()) throw Error('原任务入口已失效');
          navigate(latest.current.workbenchPath, { state: null });
        };
        if (flight.current || !onOriginalPage()) throw Error('原任务入口已失效');
        const state = check();
        if (state === 'unavailable') { returnToWorkbench(); return; }
        if (!onOriginalPage()) throw Error('原任务入口已失效');
        if (state !== 'ready' || !source || !page) { setFailure(true); throw Error(retryHint); }
        const controller = new AbortController(); flight.current = controller; setFailure(false);
        const signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
        let scopeInterrupted = false;
        const watchAvailability = () => {
          if (check() !== 'ready') {
            scopeInterrupted = true;
            controller.abort();
          }
        };
        const unsubscribeRuntime = runtime.subscribe(watchAvailability);
        const current = () => {
          if (!onOriginalPage() || signal.aborted) return false;
          if (check() !== 'ready') {
            scopeInterrupted = true;
            controller.abort();
            return false;
          }
          return onOriginalPage() && !signal.aborted;
        };
        try {
          if (!current()) throw Error('原任务入口已失效');
          const destination = await resolveAgentTaskGuiReturn(source, origin.taskId, location.state, {
            pages: context.pages, presets: capabilities.data, isCapabilityCurrent: capabilities.isCurrent,
            canReadPage: candidate => latest.current.context?.canReadPage(candidate) === true,
            subjectId: origin.subjectId, signal, current, conversationHost,
          });
          if (!current()) throw Error('原任务入口当前不可用');
          const target = destination();
          if (!current()) throw Error('原任务入口当前不可用');
          navigate(target.path, { state: target.state ?? null });
        } catch (error) {
          if (onOriginalPage() && (!signal.aborted || scopeInterrupted)) {
            if (check() === 'unavailable' || isLocationUnavailable(error)) { returnToWorkbench(); return; }
            if (onOriginalPage()) setFailure(true);
          }
          throw error;
        }
        finally {
          unsubscribeRuntime();
          if (flight.current === controller) flight.current = null;
        }
      }} />
  </Tooltip>;
}
