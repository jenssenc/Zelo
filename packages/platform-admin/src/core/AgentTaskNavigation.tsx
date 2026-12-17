/** GUI return checks the current member and container. Registered readers
 * reauthorize the Task and any retained original result before display. */
import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { corePageKey, CorePageDescriptorSchema, CoreScopeReferenceSchema, type CoreRegisteredPage, type CoreScopeReference } from '@rental-os/core-contracts';
import { useAdminRuntime, useAdminSession } from '../runtime';
import { useCoreSession } from './useCoreSession';
import { PlatformApplicationContext } from '../application-context';
import { useAgentCapabilityDirectory } from '../features/workbench/useAgentCapabilities';
import {
  agentTaskContainerKeyForCore,
  canReadAgentTaskSource,
  resolveAgentTaskGuiReturn,
  type PlatformAgentTaskSource,
} from '../features/workbench/agent-task-sources';
import { ActionButton, Tooltip } from '../components/ui';
import { useLocale } from '../app/locale';

export type AgentTaskLocator = { coreId: string; sourceId: string; taskId: string };
type Origin = AgentTaskLocator & { version: 'agent-task-origin-1'; tenantId: string; subjectId: string;
  container: CoreScopeReference['container'] | null };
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
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const sameContainer = (left: Origin['container'], right: Origin['container']) => left?.type === right?.type && left?.id === right?.id;
function readOrigin(state: unknown): Origin | null {
  if (!state || typeof state !== 'object' || !Object.hasOwn(state, 'zeloAgentTask')) return null;
  const value = (state as AgentTaskNavigationState).zeloAgentTask;
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).sort().join(',') !== 'container,coreId,sourceId,subjectId,taskId,tenantId,version'
    || value.version !== 'agent-task-origin-1' || !identifier(value.taskId) || !identifier(value.tenantId) || !identifier(value.subjectId)
    || !CoreScopeReferenceSchema.shape.coreId.safeParse(value.coreId).success || !CorePageDescriptorSchema.shape.id.safeParse(value.sourceId).success
    || value.container !== null && (!value.container || typeof value.container !== 'object' || Array.isArray(value.container)
      || Object.keys(value.container).sort().join(',') !== 'id,type' || !CoreScopeReferenceSchema.shape.container.safeParse(value.container).success)) return null;
  return value;
}

function isLocationUnavailable(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (status !== undefined) return status === 403 || status === 404 || status === 410;
  // The original workspace client throws this error for an invalid or mismatched locator. HTTP 5xx can be retried.
  return error instanceof Error && ['AI_ACCESS_DENIED', 'AI_RESOURCE_UNAVAILABLE'].includes(error.message);
}

/** Optional shared host bridge. A Core can attach the locator after reading its
 * own receipt. Hosts without the original task source keep normal GUI access. */
export function useAgentTaskNavigation(): (locator: AgentTaskLocator) => AgentTaskNavigationState | null {
  return useContext(Context)?.createState ?? noOrigin;
}

/** Preserve an existing valid return locator across registered intra-Core GUI
 * jumps (for example Create Order -> View Order) for the same verified member.
 * Router state never grants authority; AgentTaskReturn still re-authorizes. */
export function usePreservedAgentTaskNavigationState(): (state: unknown) => Record<string, unknown> | undefined {
  return useContext(Context)?.preserveState ?? (() => undefined);
}

