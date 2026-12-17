/** Browser history retains presentation only. Each visit creates fresh readers;
 * original ACLs and the source's own cursor checks still apply before display. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { useLocation, useNavigate, useNavigationType, type Location, type NavigateFunction } from 'react-router-dom';
import { CoreIdSchema, CorePageDescriptorSchema, type CoreRegisteredPage } from '@rental-os/core-contracts';
import { isAiTaskMetadataQuery, type AiTaskMetadataQueryDraft, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import { useAdminRuntime, useAdminSession, type AdminSessionSnapshot } from '../../runtime';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskSourceReadFailure, type PlatformAgentTaskSource } from './agent-task-sources';

type Filters = Pick<AiTaskMetadataQueryDraft, 'query' | 'sceneCode' | 'status' | 'createdFrom' | 'createdBefore'>;
type Settings = { source: string; filter: Filters };
export type AgentTaskPageAnchor = { cursor?: string; until: number };
export const firstAgentTaskPage: AgentTaskPageAnchor = { until: Infinity };
export type AgentTaskPagePosition = { cursors: AgentTaskPageAnchor[]; restarted: boolean };

function rejectedAgentTaskCursor(source: PlatformAgentTaskSource, error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const fault = error as { code?: unknown; message?: unknown; response?: { status?: unknown; data?: { code?: unknown } } };
  const status = fault.response?.status, code = fault.response?.data?.code ?? fault.code ?? fault.message;
  return (status === undefined || status === 400 || status === 409)
    && (code === 'AI_INVALID_INPUT' || code === 'AI_REVISION_CONFLICT') && agentTaskSourceReadFailure(source, error) === 'failed';
}

/** Retire just the source and page that received the refusal, before an
 * observer can retry that continuation. A new page still reads its own ACL. */
export async function readAgentTaskCollectionPage<T>(source: PlatformAgentTaskSource, anchor: AgentTaskPageAnchor,
  current: () => boolean, restart: () => void, read: (pageCurrent: () => boolean) => Promise<T>): Promise<T> {
  const pageCurrent = () => current() && anchor.until > performance.now();
  const check = () => {
    if (!current()) throw Error('AI_SCOPE_CHANGED');
    if (anchor.until > performance.now()) return;
    restart();
    throw Error('AI_REVISION_CONFLICT');
  };
  check();
  let value: T;
  try { value = await read(pageCurrent); }
  catch (error) {
    if (anchor.cursor && current() && rejectedAgentTaskCursor(source, error)) restart();
    throw error;
  }
  check();
  return value;
}

type SavedAnchor = { cursor: string; until: number };
type SavedPage = { source: string; pageId: string; container: string; anchors: SavedAnchor[] };
type Retained = { scope: string; stamp: string; timeOrigin: number; settings: Settings; pages: SavedPage[] };
type Visit = { scope: string | undefined; url: string; locationKey: string; readerKey: string };
const field = 'zeloAgentTaskCollection';
const chosenField = 'zeloAgentTaskCollectionCore';
const taskViewsField = 'zeloAgentTaskCollectionViews';
export const originalTaskAttentionInboxView = 'agent-task-attention';
const emptySettings: Settings = { source: '*', filter: {} };
const maxDepth = 12, maxSources = 32, maxAnchors = 64;
const maxCoreVisits = 32;
const filterKeys = new Set(['query', 'sceneCode', 'status', 'createdFrom', 'createdBefore']);
function isSource(source: unknown): source is string {
  if (typeof source !== 'string' || source.length > 145) return false;
  const [core, id, extra] = source.split(':', 3);
  return extra === undefined && CoreIdSchema.safeParse(core).success && CorePageDescriptorSchema.shape.id.safeParse(id).success;
}

function object(value: unknown) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

const routeUrl = (location: Pick<Location, 'pathname' | 'search' | 'hash'>) => location.pathname + location.search + location.hash;

function replaceListState(navigate: NavigateFunction, { pathname, search, hash }: Location, state: object, flushSync = false) {
  try {
    void Promise.resolve(navigate({ pathname, search, hash }, { replace: true, flushSync, preventScrollReset: true, state }))
      .catch(() => { /* Presentation still works locally if history cannot be updated. */ });
  } catch { /* History storage is not an original read dependency. */ }
}

function subjectKey(session: AdminSessionSnapshot, epoch: number) {
  const { tenant, user } = session;
  if (session.sessionVerified && tenant?.tenantId && user?.id && !user.isSaasAdmin && !user.mustChangePassword)
    return [epoch, tenant.tenantId, user.id] as const;
}

