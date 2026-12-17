/** 原任务的独立只读接点。只调用原列表、快照、事件、结果、收据及用量读口；不挂载
 * 混合任务中心、显示回报器或审批/继续/恢复控件，不以新建配置代替历史读权限。 */
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { coreOriginalReadPage, corePageText, type CorePageText } from '@rental-os/core-contracts';
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION, AI_TASK_STATUSES_DRAFT, bindAiTaskMetadataWindow, isAiTaskMetadataPage, projectAiTaskMetadataWindow,
  type AiTaskMetadataPageDraft, type AiTaskMetadataQueryDraft, type AiTaskMetadataWindow } from '@rental-os/platform-contracts';
import { AI_TASK_OBSERVATION_DRAFT_SCHEMAS, AI_TASK_STORED_RECEIPT,
  type AiTaskBusinessLocatorPageDraft, type AiTaskBusinessObservationDraft, type AiTaskEventPageDraft,
  type AiTaskEventResetDraft, type AiTaskProfileReceiptReferenceDraft, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { validateAiLeafSchemaValue } from '@rental-os/platform-contracts/ai-gateway';
import { CorePage, ORIGINAL_TASK_DETAIL_READ_WINDOW_MS, ORIGINAL_TASK_METADATA_READ_WINDOW_MS, useCorePageHost, useOriginalTaskReadExpiry,
  useCoreSession, useOriginalTaskReadRecorder } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, Button, Select, SearchField, DatePicker, ListFilterBar, ListFilterItem } from '@rental-os/platform-admin/ui';
import { rentalTaskSceneLabels, rentalTaskSearchScenes } from '../assistant/agent-task-source';
import { AiTaskWorkbench, type AiTaskDetailReader, type AiTaskWorkbenchProps } from '@rental-os/rental-legacy-ai-admin/source/ai-native/AiTaskWorkbench';
import { taskCenterModelResults, type TaskCenterModelResultReference } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useRentalAssistantContext } from '../assistant/host';
import { conversationReadAccessDenied } from '../assistant/ai-native/conversation-read-errors';
import { originalBusinessObservation, TaskActionResults, taskHumanStepKey, taskHumanStepQuery,
  type TaskHumanStep } from '../assistant/ai-native/TaskHumanApproval';
import { OriginalTaskOrderLink } from './OriginalTaskOrderLink';
import { OriginalTaskExactReceipt } from './OriginalTaskExactReceipt';
import { OriginalTaskProfileReceipt } from './OriginalTaskProfileReceipt';
import { OriginalTaskStoredReceipts } from './OriginalTaskStoredReceipts';
import { OriginalTaskUnknownStep } from './OriginalTaskUnknownStep';
import { TaskCenterPendingApproval } from './TaskCenterPendingApproval';
import { TaskCenterPendingInput } from './TaskCenterPendingInput';
import { TaskParticipants } from './TaskParticipants';
import { TaskSavedPlans } from './TaskSavedPlans';
import { readRentalTaskApprovalFocus, rentalTaskDecisionReceiptPath, RENTAL_TASK_APPROVAL_FOCUS } from './task-approval-attention-location';
import { readRentalTaskInputFocus, rentalTaskInputReceiptPath, RENTAL_TASK_INPUT_FOCUS } from './task-input-attention-location';
import { validateTaskUsageSummary } from './TaskUsageObservation';
import { canKeepTaskListAnchors, firstTaskListAnchor, isOriginalTaskCursorRejection, readTaskListLocation, readTaskListPage,
  taskListLocationState, taskListReturnState, taskListReturnToListState, taskListScope, useTaskListSearchDraft,
  type TaskListFilters, type TaskListSearchDraft } from './task-list-location';
import { hasOriginalTaskRecordFocus, invalidOriginalTaskDetail, originalTaskBusinessReceiptReference, originalTaskDetailPath, originalTaskDetailState,
  readOriginalTaskDetailReturn, readOriginalTaskRecordLocation, readOriginalTaskReturnSelection,
  type OriginalTaskDetailView, type OriginalTaskReceiptReference, type OriginalTaskUnknownStepReference } from './original-task-detail-location';
import { originalSourceFailure, originalTaskMatchesSnapshot, readOriginalTaskDetail, readOriginalTaskMetadata } from './original-task-reader';
import { originalReceiptPagesReturnState } from './original-receipt-page-location';
import { useOriginalTaskPageLifetime } from './useOriginalTaskPageLifetime';

const displayStatus = (status: string) => status === 'queued' ? 'registered' : status.startsWith('waiting_') ? 'waiting' : status;
const taskStatusLabels: Record<typeof AI_TASK_STATUSES_DRAFT[number], string> = { queued: '已登记', running: '运行中',
  waiting_input: '等待补充', waiting_confirmation: '等待确认', waiting_external: '等待外部核对', cancel_requested: '取消已请求',
  cancelled: '已取消', succeeded: '已完成', partially_succeeded: '部分完成', failed: '失败' };
const taskSceneLabels: Readonly<Record<string, CorePageText>> = rentalTaskSceneLabels;
type OriginalTaskSelection = { taskId: string | null; generation: number; abort: AbortController; until: number };
type OriginalTaskListRead = { window: AiTaskMetadataWindow; until: number };
type OriginalOrderLink = { selection: OriginalTaskSelection; sceneVersion: string; model?: TaskCenterModelResultReference | null };
type OriginalPlanBasis = { selection: OriginalTaskSelection; task: AiTaskMetadataPageDraft['items'][number]; snapshot?: AiTaskSnapshotDraft };
type OriginalPlanAccess = { basis: OriginalPlanBasis; attempt: number; refused: boolean };
const createTaskSelection = (taskId: string | null, generation: number): OriginalTaskSelection => ({ taskId, generation,
  until: taskId ? performance.now() + ORIGINAL_TASK_DETAIL_READ_WINDOW_MS : Infinity, abort: new AbortController() });

export function OriginalTaskPage() {
  const { session } = useRentalAssistantContext(), auth = session.useAuthStore(), host = useCorePageHost();
  const [search] = useSearchParams(), requested = search.getAll('taskId'), { t, locale } = useAiManagementLocale();
  const en = locale === 'en-US';
  const location = useLocation(), navigate = useNavigate();
  const taskId = requested.length === 1 && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$(?![\s\S])/u.test(requested[0]) ? requested[0] : undefined;
  const visibility = useOriginalTaskPageLifetime(session);
  const identity = JSON.stringify([session.currentSessionEpoch(), auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, host.lifetimeKey]);
  const permitted = auth.sessionVerified && !!auth.token && !!auth.user && !auth.user.isSaasAdmin && !auth.user.mustChangePassword
    && !!auth.tenant?.tenantId && !!auth.currentWorkspaceId
    && host.canAccess(host.page.coreId, host.page.definition.permissions);
  const record = readOriginalTaskRecordLocation(search, taskId);
  const approvalRequested = search.has(RENTAL_TASK_APPROVAL_FOCUS);
  const inputRequested = search.has(RENTAL_TASK_INPUT_FOCUS);
  const listScope = taskListScope(session, 'owner');
  // Older hosts may carry a locator in browser state. An explicit URL focus
  // always wins and a malformed saved choice must not open the default result.
  const saved = taskId && record && !approvalRequested && !inputRequested && !hasOriginalTaskRecordFocus(search)
    ? readOriginalTaskReturnSelection(location.state, listScope, taskId) : undefined;
  const approval = approvalRequested ? readRentalTaskApprovalFocus(search, taskId) : saved?.approval?.locator;
  const input = inputRequested ? readRentalTaskInputFocus(search, taskId) : undefined;
  const focus = approval ?? input;
  const focusScope = !focus || focus.subjectId === auth.user?.id && focus.tenantId === auth.tenant?.tenantId
    && focus.workspaceId === auth.currentWorkspaceId;
  const savedDetail = saved?.detail;
  const malformedTask = (requested.length > 0 && !taskId) || (approvalRequested && !approval) || (inputRequested && !input)
    || !record || (savedDetail !== undefined && invalidOriginalTaskDetail(savedDetail));
  const draftScope = permitted && visibility.visible && !malformedTask && !taskId && listScope
    ? JSON.stringify([listScope, auth.user, host.page.key, visibility.revision]) : undefined;
  const searchDraft = useTaskListSearchDraft(draftScope,
    (draftScope ? readTaskListLocation(location.state, listScope)?.filters.query : undefined) ?? '',
    () => visibility.current() && host.pages.get(host.page.key) === host.page && host.page.path === location.pathname
      && host.canAccess(host.page.coreId, host.page.definition.permissions));
  const lifetime = JSON.stringify([identity, taskId, taskId && location.key, visibility.revision]);
  const originalFocus = focus && { originalPath: host.page.path, pageSignal: visibility.signal,
    current: () => visibility.current() && host.canAccess(host.page.coreId, host.page.definition.permissions),
    returnState: taskListReturnState(location.state, listScope, focus.taskId),
    onReturnToList: () => {
      if (!visibility.current() || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page
        || !host.canAccess(host.page.coreId, host.page.definition.permissions) || taskListScope(session, 'owner') !== listScope) return;
      navigate(host.page.path, { state: taskListReturnToListState(location.state, listScope, focus.taskId) ?? null });
    } };
  const leaveInvalidFocus = (target?: string) => {
    if (!visibility.current() || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page
      || !host.canAccess(host.page.coreId, host.page.definition.permissions)) return;
    const savedList = target && readTaskListLocation(location.state, listScope, target);
    navigate(target ? originalTaskDetailPath(host.page.path, target) : host.page.path,
      { replace: true, state: savedList ? taskListLocationState(listScope, savedList, target) : null });
  };
  return <CorePage description={t('只读取原任务、结果与收据。')}>
    {malformedTask ? <Alert type="warning" title={en ? 'The task or selected result link is invalid.' : '原任务或所选结果定位无效。'}
      action={permitted && visibility.visible && <Button onClick={() => leaveInvalidFocus(taskId)}>
        {taskId ? (en ? 'View original task record' : '查看原任务记录') : (en ? 'Return to task list' : '返回原任务列表')}</Button>} />
      : permitted && visibility.visible && !focusScope ? <Alert type="warning"
        title={en ? 'This original item is unavailable in the current scope.' : '当前范围无法查看此原事项。'}
        action={<Button onClick={() => leaveInvalidFocus()}>{en ? 'Return to task list' : '返回原任务列表'}</Button>} />
      : permitted && visibility.visible && focusScope && record ? approval && originalFocus
        ? <TaskCenterPendingApproval key={lifetime} historyOnly locator={approval} {...originalFocus} />
        : input && originalFocus ? <TaskCenterPendingInput key={lifetime} historyOnly locator={input} {...originalFocus} />
          : <OriginalTaskReader key={lifetime} identity={identity} initialTaskId={taskId}
            initialDetail={savedDetail ?? record.detail} initialUnknownStep={record.unknownStep} pageSignal={visibility.signal}
            parentCurrent={visibility.current} searchDraft={searchDraft} />
        : <Alert type="warning" title={t('当前没有任务中心读取入口权限。')} />}
  </CorePage>;
}