export function AgentTaskNavigationProvider({ children, sources, pages, getContainer }: {
  children: ReactNode; sources: readonly PlatformAgentTaskSource[]; pages: ReadonlyMap<string, CoreRegisteredPage<unknown>>;
  getContainer?: (coreId: string, pageId: string) => CoreScopeReference['container'];
}) {
  const runtime = useAdminRuntime(), session = useAdminSession(), cores = useCoreSession(), epoch = runtime.currentSessionEpoch();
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
    return runtime.currentSessionEpoch() === epoch && now.sessionVerified && session.sessionVerified && !now.user?.isSaasAdmin
      && now.tenant?.tenantId === origin.tenantId && now.user?.id === origin.subjectId
      && session.tenant?.tenantId === origin.tenantId && session.user?.id === origin.subjectId;
  };
  const availability: Navigation['availability'] = (origin, source, page) => {
    if (!source || !page || page.path.includes(':') || !sources.includes(source)
      || source.coreId !== origin.coreId || source.id !== origin.sourceId
      || pages.get(corePageKey(source.coreId, source.pageId)) !== page) return 'unavailable';
    if (cores.error) return isLocationUnavailable(cores.error) ? 'unavailable' : 'retry';
    if (!cores.isCurrent(source.coreId)) return 'retry';
    if (!canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) return 'unavailable';
    const resolved = resolveSourceContainer(source);
    if (resolved.state !== 'ready') return resolved.state;
    if (agentTaskContainerKeyForCore(resolved.scope, origin.container ?? undefined) === null) return 'unavailable';
    return sameContainer(origin.container, resolved.container) ? 'ready' : 'unavailable';
  };
  const createState: Navigation['createState'] = locator => {
    const now = runtime.getSession(), source = sources.find(item => item.coreId === locator.coreId && item.id === locator.sourceId);
    const page = source && pages.get(corePageKey(source.coreId, source.pageId));
    if (!source || !page || !now.tenant?.tenantId || !now.user?.id || !identifier(locator.taskId)) return null;
    const resolved = resolveSourceContainer(source);
    if (resolved.state !== 'ready') return null;
    const origin: Origin = { ...locator, version: 'agent-task-origin-1', tenantId: now.tenant.tenantId,
      subjectId: now.user.id, container: resolved.container };
    return readOrigin({ zeloAgentTask: origin }) && !document.hidden && sameMember(origin)
      && availability(origin, source, page) === 'ready' ? { zeloAgentTask: origin } : null;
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
    return listPresentation ? { ...listPresentation, zeloAgentTask: origin } : { zeloAgentTask: origin };
  };
  return <Context.Provider value={{ sources, pages, createState, preserveState, sameMember, canReadPage: cores.canReadPage, availability }}>{children}</Context.Provider>;
}

export function AgentTaskReturn({ workbenchPath = '/work' }: { workbenchPath?: '/agent' | '/work' }) {
  const context = useContext(Context), location = useLocation(), navigate = useNavigate(), runtime = useAdminRuntime();
  const conversationHost = useContext(PlatformApplicationContext) ?? undefined;
  const capabilities = useAgentCapabilityDirectory(), { locale } = useLocale(), epoch = runtime.currentSessionEpoch();
  const origin = readOrigin(location.state);
  const source = origin ? context?.sources.find(item => item.coreId === origin.coreId && item.id === origin.sourceId) : undefined;
  const page = source ? context?.pages.get(corePageKey(source.coreId, source.pageId)) : undefined;
  const owner = JSON.stringify([epoch, location.key, origin]);
  const [failure, setFailure] = useState(false), flight = useRef<AbortController | null>(null), mounted = useRef(false);
  const latest = useRef({ owner, context, workbenchPath }); latest.current = { owner, context, workbenchPath };
  useEffect(() => {
    mounted.current = true; setFailure(false);
    const retract = () => flight.current?.abort();
    const signal = runtime.currentSessionSignal();
    document.addEventListener('visibilitychange', retract); signal.addEventListener('abort', retract);
    return () => { mounted.current = false; retract(); flight.current = null;
      document.removeEventListener('visibilitychange', retract); signal.removeEventListener('abort', retract); };
  }, [owner]);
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
        const onOriginalPage = () => mounted.current && latest.current.owner === owner && !document.hidden
          && runtime.currentSessionEpoch() === epoch && Boolean(latest.current.context?.sameMember(origin));
        const check = () => latest.current.context?.availability(origin, source, page);
        const returnToWorkbench = () => navigate(latest.current.workbenchPath, { state: null });
        if (flight.current || !onOriginalPage()) throw Error('原任务入口已失效');
        const state = check();
        if (state === 'unavailable') { returnToWorkbench(); return; }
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
          return true;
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
            setFailure(true);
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
