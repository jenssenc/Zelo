import { useRentalTaskCenter } from "./runtime";
import { TaskOpeningProposals } from './TaskOpeningProposals';
import { TaskReadPolicy } from './TaskReadPolicy';
import { TaskParticipants } from './TaskParticipants';
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION } from '@rental-os/platform-contracts';
import { OrderHumanHandoff } from '../assistant/ai-native/OrderHumanHandoff';
import { TaskCalendarDraft } from './TaskCalendarDraft';
import { AI_TASK_CALENDAR_DRAFT_READ_PERMISSIONS } from '@rental-os/shared';
import { MemberNameFlow } from './MemberNameFlow';
import { NotificationChangeFlow } from './NotificationChangeFlow';
/** Owner task observation and explicit human approval/continuation. A cursor
 * grants no execution; original domain services and server configuration do. */
import { useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { AI_TASK_CENTER_ENTRY_PERMISSIONS, AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, AI_SCENE_CODES, type AiTaskSnapshotDraft } from "@rental-os/shared";
import { useAiManagementLocale as useLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { PageHeading as PageHeader, resolveAdminBrandName } from "@rental-os/platform-admin/shell";
import { AnimatedIcon } from "@rental-os/platform-admin/ui";
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, ORIGINAL_TASK_METADATA_READ_WINDOW_MS, useOriginalTaskReadExpiry,
  useAgentTaskNavigation, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { WorkspaceHeaderActiveContext } from '@rental-os/platform-admin/source/components/workspace/WorkspaceHeaderContext';
import { ActionButton, Alert, Button, Select, Accordion, DatePicker, ListFilterBar, ListFilterItem, SearchField } from "@rental-os/platform-admin/ui";
import { corePageText, type CorePageText } from '@rental-os/core-contracts';
import { RENTAL_AGENT_TASK_SOURCE_ID, rentalTaskSceneLabels, rentalTaskSearchScenes } from '../assistant/agent-task-scenes';
import { ListTodo } from 'lucide-react';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';
import { AiTaskWorkbench, type AiTaskDetailReader } from "@rental-os/rental-legacy-ai-admin/source/ai-native/AiTaskWorkbench";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { readTaskCenterDetail, taskCenterModelResults, validateTaskCenterSnapshot, validateTaskCenterSnapshotProgress, TASK_CENTER_FOLLOW_LIMITS,
  taskCenterSnapshotTerminal } from "@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader";
import { TaskUsageObservation } from "./TaskUsageObservation";
import { TaskRuleDraft } from "./TaskRuleDraft";
import { AI_TASK_RULE_DRAFT_READ_PERMISSIONS } from "@rental-os/shared";
import { TaskHumanApproval, type TaskOrderReceipt } from "../assistant/ai-native/TaskHumanApproval";
import { TaskQuoteReprepare } from '../assistant/ai-native/TaskQuoteReprepare';
import { withdrawReviewDrafts } from '../assistant/ai-native/review-draft-lifetime';
import { TaskCancellation } from "@rental-os/rental-legacy-ai-admin/source/ai-native/TaskCancellation";
import { TaskRecovery, type TaskRecoveryStepNavigation, type TaskRecoveryStepReference } from './TaskRecovery';
import { TaskSavedPlans } from './TaskSavedPlans';
import { TaskClarification } from "../assistant/ai-native/TaskClarification";
import { VisibleObservationHost } from '@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost';
import { ConversationHistory } from '../assistant/ai-native/ConversationHistory';
import { AutomationReviewSection, AUTOMATION_REVIEW_ENTRY_PERMISSIONS } from './AutomationReviewSection';
import { WorkbenchInputReviewSession, type WorkbenchQuoteParameterReview } from '../assistant/ai-native/workbench-input-review-session';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { TaskWorkbenchModelControlProvider } from '@rental-os/rental-legacy-ai-admin/source/ai-native/TaskWorkbenchModelControls';
import { readWorkbenchControlResult } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-model-control-session';
import type { AiWorkbenchModelControlObservation, AiApprovalApplicationReferenceDraft, AiTaskReviewQueryDraft } from '@rental-os/shared';
import { bindAiTaskMetadataWindow, isAiTaskMetadataPage, projectAiTaskMetadataWindow,
  type AiTaskMetadataQueryDraft, type AiTaskMetadataWindow } from '@rental-os/platform-contracts';
import { canKeepTaskListAnchors, firstTaskListAnchor, readTaskListLocation, taskListLocationState, taskListReturnState, taskListScope,
  type TaskListAnchor, type TaskListFilters } from './task-list-location';
import { originalTaskDetailPath, originalTaskDetailState, type OriginalTaskDetailView } from './original-task-detail-location';
import { TaskCenterPendingApproval } from './TaskCenterPendingApproval';
import { TaskCenterPendingInput } from './TaskCenterPendingInput';
import { readRentalTaskApprovalFocus, RENTAL_TASK_APPROVAL_FOCUS } from './task-approval-attention-location';
import { readRentalTaskInputFocus, RENTAL_TASK_INPUT_FOCUS } from './task-input-attention-location';

const statusLabels = { queued: "已登记", running: "运行中", waiting_input: "等待补充信息", waiting_confirmation: "等待人工确认",
  waiting_external: "等待外部核对", cancel_requested: "取消已请求", cancelled: "已取消", succeeded: "已完成",
  partially_succeeded: "部分完成", failed: "失败" } as const;
const displayStatus = (status: string) => status === "queued" ? "registered" : status.startsWith("waiting_") ? "waiting" : status;
const sceneLabels: Readonly<Record<string, CorePageText>> = rentalTaskSceneLabels;

type TaskCenterOriginalHistory = { path: string; current(): boolean };
type TaskCenterAuth = ReturnType<ReturnType<typeof useRentalTaskCenter>['useAuthStore']['getState']>;
const taskCenterMemberVerified = (auth: TaskCenterAuth) => auth.sessionVerified && !!auth.token && !!auth.tenant?.tenantId
  && !!auth.currentWorkspaceId && !!auth.user && !auth.user.isSaasAdmin && !auth.user.mustChangePassword;

export function TaskCenterPage({ initialStatus = "all", originalHistory }: {
  initialStatus?: "all" | "waiting_confirmation"; originalHistory?: TaskCenterOriginalHistory;
} = {}) {
  const { useAuthStore, identityKey, session, useNavigation } = useRentalTaskCenter();
  const activity = useTaskCenterPageActivity();
  const location = useLocation(), navigation = useNavigation();

  const { t } = useLocale();
  const auth = useAuthStore();
  const [search] = useSearchParams(), requested = search.getAll('taskId');
  const initialTaskId = requested.length === 1 && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(requested[0]) ? requested[0] : undefined;
  const approvalFocused = search.has(RENTAL_TASK_APPROVAL_FOCUS), inputFocused = search.has(RENTAL_TASK_INPUT_FOCUS);
  const focused = approvalFocused || inputFocused;
  const approval = approvalFocused ? readRentalTaskApprovalFocus(search, initialTaskId) : undefined;
  const input = inputFocused ? readRentalTaskInputFocus(search, initialTaskId) : undefined;
  // The embedded operator view keeps its own navigation. Only the registered
  // task-center page owns these list preferences in browser history.
  const listScope = navigation.originalPath(location.pathname) === '/ai/tasks' ? taskListScope(session, 'owner') : undefined;
  const retained = readTaskListLocation(location.state, listScope, initialTaskId);
  const verified = taskCenterMemberVerified(auth);
  const allowed = verified && AI_TASK_CENTER_ENTRY_PERMISSIONS.some(auth.hasPermission);
  const reviewAllowed = verified && AUTOMATION_REVIEW_ENTRY_PERMISSIONS.some(auth.hasPermission);
  const identity = identityKey();
  const focusScope = (focus: { tenantId: string; workspaceId: string; subjectId: string } | undefined) => focus
    && focus.subjectId === auth.user?.id && focus.tenantId === auth.tenant?.tenantId && focus.workspaceId === auth.currentWorkspaceId;
  return <>
    <PageHeader brandName={resolveAdminBrandName(auth.tenant, auth.user)} icon={<AnimatedIcon name="rules" />} title={t("AI 任务中心")} />
    {focused ? allowed && listScope && originalHistory && activity.active && approval && focusScope(approval)
      ? <TaskCenterPendingApproval key={JSON.stringify([identity, location.key, activity.version, approval])} locator={approval} identity={identity}
        current={() => activity.current() && originalHistory.current()} originalPath={originalHistory.path}
        returnState={taskListReturnState(location.state, listScope, approval.taskId)} />
      : allowed && listScope && originalHistory && activity.active && input && focusScope(input)
        ? <TaskCenterPendingInput key={JSON.stringify([identity, location.key, activity.version, input])} locator={input} identity={identity}
          current={() => activity.current() && originalHistory.current()} originalPath={originalHistory.path} taskCenterPath={location.pathname}
          returnState={taskListReturnState(location.state, listScope, input.taskId)} />
        : <Alert type="warning" title={t('当前范围无法查看所选原事项。')} />
      : requested.length > 0 && !initialTaskId ? <Alert type="warning" title={t('原任务定位无效，未读取或执行任务。')} />
      : allowed ? <TaskCenterSession key={identity} identity={identity} tenantId={auth.tenant!.tenantId} workspaceId={auth.currentWorkspaceId!}
      initialStatus={initialStatus} initialTaskId={initialTaskId} participantFocus={!!initialTaskId && !!retained && location.state?.rentalParticipantTask === initialTaskId} listScope={listScope} retained={retained} originalHistory={originalHistory} />
      : <Alert type="warning" title={t("当前没有任务中心读取入口权限。")}/>}
    {!focused && reviewAllowed && activity.active && <AutomationReviewSection key={`review:${identity}:${activity.version}`} identity={identity}
      current={() => activity.current() && identityKey() === identity} />}
  </>;
}
interface TaskCenterSessionProps {
  identity: string; tenantId: string; workspaceId: string;
  initialStatus: "all" | "waiting_confirmation"; initialTaskId?: string;
  participantFocus?: boolean; listScope?: string; retained?: ReturnType<typeof readTaskListLocation>; originalHistory?: TaskCenterOriginalHistory;
}
interface TaskCenterCollectionState {
  opened: boolean; status: string; sceneCode: string;
  searchDraft: string; queryText: string;
  period: [Dayjs, Dayjs] | null; rangeError: boolean;
}
type TaskCenterCursor = TaskListAnchor;
const firstTaskCenterCursor = firstTaskListAnchor;
type TaskCenterDetailWindow = { taskId: string; generation: number; readAccessEpoch: number; until: number; snapshot: AiTaskSnapshotDraft };
type TaskCenterSelectionContext = Pick<AiTaskSnapshotDraft, 'taskId' | 'sceneCode' | 'status'>;
function taskCenterReadDenied(error: unknown) {
  const failure = error as { code?: string; message?: string; response?: { status?: number; data?: { code?: string } } } | null;
  return [401, 403].includes(failure?.response?.status ?? 0)
    || [failure?.code, failure?.message, failure?.response?.data?.code].includes('AI_ACCESS_DENIED');
}

function recoveryOriginalView(snapshot: AiTaskSnapshotDraft, { snapshot: recovery, step }: TaskRecoveryStepReference): OriginalTaskDetailView | undefined {
  if (snapshot.taskId !== recovery.task.taskId || snapshot.revision !== recovery.task.revision || snapshot.cursor !== recovery.task.eventCursor
    || snapshot.status !== recovery.task.status || !recovery.steps.includes(step)) return;
  const registered = snapshot.steps.find(candidate => candidate.runId === recovery.run.runId && candidate.stepId === step.stepId
    && candidate.status === step.status && candidate.revision === step.revision && candidate.sequence === step.sequence);
  if (!registered) return;
  if (registered.kind === 'confirmation' && registered.status !== 'pending' && registered.status !== 'running')
    return { receipt: { runId: registered.runId, stepId: registered.stepId } };
  const model = taskCenterModelResults(snapshot).find(candidate => candidate.runId === registered.runId && candidate.stepId === registered.stepId
    && candidate.resultId === step.resultRef && step.artifacts.filter(artifact => artifact.resultRef === candidate.resultId).length === 1);
  if (model) return { model };
}
/** A retained tab can keep its task selection, but none of its old reads or
 * deferred commands may become current again when that same tab returns. */
function useTaskCenterPageActivity() {
  const active = useContext(WorkspaceHeaderActiveContext);
  const scope = useRef({ active, version: 0, live: true });
  if (scope.current.active !== active) {
    scope.current.live = false;
    scope.current = { active, version: scope.current.version + 1, live: true };
  }
  const opened = scope.current;
  useLayoutEffect(() => { opened.live = true; return () => { opened.live = false; }; }, [opened]);
  return { active, version: opened.version, current: () => scope.current === opened && opened.live && opened.active };
}
function initialCollectionState({ initialStatus, initialTaskId, retained }: TaskCenterSessionProps): TaskCenterCollectionState {
  const saved = retained?.filters;
  return { opened: !!initialTaskId || retained?.opened === true, status: saved?.status ?? (retained || initialTaskId ? 'all' : initialStatus),
    sceneCode: saved?.sceneCode ?? 'all', searchDraft: saved?.query ?? '', queryText: saved?.query ?? '',
    period: saved?.createdFrom && saved.createdBefore ? [dayjs(saved.createdFrom), dayjs(saved.createdBefore)] : null, rangeError: false };
}
function TaskCenterSession(props: TaskCenterSessionProps) {
  const [locator, setLocator] = useState(props.initialTaskId);
  const [collection, setCollection] = useState(() => initialCollectionState(props));
  // Filters belong to this identity's collection; task details and pending
  // review material belong to one locator. Removing a deep link to filter the
  // collection must keep the just-selected filters and its explicit read intent.
  if (locator !== props.initialTaskId) {
    setLocator(props.initialTaskId);
    if (props.initialTaskId || props.retained) setCollection(initialCollectionState(props));
  }
  return <TaskCenterReader key={props.initialTaskId ?? ''} {...props} collection={collection} setCollection={setCollection} />;
}
function TaskCenterReader({ identity, tenantId, workspaceId, initialTaskId, participantFocus, listScope, retained, originalHistory, collection, setCollection }: TaskCenterSessionProps & {
  collection: TaskCenterCollectionState; setCollection: Dispatch<SetStateAction<TaskCenterCollectionState>>;
}) {
  const { useAuthStore, aiTaskCenterApi, createAiWorkbenchDisplayPort, identityKey, aiTaskRecoveryApi, currentSessionSignal } = useRentalTaskCenter();
  const recordRead = useOriginalTaskReadRecorder('rental', 'ai-tasks');
  const queryClient = useQueryClient(), reader = useId();
  const activity = useTaskCenterPageActivity();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();

  const { t, locale } = useLocale();
  const [search, setSearch] = useSearchParams();
  const [taskLocator, setTaskLocator] = useState(initialTaskId);
  const mounted = useRef(false);
  const { opened, status, sceneCode, searchDraft, queryText, period, rangeError } = collection;
  const updateCollection = (patch: Partial<TaskCenterCollectionState>) => {
    if (mounted.current) setCollection(value => ({ ...value, ...patch }));
  };
  const setOpened = (opened: boolean) => updateCollection({ opened });
  const [readAccessEpoch, setReadAccessEpoch] = useState(0);
  const [historyOpen, setHistoryOpen] = useState<string[]>([]);
  const [notificationTask, setNotificationTask] = useState<{ taskId: string; runId: string } | null>(null);
  const [cursors, setCursors] = useState<TaskCenterCursor[]>(() => initialTaskId ? [firstTaskCenterCursor] : retained?.cursors ?? [firstTaskCenterCursor]);
  const [page, setPage] = useState(() => initialTaskId ? 1 : retained?.cursors.length ?? 1);
  const [pageGeneration, setPageGeneration] = useState(0);
  const pageGenerationRef = useRef(0);
  const [listRestarted, setListRestarted] = useState(!initialTaskId && retained?.restarted === true);
  const [selected, setSelected] = useState<string | null>(initialTaskId ?? null);
  // This is only the selected task's UI context, never an action grant. Each
  // approval/draft/recovery reader reauthorizes its own original source.
  const [selectionContext, setSelectionContext] = useState<TaskCenterSelectionContext | null>(null);
  const [detailWindow, setDetailWindow] = useState<TaskCenterDetailWindow | null>(null);
  const detailGeneration = useRef(0);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [detailReadExpired, setDetailReadExpired] = useState(false);
  const [modelControlResult, setModelControlResult] = useState<AiWorkbenchModelControlObservation | null>(null);
  const [requestedProposal, setRequestedProposal] = useState<(AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft }) | null>(null);
  const [detailSections, setDetailSections] = useState<string[]>([]);
  // Intent/retirement is synchronous. An older concurrent render must not copy
  // its lagging state back into these guards and revive a retired callback.
  const selectedOwner = useRef(selected);
  const readAccessOwner = useRef(readAccessEpoch);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [followTask, setFollowTask] = useState<string | null>(null);
  const [followEpoch, setFollowEpoch] = useState(0);
  const [followError, setFollowError] = useState(false);
  const [liveSnapshot, setLiveSnapshot] = useState<AiTaskSnapshotDraft | null>(null);
  const followOwner = useRef<{ active: boolean; reads: number; deadline: number; request?: AbortController; snapshot?: AiTaskSnapshotDraft }>(
    { active: false, reads: 0, deadline: 0 });
  const stopFollowing = () => { followOwner.current.active = false; followOwner.current.request?.abort(); setFollowTask(null); };
  const [visible, setVisible] = useState(() => !document.hidden);
  const retireDetail = () => { detailGeneration.current += 1; setDetailWindow(null); };
  const clearSelectedDetail = () => { retireDetail(); selectedOwner.current = null; setSelected(null);
    setSelectionContext(null); setDetailReadExpired(false); };
  const revokeSelectedTask = () => {
    const taskId = selectedOwner.current;
    clearSelectedDetail();
    // Confirmed original Task revocation also withdraws its retained drafts;
    // unlike an expired read window, it must not park old source material.
    if (taskId && identityKey() === identity) withdrawReviewDrafts(currentSessionSignal(), identity, taskId);
  };
  const selectedDetailWindow = detailWindow?.taskId === selected && detailWindow.readAccessEpoch === readAccessEpoch ? detailWindow : null;
  useLayoutEffect(() => {
    if (detailWindow && (!visible || detailWindow.taskId !== selected || detailWindow.readAccessEpoch !== readAccessEpoch)) retireDetail();
  }, [detailWindow, selected, readAccessEpoch, visible]);
  useEffect(() => { setModelControlResult(null); setRequestedProposal(null); }, [selected, visible, readAccessEpoch]);
  useLayoutEffect(() => {
    const retireRead = () => {
      readAccessOwner.current += 1; setReadAccessEpoch(readAccessOwner.current);
      stopFollowing(); setLiveSnapshot(null); retireDetail();
      setDetailReadExpired(selectedOwner.current !== null); setNotificationTask(null);
    };
    const change = () => { retireRead(); setVisible(!document.hidden); };
    // Another tab can rotate the token without changing member or session
    // epoch. A quick re-verification must not revive a read from before it.
    const stopAuth = useAuthStore.subscribe((next, before) => {
      if (before.sessionVerified && !next.sessionVerified) retireRead();
    });
    document.addEventListener('visibilitychange', change);
    return () => { stopAuth(); document.removeEventListener('visibilitychange', change); };
  }, [useAuthStore]);
  useEffect(() => () => { followOwner.current.active = false; followOwner.current.request?.abort(); }, [identity, selected]);
  const current = () => {
    const auth = useAuthStore.getState();
    return mounted.current && readAccessOwner.current === readAccessEpoch && activity.current() && identityKey() === identity
      && !document.hidden && taskCenterMemberVerified(auth) && AI_TASK_CENTER_ENTRY_PERMISSIONS.some(auth.hasPermission);
  };
  const taskCurrent = () => selected !== null && selectedOwner.current === selected && current();
  useLayoutEffect(() => {
    if (activity.version === 0) return;
    readAccessOwner.current += 1; setReadAccessEpoch(readAccessOwner.current);
    stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(selectedOwner.current !== null);
  }, [activity.version]);
  useOriginalTaskReadExpiry(selectedDetailWindow?.until ?? Infinity, () => {
    const observed = selectedDetailWindow;
    if (!observed || observed.until > performance.now() || detailGeneration.current !== observed.generation
      || selectedOwner.current !== observed.taskId || readAccessOwner.current !== observed.readAccessEpoch || !current()) return;
    // Expiring an observation does not close its task or discard a human draft
    // or pending original operation owned by an independently authorized panel.
    retireDetail(); setDetailReadExpired(true); stopFollowing(); setLiveSnapshot(null); setModelControlResult(null);
  });
  const controlHost = useMemo(() => ({ identity, taskId: selected,
    current: () => selected !== null && selectedOwner.current === selected && current()
      && readAccessOwner.current === readAccessEpoch,
    refresh: async (value: AiWorkbenchModelControlObservation, signal: AbortSignal) => {
      const same = () => selected !== null && value.taskId === selected && selectedOwner.current === selected
        && readAccessOwner.current === readAccessEpoch && current() && !signal.aborted;
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      await readWorkbenchControlResult(aiTaskCenterApi, value, signal, same);
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      stopFollowing(); setLiveSnapshot(null); setFollowError(false); setModelControlResult(structuredClone(value));
    },
  }), [identity, selected, readAccessEpoch, activity.version]);
  const inputReview = useMemo(() => new WorkbenchInputReviewSession({ readQuestion: aiTaskCenterApi.input },
    () => selected !== null && selectedOwner.current === selected && current()
      && readAccessOwner.current === readAccessEpoch), [identity, selected, readAccessEpoch, activity.version]);
  const inputReviewState = useSyncExternalStore(inputReview.subscribe, inputReview.snapshot, inputReview.snapshot);
  useEffect(() => { inputReview.activate(); return () => inputReview.dispose(); }, [inputReview]);
  const displayPort = useMemo(() => createAiWorkbenchDisplayPort({ tenantId, workspaceId,
    current,
    reviewCandidate: async (candidate, fields, signal) => {
      if (!selected || selectedOwner.current !== selected || candidate.binding.taskId !== selected) throw Error('AI_SCOPE_CHANGED');
      const review = await inputReview.reviewCandidate(candidate, fields, signal);
      if (signal.aborted || selectedOwner.current !== selected || !current()) throw Error('AI_SCOPE_CHANGED');
      const section = 'kind' in review && review.kind === 'quote_parameters' ? 'approval' : 'input';
      setDetailSections(sections => sections.includes(section) ? sections : [...sections, section]);
    },
    openConfirmation: async (binding, proposal, signal) => {
      const same = () => selected !== null && binding.taskId === selected && selectedOwner.current === selected && current() && !signal.aborted;
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(binding.taskId, signal), binding.taskId);
      if (!same() || snapshot.status !== 'waiting_confirmation') throw Error('AI_REVISION_CONFLICT');
      const candidates = snapshot.steps.filter(step => step.kind === 'confirmation' && step.status === 'running');
      if (candidates.length !== 1) throw Error('AI_RESOURCE_UNAVAILABLE');
      const target = { taskId: binding.taskId, runId: candidates[0].runId, stepId: candidates[0].stepId };
      const review = await aiTaskCenterApi.review(target, signal), original = review.review.proposal;
      if (!same() || review.taskId !== target.taskId || review.runId !== target.runId || review.stepId !== target.stepId
        || review.taskRevision !== snapshot.revision || review.businessExecution !== 'not_attested'
        || original.payload.taskId !== binding.taskId || original.status !== 'pending_confirmation'
        || original.payload.scope.kind !== 'workspace' || original.payload.scope.tenantId !== tenantId
        || original.payload.scope.workspaceId !== workspaceId || !displaySame(proposal, {
          contractVersion: original.payload.contractVersion, proposalId: original.payload.proposalId,
          proposalRevision: original.payload.revision, reviewedPayloadHash: original.payloadHash })) throw Error('AI_REVISION_CONFLICT');
      setRequestedProposal({ ...target, proposal: structuredClone(proposal) });
      setDetailSections(sections => sections.includes('approval') ? sections : [...sections, 'approval']);
    } }), [identity, tenantId, workspaceId, inputReview, selected]);
  useEffect(() => { displayPort.activate(); return () => displayPort.dispose(); }, [displayPort]);
  const revalidateParameters = useCallback(async (review: WorkbenchQuoteParameterReview, signal: AbortSignal) => {
    const same = () => selected !== null && selectedOwner.current === selected && review.candidate.binding.taskId === selected
      && current() && !signal.aborted && displaySame(inputReview.snapshot().parameters, review);
    if (!same()) throw Error('AI_SCOPE_CHANGED');
    if (!displayPort.reviewCandidate) throw Error('AI_RESOURCE_UNAVAILABLE');
    // The original display port revalidates its retained source and field
    // witness before publishing a fresh candidate review to this owner.
    await displayPort.reviewCandidate(structuredClone(review.candidate), signal);
    const updated = inputReview.snapshot().parameters;
    if (!same() || !updated) throw Error('AI_SCOPE_CHANGED');
    return structuredClone(updated.fieldMaterial);
  }, [identity, selected, inputReview, displayPort]);
  const initiator = useAuthStore.getState().user;
  const listFilters = (applied: TaskCenterCollectionState): TaskListFilters => ({
    ...(applied.queryText ? { query: applied.queryText } : {}),
    ...(applied.status !== 'all' ? { status: applied.status as NonNullable<TaskListFilters['status']> } : {}),
    ...(applied.sceneCode !== 'all' ? { sceneCode: applied.sceneCode } : {}),
    ...(applied.period ? { createdFrom: applied.period[0].toISOString(), createdBefore: applied.period[1].toISOString() } : {}) });
  const historyCurrent = (taskId: string) => !!listScope && selected === taskId && taskCurrent() && originalHistory?.current() === true;
  const savedList = (taskId: string) => rangeError ? undefined : taskListLocationState(listScope, {
    filters: listFilters(collection), cursors: taskLocator ? retained?.cursors ?? cursors : cursors,
    restarted: taskLocator ? retained?.restarted ?? false : listRestarted, opened: true,
  }, taskId);
  const openOriginal = (taskId: string, view: OriginalTaskDetailView, origin: Element, accept: () => boolean) => {
    if (!originalHistory || !origin.isConnected || !accept() || !historyCurrent(taskId)) return false;
    navigate(originalTaskDetailPath(originalHistory.path, taskId, view), { state: savedList(taskId) });
    return true;
  };
  const openOrderReceipt = originalHistory?.current() ? (receipt: TaskOrderReceipt, origin: Element) => {
    openOriginal(receipt.taskId, { receipt: { runId: receipt.runId, stepId: receipt.stepId } }, origin, taskCurrent);
  } : undefined;
  const orderReturn = (step: AiTaskReviewQueryDraft) => {
    if (!historyCurrent(step.taskId) || !taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: step.taskId })) return;
    return { taskId: step.taskId, presentation: () => historyCurrent(step.taskId) ? { ...savedList(step.taskId),
      ...originalTaskDetailState(listScope, step.taskId, { receipt: { runId: step.runId, stepId: step.stepId } }) } : undefined };
  };
  const currentRecoveryView = (reference: TaskRecoveryStepReference) => {
    const window = selectedDetailWindow;
    return window && detailGeneration.current === window.generation && window.until > performance.now() && historyCurrent(window.taskId)
      ? recoveryOriginalView(window.snapshot, reference) : undefined;
  };
  const recoveryNavigation: TaskRecoveryStepNavigation | undefined = originalHistory && selectedDetailWindow ? {
    canOpen: reference => !!currentRecoveryView(reference),
    open: (reference, origin, accept) => {
      const view = currentRecoveryView(reference);
      if (!view || !openOriginal(reference.snapshot.task.taskId, view, origin, accept)) throw Error('AI_SCOPE_CHANGED');
    },
  } : undefined;
  const retainList = (applied: TaskCenterCollectionState, anchors: readonly TaskCenterCursor[], restarted: boolean, leaveTask = false) => {
    if (!current() || applied.rangeError && !leaveTask) return;
    if ((!listScope || !canKeepTaskListAnchors(anchors)) && !leaveTask) return;
    const params = new URLSearchParams(search);
    if (leaveTask) params.delete('taskId');
    const state = applied.rangeError ? undefined : taskListLocationState(listScope,
      { filters: listFilters(applied), cursors: anchors, restarted, opened: applied.opened });
    setSearch(params, { replace: true, state });
  };
  const selectFromList = (taskId: string) => {
    if (!listScope || taskLocator) return false;
    const params = new URLSearchParams(search);
    params.set('taskId', taskId);
    advanceListGeneration();
    setSearch(params, { state: taskListLocationState(listScope,
      { filters: listFilters(collection), cursors, restarted: listRestarted, opened: true }, taskId) });
    return true;
  };
  const position = cursors[page - 1] ?? firstTaskCenterCursor;
  const cursorCurrent = () => position.until > performance.now();
  const advanceListGeneration = () => {
    const next = pageGenerationRef.current + 1;
    pageGenerationRef.current = next; setPageGeneration(next);
  };
  const resetPagination = () => { advanceListGeneration(); setPage(1); setCursors([firstTaskCenterCursor]); };
  const restartList = () => {
    if (initialTaskId || !current()) return;
    setListRestarted(true); resetPagination(); retainList(collection, [firstTaskCenterCursor], true);
  };
  const changeFilters = (patch: Partial<TaskCenterCollectionState>) => {
    if (!current()) return;
    updateCollection(patch); setListRestarted(false); resetPagination(); setTaskLocator(undefined);
    retainList({ ...collection, ...patch }, [firstTaskCenterCursor], false, search.has('taskId'));
  };
  const applySearch = (value: string) => {
    if (!current()) return;
    const next = value.trim().slice(0, 160);
    if (next !== queryText) changeFilters({ queryText: next });
  };
  const searchSceneCodes = rentalTaskSearchScenes(queryText);
  const command: AiTaskMetadataQueryDraft = { ...(initiator?.id ? { initiatorId: initiator.id } : {}),
    ...(taskLocator ? { limit: 1, taskIds: [taskLocator] } : { ...listFilters(collection), limit: 20,
      ...(position.cursor ? { cursor: position.cursor } : {}), ...(searchSceneCodes.length ? { searchSceneCodes } : {}) }) };
  const listKey = ["ai-task-center", identity, reader, readAccessEpoch, activity.version, command, page, pageGeneration];
  const query = useQuery<AiTaskMetadataWindow>({ queryKey: listKey,
    enabled: opened && visible && activity.active && !rangeError && cursorCurrent(),
    // One explicit refresh. No ambient query polling creates AI activity.
    retry: false, gcTime: 0, refetchInterval: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const issuedGeneration = pageGeneration;
      const listCurrent = () => !signal.aborted && pageGenerationRef.current === issuedGeneration && current() && cursorCurrent();
      if (!listCurrent() || !initiator?.id) throw Error("AI_SCOPE_CHANGED");
      if (rangeError) throw Error('AI_INVALID_INPUT');
      const started = performance.now();
      let result: Awaited<ReturnType<typeof aiTaskCenterApi.list>>;
      try { result = await aiTaskCenterApi.list(command, signal); }
      catch (error) {
        if (taskLocator && listCurrent() && taskCenterReadDenied(error)) {
          stopFollowing(); setLiveSnapshot(null); revokeSelectedTask(); setOpened(false);
        }
        throw error;
      }
      if (!listCurrent() || !isAiTaskMetadataPage(result, command)
        || result.nextCursor && cursors.some(value => value.cursor === result.nextCursor)) throw Error("AI_RESOURCE_UNAVAILABLE");
      return bindAiTaskMetadataWindow(result, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS);
    } });
  useOriginalTaskReadExpiry(position.until, () => { if (!cursorCurrent()) restartList(); });
  const listObserved = query.isSuccess && current() && cursorCurrent() && pageGenerationRef.current === pageGeneration ? query.data : undefined;
  const listView = listObserved ? projectAiTaskMetadataWindow(listObserved, performance.now()) : undefined;
  useOriginalTaskReadExpiry(listView?.nextExpiry ?? Infinity, () => {});
  const listExpired = !!listObserved && !!listView?.needsRecheck;
  useEffect(() => {
    const failure = query.error as { code?: string; message?: string; response?: { data?: { code?: string } } } | null;
    const staleCursor = [failure?.code, failure?.response?.data?.code, failure?.message]
      .some(code => ['AI_INVALID_INPUT', 'AI_REVISION_CONFLICT'].includes(code ?? ''));
    if (!initialTaskId && page > 1 && staleCursor) restartList();
  }, [query.error, page, pageGeneration]);
  const movePage = (next: number, continuation?: TaskCenterCursor) => {
    if (!current() || pageGenerationRef.current !== pageGeneration || next < 1 || next > page + 1 || next === page) return;
    if (!cursorCurrent()) { restartList(); return; }
    let anchors: TaskCenterCursor[];
    if (next > page) {
      if (!continuation || continuation.until <= performance.now()) { restartList(); return; }
      anchors = [...cursors.slice(0, page), continuation];
    } else {
      const target = cursors[next - 1];
      if (!target || target.until <= performance.now()) { restartList(); return; }
      anchors = cursors.slice(0, next);
    }
    setListRestarted(false);
    advanceListGeneration(); setCursors(anchors); setPage(next); retainList(collection, anchors, false);
  };
  const retryList = () => {
    if (!current()) return;
    const failure = query.error as { code?: string; message?: string; response?: { data?: { code?: string } } } | null;
    const staleCursor = [failure?.code, failure?.response?.data?.code, failure?.message]
      .some(code => ['AI_INVALID_INPUT', 'AI_REVISION_CONFLICT'].includes(code ?? ''));
    if (!cursorCurrent() || page > 1 && staleCursor) { restartList(); return; }
    return query.refetch({ throwOnError: true });
  };
  // A single React Query owner reads the persisted snapshot, never starts or
  // resumes a run. No polling before a separate, explicit human opt-in.
  const follow = useQuery<AiTaskSnapshotDraft>({ queryKey: ['ai-task-center-follow', identity, followTask, followEpoch],
    enabled: opened && visible && activity.active && selected !== null && followTask === selected,
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0,
    meta: { liveRefresh: false },
    refetchInterval: query => query.state.status === 'error' || !followOwner.current.active
      || followOwner.current.reads >= TASK_CENTER_FOLLOW_LIMITS.maxReads || performance.now() >= followOwner.current.deadline
      || query.state.data && taskCenterSnapshotTerminal(query.state.data) ? false : TASK_CENTER_FOLLOW_LIMITS.intervalMs,
    queryFn: async ({ signal }) => {
      const taskId = followTask, owner = followOwner.current;
      const same = () => current() && selectedOwner.current === taskId && owner.active && owner === followOwner.current && !signal.aborted;
      if (!taskId || !same() || owner.reads >= TASK_CENTER_FOLLOW_LIMITS.maxReads || performance.now() >= owner.deadline) throw Error('AI_SCOPE_CHANGED');
      const controller = new AbortController(); owner.request = controller; owner.reads++;
      try {
        const value = validateTaskCenterSnapshotProgress(validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId,
          AbortSignal.any([signal, controller.signal, AbortSignal.timeout(TASK_CENTER_FOLLOW_LIMITS.requestMs)])), taskId), owner.snapshot);
        if (!same() || controller.signal.aborted) throw Error('AI_SCOPE_CHANGED');
        owner.snapshot = structuredClone(value); setLiveSnapshot(value);
        setSelectionContext({ taskId: value.taskId, sceneCode: value.sceneCode, status: value.status });
        return value;
      } finally { if (owner.request === controller) owner.request = undefined; }
    } });
  const followFailed = followTask === selected && followOwner.current.active && follow.isError;
  useEffect(() => {
    if (followTask === selected && followOwner.current.active && follow.data && taskCenterSnapshotTerminal(follow.data)) stopFollowing();
  }, [followTask, selected, follow.data]);
  // Preserve the last observation when the user stops. Clearing it would
  // change the detail reader and accidentally trigger another read on stop.
  const observed = !followFailed && liveSnapshot?.taskId === selected ? liveSnapshot : undefined;
  const observationKey = observed ? `${observed.taskId}:${observed.revision}:${observed.cursor}` : '';
  const readTask: AiTaskDetailReader = useCallback(async (taskId, _context, signal) => {
    if (!current() || selectedOwner.current !== taskId || signal.aborted) throw Error('AI_SCOPE_CHANGED');
    const started = performance.now(), issuedGeneration = ++detailGeneration.current;
    // A fresh explicit read supersedes the old observation's deadline. Its
    // timer cannot retire the replacement while that replacement is in flight.
    setDetailWindow(null);
    const same = () => current() && selectedOwner.current === taskId && readAccessOwner.current === readAccessEpoch
      && detailGeneration.current === issuedGeneration && !signal.aborted;
    if (!same()) throw Error("AI_SCOPE_CHANGED");
    const { snapshot, result, coverage } = modelControlResult?.taskId === taskId
      ? await readWorkbenchControlResult(aiTaskCenterApi, modelControlResult, signal, same)
      : await readTaskCenterDetail(aiTaskCenterApi, taskId, signal, same);
    if (!same() || snapshot.contractVersion !== AI_TASK_DRAFT_VERSION || snapshot.taskId !== taskId
      || !AI_TASK_STATUSES_DRAFT.includes(snapshot.status) || !Array.isArray(snapshot.steps) || snapshot.steps.length > 1000
      || !/^(0|[1-9][0-9]{0,19})$/u.test(snapshot.cursor)) throw Error("AI_RESOURCE_UNAVAILABLE");
    // A paginated collection is not the selected task's authorization owner.
    // Recheck the exact original Task and its known read deadline before showing
    // a detail, including after its collection row has expired or moved pages.
    const subjectId = useAuthStore.getState().user?.id;
    if (!subjectId || !same()) throw Error('AI_SCOPE_CHANGED');
    const metadataQuery: AiTaskMetadataQueryDraft = { limit: 1, taskIds: [taskId], initiatorId: subjectId };
    const metadataStarted = performance.now();
    let metadata: Awaited<ReturnType<typeof aiTaskCenterApi.list>>;
    try { metadata = await aiTaskCenterApi.list(metadataQuery, signal); }
    catch (error) {
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      if (taskCenterReadDenied(error)) {
        stopFollowing(); setLiveSnapshot(null); revokeSelectedTask();
      }
      throw error;
    }
    if (!same()) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskMetadataPage(metadata, metadataQuery) || metadata.nextCursor !== null) throw Error('AI_RESOURCE_UNAVAILABLE');
    const [record] = bindAiTaskMetadataWindow(metadata, metadataStarted, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS).records;
    if (!record) { revokeSelectedTask(); throw Error('AI_ACCESS_DENIED'); }
    const task = record.task;
    if (task.taskId !== taskId || task.revision !== snapshot.revision || task.status !== snapshot.status || task.sceneCode !== snapshot.sceneCode
      || task.sceneVersion !== snapshot.sceneVersion || task.createdAt !== snapshot.createdAt || task.updatedAt !== snapshot.updatedAt
      || task.cancelRequestedAt !== snapshot.cancelRequestedAt) throw Error('AI_REVISION_CONFLICT');
    const until = Math.min(started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, record.until);
    if (!same() || until <= performance.now()) throw Error('AI_SCOPE_CHANGED');
    const generation = ++detailGeneration.current;
    const detailCurrent = () => current() && selectedOwner.current === taskId && readAccessOwner.current === readAccessEpoch
      && detailGeneration.current === generation && !signal.aborted && until > performance.now();
    if (!detailCurrent()) throw Error('AI_SCOPE_CHANGED');
    setDetailWindow({ taskId, generation, readAccessEpoch, until, snapshot }); setDetailReadExpired(false);
    setSelectionContext({ taskId, sceneCode: snapshot.sceneCode, status: snapshot.status });
    recordRead(snapshot.taskId, detailCurrent);
    return { task: { id: taskId, status: displayStatus(snapshot.status), scene: snapshot.sceneCode, updatedAt: snapshot.updatedAt },
      confirmationSteps: snapshot.steps.filter(step => step.kind === "confirmation").map(step => ({ runId: step.runId, stepId: step.stepId })),
      ...(result?.status === "available" ? { modelText: result.text!.value, modelObservation: result } : {}),
      steps: snapshot.steps.map(step => ({ id: step.stepId, taskId, status: step.status === "pending" ? "registered" : step.status,
        action: `${step.runId} / ${step.sequence}`, occurredAt: null })),
      factRows: [{ label: t("任务修订"), value: String(snapshot.revision) }, { label: t("持久事件水位"), value: snapshot.cursor },
        { label: t("观察时间依据"), value: formatTimestamp(snapshot.updatedAt).value },
        { label: t("事件范围"), value: t(coverage === 'original_control_reference' ? '按已核对的原模型操作定位读取本次结果。'
          : coverage === "reset_required" ? "历史游标已失效，不补造事件；仅按现存引用独立复验结果。"
          : coverage === "first_page_only" ? "仅前50条保留事件，未加载后续；本页结果不是最新结果保证。" : "当前保留事件，未证明完整业务历史。") },
        { label: t("原结果"), value: t(result?.status === "available" ? "当前事实及来源复验后可读，AI文本不是业务执行证据。"
          : result?.status === "stale" ? "事实已变化，旧正文不显示，请回原业务页核对。"
            : result?.status === "unknown" ? "结果待核对，不自动重试。" : result?.status === "failed" ? "原步骤失败，未产生可展示答案。"
              : "本次没有可读取的结果，不能推断未执行或已成功。") }] };
  }, [identity, t, observationKey, modelControlResult, readAccessEpoch, activity.version, detailAttempt, recordRead]);
  const readConfirmation = useCallback(async (reference: { taskId: string; runId: string; stepId: string }, signal: AbortSignal) => {
    const same = () => current() && selectedOwner.current === reference.taskId && readAccessOwner.current === readAccessEpoch && !signal.aborted;
    if (!same()) throw Error("AI_SCOPE_CHANGED");
    try {
      const result = await aiTaskCenterApi.confirmation(reference, signal);
      if (!same()) throw Error("AI_SCOPE_CHANGED");
      return result;
    } catch (failure) {
      if (!same()) throw Error("AI_SCOPE_CHANGED");
      if ([401, 403].includes((failure as { response?: { status?: number } }).response?.status ?? 0)) { clearSelectedDetail(); setOpened(false); }
      throw failure;
    }
  }, [identity, readAccessEpoch, activity.version]);
  const readSource = useCallback<NonNullable<import('@rental-os/rental-legacy-ai-admin/source/ai-native/AiTaskWorkbench').AiTaskWorkbenchProps['readSource']>>(async (reference, signal) => {
    const same = () => current() && selectedOwner.current === reference.taskId && readAccessOwner.current === readAccessEpoch && !signal.aborted;
    if (!same()) throw Error('AI_SCOPE_CHANGED');
    try {
      const result = await aiTaskCenterApi.source(reference, signal);
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      return result;
    } catch (failure) {
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      if ([401, 403].includes((failure as { response?: { status?: number } }).response?.status ?? 0)) { clearSelectedDetail(); setOpened(false); }
      throw failure;
    }
  }, [identity, readAccessEpoch, activity.version]);
  const originalPage = query.error || rangeError || !current() ? undefined : listView;
  // Only this currently reauthorized row is refreshed; not a claim that every
  // page/order was observed, nor a model-derived optimistic status update.
  const data = originalPage && { items: originalPage.items.map(row => observed?.taskId === row.taskId
    ? { ...row, status: observed.status, revision: observed.revision, updatedAt: observed.updatedAt, cancelRequestedAt: observed.cancelRequestedAt } : row)
    .filter(row => taskLocator || status === 'all' || row.status === status), nextCursor: originalPage.nextCursor };
  const selectedContext = selectionContext?.taskId === selected ? selectionContext : undefined;
  const selectedStatus = observed?.status ?? selectedContext?.status;
  // Initialize only for a different task or workflow state; ordinary refreshes
  // and candidate review updates preserve the user's controlled panel choices.
  useEffect(() => { setDetailSections(participantFocus && selected === initialTaskId ? ['participants'] : selectedStatus === 'waiting_input' ? ['input']
    : selectedStatus === 'waiting_confirmation' ? ['approval'] : []); }, [selected, selectedStatus, participantFocus, initialTaskId]);
  useEffect(() => {
    if (taskLocator && taskCenterReadDenied(query.error)) {
      stopFollowing(); setLiveSnapshot(null); revokeSelectedTask(); setOpened(false);
    } else if (followFailed) {
      setFollowError(true); stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(true);
    }
    // A list's transient failure or expired row is not a revocation of this
    // independently read task. Its own observation still expires separately.
  }, [query.error, followFailed, taskLocator]);
  return <VisibleObservationHost surface="task_center" taskId={selected} current={selected === null ? current : taskCurrent}><section className={styles.stack}
    hidden={!activity.active} inert={!activity.active} aria-label={t("AI 任务观察")}>
    <Accordion value={historyOpen} onValueChange={value => { setHistoryOpen(value);
      if (!value.includes('notification-change')) setNotificationTask(null); }} items={[{ key: 'conversations', title: t('本人对话历史'),
      content: <ConversationHistory current={current} enabled={historyOpen.includes('conversations') && visible && activity.active}
        identity={JSON.stringify([tenantId, workspaceId, useAuthStore.getState().user?.id])} /> },
      ...(useAuthStore.getState().hasPermission('rental-os:member:view') || useAuthStore.getState().hasPermission('rental-os:member:manage') ? [{
        key: 'member-name', title: t('会员姓名修改'), content: visible && activity.active && historyOpen.includes('member-name')
          ? <MemberNameFlow identity={identity} current={current} onAccessDenied={() => setHistoryOpen([])} /> : null }] : []),
      ...(useAuthStore.getState().hasPermission('rental-os:price:manage') ? [{
        key: 'notification-change', title: locale === 'en-US' ? 'Notification settings review' : t('通知设置审核'),
        content: visible && activity.active && historyOpen.includes('notification-change') ? <>
          <NotificationChangeFlow identity={identity} current={current}
            onTaskReady={task => { if (current()) setNotificationTask(task); }}
            onAccessDenied={() => { setNotificationTask(null); setHistoryOpen([]); }} />
          {notificationTask && <TaskHumanApproval key={`${identity}:${notificationTask.taskId}:${notificationTask.runId}`}
            taskId={notificationTask.taskId} runId={notificationTask.runId} identity={identity} current={current}
            onAccessDenied={() => { setNotificationTask(null); setHistoryOpen([]); }} />}
        </> : null }] : [])]} />
    <ListFilterBar>
      <ListFilterItem label={locale === 'en-US' ? 'Search tasks' : '任务搜索'} width="search" active={Boolean(queryText)}>
        <SearchField label={locale === 'en-US' ? 'Search task ID or scene' : '搜索任务编号或场景'}
          placeholder={locale === 'en-US' ? 'Task ID or scene' : '任务编号或场景'} disabled={query.isFetching}
          value={searchDraft} onValueChange={value => { if (current()) updateCollection({ searchDraft: value.slice(0, 160) }); }}
          onSearch={applySearch} onClear={() => { if (current()) { updateCollection({ searchDraft: '' }); applySearch(''); } }} />
      </ListFilterItem>
      <ListFilterItem label={t('任务状态')} active={status !== 'all'}><Select aria-label={t("任务状态")} value={status} disabled={query.isFetching}
        options={[{ value: "all", label: t("全部状态") }, ...AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: t(statusLabels[value]) }))]}
        onChange={value => changeFilters({ status: String(value) })} /></ListFilterItem>
      <ListFilterItem label={t('任务场景')} active={sceneCode !== 'all'}><Select aria-label={t('任务场景')} value={sceneCode} disabled={query.isFetching}
        options={[{ value: 'all', label: t('全部场景') }, ...Array.from(new Set([...AI_SCENE_CODES, 'ai.capability.text', 'ordinary_profile_change',
          ...(data?.items.map(row => row.sceneCode) ?? []), ...(sceneCode === 'all' ? [] : [sceneCode])])).map(value => ({ value, label: sceneLabels[value]
            ? corePageText(sceneLabels[value], locale) : safeDisplayText(value, 191) }))]}
        onChange={value => changeFilters({ sceneCode: String(value) })} /></ListFilterItem>
      <ListFilterItem label={t('发起人')}><Select aria-label={t('发起人')} value={initiator?.id} disabled
        options={initiator ? [{ value: initiator.id, label: `${t('本人')} · ${safeDisplayText(initiator.displayName, 80)}` }] : []} /></ListFilterItem>
      <ListFilterItem label={t('创建时间')} width="dateRange" active={period !== null}><DatePicker.RangePicker showTime allowClear value={period}
        disabled={query.isFetching} placeholder={[t('开始时间（含）'), t('结束时间（不含）')]}
        onChange={value => {
          const valid = !!value?.[0]?.isValid() && !!value[1]?.isValid() && value[1].valueOf() > value[0].valueOf();
          changeFilters({ period: valid && value ? [value[0]!, value[1]!] : null, rangeError: !!value && !valid });
        }} /></ListFilterItem>
      <ListFilterItem kind="action"><ActionButton variant={opened ? 'secondary' : 'primary'} label={t(opened ? "刷新任务" : "读取本人任务")} successLabel={t("读取已结束")} disabled={!visible || query.isFetching || rangeError}
        onAction={async () => { if (!current()) throw Error('AI_SCOPE_CHANGED');
          setFollowError(false);
          if (!opened) setOpened(true);
          await retryList();
          if (!opened && current() && pageGenerationRef.current === pageGeneration)
            retainList({ ...collection, opened: true }, cursors, listRestarted);
        }} />
      </ListFilterItem>
    </ListFilterBar>
    {taskLocator && <Button onClick={() => {
      if (!current()) return;
      setTaskLocator(undefined); advanceListGeneration();
      retainList(collection, retained?.cursors ?? [firstTaskCenterCursor], retained?.restarted ?? false, true);
    }}>{t('返回列表')}</Button>}
    {listRestarted && <Alert type="warning" title={t('原分页依据已到期或变化，已从第一页重新读取。')} />}
    {listExpired && <Alert type="warning" title={t('部分原任务或续页已到期，已撤下旧内容。')}
      action={<Button disabled={query.isFetching} onClick={() => { void retryList(); }}>{t('重新读取')}</Button>} />}
    {detailReadExpired && selected && <Alert type="warning" title={t('原任务详情已撤下，可重新读取同一任务；独立办理区仍核各自原权限。')}
      action={<ActionButton label={t('重新读取所选任务')} onAction={async () => {
        if (!current() || selectedOwner.current !== selected) throw Error('AI_SCOPE_CHANGED');
        retireDetail(); setFollowError(false); setDetailReadExpired(false); setDetailAttempt(value => value + 1);
      }} />} />}
    {rangeError && <Alert type="warning" title={t('请选择完整的创建时间范围，结束时间须晚于开始时间。')} />}
    {!opened && <div className={styles.empty}><ListTodo size={28} aria-hidden="true" /><strong>{t('查看我的任务')}</strong><span className={styles.help}>{t('读取任务，查看进度与待办事项。')}</span></div>}
    {opened && visible && selected && <div className={styles.toolbar}>
      {selectedContext?.taskId === selected && historyCurrent(selected) && <Button onClick={event => {
        openOriginal(selected, {}, event.currentTarget, taskCurrent);
      }}>{locale === 'en-US' ? 'View original task record' : '查看原任务记录'}</Button>}
      <ActionButton variant="secondary" label={t(followTask === selected ? '停止刷新状态' : '自动刷新状态')}
        successLabel={t('只读跟随设置已更新')} onAction={async () => {
          if (!taskCurrent()) throw Error('AI_SCOPE_CHANGED');
          if (followTask === selected) { stopFollowing(); return; }
          stopFollowing(); setFollowError(false); followOwner.current = { active: true, reads: 0,
            deadline: performance.now() + TASK_CENTER_FOLLOW_LIMITS.durationMs,
            ...(liveSnapshot?.taskId === selected ? { snapshot: structuredClone(liveSnapshot) } : {}) };
          setFollowEpoch(value => value + 1); setFollowTask(selected);
        }} />
      <span className={styles.help} role="status">{t(followFailed ? '状态读取失败，已停止；旧详情已清除，请手动重读。'
        : followTask === selected ? '每3秒更新，最长10分钟；任务结束后停止。' : '仅更新所选任务的状态。')}</span>
    </div>}
    {(followFailed || followError) && <Alert type="warning" title={t('任务状态当前不可读取，已停止跟随并清除详情；请核对权限后重新读取。')} />}
    {visible && selected && selectedContext && ['order_explanation', 'opening_diagnosis', 'quote_clarification'].includes(selectedContext.sceneCode)
      && <TaskReadPolicy key={`task-read-policy:${identity}:${selected}`}
        query={{ taskId: selected }} identity={identity} current={taskCurrent}
        onAccessChanged={() => { stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(false);
          readAccessOwner.current += 1; setReadAccessEpoch(readAccessOwner.current); setListRestarted(false); resetPagination(); }} />}
    {opened && <TaskWorkbenchModelControlProvider value={controlHost}><AiTaskWorkbench key={identity} translate={t} context={{ audience: "operator", tenantId, workspaceId }}
      visible={visible && activity.active && !detailReadExpired && (!selectedDetailWindow || selectedDetailWindow.until > performance.now())} enabled
      display={{ identity, port: displayPort, current: taskCurrent }}
      statusLabels={Object.fromEntries((data?.items ?? []).map(row => [row.taskId, t(statusLabels[row.status])]))}
      selectedTaskId={selected}
      onSelectTask={taskId => {
        const latest = queryClient.getQueryState<AiTaskMetadataWindow>(listKey);
        if (!current() || !cursorCurrent() || pageGenerationRef.current !== pageGeneration
          || latest?.status !== 'success' || latest.fetchStatus !== 'idle' || !latest.data) return;
        const row = projectAiTaskMetadataWindow(latest.data, performance.now()).items.find(row => row.taskId === taskId);
        if (!row) return;
        if (selectFromList(taskId)) return;
        stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(false); setModelControlResult(null);
        selectedOwner.current = taskId; setSelected(taskId); setSelectionContext({ taskId, sceneCode: row.sceneCode, status: row.status });
      }} readTask={readTask} readConfirmation={readConfirmation} readSource={readSource}
      onRetry={() => { void retryList(); }} onResync={taskId => {
        if (!current() || selectedOwner.current !== taskId) throw Error('AI_SCOPE_CHANGED');
      }}
      tasks={(data?.items ?? []).map(row => ({ id: row.taskId, status: displayStatus(row.status), scene: safeDisplayText(row.sceneCode), updatedAt: row.updatedAt }))}
      loading={query.isFetching} paging={query.isFetching} page={page} hasNext={!!data?.nextCursor}
      forbidden={!!taskLocator && taskCenterReadDenied(query.error)}
      error={query.error ? t("当前任务不可读取，请重新核对权限或稍后重试。")
        : listExpired && !data?.items.length ? t('原任务列表已到期，请重新读取。') : null}
      detailActions={selected && selectedContext ? <div key={`task-panels:${selected}:${activity.version}:${readAccessEpoch}`}
        hidden={!visible || !activity.active} inert={!visible || !activity.active}><Accordion key={selected}
        value={detailSections} onValueChange={setDetailSections}
        items={[
          ...(useAuthStore.getState().user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION) ? [{
            key: 'participants', title: locale === 'en-US' ? 'Task participants' : '任务参与者',
            content: detailSections.includes('participants') ? <TaskParticipants key={`${identity}:${selected}:${readAccessEpoch}`}
              taskId={selected} current={() => taskCurrent() && detailSections.includes('participants')} /> : null,
          }] : []),
          { key: 'plans', title: locale === 'en-US' ? 'Saved task plans' : t('任务计划'),
            content: <TaskSavedPlans identity={identity} taskId={selected}
              current={() => taskCurrent() && detailSections.includes('plans')}
              autoRead={detailSections.includes('plans')}
              onAccessDenied={() => { stopFollowing(); clearSelectedDetail(); setOpened(false); }} /> },
          ...(selectedContext.sceneCode === 'order_explanation'
            && useAuthStore.getState().hasPermission('rental-os:order:view') ? [{ key: 'order-handoff', title: t('订单人工办理'),
            content: <OrderHumanHandoff key={`order-handoff:${identity}:${selected}`} query={{ taskId: selected }} identity={identity} current={taskCurrent}
              onAccessDenied={() => { stopFollowing(); clearSelectedDetail(); setOpened(false); }} /> }] : []),
          { key: 'approval', title: t('人工确认'), content: selectedContext.sceneCode === 'quote_clarification'
            ? <TaskQuoteReprepare key={`quote-review:${identity}:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
              requestedProposal={requestedProposal?.taskId === selected ? requestedProposal : undefined}
              parameterReview={inputReviewState.parameters} revalidateParameters={revalidateParameters}
              onOpenOrderReceipt={openOrderReceipt}
              onParameterReviewed={status => { if (status === 'adopted') inputReview.clear(); }}
              onAccessDenied={() => { clearSelectedDetail(); setOpened(false); }} />
            : <TaskHumanApproval key={`review:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
              orderReturn={orderReturn} onOpenOrderReceipt={openOrderReceipt}
              requestedProposal={requestedProposal?.taskId === selected ? requestedProposal : undefined}
              onAccessDenied={() => { clearSelectedDetail(); setOpened(false); }} /> },
          { key: 'input', title: t('补充信息'), content: <TaskClarification key={`input:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
            candidateReview={inputReviewState.review} onCandidateReviewed={status => { if (status === 'adopted') inputReview.clear(); }}
            onAccessDenied={() => { stopFollowing(); clearSelectedDetail(); setOpened(false); }} /> },
          { key: 'cancel', title: t('取消任务'), content: <TaskCancellation key={`stop:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
            onAccessDenied={() => { stopFollowing(); clearSelectedDetail(); setOpened(false); }} /> },
          { key: 'recovery', title: t('原任务恢复与接管'), content: <TaskRecovery key={`recovery:${identity}:${selected}`}
            taskId={selected} identity={identity} current={taskCurrent} locate={aiTaskRecoveryApi.locate} stepNavigation={recoveryNavigation}
            onAccessDenied={() => { clearSelectedDetail(); setOpened(false); }} /> },
          { key: 'usage', title: t('用量记录'), content: <TaskUsageObservation key={selected} taskId={selected} current={taskCurrent}
            onAccessDenied={() => { clearSelectedDetail(); setOpened(false); }} /> },
          ...(selectedContext.sceneCode === 'opening_diagnosis'
            && AI_TASK_RULE_DRAFT_READ_PERMISSIONS.some(permission => useAuthStore.getState().hasPermission(permission)) ? [{
            key: 'rule-draft', title: t('规则业务草稿'), content: <TaskRuleDraft key={`rule:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
              onAccessDenied={() => { stopFollowing(); clearSelectedDetail(); setOpened(false); }} /> }] : []),
          ...(selectedContext.sceneCode === 'opening_diagnosis'
            && AI_TASK_CALENDAR_DRAFT_READ_PERMISSIONS.some(permission => useAuthStore.getState().hasPermission(permission)) ? [{
            key: 'calendar-draft', title: t('日历业务草稿'), content: <TaskCalendarDraft key={`calendar:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
              onAccessDenied={() => { stopFollowing(); clearSelectedDetail(); setOpened(false); }} /> }] : []),
          ...(selectedContext.sceneCode === 'opening_diagnosis'
            && useAuthStore.getState().hasPermission('rental-os:price:manage') ? [{
            key: 'opening-proposals', title: locale === 'en-US' ? 'Opening section proposals' : '开业分区提案',
            content: <TaskOpeningProposals key={`opening:${identity}:${selected}`} taskId={selected} identity={identity} current={taskCurrent} />,
          }] : []),
        ]} /></div> : null}
      onPageChange={next => {
        if (query.isFetching || next < 1 || next > page + 1) return;
        if (next > page) {
          const continuation = query.data?.next;
          if (!data?.nextCursor || !continuation || continuation.cursor !== data.nextCursor) return;
          movePage(next, continuation);
        } else movePage(next);
      }} /></TaskWorkbenchModelControlProvider>}
  </section></VisibleObservationHost>;
}