export function agentTaskCollectionLocationScope(view: string, location: Pick<Location, 'pathname' | 'search'>,
  epoch: number, session: AdminSessionSnapshot, inbox?: { coreId: string; pages?: ReadonlyMap<string, CoreRegisteredPage<unknown>> }) {
  const values = new URLSearchParams(location.search).getAll('view'), subject = subjectKey(session, epoch);
  if (!subject || values.length !== 1) return;
  if (location.pathname === '/agent') {
    if (['tasks', 'attention', 'recent'].includes(view) && values[0] === view) return [...subject, view] as const;
    return;
  }
  if (view !== 'attention' || values[0] !== originalTaskAttentionInboxView || !inbox?.pages) return;
  // An inbox entry owns its own presentation, separate from /agent and any
  // other Core's inbox. Only the registered static notifications page can use it.
  for (const page of inbox.pages.values()) {
    if (page.coreId === inbox.coreId && page.path === location.pathname && !page.path.includes(':')
      && page.definition.workEntry?.kind === 'notifications') return [...subject, 'inbox-attention', page.key, page.path] as const;
  }
}

type AgentTaskCollectionTarget = 'tasks' | 'attention' | 'recent';
type TaskView = 'tasks' | 'recent';
type TaskViewState = { view: TaskView; chosen: string; collection?: Retained };
type TaskViewJournal = { subject: string; timeOrigin: number; views: TaskViewState[] };
export type AgentTaskCollectionViewLink = { to: string; state?: object };
const validCoreSelection = (value: unknown): value is string => value === '*' || typeof value === 'string' && CoreIdSchema.safeParse(value).success;
const taskView = (value: unknown): value is TaskView => value === 'tasks' || value === 'recent';

function readTaskViewJournal(state: unknown, subject: NonNullable<ReturnType<typeof subjectKey>>): TaskViewState[] {
  const saved = object(object(state)?.[taskViewsField]);
  if (!saved || saved.subject !== JSON.stringify(subject) || saved.timeOrigin !== performance.timeOrigin
    || !Array.isArray(saved.views) || saved.views.length > 2) return [];
  const views: TaskViewState[] = [];
  for (const value of saved.views) {
    const entry = object(value);
    if (!entry || !taskView(entry.view) || !validCoreSelection(entry.chosen) || views.some(prior => prior.view === entry.view)) return [];
    const scope = JSON.stringify([...subject, entry.view, entry.chosen]);
    const collection = readRetained({ [field]: entry.collection }, scope);
    if (entry.collection !== undefined && !collection) return [];
    views.push({ view: entry.view, chosen: entry.chosen, ...(collection && { collection }) });
  }
  return views;
}

function coreSelectionScope(view: string, location: Pick<Location, 'pathname' | 'search'>, epoch: number, session: AdminSessionSnapshot) {
  if (location.pathname === '/agent' && view === 'home' && (location.search === '' || location.search === '?view=home')) {
    const subject = subjectKey(session, epoch);
    return subject && JSON.stringify([...subject, 'home']);
  }
  const list = agentTaskCollectionLocationScope(view, location, epoch, session);
  return list && JSON.stringify(list);
}

/** Task views carry their separate presentation within browser history. No
 * task body or grant is retained; every destination creates new readers. */
export function useAgentTaskCollectionViewLink(chosen: string) {
  const runtime = useAdminRuntime(), session = useAdminSession(), location = useLocation();
  const epoch = runtime.currentSessionEpoch();
  return (view: AgentTaskCollectionTarget): AgentTaskCollectionViewLink => {
    const pathname = '/agent', search = `?view=${view}`;
    const scope = coreSelectionScope(view, { pathname, search }, epoch, session);
    if (!scope || !validCoreSelection(chosen)) return { to: pathname + search };
    const values = new URLSearchParams(location.search).getAll('view'), previous = values.length === 1 ? values[0] : undefined;
    const subject = subjectKey(session, epoch);
    const currentSubject = subjectKey(runtime.getSession(), runtime.currentSessionEpoch());
    if (!subject || JSON.stringify(subject) !== JSON.stringify(currentSubject) || routeUrl(location) !== routeUrl(window.location)
      || location.pathname !== '/agent' || !taskView(previous) || !taskView(view))
      return { to: pathname + search, state: { [chosenField]: { scope, value: chosen, timeOrigin: performance.timeOrigin } } };
    const views = readTaskViewJournal(location.state, subject);
    const collection = readRetained(location.state, JSON.stringify([...subject, previous, chosen]));
    const retained: TaskViewState = { view: previous, chosen, ...(collection && { collection }) };
    const journal: TaskViewJournal = { subject: JSON.stringify(subject), timeOrigin: performance.timeOrigin,
      views: [...views.filter(entry => entry.view !== previous), retained] };
    const target = journal.views.find(entry => entry.view === view), targetCore = target?.chosen ?? chosen;
    return { to: pathname + search, state: { [taskViewsField]: journal, [field]: target?.collection,
      [chosenField]: { scope, value: targetCore, timeOrigin: performance.timeOrigin } } };
  };
}

