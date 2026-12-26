/** Current original work items. Each registered source owns its own cursor,
 * errors and read authority. Opening rechecks the same item before navigating. */
import { useAgentWorkspaceControls, useAssistantWork } from "./AgentResultWorkspace";
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, FileCheck2, RefreshCw } from 'lucide-react';
import { AssistantMark } from '../../components/AssistantMark';
import { corePageKey, corePageText } from '@rental-os/core-contracts';
import { CoreAiTaskWorkspaceReferenceSchema } from '@rental-os/core-contracts/ai';
import { AI_TASK_STATUSES_DRAFT, aiTaskAttentionOriginals, projectAiTaskAttentionItem, type AiTaskAttentionItem,
  type AiTaskAttentionOriginal, type AiTaskStatusDraft } from '@rental-os/platform-contracts';
import { usePlatformApplication } from '../../application-context';
import { useCoreSession } from '../../core/useCoreSession';
import { useLocale } from '../../app/locale';
import { QueryState } from '../../components/QueryState';
import { ActionButton, Alert, Button, DataTableText, DatePicker, Empty, ListFilterBar, ListFilterItem, ListSection, SearchField, Select, Table } from '../../components/ui';
import { useAdminRuntime, useAdminSession } from '../../runtime';
import { agentTaskWorkspacePath, canReadAgentTaskSource, type AgentTaskAttentionFilter } from './agent-task-sources';
import type { AgentTaskSourceBinding } from './agent-task-collection-scope';
import { firstAgentTaskPage, useAgentTaskCollectionFilters, type AgentTaskCollectionLocation, type AgentTaskPageAnchor } from './agent-task-collection-location';
import { useAgentCapabilityDirectory } from './useAgentCapabilities';
import { agentTaskAttentionLabels, agentTaskAttentionPage, agentTaskAttentionPath, isUnexpiredAgentTaskAttention,
  readAgentTaskAttention, subscribeAgentTaskAttentionChanges, supportsAgentTaskAttention, type AgentAttentionSource,
  type AgentTaskAttentionRecordWindow } from './agent-task-attention-source';
import { useAgentTaskReadExpiry } from './useAgentTaskReadExpiry';

type AttentionPageRead = Awaited<ReturnType<typeof readAgentTaskAttention>>;
const statusNames: Record<AiTaskStatusDraft, [string, string]> = {
  queued: ['已登记', 'Registered'], running: ['运行中', 'Running'], waiting_input: ['等待补充', 'Awaiting input'],
  waiting_confirmation: ['等待确认', 'Awaiting confirmation'], waiting_external: ['等待外部核对', 'Awaiting external result'],
  cancel_requested: ['取消已请求', 'Cancellation requested'], cancelled: ['已取消', 'Cancelled'], succeeded: ['已完成', 'Completed'],
  partially_succeeded: ['部分完成', 'Partly completed'], failed: ['失败', 'Failed'],
};
const currentItem = (record: AgentTaskAttentionRecordWindow) => projectAiTaskAttentionItem(record.item.task,
  record.originals.filter(({ original, until }) => isUnexpiredAgentTaskAttention(original, until)).map(({ original }) => original));
const originalsKey = (item: AiTaskAttentionItem) => JSON.stringify(aiTaskAttentionOriginals(item)
  .map(original => [original.kind, original.id, original.revision, original.expiresAt]));
const sameTask = (left: AiTaskAttentionItem['task'], right: AiTaskAttentionItem['task']) => left.taskId === right.taskId
  && left.revision === right.revision && left.status === right.status && left.sceneCode === right.sceneCode && left.sceneVersion === right.sceneVersion
  && left.createdAt === right.createdAt && left.updatedAt === right.updatedAt && left.cancelRequestedAt === right.cancelRequestedAt;
const containsItem = (read: AttentionPageRead | undefined, expected: AiTaskAttentionItem) => read?.records.some(record => {
  if (record.until <= performance.now() || !sameTask(record.item.task, expected.task)) return false;
  const current = currentItem(record);
  return current !== null && originalsKey(current) === originalsKey(expected);
}) === true;

