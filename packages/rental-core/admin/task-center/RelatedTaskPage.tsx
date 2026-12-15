/** Closed related-task reader. Relation is selected by a trusted registered page,
 * never by URL permission claims. Metadata and optional timeline come from the
 * original Task reader; there are no model/body, approval or execution controls. */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import dayjs, { type Dayjs } from 'dayjs';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CorePage, useCorePageHost, useOriginalTaskReadExpiry, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { Alert, Button, DataTableText, Table, DatePicker, ListFilterBar, ListFilterItem, SearchField, Select } from '@rental-os/platform-admin/ui';
import { corePageText, type CorePageText } from '@rental-os/core-contracts';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { AI_TASK_STATUSES_DRAFT, bindAiTaskMetadataWindow, isAiTaskMetadataPage, projectAiTaskMetadataWindow, type AiTaskMetadataQueryDraft,
  type AiTaskMetadataWindow, type AiTaskReadRelation, type AiTaskRelatedRead } from '@rental-os/platform-contracts';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { rentalTaskSceneLabels, rentalTaskSearchScenes } from '../assistant/agent-task-scenes';
import { canKeepTaskListAnchors, firstTaskListAnchor, readTaskListLocation, taskListLocationState, taskListScope,
  type TaskListFilters } from './task-list-location';
import { useOriginalTaskPageLifetime } from './useOriginalTaskPageLifetime';

const statusLabel: Record<string, string> = { queued: '已登记', running: '运行中', waiting_input: '等待补充',
  waiting_confirmation: '等待确认', waiting_external: '等待外部核对', cancel_requested: '取消已请求',
  cancelled: '已取消', succeeded: '已完成', partially_succeeded: '部分完成', failed: '失败', pending: '已登记', unknown: '待核对' };
const relatedDetailRecheckMs = 30_000;
type RelatedDetail = { value: AiTaskRelatedRead; metadataUntil: number; timelineUntil: number };
type RelatedTaskFilters = { searchDraft: string; queryText: string; status: string; sceneCode: string;
  period: [Dayjs, Dayjs] | null; rangeError: boolean };
const sceneLabels: Readonly<Record<string, CorePageText>> = rentalTaskSceneLabels;
function collectionFilters({ queryText, status, sceneCode, period }: RelatedTaskFilters): TaskListFilters {
  return { ...(queryText ? { query: queryText } : {}), ...(status !== 'all' ? { status: status as NonNullable<TaskListFilters['status']> } : {}),
    ...(sceneCode !== 'all' ? { sceneCode } : {}), ...(period ? { createdFrom: period[0].toISOString(), createdBefore: period[1].toISOString() } : {}) };
}

