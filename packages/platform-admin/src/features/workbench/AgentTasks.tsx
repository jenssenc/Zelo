/** Original task collections with independent source failures and cursors.
 * No writes/approval inference: opening resolves the original turn or GUI.
 * Only bounded recent locators persist; every title and status is reread. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileText } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { coreOriginalReadPage, corePageKey, corePageText } from '@rental-os/core-contracts';
import { AI_TASK_STATUSES_DRAFT, bindAiTaskMetadataWindow, isAiTaskMetadataPage, projectAiTaskMetadataWindow,
  type AiTaskMetadataPageDraft, type AiTaskMetadataQueryDraft, type AiTaskMetadataWindow, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import { usePlatformApplication } from '../../application-context';
import { useAdminRuntime, useAdminSession } from '../../runtime';
import { useCoreSession } from '../../core/useCoreSession';
import { useLocale } from '../../app/locale';
import { ActionButton, Alert, Button, DataTableRowActions, DataTableStatus, DataTableText, DatePicker, Empty, ListFilterBar, ListFilterItem, ListSection, SearchField, Select, Table } from '../../components/ui';
import { QueryState } from '../../components/QueryState';
import { useAgentCapabilityDirectory } from './useAgentCapabilities';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskConversationPresets, agentTaskHasCurrentConversation, agentTaskSearchQuery, agentTaskSourceIsInitiatorOnly,
  agentTaskSourceReadFailure, canReadAgentTaskSource, isAgentTaskAccessDenied, resolveAgentTaskDestination, type PlatformAgentTaskSource } from './agent-task-sources';
import type { AgentTaskSourceBinding } from './agent-task-collection-scope';
import { firstAgentTaskPage, readAgentTaskCollectionPage, useAgentTaskCollectionFilters,
  type AgentTaskCollectionLocation, type AgentTaskPageAnchor } from './agent-task-collection-location';
import { subscribeAgentTaskAttentionChanges } from './agent-task-attention-source';
import { useAgentTaskReadExpiry } from './useAgentTaskReadExpiry';
import { useAgentTaskLabels } from './useAgentTaskLabels';

type TaskRow = AiTaskMetadataPageDraft['items'][number];
type TaskPageRead = { window: AiTaskMetadataWindow; generation: number };
const progressStatuses = ['queued', 'running', 'waiting_input', 'waiting_confirmation', 'waiting_external', 'cancel_requested'] as const satisfies readonly AiTaskStatusDraft[];
const labels: Record<AiTaskStatusDraft, [string, string]> = {
  queued: ['已登记', 'Registered'], running: ['运行中', 'Running'], waiting_input: ['等待补充', 'Awaiting input'],
  waiting_confirmation: ['等待确认', 'Awaiting confirmation'], waiting_external: ['等待外部核对', 'Awaiting external result'],
  cancel_requested: ['取消已请求', 'Cancellation requested'], cancelled: ['已取消', 'Cancelled'], succeeded: ['已完成', 'Completed'],
  partially_succeeded: ['部分完成', 'Partly completed'], failed: ['失败', 'Failed'],
};
const tones = { queued: 'neutral', running: 'active', waiting_input: 'warning', waiting_confirmation: 'warning',
  waiting_external: 'info', cancel_requested: 'info', cancelled: 'neutral', succeeded: 'success', partially_succeeded: 'warning', failed: 'error' } as const;

export function AgentTasks({ readers, scopeKey, summary = false, presentation }: {
  readers: readonly AgentTaskSourceBinding[]; scopeKey: string; summary?: boolean; presentation?: AgentTaskCollectionLocation;
}) {
  const { locale } = useLocale(), cores = useCoreSession();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const filterVersion = useRef(0), [revision, setRevision] = useState(0);
  const filters = useAgentTaskCollectionFilters(presentation, () => setRevision(++filterVersion.current));
  const { source: sourceKey, period, rangeError } = filters;
  const { query, sceneCode = '', status = 'all' } = filters.filter;
  const keyOf = (source: PlatformAgentTaskSource) => corePageKey(source.coreId, source.id);
  const selectedReaders = summary || sourceKey === '*' ? readers : readers.filter(reader => keyOf(reader.source) === sourceKey);
  const sourceChoices = readers.map(({ source }) => ({ value: keyOf(source), label:
    `${cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}` }));
  const scenes = new Map<string, string>();
  for (const { source } of selectedReaders) for (const [code, label] of Object.entries(source.sceneLabels ?? {})) {
    const name = corePageText(label, locale);
    // Codes are the server filter; include them when names differ across Cores.
    const prior = scenes.get(code);
    scenes.set(code, prior && prior !== name ? code : name);
  }
  const filter: AiTaskMetadataQueryDraft = summary ? { statuses: progressStatuses } : filters.filter;
  return <>
    {!summary && <ListFilterBar>
      <ListFilterItem label={text('任务来源', 'Task source')} active={sourceKey !== '*'}>
        <Select aria-label={text('任务来源', 'Task source')} value={sourceKey} onChange={filters.applySource}
          options={[{ value: '*', label: text('全部获权来源', 'All authorized sources') }, ...sourceChoices,
          ...(sourceKey !== '*' && !sourceChoices.some(choice => choice.value === sourceKey)
            ? [{ value: sourceKey, label: text('所选来源当前不可用', 'Selected source unavailable'), disabled: true }] : [])]} />
      </ListFilterItem>
      <ListFilterItem label={text('原场景', 'Original scene')} active={sceneCode !== ''}>
        <Select aria-label={text('原场景', 'Original scene')} value={sceneCode} onChange={filters.applyScene}
          options={[{ value: '', label: text('全部场景', 'All scenes') },
          ...[...scenes].sort(([left], [right]) => left.localeCompare(right)).map(([value, label]) => ({ value, label: `${label} · ${value}` })),
          ...(sceneCode && !scenes.has(sceneCode) ? [{ value: sceneCode, label: sceneCode }] : [])]} />
      </ListFilterItem>
      <ListFilterItem label={text('任务搜索', 'Search tasks')} width="search" active={Boolean(query)}>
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
            ...AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: text(...labels[value]) }))]} />
      </ListFilterItem>
    </ListFilterBar>}
    {rangeError ? <Alert type="warning" title={text('请选择完整时间范围，结束时间须晚于开始时间', 'Choose a complete range with the end after the start')} />
      : selectedReaders.length ? selectedReaders.map(reader => <TaskSource key={`${reader.generation}:${revision}`}
      source={reader.source} bindingGeneration={reader.generation} scopeKey={scopeKey} scopeCurrent={reader.scopeCurrent}
      summary={summary} filter={filter} filterCurrent={() => filterVersion.current === revision} restoredPage={revision === 0 && !summary ? reader.restoredPage : undefined}
      savePage={summary ? undefined : cursors => presentation?.savePage(keyOf(reader.source), reader.source.pageId, reader.containerKey, cursors)} />)
      : <Empty description={sourceKey !== '*' ? text('所选原任务来源当前不可用，请重试该来源或选择其他来源', 'The selected original task source is unavailable. Retry it or select another source.')
        : text('当前范围尚未接入原 Agent 任务来源', 'Original Agent tasks are not connected in this scope')} />}
  </>;
}

function TaskSource({ source, ...props }: TaskReadProps) {
  const cores = useCoreSession(), { locale } = useLocale();
  const sourceTitle = `${cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}`;
  // Original read ports reauthorize history in its own scope. New-business
  // readiness is not a history permission and must not block these reads.
  return <ListSection title={sourceTitle}><TaskResults source={source} {...props} /></ListSection>;
}

type TaskReadProps = {
  source: PlatformAgentTaskSource; bindingGeneration: number; scopeKey: string; summary: boolean; filter: AiTaskMetadataQueryDraft;
  filterCurrent(): boolean; scopeCurrent(): boolean; restoredPage?: AgentTaskSourceBinding['restoredPage'];
  savePage?(cursors: readonly AgentTaskPageAnchor[]): void;
};

function TaskResults({ source, bindingGeneration, scopeKey, summary, filter, filterCurrent, scopeCurrent, restoredPage, savePage }: TaskReadProps) {
  const options = usePlatformApplication(), runtime = useAdminRuntime(), session = useAdminSession(), cores = useCoreSession();
  const client = useQueryClient();
  const capabilities = useAgentCapabilityDirectory(), navigate = useNavigate(), { locale } = useLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const epoch = runtime.currentSessionEpoch(), page = options.pages!.get(corePageKey(source.coreId, source.pageId))!;
  const identity = JSON.stringify([session.tenant?.tenantId, session.user]);
  const lifetime = useRef(false), opening = useRef<{ controller: AbortController; current(): boolean } | null>(null);
  const rereadSource = useRef<() => void>(() => {});
  const rejection = useRef(0), visibilityRevision = useRef(0);
  const [visible, setVisible] = useState({ shown: !document.hidden, revision: 0 });
  const [openingId, setOpeningId] = useState<string | null>(null), [openError, setOpenError] = useState<'denied' | 'failed'>();
  const cancelOpening = () => {
    const flight = opening.current;
    if (!flight) return;
    opening.current = null;
    flight.controller.abort();
    if (lifetime.current) setOpeningId(null);
  };
  useLayoutEffect(() => {
    lifetime.current = true;
    const change = () => { cancelOpening(); setVisible({ shown: !document.hidden, revision: ++visibilityRevision.current }); };
    document.addEventListener('visibilitychange', change);
    return () => { lifetime.current = false; cancelOpening(); document.removeEventListener('visibilitychange', change); };
  }, []);
  const current = () => {
    const now = runtime.getSession();
    return lifetime.current && !document.hidden && visible.revision === visibilityRevision.current && filterCurrent()
      && epoch === runtime.currentSessionEpoch() && now.sessionVerified && !!now.user?.id && !now.user.isSaasAdmin && !now.user.mustChangePassword
      && now.user?.id === session.user?.id && now.tenant?.tenantId === session.tenant?.tenantId
      && identity === JSON.stringify([now.tenant?.tenantId, now.user])
      && options.pages?.get(page.key) === page
      && options.agentTaskSources?.includes(source) === true
      && canReadAgentTaskSource(source, options.pages!, cores.canAccess, cores.canReadPage)
      && scopeCurrent();
  };
  const [position, setPosition] = useState(() => ({ cursors: restoredPage?.cursors ?? [firstAgentTaskPage],
    restarted: restoredPage?.restarted ?? false, revision: 0 }));
  const requestedPosition = useRef(position);
  const pageCurrent = () => current() && requestedPosition.current === position;
  const pageNumber = position.cursors.length, anchor = position.cursors.at(-1)!, previous = position.cursors.at(-2);
  const anchorCurrent = () => anchor.until > performance.now();
  const anchorExpired = !anchorCurrent(), previousExpired = !!previous && previous.until <= performance.now();
  const [requiredGeneration, setRequiredGeneration] = useState(0);
  const limit = summary ? 5 : 20;
  const ownerOnly = agentTaskSourceIsInitiatorOnly(source);
  const command = agentTaskSearchQuery(source, { ...filter, limit, ...(ownerOnly && session.user?.id ? { initiatorId: session.user.id } : {}),
    ...(anchor.cursor ? { cursor: anchor.cursor } : {}) });
  // A newly mounted reader must not inherit a just-closed tab's query cache.
  const reader = useId();
  const queryKey = ['agent-original-tasks', reader, scopeKey, source.coreId, source.id, bindingGeneration,
    command, visible.revision, position.revision];
  const query = useQuery<TaskPageRead>({ queryKey,
    enabled: visible.shown && !anchorExpired, retry: false, gcTime: 0, staleTime: 0, networkMode: 'always',
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', refetchInterval: false, structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const generation = rejection.current;
      const live = () => !active.aborted && pageCurrent() && generation === rejection.current;
      const started = performance.now();
      const result = await readAgentTaskCollectionPage(source, anchor, live, () => restartPage(false),
        pageCurrent => source.list(command, active, pageCurrent));
      if (!isAiTaskMetadataPage(result, command) || result.nextCursor && position.cursors.some(value => value.cursor === result.nextCursor))
        throw Error('原任务摘要无法核实');
      return { window: bindAiTaskMetadataWindow(result, started, AGENT_TASK_METADATA_READ_WINDOW_MS), generation };
    } });
  const readyWindow = () => {
    const cached = client.getQueryState<TaskPageRead>(queryKey);
    return pageCurrent() && anchorCurrent() && cached?.status === 'success' && cached.fetchStatus === 'idle' && !cached.error
      && cached.data?.generation === rejection.current ? cached.data.window : undefined;
  };
  const changePage = (cursors: AgentTaskPageAnchor[], restarted = false, cancelInFlight = true) => {
    // Retire this page before React commits. Late reads cannot restore rows or
    // close a revocation warning after the user has chosen another page.
    const next = { cursors, restarted, revision: position.revision + 1 };
    requestedPosition.current = next;
    setPosition(next);
    setOpenError(undefined);
    if (cancelInFlight) void client.cancelQueries({ queryKey, exact: true });
    if (cursors !== position.cursors) savePage?.(cursors);
  };
  const movePage = (cursors: AgentTaskPageAnchor[]) => {
    const target = cursors.at(-1);
    if (pageCurrent() && !opening.current && target && target.until > performance.now()) changePage(cursors);
  };
  const restartPage = (cancelInFlight = true) => {
    if (!anchor.cursor || !pageCurrent()) return;
    cancelOpening(); changePage([firstAgentTaskPage], true, cancelInFlight);
  };
  const readFailure = agentTaskSourceReadFailure(source, query.error);
  useEffect(() => { if (anchorExpired) restartPage(); }, [anchorExpired, position]);
  useEffect(() => { if (restoredPage?.restarted && pageCurrent()) savePage?.([firstAgentTaskPage]); }, []);
  useLayoutEffect(() => {
    rereadSource.current = () => {
      if (!pageCurrent()) return;
      // A hint withdraws the old rows, but only the original reader can
      // decide whether this still-current cursor can be used again.
      if (!anchorCurrent()) { restartPage(); return; }
      cancelOpening();
      changePage(position.cursors, position.restarted);
    };
  });
  useLayoutEffect(() => subscribeAgentTaskAttentionChanges(source, () => rereadSource.current()),
    [source, bindingGeneration, scopeKey, epoch, identity]);
  useLayoutEffect(() => { if (opening.current && !opening.current.current()) cancelOpening(); });
  const withdrawn = requiredGeneration > 0 && query.data?.generation !== requiredGeneration;
  const observed = pageCurrent() && !anchorExpired && !withdrawn && !query.error && !query.isFetching ? query.data : undefined;
  const view = observed ? projectAiTaskMetadataWindow(observed.window, performance.now()) : undefined;
  const rows = view?.items ?? [];
  useAgentTaskReadExpiry(Math.min(view?.nextExpiry ?? Infinity, anchorExpired ? Infinity : anchor.until,
    previousExpired ? Infinity : previous?.until ?? Infinity), deadline => {
    const cached = client.getQueryState<TaskPageRead>(queryKey);
    if (!pageCurrent()) return;
    if (!anchorCurrent()) { restartPage(); return; }
    if (cached?.status !== 'success' || cached.data !== observed || observed?.generation !== rejection.current) return;
    if (opening.current && !opening.current.current()) cancelOpening();
    if (view?.nextExpiry === deadline && anchorCurrent() && !opening.current && cached.fetchStatus === 'idle' && navigator.onLine)
      void query.refetch({ cancelRefetch: false });
  });
  const [names] = useAgentTaskLabels([observed && view ? { key: source.id, source, observation: observed.window,
    current: () => readyWindow() === observed.window, records: observed.window.records } : undefined]);
  const sceneName = (row: TaskRow) => source.sceneLabels?.[row.sceneCode] ? corePageText(source.sceneLabels[row.sceneCode], locale) : row.sceneCode;
  const title = (row: TaskRow) => names.label(row) ?? sceneName(row);
  const presets = agentTaskConversationPresets(options, capabilities.data);
  const originalPage = !summary && ownerOnly ? coreOriginalReadPage(options.pages!, page) : undefined;
  const canOfferOriginalRecord = originalPage !== undefined && !originalPage.path.includes(':') && cores.canReadPage(originalPage);
  const open = async (row: TaskRow, target?: 'original_record') => {
    const stamp = JSON.stringify(row);
    const window = readyWindow();
    const observed = window?.records.find(item => item.task.taskId === row.taskId
      && item.until > performance.now() && JSON.stringify(item.task) === stamp);
    if (opening.current || !observed)
      throw new DOMException('原任务入口已失效，请重新读取', 'AbortError');
    const generation = rejection.current;
    const controller = new AbortController();
    const active = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
    const rowCurrent = () => !active.aborted && observed.until > performance.now() && readyWindow() === window;
    opening.current = { controller, current: rowCurrent }; setOpeningId(row.taskId); setOpenError(undefined);
    try {
      const destination = await resolveAgentTaskDestination(source, row, { pages: options.pages!, presets, target,
        isCapabilityCurrent: capabilities.isCurrent, canReadPage: cores.canReadPage, subjectId: session.user?.id,
        signal: active, current: rowCurrent });
      // Current registration owns the fallback; a model/source cannot supply a URL.
      if (options.pages?.get(page.key) !== page || !rowCurrent()) throw Error('原任务入口当前不可用');
      navigate(destination());
    } catch (error) {
      if (!active.aborted && pageCurrent() && generation === rejection.current) {
        setOpenError(isAgentTaskAccessDenied(error) ? 'denied' : 'failed');
        // A background refresh can make the row temporarily inoperable, but
        // its earlier request still must not restore a just-denied source.
        if (isAgentTaskAccessDenied(error)) {
          setRequiredGeneration(++rejection.current);
          void client.cancelQueries({ queryKey, exact: true });
        }
      }
      throw error;
    }
    finally { if (opening.current?.controller === controller) { opening.current = null; if (lifetime.current) setOpeningId(null); } }
  };
  const selectTask = (row: TaskRow, target?: 'original_record') => {
    void open(row, target).catch(() => { /* A current read failure is shown above this source. */ });
  };
  const checking = (query.isPending || query.isFetching) && !anchorExpired;
  const empty = checking ? text('正在核对原任务', 'Checking original tasks')
    : anchorExpired || view?.needsRecheck ? text('待重新核对原任务', 'Original tasks need to be checked again')
      : summary ? text('当前没有正在推进的任务', 'No tasks in progress') : text('当前没有匹配的原任务', 'No matching original tasks');
  const busy = query.isFetching || openingId !== null;
  const retry = async () => {
    if (!pageCurrent() || opening.current) return;
    // A rejected continuation cannot be renewed by resending it. Keep the
    // current filters and retire only this source's page; transport failures
    // still retry the same cursor while its observed deadline remains valid.
    if (!anchorCurrent()) { restartPage(); throw Error('AI_REVISION_CONFLICT'); }
    await query.refetch({ cancelRefetch: false, throwOnError: true });
    if (pageCurrent() && readyWindow()) setOpenError(undefined);
  };
  const settledFailure = query.fetchStatus === 'idle' && readFailure && pageCurrent() ? readFailure : undefined;
  if (settledFailure === 'denied') return <Alert type="warning"
      title={text('当前无权读取此来源的原任务', 'Original tasks from this source are not accessible')} />;
  if (settledFailure === 'not_configured') return <Alert type="info"
      title={text('当前业务未接入此任务来源', 'This task source is not connected in the current business scope')} />;
  return <>
    {ownerOnly && <p className="agent-subtitle">{text('此来源显示本人发起的原任务。', 'This source shows tasks you initiated.')}</p>}
    {openError && !settledFailure && <Alert type="warning" title={openError === 'denied'
      ? text('当前无权打开所选原任务，请重新核对列表', 'The selected original task is not accessible. Check the list again.')
      : text('原任务入口暂无法核实，请重新读取', 'The original task destination could not be verified. Reload it.')}
      action={<ActionButton variant="secondary" disabled={busy} label={text('重新读取', 'Reload')} onAction={retry} />} />}
    {view?.needsRecheck && !openError && <Alert type="warning"
      title={text('部分原任务或续页需重新核对', 'Some original tasks or the next page need to be checked again')}
      action={<ActionButton variant="secondary" disabled={busy} label={text('重新读取', 'Reload')} onAction={retry} />} />}
    {(position.restarted || anchorExpired || previousExpired) && <Alert type="warning"
      title={position.restarted ? text('原分页已到期或变化，已返回第一页', 'The original page expired or changed. Returned to the first page.')
        : text('原任务分页已到期，请从第一页重新读取', 'This task page link has expired. Start again from the first page.')} />}
    {(query.error || anchorExpired || previousExpired) && pageNumber > 1 && <Button disabled={openingId !== null} onClick={() => movePage([firstAgentTaskPage])}>
      {text('返回第一页', 'Back to first page')}</Button>}
    {settledFailure === 'failed' ? <Alert type="warning" title={text('此来源的原任务暂无法读取', 'Original tasks from this source could not be read')}
      action={<ActionButton variant="secondary" disabled={busy} label={text('重试', 'Retry')} onAction={retry} />} />
      : <QueryState loading={checking}>
      {names.incomplete && <Alert type="warning" title={text('部分原任务名称暂无法读取', 'Some original task names are unavailable')}
        action={<ActionButton variant="secondary" label={text('重试名称读取', 'Retry names')} onAction={names.retry} />} />}
      {!query.error && !withdrawn && (summary ? <>
        {rows.length ? <ul className="agent-work-list">{rows.map(row => <li key={row.taskId}><div><span>{title(row)}</span>
          <p>{text(...labels[row.status])} · {new Date(row.updatedAt).toLocaleString(locale)} · <code>{row.taskId}</code></p></div>
          <ActionButton variant="secondary" disabled={busy} label={text('查看任务', 'Open task')} onAction={() => open(row)} />
        </li>)}</ul> : <p className="agent-source-empty" role={checking ? 'status' : undefined}>{empty}</p>}
      </> : <>
        <Table rowKey="taskId" dataSource={rows} loading={query.isFetching} refreshing={query.isFetching} onRefresh={retry}
          pagination={false} sorting={false} locale={{ emptyText: empty }} columns={[
            { key: 'task', title: text('任务', 'Task'), render: (_, row) => <DataTableText primary={title(row)} secondary={row.taskId} /> },
            { key: 'status', title: text('状态', 'Status'), render: (_, row) => <DataTableStatus tone={tones[row.status]}>{text(...labels[row.status])}</DataTableStatus> },
            { key: 'updated', title: text('更新时间', 'Updated'), render: (_, row) => new Date(row.updatedAt).toLocaleString(locale) },
            { key: 'action', title: text('操作', 'Action'), render: (_, row) => <DataTableRowActions details={() => selectTask(row)}
              detailLabel={text('查看任务', 'Open task')} detailsDisabled={busy} menuLabel={text('更多任务操作', 'More task actions')}
              actions={canOfferOriginalRecord && agentTaskHasCurrentConversation(source, row, presets, capabilities.isCurrent) ? [{ id: 'original-record', icon: FileText,
                label: text('查看原任务记录', 'View original task record'), disabled: busy, onSelect: () => selectTask(row, 'original_record') }] : []} /> },
          ]} />
        <div className="workbench-pager" aria-label={text('原任务分页', 'Original task pages')}>
          <Button disabled={busy || !previous || previousExpired} onClick={() => { if (previous && readyWindow()) movePage(position.cursors.slice(0, -1)); }}>
            {text('上一页', 'Previous')}</Button>
          <span>{text(`第 ${pageNumber} 页`, `Page ${pageNumber}`)}</span>
          <Button disabled={busy || anchorExpired || !view?.nextCursor} onClick={() => {
            const next = readyWindow()?.next;
            if (anchorCurrent() && next && !position.cursors.some(value => value.cursor === next.cursor)) movePage([...position.cursors, next]);
          }}>{text('下一页', 'Next')}</Button>
        </div>
      </>)}
    </QueryState>}
  </>;
}
