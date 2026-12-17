/** Local recent locators are reauthorized independently by each original
 * source, then merged in open order for the currently selected scope. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { corePageKey, corePageText } from '@rental-os/core-contracts';
import { AI_TASK_STATUSES_DRAFT, bindAiTaskMetadataWindow, isAiTaskMetadataPage, type AiTaskMetadataPageDraft,
  type AiTaskMetadataQueryDraft, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import { usePlatformApplication } from '../../application-context';
import { useCoreSession } from '../../core/useCoreSession';
import { useLocale } from '../../app/locale';
import { isTransientRefreshError, useAdminRuntime, useAdminSession } from '../../runtime';
import { ActionButton, Alert, DataTableText, DatePicker, ListFilterBar, ListFilterItem, SearchField, Select, Table } from '../../components/ui';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, InvalidAgentRecentTaskLocators, agentTaskConversationPresets,
  agentTaskSearchQuery, agentTaskSourceIsInitiatorOnly, agentTaskSourceReadFailure, canReadAgentTaskSource, isAgentTaskSourceNotConfigured, readAgentRecentTasks,
  isAgentTaskAccessDenied, resolveAgentTaskDestination, type AgentRecentTaskLocator, type PlatformAgentTaskSource } from './agent-task-sources';
import type { AgentTaskSourceBinding } from './agent-task-collection-scope';
import { useAgentTaskCollectionFilters, type AgentTaskCollectionLocation, type AgentTaskCollectionViewLink } from './agent-task-collection-location';
import { subscribeAgentTaskAttentionChanges } from './agent-task-attention-source';
import { AGENT_RECENT_TASK_LIMIT, agentRecentTaskKey, subscribeAgentRecentTaskLocations } from './agent-task-recent-locators';
import { useAgentCapabilityDirectory } from './useAgentCapabilities';
import { useAgentTaskReadExpiry } from './useAgentTaskReadExpiry';
import { useAgentTaskLabels } from './useAgentTaskLabels';

type RecentRecord = { task: AiTaskMetadataPageDraft['items'][number]; openedAt: string; until: number };
type RecentPage = { records: RecentRecord[]; incomplete: boolean; denied?: boolean };
const recentReadParallelism = 4;
const recentPreviewLimit = 3;

function mayIsolateRecentRead(error: unknown): boolean {
  const fault = error as { code?: unknown; message?: unknown; response?: { status?: number; data?: { code?: unknown } } } | null;
  const status = fault?.response?.status;
  const code = fault?.response?.data?.code ?? fault?.code;
  if ((status === undefined || status === 409) && (code ?? fault?.message) === 'AI_REVISION_CONFLICT') return true;
  if (status !== undefined && status !== 403 && status !== 404) return false;
  return code === 'AI_ACCESS_DENIED' || code === 'AI_RESOURCE_UNAVAILABLE'
    || (code === undefined && fault?.message === 'AI_ACCESS_DENIED');
}

async function readRecentSource(source: PlatformAgentTaskSource, filter: AiTaskMetadataQueryDraft,
  saved: readonly AgentRecentTaskLocator[], signal: AbortSignal, current: () => boolean): Promise<RecentPage> {
  const check = () => { if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED'); };
  const read = async (locators: readonly AgentRecentTaskLocator[]) => {
    check();
    const times = new Map(locators.map(item => [item.taskId, item.openedAt]));
    const command = { ...filter, limit: locators.length, taskIds: [...times.keys()] };
    const started = performance.now();
    let page: AiTaskMetadataPageDraft;
    try { page = await source.list(command, signal, current); }
    catch (error) {
      check();
      if (isAgentTaskSourceNotConfigured(source, error) || !mayIsolateRecentRead(error)) throw error;
      return { ok: false as const, denied: isAgentTaskAccessDenied(error) };
    }
    check();
    if (!isAiTaskMetadataPage(page, command) || page.nextCursor !== null) throw Error('AI_RESOURCE_UNAVAILABLE');
    const bound = bindAiTaskMetadataWindow(page, started, AGENT_TASK_METADATA_READ_WINDOW_MS);
    return { ok: true as const, records: bound.records.map(record => ({ ...record, openedAt: times.get(record.task.taskId)! })) };
  };
  const readIndividually = async (locators: readonly AgentRecentTaskLocator[]) => {
    const matches: { locator: AgentRecentTaskLocator; record: RecentRecord }[] = [];
    let incomplete = false, denied = false;
    for (let offset = 0; offset < locators.length; offset += recentReadParallelism) {
      const group = locators.slice(offset, offset + recentReadParallelism);
      const results = await Promise.allSettled(group.map(locator => read([locator])));
      check();
      for (const [index, result] of results.entries()) {
        if (result.status === 'rejected') {
          const status = (result.reason as { response?: { status?: number } } | null)?.response?.status;
          // A temporary failure can be isolated; do not continue probing on
          // rate limits, identity changes or a malformed source response.
          if (status === 429 || !isTransientRefreshError(result.reason)) throw result.reason;
          incomplete = true;
        } else if (!result.value.ok) {
          if (result.value.denied) denied = true;
          else incomplete = true;
        }
        else if (result.value.records.length) matches.push({ locator: group[index], record: result.value.records[0] });
      }
    }
    const live = matches.filter(({ record }) => record.until > performance.now());
    return { matches: live, incomplete: incomplete || live.length !== matches.length, denied };
  };

  if (!saved.length) return { records: [], incomplete: false };
  const batch = await read(saved);
  if (batch.ok) return { records: batch.records, incomplete: false };
  // A locator-scoped refusal does not decide access to the whole source.
  // Do not replace an incomplete recheck with the old batch error.
  if (saved.length === 1) return { records: [], incomplete: !batch.denied, denied: batch.denied };

  // An original list can reject the whole batch when just one Task's policy
  // changed. Reuse the same filtered, authorized reader for the exact locators.
  const first = await readIndividually(saved);
  const readable = first.matches.map(match => match.locator);
  if (!readable.length) return { records: [], incomplete: first.incomplete, denied: first.denied };
  // Use the final authorized read. If a single Task changes again during a
  // combined read, only publish results of a new exact pass, not the probes.
  const final = await read(readable);
  if (final.ok) return { records: final.records, incomplete: first.incomplete, denied: first.denied };
  if (readable.length === 1) return { records: [], incomplete: first.incomplete || !final.denied, denied: first.denied || final.denied };
  const exact = await readIndividually(readable);
  return { records: exact.matches.map(match => match.record), incomplete: true, denied: first.denied || exact.denied };
}

const statuses: { [K in AiTaskStatusDraft]: [string, string] } = {
  queued: ['已登记', 'Registered'], running: ['运行中', 'Running'], waiting_input: ['等待补充', 'Awaiting input'],
  waiting_confirmation: ['等待确认', 'Awaiting confirmation'], waiting_external: ['等待外部核对', 'Awaiting external result'],
  cancel_requested: ['取消已请求', 'Cancellation requested'], cancelled: ['已取消', 'Cancelled'], succeeded: ['已完成', 'Completed'],
  partially_succeeded: ['部分完成', 'Partly completed'], failed: ['失败', 'Failed'],
};

export function AgentTaskRecent({ readers, scopeKey, preview = false, previewLink, presentation }: {
  readers: readonly AgentTaskSourceBinding[]; scopeKey: string; preview?: boolean; presentation?: AgentTaskCollectionLocation;
  previewLink?: AgentTaskCollectionViewLink;
}) {
  const options = usePlatformApplication(), cores = useCoreSession(), capabilities = useAgentCapabilityDirectory();
  const runtime = useAdminRuntime(), session = useAdminSession(), queryClient = useQueryClient(), navigate = useNavigate();
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const user = JSON.stringify(session.user), pages = options.pages!;
  const reader = useId();
  const lifetime = useRef(false), generation = useRef(0);
  const currentReaders = useRef<ReadonlySet<AgentTaskSourceBinding>>(new Set());
  const sourceChanges = useRef<ReadonlyMap<AgentTaskSourceBinding, () => void>>(new Map());
  const opening = useRef<{ controller: AbortController; key: string; binding: AgentTaskSourceBinding; current(): boolean } | null>(null);
  const sourceGeneration = useRef(new Map<string, number>());
  const [revision, setRevision] = useState(0), [openingId, setOpeningId] = useState<string | null>(null);
  const [, updateSource] = useState(0);
  const filters = useAgentTaskCollectionFilters(presentation, renew);
  const { source: selectedSource, period, rangeError } = filters;
  const { query: search, status = 'all', sceneCode = '' } = filters.filter;
  const sourceChoices = readers.map(({ source }) => ({ value: corePageKey(source.coreId, source.id), label:
    `${cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}` }));
  const selectedReaders = preview || selectedSource === '*' ? readers
    : readers.filter(({ source }) => corePageKey(source.coreId, source.id) === selectedSource);
  const scenes = new Map<string, string>();
  for (const { source } of selectedReaders) for (const [code, label] of Object.entries(source.sceneLabels ?? {})) {
    const name = corePageText(label, locale), prior = scenes.get(code);
    scenes.set(code, prior && prior !== name ? code : name);
  }
  const stopOpening = (sourceKey?: string) => {
    const flight = opening.current;
    if (!flight || sourceKey !== undefined && flight.key !== sourceKey) return;
    // Release the slot now so a late response cannot keep other sources
    // disabled or clear a newer open action.
    opening.current = null;
    flight.controller.abort();
    if (lifetime.current) setOpeningId(null);
  };
  useLayoutEffect(() => {
    lifetime.current = true;
    // A visibility event ends captured reads even when hide/show are batched
    // and document.hidden is already false when their response arrives.
    const invalidate = () => { stopOpening(); setRevision(++generation.current); };
    document.addEventListener('visibilitychange', invalidate);
    return () => { lifetime.current = false; stopOpening();
      document.removeEventListener('visibilitychange', invalidate); };
  }, []);
  useLayoutEffect(() => {
    currentReaders.current = new Set(readers);
  }, [readers]);
  function renew() { stopOpening(); setRevision(++generation.current); }
  const renewSource = (key: string) => {
    stopOpening(key);
    sourceGeneration.current.set(key, (sourceGeneration.current.get(key) ?? 0) + 1);
    updateSource(value => value + 1);
  };
  const filter = filters.filter;
  const entries = selectedReaders.map(binding => {
    const { source, containerKey } = binding;
    const sourceFilter = agentTaskSearchQuery(source, filter);
    const key = corePageKey(source.coreId, source.id), pageKey = corePageKey(source.coreId, source.pageId), registered = pages.get(pageKey);
    const storageKey = agentRecentTaskKey(tenantId, subjectId, source, containerKey), sourceRevision = sourceGeneration.current.get(key) ?? 0;
    const current = () => {
      if (!lifetime.current || !currentReaders.current.has(binding) || document.hidden || rangeError || generation.current !== revision
        || (sourceGeneration.current.get(key) ?? 0) !== sourceRevision || runtime.currentSessionEpoch() !== epoch) return false;
      const live = runtime.getSession();
      return Boolean(live.sessionVerified && tenantId && subjectId && live.tenant?.tenantId === tenantId && live.user?.id === subjectId
        && !live.user.isSaasAdmin && !live.user.mustChangePassword && user === JSON.stringify(live.user)
        && registered && pages.get(pageKey) === registered && options.agentTaskSources?.includes(source)
        && binding.scopeCurrent()
        && canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage));
    };
    const core = cores.data?.cores.find(item => item.core.id === source.coreId)?.core.name ?? source.coreId;
    return { source, key, binding, containerKey, storageKey, current, sourceFilter, title: `${core} · ${corePageText(source.label, locale)}`,
      queryKey: ['agent-recent-read', reader, scopeKey, key, binding.generation, revision, sourceRevision, preview, sourceFilter] };
  });
  const storageKeysKey = JSON.stringify(entries.map(entry => [entry.storageKey, entry.key]));
  useLayoutEffect(() => {
    sourceChanges.current = new Map(entries.map(entry => [entry.binding, () => {
      if (!entry.current()) return;
      renewSource(entry.key);
      void queryClient.cancelQueries({ queryKey: entry.queryKey, exact: true });
    }]));
  });
  useLayoutEffect(() => {
    const unsubscribe = readers.map(binding => subscribeAgentTaskAttentionChanges(binding.source,
      () => sourceChanges.current.get(binding)?.()));
    return () => { unsubscribe.forEach(stop => stop?.()); };
  }, [readers, scopeKey, epoch, user]);
  useLayoutEffect(() => {
    const byStorage = new Map(entries.map(({ storageKey, binding }) => [storageKey, binding]));
    const refresh = (binding: AgentTaskSourceBinding) => sourceChanges.current.get(binding)?.();
    const unsubscribe = [...byStorage].map(([key, binding]) => subscribeAgentRecentTaskLocations(key, () => refresh(binding)));
    const changed = (event: StorageEvent) => {
      try { if (event.storageArea !== window.localStorage) return; }
      catch { return; }
      if (event.key === null) { byStorage.forEach(refresh); return; }
      const binding = byStorage.get(event.key);
      if (binding) refresh(binding);
    };
    window.addEventListener('storage', changed);
    return () => { unsubscribe.forEach(stop => stop()); window.removeEventListener('storage', changed); };
  }, [storageKeysKey, readers]);
  const queries = useQueries({ queries: entries.map(entry => ({ queryKey: entry.queryKey, enabled: !rangeError,
    retry: false as const, gcTime: 0, networkMode: 'always' as const, refetchOnWindowFocus: 'always' as const,
    refetchOnReconnect: 'always' as const, structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      if (active.aborted || !entry.current()) throw Error('AI_SCOPE_CHANGED');
      const saved = readAgentRecentTasks(window.localStorage, entry.storageKey);
      const command: AiTaskMetadataQueryDraft = { ...entry.sourceFilter,
        ...(agentTaskSourceIsInitiatorOnly(entry.source) && subjectId ? { initiatorId: subjectId } : {}) };
      // Limit the preview after authorization. A newer revoked locator must
      // not push an older readable task out of the bounded saved window.
      return readRecentSource(entry.source, command, saved, active, entry.current);
    } })) });
  useLayoutEffect(() => {
    // A refresh or a removed source can retire the exact observation used for
    // an open, even while the original task lookup is still in flight.
    if (opening.current && !opening.current.current()) stopOpening();
  });
  type Row = RecentRecord & { index: number; rowKey: string };
  const observed = queries.map((query, index) => !query.error && !query.isFetching && entries[index].current() ? query.data : undefined);
  const now = performance.now();
  const expired = observed.map(page => page?.records.some(record => !(record.until > now)) === true);
  const nextExpiry = Math.min(...observed.flatMap(page => (page?.records ?? []).filter(record => record.until > now).map(record => record.until)));
  useAgentTaskReadExpiry(nextExpiry, deadline => {
    const now = performance.now();
    entries.forEach((entry, index) => {
      const page = observed[index];
      if (!entry.current() || !page?.records.some(record => record.until >= deadline && record.until <= now)) return;
      const flight = opening.current;
      if (flight?.binding === entry.binding && !flight.current()) stopOpening(entry.key);
      const cached = queryClient.getQueryState<RecentPage>(entry.queryKey);
      if (!preview && navigator.onLine && opening.current?.key !== entry.key
        && cached?.status === 'success' && cached.data === page && cached.fetchStatus === 'idle')
        void queries[index].refetch({ cancelRefetch: false });
    });
  });
  const ordered = observed.flatMap((page, index) => (page?.records ?? []).filter(row => row.until > now).map(row => ({ ...row, index,
    rowKey: JSON.stringify([entries[index].source.coreId, entries[index].containerKey, row.task.taskId]) })));
  ordered.sort((left, right) => Date.parse(right.openedAt) - Date.parse(left.openedAt) || left.rowKey.localeCompare(right.rowKey));
  const unique = new Set<string>();
  const rows = ordered.filter(row => {
    if (unique.has(row.rowKey)) return false;
    unique.add(row.rowKey);
    return true;
  }).slice(0, preview ? recentPreviewLimit : AGENT_RECENT_TASK_LIMIT);
  const names = useAgentTaskLabels(entries.map((entry, index) => {
    const page = observed[index];
    if (!page) return;
    return { key: entry.key, source: entry.source, observation: page, records: rows.filter(row => row.index === index), current: () => {
      const cached = queryClient.getQueryState<RecentPage>(entry.queryKey);
      return entry.current() && cached?.status === 'success' && cached.fetchStatus === 'idle' && cached.data === page;
    } };
  }));
  const open = async (row: Row) => {
    const entry = entries[row.index], controller = new AbortController(), signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
    const page = observed[row.index];
    const live = () => {
      const cached = queryClient.getQueryState<RecentPage>(entry.queryKey);
      return Boolean(!signal.aborted && entry.current() && cached?.status === 'success' && cached.fetchStatus === 'idle' && !cached.error
        && page && cached.data === page && row.until > performance.now());
    };
    if (opening.current || !live()) throw Error('AI_SCOPE_CHANGED');
    opening.current = { controller, key: entry.key, binding: entry.binding, current: live };
    setOpeningId(row.rowKey);
    try {
      const destination = await resolveAgentTaskDestination(entry.source, row.task, { pages, presets: agentTaskConversationPresets(options, capabilities.data),
        isCapabilityCurrent: capabilities.isCurrent, canReadPage: cores.canReadPage, subjectId, signal, current: live });
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      navigate(destination());
    } catch (error) {
      // Retire only the source used for this open. An earlier refresh may
      // have made the row inoperable without replacing the captured scope.
      if (!signal.aborted && entry.current() && opening.current?.controller === controller) renewSource(entry.key);
      throw error;
    } finally {
      if (opening.current?.controller === controller) {
        opening.current = null;
        if (lifetime.current) setOpeningId(null);
      }
    }
  };
  const refreshing = queries.some(query => query.isPending || query.isFetching);
  const fullyChecked = queries.length > 0 && observed.every((page, index) => page && !page.incomplete && !page.denied && !expired[index]);
  const title = (row: Row) => {
    const label = entries[row.index].source.sceneLabels?.[row.task.sceneCode];
    return names[row.index].label(row.task) ?? (label ? corePageText(label, locale) : row.task.sceneCode);
  };
  const sourceWarnings = queries.map((query, index) => {
    const entry = entries[index];
    if (query.fetchStatus !== 'idle' || !entry.current()) return;
    const failure = agentTaskSourceReadFailure(entry.source, query.error);
    if (failure === 'denied') return <Alert key={entry.key} type="warning"
      title={`${entry.title} · ${text('本次核对的最近任务不可读', 'The recent tasks checked are not accessible')}`} />;
    if (failure === 'not_configured') return <Alert key={entry.key} type="info"
      title={`${entry.title} · ${text('当前业务未接入此任务来源', 'This task source is not connected in the current business scope')}`} />;
    if (query.error instanceof InvalidAgentRecentTaskLocators) return <Alert key={entry.key} type="warning"
      title={`${entry.title} · ${text('最近记录无法读取', 'Recent records could not be read')}`}
      description={text('从原任务页打开一条当前可读的任务，即可重新记录。', 'Open a task you can currently read to start a new recent record.')} />;
    if (query.error || observed[index]?.incomplete || expired[index]) return <Alert key={entry.key} type="warning"
      title={`${entry.title} · ${query.error || !observed[index]?.records.some(record => record.until > now)
        ? text('最近任务暂无法核实', 'Recent tasks could not be verified')
        : text('部分最近任务当前无法核对', 'Some recent tasks could not be verified')}`}
      action={<ActionButton variant="secondary" label={text('重试', 'Retry')} onAction={async () => {
        if (entry.current()) await query.refetch({ throwOnError: true });
      }} />} />;
    if (observed[index]?.denied) return <Alert key={entry.key} type="warning"
      title={`${entry.title} · ${text('部分最近定位当前已无读取权限', 'Some recent task references are no longer accessible')}`}
      action={<ActionButton variant="secondary" label={text('重新核对读取权限', 'Check read access again')} onAction={async () => {
        if (entry.current()) await query.refetch({ throwOnError: true });
      }} />} />;
    if (names[index].incomplete) return <Alert key={entry.key} type="warning"
      title={`${entry.title} · ${text('部分原任务名称暂无法读取', 'Some original task names are unavailable')}`}
      action={<ActionButton variant="secondary" label={text('重试名称读取', 'Retry names')} onAction={names[index].retry} />} />;
  });
  const openTask = (row: Row) => <ActionButton variant="secondary" disabled={openingId !== null || queries[row.index].isFetching}
    label={text('打开原任务', 'Open original task')} onAction={() => open(row)} />;
  if (preview) return <section aria-label={text('最近打开', 'Recently opened')}>
    <div className="agent-section-heading"><h4>{text('最近打开', 'Recently opened')}</h4>
      <Link {...(previewLink ?? { to: '/agent?view=recent' })}>{text('查看最近任务', 'View recent tasks')}</Link></div>
    {sourceWarnings}
    {rows.length ? <ul className="agent-work-list" aria-busy={refreshing}>{rows.map(row => <li key={row.rowKey}>
      <div><span>{title(row)}</span><p>{entries[row.index].title} · {text(...statuses[row.task.status])} · {new Date(row.openedAt).toLocaleString(locale)} · <code>{row.task.taskId}</code></p></div>
      {openTask(row)}
    </li>)}</ul> : refreshing ? <p role="status" className="agent-source-empty">{text('正在核对最近任务', 'Checking recent tasks')}</p>
      : fullyChecked && <p className="agent-source-empty">{text('本次未核到可读的最近任务', 'No readable recent tasks were verified in this preview')}</p>}
  </section>;
  return <>
    <ListFilterBar>
      <ListFilterItem label={text('任务来源', 'Task source')} active={selectedSource !== '*'}>
        <Select aria-label={text('任务来源', 'Task source')} value={selectedSource} onChange={filters.applySource}
          options={[{ value: '*', label: text('全部获权来源', 'All authorized sources') }, ...sourceChoices,
          ...(selectedSource !== '*' && !sourceChoices.some(choice => choice.value === selectedSource)
            ? [{ value: selectedSource, label: text('所选来源当前不可用', 'Selected source unavailable'), disabled: true }] : [])]} />
      </ListFilterItem>
      <ListFilterItem label={text('原场景', 'Original scene')} active={sceneCode !== ''}>
        <Select aria-label={text('原场景', 'Original scene')} value={sceneCode} onChange={filters.applyScene}
          options={[{ value: '', label: text('全部场景', 'All scenes') },
          ...[...scenes].sort(([left], [right]) => left.localeCompare(right)).map(([value, label]) => ({ value, label: label === value ? value : `${label} · ${value}` })),
          ...(sceneCode && !scenes.has(sceneCode) ? [{ value: sceneCode, label: sceneCode }] : [])]} />
      </ListFilterItem>
      <ListFilterItem label={text('任务搜索', 'Search tasks')} width="search" active={Boolean(search)}>
        <SearchField label={text('搜索任务编号或场景', 'Search task ID or scene')} placeholder={text('任务编号或场景', 'Task ID or scene')}
          value={filters.draft} onValueChange={filters.setDraft} onSearch={filters.applySearch} onClear={filters.clearSearch} />
      </ListFilterItem>
      <ListFilterItem label={text('创建时间', 'Created')} width="dateRange" active={period !== null}>
        <DatePicker.RangePicker showTime allowClear value={period} placeholder={[text('开始时间（含）', 'From (inclusive)'), text('结束时间（不含）', 'Before (exclusive)')]}
          onChange={filters.applyPeriod} />
      </ListFilterItem>
      <ListFilterItem label={text('任务状态', 'Task status')} active={status !== 'all'}>
        <Select aria-label={text('任务状态', 'Task status')} value={status} onChange={value => filters.applyStatus(value as typeof status)}
          options={[{ value: 'all', label: text('全部状态', 'All statuses') },
            ...AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: text(...statuses[value]) }))]} />
      </ListFilterItem>
    </ListFilterBar>
    {rangeError ? <Alert type="warning" title={text('请选择完整时间范围，结束时间须晚于开始时间', 'Choose a complete range with the end after the start')} /> : <>
      {selectedSource !== '*' && !selectedReaders.length && <Alert type="warning"
        title={text('所选原任务来源当前不可用，请重试该来源或选择其他来源', 'The selected original task source is unavailable. Retry it or select another source.')} />}
      {sourceWarnings}
      {entries.length > 0 && <Table<Row> rowKey="rowKey" pagination={false} sorting={false} dataSource={rows} loading={refreshing && !rows.length}
        refreshing={refreshing} onRefresh={() => Promise.all(queries.map((query, index) => entries[index].current() && query.refetch()))} columns={[
          { key: 'task', title: text('原任务', 'Original task'), render: (_, row) => <DataTableText primary={title(row)} secondary={row.task.taskId} /> },
          { key: 'source', title: text('来源', 'Source'), render: (_, row) => entries[row.index].title },
          { key: 'status', title: text('状态', 'Status'), render: (_, row) => text(...statuses[row.task.status]) },
          { key: 'opened', title: text('最后打开', 'Last opened'), render: (_, row) => new Date(row.openedAt).toLocaleString(locale) },
          { key: 'open', title: text('操作', 'Action'), render: (_, row) => openTask(row) },
        ]} locale={{ emptyText: fullyChecked ? text('当前没有匹配且可读的最近任务', 'No matching accessible recent tasks')
        : text('尚未核实可显示的最近任务', 'No recent tasks have been verified yet') }} />}
    </>}
  </>;
}
