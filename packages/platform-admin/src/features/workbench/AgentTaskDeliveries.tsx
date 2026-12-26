/** Only the full list consumes source cursors. The home preview is a separate
 * bounded read and never establishes a starting point for the list. */
import { useAssistantWork } from "./AgentResultWorkspace";
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { firstAgentTaskPage, useAgentTaskCollectionViewLink, type AgentTaskCollectionLocation, type AgentTaskPageAnchor } from './agent-task-collection-location';
import { coreOriginalReadPage, corePageKey, corePageText } from '@rental-os/core-contracts';
import { bindAiTaskPreviewWindow, isAiTaskDeliveryPage, type AiTaskDeliveryItem, type AiTaskDeliveryKind, type AiTaskDeliveryPage,
  type AiTaskDeliverySource } from '@rental-os/platform-contracts';
import { usePlatformApplication } from '../../application-context';
import { useLocale } from '../../app/locale';
import { ActionButton, Alert, ListSection } from '../../components/ui';
import { useCoreSession } from '../../core/useCoreSession';
import { useAdminRuntime, useAdminSession } from '../../runtime';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskConversationPresets, canReadAgentTaskSource, resolveAgentTaskDestination,
  type PlatformAgentTaskSource } from './agent-task-sources';
import { subscribeAgentTaskAttentionChanges } from './agent-task-attention-source';
import type { AgentTaskSourceBinding } from './agent-task-collection-scope';
import { useAgentCapabilityDirectory } from './useAgentCapabilities';
import { useAgentTaskReadExpiry } from './useAgentTaskReadExpiry';

type DeliverySource = PlatformAgentTaskSource & AiTaskDeliverySource;
type DeliveryNavigation = NonNullable<DeliverySource['deliveryNavigation']>;
type DeliveryLocation = Parameters<DeliveryNavigation['recheck']>[1];
type DeliveryRead = Awaited<ReturnType<DeliveryNavigation['readPreview']>> & ReturnType<typeof bindAiTaskPreviewWindow<AiTaskDeliveryItem>>
  & { nextCursor?: string | null };
const supportsDeliveries = (source: PlatformAgentTaskSource & Partial<AiTaskDeliverySource>): source is DeliverySource =>
  typeof source.readDeliveries === 'function';
const label: Record<AiTaskDeliveryKind, [string, string]> = {
  original_model_output: ['原分析可读', 'Original analysis available'], original_saved_output: ['原方案或草稿已核', 'Original output verified'],
  original_core_receipt: ['原业务收据已核', 'Original business receipt verified'], unresolved: ['原结果待核对', 'Original result needs checking'],
};
const openLabel: Record<DeliveryLocation['kind'], [string, string]> = {
  original_model_output: ['查看原分析', 'View original analysis'], original_saved_output: ['查看原方案或草稿', 'View original output'],
  original_core_receipt: ['查看原业务收据', 'View original business receipt'],
};

function deliveryLocationsMatch(page: AiTaskDeliveryPage, locations: readonly DeliveryLocation[]) {
  if (!Array.isArray(locations) || locations.length > page.items.length * Object.keys(openLabel).length) return false;
  const seen = new Set<string>();
  for (const location of locations) {
    if (!location || Object.keys(location).sort().join(',') !== (location.committedAt === undefined ? 'kind,query,taskId' : 'committedAt,kind,query,taskId')
      || location.committedAt !== undefined && (location.kind !== 'original_core_receipt' || typeof location.committedAt !== 'string'
        || location.committedAt.length > 40 || !Number.isFinite(Date.parse(location.committedAt)))
      || !Object.hasOwn(openLabel, location.kind)
      || !page.items.some(item => item.task.taskId === location.taskId && item.observations.some(value => value.kind === location.kind))
      || !Array.isArray(location.query) || !location.query.length || location.query.length > 4) return false;
    const key = JSON.stringify([location.taskId, location.kind]);
    if (seen.has(key)) return false;
    seen.add(key);
    const params = new URLSearchParams(), keys = new Set(['taskid', 'originaltaskattention']);
    for (const pair of location.query) {
      if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string'
        || !/^[A-Za-z][A-Za-z0-9]{0,63}$(?![\s\S])/u.test(pair[0]) || keys.has(pair[0].toLowerCase())
        || typeof pair[1] !== 'string' || !pair[1] || pair[1].length > 2048 || /[\u0000-\u001f\u007f]/u.test(pair[1])) return false;
      keys.add(pair[0].toLowerCase());
      params.set(pair[0], pair[1]);
    }
    if (params.toString().length > 4096) return false;
  }
  return true;
}

