/** The home preview displays only reauthorized original observations. Task
 * status remains separate from result readability and Core receipt evidence. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { coreOriginalReadPage, corePageKey, corePageText } from '@rental-os/core-contracts';
import { AI_TASK_DELIVERY_WINDOW, bindAiTaskMetadataWindow, bindAiTaskPreviewWindow, isAiTaskDeliveryPage, isAiTaskMetadataPage,
  type AiTaskDeliveryItem, type AiTaskDeliveryKind, type AiTaskDeliveryPage,
  type AiTaskDeliverySource } from '@rental-os/platform-contracts';
import { usePlatformApplication } from '../../application-context';
import { useLocale } from '../../app/locale';
import { ActionButton, Alert, ListSection, Select } from '../../components/ui';
import { useCoreSession } from '../../core/useCoreSession';
import { isTransientRefreshError, useAdminRuntime, useAdminSession } from '../../runtime';
import { AGENT_TASK_METADATA_READ_WINDOW_MS, agentTaskConversationPresets, agentTaskSourceIsInitiatorOnly, agentTaskSourceReadFailure,
  canReadAgentTaskSource, resolveAgentTaskDestination,
  type PlatformAgentTaskSource } from './agent-task-sources';
import { subscribeAgentTaskAttentionChanges } from './agent-task-attention-source';
import type { AgentTaskSourceBinding } from './agent-task-collection-scope';
import { useAgentCapabilityDirectory } from './useAgentCapabilities';
import { useAgentTaskReadExpiry } from './useAgentTaskReadExpiry';
import { useAgentTaskLabels } from './useAgentTaskLabels';

type DeliverySource = PlatformAgentTaskSource & AiTaskDeliverySource;
type DeliveryNavigation = NonNullable<DeliverySource['deliveryNavigation']>;
type SceneNavigation = DeliveryNavigation & {
  readScenePreview(sceneCode: string, signal: AbortSignal, current: () => boolean): ReturnType<DeliveryNavigation['readPreview']>;
};
export function supportsDeliveryScene(value: DeliveryNavigation | undefined): value is SceneNavigation {
  return typeof (value as Partial<SceneNavigation> | undefined)?.readScenePreview === 'function';
}
type DeliveryLocation = Parameters<DeliveryNavigation['recheck']>[1];
type DeliveryRead = ReturnType<typeof bindAiTaskPreviewWindow<AiTaskDeliveryItem>> & {
  navigation: DeliveryNavigation | undefined; locations: readonly DeliveryLocation[]; incomplete: boolean; hasMore: boolean;
};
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

function readDeliveryQuery(query: unknown): DeliveryLocation['query'] | undefined {
  if (!Array.isArray(query) || !query.length || query.length > 4) return;
  const keys = new Set(['taskid']), pairs: [string, string][] = [];
  for (const pair of query) {
    if (!Array.isArray(pair) || pair.length !== 2) return;
    const [key, value] = pair;
    if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,63}$(?![\s\S])/u.test(key) || keys.has(key.toLowerCase())
      || typeof value !== 'string' || !value || value.length > 2048 || /[\u0000-\u001f\u007f]/u.test(value)) return;
    keys.add(key.toLowerCase());
    pairs.push([key, value]);
  }
  return new URLSearchParams(pairs).toString().length <= 4096 ? pairs : undefined;
}

function readCommittedAt(value: unknown, observedAt: string): string | undefined {
  if (typeof value !== 'string' || value.length !== 24) return;
  const instant = Date.parse(value);
  if (Number.isFinite(instant) && instant <= Date.parse(observedAt) && new Date(instant).toISOString() === value) return value;
}

function readDeliveryLocations(page: AiTaskDeliveryPage, candidates: unknown) {
  const locations = new Map<string, DeliveryLocation | undefined>();
  let incompleteLocations = false;
  if (!Array.isArray(candidates) || candidates.length > AI_TASK_DELIVERY_WINDOW * Object.keys(openLabel).length)
    return { locations: [], incompleteLocations: true };
  for (const candidate of candidates as readonly unknown[]) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) { incompleteLocations = true; continue; }
    const { taskId, kind, query, committedAt } = candidate as Record<string, unknown>;
    const observation = page.items.find(item => item.task.taskId === taskId)?.observations.find(value => value.kind === kind);
    if (typeof taskId !== 'string' || (kind !== 'original_core_receipt' && kind !== 'original_model_output' && kind !== 'original_saved_output')
      || !observation) {
      incompleteLocations = true;
      continue;
    }
    const key = JSON.stringify([taskId, kind]);
    const keys = Object.keys(candidate).sort().join(',');
    const hasTime = kind === 'original_core_receipt' && keys === 'committedAt,kind,query,taskId';
    const params = (keys === 'kind,query,taskId' || hasTime) ? readDeliveryQuery(query) : undefined;
    // A second claim for the same observation makes both links ambiguous,
    // even when one of them has a malformed query.
    if (locations.has(key) || !params) { locations.set(key, undefined); incompleteLocations = true; continue; }
    if (kind === 'original_core_receipt') {
      const time = hasTime ? readCommittedAt(committedAt, observation.observedAt) : undefined;
      if (hasTime && !time) incompleteLocations = true;
      locations.set(key, { taskId, kind, query: params, ...(time && { committedAt: time }) });
    } else locations.set(key, { taskId, kind, query: params });
  }
  return { locations: [...locations.values()].filter(value => value !== undefined), incompleteLocations };
}

function canRecheckDeliveryTask(error: unknown) {
  const failure = error as { name?: string; code?: string; message?: string; response?: { status?: number; data?: { code?: string } } } | null;
  const status = failure?.response?.status;
  const codes = [failure?.response?.data?.code, failure?.code, failure?.message];
  if (status === 401 || status === 429 || failure?.name === 'AbortError'
    || codes.some(code => code === 'AI_SCOPE_CHANGED' || code === 'ERR_CANCELED')) return false;
  return status === 403 || status === 404 || status === 409 || status === 410 || codes.includes('AI_ACCESS_DENIED')
    || codes.includes('AI_REVISION_CONFLICT') || codes.includes('AI_RESOURCE_UNAVAILABLE') || codes.includes('AI_STORAGE_UNAVAILABLE')
    || isTransientRefreshError(error);
}

async function recheckDeliveryTask(source: DeliverySource, task: AiTaskDeliveryItem['task'], subjectId: string | undefined,
  signal: AbortSignal, current: () => boolean): Promise<{ until: number } | 'withdraw' | undefined> {
  const ownerOnly = agentTaskSourceIsInitiatorOnly(source);
  if (signal.aborted || !current() || ownerOnly && !subjectId) return;
  const request = { taskIds: [task.taskId], limit: 1, ...(ownerOnly ? { initiatorId: subjectId } : {}) };
  const started = performance.now(), page = await source.list(request, signal, current);
  if (signal.aborted || !current() || !isAiTaskMetadataPage(page, request) || page.nextCursor !== null) return;
  const [record] = bindAiTaskMetadataWindow(page, started, AGENT_TASK_METADATA_READ_WINDOW_MS).records;
  if (!record) return 'withdraw';
  if (!(record.until > performance.now())) return;
  if (record.task.taskId === task.taskId && record.task.revision === task.revision
    && record.task.status === task.status && record.task.sceneCode === task.sceneCode && record.task.sceneVersion === task.sceneVersion
    && record.task.createdAt === task.createdAt && record.task.updatedAt === task.updatedAt && record.task.cancelRequestedAt === task.cancelRequestedAt)
    return { until: record.until };
  return 'withdraw';
}

export function AgentTaskDeliveries({ readers, scopeKey }: { readers: readonly AgentTaskSourceBinding[]; scopeKey: string }) {
  const { locale } = useLocale(), english = locale === 'en-US';
  const available = readers.flatMap(({ source, ...binding }) => supportsDeliveries(source) ? [{ source, ...binding }] : []);
  const title = english ? 'Recent deliveries' : '最近交付';
  return <section aria-label={title}>
    <div className="agent-section-heading"><h3>{title}</h3></div>
    {available.map(({ source, generation, scopeCurrent }) => <DeliveryList key={generation} source={source} bindingGeneration={generation}
      scopeCurrent={scopeCurrent} scopeKey={scopeKey} />)}
    {available.length !== readers.length && <p className="agent-subtitle">{available.length
      ? (english ? 'Some sources only provide task records.' : '部分来源仅提供任务记录。')
      : (english ? 'Open an original task to check its results.' : '当前可进入原任务核对成果。')}</p>}
  </section>;
}

function DeliveryList({ source, bindingGeneration, scopeKey, scopeCurrent }: {
  source: DeliverySource; bindingGeneration: number; scopeKey: string; scopeCurrent(): boolean;
}) {
  const { locale } = useLocale();
  const [scene, setScene] = useState('');
  const applied = useRef('');
  const labels = source.sceneLabels;
  const options = supportsDeliveryScene(source.deliveryNavigation) && labels ? Object.entries(labels) : [];
  const label = locale === 'en-US' ? 'Original delivery scene' : '成果原场景';
  return <>
    {(options.length > 0 || scene) && <Select aria-label={label} value={scene} onChange={value => {
      if (applied.current !== scene || !scopeCurrent() || value && !options.some(([code]) => code === value)) return;
      applied.current = value; setScene(value);
    }} options={[{ value: '', label: locale === 'en-US' ? 'All scenes' : '全部场景' },
      ...options.map(([value, name]) => ({ value, label: corePageText(name, locale) }))]} />}
    <DeliveryReader key={scene} source={source} bindingGeneration={bindingGeneration} scopeKey={scopeKey} scene={scene}
      scopeCurrent={() => applied.current === scene && scopeCurrent()} />
  </>;
}

function DeliveryReader({ source, bindingGeneration, scopeKey, scopeCurrent, scene }: {
  scene: string;
  source: DeliverySource; bindingGeneration: number; scopeKey: string; scopeCurrent(): boolean;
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
  const [recheckingTask, setRecheckingTask] = useState<AiTaskDeliveryItem>();
  const finishOpening = () => { if (active.current) { setOpeningId(null); setRecheckingTask(undefined); } };
  const stopOpening = () => {
    const flight = opening.current;
    if (!flight) return;
    opening.current = null;
    flight.controller.abort();
    finishOpening();
  };
  useLayoutEffect(() => {
    active.current = true;
    // End the captured read synchronously so a batched hide/show cannot restore
    // its observations or complete an old open action after returning.
    const invalidate = () => { stopOpening(); setVersion(++generation.current); };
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
  const queryKey = ['agent-original-delivery', reader, scopeKey, source.coreId, source.id, bindingGeneration, scene, version];
  const query = useQuery<DeliveryRead>({ queryKey, retry: false, gcTime: 0, structuralSharing: false, networkMode: 'always', refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always', meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const readSignal = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      if (readSignal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
      const started = performance.now();
      const navigation = canOpenOriginal() ? deliveryNavigation : undefined;
      // No client-side slicing of a generic preview. The source applies the
      // exact scene before its candidate limit and again at reauthorization.
      const readScene = async () => {
        if (!supportsDeliveryScene(deliveryNavigation) || !Object.prototype.hasOwnProperty.call(source.sceneLabels ?? {}, scene))
          throw Error('AI_RESOURCE_UNAVAILABLE');
        return deliveryNavigation.readScenePreview(scene, readSignal, current);
      };
      const { page, locations } = scene ? await readScene() : navigation ? await navigation.readPreview(readSignal, current)
        : { page: await source.readDeliveries(readSignal, current), locations: [] };
      if (readSignal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
      if (!isAiTaskDeliveryPage(page) || scene && page.items.some(item => item.task.sceneCode !== scene)) throw Error('AI_RESOURCE_UNAVAILABLE');
      const observed = bindAiTaskPreviewWindow(page, started, AGENT_TASK_METADATA_READ_WINDOW_MS);
      if (observed.until <= performance.now()) throw Error('AI_RESOURCE_UNAVAILABLE');
      const links = readDeliveryLocations(page, locations);
      return { navigation, locations: links.locations, incomplete: page.incomplete || links.incompleteLocations, hasMore: page.hasMore, ...observed };
    } });
  useLayoutEffect(() => {
    rereadSource.current = () => {
      if (!current()) return;
      // An original receipt or policy change invalidates this observation
      // and any in-flight navigation before the replacement read starts.
      stopOpening();
      setVersion(++generation.current);
      void client.cancelQueries({ queryKey, exact: true });
    };
  });
  useLayoutEffect(() => subscribeAgentTaskAttentionChanges(source, () => rereadSource.current()),
    [source, scopeKey, bindingGeneration, epoch, userKey]);
  const read = query.isSuccess ? query.data : undefined;
  const now = performance.now(), expired = read !== undefined && read.until <= now;
  const data = read && !expired && !query.isFetching && current() ? read : undefined;
  const records = data?.records.filter(record => record.until > now) ?? [];
  const visibleRecords = records.filter(record => record.item !== recheckingTask);
  const [names] = useAgentTaskLabels([data ? { key: source.id, source, observation: data,
    records: visibleRecords.map(({ item, until }) => ({ task: item.task, until })), current: () => {
      const cached = client.getQueryState<DeliveryRead>(queryKey);
      return current() && data.until > performance.now() && cached?.status === 'success'
        && cached.fetchStatus === 'idle' && cached.data === data;
    } } : undefined]);
  const hasMore = !!data?.hasMore && data.continuationUntil > now;
  const needsRecheck = !!data && (records.length !== data.records.length || hasMore !== data.hasMore);
  const exactLinksCurrent = !!data?.navigation && data.navigation === deliveryNavigation && canOpenOriginal();
  const partial = !!data && (data.incomplete || data.locations.length > 0 && !exactLinksCurrent);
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
      return Boolean(!signal.aborted && current() && cached?.status === 'success' && cached.fetchStatus === 'idle'
        && read && read.until > performance.now() && cached.data === read
        && read.records.some(record => record.item === item && record.until > performance.now())
        && (!location || location.taskId === item.task.taskId && read.locations.includes(location)
          && read.navigation === deliveryNavigation && canOpenOriginal()));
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
      if (location && valid() && canRecheckDeliveryTask(error)) {
        // A receipt or result can be denied independently of Task metadata.
        // Hide this Task while the same source checks that distinction.
        setRecheckingTask(item);
        const checked = await recheckDeliveryTask(source, item.task, subjectId, signal, valid).catch(() => undefined);
        if (checked && valid()) {
          const until = checked === 'withdraw' ? 0 : checked.until;
          const observations = until > performance.now() ? item.observations.filter(value => value.kind !== location.kind) : [];
          // Do not replace a newer preview or extend a previous read window.
          client.setQueryData<DeliveryRead>(queryKey, value => value === read ? { ...read, incomplete: true,
            records: read.records.flatMap(record => record.item !== item ? [record]
              : observations.length ? [{ item: { ...item, observations }, until: Math.min(record.until, until) }] : []),
            locations: read.locations.filter(link => link.taskId !== item.task.taskId || (observations.length > 0 && link !== location)),
          } : value);
          throw error;
        }
      }
      if (opening.current?.controller === controller && current() && !signal.aborted) setVersion(++generation.current);
      throw error;
    } finally {
      if (opening.current?.controller === controller) {
        opening.current = null;
        finishOpening();
      }
    }
  };
  const readFailure = query.fetchStatus === 'idle' && query.error && current() ? agentTaskSourceReadFailure(source, query.error) : undefined;
  return <ListSection title={coreName}>
    {(query.isPending || !data && query.isFetching) && <p className="agent-source-empty" role="status">{text('正在核对原交付', 'Checking original deliveries')}</p>}
    {readFailure === 'denied' && <Alert type="warning"
      title={text('当前无权读取此来源的原交付', 'Original deliveries from this source are not accessible')} />}
    {readFailure === 'not_configured' && <Alert type="info"
      title={text('当前业务未接入此原交付来源', 'This original delivery source is not connected in the current business scope')} />}
    {readFailure === 'failed' && <Alert type="warning" title={text('此来源的原交付暂无法读取', 'This source’s original deliveries are unavailable')}
      action={<ActionButton variant="secondary" label={text('重试', 'Retry')} onAction={retry} />} />}
    {expired && current() && !query.isFetching && <Alert type="warning" title={text('上次核对已到期', 'The last check has expired')}
      action={<ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={retry} />} />}
    {data && <>
      {recheckingTask && <p role="status">{text('正在重新核对相关原任务…', 'Checking access to the original task again…')}</p>}
      {(partial || needsRecheck) && <Alert type="warning" title={partial
        ? text('部分原交付或链接暂无法核对', 'Some original deliveries or links could not be verified')
        : text('部分原交付或覆盖范围需重新核对', 'Some original deliveries or their coverage need checking')}
        action={<ActionButton variant="secondary" disabled={query.isFetching} label={text('重新核对', 'Check again')} onAction={retry} />} />}
      {names.incomplete && <Alert type="warning" title={text('部分原任务名称暂无法读取', 'Some original task names are unavailable')}
        action={<ActionButton variant="secondary" label={text('重试名称读取', 'Retry names')} onAction={names.retry} />} />}
      {visibleRecords.length > 0 ? <ul className="agent-work-list">{visibleRecords.map(({ item }) => {
        const taskLocations = exactLinksCurrent ? data.locations.filter(location => location.taskId === item.task.taskId) : [];
        const committedAt = taskLocations.find(location => location.kind === 'original_core_receipt')?.committedAt;
        const hasReceipt = item.observations.some(value => value.kind === 'original_core_receipt');
        return <li key={item.task.taskId}>
          <div><span>{names.label(item.task)
            ?? (source.sceneLabels?.[item.task.sceneCode] ? corePageText(source.sceneLabels[item.task.sceneCode], locale) : item.task.sceneCode)}</span>
            <p>{text('原任务', 'Original task')} <code>{item.task.taskId}</code></p>
            <p>{item.observations.map(value => text(...label[value.kind])).join(' · ')}</p>
            {hasReceipt && (committedAt
              ? <p>{text('业务提交时间', 'Business committed at')} <time dateTime={committedAt}>{new Date(committedAt).toLocaleString(locale)}</time></p>
              : <p>{text('暂无可核对的原业务提交时间', 'Original business commit time could not be verified')}</p>)}
            <p>{text('核对时间', 'Checked at')} {new Date(Math.max(...item.observations.map(value => Date.parse(value.observedAt)))).toLocaleString(locale)}</p></div>
          <div className="agent-source-actions" style={{ flexWrap: 'wrap' }}>
            {taskLocations.map(location =>
              <ActionButton key={location.kind} variant="secondary" disabled={openingId !== null || query.isFetching}
                label={text(...openLabel[location.kind])} onAction={() => open(item, location)} />)}
            <ActionButton variant="secondary" disabled={openingId !== null || query.isFetching} label={text('打开原任务', 'Open original task')}
              onAction={() => open(item)} />
          </div>
        </li>;
      })}</ul>
        : !needsRecheck && !partial && !recheckingTask && <p className="agent-source-empty">{hasMore
          ? text('本次预览范围内未核到可展示的原交付', 'No original deliveries were verified within this preview')
          : text('本次未核到可展示的原交付', 'No original deliveries were verified in this check')}</p>}
      {hasMore && <p className="agent-subtitle">{text('首页只核对有限范围，可在“我的任务”继续查看获权原记录。',
        'This preview covers a limited range. Open My tasks to check other authorized records.')}</p>}
    </>}
  </ListSection>;
}
