import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
import type { AiConversationsApi } from "../api/aiConversations";
import type { PlatformAgentChatProps } from '@rental-os/platform-admin/application';
import type { RentalAssistantSession } from "../host";
import { useRentalAssistant } from "../host";
/** Native console host. Local branches never grant execution or business approval. */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { fromMessages, visibleMessages, appendNode, updateNode, ROOT, type ChatConversation, type ChatRespond, type ChatModel, type AiChatMessage } from './archive/ai-chat/chat-state';
import type { AgentRunState } from './archive/agent-run/agent-run-state';

import { useLocation } from "../host";




import { OPERATOR_CAPABILITIES, type OperatorArtifact, type OperatorCapability } from './capabilities';
import type { CoreAiConversationPreset } from '@rental-os/core-contracts/ai';
import { NativeOperatorSession, canShowNativeLiveText, nativeResultText as renderNativeResult, nativeResultModel as renderNativeModel, nativeAgentRun,
  OriginalConversationLocationMismatch, type NativeAdmissionReference, type NativeFrame, type NativeLiveText, type NativeScene, type NativeSend } from './native-session';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import type { LiveVisibleObservationSession, VisibleSourceReference } from "@rental-os/rental-legacy-ai-admin/source/ai-native/visible-observation-session";
import { AI_QUOTE_GOAL_DRAFT_VERSION, AI_QUOTE_DELIVERABLES, validateAiQuoteGoalInputDraft,
  type AiQuoteDeliverableDraft, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { aiGatewayModelSelectionKey } from '@rental-os/platform-contracts/ai-gateway';
import { isAiConversationFileDownloadObservation, type AiConversationFileDownloadObservationDraft } from '@rental-os/platform-contracts/ai-original-result';
import { isTransientRefreshError } from '@rental-os/platform-admin/runtime';
import { useConversationModels } from './conversation-models';
import { RENTAL_STANDARD_AI_SCENES, type RentalStandardAiPresetId } from '@rental-os/rental-core/ai';
import { useNativeTaskObservation } from './task-observation';
import { conversationReadAccessDenied } from '../ai-native/conversation-read-errors';
import { addDraftAttachments, canUploadDraftAttachment, draftAttachmentNeedsReconciliation, operateDraftAttachment, readDraftAttachments, writeDraftAttachments,
  type DraftAttachment, type DraftAttachmentAction, type DraftAttachments } from '../ai-native/conversation-draft-attachments';
import { emptyTaskGuiControlView, TaskGuiControlSession } from '../ai-native/task-gui-control-session';
import { taskCenterSnapshotKey, taskCenterSnapshotTerminal } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
export type OperatorView = 'chat' | 'plugins' | 'automations' | 'home' | 'tasks' | 'attention' | 'recent';
interface ThreadDetails { capabilityId: string; artifact?: OperatorArtifact; step: number; running: boolean; receipt?: string; run?: AgentRunState; runId?: string; runModel?: ChatModel; revisionRequest?: string; native?: NativeFrame; hasOriginal?: boolean;
  quoteDeliverable?: AiQuoteDeliverableDraft; stoppedReply?: StoppedReply }
export const NATIVE_GATEWAY_MODEL: ChatModel = { id: 'server-route', name: '服务端路由', note: '采用服务端当前受权路由' };
const id = () => crypto.randomUUID();
function consoleOwner(auth: RentalAssistantSession, epoch: number) {
  return JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user,
    auth.tenant?.categoryCode, auth.tenant?.capabilities, epoch]);
}
type DraftHandoff = NonNullable<ReturnType<NonNullable<PlatformAgentChatProps['beginDraftHandoff']>>>;
type TaskDraftLocation = Extract<Parameters<DraftHandoff>[0], { taskId: string }>;
type PendingDraftAdmission = Omit<TaskDraftLocation, 'taskId'> & { chatId: string; turnId: string; requestHash: string; inputRef: string };
type DraftRequest = { chatId: string; apply: DraftHandoff; signal: AbortSignal; createdConversationId?: string; taskObserved: boolean };
type StartingReply = { nodeId: string; admission?: NativeAdmissionReference };
type RunningReply = { chatId: string; nodeId?: string; admission?: NativeAdmissionReference };
type StoppedReply = Pick<RunningReply, 'nodeId' | 'admission'> & { original: 'observed' | 'absent' | 'unavailable' };
type OriginalRead = { location: string | null; routeKey: string };
type ReplyReception = OriginalRead & { chatId: string; frame: NativeFrame; nodeId?: string };
type DraftFileAction = DraftAttachmentAction | 'download';
type ContextDraft = NonNullable<PlatformAgentChatProps['contextDraft']>;
type OrderQuestion = NonNullable<NativeSend['question']> | '';
type GoalFields = { orderId: string; orderQuestion: OrderQuestion; openingSections: string[]; quoteDeliverable?: AiQuoteDeliverableDraft };
type SendBlocker = { reason: 'unavailable' | 'request' | 'submission' | 'files' | 'model' | 'conversation' | 'task' | 'control'
  | 'quote_goal' | 'deliverable' | 'original' | 'locator' | 'order' | 'question' | 'sections' | 'empty'; message: string };
const questions = ['status', 'fees', 'payments', 'next_steps'] as const;
const noGuiControlSubscription = () => () => undefined;
const noGuiControlSnapshot = () => emptyTaskGuiControlView;

function originalReplyKey(chatId: string, frame: NativeFrame | null | undefined) {
  if (!frame?.turn) return;
  return JSON.stringify([chatId, frame.conversationId, frame.turn.admissionKey, frame.turn.turnId]);
}

function workbenchLocation(binding: OperatorWorkbenchBinding | undefined) {
  return binding ? JSON.stringify([binding.conversationId, binding.admissionKey, binding.taskId]) : null;
}

// 随页对话绑定外壳核实过的这次访问。其余入口仍按原路由判断。
function matchesOperatorEntry(binding: OperatorWorkbenchBinding | undefined, route: { pathname: string; routeKey: string }, operatorPath: string) {
  if (!binding) return route.pathname === operatorPath;
  return binding.businessPageKey === undefined ? route.pathname === '/agent'
    : !!route.routeKey && route.routeKey === binding.businessPageKey;
}

function frameMatchesWorkbench(frame: NativeFrame, binding: OperatorWorkbenchBinding | undefined) {
  return (!binding?.conversationId || frame.conversationId === binding.conversationId)
    && (!binding?.admissionKey || frame.turn?.admissionKey === binding.admissionKey)
    && (!binding?.taskId || frame.turn?.task?.taskId === binding.taskId);
}

function readableOriginalReply(frame: NativeFrame) {
  const result = frame.result;
  return frame.phase === 'result' && result?.status === 'observed' && result.result.status === 'available'
    && Boolean(result.result.text?.value.trim());
}

function originalReplyUncertain(error: unknown) {
  const failure = error as { code?: unknown; message?: unknown; response?: { data?: { code?: unknown } } } | null;
  return !conversationReadAccessDenied(error, false) && (isTransientRefreshError(error)
    || [failure?.code, failure?.message, failure?.response?.data?.code].includes('AI_RESULT_UNKNOWN'));
}

function sameOriginalTask(frame: NativeFrame, expected: NativeFrame | undefined) {
  const turn = frame.turn, source = expected?.turn;
  if (!expected || !turn?.task || !source?.task) return false;
  return frame.conversationId === expected.conversationId
    && turn.admissionKey === source.admissionKey && turn.turnId === source.turnId && turn.requestHash === source.requestHash
    && turn.original.inputRef === source.original.inputRef && turn.material === source.material
    && turn.task.taskId === source.task.taskId && turn.task.runId === source.task.runId;
}

/** The submission link belongs to the current in-memory Core draft. */
function submissionChatId(value: ReturnType<ContextDraft['read']>, scene: NativeScene | undefined) {
  return value?.scene === scene && typeof value?.originalSubmissionChatId === 'string' ? value.originalSubmissionChatId : undefined;
}

/** The shared shell stores the opaque snapshot. Only Rental interprets it. */
function rentalGoalFields(value: ReturnType<ContextDraft['read']>, scene: NativeScene | undefined): GoalFields {
  const draft = value?.scene === scene ? value : undefined;
  return {
    orderId: scene === 'order_explanation' && typeof draft?.orderId === 'string' ? draft.orderId : '',
    orderQuestion: scene === 'order_explanation' ? questions.find(question => question === draft?.orderQuestion) ?? '' : '',
    openingSections: scene === 'opening_diagnosis' && Array.isArray(draft?.openingSections)
      ? draft.openingSections.filter((section): section is string => typeof section === 'string') : [],
    quoteDeliverable: scene === 'quote_clarification' ? AI_QUOTE_DELIVERABLES.find(deliverable => deliverable === draft?.quoteDeliverable) : undefined,
  };
}
/** Shared primary workbench consumes the same original console state. The
 * current callback comes from the host's member catalogue, never a URL flag. */