export function AgentTaskDeliveries({ readers, scopeKey, paged = false, chosen = '*', presentation }: {
  readers: readonly AgentTaskSourceBinding[]; scopeKey: string; paged?: boolean; chosen?: string; presentation?: AgentTaskCollectionLocation;
}) {
  const { locale } = useLocale(), english = locale === 'en-US';
  const available = readers.flatMap(({ source, ...binding }) => supportsDeliveries(source) ? [{ source, ...binding }] : []);
  const title = paged ? english ? 'Delivery records' : '交付记录' : english ? 'Recent results' : '最近成果';
  const { role } = useAssistantWork();
  const viewLink = useAgentTaskCollectionViewLink(chosen);
  return <section aria-label={title} className={paged ? undefined : 'home-deliveries'}>
    <div className="agent-section-heading"><h3>{title}</h3>
      {!paged && available.length > 0 && <Link {...viewLink('deliveries', role?.id)}>
        {english ? 'All deliveries' : '查看全部成果'}</Link>}</div>
    {available.map(({ source, generation, scopeCurrent, restoredPage, containerKey }) => <DeliveryList key={generation} paged={paged}
      source={source} bindingGeneration={generation} scopeCurrent={scopeCurrent} scopeKey={scopeKey} restoredPage={paged ? restoredPage : undefined}
      savePage={cursors => presentation?.savePage(corePageKey(source.coreId, source.id), source.pageId, containerKey, cursors)} />)}
    {available.length !== readers.length && <p className="agent-subtitle">{available.length
      ? (english ? 'Some sources only provide task records.' : '部分来源仅提供任务记录。')
      : (english ? 'Open an original task to check its results.' : '当前可进入原任务核对成果。')}</p>}
  </section>;
}

