/** Focus the original review from an Agent work item. Reauthorization is
 * read-only and the normal approval panel owns decisions and their journal. */
import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { generatePath, useNavigate } from 'react-router-dom';
import { AI_TASK_STORED_RECEIPT } from '@rental-os/shared';
import { useAgentTaskNavigation, useCorePageHost, useOriginalTaskReadExpiry, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button } from '@rental-os/platform-admin/ui';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';
import { readRentalTaskAttentionApproval, readRentalTaskAttentionTask } from '../assistant/agent-task-attention';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../assistant/agent-task-source';
import { useNavigate as useRentalNavigate, useRentalAssistant } from '../assistant/host';
import { TaskHumanApproval, TaskHumanReviewDetails } from '../assistant/ai-native/TaskHumanApproval';
import { conversationReadAccessDenied, conversationResultRefusalNeedsProof } from '../assistant/ai-native/conversation-read-errors';
import { originalTaskDetailPath } from './original-task-detail-location';
import { OriginalPendingTaskMaterial } from './OriginalPendingTaskMaterial';
import { OriginalTaskStoredReceipt } from './OriginalTaskStoredReceipt';
import { useRentalTaskCenter } from './runtime';
import { rentalTaskApprovalReturnState, rentalTaskDecisionReceiptPath, type RentalTaskApprovalLocator } from './task-approval-attention-location';
import { readRentalTaskPendingApprovalReview, sameRentalTaskPendingApprovalBasis } from './standard-pending-approval-reader';
import { taskListScope } from './task-list-location';
import { useOriginalTaskPageLifetime } from './useOriginalTaskPageLifetime';

type ApprovalRead = Awaited<ReturnType<typeof readRentalTaskAttentionApproval>>;
type FocusRead = { until: number; approval: ApprovalRead; profile: boolean; approvalIssue?: 'not_granted' | 'unavailable' };
type StandardApproval = Extract<NonNullable<ApprovalRead>, { kind: 'standard' }>;
type ProfileReview = Extract<NonNullable<ApprovalRead>, { kind: 'member_name' }>['review'];

type FocusProps = { locator: RentalTaskApprovalLocator; current(): boolean; originalPath: string; returnState?: object;
  onReturnToList?(): void; pageSignal?: AbortSignal }
  & ({ historyOnly?: false; identity: string } | { historyOnly: true; identity?: never });

