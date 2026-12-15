/** Focus one original question in the existing task center. The original
 * clarification panel owns answers and the unchanged submission journal. */
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AI_TASK_STORED_RECEIPT } from '@rental-os/shared';
import { useCorePageHost, useOriginalTaskReadExpiry, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { readRentalTaskAttentionInput, readRentalTaskAttentionTaskUntil } from '../assistant/agent-task-attention';
import { TaskClarification } from '../assistant/ai-native/TaskClarification';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { originalTaskDetailPath } from './original-task-detail-location';
import { OriginalTaskStoredReceipt } from './OriginalTaskStoredReceipt';
import { useRentalTaskCenter } from './runtime';
import { rentalTaskInputReceiptPath, type RentalTaskInputLocator } from './task-input-attention-location';

type QuestionRead = Awaited<ReturnType<typeof readRentalTaskAttentionInput>>;
type FocusRead = { until: number; question: QuestionRead; questionUnavailable?: true };

type FocusProps = { locator: RentalTaskInputLocator; current(): boolean; originalPath: string; returnState?: object }
  & ({ historyOnly?: false; identity: string; taskCenterPath: string } | { historyOnly: true; identity?: never; taskCenterPath?: never });

export function TaskCenterPendingInput({ locator, identity: managedIdentity, current, originalPath, taskCenterPath, returnState, historyOnly }: FocusProps) {
  const { aiTaskCenterApi, identityKey, useAuthStore, session } = useRentalTaskCenter();
  const identity = managedIdentity ?? identityKey(), host = useCorePageHost();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const client = useQueryClient(), reader = useId(), navigate = useNavigate();
  const { locale } = useAiManagementLocale(), epoch = session.currentSessionEpoch();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const mounted = useRef(false), deniedNow = useRef(false), issued = useRef(0), accepted = useRef(false), retained = useRef(false);
  const [revision, setRevision] = useState(0), [denied, setDenied] = useState(false), [shown, setShown] = useState(!document.hidden);
  const pageCurrent = () => {
    const auth = useAuthStore.getState();
    return mounted.current && !document.hidden && session.currentSessionEpoch() === epoch && identityKey() === identity
      && auth.sessionVerified && !!auth.token && !auth.user?.isSaasAdmin && !auth.user?.mustChangePassword
      && auth.user?.id === locator.subjectId && auth.tenant?.tenantId === locator.tenantId
      && auth.currentWorkspaceId === locator.workspaceId && current();
  };
  const readCurrent = () => pageCurrent() && !deniedNow.current && issued.current === revision;
  const key = ['rental-original-input-focus', reader, epoch, locator, revision, !!historyOnly];
  const query = useQuery<FocusRead>({ queryKey: key, enabled: shown && !denied, retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, session.currentSessionSignal()]);
      const readable = () => !active.aborted && readCurrent();
      let questionUnavailable: true | undefined;
      if (!historyOnly) {
        try {
          const question = await readRentalTaskAttentionInput(aiTaskCenterApi, locator, active, readable);
          if (!readable()) throw Error('AI_SCOPE_CHANGED');
          if (question) return { question, until: question.until };
        } catch (error) {
          if (!readable() || conversationReadAccessDenied(error)) throw error;
          questionUnavailable = true;
        }
      }
      // A closed or temporarily unavailable question cannot decide whether
      // the exact Task may still read an original answer receipt.
      const until = await readRentalTaskAttentionTaskUntil(aiTaskCenterApi, locator, active, readable);
      if (!readable()) throw Error('AI_SCOPE_CHANGED');
      return { question: null, until, questionUnavailable };
    } });
  const recheck = useRef<(visibleOnly?: boolean, receiptObserved?: boolean) => void>(() => {});
  useLayoutEffect(() => {
    recheck.current = (visibleOnly, receiptObserved) => {
      if (!mounted.current || visibleOnly && !readCurrent()) return;
      if (receiptObserved && (historyOnly || !client.getQueryState<FocusRead>(key)?.data?.question)) return;
      setRevision(++issued.current);
      void client.cancelQueries({ queryKey: key, exact: true });
    };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    const visibility = () => { recheck.current(); setShown(!document.hidden); };
    const stopAuth = useAuthStore.subscribe((next, before) => {
      if (before.sessionVerified && !next.sessionVerified) recheck.current();
    });
    document.addEventListener('visibilitychange', visibility);
    const unsubscribe = aiTaskCenterApi.subscribeAttentionChanges(change => recheck.current(true, change === 'receipt_observed'));
    return () => { mounted.current = false; stopAuth(); unsubscribe(); document.removeEventListener('visibilitychange', visibility); };
  }, [aiTaskCenterApi, identity, epoch, useAuthStore]);
  useOriginalTaskReadExpiry(query.data?.until ?? Infinity, deadline => {
    const state = client.getQueryState<FocusRead>(key);
    if (readCurrent() && navigator.onLine && state?.status === 'success' && state.fetchStatus === 'idle'
      && state.data?.until === deadline && deadline <= performance.now()) recheck.current();
  });
  const read = query.isSuccess && !query.isFetching && query.data.until > performance.now() && readCurrent() ? query.data : undefined;
  const observed = historyOnly ? undefined : read?.question;
  const readDenied = readCurrent() && conversationReadAccessDenied(query.error);
  useLayoutEffect(() => {
    if (read) retained.current = true;
    if (observed) accepted.current = true;
    if (readDenied) { deniedNow.current = true; setDenied(true); }
  }, [read, observed, readDenied]);
  const lost = denied || readDenied;
  const receiptCurrent = () => {
    const state = client.getQueryState<FocusRead>(key);
    return !!read && !lost && readCurrent() && read.until > performance.now() && state?.data === read
      && state.status === 'success' && state.fetchStatus === 'idle';
  };
  useLayoutEffect(() => {
    if (read && receiptCurrent()) recordRead(locator.taskId, receiptCurrent);
  }, [read, recordRead, locator.taskId]);
  const checking = !lost && (query.isFetching || query.isPending);
  const toTask = (path: string) => {
    if (pageCurrent()) navigate(originalTaskDetailPath(path, locator.taskId), { state: returnState });
  };
  const message = historyOnly ? lost ? text('当前无权读取此原任务。', 'This original task is not accessible.')
    : query.error ? text('原任务暂时无法核对。', 'The original task could not be checked.')
      : query.data && !read ? text('上次核对已到期。', 'The last check has expired.') : undefined
    : lost ? text('当前无权读取此原补充问题。', 'This original clarification is not accessible.')
      : query.error || read?.questionUnavailable ? text('原补充问题暂时无法核对。', 'The original clarification could not be checked.')
        : query.data && !read ? text('上次核对已到期。', 'The last check has expired.')
          : text('此补充问题已处理、失效或修订发生变化。', 'This clarification is no longer pending at the linked revision.');
  return <section aria-label={historyOnly ? text('原回答收据', 'Original answer receipt') : text('原补充问题', 'Original clarification')} aria-busy={checking}>
    <div className="panel-toolbar">
      <Button onClick={() => toTask(originalPath)}>{text('查看原任务记录', 'View original task record')}</Button>
      {taskCenterPath && accepted.current && !observed && <Button onClick={() => toTask(taskCenterPath)}>
        {text('在任务中心查看此任务', 'View this task in the task center')}
      </Button>}
      {!historyOnly && !observed && read && <Button onClick={() => {
        if (pageCurrent()) navigate(rentalTaskInputReceiptPath(originalPath, locator), { state: returnState });
      }}>{text('在只读页核对原回答', 'Check the original answer on the read-only page')}</Button>}
    </div>
    {checking && <p role="status">{historyOnly ? text('正在核对原任务读权…', 'Checking original task access…')
      : text('正在核对原补充问题…', 'Checking the original clarification…')}</p>}
    {!checking && !observed && message && <Alert type="warning" title={message}
      action={!lost && <ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={async () => {
        if (!readCurrent()) throw Error('AI_SCOPE_CHANGED');
        await query.refetch({ throwOnError: true });
      }} />} />}
    {!observed && read && !lost && <OriginalTaskStoredReceipt observation={read} current={receiptCurrent}
      query={{ view: AI_TASK_STORED_RECEIPT.answer, taskId: locator.taskId, requestId: locator.requestId,
        expectedRevision: locator.revision }} />}
    {/* Keep the original journal during recheck. Only a fresh question can
        enable new work; the same Task read allows only its original receipt. */}
    {!lost && (read || retained.current) &&
      <TaskClarification taskId={locator.taskId} identity={identity} expectedQuestion={locator}
        readOnReturn={observed ? locator : undefined} observationKey={`${revision}:${observed ? 'current' : 'withdrawn'}`}
        current={receiptCurrent} newWorkAllowed={!!observed}
        onAccessDenied={() => {
          if (!pageCurrent()) return;
          deniedNow.current = true; setDenied(true); recheck.current();
        }} />}
  </section>;
}