const containsOriginal = (read: AttentionPageRead | undefined, item: AiTaskAttentionItem, expected: AiTaskAttentionOriginal) => {
  const record = read?.records.find(value => value.until > performance.now() && sameTask(value.item.task, item.task));
  return record?.originals.some(({ original, until }) => original.kind === expected.kind && original.id === expected.id
    && original.revision === expected.revision && original.expiresAt === expected.expiresAt && isUnexpiredAgentTaskAttention(original, until)) === true;
};

export function AgentTaskAttention({ readers, scopeKey, preview = false, presentation }: {
  readers: readonly AgentTaskSourceBinding[]; scopeKey: string; preview?: boolean; presentation?: AgentTaskCollectionLocation;
}) {
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const cores = useCoreSession();
  const requestedFilter = useRef(0), [filterRevision, setFilterRevision] = useState(0);
  const filters = useAgentTaskCollectionFilters(presentation, () => setFilterRevision(++requestedFilter.current));
  const { source: selectedSource, period, rangeError } = filters;
  const { query: search, sceneCode: scene = '', status = 'all' } = filters.filter;
  const available = readers.flatMap(({ source, ...binding }) => supportsAgentTaskAttention(source) ? [{ source, ...binding }] : []);
  const selected = preview || selectedSource === '*' ? available
    : available.filter(({ source }) => corePageKey(source.coreId, source.id) === selectedSource);
  const assistant = useAssistantWork();
  const filter: AgentTaskAttentionFilter | undefined = !preview && Object.keys(filters.filter).length ? filters.filter : undefined;
  const supportsFilters = ({ source }: { source: AgentAttentionSource }) => typeof source.readFilteredAttention === 'function';
  const displayed = filter ? selected.filter(supportsFilters) : selected;
  const omitted = filter ? selected.filter(reader => !supportsFilters(reader)) : [];
  const showFilters = !preview && (available.some(supportsFilters) || !!filter || rangeError);
  const choices = available.map(({ source }) => ({ value: corePageKey(source.coreId, source.id), label:
    `${cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}` }));
  const scenes = new Map<string, string>();
  for (const { source } of selected.filter(supportsFilters)) for (const [code, label] of Object.entries(source.sceneLabels ?? {})) {
    const name = corePageText(label, locale), previous = scenes.get(code);
    scenes.set(code, previous && previous !== name ? code : name);
  }
  return <>
    {!preview && available.length > 0 && <ListFilterBar><ListFilterItem label={text('任务来源', 'Task source')} active={selectedSource !== '*'}>
      <Select aria-label={text('任务来源', 'Task source')} value={selectedSource} onChange={filters.applySource}
        options={[{ value: '*', label: text('全部获权来源', 'All authorized sources') }, ...choices,
        ...(selectedSource !== '*' && !choices.some(choice => choice.value === selectedSource)
          ? [{ value: selectedSource, label: text('所选来源当前不可用', 'Selected source unavailable'), disabled: true }] : [])]} />
    </ListFilterItem>
    {showFilters && <ListFilterItem label={text('原场景', 'Original scene')} active={!!scene}>
      <Select aria-label={text('原场景', 'Original scene')} value={scene} onChange={filters.applyScene}
        options={[{ value: '', label: text('全部场景', 'All scenes') },
        ...[...scenes].sort(([left], [right]) => left.localeCompare(right)).map(([value, label]) => ({ value, label: `${label} · ${value}` })),
        ...(scene && !scenes.has(scene) ? [{ value: scene, label: scene }] : [])]} />
    </ListFilterItem>}
    {showFilters && <ListFilterItem label={text('任务搜索', 'Search tasks')} width="search" active={!!search}>
      <SearchField label={text('搜索任务编号或场景', 'Search task ID or scene')} placeholder={text('任务编号或场景', 'Task ID or scene')}
        value={filters.draft} onValueChange={filters.setDraft} onSearch={filters.applySearch} onClear={filters.clearSearch} />
    </ListFilterItem>}
    {showFilters && <ListFilterItem label={text('创建时间', 'Created')} width="dateRange" active={!!period}>
      <DatePicker.RangePicker showTime allowClear value={period} placeholder={[text('开始时间（含）', 'From (inclusive)'), text('结束时间（不含）', 'Before (exclusive)')]}
        onChange={filters.applyPeriod} />
    </ListFilterItem>}
    {showFilters && <ListFilterItem label={text('任务状态', 'Task status')} active={status !== 'all'}>
      <Select aria-label={text('任务状态', 'Task status')} value={status} onChange={value => filters.applyStatus(value as typeof status)}
        options={[{ value: 'all', label: text('全部状态', 'All statuses') },
        ...AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: text(...statusNames[value]) }))]} />
    </ListFilterItem>}
    </ListFilterBar>}
    {rangeError && <Alert type="warning" title={text('请选择完整时间范围，结束时间须晚于开始时间', 'Choose a complete range with the end after the start')}
      action={<Button onClick={() => filters.applyPeriod(null)}>{text('清除时间筛选', 'Clear date filter')}</Button>} />}
    {!rangeError && omitted.length > 0 && <Alert type="info"
      title={text('部分原待办来源不支持当前筛选', 'Some original work-item sources do not support these filters')}
      description={omitted.map(({ source }) => choices.find(choice => choice.value === corePageKey(source.coreId, source.id))?.label).join(' · ')}
      action={<Button onClick={filters.clearFilters}>{text('清除筛选', 'Clear filters')}</Button>} />}
    {!rangeError && displayed.map(({ source, generation, container, containerKey, scopeCurrent, restoredPage }) => <AttentionResults key={`${generation}:${filterRevision}`} source={source}
      bindingGeneration={generation} container={container} scopeCurrent={() => requestedFilter.current === filterRevision && scopeCurrent()}
      scopeKey={scopeKey} preview={preview} filter={!filter?.sceneCode && source.readFilteredAttention && assistant.scene(source.coreId)
        ? { ...filter, sceneCode: assistant.scene(source.coreId) } : filter} restoredPage={filterRevision === 0 && !preview ? restoredPage : undefined}
      savePage={preview ? undefined : cursors => presentation?.savePage(corePageKey(source.coreId, source.id), source.pageId, containerKey, cursors)} />)}
    {!selected.length && <Empty description={selectedSource !== '*' && !preview
      ? text('所选原待办来源当前不可用，请重试该来源或选择其他来源', 'The selected original work-item source is unavailable. Retry it or select another source.')
      : text('当前范围尚未接入原待处理事项', 'Original work items are not connected in this scope')} />}
    {available.length !== readers.length && <p className="agent-subtitle">{text('部分任务来源不提供原待办。', 'Some task sources do not provide original work items.')}</p>}
    {!preview && !available.some(({ source }) => source.attentionKinds.includes('handoff')) && <p className="agent-subtitle">
      {text('当前范围尚未接入人工接管请求。', 'Manual handoff requests are not connected in this scope.')}</p>}
  </>;
}

