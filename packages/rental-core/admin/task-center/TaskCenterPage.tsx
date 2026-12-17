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
import { useLocation, useNavigate, useNavigationType, useSearchParams } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { AI_TASK_CENTER_ENTRY_PERMISSIONS, AI_TASK_STATUSES_DRAFT, AI_SCENE_CODES, type AiTaskSnapshotDraft } from "@rental-os/shared";
import { useAiManagementLocale as useLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { PageHeading as PageHeader, resolveAdminBrandName } from "@rental-os/platform-admin/shell";
import { AnimatedIcon } from "@rental-os/platform-admin/ui";
import { ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, ORIGINAL_TASK_METADATA_READ_WINDOW_MS, useOriginalTaskReadExpiry,
  useAgentTaskNavigation, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { WorkspaceHeaderActiveContext } from '@rental-os/platform-admin/source/components/workspace/WorkspaceHeaderContext';
import { ActionButton, Alert, Button, Select, Accordion, DatePicker, ListFilterBar, ListFilterItem, SearchField } from "@rental-os/platform-admin/ui";
import { corePageText, type CorePageText } from '@rental-os/core-contracts';
import { RENTAL_AGENT_TASK_SOURCE_ID, rentalTaskSceneLabels, rentalTaskSearchScenes } from '../assistant/agent-task-source';
import { ListTodo } from 'lucide-react';
import styles from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css';
import { AiTaskWorkbench, type AiTaskDetailReader } from "@rental-os/rental-legacy-ai-admin/source/ai-native/AiTaskWorkbench";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { taskCenterModelResults, validateTaskCenterSnapshot, validateTaskCenterSnapshotProgress, TASK_CENTER_FOLLOW_LIMITS,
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
import { canKeepTaskListAnchors, firstTaskListAnchor, readTaskListLocation, readTaskListPage, taskListLocationState, taskListReturnState, taskListReturnToListState, taskListScope,
  type TaskListAnchor, type TaskListFilters } from './task-list-location';
import { hasOriginalTaskRecordFocus, originalTaskBusinessReceiptReference, originalTaskDetailPath, originalTaskDetailState,
  type OriginalTaskDetailView } from './original-task-detail-location';
import { originalSourceFailure, originalTaskMatchesSnapshot, readOriginalTaskDetail, readOriginalTaskMetadata } from './original-task-reader';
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
  const location = useLocation(), navigation = useNavigation(), navigate = useNavigate();

  const { t } = useLocale();
  const auth = useAuthStore();
  const [search] = useSearchParams(), requested = search.getAll('taskId');
  const initialTaskId = requested.length === 1 && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(requested[0]) ? requested[0] : undefined;
  const approvalFocused = search.has(RENTAL_TASK_APPROVAL_FOCUS), inputFocused = search.has(RENTAL_TASK_INPUT_FOCUS);
  const focused = approvalFocused || inputFocused;
  const invalidTask = hasOriginalTaskRecordFocus(search) || (requested.length > 0 && !initialTaskId);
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
  const returnToList = (taskId: string) => {
    const now = useAuthStore.getState();
    if (!listScope || !activity.current() || identityKey() !== identity || taskListScope(session, 'owner') !== listScope
      || !taskCenterMemberVerified(now) || !AI_TASK_CENTER_ENTRY_PERMISSIONS.some(now.hasPermission)) return;
    navigate(location.pathname, { state: taskListReturnToListState(location.state, listScope, taskId) ?? null });
  };
  const focusScope = (focus: { tenantId: string; workspaceId: string; subjectId: string } | undefined) => focus
    && focus.subjectId === auth.user?.id && focus.tenantId === auth.tenant?.tenantId && focus.workspaceId === auth.currentWorkspaceId;
  return <>
    <PageHeader brandName={resolveAdminBrandName(auth.tenant, auth.user)} icon={<AnimatedIcon name="rules" />} title={t("AI 任务中心")} />
    {focused ? allowed && listScope && originalHistory && activity.active && approval && focusScope(approval)
      ? <TaskCenterPendingApproval key={JSON.stringify([identity, activity.visitKey, activity.version, approval])} locator={approval} identity={identity}
        current={() => activity.current() && originalHistory.current()} originalPath={originalHistory.path}
        onReturnToList={() => returnToList(approval.taskId)}
        returnState={taskListReturnState(location.state, listScope, approval.taskId)} />
      : allowed && listScope && originalHistory && activity.active && input && focusScope(input)
        ? <TaskCenterPendingInput key={JSON.stringify([identity, activity.visitKey, activity.version, input])} locator={input} identity={identity}
          current={() => activity.current() && originalHistory.current()} originalPath={originalHistory.path} taskCenterPath={location.pathname}
          onReturnToList={() => returnToList(input.taskId)}
          returnState={taskListReturnState(location.state, listScope, input.taskId)} />
        : <Alert type="warning" title={t('当前范围无法查看所选原事项。')} />
       : invalidTask ? <Alert type="warning" title={t('原任务定位无效，未读取或执行任务。')} />
       : allowed ? <TaskCenterSession key={JSON.stringify([identity, activity.visitKey])} identity={identity} tenantId={auth.tenant!.tenantId}
       workspaceId={auth.currentWorkspaceId!} activity={activity} initialStatus={initialStatus} initialTaskId={initialTaskId}
       participantFocus={!!retained && !!initialTaskId && location.state?.rentalParticipantTask === initialTaskId
         && auth.user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION) === true}
       listScope={listScope} retained={retained} originalHistory={originalHistory} />
      : <Alert type="warning" title={t("当前没有任务中心读取入口权限。")}/>}
     {!focused && !invalidTask && reviewAllowed && activity.active && <AutomationReviewSection key={`review:${identity}:${activity.visitKey}:${activity.version}`} identity={identity}
      current={() => activity.current() && identityKey() === identity} />}
  </>;
}
interface TaskCenterSessionProps {
  identity: string; tenantId: string; workspaceId: string;
  activity: ReturnType<typeof useTaskCenterPageActivity>;
  initialStatus: "all" | "waiting_confirmation"; initialTaskId?: string;
  participantFocus: boolean; listScope?: string; retained?: ReturnType<typeof readTaskListLocation>; originalHistory?: TaskCenterOriginalHistory;
}
interface TaskCenterCollectionState {
  opened: boolean; status: string; sceneCode: string;
  searchDraft: string; queryText: string;
  period: [Dayjs, Dayjs] | null; rangeError: boolean;
}
type TaskCenterCursor = TaskListAnchor;
const firstTaskCenterCursor = firstTaskListAnchor;
type TaskCenterDetailWindow = { taskId: string; generation: number; readAccessEpoch: number; until: number; snapshot?: AiTaskSnapshotDraft };
type TaskCenterSelectionContext = Pick<AiTaskSnapshotDraft, 'taskId' | 'sceneCode' | 'status' | 'revision'>;
type SelectedTaskAccess = { status: 'ready'; sectionDenied?: true }
  | { status: 'checking'; controller: AbortController; keepDetailClosed: boolean }
  | { status: 'unavailable'; keepDetailClosed: boolean };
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
  const { pathname, search, hash, key } = useLocation();
  const navigationType = useNavigationType();
  const browserIndex = () => {
    const value: unknown = window.history.state?.idx;
    return typeof value === 'number' && Number.isSafeInteger(value) ? value : undefined;
  };
  const address = `${pathname}${search}${hash}`;
  const route = useRef({ locationKey: key, address, readerKey: 0, index: browserIndex() });
  if (route.current.locationKey !== key || route.current.address !== address) {
    const previous = route.current, index = browserIndex();
    // Same-address presentation writes keep their live list; entering an
    // actual history entry must read its validated presentation again. The
    // browser index is stable for a replace even before the router commits.
    const sameEntry = navigationType === 'REPLACE' && previous.address === address && previous.index === index;
    route.current = { locationKey: key, address, readerKey: previous.readerKey + (sameEntry ? 0 : 1), index };
  }
  const { readerKey } = route.current;
  const scope = useRef({ active, version: 0, live: true });
  if (scope.current.active !== active) {
    scope.current.live = false;
    scope.current = { active, version: scope.current.version + 1, live: true };
  }
  const browserTraversal = useRef(0), [traversal, setTraversal] = useState(0);
  useLayoutEffect(() => {
    // The browser may move between two entries with exactly the same URL
    // before the router commits. Retire captured readers at the POP itself.
    const onPop = () => { if (scope.current.active) setTraversal(++browserTraversal.current); };
    window.addEventListener('popstate', onPop, true);
    return () => window.removeEventListener('popstate', onPop, true);
  }, []);
  const opened = scope.current;
  useLayoutEffect(() => { opened.live = true; return () => { opened.live = false; }; }, [opened]);
  return { active, version: opened.version, visitKey: JSON.stringify([readerKey, traversal]),
    current: () => scope.current === opened && opened.live && opened.active && traversal === browserTraversal.current
    && route.current.readerKey === readerKey && route.current.index === browserIndex()
    && window.location.pathname === pathname && window.location.search === search && window.location.hash === hash };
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
function TaskCenterReader({ participantFocus, identity, tenantId, workspaceId, activity, initialTaskId, listScope, retained, originalHistory, collection, setCollection }: TaskCenterSessionProps & {
  collection: TaskCenterCollectionState; setCollection: Dispatch<SetStateAction<TaskCenterCollectionState>>;
}) {
  const { useAuthStore, aiTaskCenterApi, createAiWorkbenchDisplayPort, identityKey, aiTaskRecoveryApi, currentSessionSignal } = useRentalTaskCenter();
  const recordRead = useOriginalTaskReadRecorder('rental', 'ai-tasks');
  const queryClient = useQueryClient(), reader = useId();
  const entry = useLocation();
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
  const [selectedAccess, setSelectedAccess] = useState<SelectedTaskAccess>({ status: 'ready' });
  const [panelAccessEpoch, setPanelAccessEpoch] = useState(0);
  const selectedAccessOwner = useRef(selectedAccess);
  const changeSelectedAccess = (next: SelectedTaskAccess) => {
    const previous = selectedAccessOwner.current;
    selectedAccessOwner.current = next;
    if (previous.status === 'checking') previous.controller.abort();
    setSelectedAccess(next);
  };
  const interruptSelectedAccess = () => {
    if (selectedAccessOwner.current.status === 'checking') changeSelectedAccess({ status: 'unavailable', keepDetailClosed: true });
  };
  // This is only the selected task's UI context, never an action grant. Each
  // approval/draft/recovery reader reauthorizes its own original source.
  const [selectionContext, setSelectionContext] = useState<TaskCenterSelectionContext | null>(null);
  const [detailWindow, setDetailWindow] = useState<TaskCenterDetailWindow | null>(null);
  const detailGeneration = useRef(0);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const detailAttemptOwner = useRef(0);
  const [workRevision, setWorkRevision] = useState(0);
  const [detailReadExpired, setDetailReadExpired] = useState(false);
  const [modelControlResult, setModelControlResult] = useState<AiWorkbenchModelControlObservation | null>(null);
  const [requestedProposal, setRequestedProposal] = useState<(AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft }) | null>(null);
  const [detailSections, setDetailSections] = useState<string[]>([]);
  const initializedSectionsFor = useRef<string | null>(null);
  // Intent/retirement is synchronous. An older concurrent render must not copy
  // its lagging state back into these guards and revive a retired callback.
  const selectedOwner = useRef(selected);
  const readAccessOwner = useRef(readAccessEpoch);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const access = selectedAccessOwner.current;
      if (access.status === 'checking') access.controller.abort();
    };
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
  const renewDetail = () => { retireDetail(); setDetailAttempt(++detailAttemptOwner.current); };
  const clearSelectedDetail = () => { retireDetail(); selectedOwner.current = null; setSelected(null);
    changeSelectedAccess({ status: 'ready' }); setSelectionContext(null); setDetailReadExpired(false); };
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
      interruptSelectedAccess();
      stopFollowing(); setLiveSnapshot(null); retireDetail();
      setDetailReadExpired(selectedOwner.current !== null); setNotificationTask(null);
    };
    const change = () => { retireRead(); setVisible(!document.hidden); };
    // A refresh may replace the token while the same member remains verified.
    // Retire observations without discarding the selected Task or its journals.
    const stopAuth = useAuthStore.subscribe((next, before) => {
      if (before.token !== next.token || before.sessionVerified && !next.sessionVerified) retireRead();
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
  const selectedRecordCurrent = () => selected !== null && selectedOwner.current === selected && current();
  const taskPaneReady = selectedAccess.status === 'ready' && selectedAccessOwner.current === selectedAccess;
  const taskCurrent = () => selectedAccess.status === 'ready' && selectedAccessOwner.current === selectedAccess && selectedRecordCurrent();
  const seenActivity = useRef(activity.version);
  useLayoutEffect(() => {
    if (seenActivity.current === activity.version) return;
    seenActivity.current = activity.version;
    readAccessOwner.current += 1; setReadAccessEpoch(readAccessOwner.current);
    interruptSelectedAccess();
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
    current: taskCurrent,
    refresh: async (value: AiWorkbenchModelControlObservation, signal: AbortSignal) => {
      const same = () => value.taskId === selected && taskCurrent() && !signal.aborted;
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      await readWorkbenchControlResult(aiTaskCenterApi, value, signal, same);
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      stopFollowing(); setLiveSnapshot(null); setFollowError(false); setModelControlResult(structuredClone(value));
    },
  }), [identity, selected, selectedAccess, readAccessEpoch, activity.version]);
  const inputReview = useMemo(() => new WorkbenchInputReviewSession({ readQuestion: aiTaskCenterApi.input },
     taskCurrent), [identity, selected, selectedAccess, readAccessEpoch, activity.version]);
  const inputReviewState = useSyncExternalStore(inputReview.subscribe, inputReview.snapshot, inputReview.snapshot);
  useEffect(() => { inputReview.activate(); return () => inputReview.dispose(); }, [inputReview]);
  const displayPort = useMemo(() => createAiWorkbenchDisplayPort({ tenantId, workspaceId,
    current: taskCurrent,
    reviewCandidate: async (candidate, fields, signal) => {
      if (!taskCurrent() || candidate.binding.taskId !== selected) throw Error('AI_SCOPE_CHANGED');
      const review = await inputReview.reviewCandidate(candidate, fields, signal);
      if (signal.aborted || !taskCurrent()) throw Error('AI_SCOPE_CHANGED');
      const section = 'kind' in review && review.kind === 'quote_parameters' ? 'approval' : 'input';
      setDetailSections(sections => sections.includes(section) ? sections : [...sections, section]);
    },
    openConfirmation: async (binding, proposal, signal) => {
      const same = () => binding.taskId === selected && taskCurrent() && !signal.aborted;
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
    const same = () => taskCurrent() && review.candidate.binding.taskId === selected
      && !signal.aborted && displaySame(inputReview.snapshot().parameters, review);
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
    openOriginal(receipt.taskId, { receipt: originalTaskBusinessReceiptReference(receipt) }, origin, taskCurrent);
  } : undefined;
  const orderReturn = (step: AiTaskReviewQueryDraft) => {
    if (!historyCurrent(step.taskId) || !taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: step.taskId })) return;
    return { taskId: step.taskId, presentation: (orderId: string) => historyCurrent(step.taskId) ? { ...savedList(step.taskId),
      ...originalTaskDetailState(listScope, step.taskId, { receipt: { runId: step.runId, stepId: step.stepId, orderId } }) } : undefined };
  };
  const currentRecoveryView = (reference: TaskRecoveryStepReference) => {
    const window = selectedDetailWindow;
    return window?.snapshot && detailGeneration.current === window.generation && window.until > performance.now() && historyCurrent(window.taskId)
      ? recoveryOriginalView(window.snapshot, reference) : undefined;
  };
  const recoveryNavigation: TaskRecoveryStepNavigation | undefined = originalHistory && selectedDetailWindow?.snapshot ? {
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
    if (initialTaskId || !current() || pageGenerationRef.current !== pageGeneration) return;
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
    // Only an opened list follows original changes. No ambient polling.
    retry: false, gcTime: 0, refetchInterval: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
    meta: { liveRefresh: false }, queryFn: async ({ signal }) => {
      const active = AbortSignal.any([signal, currentSessionSignal()]);
      const listCurrent = () => !active.aborted && pageGenerationRef.current === pageGeneration && current();
      const revokeLocatedTask = () => {
        if (!taskLocator || selectedOwner.current !== taskLocator || !listCurrent()) return;
        stopFollowing(); setLiveSnapshot(null); revokeSelectedTask();
      };
      if (!listCurrent() || !initiator?.id) throw Error("AI_SCOPE_CHANGED");
      if (rangeError) throw Error('AI_INVALID_INPUT');
      const started = performance.now();
      let result: Awaited<ReturnType<typeof aiTaskCenterApi.list>>;
      try { result = await readTaskListPage(taskLocator ? firstTaskCenterCursor : position, listCurrent, restartList,
        () => aiTaskCenterApi.list(command, active)); }
      catch (error) {
        if (taskCenterReadDenied(error)) revokeLocatedTask();
        throw error;
      }
      if (!listCurrent()) throw Error('AI_SCOPE_CHANGED');
      if (!isAiTaskMetadataPage(result, command) || taskLocator && result.nextCursor !== null
        || result.nextCursor && cursors.some(value => value.cursor === result.nextCursor)) throw Error('AI_RESOURCE_UNAVAILABLE');
      // The exact owner read has no list filters. A confirmed missing Task
      // retires its old detail just like a direct denial; an empty filtered
      // list or a temporary source failure says nothing about that detail.
      if (taskLocator && !result.items.length) { revokeLocatedTask(); throw Error('AI_ACCESS_DENIED'); }
      return bindAiTaskMetadataWindow(result, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS);
    } });
  const refreshOpenedReads = useRef<(retireWork: boolean) => void>(() => {});
  useLayoutEffect(() => {
    refreshOpenedReads.current = (retireWork) => {
      if (!current()) return;
      // A source change is not a new authorization or a reason to close an
      // editor. Only retire its observation, keeping its original journal.
      if (retireWork) setWorkRevision(value => value + 1);
      if (!opened) return;
      if (!rangeError && pageGenerationRef.current === pageGeneration) {
        if (!cursorCurrent()) restartList();
        else advanceListGeneration();
        void queryClient.cancelQueries({ queryKey: listKey, exact: true });
      }
      if (!selectedOwner.current) return;
      stopFollowing(); setLiveSnapshot(null);
      // Do not reopen a detail already withdrawn pending consent to reread.
      if (!detailReadExpired && selectedAccessOwner.current.status === 'ready') renewDetail();
    };
  });
  useLayoutEffect(() => {
    if (!visible || !activity.active) return;
    // A receipt returned to this document must be able to finish in its
    // original panel. Other documents can retire their old work immediately.
    return aiTaskCenterApi.subscribeAttentionChanges((change, origin) =>
      refreshOpenedReads.current(change === 'work_changed' || origin === 'other_document'));
  }, [aiTaskCenterApi, identity, visible, activity.active, activity.version]);
  const recheckSelectedTask = async (section?: string) => {
    const taskId = selected, previous = selectedAccessOwner.current, subjectId = useAuthStore.getState().user?.id;
    if (!taskId || !subjectId || !selectedRecordCurrent() || previous !== selectedAccess || previous.status === 'checking'
      || (section ? previous.status !== 'ready' : previous.status !== 'unavailable')) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, currentSessionSignal()]);
    const check = { status: 'checking' as const, controller,
      keepDetailClosed: previous.status === 'unavailable' ? previous.keepDetailClosed : detailReadExpired };
    const same = () => !signal.aborted && selectedRecordCurrent() && selectedAccessOwner.current === check;
    // One field or action being denied is not a Task access verdict. Close that
    // pane and keep the selection and journals while the exact Task is checked.
    changeSelectedAccess(check);
    if (section) {
      setDetailSections(values => values.filter(value => value !== section));
      // Some panes call their latest current() after an await. Retire their
      // component lifetime even if React batches the check and its success.
      setPanelAccessEpoch(value => value + 1);
    }
    stopFollowing(); setLiveSnapshot(null); setModelControlResult(null); retireDetail();
    try {
      const { task } = await readOriginalTaskMetadata(aiTaskCenterApi, taskId, subjectId, signal, same);
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      setSelectionContext({ taskId, sceneCode: task.sceneCode, status: task.status, revision: task.revision });
      changeSelectedAccess({ status: 'ready', sectionDenied: true });
      if (!check.keepDetailClosed) renewDetail();
    } catch (error) {
      if (same() && taskCenterReadDenied(error)) {
        revokeSelectedTask(); refreshOpenedReads.current(false);
      }
      throw error;
    } finally {
      // A same-address history update can retire this response before the
      // page commits. Do not publish its verdict or leave this Task checking.
      if (mounted.current && selectedOwner.current === taskId && selectedAccessOwner.current === check)
        changeSelectedAccess({ status: 'unavailable', keepDetailClosed: check.keepDetailClosed });
    }
  };
  const onSectionAccessDenied = (section: string) => {
    if (taskCurrent()) void recheckSelectedTask(section).catch(() => undefined);
  };
  useOriginalTaskReadExpiry(position.until, () => { if (!cursorCurrent()) restartList(); });
  const listObserved = query.isSuccess && query.fetchStatus === 'idle' && current() && cursorCurrent()
    && pageGenerationRef.current === pageGeneration ? query.data : undefined;
  const listView = listObserved ? projectAiTaskMetadataWindow(listObserved, performance.now()) : undefined;
  useOriginalTaskReadExpiry(listView?.nextExpiry ?? Infinity, () => {});
  const listExpired = !!listObserved && !!listView?.needsRecheck;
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
  const retryList = async () => {
    if (!current() || pageGenerationRef.current !== pageGeneration) throw Error('AI_SCOPE_CHANGED');
    if (!cursorCurrent()) { restartList(); throw Error('AI_REVISION_CONFLICT'); }
    return query.refetch({ cancelRefetch: false, throwOnError: true });
  };
  // A single React Query owner reads the persisted snapshot, never starts or
  // resumes a run. No polling before a separate, explicit human opt-in.
  const follow = useQuery<AiTaskSnapshotDraft>({ queryKey: ['ai-task-center-follow', identity, followTask, followEpoch],
    enabled: opened && visible && activity.active && taskPaneReady && selected !== null && followTask === selected,
    retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, gcTime: 0,
    meta: { liveRefresh: false },
    refetchInterval: query => query.state.status === 'error' || !followOwner.current.active
      || followOwner.current.reads >= TASK_CENTER_FOLLOW_LIMITS.maxReads || performance.now() >= followOwner.current.deadline
      || query.state.data && taskCenterSnapshotTerminal(query.state.data) ? false : TASK_CENTER_FOLLOW_LIMITS.intervalMs,
    queryFn: async ({ signal }) => {
      const taskId = followTask, owner = followOwner.current;
      const same = () => taskCurrent() && selected === taskId && owner.active && owner === followOwner.current && !signal.aborted;
      if (!taskId || !same() || owner.reads >= TASK_CENTER_FOLLOW_LIMITS.maxReads || performance.now() >= owner.deadline) throw Error('AI_SCOPE_CHANGED');
      const controller = new AbortController(); owner.request = controller; owner.reads++;
      try {
        const value = validateTaskCenterSnapshotProgress(validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId,
          AbortSignal.any([signal, controller.signal, AbortSignal.timeout(TASK_CENTER_FOLLOW_LIMITS.requestMs)])), taskId), owner.snapshot);
        if (!same() || controller.signal.aborted) throw Error('AI_SCOPE_CHANGED');
        owner.snapshot = structuredClone(value); setLiveSnapshot(value);
        setSelectionContext({ taskId: value.taskId, sceneCode: value.sceneCode, status: value.status, revision: value.revision });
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
    if (!taskCurrent() || selected !== taskId || signal.aborted || detailAttemptOwner.current !== detailAttempt)
      throw Error('AI_SCOPE_CHANGED');
    const started = performance.now(), issuedGeneration = ++detailGeneration.current;
    // A fresh explicit read supersedes the old observation's deadline. Its
    // timer cannot retire the replacement while that replacement is in flight.
    setDetailWindow(null);
    const same = () => taskCurrent() && selected === taskId && detailGeneration.current === issuedGeneration && !signal.aborted;
    if (!same()) throw Error("AI_SCOPE_CHANGED");
    const subjectId = useAuthStore.getState().user?.id;
    if (!subjectId || !same()) throw Error('AI_SCOPE_CHANGED');
    const control = modelControlResult?.taskId === taskId ? modelControlResult : undefined;
    const detail = await (async () => {
      if (!control) return readOriginalTaskDetail(aiTaskCenterApi, taskId, subjectId, signal, same);
      // Keep the exact model-control result. If its read fails, the only
      // fallback is the same Task's metadata, never another model result.
      const original = await readWorkbenchControlResult(aiTaskCenterApi, control, signal, same).then(value => ({ value, issue: undefined }), error => {
        const issue = originalSourceFailure('result', error);
        if (!issue || !same()) throw error;
        return { value: undefined, issue };
      });
      const { task, until: metadataUntil } = await readOriginalTaskMetadata(aiTaskCenterApi, taskId, subjectId, signal, same);
      if (!original.value || !originalTaskMatchesSnapshot(task, original.value.snapshot))
        return { kind: 'summary' as const, task, metadataUntil, issue: original.issue ?? 'unavailable' };
      return { kind: 'detail' as const, ...original.value, metadataUntil, eventIssue: undefined, resultIssue: undefined };
    })().catch(error => {
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      if (taskCenterReadDenied(error)) {
        stopFollowing(); setLiveSnapshot(null); revokeSelectedTask(); setOpened(false);
      }
      throw error;
    });
    const task = detail.kind === 'summary' ? detail.task : detail.snapshot;
    const until = Math.min(started + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, detail.metadataUntil);
    if (!same() || until <= performance.now()) throw Error('AI_SCOPE_CHANGED');
    const generation = ++detailGeneration.current;
    const detailCurrent = () => taskCurrent() && selected === taskId && detailGeneration.current === generation
      && !signal.aborted && until > performance.now();
    if (!detailCurrent()) throw Error('AI_SCOPE_CHANGED');
    setDetailWindow({ taskId, generation, readAccessEpoch, until, snapshot: detail.kind === 'detail' ? detail.snapshot : undefined });
    setDetailReadExpired(false); setSelectionContext({ taskId, sceneCode: task.sceneCode, status: task.status, revision: task.revision });
    recordRead(taskId, detailCurrent);
    const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
    if (detail.kind === 'summary') return {
      task: { id: taskId, status: displayStatus(task.status), scene: task.sceneCode, updatedAt: task.updatedAt },
      retryOriginalReads: detail.issue !== 'not_granted',
      factRows: [{ label: text('任务状态', 'Task status'), value: t(statusLabels[task.status]) },
        { label: t('任务修订'), value: String(task.revision) }, { label: t('观察时间依据'), value: formatTimestamp(task.updatedAt).value },
        { label: text('读取范围', 'Available detail'), value: detail.issue === 'not_granted'
          ? text('已核对原任务摘要；当前无权查看这部分详情。', 'Original task summary verified. This detail is not accessible.')
          : text('已核对原任务摘要；其余详情尚待核对。', 'Original task summary verified. The other details still need checking.') }],
    };
    const { snapshot, result, coverage, eventIssue, resultIssue } = detail;
    return { task: { id: taskId, status: displayStatus(snapshot.status), scene: snapshot.sceneCode, updatedAt: snapshot.updatedAt },
      confirmationSteps: snapshot.steps.filter(step => step.kind === "confirmation").map(step => ({ runId: step.runId, stepId: step.stepId })),
      ...(result?.status === "available" ? { modelText: result.text!.value, modelObservation: result } : {}),
      steps: snapshot.steps.map(step => ({ id: step.stepId, taskId, status: step.status === "pending" ? "registered" : step.status,
        action: `${step.runId} / ${step.sequence}`, occurredAt: null })),
      retryOriginalReads: eventIssue === 'unavailable' || resultIssue === 'unavailable' || resultIssue === 'unknown' || result?.status === 'unknown',
      factRows: [{ label: text('任务状态', 'Task status'), value: t(statusLabels[snapshot.status]) },
        { label: t("任务修订"), value: String(snapshot.revision) }, { label: t("持久事件水位"), value: snapshot.cursor },
        { label: t("观察时间依据"), value: formatTimestamp(snapshot.updatedAt).value },
        { label: t("事件范围"), value: eventIssue ? eventIssue === 'not_granted'
          ? text('当前没有原事件读取权限。', 'Original events are not accessible.')
          : text('原事件暂无法读取。', 'Original events are temporarily unavailable.')
          : t(coverage === 'original_control_reference' ? '按已核对的原模型操作定位读取本次结果。'
          : coverage === "reset_required" ? "历史游标已失效，不补造事件；仅按现存引用独立复验结果。"
          : coverage === "first_page_only" ? "仅前50条保留事件，未加载后续；本页结果不是最新结果保证。" : "当前保留事件，未证明完整业务历史。") },
        { label: t("原结果"), value: resultIssue === 'not_granted' ? text('当前没有原结果正文读取权限。', 'The original result content is not accessible.')
          : resultIssue === 'unavailable' ? text('原结果暂无法读取。', 'The original result is temporarily unavailable.')
          : t(result?.status === "available" ? "当前事实及来源复验后可读，AI文本不是业务执行证据。"
          : result?.status === "stale" ? "事实已变化，旧正文不显示，请回原业务页核对。"
          : resultIssue === 'unknown' || result?.status === "unknown" ? "结果待核对，不自动重试。" : result?.status === "failed" ? "原步骤失败，未产生可展示答案。"
              : "本次没有可读取的结果，不能推断未执行或已成功。") }] };
  }, [identity, t, locale, selected, selectedAccess, observationKey, modelControlResult, readAccessEpoch, activity.version, detailAttempt, recordRead]);
  const readLinkedField = useCallback(async <T,>(taskId: string, field: 'confirmation' | 'model_source', signal: AbortSignal,
    read: (active: AbortSignal) => Promise<T>) => {
    const window = selectedDetailWindow, snapshot = window?.snapshot;
    if (!window || !snapshot) throw Error('AI_SCOPE_CHANGED');
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    const same = () => !active.aborted && current() && selectedOwner.current === taskId && window.taskId === taskId
      && window.generation === detailGeneration.current && window.until > performance.now();
    if (!same()) throw Error('AI_SCOPE_CHANGED');
    try {
      const result = await read(active);
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      return result;
    } catch (error) {
      if (!same()) throw Error('AI_SCOPE_CHANGED');
      const denied = taskCenterReadDenied(error);
      const modelUnverified = field === 'model_source' && (denied || !!originalSourceFailure('result', error));
      if (denied || modelUnverified) {
        // A denied optional field is not a denied Task. Keep only material
        // whose original summary still agrees with this exact observation.
        const subjectId = useAuthStore.getState().user?.id;
        const withdrawDetail = () => { stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(true); };
        if (!subjectId) throw Error('AI_SCOPE_CHANGED');
        try {
          const record = await readOriginalTaskMetadata(aiTaskCenterApi, taskId, subjectId, active, same);
          if (!same()) throw Error('AI_SCOPE_CHANGED');
          // A failed result-source read may also mean its parent model result
          // is inaccessible. An authorized Task summary alone cannot keep it open.
          if (modelUnverified || record.until < window.until || !originalTaskMatchesSnapshot(record.task, snapshot)) withdrawDetail();
        } catch (taskError) {
          if (!same()) throw Error('AI_SCOPE_CHANGED');
          if (taskCenterReadDenied(taskError)) {
            stopFollowing(); setLiveSnapshot(null); revokeSelectedTask(); setOpened(false);
          } else withdrawDetail();
          throw taskError;
        }
      }
      throw error;
    }
  }, [identity, selectedDetailWindow, readAccessEpoch, activity.version]);
  const readConfirmation = useCallback(async (reference: AiTaskReviewQueryDraft, signal: AbortSignal) =>
    readLinkedField(reference.taskId, 'confirmation', signal, active => aiTaskCenterApi.confirmation(reference, active)), [aiTaskCenterApi, readLinkedField]);
  const readSource = useCallback<NonNullable<import('@rental-os/rental-legacy-ai-admin/source/ai-native/AiTaskWorkbench').AiTaskWorkbenchProps['readSource']>>((reference, signal) =>
    readLinkedField(reference.taskId, 'model_source', signal, active => aiTaskCenterApi.source(reference, active)), [aiTaskCenterApi, readLinkedField]);
  const originalPage = query.error || rangeError || !current() ? undefined : listView;
  // Only this currently reauthorized row is refreshed; not a claim that every
  // page/order was observed, nor a model-derived optimistic status update.
  const data = originalPage && { items: originalPage.items.map(row => observed?.taskId === row.taskId
    ? { ...row, status: observed.status, revision: observed.revision, updatedAt: observed.updatedAt, cancelRequestedAt: observed.cancelRequestedAt } : row)
    .filter(row => taskLocator || status === 'all' || row.status === status), nextCursor: originalPage.nextCursor };
  const selectedContext = selectionContext?.taskId === selected ? selectionContext : undefined;
  const selectedStatus = observed?.status ?? selectedContext?.status;
  const workObservationKey = `${workRevision}:${selectedContext?.revision ?? ''}`;
  useEffect(() => {
    if (initializedSectionsFor.current === selected || (selected && !selectedStatus)) return;
    initializedSectionsFor.current = selected;
    // Completing a step in this same Task must not close its receipt panel.
    setDetailSections(participantFocus && selected === initialTaskId ? ['participants'] : selectedStatus === 'waiting_input' ? ['input'] : selectedStatus === 'waiting_confirmation' ? ['approval'] : []);
  }, [selected, selectedStatus, participantFocus, initialTaskId]);
  useEffect(() => {
    if (followFailed) {
      setFollowError(true); stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(true);
    }
  }, [followFailed]);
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
            taskId={notificationTask.taskId} runId={notificationTask.runId} identity={identity} current={current} observationKey={String(workRevision)}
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
      action={<ActionButton variant="secondary" disabled={query.isFetching} label={t('重新读取')} onAction={retryList} />} />}
    {participantFocus && initialTaskId && originalHistory && originalHistory.current() && visible && activity.active &&
      <Button onClick={() => {
        if (!activity.current() || identityKey() !== identity || !originalHistory.current() || !listScope) return;
        navigate(originalTaskDetailPath(originalHistory.path, initialTaskId), {
          state: taskListReturnState(entry.state, listScope, initialTaskId),
        });
      }}>{locale === 'en-US' ? 'Return to original task' : '返回原任务'}</Button>}
    {visible && activity.active && selected && selectedAccess.status === 'checking' && <p role="status">
      {locale === 'en-US' ? 'Checking access to the selected original task…' : '正在重新核对所选原任务的读权…'}
    </p>}
    {visible && activity.active && selected && selectedAccess.status === 'unavailable' && <Alert type="warning"
      title={locale === 'en-US' ? 'Access to the selected task could not be verified.' : '暂时无法确认所选任务的读权。'}
      action={<ActionButton variant="secondary" label={locale === 'en-US' ? 'Check again' : '重新核对'} onAction={() => recheckSelectedTask()} />} />}
    {visible && activity.active && selected && selectedAccess.status === 'ready' && selectedAccess.sectionDenied && <Alert type="warning"
      title={locale === 'en-US' ? 'The task is readable. Reopen the unavailable section to check its own access.' : '原任务仍可读。可重新打开刚才不可读的分区，核对该分区的权限。'} />}
    {taskPaneReady && detailReadExpired && selected && <Alert type="warning" title={t('原任务详情已撤下，可重新读取同一任务；独立办理区仍核各自原权限。')}
      action={<ActionButton label={t('重新读取所选任务')} onAction={async () => {
        if (!taskCurrent()) throw Error('AI_SCOPE_CHANGED');
        setFollowError(false); setDetailReadExpired(false); renewDetail();
      }} />} />}
    {rangeError && <Alert type="warning" title={t('请选择完整的创建时间范围，结束时间须晚于开始时间。')} />}
    {!opened && <div className={styles.empty}><ListTodo size={28} aria-hidden="true" /><strong>{t('查看我的任务')}</strong><span className={styles.help}>{t('读取任务，查看进度与待办事项。')}</span></div>}
    {opened && visible && taskPaneReady && selected && <div className={styles.toolbar}>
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
       && <div hidden={!taskPaneReady} inert={!taskPaneReady}><TaskReadPolicy key={`task-read-policy:${identity}:${selected}:${panelAccessEpoch}`}
        query={{ taskId: selected }} identity={identity} current={taskCurrent}
         onAccessChanged={() => {
           if (!taskCurrent()) return;
           stopFollowing(); setLiveSnapshot(null); retireDetail(); setDetailReadExpired(false);
           readAccessOwner.current += 1; setReadAccessEpoch(readAccessOwner.current); setListRestarted(false); resetPagination();
         }} /></div>}
    {opened && <TaskWorkbenchModelControlProvider value={controlHost}><AiTaskWorkbench key={identity} translate={t} context={{ audience: "operator", tenantId, workspaceId }}
       visible={visible && activity.active}
       enabled={taskPaneReady && !detailReadExpired && (!selectedDetailWindow || selectedDetailWindow.until > performance.now())}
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
         selectedOwner.current = taskId; changeSelectedAccess({ status: 'ready' });
         setSelected(taskId); setSelectionContext({ taskId, sceneCode: row.sceneCode, status: row.status, revision: row.revision });
      }} readTask={readTask} readConfirmation={readConfirmation} readSource={readSource}
       onRetry={() => { void retryList().catch(() => undefined); }} onResync={taskId => {
         if (!taskCurrent() || selected !== taskId) throw Error('AI_SCOPE_CHANGED');
      }}
      tasks={(data?.items ?? []).map(row => ({ id: row.taskId, status: displayStatus(row.status), scene: safeDisplayText(row.sceneCode), updatedAt: row.updatedAt }))}
      loading={query.isFetching} paging={query.isFetching} page={page} hasNext={!!data?.nextCursor}
      forbidden={!!taskLocator && taskCenterReadDenied(query.error)}
      error={query.error ? t("当前任务不可读取，请重新核对权限或稍后重试。")
        : query.fetchStatus === 'paused' ? t('网络暂不可用，任务列表尚待重新核对。')
          : listExpired && !data?.items.length ? t('原任务列表已到期，请重新读取。') : null}
       detailActions={selected && selectedContext ? <div key={`task-panels:${selected}:${activity.version}:${readAccessEpoch}:${panelAccessEpoch}`}
         hidden={!visible || !activity.active || !taskPaneReady} inert={!visible || !activity.active || !taskPaneReady}><Accordion key={selected}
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
               onAccessDenied={() => onSectionAccessDenied('plans')} /> },
          ...(selectedContext.sceneCode === 'order_explanation'
            && useAuthStore.getState().hasPermission('rental-os:order:view') ? [{ key: 'order-handoff', title: t('订单人工办理'),
            content: <OrderHumanHandoff key={`order-handoff:${identity}:${selected}`} query={{ taskId: selected }} identity={identity} current={taskCurrent}
               onAccessDenied={() => onSectionAccessDenied('order-handoff')} /> }] : []),
          { key: 'approval', title: t('人工确认'), content: selectedContext.sceneCode === 'quote_clarification'
             ? <TaskQuoteReprepare key={`quote-review:${identity}:${selected}`} taskId={selected} identity={identity} current={taskCurrent} observationKey={workObservationKey}
              requestedProposal={requestedProposal?.taskId === selected ? requestedProposal : undefined}
              parameterReview={inputReviewState.parameters} revalidateParameters={revalidateParameters}
              onOpenOrderReceipt={openOrderReceipt}
              onParameterReviewed={status => { if (status === 'adopted') inputReview.clear(); }}
               onAccessDenied={() => onSectionAccessDenied('approval')} />
             : <TaskHumanApproval key={`review:${selected}`} taskId={selected} identity={identity} current={taskCurrent} observationKey={workObservationKey}
              orderReturn={orderReturn} onOpenOrderReceipt={openOrderReceipt}
              requestedProposal={requestedProposal?.taskId === selected ? requestedProposal : undefined}
               onAccessDenied={() => onSectionAccessDenied('approval')} /> },
           { key: 'input', title: t('补充信息'), content: <TaskClarification key={`input:${selected}`} taskId={selected} identity={identity}
             current={taskCurrent} observationKey={workObservationKey}
            candidateReview={inputReviewState.review} onCandidateReviewed={status => { if (status === 'adopted') inputReview.clear(); }}
             onAccessDenied={() => onSectionAccessDenied('input')} /> },
          { key: 'cancel', title: t('取消任务'), content: <TaskCancellation key={`stop:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
             onAccessDenied={() => onSectionAccessDenied('cancel')} /> },
          { key: 'recovery', title: t('原任务恢复与接管'), content: <TaskRecovery key={`recovery:${identity}:${selected}`}
            taskId={selected} identity={identity} current={taskCurrent} locate={aiTaskRecoveryApi.locate} stepNavigation={recoveryNavigation}
             observationKey={workObservationKey} onAccessDenied={() => onSectionAccessDenied('recovery')} /> },
          { key: 'usage', title: t('用量记录'), content: <TaskUsageObservation key={selected} taskId={selected} current={taskCurrent}
             onAccessDenied={() => onSectionAccessDenied('usage')} /> },
          ...(selectedContext.sceneCode === 'opening_diagnosis'
            && AI_TASK_RULE_DRAFT_READ_PERMISSIONS.some(permission => useAuthStore.getState().hasPermission(permission)) ? [{
            key: 'rule-draft', title: t('规则业务草稿'), content: <TaskRuleDraft key={`rule:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
               onAccessDenied={() => onSectionAccessDenied('rule-draft')} /> }] : []),
          ...(selectedContext.sceneCode === 'opening_diagnosis'
            && AI_TASK_CALENDAR_DRAFT_READ_PERMISSIONS.some(permission => useAuthStore.getState().hasPermission(permission)) ? [{
            key: 'calendar-draft', title: t('日历业务草稿'), content: <TaskCalendarDraft key={`calendar:${selected}`} taskId={selected} identity={identity} current={taskCurrent}
               onAccessDenied={() => onSectionAccessDenied('calendar-draft')} /> }] : []),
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