/** Persist the explicit Core on each home/list entry. Older in-app links may
 * lack state; remember their committed visits without rewriting history. */
export function useAgentTaskCollectionCoreSelection(view: string) {
  const location = useLocation(), navigate = useNavigate(), runtime = useAdminRuntime(), session = useAdminSession();
  const navigationType = useNavigationType();
  const epoch = runtime.currentSessionEpoch(), subject = JSON.stringify(subjectKey(session, epoch));
  const [local, setLocal] = useState<{ subject: string | undefined; value: string; locationKey?: string }>({ subject, value: '*' });
  const visits = useRef({ subject, latest: '*', choices: new Map<string, string>() });
  if (visits.current.subject !== subject) visits.current = { subject, latest: '*', choices: new Map() };
  const scope = coreSelectionScope(view, location, epoch, session), visit = scope && JSON.stringify([scope, location.key]);
  const saved = object(object(location.state)?.[chosenField]), value = saved?.value;
  const remembered = scope && saved?.scope === scope && saved.timeOrigin === performance.timeOrigin && validCoreSelection(value) ? value : undefined;
  const localCurrent = local.subject === subject;
  const selected = localCurrent && local.locationKey === location.key ? local.value : remembered ?? (visit ? visits.current.choices.get(visit) : undefined)
    ?? (!scope || navigationType !== 'POP' ? visits.current.latest : '*');
  useLayoutEffect(() => {
    if (!subject || visits.current.subject !== subject) return;
    // After Back, a state-less shortcut should inherit what is visible now,
    // not the last Core the member picked on a different history entry.
    visits.current.latest = selected;
    if (!visit) return;
    const choices = visits.current.choices;
    choices.delete(visit); choices.set(visit, selected);
    if (choices.size > maxCoreVisits) {
      const oldest = choices.keys().next().value;
      if (oldest !== undefined) choices.delete(oldest);
    }
  }, [visit, subject, selected]);
  const choose = (next: string) => {
    if (next === selected || !validCoreSelection(next) || !subjectKey(session, epoch)
      || subject !== JSON.stringify(subjectKey(runtime.getSession(), runtime.currentSessionEpoch()))
      || routeUrl(location) !== routeUrl(window.location)) return;
    setLocal({ subject, value: next, locationKey: location.key });
    // The chooser is a user event. Commit its new scope before an expiry or
    // source-change callback from the previous scope can write this entry.
    if (scope) replaceListState(navigate, location,
      { ...object(location.state), [chosenField]: { scope, value: next, timeOrigin: performance.timeOrigin }, [field]: undefined }, true);
  };
  return [selected, choose] as const;
}

function readSettings(value: unknown): Settings | undefined {
  const state = object(value), filter = state?.filter, source = state?.source;
  if ((source === '*' || isSource(source)) && isAiTaskMetadataQuery(filter) && Object.keys(filter).every(key => filterKeys.has(key))
    && Boolean(filter.createdFrom) === Boolean(filter.createdBefore)) {
    const { query, sceneCode, status, createdFrom, createdBefore } = filter;
    return { source, filter: { ...(query ? { query } : {}), ...(sceneCode ? { sceneCode } : {}), ...(status ? { status } : {}),
      ...(createdFrom && createdBefore ? { createdFrom, createdBefore } : {}) } };
  }
}

function readAnchors(value: unknown) {
  if (!Array.isArray(value) || !value.length || value.length > maxDepth) return;
  const seen = new Set<string>(), anchors: SavedAnchor[] = [];
  for (const item of value) {
    const anchor = object(item), cursor = anchor?.cursor, until = anchor?.until;
    if (typeof cursor !== 'string' || !cursor || cursor.length > 512 || seen.has(cursor) || typeof until !== 'number'
      || !Number.isFinite(until) || until < 0) return;
    seen.add(cursor); anchors.push({ cursor, until });
  }
  return anchors;
}