export interface OperatorWorkbenchBinding {
  capability: OperatorCapability;
  preset: CoreAiConversationPreset;
  businessPageKey?: string;
  conversationId?: string;
  admissionKey?: string; taskId?: string;
  current(): boolean;
  onConversationChange?(id?: string, origin?: 'created'): void;
  beginDraftHandoff?: PlatformAgentChatProps['beginDraftHandoff'];
  contextDraft?: ContextDraft;
}
function useOperatorState(workbench?: OperatorWorkbenchBinding) {
  const { APP_ROUTES, aiConversationsApi, aiConversationDraftFilesApi, aiTaskCenterApi, aiTaskGuiControlApi, canAccessRoute, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const auth = useAuthStore(), location = useLocation();
  const workbenchRef = useRef(workbench); workbenchRef.current = workbench;
  const selectedLocation = workbenchLocation(workbench);
  const notifiedConversation = useRef<string | undefined>(workbench?.conversationId);
  const draftRequest = useRef<DraftRequest | null>(null), pendingDraft = useRef<PendingDraftAdmission | null>(null);
  const adoptedTask = useRef<{ chatId: string; location: TaskDraftLocation } | null>(null);
  const language = useAiManagementLocale(), languageRef = useRef(language);
  languageRef.current = language;
  const nativeResultText = (frame: NativeFrame) => renderNativeResult(frame, (chinese, english) =>
    languageRef.current.locale === 'en-US' ? english : languageRef.current.t(chinese));
  const nativeResultModel = (frame: NativeFrame) => renderNativeModel(frame, (chinese, english) =>
    languageRef.current.locale === 'en-US' ? english : languageRef.current.t(chinese));
  const taskReadLabel = (chinese: string, english: string) => languageRef.current.locale === 'en-US' ? english : languageRef.current.t(chinese);
  const identity = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id]);
  const owner = consoleOwner(auth, currentSessionEpoch());
  const permitted = workbench ? workbench.current() ? [workbench.capability] : [] : OPERATOR_CAPABILITIES.filter(capability => {
    const route = Object.values(APP_ROUTES).find(entry => entry.path === capability.route);
    return route && canAccessRoute(route, auth.hasPermission, auth.hasCapability, auth.tenant?.categoryCode, !!auth.user?.isSaasAdmin, auth.hasTenantMembershipPermission);
  });
  const [disabled, setDisabled] = useState<string[]>([]), [notice, setNotice] = useState('');
  const available = permitted.filter(item => !disabled.includes(item.id));
  const first = workbench?.capability ?? permitted.find(item => item.id === 'booking') ?? permitted[0] ?? OPERATOR_CAPABILITIES.find(item => item.id === 'booking')!;
  const [chats, setChats] = useState<ChatConversation[]>(() => [fromMessages(id(), '新对话', [], '今天')]);
  const [activeId, setActiveId] = useState(chats[0].id);
  const [details, setDetails] = useState<Record<string, ThreadDetails>>(() => ({ [chats[0].id]: { capabilityId: first.id, running: false, step: 0 } }));
  const [view, setView] = useState<OperatorView>(workbench ? 'chat' : 'home');
  const [queuedPrompt, setQueuedPrompt] = useState<{ id: string; text: string; chatId: string } | null>(null);
  const [localOrderId, setLocalOrderId] = useState('');
  const [localOpeningSections, setLocalOpeningSections] = useState<string[]>([]);
  const [historyPage, setHistoryPage] = useState<{ scene: NativeScene; status: 'active' | 'archived'; next: string | null } | null>(null);
  const historyRequest = useRef(0);
  const [localQuestion, setLocalQuestion] = useState<OrderQuestion>('');
  const request = useRef<AbortController | null>(null), generation = useRef(0), alive = useRef(true), objectUrls = useRef<string[]>([]);
  const [preview, setPreview] = useState<(NativeLiveText & { chatId: string; owner: AbortController }) | null>(null);
  const [draftFileWork, setDraftFileWork] = useState<(OriginalRead & {
    uploadKey: string; action: DraftFileAction; controller: AbortController;
  }) | null>(null);
  const originalRead = useRef<OriginalRead | null>(null), [readingOriginal, setReadingOriginal] = useState(false);
  const [unavailableLocation, setUnavailableLocation] = useState<OriginalRead | null>(null);
  const replies = useRef(new Map<string, string>()), startingReply = useRef(new Map<string, StartingReply>());
  // Browser waiting can end while the original submission still needs verification.
  const runningReply = useRef<RunningReply | null>(null);
  const replyReception = useRef<ReplyReception | null>(null);
  const [receivingReply, setReceivingReply] = useState<ReplyReception | null>(null);
  const lastConversation = useRef(new Map<string, string>([[first.id, chats[0].id]]));
  const threads = chats.map(chat => ({ ...chat, messages: visibleMessages(chat), ...(details[chat.id] ?? { capabilityId: first.id, running: false, step: 0 }) }));
  // Retiring an upload adapter must also retire outstanding picker and signed-link callbacks.
  const draftFileLocation = useMemo(() => ({ activeId, routeKey: location.key, selection: selectedLocation }),
    [activeId, location.key, selectedLocation, owner, aiConversationDraftFilesApi]);
  const refs = useRef({ threads, activeId, owner, view, pathname: location.pathname, routeKey: location.key, draftFileLocation });
  refs.current = { threads, activeId, owner, view, pathname: location.pathname, routeKey: location.key, draftFileLocation };
  const active = threads.find(thread => thread.id === activeId) ?? threads[0];
  const capability = workbench?.capability ?? OPERATOR_CAPABILITIES.find(item => item.id === active.capabilityId) ?? first;
  const scene = capability.nativeScene, enabled = !!scene && available.some(item => item.id === capability.id);
  const sharedDraft = workbench?.contextDraft;
  const draftFiles = readDraftAttachments(sharedDraft?.read(), scene);
  const savedOrderSearch = sharedDraft?.presentation?.read()?.orderSearch;
  const orderSearchDraft = scene === 'order_explanation' && sharedDraft?.presentation ? {
    identity: JSON.stringify([owner, activeId, selectedLocation, location.key]),
    value: typeof savedOrderSearch === 'string' && savedOrderSearch.length <= 191 ? savedOrderSearch : '',
    onChange: (value: string) => {
      if (value.length > 191 || !current() || refs.current.activeId !== activeId || active.running
        || workbenchLocation(workbenchRef.current) !== selectedLocation) return;
      sharedDraft.presentation?.update(previous => {
        if (previous?.orderSearch === value) return previous;
        if (value) return { ...previous, orderSearch: value };
        const { orderSearch: _removed, ...rest } = previous ?? {};
        return Object.keys(rest).length ? rest : undefined;
      });
    },
  } : undefined;
  const localGoalFields = { orderId: localOrderId, orderQuestion: localQuestion, openingSections: localOpeningSections, quoteDeliverable: active.quoteDeliverable };
  const goalFields = sharedDraft ? rentalGoalFields(sharedDraft.read(), scene) : localGoalFields;
  const { orderId, orderQuestion, openingSections, quoteDeliverable } = goalFields;
  const visible = matchesOperatorEntry(workbench, refs.current, APP_ROUTES.aiOperator.path) && (view === 'chat' || view === 'home');
  const entryAllowed = workbench ? workbench.current() : canAccessRoute(APP_ROUTES.aiOperator);
  const capabilityAllowed = permitted.some(item => item.id === capability.id);
  const current = () => {
    const now = useAuthStore.getState();
    const selected = refs.current.threads.find(thread => thread.id === refs.current.activeId);
    const selectedPath = OPERATOR_CAPABILITIES.find(item => item.id === selected?.capabilityId)?.route;
    const selectedRoute = Object.values(APP_ROUTES).find(route => route.path === selectedPath);
    const standard = workbenchRef.current;
    const routeAllowed = matchesOperatorEntry(standard, refs.current, APP_ROUTES.aiOperator.path) && (standard ? standard.current()
      : canAccessRoute(APP_ROUTES.aiOperator) && !!selectedRoute && canAccessRoute(selectedRoute));
    return alive.current && !document.hidden && (refs.current.view === 'chat' || refs.current.view === 'home') && routeAllowed
      && !!now.token && now.sessionVerified && !!now.user && !now.user.isSaasAdmin && !!now.tenant?.tenantId && !!now.currentWorkspaceId
      && owner === consoleOwner(now, currentSessionEpoch());
  };
  const updateGoalFields = (patch: Partial<GoalFields>) => {
    if (!scene || !current() || refs.current.activeId !== activeId) return;
    sharedDraft?.update(value => {
      const next = { ...rentalGoalFields(value, scene), ...patch }, originalSubmissionChatId = submissionChatId(value, scene);
      const draftAttachments = readDraftAttachments(value, scene);
      if (!next.orderId && !next.orderQuestion && !next.openingSections.length && !next.quoteDeliverable && !originalSubmissionChatId
        && !draftAttachments?.items.length) return undefined;
      return { scene, ...next, ...(originalSubmissionChatId ? { originalSubmissionChatId } : {}), ...(draftAttachments ? { draftAttachments } : {}) };
    });
  };
  const setOrderId = (value: string) => sharedDraft ? updateGoalFields({ orderId: value }) : setLocalOrderId(value);
  const setOrderQuestion = (value: OrderQuestion) => sharedDraft ? updateGoalFields({ orderQuestion: value }) : setLocalQuestion(value);
  const setOpeningSections = (value: string[]) => sharedDraft ? updateGoalFields({ openingSections: [...value] }) : setLocalOpeningSections(value);
  const resetLocalGoal = () => { setLocalOrderId(''); setLocalQuestion(''); setLocalOpeningSections([]); };
  function trackDraft(chatId: string, signal: AbortSignal) {
    if (signal.aborted || draftRequest.current && !draftRequest.current.signal.aborted) return;
    const apply = workbenchRef.current?.beginDraftHandoff?.();
    if (!apply) return;
    const tracked: DraftRequest = { chatId, signal, apply, taskObserved: false };
    draftRequest.current = tracked;
    return tracked;
  }
  function finishDraft(tracked: DraftRequest | undefined, selected: boolean) {
    if (!tracked || draftRequest.current !== tracked) return;
    draftRequest.current = null;
    const conversationId = tracked.createdConversationId;
    // The confirmed conversation still owns its draft while the Task outcome is unresolved.
    if (!tracked.taskObserved && conversationId && selected && tracked.apply({ conversationId }))
      notifiedConversation.current = conversationId;
  }
  function adoptTaskDraft(chatId: string, frame: NativeFrame, apply: DraftHandoff) {
    const pending = pendingDraft.current, turn = frame.turn;
    if (!pending || pending.chatId !== chatId || !turn?.task || refs.current.activeId !== chatId || !current()
      || frame.conversationId !== pending.conversationId || turn.admissionKey !== pending.admissionKey
      || turn.turnId !== pending.turnId || turn.requestHash !== pending.requestHash || turn.original.inputRef !== pending.inputRef) return;
    const location = { conversationId: frame.conversationId, admissionKey: turn.admissionKey, taskId: turn.task.taskId };
    pendingDraft.current = null;
    applyTaskDraft(chatId, location, apply);
  }
  function applyTaskDraft(chatId: string, location: TaskDraftLocation, apply: DraftHandoff) {
    if (!apply(location)) return false;
    adoptedTask.current = { chatId, location };
    notifiedConversation.current = location.conversationId;
    return true;
  }
  function applyRecoveredTaskDraft(chatId: string, frame: NativeFrame, apply: DraftHandoff) {
    return native.recoverTaskDraft(chatId, frame, location => {
      if (!applyTaskDraft(chatId, location, apply)) return false;
      const pending = pendingDraft.current;
      if (pending?.chatId === chatId && pending.conversationId === location.conversationId
        && pending.admissionKey === location.admissionKey) pendingDraft.current = null;
      return true;
    });
  }
  const native = useMemo(() => {
    let storage: Storage | undefined; try { storage = window.sessionStorage; } catch { /* missing locator storage fails closed */ }
    return new NativeOperatorSession({ api: aiConversationsApi, tasks: aiTaskCenterApi, storage, identity, current,
      capabilityPreset: workbench?.preset, changed: (chatId, frame, origin) => {
      if (current()) {
        const read = originalRead.current, activeWorkbench = workbenchRef.current;
        const closedRound = origin === 'closedRound';
        if (closedRound) {
          if (refs.current.activeId !== chatId || !frameMatchesWorkbench(frame, activeWorkbench)) return;
          // A verified close supersedes a concurrent read of the old head.
          if (read) cancel();
        } else if (read && (read.routeKey !== refs.current.routeKey || read.location !== workbenchLocation(activeWorkbench) || !frameMatchesWorkbench(frame, activeWorkbench))) return;
        const started = startingReply.current.get(chatId), key = originalReplyKey(chatId, frame);
        // History and recovery can publish another turn of this conversation.
        // Only this reply's dispatched Admission can replace its placeholder.
        if (key && started?.admission?.conversationId === frame.conversationId && started.admission.admissionKey === frame.turn?.admissionKey) {
          replies.current.set(key, started.nodeId);
          startingReply.current.delete(chatId);
        }
        setDetails(previous => ({ ...previous, [chatId]: { ...previous[chatId], hasOriginal: true, native: frame, runId: frame.turn?.task?.runId, ...(frame.snapshot ? { run: nativeAgentRun(frame.snapshot) } : {}) } }));
        const tracked = draftRequest.current;
        if (!closedRound && tracked?.chatId === chatId) {
          if (tracked.signal.aborted || refs.current.activeId !== chatId) return;
          if (origin === 'created') tracked.createdConversationId = frame.conversationId;
          if (origin === 'admitted' && frame.turn) {
            const { admissionKey, turnId, requestHash, original } = frame.turn;
            pendingDraft.current = { chatId, conversationId: frame.conversationId, admissionKey, turnId, requestHash, inputRef: original.inputRef };
          }
          if (origin === 'taskCreated') {
            tracked.taskObserved = true;
            adoptTaskDraft(chatId, frame, tracked.apply);
            notifiedConversation.current = frame.conversationId;
          }
          return;
        }
        if (read && !closedRound) return;
        if (frame.readyForNext && pendingDraft.current?.chatId === chatId && pendingDraft.current.conversationId === frame.conversationId)
          pendingDraft.current = null;
        const leavingTask = frame.readyForNext && !frame.requestedAdmissionKey
          && (activeWorkbench?.admissionKey || adoptedTask.current?.chatId === chatId);
        if (activeWorkbench && (leavingTask || notifiedConversation.current !== frame.conversationId)) {
          if (leavingTask && activeWorkbench.admissionKey && activeWorkbench.beginDraftHandoff) {
            const turn = frame.turn;
            if (refs.current.activeId !== chatId || activeWorkbench.conversationId !== frame.conversationId
              || !turn?.task || turn.admissionKey !== activeWorkbench.admissionKey
              || activeWorkbench.taskId && activeWorkbench.taskId !== turn.task.taskId) return;
            if (!activeWorkbench.beginDraftHandoff()?.({ conversationId: frame.conversationId,
              closedTask: { admissionKey: turn.admissionKey, taskId: turn.task.taskId } })) {
              // The destination may already own independent input. Keeping
              // the source partition leaves both drafts available by location.
              activeWorkbench.onConversationChange?.(frame.conversationId);
            }
            adoptedTask.current = null;
            notifiedConversation.current = frame.conversationId;
            return;
          }
          notifiedConversation.current = frame.conversationId;
          if (leavingTask) adoptedTask.current = null;
          if (leavingTask || activeWorkbench.conversationId !== frame.conversationId)
            activeWorkbench.onConversationChange?.(frame.conversationId, origin === 'created' ? origin : undefined);
        }
      }
    } });
  }, [owner]);
  function matchesWorkbenchLocation(conversationId: string, admissionKey?: string, taskId?: string) {
    const frame = native.frame(activeId);
    if (!frame || frame.conversationId !== conversationId) return false;
    if (frame.requestedAdmissionKey === admissionKey && (!taskId || frame.turn?.task?.taskId === taskId)) return true;
    // An acknowledged send already owns this live frame. The route can adopt its exact Task without reopening it.
    const adopted = adoptedTask.current;
    return Boolean(admissionKey && taskId && adopted?.chatId === activeId && !frame.readyForNext
      && adopted.location.conversationId === conversationId && adopted.location.admissionKey === admissionKey && adopted.location.taskId === taskId
      && frame.turn?.admissionKey === admissionKey && frame.turn.task?.taskId === taskId);
  }
  const taskFrame = active.native;
  const taskOwner = taskFrame?.turn?.task && !taskFrame.taskRead && frameMatchesWorkbench(taskFrame, workbench)
    ? JSON.stringify([owner, activeId, taskFrame.conversationId, taskFrame.turn.admissionKey, taskFrame.turn.task.taskId]) : null;
  const currentTaskFrame = () => {
    const frame = native.frame(activeId);
    return frame && !frame.taskRead && sameOriginalTask(frame, taskFrame) ? frame : null;
  };
  const guiTaskId = taskOwner ? taskFrame?.turn?.task?.taskId : undefined;
  const guiControlSignal = currentSessionSignal();
  const taskGuiControl = useMemo(() => {
    if (!aiTaskGuiControlApi || !guiTaskId) return;
    return new TaskGuiControlSession(guiTaskId, aiTaskGuiControlApi, guiControlSignal,
      () => current() && !originalRead.current && refs.current.activeId === activeId && refs.current.routeKey === location.key
        && workbenchLocation(workbenchRef.current) === selectedLocation && currentTaskFrame()?.snapshot?.taskId === guiTaskId,
      `ai-task-gui-control:${JSON.stringify([identity, guiTaskId])}`);
  }, [aiTaskGuiControlApi, guiTaskId, taskOwner, guiControlSignal, identity, location.key, selectedLocation]);
  const taskGuiControlView = useSyncExternalStore(taskGuiControl?.subscribe ?? noGuiControlSubscription,
    taskGuiControl?.snapshot ?? noGuiControlSnapshot, noGuiControlSnapshot);
  useLayoutEffect(() => {
    if (!taskGuiControl) return;
    const suspend = () => taskGuiControl.suspend();
    const visibility = () => { if (document.hidden) suspend(); else taskGuiControl.observe(); };
    taskGuiControl.activate();
    guiControlSignal.addEventListener('abort', suspend);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      taskGuiControl.dispose(); guiControlSignal.removeEventListener('abort', suspend);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [taskGuiControl, guiControlSignal]);
  useLayoutEffect(() => {
    if (!taskGuiControl) return;
    if (readingOriginal) { taskGuiControl.suspend(); return; }
    const frame = requestAnimationFrame(() => taskGuiControl.observe());
    return () => cancelAnimationFrame(frame);
  }, [taskGuiControl, readingOriginal]);
  const permitsTaskGuiDispatch = () => !aiTaskGuiControlApi || !native.frame(activeId)?.turn?.task || taskGuiControl?.permitsNewDispatch() === true;
  const clearReplyMaterial = (chatId: string, frame: NativeFrame | undefined, message: string, preserveActiveReply = false) => {
    const key = originalReplyKey(chatId, frame);
    const nodeId = key ? replies.current.get(key) : startingReply.current.get(chatId)?.nodeId;
    if (!nodeId) return;
    const running = preserveActiveReply && refs.current.threads.some(thread => thread.id === chatId && thread.running);
    setChats(previous => previous.map(chat => {
      if (chat.id !== chatId) return chat;
      const node = chat.nodes.find(item => item.id === nodeId && item.role === 'assistant');
      if (!node || running && (node.status === 'thinking' || node.status === 'streaming')) return chat;
      return updateNode(chat, nodeId, { content: '', reasoning: undefined, thoughtFor: undefined,
        sources: [], tools: [], model: undefined, notice: message, error: undefined, status: 'pending' });
    }));
  };
  const receptionCurrent = (reception: ReplyReception) => replyReception.current === reception && current()
    && refs.current.activeId === reception.chatId && refs.current.routeKey === reception.routeKey
    && workbenchLocation(workbenchRef.current) === reception.location && !request.current
    && !!native.frame(reception.chatId) && sameOriginalTask(native.frame(reception.chatId)!, reception.frame)
    && frameMatchesWorkbench(native.frame(reception.chatId)!, workbenchRef.current);
  const taskObservation = useNativeTaskObservation({ owner: taskOwner, snapshot: taskFrame?.snapshot,
    suspended: readingOriginal || !!active.stoppedReply,
    current: () => current() && !originalRead.current && !!currentTaskFrame()
      && workbenchLocation(workbenchRef.current) === selectedLocation,
    signal: currentSessionSignal(), read: async signal => {
      if (!taskFrame?.turn?.task || !current() || refs.current.activeId !== activeId) throw Error('AI_SCOPE_CHANGED');
      const reception = replyReception.current;
      if (reception) {
        if (!receptionCurrent(reception)) throw Error('AI_SCOPE_CHANGED');
        try {
          // Reuse this Task's bounded observation window. Continuing reception
          // only re-reads the original admission/result; it never repeats start.
          const frame = await native.read(activeId, signal, reception.frame.turn!);
          if (signal.aborted || !receptionCurrent(reception) || native.frame(activeId) !== frame
            || !frame.snapshot || frame.taskRead) throw Error('AI_SCOPE_CHANGED');
          if (frame.resultRead === 'unavailable') throw Error('AI_RESULT_UNKNOWN');
          showOriginalReply(activeId, frame);
          taskGuiControl?.observe(signal);
          if (taskCenterSnapshotTerminal(frame.snapshot) || frame.historical || frame.readyForNext) {
            replyReception.current = null; setReceivingReply(null); settleStoppedReply(activeId, frame);
            if (!taskCenterSnapshotTerminal(frame.snapshot)) taskObservation.pause();
          }
          return frame.snapshot;
        } catch (error) {
          // A failed original read may have withdrawn the session frame already.
          // Still remove its displayed copy, but never affect a later reception.
          if (!signal.aborted && replyReception.current === reception && current() && refs.current.activeId === activeId
            && refs.current.routeKey === reception.routeKey && workbenchLocation(workbenchRef.current) === reception.location) {
            if (conversationReadAccessDenied(error, false)) withdraw(taskReadLabel('当前权限或范围已变化，请重新核对原请求。',
              'Access or scope has changed. Read the original request again.'), true);
            else {
              const message = taskReadLabel('原结果暂时无法核实，接收已停止。保留原操作，手动核对后继续。',
                'The original result could not be verified. Reception stopped; check the same operation before continuing.');
              setDetails(previous => ({ ...previous, [activeId]: { ...previous[activeId], native: undefined, run: undefined, hasOriginal: true } }));
              clearReplyMaterial(activeId, reception.frame, message); setNotice(message);
            }
          }
          throw error;
        }
      }
      const result = await aiTaskCenterApi.snapshot(taskFrame.turn.task.taskId, signal);
      if (!current() || refs.current.activeId !== activeId || result.taskId !== taskFrame.turn.task.taskId
        || result.sceneCode !== taskFrame.turn.capabilityCode || result.sceneVersion !== taskFrame.turn.capabilityVersion) throw Error('AI_SCOPE_CHANGED');
      taskGuiControl?.observe(signal);
      return result;
    }, onSnapshot: snapshot => {
      const frame = currentTaskFrame(); if (!frame) return;
      if (frame.snapshot && taskCenterSnapshotKey(frame.snapshot) === taskCenterSnapshotKey(snapshot)) return;
      native.observeTask(activeId, snapshot); clearReplyMaterial(activeId, frame, taskReadLabel('任务已有新进展，请核对当前成果。', 'The task has changed. Check its current results.'), true);
    }, onFailure: error => {
      const frame = currentTaskFrame(); if (!frame) return;
      if (conversationReadAccessDenied(error, false)) withdraw(taskReadLabel('当前权限或范围已变化，请重新核对原请求。', 'Access or scope has changed. Read the original request again.'), true);
      else { native.withholdTask(activeId); clearReplyMaterial(activeId, frame, taskReadLabel('任务状态当前无法核实。', 'The task status could not be verified.'));
        setNotice(taskReadLabel('任务状态当前无法核实，已停止更新；请重新读取原对话。', 'The task status could not be verified. Updating has stopped; read the original conversation again.')); }
    } });
  useEffect(() => {
    if (receivingReply && replyReception.current === receivingReply && !readingOriginal && !active.stoppedReply
      && receptionCurrent(receivingReply)) taskObservation.resume();
    // Arm once after the original read has committed. A paused, failed or
    // exhausted window stays stopped until another explicit user action.
  }, [receivingReply, readingOriginal, taskOwner, active.stoppedReply]);
  const models = useConversationModels({ api: aiConversationsApi, owner, chatId: activeId, scene,
    sceneVersion: workbench?.preset ? RENTAL_STANDARD_AI_SCENES[workbench.preset.presetId as RentalStandardAiPresetId]?.version : undefined, preset: workbench?.preset,
    conversationId: workbench?.conversationId ?? active.native?.conversationId,
    location: selectedLocation, routeKey: location.key, presentation: sharedDraft?.presentation,
    locationVerified: !workbench?.conversationId || matchesWorkbenchLocation(workbench.conversationId, workbench.admissionKey, workbench.taskId),
    busy: active.running, current });
  function finishReply(reply: RunningReply) {
    if (runningReply.current !== reply) return;
    runningReply.current = null;
    const { chatId } = reply;
    if (alive.current) setDetails(previous => {
      const thread = previous[chatId];
      return thread?.running ? { ...previous, [chatId]: { ...thread, running: false } } : previous;
    });
  }
  function cancel() {
    generation.current++; request.current?.abort(); request.current = null; originalRead.current = null;
    if (replyReception.current) {
      replyReception.current = null; taskObservation.pause();
      if (alive.current) setReceivingReply(null);
    }
    if (runningReply.current) finishReply(runningReply.current);
    if (alive.current) { setPreview(null); setDraftFileWork(null); setReadingOriginal(false); }
  }
  function stopReceiving() {
    const reception = replyReception.current;
    const reply = runningReply.current ?? (reception ? { chatId: reception.chatId, nodeId: reception.nodeId,
      admission: reception.frame.turn ? { conversationId: reception.frame.conversationId, admissionKey: reception.frame.turn.admissionKey } : undefined } : null);
    if (!reply || reply.chatId !== refs.current.activeId || !current()) return;
    let original: StoppedReply['original'] = 'unavailable';
    try { original = native.hasOriginal(reply.chatId) ? 'observed' : 'absent'; }
    catch { /* An unreadable locator is not proof that nothing was dispatched. */ }
    const stopped: StoppedReply = { nodeId: reply.nodeId, admission: reply.admission, original };
    cancel(); taskObservation.pause();
    // This marker describes the browser reply only. Keep the original journal,
    // Task and draft untouched so an unknown submission can use its own key.
    setDetails(previous => ({ ...previous, [reply.chatId]: { ...previous[reply.chatId], stoppedReply: stopped } }));
  }
  function settleStoppedReply(chatId: string, frame: NativeFrame) {
    if (!frame.readyForNext && (!frame.snapshot || frame.taskRead || !taskCenterSnapshotTerminal(frame.snapshot))) return;
    setDetails(previous => {
      const thread = previous[chatId], stopped = thread?.stoppedReply;
      if (!stopped || stopped.admission && (stopped.admission.conversationId !== frame.conversationId
        || stopped.admission.admissionKey !== frame.turn?.admissionKey)) return previous;
      return { ...previous, [chatId]: { ...thread, stoppedReply: undefined } };
    });
  }
  const ownsDraftFileLocation = () => refs.current.draftFileLocation === draftFileLocation && current();
  const canEditDraftFiles = () => {
    const binding = workbenchRef.current;
    return Boolean(aiConversationDraftFilesApi && binding?.contextDraft && binding.beginDraftHandoff && scene && enabled
      && ownsDraftFileLocation() && !binding.admissionKey && !binding.taskId && !request.current);
  };
  const canPrepareDraftFiles = () => {
    const frame = native.frame(activeId), conversationId = workbenchRef.current?.conversationId;
    const scope = readDraftAttachments(workbenchRef.current?.contextDraft?.read(), scene)?.scope;
    if (scope && (scope.conversationId !== frame?.conversationId || scope.expectedRevision !== frame.observation?.revision)) return false;
    return canEditDraftFiles() && !(!conversationId && scene && pendingSubmissions(scene).length)
      && (frame ? frame.readyForNext === true && !frame.taskRead && !frame.requestedAdmissionKey
      && (!conversationId || frame.conversationId === conversationId) : !conversationId);
  };
  const canCheckDraftFile = (item: DraftAttachment) => {
    const binding = workbenchRef.current, draft = readDraftAttachments(binding?.contextDraft?.read(), scene);
    return Boolean(canEditDraftFiles() && item.attempt && draft?.scope && draft.items.includes(item)
      && draft.scope.conversationId === (binding?.conversationId ?? native.frame(activeId)?.conversationId));
  };
  const draftClearReason = (): 'unavailable' | 'busy' | 'unknown' | null => {
    if (!sharedDraft || !scene || !enabled || !current() || refs.current.activeId !== activeId
      || workbenchLocation(workbenchRef.current) !== selectedLocation || refs.current.routeKey !== location.key) return 'unavailable';
    if (request.current || active.running || draftRequest.current?.chatId === activeId) return 'busy';
    // A stopped browser request is not a settled submission. Keep its only
    // draft-to-operation link until the existing receipt path has reconciled it.
    try {
      if (pendingDraft.current?.chatId === activeId || native.locatorsSnapshot().some(row => row.chatId === activeId && row.pending)
        || !workbenchRef.current?.conversationId && pendingSubmissions(scene).length) return 'unknown';
    } catch { return 'unknown'; }
    const files = readDraftAttachments(sharedDraft.read(), scene)?.items ?? [];
    if (files.some(draftAttachmentNeedsReconciliation)) return 'unknown';
    return null;
  };
  const clearGoalDraft = () => {
    if (draftClearReason()) throw Error('AI_SCOPE_CHANGED');
    sharedDraft!.discard();
    resetLocalGoal();
  };
  const updateDraftFiles = (change: (value: DraftAttachments) => DraftAttachments) => {
    const context = workbenchRef.current?.contextDraft;
    if (!context || !scene || !ownsDraftFileLocation()) throw Error('AI_SCOPE_CHANGED');
    let updated = false;
    context.update(value => {
      const before = readDraftAttachments(value, scene) ?? { items: [] };
      const after = change(before);
      updated = true;
      return after === before ? value : writeDraftAttachments(value, scene, after);
    });
    if (!updated) throw Error('AI_SCOPE_CHANGED');
  };
  const addDraftFiles = (files: readonly File[]) => {
    if (!canPrepareDraftFiles()) throw Error('AI_SCOPE_CHANGED');
    updateDraftFiles(draft => ({ ...draft, items: addDraftAttachments(draft.items, files, id) }));
  };
  const canRemoveDraftFile = (item: DraftAttachment) => canEditDraftFiles() && !draftAttachmentNeedsReconciliation(item)
    && Boolean(readDraftAttachments(workbenchRef.current?.contextDraft?.read(), scene)?.items.includes(item));
  const removeDraftFile = (item: DraftAttachment) => {
    if (!canRemoveDraftFile(item)) return;
    updateDraftFiles(draft => draft.items.includes(item) && !draftAttachmentNeedsReconciliation(item)
      ? { ...draft, items: draft.items.filter(file => file !== item) } : draft);
  };
  const beginDraftFileWork = (uploadKey: string, action: DraftFileAction) => {
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, currentSessionSignal()]);
    request.current = controller;
    setDraftFileWork({ uploadKey, action, controller, routeKey: draftFileLocation.routeKey, location: draftFileLocation.selection });
    return { signal, selected: () => !signal.aborted && request.current === controller && ownsDraftFileLocation(), finish: () => {
      if (request.current === controller) request.current = null;
      if (alive.current) setDraftFileWork(previous => previous?.controller === controller ? null : previous);
    } };
  };
  useLayoutEffect(() => () => {
    if (draftFileWork && request.current === draftFileWork.controller) draftFileWork.controller.abort();
  }, [draftFileLocation, draftFileWork]);
  const draftDownloadRequest = (item: DraftAttachment) => {
    const binding = workbenchRef.current, frame = native.frame(activeId), head = frame?.observation;
    const draft = readDraftAttachments(binding?.contextDraft?.read(), scene), scope = draft?.scope;
    if (!aiConversationDraftFilesApi?.download || !ownsDraftFileLocation() || !draft || !scope || !draft.items.includes(item)
      || !binding || binding.conversationId !== scope.conversationId || binding.admissionKey || binding.taskId
      || frame?.readyForNext !== true || frame.taskRead || frame.requestedAdmissionKey
      || frame.conversationId !== scope.conversationId || head?.status !== 'active' || head.currentTurn !== null
      || head.revision !== scope.expectedRevision || item.observed !== 'completed' || !item.reference) return;
    return { ...scope, source: 'draft' as const, reference: item.reference };
  };
  const canDownloadDraftFile = (item: DraftAttachment) => Boolean(draftDownloadRequest(item));
  const canOpenDraftFileDownload = (item: DraftAttachment, receipt: AiConversationFileDownloadObservationDraft) => {
    const target = draftDownloadRequest(item);
    return Boolean(target && receipt.fileName === item.fileName && isAiConversationFileDownloadObservation(receipt, target));
  };
  const readDraftFileDownload = async (item: DraftAttachment) => {
    const read = aiConversationDraftFilesApi?.download, target = draftDownloadRequest(item);
    if (!read || !target || !canEditDraftFiles()) throw Error('AI_SCOPE_CHANGED');
    const { signal, selected, finish } = beginDraftFileWork(item.uploadKey, 'download');
    try {
      const receipt = await read(target, signal);
      if (!selected() || !canOpenDraftFileDownload(item, receipt)) throw Error('AI_SCOPE_CHANGED');
      return receipt;
    } catch (error) {
      if (selected() && conversationReadAccessDenied(error, false)) {
        updateDraftFiles(draft => ({ ...draft, items: draft.items.map(file => file === item
          ? { ...file, observed: undefined, reference: undefined } : file) }));
      }
      throw Error(taskReadLabel('无法获取当前附件的下载链接。', 'A download link could not be retrieved for this attachment.'));
    } finally { finish(); }
  };
  const actOnDraftFile = async (uploadKey: string, action: DraftAttachmentAction) => {
    const draftContext = workbenchRef.current?.contextDraft, api = aiConversationDraftFilesApi;
    const originalDraft = readDraftAttachments(draftContext?.read(), scene);
    const item = originalDraft?.items.find(file => file.uploadKey === uploadKey);
    if (!api || !scene || !originalDraft || !item) throw Error('AI_SCOPE_CHANGED');
    const checkOnly = action === 'check';
    const allowed = checkOnly ? canCheckDraftFile(item) : canPrepareDraftFiles()
      && (action === 'upload' ? canUploadDraftAttachment(item) : !!originalDraft.scope);
    if (!allowed) throw Error('AI_SCOPE_CHANGED');
    const { signal, selected, finish } = beginDraftFileWork(uploadKey, action);
    const tracked = checkOnly ? undefined : trackDraft(activeId, signal);
    try {
      // 已推进的会话仍可按原草稿修订查回执。核对不准备新会话，也不迁移输入。
      let scope = originalDraft.scope;
      if (!checkOnly) {
        if (!workbenchRef.current?.conversationId && !tracked) throw Error('AI_SCOPE_CHANGED');
        const original = await native.prepareFileDraft(activeId, scene, signal, () => {
          if (!selected() || !draftContext) throw Error('AI_SCOPE_CHANGED');
          draftContext.update(value => ({ ...value, scene, originalSubmissionChatId: activeId }));
          if (submissionChatId(draftContext.read(), scene) !== activeId) throw Error('AI_SCOPE_CHANGED');
        });
        scope ??= { draftVersion: original.draftVersion, conversationId: original.conversationId,
          admissionKey: id(), expectedRevision: original.revision };
        if (scope.conversationId !== original.conversationId || scope.expectedRevision !== original.revision) throw Error('AI_REVISION_CONFLICT');
      }
      if (!selected() || !scope) throw Error('AI_SCOPE_CHANGED');
      await operateDraftAttachment({ api, action, scope, item, signal, update: (previous, value) => {
        if (!selected()) throw Error('AI_SCOPE_CHANGED');
        updateDraftFiles(draft => {
          if (!draft.items.includes(previous) || draft.scope && draft.scope !== scope) throw Error('AI_SCOPE_CHANGED');
          return { scope, items: draft.items.map(row => row === previous ? value : row) };
        });
      } });
      if (selected()) setNotice('');
    } catch (error) {
      if (selected() && conversationReadAccessDenied(error, false)) {
        updateDraftFiles(draft => ({ ...draft, items: draft.items.map(file => file.uploadKey === uploadKey
          ? { ...file, observed: undefined, reference: undefined } : file) }));
        setNotice(taskReadLabel('当前无法读取此草稿附件。权限恢复后可核对原上传。', 'This draft file cannot be read. Check the original upload after access returns.'));
      }
      throw Error(taskReadLabel('附件状态尚未确认。请核对原上传。', 'The file status is unverified. Check its original upload.'));
    } finally {
      finishDraft(tracked, selected());
      finish();
    }
  };
  function beginOriginalRead(chatId: string) {
    if (!current() || refs.current.activeId !== chatId) throw Error('AI_SCOPE_CHANGED');
    cancel();
    const abort = new AbortController(), read = { location: workbenchLocation(workbenchRef.current), routeKey: refs.current.routeKey };
    request.current = abort; originalRead.current = read; setReadingOriginal(true);
    const selected = () => originalRead.current === read && request.current === abort && !abort.signal.aborted
      && refs.current.activeId === chatId && read.routeKey === refs.current.routeKey && read.location === workbenchLocation(workbenchRef.current) && current();
    const finish = () => {
      if (originalRead.current !== read || request.current !== abort) return;
      request.current = null; originalRead.current = null;
      if (alive.current) setReadingOriginal(false);
    };
    return { abort, read, selected, finish };
  }
  useLayoutEffect(() => {
    const operation = originalRead.current ?? replyReception.current ?? (request.current === draftFileWork?.controller ? draftFileWork : null);
    // Reads and file transfers belong to their original route. The message
    // send has a separate lifetime so it can adopt its own Task receipt.
    if (operation && (operation.location !== selectedLocation || operation.routeKey !== location.key)) cancel();
  }, [selectedLocation, location.key, draftFileWork]);
  function withdraw(message: string, discardDraft = false) {
    adoptedTask.current = null;
    if (discardDraft) { pendingDraft.current = null; sharedDraft?.discard(); }
    replies.current.clear(); startingReply.current.clear();
    cancel(); native.retract(); resetLocalGoal(); setNotice(message);
    setChats(previous => previous.map(chat => fromMessages(chat.id, chat.title, [], chat.group)));
    setDetails(previous => Object.fromEntries(Object.entries(previous).map(([key, value]) => [key,
      { capabilityId: value.capabilityId, hasOriginal: value.hasOriginal || !!value.native, step: 0, running: false }])));
  }
  useEffect(() => {
    alive.current = true;
    const hide = () => { if (document.hidden) withdraw('页面已隐藏，返回后请读取原对话。'); };
    document.addEventListener('visibilitychange', hide);
    return () => { alive.current = false; cancel(); native.retract(); objectUrls.current.forEach(url => URL.revokeObjectURL(url)); document.removeEventListener('visibilitychange', hide); };
  }, [native]);
  const wasVisible = useRef(visible);
  useEffect(() => {
    if (wasVisible.current && !visible) withdraw('返回聊天后，请读取原对话。');
    wasVisible.current = visible;
  }, [visible, native]);
  useEffect(() => {
    if (!entryAllowed || !capabilityAllowed) withdraw('当前权限或来源已变化，请重新核对原请求。');
  }, [entryAllowed, capabilityAllowed, native]);
  function createConversation(capabilityId = capability.id) {
    if (!available.some(item => item.id === capabilityId)) return activeId;
    adoptedTask.current = null;
    cancel(); const chatId = id(); setChats(previous => [fromMessages(chatId, '新对话', [], '今天'), ...previous]);
    setDetails(previous => ({ ...previous, [chatId]: { capabilityId, step: 0, running: false } }));
    lastConversation.current.set(capabilityId, chatId); setActiveId(chatId); setView('chat'); resetLocalGoal(); setNotice('');
    if (workbenchRef.current) { notifiedConversation.current = undefined; workbenchRef.current.onConversationChange?.(); }
    return chatId;
  }
  function originalReplyUpdate(chatId: string, frame: NativeFrame) {
    const key = originalReplyKey(chatId, frame);
    if (!key) return;
    const bound = replies.current.get(key);
    if (!bound && runningReply.current?.chatId === chatId) return;
    const nodeId = bound ?? `original:${key}`;
    replies.current.set(key, nodeId);
    const available = readableOriginalReply(frame);
    const failed = frame.result?.status === 'observed' && frame.result.result.status === 'failed';
    const description = available ? undefined : nativeResultText(frame);
    const reply: Omit<AiChatMessage, 'id' | 'role'> = {
      content: available ? nativeResultText(frame) : '', model: nativeResultModel(frame),
      error: failed ? description : undefined, notice: failed ? undefined : description,
      status: available ? 'done' : failed ? 'error' : 'pending',
      reasoning: undefined, thoughtFor: undefined, tools: [], sources: [] };
    return (chat: ChatConversation) => chat.nodes.some(node => node.id === nodeId) ? updateNode(chat, nodeId, reply)
      : appendNode(chat, { ...reply, id: nodeId, parent: visibleMessages(chat).at(-1)?.id ?? ROOT, role: 'assistant' });
  }
  function showOriginalReply(chatId: string, frame: NativeFrame) {
    const update = originalReplyUpdate(chatId, frame);
    if (update) setChats(previous => previous.map(chat => chat.id === chatId ? update(chat) : chat));
  }
  async function readOriginalFrame(chatId = activeId, expectedFrame?: NativeFrame) {
    const { abort, selected, finish } = beginOriginalRead(chatId);
    const pending = pendingDraft.current, workbench = workbenchRef.current;
    const original = refs.current.threads.find(thread => thread.id === chatId)?.native;
    const draftMatches = () => Boolean(workbench?.conversationId || submissionChatId(workbenchRef.current?.contextDraft?.read(), scene) === chatId);
    const recovering = Boolean(workbench?.beginDraftHandoff && !workbench.admissionKey && !workbench.taskId && draftMatches());
    const tracked = recovering ? trackDraft(chatId, abort.signal) : undefined;
    try {
      const frame = original?.historical ? await native.open(chatId, original.conversationId, original.scene, abort.signal,
        original.requestedAdmissionKey, original.expectedTaskId) : await native.read(chatId, abort.signal, expectedFrame?.turn ?? undefined, recovering);
      if (!selected() || !frameMatchesWorkbench(frame, workbench)) throw Error('AI_SCOPE_CHANGED');
      if (tracked && draftMatches()) {
        applyRecoveredTaskDraft(chatId, frame, location => {
          tracked.taskObserved = true;
          return tracked.apply(location);
        });
        if (!tracked.taskObserved && pending?.chatId === chatId && pending.conversationId === frame.conversationId && pendingDraft.current === pending)
          adoptTaskDraft(chatId, frame, tracked.apply);
        if (!workbench?.conversationId && !frame.turn && frame.readyForNext) tracked.createdConversationId = frame.conversationId;
      }
      showOriginalReply(chatId, frame); settleStoppedReply(chatId, frame); setNotice('');
      return frame;
    } catch (error) {
      if (selected()) {
        if (conversationReadAccessDenied(error, false)) withdraw(taskReadLabel('当前权限或范围已变化，请重新核对原请求。', 'Access or scope has changed. Read the original request again.'), !workbench || draftMatches());
        else {
          const message = taskReadLabel('原结果当前不可读取，请保留原操作，稍后再次核对。', 'The original result could not be read. Keep its operation and try reading it again.');
          setDetails(previous => ({ ...previous, [chatId]: { ...previous[chatId], native: undefined, run: undefined, hasOriginal: true } }));
          clearReplyMaterial(chatId, original, message);
          setNotice(message);
        }
      }
      throw error;
    }
    finally {
      finishDraft(tracked, selected());
      finish();
    }
  }
  async function readOriginal(chatId = activeId): Promise<void> { await readOriginalFrame(chatId); }
  const selectedRead = useRef<string | null>(null);
  useEffect(() => {
    const chatId = selectedRead.current;
    if (chatId && current()) { selectedRead.current = null; void readOriginal(chatId).catch(() => undefined); }
  }, [activeId, view]);
  function selectConversation(chatId: string) {
    const target = refs.current.threads.find(thread => thread.id === chatId); if (!target || !available.some(item => item.id === target.capabilityId)) return;
    if (workbenchRef.current && !workbenchRef.current.conversationId && scene && pendingSubmissions(scene).some(row => row.chatId === chatId)) {
      void recoverPendingSubmission(chatId).catch(() => undefined);
      return;
    }
    adoptedTask.current = null;
    cancel(); setActiveId(chatId); setView('chat'); resetLocalGoal(); setNotice(''); lastConversation.current.set(target.capabilityId, chatId);
    if (workbenchRef.current) { notifiedConversation.current = target.native?.conversationId; workbenchRef.current.onConversationChange?.(target.native?.conversationId); }
    if (target.native || target.hasOriginal) {
      if (current() && refs.current.activeId === chatId) void readOriginal(chatId).catch(() => undefined);
      else selectedRead.current = chatId;
    }
  }
  function chooseCapability(capabilityId: string) {
    if (!available.some(item => item.id === capabilityId)) return;
    const previous = refs.current.threads.find(thread => thread.id === lastConversation.current.get(capabilityId));
    if (previous) selectConversation(previous.id); else createConversation(capabilityId);
  }
  async function history(status: 'active' | 'archived' = 'active', beforeId?: string) {
    if (!scene || !current()) return;
    const abort = new AbortController(), selection = generation.current, chatId = activeId, attempt = ++historyRequest.current;
    const selected = () => current() && selection === generation.current && refs.current.activeId === chatId && attempt === historyRequest.current;
    const originals = pendingSubmissions(scene);
    const pendingLabel = taskReadLabel('原提交待核对', 'Original submission to verify');
    setChats(previous => [...previous, ...originals.flatMap((row, index) => previous.some(chat => chat.id === row.chatId) ? []
      : [fromMessages(row.chatId, originals.length === 1 ? pendingLabel : `${pendingLabel} ${index + 1}`, [], pendingLabel)])]);
    setDetails(previous => ({ ...previous, ...Object.fromEntries(originals.filter(row => !previous[row.chatId]).map(row => [row.chatId, { capabilityId: capability.id, hasOriginal: true, running: false, step: 0 }])) }));
    try { const rows = await native.history(scene, abort.signal, status, beforeId); if (!selected()) return;
      setHistoryPage({ scene, status, next: rows.nextBeforeId });
      const serverItems = rows.items.filter(row => !originals.some(original => original.conversationId === row.conversationId));
      setChats(previous => [...previous, ...serverItems.filter(row => !previous.some(chat => chat.id === row.conversationId)).map(row => fromMessages(row.conversationId, `${capability.name} · ${new Date(row.createdAt).toLocaleString()}`, [], status === 'archived' ? '已归档' : '原对话'))]);
      setDetails(previous => ({ ...previous, ...Object.fromEntries(serverItems.filter(row => !previous[row.conversationId]).map(row => [row.conversationId, { capabilityId: capability.id, running: false, step: 0,
        native: { conversationId: row.conversationId, scene, turn: null, result: null, historical: true, phase: 'result' } }])) }));
    } catch { if (selected()) setNotice('原对话当前不可读取。'); }
  }
  function pendingSubmissions(capabilityCode: NativeScene) {
    const binding = workbenchRef.current;
    const linkedDraft = binding && !binding.conversationId && !binding.admissionKey && !binding.taskId
      ? submissionChatId(binding.contextDraft?.read(), capabilityCode) : undefined;
    // An upload can verify the empty conversation before its composer adopts
    // the route. Leaving at that point does not turn the linked draft into a
    // new conversation; recover through the same original creation receipt.
    try { return native.locatorsSnapshot().filter(row => row.scene === capabilityCode
      && (row.pending || row.beforeAdmission && row.chatId === linkedDraft)); }
    catch { return []; }
  }
  function showLoadedConversation(chatId: string, item: OperatorCapability, frame: NativeFrame) {
    const emptyInitial = Boolean(workbenchRef.current && frame.readyForNext && !frame.turn && frame.observation?.revision === 1);
    if (emptyInitial) startingReply.current.delete(chatId);
    const update = originalReplyUpdate(chatId, frame);
    setChats(previous => {
      const chat = previous.find(value => value.id === chatId) ?? fromMessages(chatId, item.name, [], '原对话');
      // The original receipt proves this conversation never accepted a turn.
      // Drop the unaccepted local reply placeholder, leaving the composer draft intact.
      const updated = emptyInitial ? fromMessages(chat.id, chat.title, [], chat.group) : update ? update(chat) : chat;
      return previous.some(value => value.id === chatId) ? previous.map(value => value.id === chatId ? updated : value) : [updated, ...previous];
    });
    setDetails(previous => ({ ...previous, [chatId]: { ...previous[chatId], capabilityId: item.id, native: frame, hasOriginal: true, running: false, step: 0 } }));
    lastConversation.current.set(item.id, chatId); setActiveId(chatId); setView('chat');
    settleStoppedReply(chatId, frame);
    setNotice(emptyInitial ? taskReadLabel('原会话已核对。确认目标后可手动发送。', 'The original conversation was verified. Review the goal before sending.') : '');
  }
  async function recoverPendingSubmission(chatId?: string) {
    const workbench = workbenchRef.current;
    if (!workbench || workbench.conversationId || workbench.admissionKey || workbench.taskId || !scene || request.current || !current()) throw Error('AI_SCOPE_CHANGED');
    const candidates = pendingSubmissions(scene);
    const original = chatId ? candidates.find(row => row.chatId === chatId) : candidates.length === 1 ? candidates[0] : undefined;
    if (!original) throw Error('AI_ORIGINAL_LOCATOR_MISSING');
    const draftMatches = () => submissionChatId(workbenchRef.current?.contextDraft?.read(), scene) === original.chatId;
    const linked = draftMatches(), apply = linked ? workbench.beginDraftHandoff?.() : undefined;
    const { abort, selected, finish } = beginOriginalRead(refs.current.activeId);
    try {
      const frame = await native.read(original.chatId, abort.signal, undefined, linked);
      if (!selected() || frame.scene !== scene) throw Error('AI_SCOPE_CHANGED');
      showLoadedConversation(original.chatId, workbench.capability, frame);
      if (apply && draftMatches()) {
        if (applyRecoveredTaskDraft(original.chatId, frame, apply)) return;
        if (!frame.turn && frame.readyForNext && apply({ conversationId: frame.conversationId })) {
          notifiedConversation.current = frame.conversationId;
          return;
        }
      }
      // Selecting the verified conversation leaves an independent draft in
      // its original partition, even if another draft already owns the target.
      notifiedConversation.current = frame.conversationId;
      workbench.onConversationChange?.(frame.conversationId);
    } catch (error) {
      if (selected()) {
        if (conversationReadAccessDenied(error, false)) withdraw(taskReadLabel('当前已无法读取原提交。', 'You no longer have access to the original submission.'), linked && draftMatches());
        else setNotice(taskReadLabel('原提交仍待核对。请保留输入，稍后再读。', 'The original submission is still unverified. Keep your input and check again.'));
      }
      throw error;
    } finally { finish(); }
  }
  async function openNative(conversationId: string, capabilityCode: NativeScene, admissionKey?: string, taskId?: string) {
    if (!current()) throw Error('AI_SCOPE_CHANGED'); const item = permitted.find(item => item.nativeScene === capabilityCode); if (!item) throw Error('AI_SCOPE_CHANGED');
    const workbench = workbenchRef.current;
    if (workbench && (workbench.conversationId !== conversationId || workbench.admissionKey !== admissionKey || workbench.taskId !== taskId))
      throw Error('AI_SCOPE_CHANGED');
    adoptedTask.current = null;
    if (native.frame(refs.current.activeId)?.conversationId !== conversationId) {
      // URL history selection shares this provider. Do not carry another
      // dialogue's order/question/sections into a later round of this one.
      resetLocalGoal();
    }
    const { abort, read, selected, finish } = beginOriginalRead(refs.current.activeId);
    if (workbench) setUnavailableLocation(null);
    try {
      const existing = refs.current.threads.find(thread => thread.id === conversationId || thread.native?.conversationId === conversationId);
      const original = native.locatorsSnapshot().find(row => row.conversationId === conversationId && row.scene === capabilityCode);
      const chatId = original?.chatId ?? existing?.id ?? conversationId;
      const apply = !admissionKey && !taskId && original?.pending && original.chatId === chatId && workbench?.conversationId === conversationId
        ? workbench.beginDraftHandoff?.() : undefined;
      const frame = await native.open(chatId, conversationId, capabilityCode, abort.signal, admissionKey, taskId); if (!selected()) throw Error('AI_SCOPE_CHANGED');
      showLoadedConversation(chatId, item, frame);
      if (apply) applyRecoveredTaskDraft(chatId, frame, apply);
    } catch (error) {
      if (selected()) {
        const denied = conversationReadAccessDenied(error, false);
        const status = (error as { response?: { status?: number } } | null)?.response?.status;
        if (denied) sharedDraft?.discard();
        if (workbench && (denied || status === 404 || status === 410 || error instanceof OriginalConversationLocationMismatch)) {
          setUnavailableLocation(read);
          setNotice(taskReadLabel('请返回工作台查看当前获权的工作。', 'Return to the workbench to see accessible work.'));
        } else setNotice(taskReadLabel('暂时无法核实原对话。请按原定位重读。', 'The original conversation could not be verified. Read it again at its original location.'));
      }
      throw error;
    }
    finally { finish(); }
  }
  // One pure gate supplies both the button state and the current explanation.
  // Rendering it never changes notice state, re-reads material or dispatches.
  const sendBlocker = (text: string): SendBlocker | null => {
    const blocked = (reason: SendBlocker['reason'], zh: string, en: string): SendBlocker => ({ reason, message: taskReadLabel(zh, en) });
    const { orderId, orderQuestion, openingSections, quoteDeliverable } = sharedDraft ? rentalGoalFields(sharedDraft.read(), scene) : localGoalFields;
    if (!current() || !enabled) return blocked('unavailable', '当前能力不可发送，请核对当前入口和权限。', 'This capability cannot send. Check the current entry and access.');
    if (request.current) return blocked('request', '请等待当前原请求完成，输入仍保留。', 'Wait for the current original request. Your input is retained.');
    if (!workbenchRef.current?.conversationId && scene && pendingSubmissions(scene).length)
      return blocked('submission', '请先核对上次提交，输入和草稿条件仍保留。', 'Check the previous submission first. Your input and draft conditions are retained.');
    if (readDraftAttachments(workbenchRef.current?.contextDraft?.read(), scene)?.items.length)
      return blocked('files', '当前会话尚未开放随消息提交附件。发送文字前请从草稿移除文件。',
        'This conversation cannot submit attachments with a message yet. Remove the files before sending the text.');
    if (models.required && !models.canSend()) return blocked('model', '请刷新模型列表并选择当前获准的模型或组织策略。消息仍保留在输入框。',
      'Refresh the model list and choose an authorized model or organization policy. Your input is retained.');
    if (workbenchRef.current?.conversationId && native.frame(activeId)?.conversationId !== workbenchRef.current.conversationId) {
      return blocked('conversation', '请先读取当前原对话，不能在未核实的历史定位下创建新任务。',
        'Read the original conversation before sending from this location.');
    }
    if (workbenchRef.current?.admissionKey && (native.frame(activeId)?.requestedAdmissionKey !== workbenchRef.current.admissionKey
      || workbenchRef.current.taskId && native.frame(activeId)?.turn?.task?.taskId !== workbenchRef.current.taskId))
      return blocked('task', '请先核对所选原任务，不能使用其他轮次的结果。', 'Verify the selected original task before using its result.');
    const originalFrame = native.frame(activeId);
    if (originalFrame?.turn?.task && !originalFrame.readyForNext && taskGuiControl && !permitsTaskGuiDispatch())
      return blocked('control', '请先核对原任务控制状态，再继续。新输入仍保留在草稿。',
        'Check the original task control before continuing. Your new input is retained.');
    if (scene === 'quote_clarification' && !validateAiQuoteGoalInputDraft({ kind: 'quote_goal',
      draftVersion: AI_QUOTE_GOAL_DRAFT_VERSION, goalText: text,
      ...(quoteDeliverable === undefined ? {} : { deliverable: quoteDeliverable }) })) {
      return blocked('quote_goal', '请填写不超过4096字的租赁需求，消息仍保留在输入框。', 'Enter a rental goal of up to 4096 characters. Your input is retained.');
    }
    if (scene === 'quote_clarification' && workbenchRef.current && quoteDeliverable === undefined)
      return blocked('deliverable', '请先明确本次交付是保存报价方案，还是经审批创建订单。消息仍保留在输入框。',
        'Choose whether this goal saves a quote or creates an order after approval. Your input is retained.');
    try {
      const readyForNext = active.native?.readyForNext && native.frame(activeId)?.readyForNext;
      if (!readyForNext && (active.native || active.hasOriginal || native.hasOriginal(activeId)) || native.locatorsSnapshot().some(row => row.pending)) {
        return blocked('original', '当前轮次已受理或原结果待核对。新输入仍保留在输入框，请先核对原结果，并在工作区补充条件或确认。',
          'The current turn was admitted or needs verification. Check its original result and continue in the workspace. Your new input is retained.');
      }
    } catch { return blocked('locator', '原操作定位不可读取，消息仍保留在输入框。', 'The original operation reference could not be read. Your input is retained.'); }
    if (scene === 'order_explanation' && !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(orderId.trim())) return blocked('order',
      '请先在工作区填写真实订单编号。消息仍保留在输入框。', 'Enter the original order ID in the workspace. Your input is retained.');
    if (scene === 'order_explanation' && !orderQuestion) return blocked('question', '请先在工作区明确选择本次订单问题。消息仍保留在输入框。',
      'Choose the order question in the workspace. Your input is retained.');
    if (scene === 'opening_diagnosis' && !openingSections.length) return blocked('sections', '请先在工作区选择要检查的分区。消息仍保留在输入框。',
      'Choose the sections to check in the workspace. Your input is retained.');
    return text.trim() ? null : { reason: 'empty', message: '' };
  };
  const canSend = (text: string, explain = true) => {
    const issue = sendBlocker(text);
    // The shared composer presents the live gate directly. Keeping that text
    // in the operation notice would leave a stale error after fields are fixed.
    if (explain && issue?.message && !workbenchRef.current) setNotice(issue.message);
    return issue === null;
  };
  const respond = async function* (messages: Parameters<ChatRespond>[0], { signal, chatId, model }: Parameters<ChatRespond>[1],
    visible?: LiveVisibleObservationSession | null) {
    const targetId = chatId ?? activeId, target = refs.current.threads.find(thread => thread.id === targetId);
    if (!scene || !enabled || !current() || target?.capabilityId !== capability.id || targetId !== refs.current.activeId) throw Error('AI_SCOPE_CHANGED');
    if (request.current) throw Error('AI_BUSY');
    if (!workbenchRef.current?.conversationId && pendingSubmissions(scene).length) throw Error('AI_RESULT_UNKNOWN');
    if (readDraftAttachments(workbenchRef.current?.contextDraft?.read(), scene)?.items.length) throw Error('AI_RESOURCE_UNAVAILABLE');
    const choice = models.required ? models.choice : null;
    if (models.required && (!models.canSend() || !choice || model.id !== aiGatewayModelSelectionKey(choice)))
      throw Error('模型选择已失效，请刷新并重新选择。消息仍保留。');
    const latest = messages.filter(message => message.role === 'user').at(-1); if (latest?.attachments?.length) throw Error('此入口尚未开放附件上传，请使用原识别入口。');
    const text = latest?.content ?? '';
    const settleDraft = sharedDraft?.captureSubmittedText?.(text);
    if (sharedDraft?.captureSubmittedText && !settleDraft)
      throw Error(taskReadLabel('当前草稿已变化，请核对后再发送。', 'The current draft changed. Check it before sending.'));
    let draftAtSend = sharedDraft?.read();
    const fields = sharedDraft ? rentalGoalFields(draftAtSend, scene) : { ...localGoalFields, quoteDeliverable: target.quoteDeliverable };
    const abort = new AbortController(); request.current = abort; const cancelRead = () => abort.abort(); signal.addEventListener('abort', cancelRead, { once: true }); if (signal.aborted) abort.abort();
    const tracked = trackDraft(targetId, abort.signal), started = startingReply.current.get(targetId);
    const reply: RunningReply = { chatId: targetId, nodeId: started?.nodeId };
    runningReply.current = reply;
    const selectedReply = () => current() && !abort.signal.aborted && request.current === abort && refs.current.activeId === targetId;
    const previewCurrent = () => {
      const binding = workbenchRef.current;
      if (!binding || !started || !selectedReply()) return false;
      const frame = native.frame(targetId), key = originalReplyKey(targetId, frame);
      return !!frame && !!key && frameMatchesWorkbench(frame, binding) && replies.current.get(key) === started.nodeId;
    };
    const clearPreview = () => { if (alive.current) setPreview(previous => previous?.owner === abort ? null : previous); };
    setDetails(previous => ({ ...previous, [targetId]: { ...previous[targetId], running: true, stoppedReply: undefined } }));
    try { const original = target?.native;
      // A composer message always means new input. Original reads have their
      // own action and may never masquerade as the answer to this message.
      const readyForNext = original?.readyForNext && native.frame(targetId)?.readyForNext;
      if (!readyForNext && (original || target?.hasOriginal || native.hasOriginal(targetId))) throw Error('新输入未发送，请读取原结果。');
      const frame = await native.send({ chatId: targetId, scene, text, orderId: fields.orderId.trim(), question: fields.orderQuestion || undefined,
        sections: fields.openingSections, ...(choice ? { modelSelection: choice } : {}),
        ...(fields.quoteDeliverable === undefined ? {} : { deliverable: fields.quoteDeliverable }) }, abort.signal, visible, {
        creationPending: () => {
          if (!sharedDraft || workbenchRef.current?.conversationId || request.current !== abort || refs.current.activeId !== targetId || !current()) return;
          const atDispatch = sharedDraft.read();
          sharedDraft.update(value => submissionChatId(value, scene) === targetId ? value
            : { ...rentalGoalFields(value, scene), scene, originalSubmissionChatId: targetId });
          if (draftAtSend === atDispatch) draftAtSend = sharedDraft.read();
        },
        admissionDispatched: admission => {
          reply.admission = admission;
          if (started && startingReply.current.get(targetId) === started && request.current === abort && refs.current.activeId === targetId)
            started.admission = admission;
        },
        modelSelectionRejected: () => { if (selectedReply()) models.requireReselection(); },
        liveText: scene === 'opening_diagnosis' && workbenchRef.current && started ? {
          current: previewCurrent,
          update: value => {
            if (!value || !previewCurrent()) { clearPreview(); return; }
            setPreview(previous => previous?.owner === abort && previous.revision === value.revision
              ? previous : { ...value, chatId: targetId, owner: abort });
          },
        } : undefined,
      });
      const resultCurrent = () => selectedReply() && native.frame(targetId) === frame && frameMatchesWorkbench(frame, workbenchRef.current);
      if (!resultCurrent()) throw Error('AI_SCOPE_CHANGED');
      if (!readableOriginalReply(frame)) {
        // A completed read can still report an unknown/stale/failed model.
        // Do not finish the send as a successful reply or clear its input.
        const message = nativeResultText(frame); setNotice(message);
        yield frame.result?.status === 'observed' && frame.result.result.status === 'failed'
          ? { type: 'error' as const, message } : { type: 'pending' as const, message };
        return;
      }
      setChats(previous => previous.map(chat => chat.id === targetId && chat.title === '新对话' ? { ...chat, title: latest?.content.slice(0, 26) ?? capability.name } : chat));
      yield { type: 'model' as const, model: nativeResultModel(frame) };
      if (!resultCurrent()) throw Error('AI_SCOPE_CHANGED');
      yield { type: 'text' as const, delta: nativeResultText(frame) };
      if (resultCurrent()) settleDraft?.(draftAtSend);
    } catch (error) {
      const frame = native.frame(targetId), originalAdmission = started?.admission;
      if (!selectedReply() || !originalReplyUncertain(error)) throw error;
      if (!originalAdmission && workbenchRef.current && !workbenchRef.current.conversationId && pendingSubmissions(scene).some(row => row.chatId === targetId)) {
        const message = taskReadLabel('上次提交待核对，输入仍保留。', 'The previous submission needs verification. Your input is retained.');
        setNotice(message); yield { type: 'pending' as const, message }; return;
      }
      if (!frame || frame.phase !== 'unknown' || !originalAdmission || frame.conversationId !== originalAdmission.conversationId
        || frame.turn && frame.turn.admissionKey !== originalAdmission.admissionKey
        || !frameMatchesWorkbench(frame, workbenchRef.current)) throw error;
      const message = nativeResultText(frame);
      setNotice(message);
      yield { type: 'pending' as const, message };
    } finally {
      finishDraft(tracked, selectedReply());
      signal.removeEventListener('abort', cancelRead); if (request.current === abort) request.current = null;
      clearPreview();
      finishReply(reply);
    }
  };
  const originalReplyFrame = (message: AiChatMessage) => {
    if (!current() || refs.current.activeId !== activeId || message.role !== 'assistant') return null;
    const frame = native.frame(activeId), key = originalReplyKey(activeId, frame);
    return frame && key && frameMatchesWorkbench(frame, workbenchRef.current) && replies.current.get(key) === message.id ? frame : null;
  };
  const liveTextFor = (message: AiChatMessage) => {
    if (!preview || preview.chatId !== activeId || preview.owner !== request.current || preview.owner.signal.aborted
      || message.status !== 'thinking' || message.content || !preview.text.trim()) return;
    const frame = originalReplyFrame(message);
    if (frame && canShowNativeLiveText(frame) && frame.conversationId === preview.conversationId
      && frame.turn?.admissionKey === preview.admissionKey && frame.turn.task?.taskId === preview.taskId
      && frame.turn.task.runId === preview.runId) return preview.text;
  };
  const replyTaskSnapshot = (message: AiChatMessage) => {
    const frame = originalReplyFrame(message), shown = active.native;
    const turn = shown?.turn, snapshot = shown?.snapshot;
    // Both views use the same verified snapshot, bound to this reply's original Admission.
    if (!frame || frame.taskRead || originalRead.current || !sameOriginalTask(frame, shown) || shown?.taskRead
      || !turn?.task || turn.material !== 'retained' || !snapshot || snapshot.taskId !== turn.task.taskId
      || snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion) return null;
    return snapshot;
  };
  const visibleReference = (message: AiChatMessage): VisibleSourceReference | null => {
    const frame = originalReplyFrame(message), result = frame?.result;
    if (!frame || !readableOriginalReply(frame) || result?.status !== 'observed' || result.result.status !== 'available'
      || message.content !== nativeResultText(frame)) return null;
    return { taskId: result.result.taskId, runId: result.result.runId,
      source: { kind: 'model_result', resultId: result.result.resultId } };
  };
  // The archive also uses these nodes for copying and building message context.
  // Keep the old turn's position while the selected original cannot verify its text.
  const readableChats = chats.map(chat => {
    const nodes = chat.nodes.map(message => {
      if (message.role !== 'assistant' || !message.content || chat.id === activeId && visibleReference(message)) return message;
      return { id: message.id, parent: message.parent, role: 'assistant' as const, content: '', status: 'pending' as const,
        notice: taskReadLabel('请按原轮次核对回复正文。', 'Check this reply in its original turn.') };
    });
    return nodes.some((node, index) => node !== chat.nodes[index]) ? { ...chat, nodes } : chat;
  });
  const withholdOriginalMaterial = (expected: NativeFrame, source: 'admission' | 'conversation' | 'verification') => {
    if (!current() || originalRead.current || refs.current.activeId !== activeId) return;
    const frame = native.frame(activeId);
    if (!frame || frame.taskRead || !frameMatchesWorkbench(frame, workbenchRef.current)) return;
    // Task polling preserves the original head object. A new original read
    // owns its own head and supersedes an earlier history request's failure.
    const sameMaterial = source === 'conversation' ? frame.conversationId === expected.conversationId
      && (frame === expected || !!expected.observation && frame.observation === expected.observation)
      : sameOriginalTask(frame, expected)
        && (frame.snapshot && taskCenterSnapshotKey(frame.snapshot)) === (expected.snapshot && taskCenterSnapshotKey(expected.snapshot));
    if (!sameMaterial) return;
    const message = source === 'verification'
      ? taskReadLabel('暂时无法核对原受理或任务。输入仍保留，请重新读取原对话。',
        'The original admission or task could not be verified. Your input is retained. Read the original conversation again.')
      : source === 'conversation'
        ? taskReadLabel('原会话当前不可读取。请重新核对原定位。', 'The original conversation is unavailable. Check its original reference again.')
        : taskReadLabel('原受理材料已变化。请重新读取原对话，核对当前材料。',
          'The original admission changed. Read the original conversation again to check its current material.');
    native.withholdTask(activeId);
    taskObservation.pause();
    clearReplyMaterial(activeId, frame, message);
    setNotice(message);
  };
  const resultChanged = (expected: NativeFrame, value: Awaited<ReturnType<AiConversationsApi["currentResult"]>> | null, basis?: AiTaskSnapshotDraft) => {
    if (!current() || refs.current.activeId !== activeId) return;
    const frame = native.frame(activeId);
    if (!frame || frame.taskRead || !sameOriginalTask(frame, expected)
      || basis && (!frame.snapshot || taskCenterSnapshotKey(frame.snapshot) !== taskCenterSnapshotKey(basis))) return;
    if (!value) {
      native.withholdResult(activeId);
      clearReplyMaterial(activeId, frame, taskReadLabel('模型结果当前不可读取。', 'The model result could not be read.'));
      setNotice(taskReadLabel('模型结果当前不可读取，旧答案已撤下；可独立核对原任务和业务结果。',
        'The model result could not be read. Its previous answer was withdrawn; task and business receipts remain independently verifiable.'));
      return;
    }
    const previous = frame.result;
    if (value.conversationId !== frame.conversationId || value.admissionKey !== frame.turn?.admissionKey) return;
    if (value.status === previous?.status && (value.status !== 'observed' || previous.status === 'observed'
      && value.result.status === previous.result.status && value.result.runId === previous.result.runId
      && value.result.resultId === previous.result.resultId && value.result.text?.value === previous.result.text?.value
      && JSON.stringify(value.result.model) === JSON.stringify(previous.result.model)
      && value.lineage.proofHash === previous.lineage.proofHash)) return;
    if (basis) { showOriginalReply(activeId, native.adoptResult(activeId, value, basis)); setNotice(''); }
    else void readOriginal(activeId).catch(() => undefined);
  };
  const stopped = active.stoppedReply;
  const stoppedReply = stopped && (!stopped.admission || !active.native?.turn
    || active.native.conversationId === stopped.admission.conversationId && active.native.turn.admissionKey === stopped.admission.admissionKey)
    && (!stopped.admission || (!workbench?.conversationId || workbench.conversationId === stopped.admission.conversationId)
      && (!workbench?.admissionKey || workbench.admissionKey === stopped.admission.admissionKey))
    && (!active.native || frameMatchesWorkbench(active.native, workbench)) ? stopped : undefined;
  const checkStoppedReply = async (expected: StoppedReply) => {
    if (!current() || request.current || !stoppedReply || stoppedReply !== expected || refs.current.activeId !== activeId
      || refs.current.threads.find(thread => thread.id === activeId)?.stoppedReply !== expected) throw Error('AI_SCOPE_CHANGED');
    const binding = workbenchRef.current;
    if (binding && !binding.conversationId && scene && pendingSubmissions(scene).some(row => row.chatId === activeId))
      return recoverPendingSubmission(activeId);
    return readOriginal(activeId);
  };
  const continueReceiving = async (expected?: StoppedReply) => {
    if (!current() || request.current || refs.current.activeId !== activeId
      || expected && refs.current.threads.find(thread => thread.id === activeId)?.stoppedReply !== expected
      || !expected && (!receivingReply || replyReception.current !== receivingReply)) throw Error('AI_SCOPE_CHANGED');
    const basis = expected ? native.frame(activeId) : receivingReply?.frame;
    if (!basis?.turn?.task || expected && (!expected.admission || expected.admission.conversationId !== basis.conversationId
      || expected.admission.admissionKey !== basis.turn.admissionKey)) throw Error('AI_SCOPE_CHANGED');
    if (!expected) setDetails(previous => ({ ...previous, [activeId]: { ...previous[activeId], stoppedReply: {
      original: 'observed', nodeId: receivingReply?.nodeId,
      admission: { conversationId: basis.conversationId, admissionKey: basis.turn!.admissionKey },
    } } }));
    const selectedRoute = refs.current.routeKey, selected = workbenchLocation(workbenchRef.current);
    const frame = await readOriginalFrame(activeId, basis);
    if (!current() || request.current || refs.current.activeId !== activeId || selectedRoute !== refs.current.routeKey
      || selected !== workbenchLocation(workbenchRef.current) || native.frame(activeId) !== frame
      || !sameOriginalTask(frame, basis) || !frameMatchesWorkbench(frame, workbenchRef.current)) throw Error('AI_SCOPE_CHANGED');
    if (!frame.turn?.task || !frame.snapshot || frame.taskRead || frame.resultRead === 'unavailable')
      throw Error(taskReadLabel('原任务或结果尚未核实。请保留原提交，稍后再次核对。',
        'The original task or result is still unverified. Keep the same submission and check it again.'));
    if (frame.readyForNext || taskCenterSnapshotTerminal(frame.snapshot)) return;
    if (frame.historical) throw Error(taskReadLabel('该轮次已不再是当前轮次，可从历史成果核对原记录。',
      'This is no longer the current turn. Check its original record under previous results.'));
    const key = originalReplyKey(activeId, frame);
    const reception: ReplyReception = { chatId: activeId, frame, location: selected, routeKey: selectedRoute,
      nodeId: key ? replies.current.get(key) : undefined };
    replyReception.current = reception; setReceivingReply(reception);
    setDetails(previous => ({ ...previous, [activeId]: { ...previous[activeId], stoppedReply: undefined } }));
  };
  return { permitted, available, disabled, togglePlugin: (capabilityId: string, next: boolean) => { if (!next && capability.id === capabilityId) cancel(); setDisabled(previous => next ? previous.filter(item => item !== capabilityId) : [...new Set([...previous, capabilityId])]); },
    chats: readableChats, setChats, objectUrls, activeId, queuedPrompt, setQueuedPrompt, respond, visibleReference, liveTextFor, replyTaskSnapshot,
    taskGuiControl, taskGuiControlView, permitsTaskGuiDispatch,
    withholdOriginalMaterial, resultChanged, models, taskObservation, stopReceiving, stoppedReply, checkStoppedReply, continueReceiving,
    receivingReply: receivingReply && replyReception.current === receivingReply && receivingReply.chatId === activeId
      && receivingReply.routeKey === location.key && receivingReply.location === selectedLocation ? taskObservation.status : null,
    canContinueReceiving: !!stoppedReply?.admission && !!active.native?.turn?.task && !!active.native.snapshot && !active.native.taskRead
      && !active.native.historical && !active.native.readyForNext && !taskCenterSnapshotTerminal(active.native.snapshot)
      && active.native.conversationId === stoppedReply.admission.conversationId
      && active.native.turn.admissionKey === stoppedReply.admission.admissionKey,
    readingOriginal, originalLocationUnavailable: unavailableLocation?.routeKey === location.key && unavailableLocation.location === selectedLocation,
    pendingSubmissionCount: workbench && !workbench.conversationId && scene ? pendingSubmissions(scene).length : 0, recoverPendingSubmission,
    draftFilesEnabled: Boolean(aiConversationDraftFilesApi && sharedDraft),
    draftFileLocation, draftFiles, draftFileWork: draftFileWork?.uploadKey, draftFileAction: draftFileWork?.action,
    canEditDraftFiles, canPrepareDraftFiles, canCheckDraftFile, canRemoveDraftFile, addDraftFiles, removeDraftFile, actOnDraftFile,
    canDownloadDraftFile, canOpenDraftFileDownload, readDraftFileDownload, orderSearchDraft, draftClearReason, clearGoalDraft,
    retract: () => withdraw('当前权限或来源已变化，请重新核对原请求。', true), canSend, sendBlocker, sendAvailable: (text: string) => sendBlocker(text) === null, history, historyPage: historyPage?.scene === scene ? historyPage : null, openNative, readOriginal, matchesWorkbenchLocation, identity, current, notice, orderId, setOrderId, orderQuestion, setOrderQuestion, openingSections, setOpeningSections, native,
    sharedGoalDraft: Boolean(sharedDraft),
    quoteDeliverable, setQuoteDeliverable: (value: AiQuoteDeliverableDraft) => {
      if (!current() || refs.current.activeId !== activeId || active.running || !AI_QUOTE_DELIVERABLES.includes(value)
        || (active.native || active.hasOriginal || native.hasOriginal(activeId)) && !active.native?.readyForNext) throw Error('AI_SCOPE_CHANGED');
      if (sharedDraft) updateGoalFields({ quoteDeliverable: value });
      else setDetails(previous => ({ ...previous, [activeId]: { ...previous[activeId], quoteDeliverable: value } }));
    },
    registerReply: (chatId: string, nodeId: string) => { startingReply.current.set(chatId, { nodeId }); },
    retryOriginal: (nodeId: string) => {
      if (request.current) return;
      const key = originalReplyKey(activeId, native.frame(activeId));
      if ((key && replies.current.get(key) === nodeId) || startingReply.current.get(activeId)?.nodeId === nodeId) {
        const workbench = workbenchRef.current;
        const read = workbench && !workbench.conversationId && scene && pendingSubmissions(scene).some(row => row.chatId === activeId)
          ? recoverPendingSubmission(activeId) : readOriginal();
        void read.catch(() => undefined);
      } else setNotice('此回复属于历史分支；请从最近对话核对原记录，不会重新派发。');
    },
    capabilityThreads: threads.filter(thread => thread.capabilityId === capability.id), threads, active, capability, enabled, view,
    setView: (next: OperatorView) => { if (next !== view) cancel(); setView(next); },
    createConversation, selectConversation, openConversation: selectConversation, chooseCapability, cancel,
    confirm: () => false, confirmConversation: (_id: string, _run?: string) => false, requestConversationChanges: (_id: string, _run: string | undefined, _note: string) => false,
  };
}
type OperatorState = ReturnType<typeof useOperatorState>;
const OperatorContext = createContext<OperatorState | null>(null);
function ScopedOperatorProvider({ children, workbench }: { children: ReactNode; workbench?: OperatorWorkbenchBinding }) {
  const state = useOperatorState(workbench); return <OperatorContext.Provider value={state}>{children}</OperatorContext.Provider>;
}
export function OperatorProvider({ children, workbench }: { children: ReactNode; workbench?: OperatorWorkbenchBinding }) {
  const { currentSessionEpoch, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore();
  return <ScopedOperatorProvider key={JSON.stringify([consoleOwner(auth, currentSessionEpoch()), workbench?.preset, workbench?.businessPageKey])}
    workbench={workbench}>{children}</ScopedOperatorProvider>; }
export function useOperator() { const value = useContext(OperatorContext); if (!value) throw Error('OperatorProvider required'); return value; }