function DeliveryList({ source, bindingGeneration, scopeKey, scopeCurrent, paged, restoredPage, savePage }: {
  paged: boolean;
  source: DeliverySource; bindingGeneration: number; scopeKey: string; scopeCurrent(): boolean;
  restoredPage?: AgentTaskSourceBinding['restoredPage']; savePage(cursors: readonly AgentTaskPageAnchor[]): void;
}) {
  const options = usePlatformApplication(), cores = useCoreSession(), capabilities = useAgentCapabilityDirectory();
  const runtime = useAdminRuntime(), session = useAdminSession(), client = useQueryClient(), navigate = useNavigate();
  const { locale } = useLocale(), text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const userKey = JSON.stringify(session.user), pages = options.pages!, pageKey = corePageKey(source.coreId, source.pageId), page = pages.get(pageKey);
  const original = page && coreOriginalReadPage(pages, page), deliveryNavigation = source.deliveryNavigation;
  const canOpenOriginal = () => Boolean(original && page && !original.path.includes(':') && coreOriginalReadPage(pages, page) === original
    && deliveryNavigation && source.deliveryNavigation === deliveryNavigation && cores.canReadPage(original));
  const coreName = cores.data?.cores.find(entry => entry.core.id === source.coreId)?.core.name ?? source.coreId;
  const reader = useId();
  const active = useRef(false), opening = useRef<{ controller: AbortController; current(): boolean } | null>(null), generation = useRef(0);
  const rereadSource = useRef<() => void>(() => {});
  const [version, setVersion] = useState(0), [openingId, setOpeningId] = useState<string | null>(null);
  const [positions, setPositions] = useState<readonly AgentTaskPageAnchor[]>(() => restoredPage?.cursors.slice(1) ?? []);
  const [restarted, setRestarted] = useState(() => restoredPage?.restarted ?? false);
  const anchor = positions.at(-1);
  const stopOpening = () => {
    const flight = opening.current;
    if (!flight) return;
    opening.current = null;
    flight.controller.abort();
    if (active.current) setOpeningId(null);
  };
  useLayoutEffect(() => {
    active.current = true;
    // End the captured read synchronously so a batched hide/show cannot restore
    // its observations or complete an old open action after returning.
    const invalidate = () => { stopOpening(); setPositions([]); setVersion(++generation.current); };
    document.addEventListener('visibilitychange', invalidate);
    return () => { active.current = false; stopOpening();
      document.removeEventListener('visibilitychange', invalidate); };
  }, []);
  const current = () => {
    if (!active.current || document.hidden || generation.current !== version || runtime.currentSessionEpoch() !== epoch) return false;
    const live = runtime.getSession();
    return Boolean(live.sessionVerified && subjectId && tenantId && live.tenant?.tenantId === tenantId && live.user?.id === subjectId
      && !live.user.isSaasAdmin && !live.user.mustChangePassword && userKey === JSON.stringify(live.user) && page
      && pages.get(pageKey) === page && options.agentTaskSources?.includes(source)
      && scopeCurrent()
      && canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage));
  };
  const assistant = useAssistantWork(), scene = assistant.scene(source.coreId);
  const scoped = scene && deliveryNavigation?.readScenePreview && source.sceneLabels && Object.hasOwn(source.sceneLabels, scene) ? scene : undefined;
  const pageReader = paged && canOpenOriginal() ? deliveryNavigation?.readPage : undefined;
  const pageCurrent = () => current() && (!anchor || anchor.until > performance.now() && !!pageReader && canOpenOriginal());
  const queryKey = ['agent-original-delivery', scoped, reader, scopeKey, source.coreId, source.id, bindingGeneration, version, !!pageReader];
  const query = useQuery<DeliveryRead>({ queryKey, enabled: !anchor || !!pageReader && anchor.until > performance.now(),
    retry: false, gcTime: 0, networkMode: 'always', refetchOnWindowFocus: 'always', structuralSharing: false,
    refetchOnReconnect: 'always', meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const readSignal = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      if (readSignal.aborted || !pageCurrent()) throw Error('AI_SCOPE_CHANGED');
      const started = performance.now();
      const window = pageReader ? await pageReader({ ...(scoped && { sceneCode: scoped }), ...(anchor && { cursor: anchor.cursor }) }, readSignal, pageCurrent) : undefined;
      if (pageReader && (!window || !canOpenOriginal())) throw Error('AI_RESOURCE_UNAVAILABLE');
      const { page, locations } = window ?? (deliveryNavigation && canOpenOriginal() ? scoped && deliveryNavigation.readScenePreview ? await deliveryNavigation.readScenePreview(scoped, readSignal, current)
        : await deliveryNavigation.readPreview(readSignal, current)
        : { page: await source.readDeliveries(readSignal, current), locations: [] });
      if (readSignal.aborted || !pageCurrent()) throw Error('AI_SCOPE_CHANGED');
      const nextCursor = window?.nextCursor;
      if (pageReader && nextCursor !== null && (!nextCursor || typeof nextCursor !== 'string' || nextCursor.length > 512
        || !page?.hasMore || positions.some(position => position.cursor === nextCursor))) throw Error('AI_REVISION_CONFLICT');
      if (!isAiTaskDeliveryPage(page) || !deliveryLocationsMatch(page, locations)
        || scoped && canOpenOriginal() && page.items.some(item => item.task.sceneCode !== scoped)) throw Error('AI_RESOURCE_UNAVAILABLE');
      const observed = bindAiTaskPreviewWindow(page, started, AGENT_TASK_METADATA_READ_WINDOW_MS);
      if (observed.until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
      return { page, locations, ...observed, nextCursor };
    } });
  const move = (next: readonly AgentTaskPageAnchor[], reset = false) => {
    if (!active.current || generation.current !== version || (!reset && !current())) return;
    stopOpening();
    setPositions(next);
    setRestarted(reset);
    setVersion(++generation.current);
    savePage([firstAgentTaskPage, ...next]);
    void client.cancelQueries({ queryKey, exact: true });
  };
  useLayoutEffect(() => { if (restoredPage?.restarted) savePage([firstAgentTaskPage]); }, []);
  const failure = query.error as { code?: string; message?: string; response?: {data?: {code?: string}} } | null;
  const code = failure?.response?.data?.code ?? failure?.code ?? failure?.message;
  useLayoutEffect(() => {
    if (anchor && (!pageReader || anchor.until <= performance.now() || code === 'AI_REVISION_CONFLICT' || code === 'AI_INVALID_INPUT'))
      move([], true);
  }, [anchor, pageReader, code]);
  useAgentTaskReadExpiry(anchor?.until ?? Infinity, () => { if (anchor && anchor.until <= performance.now()) move([], true); });
  useLayoutEffect(() => {
    rereadSource.current = () => {
      if (!current()) return;
      // An original receipt or policy change invalidates this observation
      // and any in-flight navigation before the replacement read starts.
      move([]);
    };
  });
  useLayoutEffect(() => subscribeAgentTaskAttentionChanges(source, () => rereadSource.current()),
    [source, scopeKey, bindingGeneration, epoch, userKey]);
  const read = query.isSuccess ? query.data : undefined;
  const now = performance.now(), expired = read !== undefined && read.until <= now;
  const data = read && !expired && !query.isFetching && pageCurrent() ? read : undefined;

  const records = data?.records.filter(record => record.until > now) ?? [];
  const hasMore = !!data?.page.hasMore && data.continuationUntil > now;
  // Keep original item identity for navigation. Only matching observations
  // contribute the displayed time, labels and direct receipt actions.
  const visible = records.filter(({ item }) => assistant.includes(source.coreId, item.task)
    && (!assistant.term || [item.task.taskId, item.task.sceneCode,
      source.sceneLabels?.[item.task.sceneCode] && corePageText(source.sceneLabels[item.task.sceneCode], locale)]
      .some(value => value?.toLowerCase().includes(assistant.term!.toLowerCase()))))
    .map(({ item }) => ({ item, observations: item.observations.filter(value =>
      (!assistant.kind || assistant.kind === value.kind) && (!assistant.from || Date.parse(value.observedAt) >= assistant.from)) }))
    .filter(entry => entry.observations.length);
  const visibleNow = useRef(visible);
  useLayoutEffect(() => { visibleNow.current = visible; });
  const needsRecheck = !!data && (records.length !== data.records.length || hasMore !== data.page.hasMore);
  const nextDeadline = Math.min(data?.until ?? Infinity, ...records.map(record => record.until),
    data && hasMore ? data.continuationUntil : Infinity);
  useAgentTaskReadExpiry(nextDeadline, () => {
    if (opening.current && !opening.current.current()) stopOpening();
  });
  useLayoutEffect(() => { if (opening.current && !opening.current.current()) stopOpening(); });
  const retry = async () => { if (current()) await query.refetch({ throwOnError: true }); };
  const open = async (item: AiTaskDeliveryItem, location?: DeliveryLocation) => {
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
    const valid = () => {
      const cached = client.getQueryState<DeliveryRead>(queryKey);
      return Boolean(!signal.aborted && pageCurrent() && cached?.status === 'success' && cached.fetchStatus === 'idle'
        && visibleNow.current.some(row => row.item === item && (!location || row.observations.some(o => o.kind === location.kind)))
        && read && read.until > performance.now() && cached.data === read
        && read.records.some(record => record.item === item && record.until > performance.now())
        && (!location || location.taskId === item.task.taskId && read.locations.includes(location) && canOpenOriginal()));
    };
    if (opening.current || !read || !valid()) throw Error('AI_SCOPE_CHANGED');
    opening.current = { controller, current: valid };
    setOpeningId(item.task.taskId);
    try {
      if (location) {
        if (!original || !deliveryNavigation) throw Error('AI_ACCESS_DENIED');
        await deliveryNavigation.recheck(item.task, location, signal, valid);
        if (!valid()) throw Error('AI_SCOPE_CHANGED');
        const search = new URLSearchParams({ taskId: item.task.taskId });
        for (const [key, value] of location.query) search.set(key, value);
        navigate(`${original.path}?${search}`);
        return;
      }
      const destination = await resolveAgentTaskDestination(source, item.task, { pages, presets: agentTaskConversationPresets(options, capabilities.data),
        isCapabilityCurrent: capabilities.isCurrent, canReadPage: cores.canReadPage, subjectId, signal, current: valid });
      if (!valid()) throw Error('AI_SCOPE_CHANGED');
      navigate(destination());
    } catch (error) {
      if (current() && !signal.aborted) {
        const reason = error as { code?: string; message?: string; response?: { data?: { code?: string } } } | null;
        if (anchor && (reason?.response?.data?.code ?? reason?.code ?? reason?.message) === 'AI_REVISION_CONFLICT') move([], true);
        else setVersion(++generation.current);
      }
      throw error;
    } finally {
      if (opening.current?.controller === controller) {
        opening.current = null;
        if (active.current) setOpeningId(null);
      }
    }
  };
  return <ListSection title={coreName}>
    {restarted && <p role="status">{text('原分页已变化，已从第一页重新读取。', 'The original page changed. Restarted at the first page.')}</p>}
    {(query.isPending || !data && query.isFetching) && <p className="agent-source-empty" role="status">{text('正在核对原交付', 'Checking original deliveries')}</p>}
    {query.error && <Alert type="warning" title={text('此来源的原交付暂无法读取', 'This source’s original deliveries are unavailable')}
      action={<ActionButton variant="secondary" label={text('重试', 'Retry')} onAction={retry} />} />}
    {expired && current() && !query.isFetching && <Alert type="warning" title={text('上次核对已到期', 'The last check has expired')}
      action={<ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={retry} />} />}
    {data && <>
      {data.page.incomplete && !needsRecheck && <Alert type="warning" title={text('部分成果暂时无法核对', 'Some deliveries could not be verified')}
        action={<ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={retry} />} />}
      {needsRecheck && <Alert type="warning" title={text('部分原交付或覆盖范围需重新核对', 'Some original deliveries or their coverage need checking')}
        action={<ActionButton variant="secondary" disabled={query.isFetching} label={text('重新核对', 'Check again')} onAction={retry} />} />}
      {visible.length > 0 ? <ul className="agent-work-list">{(paged ? visible : visible.slice(0, 3)).map(({ item, observations }) => <li key={item.task.taskId}>
        {!paged && <img alt="" src={observations.some(o => o.kind === "original_core_receipt") ? "/brand/preview-sheet.svg"
          : observations.some(o => o.kind === "original_model_output") ? "/brand/preview-chart.svg" : "/brand/preview-map.svg"} />}
        <div><span>{assistant.label(source.coreId, item.task) && assistant.label(source.coreId, item.task) + " · "}{source.sceneLabels?.[item.task.sceneCode] ? corePageText(source.sceneLabels[item.task.sceneCode], locale) : item.task.sceneCode}</span>
          <p>{text('原任务', 'Original task')} <code>{item.task.taskId}</code></p>
          <p>{observations.map(value => text(...label[value.kind])).join(' · ')}</p>
          <p>{text('核对时间', 'Checked at')} {new Date(Math.max(...observations.map(value => Date.parse(value.observedAt)))).toLocaleString(locale)}</p></div>
        <div className="agent-source-actions" style={{ flexWrap: 'wrap' }}>
          {canOpenOriginal() && data.locations.filter(location => location.taskId === item.task.taskId
            && observations.some(o => o.kind === location.kind)).map(location =>
            <ActionButton key={location.kind} variant="secondary" disabled={openingId !== null || query.isFetching}
              label={text(...openLabel[location.kind])} onAction={() => open(item, location)} />)}
          <ActionButton variant="secondary" disabled={openingId !== null || query.isFetching} label={text('打开原任务', 'Open original task')}
            onAction={() => open(item)} />
        </div></li>)}</ul>
        : !needsRecheck && !data.page.incomplete && <p className="agent-source-empty">{hasMore && data.nextCursor
          ? text('本页没有匹配的成果，可以继续查看下一页。', 'No matching results on this page. You can check the next page.')
          : text('本次读取没有匹配的已核交付', 'No matching deliveries in this set.')}</p>}
      {hasMore && !data.nextCursor && <p className="agent-subtitle">{text('此处显示最近核对的记录，更多原记录可在我的任务查看。',
        'This preview checks a limited set. Open My tasks for the full authorized history.')}</p>}
    </>}
    {pageReader && (anchor || data?.nextCursor) && <div className="workbench-pager" aria-label={text('成果分页', 'Delivery pages')}>
      <ActionButton variant="secondary" disabled={!anchor || query.isFetching || openingId !== null}
        label={text('上一页', 'Previous')} onAction={async () => {
          const prior = positions.at(-2);
          if (prior && prior.until <= performance.now()) move([], true);
          else if (anchor) move(positions.slice(0, -1));
        }} />
      <span>{text('第 ' + (positions.length + 1) + ' 页', 'Page ' + (positions.length + 1))}</span>
      <ActionButton variant="secondary" label={text('下一页', 'Next')}
        disabled={!hasMore || !data?.nextCursor || query.isFetching || openingId !== null}
        onAction={async () => {
          if (!data?.nextCursor || !pageCurrent() || client.getQueryData(queryKey) !== data
            || Math.min(data.until, data.continuationUntil) <= performance.now()) return;
          move([...positions, { cursor: data.nextCursor, until: Math.min(data.until, data.continuationUntil) }]);
        }} />
    </div>}
  </ListSection>;
}