function readRetained(value: unknown, scope: string | undefined): Retained | undefined {
  const state = object(object(value)?.[field]);
  // Session epochs are process-local. A new document cannot infer that a
  // coincidentally equal epoch is the same member's original business scope.
  if (!scope || !state || state.scope !== scope || state.timeOrigin !== performance.timeOrigin
    || typeof state.stamp !== 'string' || state.stamp.length > 96) return;
  const settings = readSettings(state.settings);
  if (!settings) return;
  const pages: SavedPage[] = [];
  let count = 0;
  if (Array.isArray(state.pages) && state.pages.length <= maxSources) for (const value of state.pages) {
    const page = object(value), source = page?.source, pageId = page?.pageId, container = page?.container, anchors = readAnchors(page?.anchors);
    if (isSource(source) && typeof pageId === 'string' && CorePageDescriptorSchema.shape.id.safeParse(pageId).success
      && typeof container === 'string' && container.length <= 512 && anchors && !pages.some(item => item.source === source)
      && count + anchors.length <= maxAnchors) { pages.push({ source, pageId, container, anchors }); count += anchors.length; }
  }
  return { scope, stamp: state.stamp, timeOrigin: performance.timeOrigin, settings, pages };
}

export type AgentTaskCollectionLocation = {
  settings: Settings;
  restorePage(source: string, pageId: string, container: string): AgentTaskPagePosition | undefined;
  saveFilters(settings: Settings): void;
  savePage(source: string, pageId: string, container: string, cursors: readonly AgentTaskPageAnchor[]): void;
  discardPages(sources: ReadonlySet<string>): void;
};

/** A filter/page replace updates this history entry without restarting other
 * sources. A real Router visit always gets a new read key, including Back. */
export function useAgentTaskCollectionLocation(list: ReturnType<typeof agentTaskCollectionLocationScope>, chosen: string, current: () => boolean) {
  const location = useLocation(), navigate = useNavigate(), navigationType = useNavigationType();
  const scope = list && JSON.stringify([...list, chosen]);
  const instance = useId(), sequence = useRef(0), pending = useRef<{ visit: Visit; stored: Retained } | undefined>(undefined);
  const retained = readRetained(location.state, scope), url = routeUrl(location);
  const visit = useRef<Visit>({ scope, url, locationKey: location.key, readerKey: location.key });
  if (visit.current.locationKey !== location.key || visit.current.scope !== scope || visit.current.url !== url) {
    const previous = visit.current, issued = pending.current;
    const accepted = navigationType === 'REPLACE' && issued?.visit === previous && retained?.stamp === issued.stored.stamp
      && previous.url === url && previous.scope === scope;
    visit.current = { scope, url, locationKey: location.key, readerKey: accepted ? previous.readerKey : location.key };
    pending.current = undefined;
  }
  const owner = visit.current;
  const presentationEntry = useRef({ visit: owner, location, navigate, retained });
  presentationEntry.current = { visit: owner, location, navigate, retained };
  const isCurrentHistoryEntry = (live: Visit) => {
    // Browser Router commits the history entry before React publishes the
    // new Location. Equal addresses are not enough during that gap.
    const browser = object(window.history.state);
    if ((browser?.key || 'default') === live.locationKey) return true;
    const issued = pending.current;
    if (issued?.visit !== live) return false;
    const saved = object(object(browser?.usr)?.[field]);
    return saved?.stamp === issued.stored.stamp && saved.scope === issued.stored.scope && saved.timeOrigin === issued.stored.timeOrigin;
  };
  const readCurrent = () => {
    const live = visit.current;
    // Only this hook's pending presentation update can keep the same reader
    // while the browser and Router identify different history entries.
    return live.readerKey === owner.readerKey && live.scope === owner.scope && live.url === owner.url
      && routeUrl(window.location) === owner.url && isCurrentHistoryEntry(live) && current();
  };
  const write = (update: (settings: Settings, pages: SavedPage[]) => { settings: Settings; pages: SavedPage[] } | undefined) => {
    if (!scope || !readCurrent()) return;
    // Another source may have saved a page while this source was reading.
    // An accepted replacement retains readerKey, so merge onto its latest
    // entry instead of dropping this source's cursor withdrawal.
    const entry = presentationEntry.current, live = visit.current;
    if (entry.visit !== live) return;
    const base = pending.current?.visit === live ? pending.current.stored : entry.retained;
    const changed = update(base?.settings ?? emptySettings, base?.pages ?? []);
    if (!changed) return;
    const stored: Retained = { scope, stamp: `${instance}:${++sequence.current}`, timeOrigin: performance.timeOrigin, ...changed };
    pending.current = { visit: live, stored };
    replaceListState(entry.navigate, entry.location, { ...object(entry.location.state), [field]: stored,
      [chosenField]: { scope: JSON.stringify(list), value: chosen, timeOrigin: performance.timeOrigin } });
  };
  const presentation: AgentTaskCollectionLocation | undefined = scope ? {
    settings: retained?.settings ?? emptySettings,
    restorePage(source, pageId, container) {
      const saved = retained?.pages.find(page => page.source === source && page.pageId === pageId && page.container === container);
      if (!saved) return;
      const now = performance.now();
      return saved.anchors.at(-1)!.until > now
        && saved.anchors.every(anchor => anchor.until <= now + AGENT_TASK_METADATA_READ_WINDOW_MS)
        ? { cursors: [firstAgentTaskPage, ...saved.anchors], restarted: false }
        : { cursors: [firstAgentTaskPage], restarted: true };
    },
    saveFilters(settings) {
      const checked = readSettings(settings);
      if (checked) write((before) => JSON.stringify(before) === JSON.stringify(checked) ? undefined : { settings: checked, pages: [] });
    },
    savePage(source, pageId, container, cursors) {
      const anchors = readAnchors(cursors.slice(1));
      write((settings, pages) => {
        const next = pages.filter(page => page.source !== source);
        if (isSource(source) && CorePageDescriptorSchema.shape.id.safeParse(pageId).success && container.length <= 512 && anchors
          && next.length < maxSources && next.reduce((sum, page) => sum + page.anchors.length, 0) + anchors.length <= maxAnchors)
          next.push({ source, pageId, container, anchors });
        return JSON.stringify(pages) === JSON.stringify(next) ? undefined : { settings, pages: next };
      });
    },
    discardPages(sources) {
      write((settings, pages) => {
        const next = pages.filter(page => !sources.has(page.source));
        return next.length === pages.length ? undefined : { settings, pages: next };
      });
    },
  } : undefined;
  return { readerKey: owner.readerKey, presentation, readCurrent };
}