function OriginalTaskReader({ identity, initialTaskId, initialDetail, initialUnknownStep, pageSignal, parentCurrent, searchDraft }: {
  identity: string; initialTaskId?: string; initialDetail: OriginalTaskDetailView; initialUnknownStep?: OriginalTaskUnknownStepReference;
  pageSignal: AbortSignal; parentCurrent(): boolean; searchDraft: TaskListSearchDraft;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), host = useCorePageHost(), { t, locale } = useAiManagementLocale();
  const location = useLocation(), navigate = useNavigate(), listScope = taskListScope(session, 'owner');
  const [retained] = useState(() => readTaskListLocation(location.state, listScope, initialTaskId));
  const [unknownStep] = useState(initialUnknownStep), [detailView] = useState(initialDetail);
  const { model: selectedResult, receipt: selectedReceipt, profileReceipt: selectedProfileReceipt } = detailView;
  const queryClient = useQueryClient(), reader = useId();
  const recordRead = useOriginalTaskReadRecorder(host.page.coreId, host.page.definition.id);
  const auth = session.useAuthStore(), [selection, setSelection] = useState(() => createTaskSelection(initialTaskId ?? null, 0));
  const activeSelection = useRef(selection);
  const receiptPresentation = useRef<{ selection: OriginalTaskSelection; state: Record<string, unknown> | undefined }>(undefined);
  const verifiedTask = useRef<{ selection: OriginalTaskSelection; task: OriginalPlanBasis['task'] }>(undefined);
  const refusalCheck = useRef<{ selection: OriginalTaskSelection }>(undefined);
  const [selectionDeadline, setSelectionDeadline] = useState(selection.until), deadlineRef = useRef(selection.until);
  const [detailChanged, setDetailChanged] = useState(false);
  const publishDeadline = (until: number) => { deadlineRef.current = until; setSelectionDeadline(until); };
  const [orderLink, setOrderLink] = useState<OriginalOrderLink>(), orderLinkRef = useRef<OriginalOrderLink | undefined>(undefined);
  const [profileTask, setProfileTask] = useState<OriginalTaskSelection>();
  const [planBasis, setPlanBasis] = useState<OriginalPlanBasis>(), planBasisRef = useRef<OriginalPlanBasis | undefined>(undefined);
  const [planAccess, setPlanAccess] = useState<OriginalPlanAccess>(), planAccessRef = useRef<OriginalPlanAccess | undefined>(undefined);
  const publishPlanAccess = useCallback((access?: OriginalPlanAccess) => {
    planAccessRef.current = access;
    setPlanAccess(access);
  }, []);
  const publishPlanBasis = useCallback((basis?: OriginalPlanBasis) => {
    planBasisRef.current = basis;
    setPlanBasis(basis);
    publishPlanAccess();
  }, [publishPlanAccess]);
  const [resultChoices, setResultChoices] = useState<{ selection: OriginalTaskSelection;
    model?: TaskCenterModelResultReference | null; items: ReturnType<typeof taskCenterModelResults> }>();
  const publishOrderLink = useCallback((value?: OriginalOrderLink) => {
    orderLinkRef.current = value;
    setOrderLink(value);
  }, []);
  const [position, setPosition] = useState(() => ({ page: (retained?.cursors.length ?? 1) - 1,
    cursors: retained?.cursors ?? [firstTaskListAnchor], generation: 0, restarted: retained?.restarted ?? false }));
  const [filters, setFilters] = useState<{
    query: string; status: typeof AI_TASK_STATUSES_DRAFT[number] | 'all'; sceneCode: string;
    period: [Dayjs, Dayjs] | null; rangeError: boolean;
  }>(() => {
    const saved = retained?.filters;
    return { query: saved?.query ?? '', status: saved?.status ?? 'all', sceneCode: saved?.sceneCode ?? 'all',
      period: saved?.createdFrom && saved.createdBefore ? [dayjs(saved.createdFrom), dayjs(saved.createdBefore)] : null, rangeError: false };
  });
  const requestedPosition = useRef(position);
  const anchor = position.cursors[position.page];
  const anchorCurrent = () => anchor.until > performance.now();
  const [detailRevision, setDetailRevision] = useState(0);
  const [revoked, setRevoked] = useState(false), denied = useRef(false), mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    // Hide/show and verification changes can be batched into one render.
    // Retire the selected Task and all its independent readers immediately.
    const invalidate = () => { mounted.current = false; activeSelection.current.abort.abort(); };
    pageSignal.addEventListener('abort', invalidate, { once: true });
    if (pageSignal.aborted) invalidate();
    return () => { mounted.current = false; pageSignal.removeEventListener('abort', invalidate); };
  }, [pageSignal]);
  const pageCurrent = () => {
    const now = session.useAuthStore.getState();
    return mounted.current && parentCurrent() && now.sessionVerified && !!now.token && !!now.user && !now.user.isSaasAdmin && !now.user.mustChangePassword
      && !!now.tenant?.tenantId && !!now.currentWorkspaceId && host.canAccess(host.page.coreId, host.page.definition.permissions)
      && identity === JSON.stringify([session.currentSessionEpoch(), now.tenant?.tenantId, now.currentWorkspaceId, now.user, host.lifetimeKey]);
  };
  const current = () => !denied.current && pageCurrent();
  const listCurrent = () => current() && requestedPosition.current === position;
  const collectionFilters = (applied: typeof filters): TaskListFilters => ({ ...(applied.query ? { query: applied.query } : {}),
    ...(applied.status !== 'all' ? { status: applied.status } : {}), ...(applied.sceneCode !== 'all' ? { sceneCode: applied.sceneCode } : {}),
    ...(applied.period ? { createdFrom: applied.period[0].toISOString(), createdBefore: applied.period[1].toISOString() } : {}) });
  const listState = (next: typeof position, applied: typeof filters, target?: string) => ({ ...taskListLocationState(listScope,
    { filters: collectionFilters(applied), cursors: next.cursors, restarted: next.restarted, opened: true }, target),
    ...(target ? originalReceiptPagesReturnState(receiptPresentation.current?.selection === selection && selection.taskId === target
      ? receiptPresentation.current.state : location.state, listScope, target) : undefined) });
  const navigateTaskList = (next: typeof position, applied: typeof filters, target?: string, replace = false,
    view?: OriginalTaskDetailView) => {
    if (!pageCurrent() || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page) return;
    navigate(target ? originalTaskDetailPath(host.page.path, target, view) : host.page.path,
      { state: listState(next, applied, target), replace });
  };
  const movePage = (page: number, cursors = position.cursors, restarted = false, applied = filters) => {
    if (!listCurrent()) return;
    if (!cursors[page]) return;
    if (cursors[page].until <= performance.now() || page > 0 && !anchorCurrent()) {
      page = 0; cursors = [firstTaskListAnchor]; restarted = true;
    }
    const next = { page, cursors: cursors.slice(0, page + 1), generation: position.generation + 1, restarted };
    requestedPosition.current = next;
    setPosition(next);
    if (!initialTaskId && !applied.rangeError && canKeepTaskListAnchors(next.cursors)) navigateTaskList(next, applied, undefined, true);
  };
  const deny = () => { denied.current = true; activeSelection.current.abort.abort(); if (mounted.current) setRevoked(true); };
  const selectionCurrent = (owner = selection) => current() && activeSelection.current === owner
    && !owner.abort.signal.aborted && deadlineRef.current > performance.now();
  const expired = selection.taskId !== null && selectionDeadline <= performance.now();
  const selected = expired ? null : selection.taskId;
  useOriginalTaskReadExpiry(selectionDeadline, deadline => {
    const owner = activeSelection.current;
    if (current() && owner === selection && deadlineRef.current === deadline) owner.abort.abort();
  });
  const recheckDetail = () => { if (selectionCurrent()) setDetailRevision(value => value + 1); };
  const checked = async <T,>(signal: AbortSignal, read: (active: AbortSignal, live: () => boolean) => Promise<T>,
    { taskSelection, optionalTaskId, isModelSource, isList = false, readCurrent }: {
      taskSelection?: OriginalTaskSelection; optionalTaskId?: string; isModelSource?: boolean; isList?: boolean; readCurrent?(): boolean;
    } = {}): Promise<T> => {
    const active = AbortSignal.any([signal, pageSignal, session.currentSessionSignal(), ...(taskSelection ? [taskSelection.abort.signal] : [])]);
    const live = () => !active.aborted && (isList ? listCurrent() : current()) && (!taskSelection || selectionCurrent(taskSelection))
      && (!readCurrent || readCurrent());
    if (!live()) throw Error('AI_SCOPE_CHANGED');
    try { const result = await read(active, live); if (!live()) throw Error('AI_SCOPE_CHANGED'); return result; }
    catch (error) {
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      if (!conversationReadAccessDenied(error)) {
        if (isModelSource && originalSourceFailure('result', error)) recheckDetail();
        throw error;
      }
      // A list page can be refused because just one row policy changed. It
      // cannot determine whether a separately authorized detail is readable.
      if (isList && originalSourceFailure('snapshot', error) === 'not_granted') throw error;
      if (optionalTaskId && originalSourceFailure('snapshot', error) === 'not_granted') {
        // A denied linked field must not withdraw the task if the task itself
        // still answers under the same current subject and scope.
        try { await readOriginalTaskMetadata(aiTaskCenterApi, optionalTaskId, auth.user!.id, active, live); }
        catch (scopeError) {
          if (live()) {
            if (conversationReadAccessDenied(scopeError)) deny();
            else recheckDetail();
          }
          throw scopeError;
        }
        if (!live()) throw Error('AI_SCOPE_CHANGED');
        if (isModelSource) recheckDetail();
      } else deny();
      throw error;
    }
  };
  const readSelected = async <T,>(taskId: string, signal: AbortSignal, read: (active: AbortSignal, live: () => boolean) => Promise<T>,
    optional: boolean | 'model_source' = false): Promise<T> => {
    if (selection.taskId !== taskId) throw Error('AI_SCOPE_CHANGED');
    return checked(signal, read, { taskSelection: selection, optionalTaskId: optional ? taskId : undefined, isModelSource: optional === 'model_source' });
  };
  const planCurrent = (basis: OriginalPlanBasis) => planBasisRef.current === basis && selectionCurrent(basis.selection);
  const samePlanRead = (basis: OriginalPlanBasis, access?: OriginalPlanAccess) => planCurrent(basis) && planAccessRef.current === access;
  const recheckPlanTask = (basis: OriginalPlanBasis, access: OriginalPlanAccess | undefined, signal: AbortSignal) => checked(signal, async (active, live) => {
    const latest = await readOriginalTaskMetadata(aiTaskCenterApi, basis.task.taskId, auth.user!.id, active, live);
    if (!originalTaskMatchesSnapshot(basis.task, latest.task)) {
      if (live()) { publishPlanBasis(); recheckDetail(); }
      throw Error('AI_REVISION_CONFLICT');
    }
    if (latest.until < deadlineRef.current) publishDeadline(latest.until);
  }, { taskSelection: basis.selection, readCurrent: () => samePlanRead(basis, access) });
  const openTask = (taskId: string) => {
    if (!current() || initialTaskId && taskId !== initialTaskId) return;
    const previous = activeSelection.current;
    const next = createTaskSelection(taskId, previous.generation + 1);
    activeSelection.current = next;
    verifiedTask.current = undefined;
    refusalCheck.current = undefined;
    publishDeadline(next.until);
    previous.abort.abort();
    setDetailChanged(false);
    setResultChoices(undefined);
    setProfileTask(undefined);
    publishPlanBasis();
    if (orderLinkRef.current) publishOrderLink();
    setSelection(next);
  };
  const recheckOriginalTaskAccess = () => {
    const taskId = selection.taskId, subjectId = auth.user?.id;
    if (!taskId || !subjectId || !selectionCurrent() || refusalCheck.current?.selection === selection) return;
    const owner = { selection };
    refusalCheck.current = owner;
    const signal = AbortSignal.any([pageSignal, selection.abort.signal, session.currentSessionSignal()]);
    const live = () => refusalCheck.current === owner && !signal.aborted && selectionCurrent(owner.selection);
    // A field refusal does not establish that the Task is inaccessible. Ask
    // the original metadata reader alone; do not retry snapshots or model text.
    void readOriginalTaskMetadata(aiTaskCenterApi, taskId, subjectId, signal, live).then(row => {
      if (!live()) return;
      const before = verifiedTask.current;
      if (before?.selection === selection && !originalTaskMatchesSnapshot(before.task, row.task)) {
        setDetailChanged(true);
        publishDeadline(performance.now());
        selection.abort.abort();
      } else if (row.until < deadlineRef.current) publishDeadline(row.until);
    }).catch(error => {
      if (live() && conversationReadAccessDenied(error, false)) deny();
    }).finally(() => { if (refusalCheck.current === owner) refusalCheck.current = undefined; });
  };
  const changeFilters = (patch: Partial<typeof filters>) => {
    if (initialTaskId || !listCurrent()) return;
    // Filters affect the original collection only. A selected detail retains
    // its separate read window and Task-specific authorization.
    const next = { ...filters, ...patch };
    movePage(0, [firstTaskListAnchor], false, next);
    setFilters(next);
  };
  const applySearch = (value: string) => {
    const query = value.trim().slice(0, 160);
    if (query !== filters.query) changeFilters({ query });
  };
  const searchSceneCodes = rentalTaskSearchScenes(filters.query);
  const command: AiTaskMetadataQueryDraft = { ...collectionFilters(filters), limit: 20, initiatorId: auth.user!.id,
    ...(searchSceneCodes.length ? { searchSceneCodes } : {}),
    ...(anchor.cursor ? { cursor: anchor.cursor } : {}) };
  const listKey = ['original-task-history', reader, identity, command, position.generation];
  const list = useQuery<OriginalTaskListRead>({ queryKey: listKey, enabled: !revoked && !initialTaskId && !filters.rangeError && anchorCurrent(),
    retry: false, gcTime: 0, networkMode: 'always', refetchOnWindowFocus: false, refetchOnReconnect: false, meta: { liveRefresh: false },
    queryFn: ({ signal }) => checked(signal, async (active, live) => {
      const started = performance.now();
      const page = await readTaskListPage(anchor, live, () => movePage(0, [firstTaskListAnchor], true),
        () => aiTaskCenterApi.list(command, active));
      if (!isAiTaskMetadataPage(page, command) || page.nextCursor && position.cursors.some(value => value.cursor === page.nextCursor)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return { window: bindAiTaskMetadataWindow(page, started, ORIGINAL_TASK_METADATA_READ_WINDOW_MS),
        until: started + ORIGINAL_TASK_METADATA_READ_WINDOW_MS };
    }, { isList: true }) });
  const restartList = (restarted = true) => {
    if (initialTaskId || !listCurrent()) return;
    movePage(0, [firstTaskListAnchor], restarted);
    void queryClient.cancelQueries({ queryKey: listKey, exact: true });
  };
  const refreshOriginal = useRef<() => void>(() => {});
  useLayoutEffect(() => {
    refreshOriginal.current = () => {
      if (!current() || activeSelection.current !== selection) return;
      // The signal carries no new authority. Keep the exact original selection
      // and retire its old model, event and receipt readers before rechecking.
      if (selection.taskId) openTask(selection.taskId);
      else if (!initialTaskId && !filters.rangeError && listCurrent()) {
        if (!anchorCurrent()) { restartList(); return; }
        const next = { ...position, generation: position.generation + 1 };
        requestedPosition.current = next;
        setPosition(next);
        void queryClient.cancelQueries({ queryKey: listKey, exact: true });
      }
    };
  });
  useLayoutEffect(() => aiTaskCenterApi.subscribeAttentionChanges(() => refreshOriginal.current()), [aiTaskCenterApi, identity]);
  useOriginalTaskReadExpiry(initialTaskId ? Infinity : anchor.until, () => {
    if (!anchorCurrent()) restartList();
  });
  const retryList = async () => {
    if (initialTaskId || filters.rangeError || !listCurrent()) throw Error('AI_SCOPE_CHANGED');
    if (!anchorCurrent()) { restartList(); throw Error('AI_REVISION_CONFLICT'); }
    return list.refetch({ cancelRefetch: false, throwOnError: true });
  };
  const listObserved = !initialTaskId && !filters.rangeError && list.isSuccess && !list.isFetching && listCurrent() && anchorCurrent()
    ? list.data : undefined;
  const projectList = (observed: OriginalTaskListRead) => {
    const now = performance.now();
    return observed.until > now ? projectAiTaskMetadataWindow(observed.window, now) : undefined;
  };
  const listView = listObserved && projectList(listObserved);
  const listExpired = !!listObserved && (!listView || listView.needsRecheck);
  useOriginalTaskReadExpiry(listObserved && listView ? Math.min(listObserved.until, listView.nextExpiry) : Infinity, () => {});
  const latestList = () => {
    const cached = queryClient.getQueryState<OriginalTaskListRead>(listKey);
    return !initialTaskId && !filters.rangeError && listCurrent() && anchorCurrent()
      && cached?.status === 'success' && cached.fetchStatus === 'idle' && cached.data
      ? projectList(cached.data) : undefined;
  };
  const readTask = useCallback<AiTaskDetailReader>((taskId, _context, signal) => readSelected(taskId, signal, async (active, live) => {
    if (!live()) throw Error('AI_SCOPE_CHANGED');
    setResultChoices(undefined);
    setProfileTask(undefined);
    publishPlanBasis();
    if (orderLinkRef.current) publishOrderLink();
    const receiptOnly = (selectedReceipt !== undefined || selectedProfileReceipt !== undefined) && selectedResult === undefined;
    const detail = await readOriginalTaskDetail(aiTaskCenterApi, taskId, auth.user!.id, active, live, receiptOnly ? null : selectedResult);
    if (!live()) throw Error('AI_SCOPE_CHANGED');
    // The field readers still reauthorize themselves. No field may outlive the
    // original Task summary's known deadline or the current page's read window.
    if (detail.metadataUntil < deadlineRef.current) publishDeadline(detail.metadataUntil);
    if (!live()) throw Error('AI_SCOPE_CHANGED');
    const authorizedTask = detail.kind === 'summary' ? detail.task : detail.snapshot;
    verifiedTask.current = { selection, task: authorizedTask };
    if (selectedResult === undefined && selectedReceipt === undefined && selectedProfileReceipt === undefined) {
      publishPlanBasis({ selection, task: authorizedTask, snapshot: detail.kind === 'detail' ? detail.snapshot : undefined });
    }
    if (authorizedTask.sceneCode === 'ordinary_profile_change') setProfileTask(selection);
    const result = detail.kind === 'detail' ? detail.result : detail.exactResult?.result;
    const resultIssue = detail.kind === 'detail' ? detail.resultIssue : detail.exactResult?.issue;
    const resultReference = detail.kind === 'detail' ? detail.resultReference : result ? selectedResult ?? undefined : undefined;
    const verifiedChoice = selectedResult === undefined ? undefined : resultReference ?? null;
    if (selectedReceipt === undefined && selectedProfileReceipt === undefined && authorizedTask.sceneCode === 'order_explanation') {
      // A selected receipt owns its exact link; the task's original input may
      // point to another object and is available on the plain task view.
      publishOrderLink({ selection, sceneVersion: authorizedTask.sceneVersion,
      model: verifiedChoice });
    }
    recordRead(taskId, live);
    const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
    const resultFact = receiptOnly ? text('当前选中原业务收据，未读取模型正文。', 'An original business receipt is selected. No model content was read.')
      : resultIssue === 'not_retained' ? text('所选原结果未能定位，未切换到其他结果。', 'The selected original result could not be located. No other result was opened.')
      : resultIssue === 'not_granted' ? text('当前没有原结果正文读取权限。', 'The original result content is not accessible.')
      : resultIssue === 'unavailable' ? text('原结果暂无法读取。', 'The original result is temporarily unavailable.')
        : resultIssue === 'unknown' || result?.status === 'unknown'
          ? text('原结果待核对，可重新读取原记录。', 'The original result needs checking. You can read the existing record again.')
          : t(result?.status === 'available' ? 'AI文本不是业务执行证据。'
            : result?.status === 'stale' ? '事实已变化，旧正文不显示。'
              : result?.status === 'failed' ? '原步骤失败。' : '未读取到结果，不推断是否执行。');
    const readAgain = resultIssue === 'unavailable' || resultIssue === 'unknown' || result?.status === 'unknown';
    const renderedResult = result?.status === 'available' && result.text
      ? { modelText: result.text.value, modelObservation: result } : {};
    if (detail.kind === 'summary') {
      const row = detail.task;
      return { task: { id: row.taskId, status: displayStatus(row.status), scene: row.sceneCode, updatedAt: row.updatedAt },
        ...renderedResult, retryOriginalReads: detail.issue === 'unavailable' || readAgain, factRows: [
          { label: text('任务编号', 'Task ID'), value: row.taskId },
          { label: text('任务状态', 'Task status'), value: t(taskStatusLabels[row.status]) },
          { label: t('任务修订'), value: String(row.revision) },
          { label: text('最后更新', 'Last updated'), value: new Date(row.updatedAt).toLocaleString(locale) },
          { label: text('读取范围', 'Available detail'), value: detail.issue === 'not_granted'
            ? text('已核对原任务摘要。当前无权读取快照。', 'Original task summary verified. The snapshot is not accessible.')
            : text('已核对原任务摘要。快照暂无法读取。', 'Original task summary verified. The snapshot is temporarily unavailable.') },
          ...(resultReference ? [{ label: text('结果定位', 'Result reference'),
            value: `${resultReference.runId} / ${resultReference.stepId} / ${resultReference.resultId}` }] : []),
          ...(detail.exactResult ? [{ label: t('原结果'), value: resultFact }] : []),
        ] };
    }
    const { snapshot, coverage, eventIssue } = detail;
    setResultChoices({ selection, model: verifiedChoice, items: taskCenterModelResults(snapshot) });
    const eventFact = eventIssue === 'not_granted' ? text('当前没有原事件读取权限。', 'Original events are not accessible.')
      : eventIssue ? text('原事件暂无法读取。', 'Original events are temporarily unavailable.')
        : coverage === 'not_requested' ? text('原事件在下方独立读取。', 'Original events are read separately below.')
          : t(coverage === 'reset_required' ? '历史游标已失效，仅核现存结果引用。'
            : coverage === 'first_page_only' ? '仅前50条保留事件，未加载后续。' : '当前保留事件，未证明完整业务历史。');
    return { task: { id: taskId, status: displayStatus(snapshot.status), scene: snapshot.sceneCode, updatedAt: snapshot.updatedAt },
      steps: snapshot.steps.map(step => ({ id: step.stepId, taskId, status: step.status === 'pending' ? 'registered' : step.status,
        action: `${step.runId} / ${step.sequence}`, occurredAt: null })),
      // The original member-name scene has one Step. The generic snapshot
      // leaves it unclassified for executable approval surfaces; the dedicated
      // history reader verifies the canonical profile step again before display.
      confirmationSteps: snapshot.steps.filter(step => step.kind === 'confirmation'
        || snapshot.sceneCode === 'ordinary_profile_change' && snapshot.steps.length === 1)
        .map(step => ({ runId: step.runId, stepId: step.stepId })),
      ...renderedResult, retryOriginalReads: eventIssue === 'unavailable' || readAgain,
      factRows: [{ label: text('任务状态', 'Task status'), value: t(taskStatusLabels[snapshot.status]) },
        { label: t('任务修订'), value: String(snapshot.revision) }, { label: t('持久事件水位'), value: snapshot.cursor },
        ...(result ? [{ label: text('结果定位', 'Result reference'), value: resultReference
          ? `${resultReference.runId} / ${resultReference.stepId} / ${resultReference.resultId}` : `${result.runId} / ${result.resultId}` }] : []),
        ...(selectedResult ? [{ label: text('结果选择', 'Result selection'), value: text('按所选原步骤读取，不代表最新结果。',
          'Read from the selected original step; this does not identify the latest result.') }] : []),
        { label: t('事件范围'), value: eventFact }, { label: t('原结果'), value: resultFact }] };
  }), [identity, selection, locale, t, detailRevision, recordRead, publishOrderLink, publishPlanBasis, selectedResult, selectedReceipt, selectedProfileReceipt]);
  const readConfirmation = useCallback<NonNullable<AiTaskWorkbenchProps['readConfirmation']>>((reference, signal) =>
    readSelected(reference.taskId, signal, active => aiTaskCenterApi.confirmation(reference, active), true), [identity, selection]);
  const readSource = useCallback<NonNullable<AiTaskWorkbenchProps['readSource']>>((reference, signal) =>
    readSelected(reference.taskId, signal, active => aiTaskCenterApi.source(reference, active), 'model_source'), [identity, selection]);
  const rows = listView?.items;
  // A list preference alone cannot take the user back to the reviewed
  // business object. Require the exact selection to survive the return codec.
  const businessReturnState = (view: OriginalTaskDetailView) => {
    if (!selected || !selectionCurrent() || !listScope || taskListScope(session, 'owner') !== listScope
      || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page) return;
    const state = originalTaskDetailState(listScope, selected, view);
    const detail = readOriginalTaskDetailReturn(state, listScope, selected);
    if (!detail || invalidOriginalTaskDetail(detail) || (!detail.receipt && !detail.profileReceipt)) return;
    return { ...listState(position, filters, selected), ...state };
  };
  const receiptReturnState = (receipt: OriginalTaskReceiptReference) => {
    if (receipt.orderId === undefined && receipt.resultRevision === undefined) return;
    return businessReturnState({ model: selectedResult === undefined ? undefined
      : (resultChoices?.selection === selection ? resultChoices.model : undefined) ?? null, receipt });
  };
  const profileReceiptReturnState = (profileReceipt: AiTaskProfileReceiptReferenceDraft) => businessReturnState({ profileReceipt });
  const showProfileReceipt = selectedProfileReceipt !== undefined
    || (selectedResult === undefined && selectedReceipt === undefined && profileTask === selection);
  const cores = useCoreSession();
  const participantTarget = () => {
    if (!listScope || !session.useAuthStore.getState().user?.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)) return;
    const target = [...host.pages.values()].find(page => page.coreId === host.page.coreId && page.definition.id === 'ai-tasks');
    if (target && !target.path.includes(':') && coreOriginalReadPage(host.pages, target) === host.page
      && cores.canAccess(target.coreId, target.definition.permissions)) return target;
  };
  const planState = planAccess?.basis === planBasis ? planAccess : undefined;
  const back = initialTaskId && <Button onClick={() => navigateTaskList(position, filters)}>
    {locale === 'en-US' ? 'Return to list' : '返回列表'}</Button>;
  const backToRecord = unknownStep !== undefined && initialTaskId && <Button onClick={() => navigateTaskList(position, filters, initialTaskId)}>
    {locale === 'en-US' ? 'View original task record' : '查看原任务记录'}</Button>;
  if (revoked) return <>{back}<Alert type="warning" title={t('当前读取权限已失效，原内容已清除。')}
    action={initialTaskId && unknownStep === undefined && <Button onClick={() => navigateTaskList(position, filters, initialTaskId, true, detailView)}>
      {locale === 'en-US' ? 'Check access again' : '重新核对权限'}</Button>} /></>;
  const expiryNotice = expired ? <Alert type="warning"
    title={detailChanged ? (locale === 'en-US' ? 'The task details changed. Read the original task again.' : '原任务详情已变化，请重新读取此任务。')
      : (locale === 'en-US' ? 'Read this original task again to see its current details.' : '原详情已到期，请重新读取此任务。')}
    action={<Button onClick={() => { if (selection.taskId) openTask(selection.taskId); }}>
      {locale === 'en-US' ? 'Read original task again' : '重新读取原任务'}</Button>} /> : undefined;
  if (expired && initialTaskId) return <>{back}{backToRecord}{expiryNotice}</>;
  if (selected && unknownStep !== undefined) return <>
    {back}{backToRecord}
    <OriginalTaskUnknownStep key={`unknown-step:${selection.generation}`} reference={unknownStep} selectionSignal={selection.abort.signal}
      current={selectionCurrent} reread={() => openTask(selected)} onReceipt={receipt => {
        if (selectionCurrent()) navigateTaskList(position, filters, selected, false, { receipt });
      }} onProfileReceipt={profileReceipt => {
        if (selectionCurrent()) navigateTaskList(position, filters, selected, false, { profileReceipt });
      }} onModel={model => {
        if (selectionCurrent()) navigateTaskList(position, filters, selected, false, { model });
      }} />
  </>;
  return <>
    {back}{expiryNotice}
    {!initialTaskId && <ListFilterBar>
      <ListFilterItem label={locale === 'en-US' ? 'Search tasks' : '任务搜索'} width="search" active={Boolean(filters.query)}>
        <SearchField label={locale === 'en-US' ? 'Search task ID or scene' : '搜索任务编号或场景'}
          placeholder={locale === 'en-US' ? 'Task ID or scene' : '任务编号或场景'} value={searchDraft.value}
          onValueChange={value => { if (listCurrent()) searchDraft.update(value); }} onSearch={applySearch}
          onClear={() => { if (listCurrent()) { searchDraft.update(''); applySearch(''); } }} />
      </ListFilterItem>
      <ListFilterItem label={t('任务状态')} active={filters.status !== 'all'}><Select aria-label={t('任务状态')} value={filters.status}
        onChange={value => changeFilters({ status: value as typeof filters.status })} options={[{ value: 'all', label: t('全部状态') },
          ...AI_TASK_STATUSES_DRAFT.map(value => ({ value, label: t(taskStatusLabels[value]) }))]} /></ListFilterItem>
      <ListFilterItem label={t('任务场景')} active={filters.sceneCode !== 'all'}><Select aria-label={t('任务场景')} value={filters.sceneCode}
        onChange={value => changeFilters({ sceneCode: String(value) })} options={[{ value: 'all', label: t('全部场景') },
          ...Array.from(new Set([...Object.keys(taskSceneLabels), ...(rows?.map(row => row.sceneCode) ?? []),
            ...(filters.sceneCode === 'all' ? [] : [filters.sceneCode])])).sort().map(value => ({ value,
              label: taskSceneLabels[value] ? corePageText(taskSceneLabels[value], locale) : safeDisplayText(value, 191) }))]} /></ListFilterItem>
      <ListFilterItem label={t('创建时间')} width="dateRange" active={filters.period !== null}><DatePicker.RangePicker showTime allowClear value={filters.period}
        placeholder={[t('开始时间（含）'), t('结束时间（不含）')]} onChange={value => {
          const valid = !!value?.[0]?.isValid() && !!value[1]?.isValid() && value[1].valueOf() > value[0].valueOf();
          changeFilters({ period: valid && value ? [value[0]!, value[1]!] : null, rangeError: !!value && !valid });
        }} /></ListFilterItem>
    </ListFilterBar>}
    {!initialTaskId && filters.rangeError && <Alert type="warning" title={locale === 'en-US'
      ? 'Choose a complete range with the end after the start.' : '请选择完整时间范围，结束时间须晚于开始时间。'} />}
    {selected && (selectedResult !== undefined || resultChoices?.selection === selection && resultChoices.items.length > 1) && <div className="panel-toolbar">
      {resultChoices?.selection === selection && !!resultChoices.items.length && <Select<string> aria-label={locale === 'en-US' ? 'Original model result' : '原模型结果'}
        placeholder={locale === 'en-US' ? 'Choose a retained result' : '选择保留的原结果'} value={selectedResult && resultChoices.items.find(item =>
          item.resultId === selectedResult.resultId && item.runId === selectedResult.runId && item.stepId === selectedResult.stepId)?.resultId || undefined}
        options={resultChoices.items.map(item => ({ value: item.resultId,
          label: `${safeDisplayText(item.runId, 191)} / ${item.sequence} / ${safeDisplayText(item.resultId, 191)}` }))}
        onChange={value => {
          const model = resultChoices.items.find(item => item.resultId === value);
          if (model && selectionCurrent()) navigateTaskList(position, filters, selected, false, { ...detailView, model });
        }} />}
      {selectedResult !== undefined && <Button onClick={() => {
        if (selectionCurrent()) navigateTaskList(position, filters, selected, false, { receipt: selectedReceipt });
      }}>{locale === 'en-US' ? 'Return to default result' : '返回默认结果'}</Button>}
    </div>}
    {!initialTaskId && position.restarted && <Alert type="warning" title={locale === 'en-US'
      ? 'The page link expired or changed. Reading again from the first page.' : '原分页依据已到期或变化，已从第一页重新读取。'} />}
    {listExpired && !!rows?.length && <Alert type="warning" title={t('部分原任务或续页已到期，请重新读取。')}
      action={<ActionButton variant="secondary" disabled={list.isFetching} label={t('重新读取')} onAction={retryList} />} />}
    {!initialTaskId && position.page > 0 && (list.error || listExpired) && <Button disabled={list.isFetching}
      onClick={() => movePage(0, [firstTaskListAnchor])}>{t('返回第一页')}</Button>}
    <AiTaskWorkbench enabled visible showTaskList={!initialTaskId} translate={t} context={{ audience: 'operator', tenantId: auth.tenant!.tenantId, workspaceId: auth.currentWorkspaceId! }}
      tasks={rows?.map(row => ({ id: row.taskId, status: displayStatus(row.status), scene: row.sceneCode, updatedAt: row.updatedAt }))}
      statusLabels={Object.fromEntries((rows ?? []).map(row => [row.taskId, t(taskStatusLabels[row.status])]))}
      loading={!filters.rangeError && (list.isPending || list.isFetching)} paging={list.isFetching} error={list.error ? t('原任务列表读取失败，请重试。')
        : listExpired && !rows?.length ? t('原任务列表已到期，请重新读取。') : null}
      page={position.page + 1} hasNext={!!listView?.nextCursor} selectedTaskId={selected}
      onSelectTask={taskId => { if (latestList()?.items.some(row => row.taskId === taskId)) navigateTaskList(position, filters, taskId); }}
      onRetry={() => { void retryList().catch(() => undefined); }}
      onPageChange={page => {
        const latest = latestList(), next = page - 1;
        if (!latest || next < 0 || next > position.page + 1 || next === position.page) return;
        if (next < position.page) movePage(next);
        else if (latest.nextCursor && !position.cursors.some(value => value.cursor === latest.nextCursor)) {
          const continuation = queryClient.getQueryData<OriginalTaskListRead>(listKey)?.window.next;
          if (continuation?.cursor === latest.nextCursor)
            movePage(next, [...position.cursors.slice(0, next), continuation]);
        }
      }}
      readTask={readTask} readConfirmation={readConfirmation} readSource={readSource}
      onResync={taskId => { if (selection.taskId !== taskId || !selectionCurrent()) throw Error('AI_SCOPE_CHANGED'); }} />
    {selected && planBasis && samePlanRead(planBasis, planState) && (planState?.refused
      ? <Alert type="warning" title={locale === 'en-US' ? 'The original plan could not be authorized.' : '当前无法确认原计划读取权限。'}
        action={<Button onClick={() => {
          if (samePlanRead(planBasis, planState)) publishPlanAccess({ basis: planBasis, attempt: planState.attempt + 1, refused: false });
        }}>{locale === 'en-US' ? 'Check plan again' : '重新核对原计划'}</Button>} />
      : <TaskSavedPlans key={`plan:${selection.generation}:${detailRevision}:${planState?.attempt ?? 0}`} taskId={selected} identity={identity}
        taskSnapshot={planBasis.snapshot} presentationSignal={selection.abort.signal} current={() => samePlanRead(planBasis, planState)}
        beforeRead={signal => recheckPlanTask(planBasis, planState, signal)} onAccessDenied={() => {
          if (!samePlanRead(planBasis, planState)) return;
          const refusal = { basis: planBasis, attempt: planState?.attempt ?? 0, refused: true };
          publishPlanAccess(refusal);
          // A plan refusal alone cannot decide the independent Task, events
          // or receipts. Reauthorize only the same Task's metadata here.
          void recheckPlanTask(planBasis, refusal, selection.abort.signal).catch(() => undefined);
        }} />)}
    {selected && orderLink?.selection === selection && <OriginalTaskOrderLink key={`order:${selection.generation}`} taskId={selected}
      sceneVersion={orderLink.sceneVersion} selectionSignal={selection.abort.signal}
      current={() => orderLinkRef.current === orderLink && selectionCurrent(orderLink.selection)}
      returnState={{ ...listState(position, filters, selected), ...originalTaskDetailState(listScope, selected, { model: orderLink.model }) }} />}
    {selected && <OriginalTaskEvents key={`events:${selection.generation}`} taskId={selected}
      selectionSignal={selection.abort.signal} current={selectionCurrent} onAccessDenied={recheckOriginalTaskAccess} />}
    {selected && selectedResult === undefined && selectedReceipt === undefined && selectedProfileReceipt === undefined &&
      <OriginalTaskStoredReceipts key={`human-receipts:${selection.generation}`} taskId={selected}
        selectionSignal={selection.abort.signal} current={selectionCurrent} onAccessDenied={recheckOriginalTaskAccess}
        onPresentationChange={state => { if (selectionCurrent()) receiptPresentation.current = { selection, state }; }}
        open={(item, taskRevision, presentation) => {
          if (!selectionCurrent() || item.taskId !== selected || host.page.path !== location.pathname || host.pages.get(host.page.key) !== host.page) return;
          const scope = { tenantId: auth.tenant!.tenantId, workspaceId: auth.currentWorkspaceId!, subjectId: auth.user!.id, taskId: selected, taskRevision };
          const path = item.view === AI_TASK_STORED_RECEIPT.decision
            ? rentalTaskDecisionReceiptPath(host.page.path, { ...scope, proposalId: item.proposalId, proposalRevision: item.proposalRevision })
            : rentalTaskInputReceiptPath(host.page.path, { ...scope, requestId: item.requestId, revision: item.expectedRevision });
          navigate(path, { state: { ...listState(position, filters, selected), ...presentation } });
        }} />}
    {selected && planBasis?.task.taskId === selected && planCurrent(planBasis) &&
      <>
      {participantTarget() && <ActionButton label={locale === 'en-US' ? 'Manage access to this task' : '管理此任务的参与者'}
        onAction={async () => {
          if (!samePlanRead(planBasis, planState)) return;
          await recheckPlanTask(planBasis, planState, selection.abort.signal);
          const target = participantTarget();
          if (!target || !samePlanRead(planBasis, planState) || taskListScope(session, 'owner') !== listScope
            || host.pages.get(host.page.key) !== host.page || location.pathname !== host.page.path) return;
          navigate(`${target.path}?taskId=${encodeURIComponent(selected)}`, {
            state: { ...listState(position, filters, selected), rentalParticipantTask: selected },
          });
        }} />}
      <TaskParticipants key={`participant-history:${selection.generation}:${detailRevision}`} taskId={selected}
        current={() => planCurrent(planBasis)} readOnly /></>}
    {selected && (showProfileReceipt
      ? <OriginalTaskProfileReceipt key={`profile-receipt:${selection.generation}`} taskId={selected} reference={selectedProfileReceipt}
        selectionSignal={selection.abort.signal} current={selectionCurrent} onAccessDenied={recheckOriginalTaskAccess}
        receiptReturnState={profileReceiptReturnState} onClear={() => {
          if (selectionCurrent()) navigateTaskList(position, filters, selected);
        }} />
      : selectedReceipt === undefined
      ? <OriginalTaskReceipts key={`receipts:${selection.generation}`} taskId={selected} identity={identity}
        selectionSignal={selection.abort.signal} current={selectionCurrent} onAccessDenied={recheckOriginalTaskAccess}
        receiptReturnState={receiptReturnState} onSelect={receipt => {
          if (selectionCurrent()) navigateTaskList(position, filters, selected, false, { ...detailView, receipt });
        }} />
      : <OriginalTaskExactReceipt key={`receipt:${selection.generation}`} taskId={selected} identity={identity}
        reference={selectedReceipt} selectionSignal={selection.abort.signal} current={selectionCurrent} onAccessDenied={recheckOriginalTaskAccess}
        receiptReturnState={receiptReturnState} onClear={() => {
          if (selectionCurrent()) navigateTaskList(position, filters, selected, false, { model: selectedResult });
        }} />)}
    {selected && <OriginalTaskAccounting key={`usage:${selection.generation}`} taskId={selected}
      selectionSignal={selection.abort.signal} current={selectionCurrent} onAccessDenied={recheckOriginalTaskAccess} />}
  </>;
}