export function TaskCenterPendingApproval({ locator, identity: managedIdentity, current, originalPath, returnState, onReturnToList, historyOnly, pageSignal }: FocusProps) {
  const { aiTaskCenterApi, useAuthStore, identityKey, session } = useRentalTaskCenter();
  const { APP_ROUTES, canAccessRoute } = useRentalAssistant();
  const identity = managedIdentity ?? identityKey();
  const host = useCorePageHost();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const navigate = useNavigate(), client = useQueryClient(), reader = useId();
  const navigateBusiness = useRentalNavigate(), taskNavigation = useAgentTaskNavigation();
  const en = useAiManagementLocale().locale === 'en-US', text = (zh: string, english: string) => en ? english : zh;
  const epoch = session.currentSessionEpoch();
  const presentation = useOriginalTaskPageLifetime(session);
  const observationSignal = useMemo(() => pageSignal ? AbortSignal.any([presentation.signal, pageSignal]) : presentation.signal,
    [presentation.signal, pageSignal]);
  const mounted = useRef(false), retired = useRef(false), issued = useRef(0), retained = useRef(false);
  const managementRefused = useRef(false);
  const accepted = useRef<StandardApproval | undefined>(undefined);
  const previouslyPending = useRef(false);
  const profileTask = useRef(false);
  const memberNavigation = useRef<AbortController | null>(null);
  const retireNavigation = () => {
    const pending = memberNavigation.current; memberNavigation.current = null; pending?.abort();
  };
  const [revision, setRevision] = useState(0), [denied, setDenied] = useState(false);
  const pageCurrent = () => {
    const auth = useAuthStore.getState();
    return mounted.current && presentation.current() && !observationSignal.aborted && session.currentSessionEpoch() === epoch && identityKey() === identity
      && auth.sessionVerified && !!auth.token && !auth.user?.isSaasAdmin && !auth.user?.mustChangePassword
      && auth.user?.id === locator.subjectId && auth.tenant?.tenantId === locator.tenantId
      && auth.currentWorkspaceId === locator.workspaceId && current();
  };
  const readCurrent = () => pageCurrent() && !retired.current && issued.current === revision;
  const key = ['rental-original-approval-focus', reader, epoch, locator, presentation.revision, revision, !!historyOnly];
  const query = useQuery<FocusRead>({ queryKey: key, enabled: presentation.visible && useAuthStore.getState().sessionVerified && !denied,
    retry: false, gcTime: 0, networkMode: 'always',
    refetchOnWindowFocus: 'always', refetchOnReconnect: 'always', structuralSharing: false, meta: { liveRefresh: false },
    queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, session.currentSessionSignal(), observationSignal]);
      const readable = () => !active.aborted && readCurrent();
      let approvalIssue: FocusRead['approvalIssue'];
      try {
        const approval = await readRentalTaskAttentionApproval(aiTaskCenterApi, locator, active, readable);
        if (!readable()) throw Error('AI_SCOPE_CHANGED');
        if (approval && (approval.kind === 'member_name' || !accepted.current
          || sameRentalTaskPendingApprovalBasis(accepted.current, approval)))
          return { approval, until: approval.until, profile: approval.kind === 'member_name' };
      } catch (error) {
        if (!readable()) throw error;
        const denied = conversationReadAccessDenied(error);
        if (denied && !conversationResultRefusalNeedsProof(error)) throw error;
        approvalIssue = denied ? 'not_granted' : 'unavailable';
      }
      // Do not let a closed or unreadable proposal decide whether the same
      // Task still permits the original decision receipt to be checked.
      const task = await readRentalTaskAttentionTask(aiTaskCenterApi, locator, active, readable);
      if (!readable()) throw Error('AI_SCOPE_CHANGED');
      return { approval: null, until: task.until, profile: task.sceneCode === 'ordinary_profile_change', approvalIssue };
    } });
  const retireObservation = useRef<(visibleOnly?: boolean, receiptObserved?: boolean) => void>(() => {});
  const onAccessDenied = () => {
    if (!materialCurrent()) return;
    // The management panel may have failed a timeline or action read. Retire
    // its controls now; the exact proposal and original receipt reauthorize separately.
    if (!historyOnly) managementRefused.current = true;
    retireObservation.current(true);
  };
  useLayoutEffect(() => {
    retireObservation.current = (visibleOnly, receiptObserved) => {
      if (!mounted.current || visibleOnly && !readCurrent()) return;
      // A successful receipt read can withdraw an actionable proposal.
      // It cannot invalidate the receipt-only pane that made that read.
      if (receiptObserved) {
        const settled = client.getQueryState<FocusRead>(key);
        if (settled?.status === 'success' && settled.fetchStatus === 'idle' && settled.data
          && !settled.data.approval && settled.data.until > performance.now()) return;
      }
      retireNavigation();
      setRevision(++issued.current);
      void client.cancelQueries({ queryKey: key, exact: true });
    };
  });
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; retireNavigation(); };
  }, [observationSignal]);
  useLayoutEffect(() => aiTaskCenterApi.subscribeAttentionChanges(change => retireObservation.current(true, change === 'receipt_observed')),
    [aiTaskCenterApi, identity, epoch]);
  useOriginalTaskReadExpiry(query.data?.until ?? Infinity, deadline => {
    const state = client.getQueryState<FocusRead>(key);
    if (readCurrent() && navigator.onLine && state?.status === 'success' && state.fetchStatus === 'idle'
      && state.data?.until === deadline && deadline <= performance.now()) retireObservation.current();
  });
  const read = query.isSuccess && !query.isFetching && query.data.until > performance.now() && readCurrent() ? query.data : undefined;
  const observed = read?.approval;
  const standard = observed?.kind === 'standard' ? observed : undefined;
  const profile = observed?.kind === 'member_name' ? observed.review : undefined;
  const readDenied = readCurrent() && conversationReadAccessDenied(query.error);
  useLayoutEffect(() => {
    if (read) { retained.current = true; profileTask.current = read.profile; }
    if (observed && !historyOnly) previouslyPending.current = true;
    if (standard) accepted.current = standard;
    if (readDenied) { retired.current = true; setDenied(true); }
  }, [read, observed, historyOnly, standard, readDenied]);
  const target = standard ?? accepted.current;
  const lost = denied || readDenied;
  const managementBlocked = !historyOnly && managementRefused.current;
  const receiptOnly = historyOnly === true || managementBlocked || !standard;
  const decisionFocus = useMemo(() => ({ proposalId: locator.proposalId, proposalRevision: locator.proposalRevision, receiptOnly }),
    [locator.proposalId, locator.proposalRevision, receiptOnly]);
  const materialCurrent = () => {
    const state = client.getQueryState<FocusRead>(key);
    return !!read && !lost && readCurrent() && read.until > performance.now() && state?.data === read
      && state.status === 'success' && state.fetchStatus === 'idle';
  };
  const memberRoute = APP_ROUTES.personalMemberDetail;
  const openMember = async (expected: ProfileReview) => {
    if (memberNavigation.current || !materialCurrent() || !canAccessRoute(memberRoute)) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); memberNavigation.current = controller;
    const active = AbortSignal.any([controller.signal, session.currentSessionSignal(), observationSignal]);
    const live = () => memberNavigation.current === controller && !active.aborted && materialCurrent() && canAccessRoute(memberRoute);
    let verified = false;
    try {
      const fresh = await readRentalTaskAttentionApproval(aiTaskCenterApi, locator, active, live, { profileOnly: true });
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      if (fresh?.kind !== 'member_name' || JSON.stringify(fresh.review) !== JSON.stringify(expected)) throw Error('AI_REVISION_CONFLICT');
      verified = true;
      const origin = taskNavigation({ coreId: host.page.coreId, sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: locator.taskId });
      const presentation = rentalTaskApprovalReturnState(taskListScope(session, 'owner'), locator);
      if (!origin || !presentation) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      await navigateBusiness(generatePath(memberRoute.path, { customerId: encodeURIComponent(fresh.review.customerId) }),
        { state: { ...returnState, ...presentation, ...origin } });
    } catch (error) {
      if (live() && !verified) retireObservation.current(true);
      throw error;
    } finally { if (memberNavigation.current === controller) memberNavigation.current = null; }
  };
  useLayoutEffect(() => {
    if (read && materialCurrent()) recordRead(locator.taskId, materialCurrent);
  }, [read, recordRead, locator.taskId]);
  const checking = !lost && (query.isFetching || query.isPending);
  const retry = async () => {
    if (!readCurrent()) throw Error('AI_SCOPE_CHANGED');
    await query.refetch({ throwOnError: true });
  };
  const retryManagement = async () => {
    if (!managementRefused.current || !standard || !materialCurrent()) throw Error('AI_SCOPE_CHANGED');
    managementRefused.current = false;
    retireObservation.current(true);
  };
  const openHistory = (keepProposal: boolean) => {
    // The registered history page independently reads the same Task and
    // proposal revision, even while the pending review port is unavailable.
    if (!pageCurrent() || keepProposal && (lost || retired.current)) return;
    const target = keepProposal ? rentalTaskDecisionReceiptPath(originalPath, locator) : originalTaskDetailPath(originalPath, locator.taskId);
    navigate(target, { state: returnState });
  };
  const message = lost ? text('当前无权读取此原任务。', 'This original task is not accessible.')
    : read?.approvalIssue === 'not_granted' ? text('当前无权读取待审材料。', 'The pending review material is not accessible.')
      : query.error || read?.approvalIssue === 'unavailable' ? text('原提案暂时无法核对。', 'The original proposal could not be checked.')
        : query.data && !read ? text('上次核对已到期。', 'The last check has expired.')
          : historyOnly ? undefined : text('原提案已处理、失效或修订发生变化。', 'The original proposal is no longer pending at the linked revision.');
  return <section aria-label={historyOnly ? text('原提案与决定记录', 'Original proposal and decision') : text('原待审提案', 'Original pending proposal')} aria-busy={checking}>
    <div className="panel-toolbar">
      {onReturnToList && <Button onClick={() => {
        // The parent rechecks its list route independently of this proposal.
        if (!mounted.current || !presentation.current() || observationSignal.aborted
          || session.currentSessionEpoch() !== epoch || identityKey() !== identity) return;
        memberNavigation.current?.abort(); memberNavigation.current = null;
        void client.cancelQueries({ queryKey: key, exact: true });
        onReturnToList();
      }}>{text('返回列表', 'Return to list')}</Button>}
      <Button onClick={() => openHistory(false)}>{text('查看原任务记录', 'View original task record')}</Button>
      {!historyOnly && !lost && <Button onClick={() => openHistory(true)}>
        {observed ? text('只读查看此原提案', 'View this original proposal read-only')
          : text('核对此原提案或决定', 'Check this original proposal or decision')}
      </Button>}
    </div>
    {checking && <p role="status">{historyOnly ? text('正在核对原任务读权…', 'Checking original task access…')
      : text('正在核对原待审提案…', 'Checking the original pending proposal…')}</p>}
    {!checking && !observed && message && <Alert type="warning" title={message}
      action={!lost && <ActionButton variant="secondary" label={text('重新核对', 'Check again')} onAction={retry} />} />}
    {managementBlocked && standard && <Alert type="warning"
      title={text('办理入口暂不可用，仍可只读核对原提案。', 'Approval actions are unavailable. You can still read the original proposal.')}
      action={<ActionButton variant="secondary" label={text('重新核对办理权限', 'Check approval access again')} onAction={retryManagement} />} />}
    {!lost && <OriginalTaskStoredReceipt observation={!observed || historyOnly || managementBlocked ? read : undefined} current={materialCurrent} pageSignal={observationSignal}
      autoCheck={!historyOnly && !observed && previouslyPending.current && !read?.approvalIssue}
      query={{ view: AI_TASK_STORED_RECEIPT.decision, taskId: locator.taskId, proposalId: locator.proposalId,
        proposalRevision: locator.proposalRevision }} />}
    {(historyOnly || managementBlocked) && standard && <OriginalPendingTaskMaterial observation={standard} current={materialCurrent} pageSignal={observationSignal}
      labels={{ title: text('只读原审批材料', 'Read-only original approval material'),
        read: text('读取原审批材料', 'Read the original approval material'), reread: text('重新核对原审批材料', 'Check the original approval material again'),
        denied: text('当前无权查看这份原审批材料。', 'This original approval material is not accessible.'),
        unavailable: text('暂时无法核对这份原审批材料。', 'The original approval material could not be checked.') }}
      readMaterial={(signal, live) => readRentalTaskPendingApprovalReview(aiTaskCenterApi, locator, standard, signal, live)}
      renderMaterial={value => <TaskHumanReviewDetails value={value} />} onChanged={() => retireObservation.current(true)} />}
    {profile && materialCurrent() && <section className={styles.section} aria-label={text('会员姓名修改提案', 'Member name change proposal')}>
      <h3>{text('会员姓名修改提案', 'Member name change proposal')}</h3>
      <dl className={styles.facts}>
        <div><dt>{text('原姓名', 'Original name')}</dt><dd>{profile.change.before}</dd></div>
        <div><dt>{text('提案姓名', 'Proposed name')}</dt><dd>{profile.change.after}</dd></div>
        <div><dt>{text('会员资料版本', 'Member profile revision')}</dt><dd>{profile.change.baseRevision}</dd></div>
        <div><dt>{text('待审截止', 'Review deadline')}</dt><dd>{new Date(profile.expiresAt).toLocaleString(en ? 'en-US' : 'zh-CN')}</dd></div>
      </dl>
      <p className={styles.help}>{text('变更涉及本租户共享会员资料。批准和提交由原会员姓名流程办理。',
        'The change applies to this tenant’s shared member profile. Approval and submission belong to the original member-name workflow.')}</p>
      {canAccessRoute(memberRoute) && <ActionButton intent="review" label={text('打开原会员资料', 'Open original member profile')}
        onAction={() => openMember(profile)} />}
    </section>}
    {/* A source change may follow this very panel's decision. Keep its journal
        mounted while rechecking. Only a fresh exact proposal permits new work. */}
    {!(read?.profile ?? profileTask.current) && !lost && (read || retained.current) &&
      <TaskHumanApproval taskId={locator.taskId} identity={identity} current={materialCurrent} decisionFocus={decisionFocus}
        onAccessDenied={onAccessDenied} requestedProposal={target?.target} reviewOnReturn={receiptOnly ? undefined : standard}
        observationKey={`${presentation.revision}:${revision}:${receiptOnly ? 'withdrawn' : 'current'}`} newWorkAllowed={!receiptOnly} />}
  </section>;
}