export function useAgentTaskCollectionFilters(presentation: AgentTaskCollectionLocation | undefined, invalidate: () => void) {
  const [settings, setSettings] = useState(() => presentation?.settings ?? emptySettings);
  const [draft, setDraft] = useState(() => settings.filter.query ?? ''), [rangeError, setRangeError] = useState(false);
  const requested = useRef(settings);
  const change = (filter: Filters, source = requested.current.source) => {
    const next = readSettings({ source, filter });
    if (!next || JSON.stringify(next) === JSON.stringify(requested.current)) return false;
    invalidate(); requested.current = next; setSettings(next); presentation?.saveFilters(next);
    return true;
  };
  const applySearch = (value: string) => {
    const query = value.trim().slice(0, 160), { query: _query, ...filter } = requested.current.filter;
    change(query ? { ...filter, query } : filter);
  };
  const applyPeriod = (value: readonly (Dayjs | null | undefined)[] | null) => {
    const { createdFrom: _from, createdBefore: _before, ...filter } = requested.current.filter;
    if (value && (!value[0]?.isValid() || !value[1]?.isValid() || value[1].valueOf() <= value[0].valueOf())) {
      invalidate(); setRangeError(true); return;
    }
    const changed = change(value ? { ...filter, createdFrom: value[0]!.toISOString(), createdBefore: value[1]!.toISOString() } : filter);
    if (rangeError && !changed) invalidate();
    setRangeError(false);
  };
  const { filter, source } = settings;
  const period: [Dayjs, Dayjs] | null = !rangeError && filter.createdFrom && filter.createdBefore
    ? [dayjs(filter.createdFrom), dayjs(filter.createdBefore)] : null;
  return { filter, source, period, rangeError, draft,
    setDraft: (value: string) => setDraft(value.slice(0, 160)), applySearch, applyPeriod,
    clearSearch: () => { setDraft(''); applySearch(''); },
    clearFilters: () => { if (!change({}) && rangeError) invalidate(); setDraft(''); setRangeError(false); },
    applySource: (value: string) => { change(requested.current.filter, value); },
    applyScene: (sceneCode: string) => {
      const { sceneCode: _scene, ...rest } = requested.current.filter;
      change(sceneCode ? { ...rest, sceneCode } : rest);
    },
    applyStatus: (status: AiTaskStatusDraft | 'all') => {
      const { status: _status, ...rest } = requested.current.filter;
      change(status === 'all' ? rest : { ...rest, status });
    },
  };
}