function boundRelatedDetail(value: AiTaskRelatedRead, requestStarted: number): RelatedDetail {
  const { readValidity } = value;
  // Count the entire request against the server's remaining time. Browser
  // wall clock changes or a slow response cannot extend an observed grant.
  const end = (deadline: string | undefined) => requestStarted + (readValidity && deadline
    ? Math.min(relatedDetailRecheckMs, Date.parse(deadline) - Date.parse(readValidity.checkedAt)) : relatedDetailRecheckMs);
  return { value, metadataUntil: end(readValidity?.metadataUntil), timelineUntil: end(readValidity?.timelineUntil) };
}
export function RelatedTaskPage({ relation }: { relation: AiTaskReadRelation }) {
  const { session } = useRentalAssistantContext(), auth = session.useAuthStore(), host = useCorePageHost(), { t } = useAiManagementLocale();
  const location = useLocation(), [search] = useSearchParams(), requested = search.getAll('taskId');
  const taskId = requested.length === 1 && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(requested[0]) ? requested[0] : undefined;
  const visibility = useOriginalTaskPageLifetime(session);
  const identity = JSON.stringify([session.currentSessionEpoch(), auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, host.lifetimeKey]);
  const permitted = auth.sessionVerified && !!auth.token && !!auth.user && !auth.user.isSaasAdmin && !auth.user.mustChangePassword
    && !!auth.tenant?.tenantId && !!auth.currentWorkspaceId
    && host.canAccess(host.page.coreId, host.page.definition.permissions);
  return <CorePage description={t('只显示当前获授权的原任务记录。')}>
    {requested.length > 0 && !taskId ? <Alert type="warning" title={t('原任务定位无效，未读取或执行任务。')} />
      : visibility.visible && permitted ? <RelatedTaskReader key={JSON.stringify([identity, location.key, relation, taskId, visibility.revision])}
        identity={identity} relation={relation} taskId={taskId} parentCurrent={visibility.current} />
        : <Alert type="warning" title={t('当前没有任务中心读取入口权限。')} />}
  </CorePage>;
}
function RelatedTaskReader({ identity, relation, taskId, parentCurrent }: {
  identity: string; relation: AiTaskReadRelation; taskId?: string; parentCurrent(): boolean;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), host = useCorePageHost(), { t, locale } = useAiManagementLocale();
  const location = useLocation(), navigate = useNavigate(), listScope = taskListScope(session, relation);
  const [retained] = useState(() => readTaskListLocation(location.state, listScope, taskId));
  const [filters, setFilters] = useState<RelatedTaskFilters>(() => {
    const saved = retained?.filters;
    return { searchDraft: saved?.query ?? '', queryText: saved?.query ?? '', status: saved?.status ?? 'all', sceneCode: saved?.sceneCode ?? 'all',
      period: saved?.createdFrom && saved.createdBefore ? [dayjs(saved.createdFrom), dayjs(saved.createdBefore)] : null, rangeError: false };
  });
  const client = useQueryClient(), reader = useId();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const [revoked, setRevoked] = useState(false);
  const [expiryTick, setExpiryTick] = useState(0);
  const [position, setPosition] = useState(() => ({ page: (retained?.cursors.length ?? 1) - 1,
    cursors: retained?.cursors ?? [firstTaskListAnchor], generation: 0, restarted: retained?.restarted ?? false }));
  const requestedPosition = useRef(position);
  const anchor = position.cursors[position.page];
  const anchorCurrent = () => anchor.until > performance.now();
  const mounted = useRef(false), denied = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    const invalidate = () => { mounted.current = false; };
    document.addEventListener('visibilitychange', invalidate);
    return () => { invalidate(); document.removeEventListener('visibilitychange', invalidate); };
  }, []);
  const pageCurrent = () => { const auth = session.useAuthStore.getState();
    return mounted.current && parentCurrent() && auth.sessionVerified && !!auth.token && !!auth.user
      && !auth.user.isSaasAdmin && !auth.user.mustChangePassword && !!auth.tenant?.tenantId && !!auth.currentWorkspaceId
      && host.canAccess(host.page.coreId, host.page.definition.permissions)
      && identity === JSON.stringify([session.currentSessionEpoch(), auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, host.lifetimeKey]); };
  const current = () => !denied.current && pageCurrent();
  const listCurrent = () => requestedPosition.current === position && current();
  const navigateTaskList = (next: typeof position, applied: RelatedTaskFilters, target?: string, replace = false) => {
    if (!pageCurrent() || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page) return;
    const state = taskListLocationState(listScope, { filters: collectionFilters(applied),
      cursors: next.cursors, restarted: next.restarted, opened: true }, target);
    navigate(target ? `${host.page.path}?taskId=${encodeURIComponent(target)}` : host.page.path, { state, replace });
  };
  const movePage = (page: number, cursors = position.cursors, restarted = false, applied = filters) => {
    if (!listCurrent()) return;
    if (!cursors[page]) return;
    if (cursors[page].until <= performance.now() || page > 0 && !anchorCurrent()) {
      page = 0; cursors = [firstTaskListAnchor]; restarted = true;
    }
    // Retire the page before React commits the new cursor. Its late answers
    // and row handlers cannot affect the next page.
    const next = { page, cursors: cursors.slice(0, page + 1), generation: position.generation + 1, restarted };
    requestedPosition.current = next;
    setPosition(next);
    if (!taskId && !applied.rangeError && canKeepTaskListAnchors(next.cursors)) navigateTaskList(next, applied, undefined, true);
  };
  const checked = async <T,>(signal: AbortSignal, read: (signal: AbortSignal) => Promise<T>, isRequested = current) => {
    const active = AbortSignal.any([signal, session.currentSessionSignal()]);
    const live = () => !active.aborted && isRequested();
    if (!live()) throw Error('AI_SCOPE_CHANGED');
    try { const value = await read(active); if (!live()) throw Error('AI_SCOPE_CHANGED'); return value; }
    catch (error) { if (live() && conversationReadAccessDenied(error)) { denied.current = true; setRevoked(true); }
      throw error; }
  };
  const { queryText, searchDraft, status, sceneCode, period, rangeError } = filters;
  const searchSceneCodes = rentalTaskSearchScenes(queryText);
  const changeFilters = (patch: Partial<RelatedTaskFilters>) => {
    if (!listCurrent()) return;
    // Retire old row handlers and late pages before the filter state commits.
    const next = { ...filters, ...patch };
    movePage(0, [firstTaskListAnchor], false, next);
    setFilters(next);
  };
  const applySearch = (value: string) => {
    const next = value.trim().slice(0, 160);
    if (next !== queryText) changeFilters({ queryText: next });
  };
  const command: AiTaskMetadataQueryDraft = { ...collectionFilters(filters), relation, limit: 20,
    ...(searchSceneCodes.length ? { searchSceneCodes } : {}),
    ...(anchor.cursor ? { cursor: anchor.cursor } : {}) };
  const options = { retry: false as const, gcTime: 0, networkMode: 'always' as const,
    refetchOnWindowFocus: 'always' as const, refetchOnReconnect: 'always' as const,
    meta: { liveRefresh: false } };
  // Direct task links read the exact grant. A different row or a failing list
  // must not determine whether that original detail can be opened. History can
  // restore a Router key, but it cannot restore a closed reader's query.
  const listPrefix = ['related-task-history', reader, identity];
  const listKey = [...listPrefix, command, position.generation];
  const list = useQuery<AiTaskMetadataWindow>({ ...options, queryKey: listKey, enabled: !revoked && !taskId && !rangeError && anchorCurrent(),
    queryFn: ({ signal }) => checked(signal, async active => {
      if (!anchorCurrent()) throw Error('AI_REVISION_CONFLICT');
      const started = performance.now(), value = await aiTaskCenterApi.list(command, active);
      if (!anchorCurrent()) throw Error('AI_REVISION_CONFLICT');
      if (!isAiTaskMetadataPage(value, command) || value.nextCursor && position.cursors.some(item => item.cursor === value.nextCursor)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return bindAiTaskMetadataWindow(value, started, relatedDetailRecheckMs);
    }, listCurrent) });
  const restartList = () => {
    if (taskId || !listCurrent()) return;
    void client.cancelQueries({ queryKey: listKey, exact: true });
    movePage(0, [firstTaskListAnchor], true);
  };
  useOriginalTaskReadExpiry(taskId ? Infinity : anchor.until, () => { if (!anchorCurrent()) restartList(); });
  useEffect(() => {
    const failure = list.error as { code?: string; message?: string; response?: { data?: { code?: string } } } | null;
    const staleCursor = [failure?.code, failure?.response?.data?.code, failure?.message]
      .some(code => ['AI_INVALID_INPUT', 'AI_REVISION_CONFLICT'].includes(code ?? ''));
    if (position.page > 0 && staleCursor) restartList();
  }, [list.error, position]);
  const retryList = () => {
    if (taskId || rangeError || !listCurrent()) return;
    if (!anchorCurrent()) { restartList(); return; }
    return list.refetch();
  };
  const latestList = () => {
    if (!listCurrent()) return;
    const cached = client.getQueryState<AiTaskMetadataWindow>(listKey);
    return cached?.status === 'success' && cached.fetchStatus === 'idle' && !cached.error && cached.data
      ? projectAiTaskMetadataWindow(cached.data, performance.now()) : undefined;
  };
  const detailKey = ['related-task-detail', reader, identity, relation, taskId];
  const detail = useQuery<RelatedDetail>({ ...options, queryKey: detailKey, enabled: !revoked && !!taskId,
    queryFn: async ({ signal }) => {
      const started = performance.now();
      const value = await checked(signal, active => aiTaskCenterApi.relatedSnapshot(taskId!, relation, active));
      if (signal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
      return boundRelatedDetail(value, started);
    } });
  useEffect(() => {
    if (!revoked) return;
    client.removeQueries({ queryKey: listPrefix });
    client.removeQueries({ queryKey: detailKey, exact: true });
  }, [client, reader, identity, relation, revoked, taskId]);
  const listObserved = !taskId && !rangeError && list.isSuccess && !list.isFetching && listCurrent() ? list.data : undefined, now = performance.now();
  const listView = listObserved ? projectAiTaskMetadataWindow(listObserved, now) : undefined;
  const rows = listView?.items ?? [];
  // A focus or reconnect recheck may follow revocation. Do not use its
  // cached response as evidence of current access while that read is pending.
  const observed = detail.isSuccess && detail.fetchStatus === 'idle' && current() ? detail.data : undefined;
  const value = observed && observed.metadataUntil > now ? observed.value : undefined;
  const timeline = value?.timeline.state === 'available' && observed && observed.timelineUntil > now ? value.timeline : undefined;
  useEffect(() => {
    if (!value || !observed) return;
    // The visit can wait for the shared recorder lock. A later response or
    // renewal must not make that old authorization current again.
    recordRead(value.task.taskId, () => {
      const cached = client.getQueryState<RelatedDetail>(detailKey);
      return current() && observed.metadataUntil > performance.now() && cached?.status === 'success'
        && cached.fetchStatus === 'idle' && cached.data === observed;
    });
  }, [observed, value, recordRead]);
  const nextCheck = taskId ? value && observed ? Math.min(observed.metadataUntil, timeline ? observed.timelineUntil : Infinity) : Infinity
    : listView?.nextExpiry ?? Infinity;
  useEffect(() => {
    if (!Number.isFinite(nextCheck)) return;
    const expire = () => {
      if (taskId ? !current() : !listCurrent()) return;
      setExpiryTick(value => value + 1);
      const cached = client.getQueryState(taskId ? detailKey : listKey);
      if (!taskId && !anchorCurrent()) { restartList(); return; }
      if (cached?.status === 'success' && cached.data === (taskId ? observed : listObserved)
        && cached.fetchStatus === 'idle' && performance.now() >= nextCheck)
        void (taskId ? detail.refetch({ cancelRefetch: false }) : list.refetch({ cancelRefetch: false }));
    };
    const timer = window.setTimeout(expire, Math.max(1, Math.ceil(nextCheck - performance.now())));
    return () => window.clearTimeout(timer);
  }, [nextCheck, observed, listObserved, expiryTick]);
  const back = <Button onClick={() => navigateTaskList(position, filters)}>{t('返回列表')}</Button>;
  if (revoked) return <>{taskId && back}<Alert type="warning" title={t('当前读取权限已失效，原内容已清除。')}
    action={<Button onClick={() => navigateTaskList({ ...position, page: 0, cursors: [firstTaskListAnchor], restarted: position.page > 0 },
      filters, taskId, true)}>{t('重新核对权限')}</Button>} /></>;
  if (taskId) return <section aria-label={t('原任务记录')}>
    {back}
    <Button disabled={detail.isFetching} onClick={() => { if (current()) void detail.refetch(); }}>{t('重新读取')}</Button>
    {!value && detail.isFetching && <p role="status">{t('正在读取原任务')}</p>}
    {detail.error && <Alert type="warning" title={t('原任务详情当前无法读取，请重试。')} />}
    {observed && !value && !detail.isFetching && <Alert type="warning" title={locale === 'en-US'
      ? 'Read access could not be reconfirmed. Read the original task again.' : '读取权限暂未重新核对，请重新读取原任务。'} />}
    {value && <><p>{value.task.sceneCode} · {value.task.taskId} · {t(statusLabel[value.task.status] ?? value.task.status)}</p>
      {timeline ? <Table rowKey="stepId" dataSource={timeline.steps} pagination={false} sorting={false} columns={[
          { key: 'step', title: t('步骤'), render: (_, row) => `${row.runId} / ${row.sequence}` },
          { key: 'status', title: t('状态'), render: (_, row) => t(statusLabel[row.status] ?? row.status) },
        ]} /> : value.timeline.state === 'not_granted' ? <p>{locale === 'en-US'
        ? 'You can read the task summary. The timeline requires separate access.' : '可读取原任务摘要。时间线需要单独的读取权限。'}</p>
        : <Alert type="warning" title={locale === 'en-US'
          ? 'The timeline could not be verified. You can read it again.' : '时间线暂无法核对，可以重新读取。'} />}
      <p>{t('任务状态不证明业务完成。正文、业务收据及执行仍需各自原权限。')}</p></>}
  </section>;
  return <>
    <ListFilterBar>
      <ListFilterItem label={locale === 'en-US' ? 'Search tasks' : '任务搜索'} width="search" active={Boolean(queryText)}>
        <SearchField label={locale === 'en-US' ? 'Search task ID or scene' : '搜索任务编号或场景'}
          placeholder={locale === 'en-US' ? 'Task ID or scene' : '任务编号或场景'} value={searchDraft}
          onValueChange={value => { if (listCurrent()) setFilters(previous => ({ ...previous, searchDraft: value.slice(0, 160) })); }}
          onSearch={applySearch} onClear={() => { if (listCurrent()) setFilters(previous => ({ ...previous, searchDraft: '' })); applySearch(''); }} />
      </ListFilterItem>
      <ListFilterItem label={t('任务状态')} active={status !== 'all'}><Select aria-label={t('任务状态')} value={status}
        onChange={value => changeFilters({ status: String(value) })} options={[{ value: 'all', label: t('全部状态') },
          ...AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: t(statusLabel[value]) }))]} /></ListFilterItem>
      <ListFilterItem label={t('任务场景')} active={sceneCode !== 'all'}><Select aria-label={t('任务场景')} value={sceneCode}
        onChange={value => changeFilters({ sceneCode: String(value) })} options={[{ value: 'all', label: t('全部场景') },
          ...Array.from(new Set([...Object.keys(sceneLabels), ...(rows.map(row => row.sceneCode)), ...(sceneCode === 'all' ? [] : [sceneCode])]))
            .sort().map(value => ({ value, label: sceneLabels[value] ? corePageText(sceneLabels[value], locale) : value }))]} /></ListFilterItem>
      <ListFilterItem label={t('创建时间')} width="dateRange" active={period !== null}><DatePicker.RangePicker showTime allowClear value={period}
        placeholder={[t('开始时间（含）'), t('结束时间（不含）')]} onChange={value => {
          const valid = !!value?.[0]?.isValid() && !!value[1]?.isValid() && value[1].valueOf() > value[0].valueOf();
          changeFilters({ period: valid && value ? [value[0]!, value[1]!] : null, rangeError: !!value && !valid });
        }} /></ListFilterItem>
    </ListFilterBar>
    {rangeError && <Alert type="warning" title={locale === 'en-US'
      ? 'Choose a complete range with the end after the start.' : '请选择完整时间范围，结束时间须晚于开始时间。'} />}
    {position.restarted && <Alert type="warning" title={locale === 'en-US'
      ? 'The page link expired or changed. Reading again from the first page.' : '原分页依据已到期或变化，已从第一页重新读取。'} />}
    {listView?.needsRecheck && <Alert type="warning" title={locale === 'en-US'
      ? 'Some original tasks or the next page need to be checked again.' : '部分原任务或续页需重新核对。'}
      action={<Button disabled={list.isFetching} onClick={retryList}>{t('重新读取')}</Button>} />}
    {list.error ? <Alert type="warning" title={t('原任务来源读取失败，请重试。')}
      action={<>{position.page > 0 && <Button onClick={() => movePage(0, [firstTaskListAnchor])}>{t('返回第一页')}</Button>}
        <Button onClick={retryList}>{t('重新读取')}</Button></>} />
      : <Table rowKey="taskId" dataSource={rows} pagination={false} sorting={false} loading={!rangeError && list.isPending}
        locale={listView?.needsRecheck ? { emptyText: locale === 'en-US' ? 'Original tasks need to be checked again' : '待重新核对原任务' } : undefined}
        refreshing={list.isFetching} onRefresh={retryList} columns={[
          { key: 'task', title: t('任务'), render: (_, row) => <DataTableText primary={row.sceneCode} secondary={row.taskId} /> },
          { key: 'status', title: t('状态'), render: (_, row) => t(statusLabel[row.status] ?? row.status) },
          { key: 'open', title: t('操作'), render: (_, row) => <Button disabled={list.isFetching} onClick={() => {
            if (!latestList()?.items.some(item => item.taskId === row.taskId && item.revision === row.revision && item.updatedAt === row.updatedAt)) return;
            navigateTaskList(position, filters, row.taskId);
          }}>{t('查看任务')}</Button> },
        ]} />}
    <div className="workbench-pager">
      <Button disabled={!!list.error || list.isFetching || position.page === 0}
        onClick={() => { if (position.page > 0 && latestList()) movePage(position.page - 1); }}>{t('上一页')}</Button>
      <Button disabled={!!list.error || list.isFetching || !listView?.nextCursor} onClick={() => {
        const cursor = latestList()?.nextCursor;
        if (cursor && !position.cursors.some(value => value.cursor === cursor)) {
          const continuation = client.getQueryData<AiTaskMetadataWindow>(listKey)?.next;
          if (continuation?.cursor === cursor)
            movePage(position.page + 1, [...position.cursors.slice(0, position.page + 1), continuation]);
        }
      }}>{t('下一页')}</Button>
    </div>
  </>;
}
