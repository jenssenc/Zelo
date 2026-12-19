/** Focus the original review from an Agent work item. Reauthorization is
 * read-only and the normal approval panel owns decisions and their journal. */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { AI_TASK_STORED_RECEIPT } from '@rental-os/shared';
import { useCorePageHost, useOriginalTaskReadExpiry, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { readRentalTaskAttentionApproval, readRentalTaskAttentionTaskUntil } from '../assistant/agent-task-attention';
import { TaskHumanApproval } from '../assistant/ai-native/TaskHumanApproval';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { originalTaskDetailPath } from './original-task-detail-location';
import { OriginalTaskStoredReceipt } from './OriginalTaskStoredReceipt';
import { useRentalTaskCenter } from './runtime';
import { rentalTaskDecisionReceiptPath, type RentalTaskApprovalLocator } from './task-approval-attention-location';

type ApprovalRead = Awaited<ReturnType<typeof readRentalTaskAttentionApproval>>;
type FocusRead = { until: number; approval: ApprovalRead; approvalUnavailable?: true };

type FocusProps = { locator: RentalTaskApprovalLocator; current(): boolean; originalPath: string; returnState?: object }
  & ({ historyOnly?: false; identity: string } | { historyOnly: true; identity?: never });

export function TaskCenterPendingApproval({ locator, identity: managedIdentity, current, originalPath, returnState, historyOnly }: FocusProps) {
  const { aiTaskCenterApi, useAuthStore, identityKey, session } = useRentalTaskCenter();
  const identity = managedIdentity ?? identityKey();
  const host = useCorePageHost();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const navigate = useNavigate(), client = useQueryClient(), reader = useId();
  const en = useAiManagementLocale().locale === 'en-US', text = (zh: string, english: string) => en ? english : zh;
  const epoch = session.currentSessionEpoch();
  const mounted = useRef(false), retired = useRef(false), issued = useRef(0), retained = useRef(false);
  const accepted = useRef<NonNullable<ApprovalRead> | undefined>(undefined);
  const [revision, setRevision] = useState(0), [denied, setDenied] = useState(false), [shown, setShown] = useState(!document.hidden);
  const pageCurrent = () => {
    const auth = useAuthStore.getState();
    return mounted.current && !document.hidden && session.currentSessionEpoch() === epoch && identityKey() === identity
      && auth.sessionVerified && !!auth.token && !auth.user?.isSaasAdmin && !auth.user?.mustChangePassword
      && auth.user?.id === locator.subjectId && auth.tenant?.tenantId === locator.tenantId
      && auth.currentWorkspaceId === locator.workspaceId && current();
  };
  const readCurrent = () => pageCurrent() && !retired.current && issued.current === revision;
  const key = ['rental-original-approval-focus', reader, epoch, locator, revision, !!historyOnly];
  const query = useQuery<FocusRead>({ queryKey: key, enabled: shown && !denied, retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, session.currentSessionSignal()]);
      const readable = () => !active.aborted && readCurrent();
      let approvalUnavailable: true | undefined;
      if (!historyOnly) {
        try {
          const approval = await readRentalTaskAttentionApproval(aiTaskCenterApi, locator, active, readable);
          if (!readable()) throw Error('AI_SCOPE_CHANGED');
          if (approval && (!accepted.current || JSON.stringify(accepted.current.target) === JSON.stringify(approval.target)))
            return { approval, until: approval.until };
        } catch (error) {
          if (!readable() || conversationReadAccessDenied(error)) throw error;
          approvalUnavailable = true;
        }
      }
      // Do not let a closed or unreadable proposal decide whether the same
      // Task still permits the original decision receipt to be checked.
      const until = await readRentalTaskAttentionTaskUntil(aiTaskCenterApi, locator, active, readable);
      if (!readable()) throw Error('AI_SCOPE_CHANGED');
      return { approval: null, until, approvalUnavailable };
    } });
  const retireObservation = useRef<(visibleOnly?: boolean, receiptObserved?: boolean) => void>(() => {});
  const onAccessDenied = () => {
    if (!pageCurrent()) return;
    retired.current = true; setDenied(true); retireObservation.current();
  };
  useLayoutEffect(() => {
    retireObservation.current = (visibleOnly, receiptObserved) => {
      if (!mounted.current || visibleOnly && !readCurrent()) return;
      // A successful receipt read can withdraw an actionable proposal.
      // It cannot invalidate the receipt-only pane that made that read.
      if (receiptObserved && (historyOnly || !client.getQueryState<FocusRead>(key)?.data?.approval)) return;
      setRevision(++issued.current);
      void client.cancelQueries({ queryKey: key, exact: true });
    };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    const visibility = () => { retireObservation.current(); setShown(!document.hidden); };
    const stopAuth = useAuthStore.subscribe((next, before) => {
      if (before.sessionVerified && !next.sessionVerified) retireObservation.current();
    });
    document.addEventListener('visibilitychange', visibility);
    return () => { mounted.current = false; stopAuth(); document.removeEventListener('visibilitychange', visibility); };
  }, [useAuthStore]);
  useLayoutEffect(() => aiTaskCenterApi.subscribeAttentionChanges(change => retireObservation.current(true, change === 'receipt_observed')),
    [aiTaskCenterApi, identity, epoch]);
  useOriginalTaskReadExpiry(query.data?.until ?? Infinity, deadline => {
    const state = client.getQueryState<FocusRead>(key);
    if (readCurrent() && navigator.onLine && state?.status === 'success' && state.fetchStatus === 'idle'
      && state.data?.until === deadline && deadline <= performance.now()) retireObservation.current();
  });
  const read = query.isSuccess && !query.isFetching && query.data.until > performance.now() && readCurrent() ? query.data : undefined;
  const observed = historyOnly ? undefined : read?.approval;
  const readDenied = readCurrent() && conversationReadAccessDenied(query.error);
  useLayoutEffect(() => {
    if (read) retained.current = true;
    if (observed) accepted.current = observed;
    if (readDenied) { retired.current = true; setDenied(true); }
  }, [read, observed, readDenied]);
  const target = observed ?? accepted.current;
  const lost = denied || readDenied;
  const receiptOnly = !observed;
  const decisionFocus = useMemo(() => ({ proposalId: locator.proposalId, proposalRevision: locator.proposalRevision, receiptOnly }),
    [locator.proposalId, locator.proposalRevision, receiptOnly]);
  const materialCurrent = () => {
    const state = client.getQueryState<FocusRead>(key);
    return !!read && !lost && readCurrent() && read.until > performance.now() && state?.data === read
      && state.status === 'success' && state.fetchStatus === 'idle';
  };
  useLayoutEffect(() => {
    if (read && materialCurrent()) recordRead(locator.taskId, materialCurrent);
  }, [read, recordRead, locator.taskId]);
  const checking = !lost && (query.isFetching || query.isPending);
  const retry = async () => {
    if (!readCurrent()) throw Error('AI_SCOPE_CHANGED');
    await query.refetch({ throwOnError: true });
  };
  const openHistory = (keepProposal: boolean) => {
    if (!pageCurrent()) return;
    const target = keepProposal ? rentalTaskDecisionReceiptPath(originalPath, locator) : originalTaskDetailPath(originalPath, locator.taskId);
    navigate(target, { state: returnState });
  };
  const message = historyOnly ? lost ? text('当前无权读取此原任务。', 'This original task is not accessible.')
    : query.error ? text('原任务暂时无法核对。', 'The original task could not be checked.')
      : query.data && !read ? text('上次核对已到期。', 'The last check has expired.') : undefined
    : lost ? text('当前无权读取此原提案。', 'This original proposal is not accessible.')
      : query.error || read?.approvalUnavailable ? text('原提案暂时无法核对。', 'The original proposal could not be checked.')
        : query.data && !read ? text('上次核对已到期。', 'The last check has expired.')
          : text('原提案已处理、失效或修订发生变化。', 'The original proposal is no longer pending at the linked revision.');
  return <section aria-label={historyOnly ? text('原决定记录', 'Original decision record') : text('原待审提案', 'Original pending proposal')} aria-busy={checking}>
    <div className="panel-toolbar">
      <Button onClick={() => openHistory(false)}>{text('查看原任务记录', 'View original task record')}</Button>
      {!historyOnly && !observed && read && <Button onClick={() => openHistory(true)}>
        {text('在只读页核对原决定', 'Check the original decision on the read-only page')}
      </Button>}
    </div>
    {checking && <p role="status">{historyOnly ? text('正在核对原任务读权…', 'Checking original task access…')
      : text('正在核对原待审提案…', 'Checking the original pending proposal…')}</p>}
    {!checking && !observed && message && <Alert type="warning" title={message}
      action={!lost && <ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={retry} />} />}
    {!observed && read && !lost && <OriginalTaskStoredReceipt observation={read} current={materialCurrent}
      query={{ view: AI_TASK_STORED_RECEIPT.decision, taskId: locator.taskId, proposalId: locator.proposalId,
        proposalRevision: locator.proposalRevision }} />}
    {/* A source change may follow this very panel's decision. Keep its journal
        mounted while rechecking. Only a fresh exact proposal permits new work. */}
    {!lost && (read || retained.current) &&
      <TaskHumanApproval taskId={locator.taskId} identity={identity} current={materialCurrent} decisionFocus={decisionFocus}
        onAccessDenied={onAccessDenied} requestedProposal={target?.target} reviewOnReturn={observed ?? undefined}
        observationKey={`${revision}:${observed ? 'current' : 'withdrawn'}`} newWorkAllowed={!!observed} />}
  </section>;
}