/** The original event reader reauthorizes every cursor request. This panel
 * keeps only page cursors; event bodies are discarded when the selected Task
 * or current session changes, and reading never resumes or executes a Task. */
function OriginalTaskEvents({ taskId, selectionSignal, current, onAccessDenied }: {
  taskId: string; selectionSignal: AbortSignal; current: () => boolean; onAccessDenied(): void;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), { locale, t } = useAiManagementLocale();
  type EventPosition = { after: string; previous: string[]; page?: AiTaskEventPageDraft };
  const [view, setView] = useState<EventPosition>({ after: '0', previous: [] });
  const issued = useRef(view), { after: position, previous, page } = view;
  const [reset, setReset] = useState<AiTaskEventResetDraft['reason'] | 'invalid_cursor'>();
  const [failed, setFailed] = useState<'not_granted' | 'unavailable'>();
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const live = useRef(current); live.current = current;
  useLayoutEffect(() => () => { const old = request.current; request.current = null; old?.abort(); }, []);
  const publish = (next: EventPosition) => { issued.current = next; setView(next); };
  const resetPage = (reason: NonNullable<typeof reset>) => { publish({ after: '0', previous: [] }); setReset(reason); };
  const read = async (after = '0', prior: string[] = []) => {
    if (issued.current !== view || request.current || selectionSignal.aborted || !current() || !live.current()) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); request.current = controller;
    const signal = AbortSignal.any([controller.signal, selectionSignal, session.currentSessionSignal()]);
    const pending = { after, previous: prior };
    const reading = () => !signal.aborted && request.current === controller && issued.current === pending && current() && live.current();
    const check = () => { if (!reading()) throw Error('AI_SCOPE_CHANGED'); };
    // A button from the previous render cannot replay its position after a
    // reset or after this read has already replaced the page.
    publish(pending); setBusy(true); setFailed(undefined); setReset(undefined);
    try {
      check();
      // read_events rechecks its own current policy before and after the
      // transaction. Requiring snapshot would additionally require terminal
      // step permission and incorrectly gate independently readable events.
      const response = await aiTaskCenterApi.events(taskId, after, signal);
      check();
      if (!validateAiLeafSchemaValue(AI_TASK_OBSERVATION_DRAFT_SCHEMAS.AiTaskEventsObservationDraft, response,
        AI_TASK_OBSERVATION_DRAFT_SCHEMAS) || response.taskId !== taskId) throw Error('AI_RESOURCE_UNAVAILABLE');
      if ('status' in response) {
        resetPage(response.reason); return;
      }
      if (response.events.length > 50 || response.hasMore && response.events.length === 0) throw Error('AI_RESOURCE_UNAVAILABLE');
      let cursor = BigInt(after), revision = 0;
      for (const event of response.events) {
        const next = BigInt(event.cursor);
        if (event.taskId !== taskId || next <= cursor || event.taskRevision < revision) throw Error('AI_RESOURCE_UNAVAILABLE');
        if (event.type === 'access.revoked') throw Error(event.data.code);
        cursor = next; revision = event.taskRevision;
      }
      if (response.nextCursor !== cursor.toString()) throw Error('AI_RESOURCE_UNAVAILABLE');
      publish({ ...pending, page: response });
    } catch (error) {
      if (reading()) {
        if (conversationReadAccessDenied(error, false)) onAccessDenied();
        if (after !== '0' && isOriginalTaskCursorRejection(error)) {
          // The server rejected this continuation anchor. Do not replay it on
          // Retry; return to the original first page and require a fresh read.
          resetPage('invalid_cursor');
          return;
        }
        setFailed(originalSourceFailure('events', error) === 'not_granted' ? 'not_granted' : 'unavailable');
      }
      throw error;
    } finally { if (request.current === controller) { request.current = null; if (!signal.aborted) setBusy(false); } }
  };
  const text = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const eventTitle = (type: AiTaskEventPageDraft['events'][number]['type']) => ({
    'task.transition': text('任务状态变化', 'Task state changed'),
    'step.registered': text('任务步骤已登记', 'Task step registered'),
    'step.changed': text('任务步骤状态变化', 'Task step state changed'),
    'task.output_ready': text('原结果已登记', 'Original result registered'),
    'task.input_refreshed': text('补充问题已更新', 'Input request updated'),
    'access.revoked': text('原读取权限已撤销', 'Original read access revoked'),
  })[type];
  const statusLabel = (status: string) => ({
    queued: text('已登记', 'Registered'), running: text('执行中', 'Running'),
    pending: text('待执行', 'Pending'), succeeded: text('已成功', 'Succeeded'),
    waiting_input: text('等待补充', 'Waiting for input'), waiting_confirmation: text('等待确认', 'Waiting for confirmation'),
    waiting_external: text('等待外部结果', 'Waiting for external result'),
    cancel_requested: text('已请求取消', 'Cancellation requested'), partially_succeeded: text('部分成功', 'Partially succeeded'),
    failed: text('已失败', 'Failed'), cancelled: text('已取消', 'Cancelled'),
    unknown: text('结果待核对', 'Outcome unknown'),
  } as Record<string, string>)[status] ?? text('状态待核对', 'State unconfirmed');
  const eventDetail = (event: AiTaskEventPageDraft['events'][number]) => {
    const ref = (value: string) => safeDisplayText(value, 191);
    switch (event.type) {
      case 'task.transition': return `${statusLabel(event.data.from)} → ${statusLabel(event.data.to)}`;
      case 'step.registered': return `${ref(event.data.runId)} · ${ref(event.data.stepId)} · ${event.data.sequence}`;
      case 'step.changed': return `${ref(event.data.runId)} · ${ref(event.data.stepId)} · ${statusLabel(event.data.status)}`;
      case 'task.output_ready': return ref(event.data.resultId);
      case 'task.input_refreshed': return `${ref(event.data.requestId)} · ${event.data.previousRevision} → ${event.data.revision}`;
      default: return '';
    }
  };
  if (selectionSignal.aborted || !current()) return null;
  return <section aria-label={text('原任务事件', 'Original task events')} aria-busy={busy} style={{ overflowWrap: 'anywhere' }}>
    <div className="panel-toolbar">
      <ActionButton label={page || position !== '0' ? text('重读原事件页', 'Read this event page again') : text('读取原任务事件', 'Read original task events')}
        disabled={busy} onAction={() => read(position, previous)} />
      {position !== '0' && <ActionButton disabled={busy} label={text('返回记录首页', 'Return to the first page')} onAction={() => read()} />}
      {previous.length > 0 && <ActionButton disabled={busy} label={text('上一页', 'Previous page')}
        onAction={() => read(previous.at(-1), previous.slice(0, -1))} />}
      {page?.hasMore && <ActionButton disabled={busy} label={text('读取后续记录', 'Read later events')}
        onAction={() => read(page.nextCursor, [...previous, position].slice(-100))} />}
    </div>
    {reset && <p role="status">{reset === 'cursor_expired'
      ? text('这段原历史已无法续读，可重新读取首页；不会补造丢失事件。', 'This event history can no longer be continued. Read again from the first page; missing events cannot be recovered here.')
      : reset === 'invalid_cursor' ? text('原事件续读依据已失效，已回到首页；请重新读取，不能补造遗漏事件。',
        'The original event continuation is no longer valid. Start again from the first page; missing events cannot be recreated.')
        : text('当前版本不支持读取此原事件。', 'This version cannot read these original events.')}</p>}
    {failed && <Alert type="warning" title={failed === 'not_granted'
      ? text('当前没有原事件读取权限。', 'Original events are not accessible.')
      : text('原任务事件暂无法读取，请重试。', 'Original events could not be read. Try again.')} />}
    {page && (page.events.length ? <ol className="agent-original-record">{page.events.map(event => <li key={event.cursor}>
      <strong>{eventTitle(event.type)}</strong>
      <p className="muted"><time dateTime={event.occurredAt}>{new Date(event.occurredAt).toLocaleString(locale)}</time>
        {' · '}{text('任务修订', 'Task revision')} {event.taskRevision}</p><p>{eventDetail(event)}</p>
    </li>)}</ol> : <p role="status">{text('本页未读到原事件。', 'No original events were read on this page.')}</p>)}
  </section>;
}

