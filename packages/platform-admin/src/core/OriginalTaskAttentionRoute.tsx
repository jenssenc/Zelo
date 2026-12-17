/** Locate one pending item or its exact original record. The URL never supplies
 * work data, and this route never mounts approval or execution controls. */
import { useContext, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { corePageKey, corePageText } from '@rental-os/core-contracts';
import type { AiTaskAttentionItem, AiTaskAttentionOriginal } from '@rental-os/platform-contracts';
import { PlatformApplicationContext } from '../application-context';
import { useLocale } from '../app/locale';
import { QueryState } from '../components/QueryState';
import { ActionButton, Alert, Button, DataTableText, ListSection } from '../components/ui';
import { AGENT_TASK_ATTENTION_PARAM, agentTaskAttentionLabels, agentTaskAttentionPage, sameAttentionTask, isUnexpiredAgentTaskAttention, parseAgentTaskAttentionLocator,
  readAgentTaskAttention, subscribeAgentTaskAttentionChanges, supportsAgentTaskAttention, type AgentAttentionSource,
  type AgentTaskAttentionLocator } from '../features/workbench/agent-task-attention-source';
import { agentTaskContainerKeyForCore, agentTaskSourceReadFailure, canReadAgentTaskSource } from '../features/workbench/agent-task-sources';
import { useAgentTaskReadExpiry } from '../features/workbench/useAgentTaskReadExpiry';
import { useAdminRuntime, useAdminSession } from '../runtime';
import { CorePage, useCorePageHost } from './CorePage';
import { useCoreSession } from './useCoreSession';
import { useOriginalTaskReadLifetime } from './useOriginalTaskReadLifetime';
import { useOriginalTaskReadRecorder } from './useOriginalTaskReadRecorder';

const attentionIdentityTokens = new WeakMap<object, number>();
let nextAttentionIdentityToken = 0;
function attentionIdentityToken(value: object | undefined): number {
  if (!value) return 0;
  let token = attentionIdentityTokens.get(value);
  if (token === undefined) { token = ++nextAttentionIdentityToken; attentionIdentityTokens.set(value, token); }
  return token;
}

type ItemDestination = { kind: 'record' | 'focused_management'; path: string };

export function OriginalTaskAttentionRoute({ search, routeCurrent }: { search: string; routeCurrent: () => boolean }) {
  const app = useContext(PlatformApplicationContext), host = useCorePageHost(), cores = useCoreSession();
  const runtime = useAdminRuntime(), session = useAdminSession(), { locale } = useLocale();
  const lifetime = useOriginalTaskReadLifetime(runtime);
  const en = locale === 'en-US', text = (zh: string, english: string) => en ? english : zh;
  const [scopeRetry, setScopeRetry] = useState(0);
  const [, refreshScopeFailure] = useState(0);
  const locator = parseAgentTaskAttentionLocator(new URLSearchParams(search));
  const { page, pages } = host;
  const source = locator && app?.agentTaskSources?.find(value => value.coreId === locator.scope.coreId && value.id === locator.sourceId);
  const registered = source && pages.get(corePageKey(source.coreId, source.pageId));
  const sourceGeneration = source && supportsAgentTaskAttention(source) ? JSON.stringify([
    attentionIdentityToken(source), attentionIdentityToken(source.readAttention), attentionIdentityToken(source.attentionKinds),
    attentionIdentityToken(source.taskAttentionRecordQuery), attentionIdentityToken(source.taskAttentionManagementQuery),
    source.coreId, source.id, source.pageId, source.attentionKinds, source.approvalWhileRunning, source.relations ?? [],
  ]) : '';
  const registeredGeneration = registered ? JSON.stringify([attentionIdentityToken(registered), registered.path,
    registered.definition.purpose, registered.definition.permissions]) : '';
  const routePageGeneration = JSON.stringify([attentionIdentityToken(page), page.path,
    page.definition.purpose, page.definition.permissions]);
  const coreScope = cores.data?.cores.find(entry => entry.core.id === locator?.scope.coreId)?.core.scope;
  const container = locator ? agentTaskContainerKeyForCore(coreScope, locator.scope.container) : null;
  const epoch = runtime.currentSessionEpoch(), tenantId = session.tenant?.tenantId, subjectId = session.user?.id;
  const member = JSON.stringify(session.user);
  const scopeAttempt = JSON.stringify([host.lifetimeKey, search, epoch, tenantId, member, lifetime.revision, scopeRetry]);
  const identity = JSON.stringify([scopeAttempt, registered?.key, sourceGeneration, registeredGeneration, routePageGeneration, coreScope]);
  const scopeFailure = useRef<{ attempt: string; identity: string; reason?: 'unavailable' | 'changed' }>({ attempt: scopeAttempt, identity });
  if (scopeFailure.current.attempt !== scopeAttempt) scopeFailure.current = { attempt: scopeAttempt, identity };
  else if (scopeFailure.current.identity !== identity) {
    // Replacing a source descriptor retires its old reader, but does not
    // retry a failed getter for the same locator and browsing lifetime.
    scopeFailure.current = { ...scopeFailure.current, identity };
  }
  const retireScope = (reason: 'unavailable' | 'changed', rendering = false) => {
    if (scopeFailure.current.identity !== identity) return false;
    if (scopeFailure.current.reason) return false;
    scopeFailure.current.reason = reason;
    if (!rendering) queueMicrotask(() => refreshScopeFailure(value => value + 1));
    return false;
  };
  let scopeRead: { key: string; failure?: undefined } | { key?: undefined; failure: 'unavailable' | 'changed' } = container === null
    ? { failure: 'changed' } : { key: container };
  if (locator && source && registered && app && lifetime.current()) {
    if (container === null) scopeRead = { failure: 'changed' };
    else if (scopeFailure.current.reason) scopeRead = { failure: scopeFailure.current.reason };
    else try {
      const key = agentTaskContainerKeyForCore(coreScope, app.getCoreContainer?.(source.coreId, source.pageId));
      if (key === null) { retireScope('unavailable', true); scopeRead = { failure: 'unavailable' }; }
      else if (key === container) scopeRead = { key };
      else { retireScope('changed', true); scopeRead = { failure: 'changed' }; }
    } catch { retireScope('unavailable', true); scopeRead = { failure: 'unavailable' }; }
  }
  const baseCurrent = () => {
    try {
      // Retry or registration replacement creates another locator lifetime.
      // A callback captured by the retired reader must neither accept a late
      // answer nor latch a failure against the new reader.
      if (scopeFailure.current.identity !== identity || !locator || !source || !registered || !app || app.pages !== pages || !routeCurrent() || !lifetime.current()
        || runtime.currentSessionEpoch() !== epoch || !tenantId || !subjectId || locator.scope.tenantId !== tenantId
        || locator.scope.coreId !== page.coreId || pages.get(registered.key) !== registered || !app.agentTaskSources?.includes(source)
        || !supportsAgentTaskAttention(source) || !source.attentionKinds.includes(locator.original.kind)
        || !cores.isCurrent(source.coreId)
        || agentTaskAttentionPage(source, pages) !== page
        || !canReadAgentTaskSource(source, pages, cores.canAccess, cores.canReadPage)) return false;
      const now = runtime.getSession();
      return Boolean(now.sessionVerified && now.tenant?.tenantId === tenantId && now.user?.id === subjectId
        && !now.user.isSaasAdmin && !now.user.mustChangePassword && JSON.stringify(now.user) === member);
    } catch { return false; }
  };
  const current = () => {
    if (container === null || scopeFailure.current.reason || !baseCurrent() || !app || !source || !coreScope) return false;
    try {
      const key = agentTaskContainerKeyForCore(coreScope, app.getCoreContainer?.(source.coreId, source.pageId));
      if (key === null) return retireScope('unavailable');
      if (container === key) return true;
      return retireScope('changed');
    } catch { /* A failed host scope read retires this locator generation. */ }
    return retireScope('unavailable');
  };
  const resolveDestination = (recordOnly = false): ItemDestination | undefined => {
    if (!locator || !subjectId || !source || !registered || !baseCurrent()) return;
    const focus = { ...locator, subjectId };
    const exact = (path: string, kind: ItemDestination['kind'], map: AgentAttentionSource['taskAttentionRecordQuery']): ItemDestination | undefined => {
      try {
        const extra = map?.call(source, focus);
        if (!Array.isArray(extra) || extra.length !== 2) return;
        const [key, value] = extra;
        if (typeof key !== 'string' || !/^[a-z][A-Za-z0-9]{1,63}$/u.test(key)
          || ['taskid', AGENT_TASK_ATTENTION_PARAM.toLowerCase()].includes(key.toLowerCase())
          || typeof value !== 'string' || value.length === 0 || value.length > 2048) return;
        const query = new URLSearchParams([['taskId', focus.taskId], [key, value]]);
        return { path: `${path}?${query}`, kind };
      } catch { /* A failed exact locator cannot select another record. */ }
    };
    // A management page without an exact mapping can show other current
    // approval controls for this Task. Leave general history a separate link.
    if (!recordOnly && registered !== page && !registered.path.includes(':')) {
      try {
        if (cores.canAccess(registered.coreId, registered.definition.permissions)) {
          const management = exact(registered.path, 'focused_management', source.taskAttentionManagementQuery);
          if (management) return management;
        }
      } catch { /* The registered read-only locator has independent access. */ }
    }
    return exact(page.path, 'record', source.taskAttentionRecordQuery);
  };
  const destination = resolveDestination();
  const management = destination?.kind === 'focused_management' ? destination : undefined;
  const record = destination?.kind === 'record' ? destination : resolveDestination(true);
  const openDestination = (expected: ItemDestination, recordOnly: boolean) => {
    const fresh = current() && resolveDestination(recordOnly);
    if (!fresh || fresh.kind !== expected.kind || fresh.path !== expected.path) throw Error('AI_SCOPE_CHANGED');
    host.navigate(fresh.path);
  };
  return <CorePage title={en ? 'Original work item' : '原待处理事项'}>
    {locator && source && registered && supportsAgentTaskAttention(source) && baseCurrent() && !scopeRead.failure && scopeRead.key === container
      ? <AttentionReader key={identity} identity={identity} locator={locator} source={source} current={current} onHistory={() => {
          if (current()) host.navigate(`${page.path}?taskId=${encodeURIComponent(locator.taskId)}`);
        }} openManagement={management ? () => openDestination(management, false) : undefined}
        openRecord={record ? () => openDestination(record, true) : undefined} />
      : locator && source && registered && supportsAgentTaskAttention(source) && baseCurrent() && scopeRead.failure === 'unavailable'
        ? <Alert type="warning" title={text('任务来源范围暂无法读取。', 'The task source scope is temporarily unavailable.')}
          action={<Button onClick={() => setScopeRetry(value => value + 1)}>{text('重试', 'Retry')}</Button>} />
        : <Alert type="warning" title={en ? 'This original item is unavailable in the current scope.' : '当前范围无法查看此原事项。'} />}
  </CorePage>;
}

type AttentionRead = { matched?: { task: AiTaskAttentionItem['task']; original: AiTaskAttentionOriginal; originalUntil: number };
  incomplete: boolean; until: number };

function AttentionReader({ identity, locator, source, current, onHistory, openManagement, openRecord }: {
  identity: string; locator: AgentTaskAttentionLocator; source: AgentAttentionSource; current(): boolean; onHistory(): void;
  openManagement?(): void; openRecord?(): void;
}) {
  const host = useCorePageHost(), runtime = useAdminRuntime(), client = useQueryClient(), { locale } = useLocale(), en = locale === 'en-US';
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const [expiryTick, setExpiryTick] = useState(0);
  const issuedRevision = useRef(0), [revision, setRevision] = useState(0);
  const pendingOpen = useRef<AbortController | null>(null);
  const cancelOpen = () => { const active = pendingOpen.current; pendingOpen.current = null; active?.abort(); };
  useLayoutEffect(() => {
    document.addEventListener('visibilitychange', cancelOpen);
    return () => { cancelOpen(); document.removeEventListener('visibilitychange', cancelOpen); };
  }, []);
  const readCurrent = () => issuedRevision.current === revision && current();
  const reader = useId();
  const queryKey = ['original-task-attention-locator', reader, identity, revision];
  const findMatch = (output: Awaited<ReturnType<typeof readAgentTaskAttention>>) => {
    const record = output.records.find(({ item }) => item.task.taskId === locator.taskId && item.task.revision === locator.taskRevision);
    if (!record || record.until <= performance.now()) return undefined;
    const original = record.originals.find(value => value.original.kind === locator.original.kind
      && value.original.id === locator.original.id && value.original.revision === locator.original.revision);
    if (!original || !isUnexpiredAgentTaskAttention(original.original, original.until)) return undefined;
    return { task: record.item.task, original: original.original, originalUntil: original.until, until: record.until };
  };
  const query = useQuery<AttentionRead>({
    queryKey,
    retry: false, gcTime: 0, networkMode: 'always', refetchOnMount: 'always', refetchOnWindowFocus: 'always',
    structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, runtime.currentSessionSignal()]);
      const output = await readAgentTaskAttention(source, { taskId: locator.taskId }, active, readCurrent);
      const record = output.records.find(({ item }) => item.task.taskId === locator.taskId && item.task.revision === locator.taskRevision);
      const expiredOnArrival = !!record && record.until <= performance.now();
      const matched = findMatch(output);
      return { matched,
        incomplete: output.page.incomplete || expiredOnArrival,
        until: matched?.until ?? output.until };
    },
  });
  const rereadItem = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    rereadItem.current = () => {
      if (!readCurrent()) return;
      cancelOpen();
      setRevision(++issuedRevision.current);
      void client.cancelQueries({ queryKey, exact: true });
    };
  });
  useLayoutEffect(() => subscribeAgentTaskAttentionChanges(source, () => rereadItem.current()), [source, identity]);
  useLayoutEffect(() => { if (query.isFetching) cancelOpen(); }, [query.isFetching]);
  const read = query.isSuccess ? query.data : undefined;
  const expired = read !== undefined && read.until <= performance.now();
  const value = read && !expired && !query.isFetching && readCurrent() ? read : undefined;
  const match = value?.matched && isUnexpiredAgentTaskAttention(value.matched.original, value.matched.originalUntil) ? value.matched : undefined;
  const expiresAt = match?.original.expiresAt;
  useAgentTaskReadExpiry(Math.min(read?.until ?? Infinity, read?.matched?.originalUntil ?? Infinity), () => {
    const latest = client.getQueryState<AttentionRead>(queryKey);
    // Expiry withdraws the old material, not the right to ask the original
    // reader again. Follow only a still-linked item; a confirmed missing or
    // changed item stops this follow-up, and failures keep explicit retry.
    if (readCurrent() && navigator.onLine && read
      && latest?.status === 'success' && latest.fetchStatus === 'idle' && latest.data === read && latest.data.matched) {
      cancelOpen();
      void query.refetch({ cancelRefetch: false });
    }
  });
  useEffect(() => {
    const deadline = match?.originalUntil;
    if (!expiresAt || deadline === undefined || !Number.isFinite(deadline)) return;
    const timer = window.setTimeout(() => setExpiryTick(tick => tick + 1),
      Math.min(2147483647, Math.max(1, Math.ceil(deadline - performance.now()))));
    return () => window.clearTimeout(timer);
  }, [expiresAt, match?.originalUntil, expiryTick]);
  useEffect(() => {
    if (value && value.until > performance.now() && match
      && isUnexpiredAgentTaskAttention(match.original, match.originalUntil) && readCurrent()) {
      recordRead(match.task.taskId, () => {
        const latest = client.getQueryState<AttentionRead>(queryKey);
        return readCurrent() && value.until > performance.now() && isUnexpiredAgentTaskAttention(match.original, match.originalUntil)
          && latest?.status === 'success' && latest.fetchStatus === 'idle' && latest.data === value;
      });
    }
  }, [value, match, readCurrent, recordRead]);
  const failure = query.fetchStatus === 'idle' && query.isError && readCurrent() ? agentTaskSourceReadFailure(source, query.error) : undefined;
  const retry = async () => {
    if (!readCurrent()) throw Error('AI_SCOPE_CHANGED');
    await query.refetch({ throwOnError: true });
  };
  const retryAction = (label: string) => <ActionButton variant="secondary" label={label} onAction={retry} />;
  return <>
    <div className="panel-toolbar">
      <Button onClick={() => {
        if (!readCurrent()) return;
        cancelOpen();
        onHistory();
      }}>{en ? 'View original task record' : '查看原任务记录'}</Button>
      {/* The original record is independent of pending status or transport.
          Its destination must reauthorize this exact Task and item. */}
      {openRecord && <ActionButton variant="secondary"
        label={match ? (en ? 'View this original item read-only' : '只读查看此原事项')
          : (en ? 'Check this item’s original record' : '核对这个事项的原记录')} onAction={async () => {
          if (!readCurrent()) throw Error('AI_SCOPE_CHANGED');
          cancelOpen();
          openRecord();
        }} />}
    </div>
    {failure === 'denied' ? <Alert type="warning" title={en ? 'You cannot read this original work item.' : '当前无权读取此原事项。'} />
      : failure === 'not_configured' ? <Alert type="info" title={en ? 'This original work-item source is not connected.' : '尚未接通此原事项来源。'} />
      : failure === 'failed' ? <Alert type="warning" title={en ? 'This original work item could not be checked.' : '此原事项暂时无法核对。'}
        action={retryAction(en ? 'Retry' : '重试')} /> : <QueryState loading={query.isPending || query.isFetching}>
      {match && <ListSection title={agentTaskAttentionLabels[match.original.kind][en ? 1 : 0]}>
        <DataTableText primary={source.sceneLabels?.[match.task.sceneCode] ? corePageText(source.sceneLabels[match.task.sceneCode], locale)
          : match.task.sceneCode} secondary={`${en ? 'Task' : '任务'} ${match.task.taskId}`} />
        <p>{en ? 'Original item' : '原事项'} {match.original.id} · {en ? 'Revision' : '修订'} {match.original.revision}
          {expiresAt && ` · ${en ? 'Due' : '截止'} ${new Date(expiresAt).toLocaleString(locale)}`}</p>
        {openManagement && <ActionButton label={match.original.kind === 'approval' ? en ? 'Open original review' : '打开原审批'
          : match.original.kind === 'input' ? en ? 'Open original clarification' : '打开原补充问题'
            : en ? 'Open this original item' : '打开此原事项'} onAction={async () => {
          const controller = new AbortController(), signal = AbortSignal.any([controller.signal, runtime.currentSessionSignal()]);
          const live = () => {
            const latest = client.getQueryState<AttentionRead>(queryKey);
            return pendingOpen.current === controller && !signal.aborted && readCurrent() && !!value && latest?.status === 'success'
              && latest.fetchStatus === 'idle' && latest.data === value && value.until > performance.now()
              && isUnexpiredAgentTaskAttention(match.original, match.originalUntil);
          };
          if (pendingOpen.current) throw Error('AI_SCOPE_CHANGED');
          pendingOpen.current = controller;
          try {
            if (!live()) throw Error('AI_SCOPE_CHANGED');
            const fresh = await readAgentTaskAttention(source, { taskId: locator.taskId }, signal, live);
            if (!live()) throw Error('AI_SCOPE_CHANGED');
            const verified = findMatch(fresh);
            if (!verified || !sameAttentionTask(verified.task, match.task) || verified.original.expiresAt !== match.original.expiresAt)
              throw Error('AI_REVISION_CONFLICT');
            openManagement();
          } catch (error) {
            if (live()) rereadItem.current();
            throw error;
          } finally { if (pendingOpen.current === controller) pendingOpen.current = null; }
        }} />}
      </ListSection>}
      {query.isFetching && !query.isPending && <p role="status">{en ? 'Checking the original item…' : '正在重新核对原事项…'}</p>}
      {expired && readCurrent() && !query.isFetching && <Alert type="warning" title={en ? 'The last check has expired.' : '上次核对已到期。'}
        action={retryAction(en ? 'Check again' : '重新核对')} />}
      {value && !match && (value.incomplete ? <Alert type="warning"
        title={en ? 'The original item could not be verified.' : '原事项暂时无法核对。'}
        action={retryAction(en ? 'Retry' : '重试')} />
        : <Alert type="warning" title={en ? 'This item is no longer open at the linked revision.' : '此原事项已处理、失效或修订发生变化。'} />)}
    </QueryState>}
  </>;
}
