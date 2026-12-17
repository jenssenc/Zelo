/** Focus one original question in the existing task center. The original
 * clarification panel owns answers and the unchanged submission journal. */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AI_TASK_STORED_RECEIPT, type AiTaskInputContractDraft } from '@rental-os/shared';
import { useCorePageHost, useOriginalTaskReadExpiry, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { readRentalTaskAttentionInput, readRentalTaskAttentionTaskUntil } from '../assistant/agent-task-attention';
import { TaskClarification } from '../assistant/ai-native/TaskClarification';
import { conversationReadAccessDenied, conversationResultRefusalNeedsProof } from '../assistant/ai-native/conversation-read-errors';
import { originalTaskDetailPath } from './original-task-detail-location';
import { OriginalPendingTaskMaterial } from './OriginalPendingTaskMaterial';
import { OriginalTaskStoredReceipt } from './OriginalTaskStoredReceipt';
import { useRentalTaskCenter } from './runtime';
import { rentalTaskInputReceiptPath, type RentalTaskInputLocator } from './task-input-attention-location';
import { useOriginalTaskPageLifetime } from './useOriginalTaskPageLifetime';

type QuestionRead = Awaited<ReturnType<typeof readRentalTaskAttentionInput>>;
type FocusRead = { until: number; question: QuestionRead; questionIssue?: 'not_granted' | 'unavailable' };

type FocusProps = { locator: RentalTaskInputLocator; current(): boolean; originalPath: string; returnState?: object;
  onReturnToList?(): void; pageSignal?: AbortSignal }
  & ({ historyOnly?: false; identity: string; taskCenterPath: string } | { historyOnly: true; identity?: never; taskCenterPath?: never });

export function TaskCenterPendingInput({ locator, identity: managedIdentity, current, originalPath, taskCenterPath, returnState, onReturnToList, historyOnly, pageSignal }: FocusProps) {
  const { aiTaskCenterApi, identityKey, useAuthStore, session } = useRentalTaskCenter();
  const identity = managedIdentity ?? identityKey(), host = useCorePageHost();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const client = useQueryClient(), reader = useId(), navigate = useNavigate();
  const { locale } = useAiManagementLocale(), epoch = session.currentSessionEpoch();
  const presentation = useOriginalTaskPageLifetime(session);
  const observationSignal = useMemo(() => pageSignal ? AbortSignal.any([presentation.signal, pageSignal]) : presentation.signal,
    [presentation.signal, pageSignal]);
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const mounted = useRef(false), deniedNow = useRef(false), issued = useRef(0), accepted = useRef(false), retained = useRef(false);
  const refusedQuestion = useRef(false);
  const [revision, setRevision] = useState(0), [denied, setDenied] = useState(false);
  const pageCurrent = () => {
    const auth = useAuthStore.getState();
    return mounted.current && presentation.current() && !observationSignal.aborted && session.currentSessionEpoch() === epoch && identityKey() === identity
      && auth.sessionVerified && !!auth.token && !auth.user?.isSaasAdmin && !auth.user?.mustChangePassword
      && auth.user?.id === locator.subjectId && auth.tenant?.tenantId === locator.tenantId
      && auth.currentWorkspaceId === locator.workspaceId && current();
  };
  const readCurrent = () => pageCurrent() && !deniedNow.current && issued.current === revision;
  const key = ['rental-original-input-focus', reader, epoch, locator, presentation.revision, revision, !!historyOnly];
  const query = useQuery<FocusRead>({ queryKey: key, enabled: presentation.visible && useAuthStore.getState().sessionVerified && !denied,
    retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, session.currentSessionSignal(), observationSignal]);
      const readable = () => !active.aborted && readCurrent();
      let questionIssue: FocusRead['questionIssue'] = refusedQuestion.current ? 'not_granted' : undefined;
      if (!refusedQuestion.current) {
        try {
          const question = await readRentalTaskAttentionInput(aiTaskCenterApi, locator, active, readable);
          if (!readable()) throw Error('AI_SCOPE_CHANGED');
          if (question) return { question, until: question.until };
        } catch (error) {
          if (!readable()) throw error;
          const denied = conversationReadAccessDenied(error);
          if (denied && !conversationResultRefusalNeedsProof(error)) throw error;
          questionIssue = denied ? 'not_granted' : 'unavailable';
        }
      }
      // A closed or temporarily unavailable question cannot decide whether
      // the exact Task may still read an original answer receipt.
      const until = await readRentalTaskAttentionTaskUntil(aiTaskCenterApi, locator, active, readable);
      if (!readable()) throw Error('AI_SCOPE_CHANGED');
      return { question: null, until, questionIssue };
    } });
  const recheck = useRef<(visibleOnly?: boolean, receiptObserved?: boolean) => void>(() => {});
  useLayoutEffect(() => {
    recheck.current = (visibleOnly, receiptObserved) => {
      if (!mounted.current || visibleOnly && !readCurrent()) return;
      if (receiptObserved) {
        // An unfinished first read is not a receipt-only observation. Retire
        // it before it can publish controls for a question already answered.
        const settled = client.getQueryState<FocusRead>(key);
        if (settled?.status === 'success' && settled.fetchStatus === 'idle' && settled.data
          && !settled.data.question && settled.data.until > performance.now()) return;
      }
      setRevision(++issued.current);
      void client.cancelQueries({ queryKey: key, exact: true });
    };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useLayoutEffect(() => aiTaskCenterApi.subscribeAttentionChanges(change => recheck.current(true, change === 'receipt_observed')),
    [aiTaskCenterApi, identity, epoch]);
  useOriginalTaskReadExpiry(query.data?.until ?? Infinity, deadline => {
    const state = client.getQueryState<FocusRead>(key);
    if (readCurrent() && navigator.onLine && state?.status === 'success' && state.fetchStatus === 'idle'
      && state.data?.until === deadline && deadline <= performance.now()) recheck.current();
  });
  const read = query.isSuccess && !query.isFetching && query.data.until > performance.now() && readCurrent() ? query.data : undefined;
  const question = read?.question;
  const observed = historyOnly ? undefined : question;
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
  const message = lost ? text('当前无权读取此原任务。', 'This original task is not accessible.')
    : read?.questionIssue === 'not_granted' ? text('当前无权读取此原补充问题。', 'This original clarification is not accessible.')
      : query.error || read?.questionIssue === 'unavailable' ? text('原补充问题暂时无法核对。', 'The original clarification could not be checked.')
        : query.data && !read ? text('上次核对已到期。', 'The last check has expired.')
          : text('此补充问题已处理、失效或修订发生变化。', 'This clarification is no longer pending at the linked revision.');
  return <section aria-label={historyOnly ? text('原补充问题与回答记录', 'Original clarification and answer')
    : text('原补充问题', 'Original clarification')} aria-busy={checking}>
    <div className="panel-toolbar">
      {onReturnToList && <Button onClick={() => {
        // A closed or refused question does not decide the parent's list ACL.
        if (!mounted.current || !presentation.current() || observationSignal.aborted
          || session.currentSessionEpoch() !== epoch || identityKey() !== identity) return;
        void client.cancelQueries({ queryKey: key, exact: true });
        onReturnToList();
      }}>{text('返回列表', 'Return to list')}</Button>}
      <Button onClick={() => toTask(originalPath)}>{text('查看原任务记录', 'View original task record')}</Button>
      {taskCenterPath && accepted.current && !observed && <Button onClick={() => toTask(taskCenterPath)}>
        {text('在任务中心查看此任务', 'View this task in the task center')}
      </Button>}
      {!historyOnly && !lost && <Button onClick={() => {
        // The destination owns the original question and answer checks;
        // loading its history does not need an active clarification.
        if (pageCurrent() && !deniedNow.current) navigate(rentalTaskInputReceiptPath(originalPath, locator), { state: returnState });
      }}>{question ? text('只读查看此原问题', 'View this original question read-only')
        : text('核对此原问题或回答', 'Check this original question or answer')}</Button>}
    </div>
    {checking && <p role="status">{historyOnly ? text('正在核对原任务读权…', 'Checking original task access…')
      : text('正在核对原补充问题…', 'Checking the original clarification…')}</p>}
    {!checking && !question && message && <Alert type="warning" title={message}
      action={!lost && <ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={async () => {
        if (!readCurrent()) throw Error('AI_SCOPE_CHANGED');
        if (refusedQuestion.current) {
          refusedQuestion.current = false;
          recheck.current(true);
          return;
        }
        await query.refetch({ throwOnError: true });
      }} />} />}
    {!lost && <OriginalTaskStoredReceipt observation={!observed ? read : undefined} current={receiptCurrent} pageSignal={observationSignal}
      autoCheck={!historyOnly && accepted.current && !read?.questionIssue}
      query={{ view: AI_TASK_STORED_RECEIPT.answer, taskId: locator.taskId, requestId: locator.requestId,
        expectedRevision: locator.revision }} />}
    {historyOnly && question && <OriginalPendingTaskMaterial observation={question} current={receiptCurrent} pageSignal={observationSignal}
      labels={{ title: text('只读原补充问题', 'Read-only original clarification'),
        read: text('读取原补充问题', 'Read the original clarification'), reread: text('重新核对原补充问题', 'Check the original clarification again'),
        denied: text('当前无权查看这份原补充问题。', 'This original clarification is not accessible.'),
        unavailable: text('暂时无法核对这份原补充问题。', 'The original clarification could not be checked.') }}
      readMaterial={async (signal, live) => {
        const current = () => live() && question.until > performance.now();
        const fresh = await readRentalTaskAttentionInput(aiTaskCenterApi, locator, signal, current, { readContract: true });
        if (!current()) throw Error('AI_SCOPE_CHANGED');
        if (!fresh?.contract || fresh.expiresAt !== question.expiresAt) throw Error('AI_REVISION_CONFLICT');
        return { value: { contract: fresh.contract, expiresAt: fresh.expiresAt }, until: Math.min(question.until, fresh.until) };
      }} renderMaterial={value => <OriginalQuestionFields {...value} />} onChanged={() => recheck.current(true)} />}
    {/* Keep the original journal during recheck. Only a fresh question can
        enable new work; the same Task read allows only its original receipt. */}
    {!lost && (read || retained.current) &&
      <TaskClarification taskId={locator.taskId} identity={identity} expectedQuestion={locator}
        readOnReturn={observed ? locator : undefined} observationKey={`${presentation.revision}:${revision}:${observed ? 'current' : 'withdrawn'}`}
        current={receiptCurrent} newWorkAllowed={!!observed}
        onAccessDenied={() => {
          if (!receiptCurrent() || refusedQuestion.current) return;
          // Withdraw the form without making its refusal a Task-read verdict.
          refusedQuestion.current = true;
          recheck.current(true);
        }} />}
  </section>;
}

function OriginalQuestionFields({ contract, expiresAt }: { contract: AiTaskInputContractDraft; expiresAt: string }) {
  const { locale } = useAiManagementLocale(), en = locale === 'en-US';
  return <>
    <p>{en ? 'Original deadline' : '原截止时间'}: {new Date(expiresAt).toLocaleString(locale)}</p>
    <dl>{contract.fields.map(field => <div key={field.fieldId}>
      <dt>{safeDisplayText(field.label, 160)}</dt>
      <dd>{field.required ? (en ? 'Required' : '必填') : (en ? 'Optional' : '选填')}
        {' · '}{field.kind === 'choice' ? field.options.map(option => safeDisplayText(option.label, 160)).join(en ? ', ' : '、')
          : field.kind === 'integer' ? `${field.minimum}–${field.maximum}`
            : en ? `Up to ${field.maxLength} characters` : `最多 ${field.maxLength} 字符`}</dd>
    </div>)}</dl>
  </>;
}