function OriginalTaskAccounting({ taskId, selectionSignal, current, onAccessDenied }: {
  taskId: string; selectionSignal: AbortSignal; current: () => boolean; onAccessDenied(): void;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), { locale } = useAiManagementLocale();
  const text = (zh: string, en: string) => locale === 'en-US' ? en : zh;
  const [observation, setObservation] = useState<{ status: 'limit' | 'unconfirmed' | 'pending' | 'verified'; observedAt: string }>();
  const [issue, setIssue] = useState<'not_granted' | 'unavailable'>();
  const flight = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => { const old = flight.current; flight.current = null; old?.abort(); }, []);
  const read = async () => {
    if (flight.current || selectionSignal.aborted || !current()) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); flight.current = controller;
    const signal = AbortSignal.any([controller.signal, selectionSignal, session.currentSessionSignal()]);
    const live = () => flight.current === controller && !signal.aborted && current();
    setObservation(undefined); setIssue(undefined);
    try {
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      // The ledger rechecks the owner, scope and original read_step_terminal
      // policy. A separate denial must not invalidate the visible receipt.
      const value = validateTaskUsageSummary(await aiTaskCenterApi.usageSummary(taskId, signal), taskId);
      if (!live()) throw Error('AI_SCOPE_CHANGED');
      setObservation({ observedAt: value.observedAt, status: value.state === 'limit_exceeded' ? 'limit'
        : !value.invocationCount ? 'unconfirmed' : value.accountingComplete ? 'verified' : 'pending' });
    } catch (error) {
      if (live()) {
        if (conversationReadAccessDenied(error, false)) onAccessDenied();
        setIssue(originalSourceFailure('snapshot', error) === 'not_granted' ? 'not_granted' : 'unavailable');
      }
      throw error;
    } finally { if (flight.current === controller) flight.current = null; }
  };
  const label = text('原任务用量账', 'Original task usage');
  if (selectionSignal.aborted) return null;
  const visible = current();
  return <section aria-label={label}>
    <ActionButton intent="review" label={text('核对原用量账', 'Check original usage')} onAction={read} />
    {visible && issue && <Alert type="warning" title={issue === 'not_granted'
      ? text('当前无权读取原用量账。', 'You do not have access to the original usage records.')
      : text('原用量账暂无法核对，可重试。', 'Original usage is temporarily unavailable. Try again.')} />}
    {visible && observation && <p role="status">{label} · {observation.status === 'pending'
      ? text('仍有未核项', 'Accounting still pending') : observation.status === 'verified'
        ? text('已核对登记调用的账目', 'Recorded invocations reconciled') : observation.status === 'limit'
          ? text('超出读取范围，尚未核全', 'Read limit exceeded; accounting not verified')
          : text('未核到登记调用，不能确认用量或费用', 'No registered invocations verified; usage and cost remain unconfirmed')}
      {' · '}{new Date(observation.observedAt).toLocaleString(locale)}</p>}
  </section>;
}