function AttentionResults({ source, bindingGeneration, scopeKey, preview, container, scopeCurrent, filter, restoredPage, savePage }: {
  source: AgentAttentionSource; bindingGeneration: number; scopeKey: string; preview: boolean;
  container: AgentTaskSourceBinding['container']; scopeCurrent(): boolean; filter?: AgentTaskAttentionFilter;
  restoredPage?: AgentTaskSourceBinding['restoredPage']; savePage?(cursors: readonly AgentTaskPageAnchor[]): void;
}) {
  const options = usePlatformApplication(), cores = useCoreSession(), capabilities = useAgentCapabilityDirectory();
  const runtime = useAdminRuntime(), session = useAdminSession(), queryClient = useQueryClient(), navigate = useNavigate();
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const user = JSON.stringify(session.user), pages = options.pages!, pageKey = corePageKey(source.coreId, source.pageId), registered = pages.get(pageKey);
  const originalPage = agentTaskAttentionPage(source, pages);
  const sourceTitle = `${cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId} · ${corePageText(source.label, locale)}`;
  const canOpenConversation = Boolean(options.agentWorkspace && options.agentWorkspaceChat && !options.agentPage);
  const reader = useId();
  const lifetime = useRef(false), opening = useRef<{ controller: AbortController; current(): boolean } | null>(null), invalidation = useRef(0);
  const [generation, setGeneration] = useState(0), [openingId, setOpeningId] = useState<string | null>(null);
  const [cursors, setCursors] = useState(() => restoredPage?.cursors ?? [firstAgentTaskPage]);
  const [restarted, setRestarted] = useState(() => restoredPage?.restarted ?? false);
  const [expiryTick, setExpiryTick] = useState(0);
  const abortOpening = () => {
    const flight = opening.current;
    if (!flight) return;
    opening.current = null;
    flight.controller.abort();
    if (lifetime.current) setOpeningId(null);
  };
  useLayoutEffect(() => {
    lifetime.current = true;
    // Reject captured reads immediately, before React commits the new page
    // lifetime; a quick hide/show must not revive an old item or navigation.
    const invalidate = () => { abortOpening(); setGeneration(++invalidation.current); };
    document.addEventListener('visibilitychange', invalidate);
    return () => { lifetime.current = false; abortOpening();
      document.removeEventListener('visibilitychange', invalidate); };
  }, []);
  const current = () => {
    if (!lifetime.current || document.hidden || invalidation.current !== generation || runtime.currentSessionEpoch() !== epoch) return false;
    const live = runtime.getSession();
    return Boolean(live.sessionVerified && subjectId && tenantId && live.tenant?.tenantId === tenantId && live.user?.id === subjectId
      && !live.user.isSaasAdmin && !live.user.mustChangePassword && user === JSON.stringify(live.user) && registered
      && pages.get(pageKey) === registered && options.agentTaskSources?.includes(source)
      && originalPage === agentTaskAttentionPage(source, pages)
      && scopeCurrent()
      && canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage));
  };
  const movePage = (next: AgentTaskPageAnchor[], restart = false) => {
    if (!current() || !(next.at(-1)!.until > performance.now())) return;
    abortOpening();
    setCursors(next);
    setRestarted(restart);
    // Keep a late answer or click from a previous cursor out even when the
    // next render returns to a cursor that was previously displayed.
    setGeneration(++invalidation.current);
    savePage?.(next);
  };
  const position = cursors.at(-1)!, { cursor } = position;
  const cursorCurrent = () => position.until > performance.now();
  const cursorExpired = !cursorCurrent();
  const queryKey = ['agent-task-attention', reader, scopeKey, source.coreId, source.id, bindingGeneration, filter, cursor, generation];
  const query = useQuery<AttentionPageRead>({ queryKey, enabled: !cursorExpired, retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', structuralSharing: false,
    meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      // A request started just before expiry also has to return under the
      // same live cursor; a late response cannot renew this page's position.
      const currentPage = () => current() && cursorCurrent();
      const read = await readAgentTaskAttention(source, cursor ? { cursor } : {}, AbortSignal.any([signal, runtime.currentSessionSignal()]), currentPage, filter);
      if (!currentPage()) throw Error('AI_SCOPE_CHANGED');
      if (read.page.nextCursor && cursors.some(value => value.cursor === read.page.nextCursor)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return read;
    } });
  const restartPage = () => {
    if (!cursor || !current()) return;
    movePage([firstAgentTaskPage], true);
    void queryClient.cancelQueries({ queryKey, exact: true });
  };
  const failure = query.error as { code?: string; message?: string; response?: { data?: { code?: string } } } | null;
  const code = failure?.response?.data?.code ?? failure?.code ?? failure?.message;
  const staleCursor = !!cursor && (code === 'AI_INVALID_INPUT' || code === 'AI_REVISION_CONFLICT');
  useEffect(() => { if (staleCursor || cursorExpired) restartPage(); }, [staleCursor, cursorExpired, cursor, generation]);
  useEffect(() => { if (restoredPage?.restarted && current()) savePage?.([firstAgentTaskPage]); }, []);
  useAgentTaskReadExpiry(position.until, () => { if (!cursorCurrent()) restartPage(); });
  const rereadSource = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    rereadSource.current = () => {
      if (!current()) return;
      // The original queue may have changed order or membership. Retire only
      // this source's page and actions before the replacement read is issued.
      movePage([firstAgentTaskPage]);
      void queryClient.cancelQueries({ queryKey, exact: true });
    };
  });
  useLayoutEffect(() => subscribeAgentTaskAttentionChanges(source, () => rereadSource.current()),
    [source, scopeKey, bindingGeneration, epoch, user]);
  const read = query.isSuccess ? query.data : undefined;
  const now = performance.now();
  const expired = read !== undefined && read.until <= now;
  const page = read && !expired && !cursorExpired && query.fetchStatus === 'idle' && current() ? read.page : undefined;
  const readyRead = () => {
    const latest = queryClient.getQueryState<AttentionPageRead>(queryKey);
    return current() && cursorCurrent() && latest?.status === 'success' && latest.fetchStatus === 'idle' && latest.data
      && latest.data.until > performance.now() ? latest.data : undefined;
  };
  const visibleRecords = page && read ? read.records.filter(record => record.until > now) : [];
  const nextCursor = read && page?.nextCursor && position.until > now && read.continuationUntil > now ? page.nextCursor : null;
  const projectedRows = visibleRecords.map(currentItem);
  const needsRecheck = Boolean(page && (visibleRecords.length < page.items.length || page.nextCursor !== nextCursor
    || projectedRows.some((item, index) => !item || originalsKey(item) !== originalsKey(visibleRecords[index].item))));
  const previous = cursors.at(-2), previousExpired = !!previous && previous.until <= now;
  const authorityDeadline = Math.min(read && !expired ? read.until : Infinity, ...visibleRecords.map(record => record.until),
    read && nextCursor ? read.continuationUntil : Infinity, previous && !previousExpired ? previous.until : Infinity);
  useAgentTaskReadExpiry(authorityDeadline, () => {
    const latest = queryClient.getQueryState<AttentionPageRead>(queryKey);
    if (!current()) return;
    if (!read || latest?.status !== 'success' || latest.data !== read) return;
    if (opening.current && !opening.current.current()) abortOpening();
    // An in-flight or offline refresh cannot keep the previous page visible.
    if (read.until <= performance.now() && position.until > performance.now() && latest.fetchStatus === 'idle' && navigator.onLine)
      void query.refetch({ cancelRefetch: false });
  });
  const freshRows = projectedRows.filter((item): item is AiTaskAttentionItem => item !== null);
  const assistant = useAssistantWork();
  const matched = freshRows.filter(item => assistant.includes(source.coreId, item.task));
  const rows = preview ? matched.slice(0, 3) : matched;
  const { reportDecisions } = useAgentWorkspaceControls();
  const decisions = matched.flatMap(row => {
    const role = assistant.roleId(source.coreId, row.task);
    return role ? [{ role, key: JSON.stringify([source.coreId, container, row.task.taskId]) }] : [];
  });
  const decisionKey = JSON.stringify(decisions);
  useLayoutEffect(() => {
    if (!reportDecisions || !decisions.length || !readyRead()) return;
    reportDecisions(reader, decisions);
    return () => reportDecisions(reader);
  }, [decisionKey, reader, reportDecisions]);
  const nextExpiry = Math.min(...visibleRecords.flatMap(record => record.originals
    .filter(({ original, until }) => original.expiresAt !== null && until > now).map(({ until }) => until)));
  useEffect(() => {
    if (!Number.isFinite(nextExpiry) || !current()) return;
    const timer = window.setTimeout(() => {
      if (!current()) return;
      const flight = opening.current;
      if (flight && !flight.current()) abortOpening();
      setExpiryTick(value => value + 1);
    }, Math.min(2147483647, Math.max(1, Math.ceil(nextExpiry - performance.now()))));
    return () => window.clearTimeout(timer);
  }, [nextExpiry, expiryTick, generation, cursor]);
  useLayoutEffect(() => {
    const flight = opening.current;
    if (flight && !flight.current()) abortOpening();
  }, [read, rows]);
  const open = async (item: AiTaskAttentionItem, original?: AiTaskAttentionOriginal) => {
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
    let renewed: AttentionPageRead | undefined;
    // An exact open stays on the selected original. An unavailable sibling
    // must not block it; an open of the whole group still rechecks the group.
    const present = (page: AttentionPageRead | undefined) => original ? containsOriginal(page, item, original) : containsItem(page, item);
    const live = () => !signal.aborted && readyRead() === read && present(read) && (!renewed || present(renewed));
    if (opening.current || !read || !live()) throw Error('AI_SCOPE_CHANGED');
    opening.current = { controller, current: live };
    setOpeningId(item.task.taskId);
    try {
      if (originalPage && tenantId) {
        renewed = await readAgentTaskAttention(source, { taskId: item.task.taskId }, signal, live);
        if (!live()) throw Error('AI_REVISION_CONFLICT');
        // With an independent original page, an item or task-group link needs
        // no conversation binding and cannot auto-open a different review.
        navigate(original
          ? agentTaskAttentionPath(originalPage, source, { coreId: source.coreId, tenantId, container }, item.task, original)
          : `${originalPage.path}?taskId=${encodeURIComponent(item.task.taskId)}`);
        return;
      }
      const reference = CoreAiTaskWorkspaceReferenceSchema.parse(await source.workspace(item.task.taskId, signal, live));
      if (!live() || reference.taskId !== item.task.taskId || reference.sceneCode !== item.task.sceneCode
        || reference.sceneVersion !== item.task.sceneVersion) throw Error('AI_SCOPE_CHANGED');
      // The workspace lookup may wait on another source. Confirm the exact
      // original item after it returns, just before leaving this page.
      renewed = await readAgentTaskAttention(source, { taskId: item.task.taskId }, signal, live);
      if (!live()) throw Error('AI_REVISION_CONFLICT');
      navigate(agentTaskWorkspacePath(source, reference, pages, capabilities.data, preset => canOpenConversation && capabilities.isCurrent(preset),
        page => pages.get(page.key) === page && cores.canAccess(page.coreId, page.definition.permissions)));
    } catch (error) {
      if (current() && !signal.aborted) setGeneration(++invalidation.current);
      throw error;
    } finally {
      if (opening.current?.controller === controller) {
        opening.current = null;
        if (lifetime.current) setOpeningId(null);
      }
    }
  };
  const busy = query.isFetching || openingId !== null;
  const retry = () => {
    if (!current()) return;
    // Original task policy/version changes can reject a still-unexpired
    // continuation. Restart this source instead of replaying that anchor.
    if (!cursorCurrent() || staleCursor) { restartPage(); return; }
    return query.refetch();
  };
  const originalLabel = (original: AiTaskAttentionOriginal, showId: boolean) => <DataTableText primary={text(...agentTaskAttentionLabels[original.kind])}
    secondary={original.expiresAt ? `${text('截止', 'Due')} ${new Date(original.expiresAt).toLocaleString(locale)}`
      : showId ? original.id : undefined} />;
  return <ListSection title={sourceTitle} extra={preview ? <Button type="text" size="small" disabled={busy}
    aria-label={text('刷新', 'Refresh') + ' ' + sourceTitle} icon={<RefreshCw size={14}/>} onClick={retry}/> : undefined}>
    {(restarted || cursorExpired) && <Alert type="warning"
      title={text('原事项分页已到期或变化，已从第一页重新读取', 'The work item page link expired or changed. Reading again from the first page.')} />}
    {(query.error || previousExpired || cursorExpired) && cursors.length > 1 && <Button onClick={() => movePage([firstAgentTaskPage])}>
      {text('返回第一页', 'Back to first page')}</Button>}
    <QueryState loading={query.isPending && !cursorExpired} error={query.error} onRetry={retry}>
      {query.isFetching && read && current()
        ? <p role="status">{text('正在重新核对原事项…', 'Checking original items again…')}</p>
        : expired && current() && <Alert type="warning" title={text('上次核对已到期', 'The last check has expired')}
          action={<Button onClick={retry}>{text('重新核对', 'Check again')}</Button>} />}
      {page && <>
        {(page.incomplete || needsRecheck) && <Alert type="warning" title={text('部分原事项或续页需重新核对', 'Some original items or the next page need checking')}
          action={<Button disabled={busy} onClick={retry}>{text('重试', 'Retry')}</Button>} />}
        {preview ? rows.length ? <ul className="home-business-list" aria-busy={busy}>{rows.map((item, index) => {
          const original = originalPage && !item.additionalOriginals?.length ? item.original : undefined;
          const profile = assistant.profile(source.coreId, item.task);
          const count = 1 + (item.additionalOriginals?.length ?? 0);
          return <li key={JSON.stringify([item.task.taskId, item.task.revision, item.original.kind, item.original.id, item.original.revision])}>
            <span className="home-job-icon" aria-hidden="true">{item.original.kind === "approval" ? <FileCheck2/> : <ClipboardList/>}</span>
            <div><strong>{source.sceneLabels?.[item.task.sceneCode] ? corePageText(source.sceneLabels[item.task.sceneCode], locale) : item.task.sceneCode}</strong>
              <p>{count === 1 ? text(...agentTaskAttentionLabels[item.original.kind]) : text(`${count} 项原事项待核对`, `${count} items to review`)}</p>
              <small title={item.task.taskId}>{profile ? <span className="home-item-source">
                <AssistantMark icon={profile.icon} size={16}/>{profile.name}</span> : item.task.taskId}
                {original?.expiresAt && <> · <time dateTime={original.expiresAt}>{text('截止', 'Due')} {new Date(original.expiresAt).toLocaleString(locale)}</time></>}</small>
            </div>
            <ActionButton variant={index === 0 ? "primary" : "secondary"} disabled={busy} label={original ? text('查看原事项', 'Review item') : text('打开原任务', 'Open task')}
              onAction={() => open(item, original)} />
          </li>;
        })}</ul> : <p className="agent-source-empty">{page.incomplete || needsRecheck
          ? text('本页暂无已核对的事项', 'No verified items on this page')
          : text('本页没有当前有效的原事项', 'No active original items on this page')}</p> :
        <Table<AiTaskAttentionItem> rowKey={item => item.task.taskId} pagination={false} sorting={false} dataSource={rows} refreshing={query.isFetching}
          expandable={!preview && rows.some(item => item.additionalOriginals?.length) ? {
            rowExpandable: item => Boolean(item.additionalOriginals?.length),
            expandedRowRender: item => <Table<AiTaskAttentionOriginal> rowKey={original => JSON.stringify([original.kind, original.id])}
              dataSource={aiTaskAttentionOriginals(item)} sorting={false} pagination={{ pageSize: 10, showSizeChanger: false }}
              columns={[{ key: 'original', title: text('原事项', 'Original item'), render: (_, original) => originalLabel(original, true) },
                ...(originalPage ? [{ key: 'open', title: text('操作', 'Action'), render: (_: unknown, original: AiTaskAttentionOriginal) =>
                  <ActionButton variant="secondary" disabled={busy} label={text('查看原事项', 'View original item')}
                    onAction={() => open(item, original)} /> }] : [])]} />,
          } : undefined}
          onRefresh={retry} columns={[
            { key: 'task', title: text('原任务', 'Original task'), render: (_, item) => <DataTableText
              primary={source.sceneLabels?.[item.task.sceneCode] ? corePageText(source.sceneLabels[item.task.sceneCode], locale) : item.task.sceneCode}
              secondary={item.task.taskId} /> },
            ...(!preview ? [{ key: 'status', title: text('任务状态', 'Task status'), render: (_: unknown, item: AiTaskAttentionItem) => <DataTableText
              primary={text(...statusNames[item.task.status])} secondary={new Date(item.task.updatedAt).toLocaleString(locale)} /> }] : []),
            { key: 'checkpoint', title: text('当前事项', 'Current item'), render: (_, item) => {
              const count = 1 + (item.additionalOriginals?.length ?? 0);
              return count === 1 ? originalLabel(item.original, !preview)
                : <DataTableText primary={text(`${count} 项原事项待核对`, `${count} original items need review`)} />;
            } },
            { key: 'open', title: text('操作', 'Action'), render: (_, item) => {
              const original = originalPage && !item.additionalOriginals?.length ? item.original : undefined;
              return <ActionButton variant="secondary" disabled={busy} label={original ? text('查看原事项', 'View original item')
                : text('打开原任务', 'Open original task')} onAction={() => open(item, original)} />;
            } },
          ]} locale={{ emptyText: page.incomplete || needsRecheck ? text('本页暂无已核对的事项', 'No verified items on this page')
          : text('本页没有当前有效的原事项', 'No active original items on this page') }} />}
        {!preview && (cursors.length > 1 || nextCursor) && <div className="workbench-pager">
          <Button disabled={busy || !previous || previousExpired} onClick={() => { if (previous) movePage(cursors.slice(0, -1)); }}>
            {text('上一页', 'Previous')}</Button>
          <Button disabled={busy || !nextCursor} onClick={() => {
            const latest = readyRead(), next = latest?.page.nextCursor;
            if (cursorCurrent() && latest && next && latest.continuationUntil > performance.now() && !cursors.some(value => value.cursor === next))
              movePage([...cursors, { cursor: next, until: latest.continuationUntil }]);
          }}>{text('下一页', 'Next')}</Button>
        </div>}
      </>}
    </QueryState>
  </ListSection>;
}