const receiptStepKey = (step: AiTaskBusinessLocatorPageDraft['steps'][number]) =>
  JSON.stringify([step.runId, step.stepId, step.sequence, step.revision, step.status]);
function retainedReceiptSteps(before: AiTaskBusinessLocatorPageDraft, after: AiTaskBusinessLocatorPageDraft) {
  if (before.taskId !== after.taskId || before.taskRevision !== after.taskRevision) throw Error('AI_REVISION_CONFLICT');
  const keys = new Set(after.steps.map(receiptStepKey));
  const steps = before.steps.filter(step => keys.has(receiptStepKey(step)));
  return { steps, incomplete: before.incomplete || after.incomplete
    || steps.length !== before.steps.length || steps.length !== after.steps.length };
}

/** 收据先按当前权限定位原确认步骤，再读各自原业务结果。 */
function OriginalTaskReceipts({ taskId, identity, selectionSignal, current, onAccessDenied, onSelect, receiptReturnState }: {
  taskId: string; identity: string; selectionSignal: AbortSignal; current(): boolean; onAccessDenied(): void;
  onSelect(reference: OriginalTaskReceiptReference): void;
  receiptReturnState(reference: OriginalTaskReceiptReference): Record<string, unknown> | undefined;
}) {
  const { session, aiTaskCenterApi } = useRentalAssistantContext(), { t, locale } = useAiManagementLocale();
  const [result, setResult] = useState<{ steps: TaskHumanStep[]; observations: Record<string, AiTaskBusinessObservationDraft>;
    unavailable: boolean; withheld: boolean } | null>(null);
  const [failed, setFailed] = useState(false), [reading, setReading] = useState(false);
  const request = useRef<AbortController | null>(null);
  const receiptKeysCurrent = useRef<typeof result>(null);
  const live = useRef(current); live.current = current;
  useLayoutEffect(() => () => {
    const old = request.current; request.current = null; receiptKeysCurrent.current = null; old?.abort();
  }, []);
  const readReceipts = async () => {
    const startedIn = live.current;
    if (!startedIn() || request.current) throw Error('AI_SCOPE_CHANGED');
    const controller = new AbortController(); request.current = controller;
    const signal = AbortSignal.any([controller.signal, session.currentSessionSignal(), selectionSignal]);
    const isCurrent = () => request.current === controller && !signal.aborted && startedIn() && live.current();
    const check = () => { if (!isCurrent()) throw Error('AI_SCOPE_CHANGED'); };
    receiptKeysCurrent.current = null; setResult(null); setFailed(false); setReading(true);
    try {
      check();
      const before = await aiTaskCenterApi.businessLocators(taskId, signal);
      check();
      const steps = before.steps.map(step => ({ ...step, taskId }));
      const observations: Record<string, AiTaskBusinessObservationDraft> = {};
      let unavailable = false, withheld = false;
      // Locator revisions cannot attest to the current receipt. An original
      // operation can settle while its Task and Step still have the same revision.
      const parallelism = 4;
      for (let offset = 0; offset < steps.length; offset += parallelism) {
        check();
        await Promise.all(steps.slice(offset, offset + parallelism).map(async step => {
          const query = taskHumanStepQuery(taskId, step);
          try {
            const value = await aiTaskCenterApi.business(query, signal);
            check();
            if (!originalBusinessObservation(value, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
            observations[taskHumanStepKey(step)] = value;
          } catch (error) {
            check();
            if (conversationReadAccessDenied(error)) withheld = true;
            else unavailable = true;
          }
        }));
      }
      check();
      const after = await aiTaskCenterApi.businessLocators(taskId, signal);
      check();
      const retained = retainedReceiptSteps(before, after);
      const stableSteps = retained.steps.map(step => ({ ...step, taskId }));
      const stableObservations = Object.fromEntries(stableSteps.flatMap(step => {
        const key = taskHumanStepKey(step), observed = observations[key];
        return observed ? [[key, observed]] : [];
      }));
      const value = { steps: stableSteps, observations: stableObservations,
        unavailable: unavailable || retained.incomplete, withheld };
      receiptKeysCurrent.current = value; setResult(value);
    } catch (error) {
      if (isCurrent()) { setFailed(true); if (conversationReadAccessDenied(error)) onAccessDenied(); }
      throw error;
    } finally {
      if (request.current === controller) { request.current = null; setReading(false); }
    }
  };
  const recheckReceipts = () => {
    // Gate both link callbacks on the displayed round. A single denied read
    // can call both; the first retires the old round before the second runs.
    if (!result || receiptKeysCurrent.current !== result || !live.current() || request.current) return;
    void readReceipts().catch(() => undefined);
  };
  return <section aria-label={t('原业务收据')} aria-busy={reading}>
    <ActionButton label={t('读取原业务收据')} pendingLabel={t('正在核对')} pending={reading} onAction={readReceipts} />
    {reading && <p role="status">{locale === 'en-US' ? 'Checking original business receipts…' : '正在核对原业务收据…'}</p>}
    {failed && <Alert type="warning" title={t('原业务收据读取失败，请重新读取。')} />}
    {result && receiptKeysCurrent.current === result && current() && <>
      {result.unavailable && <Alert type="warning" title={locale === 'en-US'
        ? 'Some original business receipts could not be checked. The list may be limited or temporarily incomplete; an item missing here does not prove that its receipt does not exist.'
        : '部分原业务收据未能核对；列表可能受读取范围或暂时不可用影响。此处未显示不代表原收据不存在。'} />}
      {result.withheld && <Alert type="warning" title={locale === 'en-US'
        ? 'Some original business receipts are not accessible.' : '部分原业务收据当前无权读取。'} />}
      {!result.steps.length && !result.unavailable && <p>{locale === 'en-US'
        ? 'There are no original receipts you can check here.' : '当前没有可核对的原业务收据。'}</p>}
      {result.steps.some(step => result.observations[taskHumanStepKey(step)]) && <div className="panel-toolbar">
        <Select<string> aria-label={locale === 'en-US' ? 'Open one original receipt' : '打开一份原业务收据'}
          placeholder={locale === 'en-US' ? 'Open one original receipt' : '打开一份原业务收据'}
          options={result.steps.flatMap(step => {
            const observed = result.observations[taskHumanStepKey(step)];
            return observed && originalBusinessObservation(observed, taskHumanStepQuery(taskId, step))
              ? [{ value: JSON.stringify([step.runId, step.stepId]), label: `${step.runId} / ${step.sequence} / ${step.stepId}` }] : [];
          })} onChange={value => {
            if (!live.current() || receiptKeysCurrent.current !== result || request.current) return;
            const step = result.steps.find(step => value === JSON.stringify([step.runId, step.stepId]));
            const observed = step && result.observations[taskHumanStepKey(step)];
            if (step && observed && originalBusinessObservation(observed, taskHumanStepQuery(taskId, step)))
              onSelect(originalTaskBusinessReceiptReference(observed));
          }} />
      </div>}
      <TaskActionResults {...result} identity={identity} current={() => current() && receiptKeysCurrent.current === result}
        onAccessDenied={recheckReceipts} onReceiptUnavailable={recheckReceipts}
        orderReturn={step => ({ taskId, presentation: orderId => {
          const observed = result.observations[taskHumanStepKey(step)];
          if (current() && receiptKeysCurrent.current === result && observed?.kind === 'order' && observed.status === 'committed'
            && observed.order.id === orderId && originalBusinessObservation(observed, step))
            return receiptReturnState(originalTaskBusinessReceiptReference(observed));
        } })}
        settingsReturn={(step, receipt) => {
          const observed = result.observations[taskHumanStepKey(step)];
          if (current() && receiptKeysCurrent.current === result && observed?.kind === 'settings' && observed.status === 'committed'
            && originalBusinessObservation(observed, step) && displaySame(observed.receipt, receipt)) {
            return receiptReturnState({ runId: step.runId, stepId: step.stepId, resultRevision: receipt.resultRevision });
          }
        }} />
    </>}
  </section>;
}
