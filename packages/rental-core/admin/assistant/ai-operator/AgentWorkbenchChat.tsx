/** 共享入口复用原聊天、会话消费者和成果控件，外壳持有导航/草稿/侧窗。
 * 标准能力须有当前目录及准确绑定；演示仍是独立虚构内存回放。 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AgentWorkspaceContentPortal, AgentWorkspaceNavigationPortal, agentCapabilityPath, useAgentWorkspaceControls, type PlatformAgentChatProps } from "@rental-os/platform-admin/application";
import { useLocale } from "@rental-os/platform-admin/locale";
import { useAgentConversationTaskReadRecorder, useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, AnimatedIcon, App, Button, ConfirmAction } from '@rental-os/platform-admin/ui';
import { SidebarGroup, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar } from '@rental-os/platform-admin/source/components/animate-sidebar/runtime/sidebar';
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight';
import { corePageText } from '@rental-os/core-contracts';
import { CoreAiConversationPresetSchema } from '@rental-os/core-contracts/ai';
import { RENTAL_STANDARD_AI_SCENES, type RentalStandardAiPresetId } from '@rental-os/rental-core/ai';
import { VisibleObservationHost, useVisibleObservationHost } from '@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost';
import { VisibleObservationBoundary } from '@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationBoundary';
import { AI_CONVERSATION_DRAFT_VERSION, AI_QUOTE_GOAL_LIMITS, validateAiConversationAdmissionDraft,
  type AiConversationListResponseDraft } from '@rental-os/shared';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { AiChat, type ChatReadingPosition } from "./archive/ai-chat/AiChat";
import { TaskModelSummary } from "./TaskModelSummary";
import type { AiChatMessage, ChatModel, ChatRespond } from "./archive/ai-chat/chat-state";
import { NativeOperatorWorkspace, NativeTaskReplyProgress, taskWorkspaceStage,
  type NativeGoalContextNavigation, type NativeGoalField, type NativeTaskStageNavigation, type NativeTurnFilesNavigation } from './NativeOperatorWorkspace';
import type { ConversationResultNavigation } from '../ai-native/ConversationResult';
import { QuoteDeliverableControl } from './QuoteDeliverableControl';
import { ConversationDraftAttachments, type DraftFilesTurnIssue } from './ConversationDraftAttachments';
import { draftAttachmentNeedsReconciliation, readDraftAttachments, subscribeDraftAttachmentReceipts,
  withdrawDraftAttachmentReceipt } from '../ai-native/conversation-draft-attachments';
import { conversationReadAccessDenied } from '../ai-native/conversation-read-errors';
import { ConversationExecutionStatus } from '../ai-native/ConversationExecutionStatus';
import { OperatorProvider, useOperator, type OperatorWorkbenchBinding } from './OperatorContext';
import { aiGatewayModelSelectionKey } from '@rental-os/platform-contracts/ai-gateway';
import { OPERATOR_CAPABILITIES } from './capabilities';
import { useNavigate as useRentalNavigate, useOptionalRentalAssistantContext, useRentalAssistant } from '../host';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import { useOriginalMaterialConfirmation } from '../ai-native/useOriginalExecutionConfirmation';
import { forgetWorkbenchGuiReturn, matchesWorkbenchAnchor, pendingWorkbenchGuiReturn, workbenchTurnAnchor,
  type WorkbenchGuiReturn } from '../ai-native/quote-workbench-return';
import { matchesNativeReply, OriginalConversationMaterialErased, type NativeFrame, type NativeReplyReference } from './native-session';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import "./archive-adapter.css";

// 空模型数组会触发原组件的演示模型回退；显式不可用项只说明状态，不能作为可执行模型。
const unavailableModels: ChatModel[] = [{ id: "unavailable", name: "暂无可用模型", note: "当前环境未接通模型服务" }];
const unavailableEnglishModels: ChatModel[] = [{ id: "unavailable", name: "No model available", note: "Model service is not connected" }];
const unavailable: ChatRespond = async function* () { throw new Error("当前环境未接通 Agent 执行"); };
// Only viewport positions and row identifiers live in this session memory.
const earlierReadingPositions = new WeakMap<AbortSignal, Map<string, ChatReadingPosition>>();
export type AssistantResumePoint = Readonly<{ revision: number; admissionKey: string; taskId?: string }>;
const assistantResumePoints = new WeakMap<AbortSignal, Map<string, AssistantResumePoint>>();
function resumeKey(identity: string, capability: PlatformAgentChatProps['capability'], conversationId: string) {
  return JSON.stringify([identity, capability?.coreId, capability?.id, capability?.configuration?.templateVersion,
    capability?.configuration?.templateDigest, capability?.conversationScene?.code, capability?.conversationScene?.version, conversationId]);
}

/** Store only a previously displayed route. A head-only route keeps its own
 * draft partition. Opening a saved locator always re-reads the original turn. */
function useAssistantResumePoint({ capability, conversationId, admissionKey, taskId }:
  Pick<PlatformAgentChatProps, 'capability' | 'conversationId' | 'admissionKey' | 'taskId'>,
  visible: boolean, selected: boolean) {
  const operator = useOperator(), { currentSessionSignal } = useRentalAssistant();
  const session = currentSessionSignal(), frame = operator.active.native;
  const key = conversationId && resumeKey(operator.identity, capability, conversationId);
  useLayoutEffect(() => {
    if (!key || !conversationId || session.aborted || session !== currentSessionSignal()) return;
    let points = assistantResumePoints.get(session);
    const turn = frame?.turn, observation = frame?.observation, snapshot = frame?.snapshot;
    if (operator.originalLocationUnavailable || frame?.conversationId === conversationId
      && (turn?.material === 'erased' || observation?.status === 'archived' || frame.taskRead)) {
      points?.delete(key); return;
    }
    if (!visible || !selected || !operator.current() || operator.readingOriginal || !observation
      || observation.conversationId !== conversationId || frame?.conversationId !== conversationId
      || observation.status !== 'active' || !operator.matchesWorkbenchLocation(conversationId, admissionKey, taskId)) return;
    if (!admissionKey) { points?.delete(key); return; }
    const binding = observation.capabilityBinding;
    if (!binding || binding.coreId !== capability?.coreId || binding.presetId !== capability.id
      || binding.templateVersion !== capability.configuration?.templateVersion || binding.templateDigest !== capability.configuration.templateDigest
      || !turn?.task || turn.material !== 'retained' || turn.admissionKey !== admissionKey || taskId && turn.task.taskId !== taskId
      || !snapshot || snapshot.taskId !== turn.task.taskId || snapshot.sceneCode !== turn.capabilityCode
      || snapshot.sceneVersion !== turn.capabilityVersion || capability.conversationScene?.code !== turn.capabilityCode
      || capability.conversationScene.version !== turn.capabilityVersion) { points?.delete(key); return; }
    if (!points) {
      points = new Map(); assistantResumePoints.set(session, points);
      session.addEventListener('abort', () => assistantResumePoints.delete(session), { once: true });
    }
    const previous = points.get(key);
    points.delete(key);
    points.set(key, previous?.revision === observation.revision && previous.admissionKey === admissionKey && previous.taskId === taskId
      ? previous : Object.freeze({ revision: observation.revision, admissionKey, taskId }));
    const oldest = points.keys().next();
    if (points.size > 64 && !oldest.done) points.delete(oldest.value);
  }, [key, conversationId, session, visible, selected, frame, operator.readingOriginal, operator.originalLocationUnavailable,
    capability, admissionKey, taskId, currentSessionSignal]);
}
type RetainedTaskDraft = ReturnType<NonNullable<NonNullable<PlatformAgentChatProps['contextDraft']>['retainedTaskDrafts']>>[number];
type TurnLocation = Pick<PlatformAgentChatProps, 'admissionKey' | 'taskId'>;
type LinkedTurnVisit = NativeReplyReference & { returnTo: TurnLocation } & (
  { view: 'reply'; overlayId?: string } | { view: 'files' } | { view: 'draft'; source: RetainedTaskDraft });
type OriginalTurnVisit = { capabilityScope: string } & (LinkedTurnVisit
  | (TurnLocation & { conversationId: string; view: 'return'; from: LinkedTurnVisit['view'] }));
const requestedTurnVisits = new WeakMap<AbortSignal, OriginalTurnVisit>();
const resultOverlayId = (target: HTMLElement | null | undefined) => target?.closest('[role="dialog"][aria-modal="true"]')?.id || undefined;
function conversationWorkbenchPath(capability: NonNullable<PlatformAgentChatProps['capability']>, conversationId: string,
  admissionKey?: string, taskId?: string) {
  const conversation = `${agentCapabilityPath(capability)}&conversation=${encodeURIComponent(conversationId)}`;
  if (!admissionKey) return conversation;
  const turn = `${conversation}&admission=${encodeURIComponent(admissionKey)}`;
  return taskId ? `${turn}&task=${encodeURIComponent(taskId)}` : turn;
}
const modelReplyControlsAvailable = (frame: NativeFrame | undefined) => !!frame?.snapshot && !frame.taskRead && !frame.historical
  && frame.snapshot.status !== 'cancel_requested' && frame.snapshot.status !== 'cancelled';

export function AgentWorkbenchChat(props: PlatformAgentChatProps) {
  const { home, draft, onDraftChange, preview, demoSession } = props;
  const { locale } = useLocale(), en = locale === "en-US";
  if (!preview && !demoSession && props.capability?.configuration) return <StandardChatHost {...props} />;
  if (demoSession) {
    const demoModels: ChatModel[] = [{
      id: "demo-script",
      name: en ? "Demo · No model call" : "演示 · 无模型调用",
      note: en ? "Local interactive playback" : "本地受控交互演示",
    }];
    return <AiChat
      key={`${demoSession.chatId}:${demoSession.resetVersion}`}
      className="operator-archive-chat platform-agent-chat"
      autoPlay={false}
      history={[{ id: demoSession.chatId, title: en ? "Multimodal plan · Demo" : "多式联运方案 · 演示", messages: [] }]}
      historyConversationIds={[]}
      respond={(messages, { signal }) => demoSession.respond(messages, { signal })}
      models={demoModels}
      defaultModel={demoModels[0].id}
      suggestions={[...demoSession.suggestions]}
      queuedPrompt={demoSession.queuedPrompt}
      onQueuedPromptUsed={demoSession.onQueuedPromptUsed}
      disabled={false}
      greeting={demoSession.greeting}
      placeholder={demoSession.placeholder}
      host={{
        header: false,
        readOnly: true,
        scope: en ? "Demo" : "演示",
        notice: en
          ? "Interactive fictional playback. Click an example or review in the right workspace; no real model call or business write occurs."
          : "本地交互演示：点击上方示例触发对话与右侧实时工作区联动，不调用真实模型或写入业务。",
        modelMenu: en ? "Demo mode" : "演示模式",
        modelLocked: true,
        demoSourceLinks: true,
        attachments: false,
        maxInputLength: 1000,
        preserveInput: false,
        canSend: demoSession.canSend,
        sendAvailable: demoSession.canSend,
        onStop: demoSession.onStop,
      }}
    />;
  }
  const models = preview ? [{ id: "preview", name: en ? "Demo · No model call" : "演示 · 无模型调用", note: en ? "Fixed fictional conversation" : "固定虚构对话" }]
    : en ? unavailableEnglishModels : unavailableModels;
  return <AiChat className="operator-archive-chat platform-agent-chat" autoPlay={false} initialMessages={preview ? [...preview.messages] : []}
    historyConversationIds={[]}
    respond={unavailable} models={models} defaultModel={models[0].id} suggestions={[]} disabled={Boolean(preview)}
    greeting={en ? home ? "What would you like to move forward?" : "What would you like to achieve?"
      : home ? "今天，想推进什么？" : "告诉我你要达成的目标"}
    placeholder={preview ? en ? "Read-only demo — use the results panel to continue" : "只读演示，请在右侧工作区继续体验" : en ? "Describe the outcome and any constraints…" : "描述你要完成的事情，以及需要遵守的条件…"}
    host={{ header: false, readOnly: Boolean(preview), scope: preview ? en ? "Demo" : "演示" : en ? "Task goal" : "任务目标",
      notice: preview ? en ? "Fictional playback. No real task or receipt is created." : "虚构回放，不创建真实任务或收据。" : en ? "Agent execution is not connected. Unsent input survives page navigation, but is not saved after refresh or sign-out."
      : "Agent 执行尚未接通。未发送输入在页面切换时保留，刷新或退出后不保存。", modelMenu: en ? "Available models" : "可用模型",
      modelLocked: true, attachments: false, maxInputLength: 4000, preserveInput: true, canSend: () => false, sendAvailable: () => false,
      composer: { value: draft, onChange: onDraftChange } }} />;
}

/** The original Assistant host supplies transport and identity. A metadata
 * mismatch stays unavailable instead of opening an unbound legacy dialogue. */
function StandardChatHost(props: PlatformAgentChatProps) {
  const host = useOptionalRentalAssistantContext();
  const { modal } = App.useApp();
  const { locale } = useLocale(), en = locale === 'en-US', preset = props.capability;
  const scene = preset?.coreId === 'rental' ? RENTAL_STANDARD_AI_SCENES[preset.id as RentalStandardAiPresetId] : undefined;
  const template = preset?.configuration && CoreAiConversationPresetSchema.safeParse({ coreId: preset.coreId,
    presetId: preset.id, templateVersion: preset.configuration.templateVersion, templateDigest: preset.configuration.templateDigest });
  const original = OPERATOR_CAPABILITIES.find(item => item.nativeScene === scene?.code);
  if (!host || !template || !template.success || !scene || !original || preset?.conversationScene?.code !== scene.code
    || preset.conversationScene.version !== scene.version || !props.isCapabilityCurrent?.()) return <Alert type="info"
    title={en ? 'This work capability is unavailable' : '此工作能力当前不可用'}
    description={en ? 'Its original conversation and runtime must be paired. No task has been created.' : '需要配对原会话与运行服务。没有创建或执行任务。'} />;
  const workbench: OperatorWorkbenchBinding = { preset: template.data, capability: { ...original, id: preset.id,
    name: corePageText(preset.title, locale), description: corePageText(preset.description, locale), prompt: corePageText(preset.prompt, locale) },
    conversationId: props.conversationId, admissionKey: props.admissionKey, taskId: props.taskId,
    current: () => Boolean(props.isCapabilityCurrent?.()), onConversationChange: props.onConversationChange,
    beginDraftHandoff: props.beginDraftHandoff, contextDraft: props.contextDraft, draft: props.draft,
    confirmNew: () => modal.confirm({ title: en ? 'Start a new conversation?' : '开始新对话？',
      content: en ? 'Clear the unsent text, conditions and draft files in this conversation? Submitted requests and uploaded files are unchanged.'
        : '清空本对话未发送的文字、条件和草稿附件？已提交的请求和已上传的文件不受影响。',
      okText: en ? 'Clear and start' : '清空并新建', cancelText: en ? 'Continue editing' : '继续编辑' }) };
  return <OperatorProvider workbench={workbench}><StandardConversationPage {...props} /></OperatorProvider>;
}

function StandardConversationPage(props: PlatformAgentChatProps) {
  const operator = useOperator();
  return <VisibleObservationHost surface="server_conversation" scopeKey={JSON.stringify([operator.identity, props.capability?.configuration,
    operator.activeId])} current={operator.current}><StandardConversationContents {...props} /></VisibleObservationHost>;
}

type AssistantHistoryRow = AiConversationListResponseDraft['items'][number];
type AssistantHistoryStatus = AssistantHistoryRow['status'];
type AssistantHistoryProps = Pick<PlatformAgentChatProps, 'capability' | 'isCapabilityCurrent'> & {
  onConversationChange(row: AssistantHistoryRow, point?: AssistantResumePoint): void;
};

/** Reusable inside the authenticated Rental host. Only the original list
 * supplies rows. Selecting one passes a locator, never a task or draft. */
export function useRentalAssistantConversations({ capability, isCapabilityCurrent, onConversationChange }: AssistantHistoryProps) {
  const { aiConversationsApi, currentSessionSignal, currentSessionEpoch, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), signal = currentSessionSignal(), epoch = currentSessionEpoch();
  const scene = capability?.coreId === 'rental' ? RENTAL_STANDARD_AI_SCENES[capability.id as RentalStandardAiPresetId] : undefined;
  const preset = CoreAiConversationPresetSchema.safeParse({ coreId: capability?.coreId, presetId: capability?.id,
    templateVersion: capability?.configuration?.templateVersion, templateDigest: capability?.configuration?.templateDigest });
  const scope = JSON.stringify([epoch, auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id,
    capability?.coreId, capability?.id, capability?.configuration?.templateVersion, capability?.configuration?.templateDigest,
    capability?.conversationScene?.code, capability?.conversationScene?.version]);
  const valid = () => {
    const now = useAuthStore.getState();
    return !!scene && preset.success && capability?.conversationScene?.code === scene.code && capability.conversationScene.version === scene.version
      && !signal.aborted && currentSessionSignal() === signal && currentSessionEpoch() === epoch && !!now.token && now.sessionVerified
      && !!now.user && !now.user.isSaasAdmin && !!now.tenant?.tenantId && !!now.currentWorkspaceId && now.user.id === auth.user?.id
      && now.tenant.tenantId === auth.tenant?.tenantId && now.currentWorkspaceId === auth.currentWorkspaceId && !!isCapabilityCurrent?.();
  };
  const available = valid();
  const owner = useMemo(() => ({ scope, signal }), [scope, signal, aiConversationsApi, available]);
  const live = useRef<typeof owner | null>(null), flight = useRef<AbortController | null>(null);
  type Page = { owner: typeof owner; status: AssistantHistoryStatus; items: readonly AssistantHistoryRow[];
    next: string | null; state: 'loading' | 'ready' | 'denied' | 'error' | 'timeout' };
  const [page, setPage] = useState<Page>();
  const currentPage = useRef<Page | undefined>(undefined);
  useLayoutEffect(() => {
    live.current = owner;
    const clear = () => { flight.current?.abort(); flight.current = null; currentPage.current = undefined; };
    const withdraw = () => { clear(); setPage(undefined); };
    const hide = () => { if (document.hidden) withdraw(); };
    window.addEventListener('blur', withdraw);
    signal.addEventListener('abort', withdraw, { once: true });
    document.addEventListener('visibilitychange', hide);
    return () => {
      signal.removeEventListener('abort', withdraw); document.removeEventListener('visibilitychange', hide);
      window.removeEventListener('blur', withdraw);
      live.current = null; clear();
    };
  }, [owner, signal]);
  const shown = available && page?.owner === owner ? page : undefined;
  const latestValid = useRef(valid);
  latestValid.current = valid;
  const current = () => live.current === owner && !document.hidden && document.hasFocus() && valid() && latestValid.current();
  const read = async (status: AssistantHistoryStatus = 'active', more = false) => {
    if (!scene || !preset.success || !current() || flight.current || currentPage.current !== shown) return;
    if (more && (!shown?.next || shown.status !== status || shown.state !== 'ready')) return;
    const controller = new AbortController();
    flight.current = controller;
    const publish = (next: Page) => { currentPage.current = next; setPage(next); };
    const base = { owner, status, items: [], next: null };
    publish({ ...base, state: 'loading' });
    // Retire the flight as well as its rows. A transport that resolves after
    // abort cannot replace a subsequent manual retry.
    const deadline = window.setTimeout(() => {
      if (flight.current !== controller) return;
      flight.current = null;
      controller.abort();
      publish({ ...base, state: 'timeout' });
    }, 15000);
    const clearDeadline = () => window.clearTimeout(deadline);
    controller.signal.addEventListener('abort', clearDeadline, { once: true });
    try {
      const result = await aiConversationsApi.list({ draftVersion: AI_CONVERSATION_DRAFT_VERSION, status, limit: 20,
        capabilityCode: scene.code, capabilityPreset: { coreId: preset.data.coreId, presetId: preset.data.presetId,
          templateVersion: preset.data.templateVersion }, ...(more && shown?.next ? { beforeId: shown.next } : {}) }, controller.signal);
      if (flight.current !== controller) return;
      if (!current()) { publish({ ...base, state: 'denied' }); return; }
      const items = new Map((more ? shown!.items : []).map(row => [row.conversationId, row]));
      for (const row of result.items) {
        if (row.capabilityBinding) Object.freeze(row.capabilityBinding);
        items.set(row.conversationId, Object.freeze(row));
      }
      publish({ owner, status, items: Object.freeze([...items.values()]), next: result.nextBeforeId, state: 'ready' });
    } catch (error) {
      if (flight.current === controller) publish({ ...base, state: conversationReadAccessDenied(error, false) ? 'denied' : 'error' });
    } finally {
      clearDeadline();
      controller.signal.removeEventListener('abort', clearDeadline);
      if (flight.current === controller) flight.current = null;
    }
  };
  const matchesTemplate = (row: AssistantHistoryRow) => preset.success && !!scene && row.capabilityCode === scene.code
    && row.capabilityVersion === scene.version && row.capabilityBinding?.coreId === preset.data.coreId
    && row.capabilityBinding.presetId === preset.data.presetId && row.capabilityBinding.templateVersion === preset.data.templateVersion
    && row.capabilityBinding.templateDigest === preset.data.templateDigest;
  const resumePoint = (row: AssistantHistoryRow) => {
    if (row.status !== 'active' || shown?.state !== 'ready' || !shown.items.includes(row) || !matchesTemplate(row)) return;
    const identity = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id]);
    const point = assistantResumePoints.get(signal)?.get(resumeKey(identity, capability, row.conversationId));
    return point?.revision === row.revision ? point : undefined;
  };
  const open = (row: AssistantHistoryRow, expectedPoint = resumePoint(row)) => {
    if (!current() || !onConversationChange || flight.current || currentPage.current !== shown || shown?.state !== 'ready'
      || !shown.items.includes(row) || row.status !== shown.status || !matchesTemplate(row)) return false;
    if (resumePoint(row) !== expectedPoint) return false;
    onConversationChange(row, expectedPoint);
    return true;
  };
  return { available, state: shown?.state, status: shown?.status, items: shown?.items ?? [], next: shown?.next, matchesTemplate, resumePoint, read, open };
}

export type RentalAssistantHistoryProps = Pick<PlatformAgentChatProps, 'capability' | 'isCapabilityCurrent'> & {
  compact?: boolean;
  hasDraft?(id: string, point?: AssistantResumePoint): boolean;
  /** Same member and exact partition only. The shell never interprets Core fields. */
  draftFields?(id: string, point?: AssistantResumePoint): ReturnType<NonNullable<PlatformAgentChatProps['contextDraft']>['read']>;
  onConversationChange(id: string, point?: AssistantResumePoint): void;
};

function AssistantFileState({ fields, row, point, en }: { fields: ReturnType<NonNullable<RentalAssistantHistoryProps['draftFields']>>;
  row: AssistantHistoryRow; point?: AssistantResumePoint; en: boolean }) {
  const draft = readDraftAttachments(fields, row.capabilityCode);
  const check = () => draft?.items.filter(draftAttachmentNeedsReconciliation).length ?? 0;
  const pending = useSyncExternalStore(subscribeDraftAttachmentReceipts, check, () => 0);
  if (!draft?.items.length || draft.scope && (draft.scope.conversationId !== row.conversationId
    || point && draft.scope.admissionKey !== point.admissionKey)) return null;
  const local = draft.items.filter(item => !item.attempt).length;
  const completed = draft.items.filter(item => !item.boundToOriginal && item.observed === 'completed'
    && !draftAttachmentNeedsReconciliation(item)).length;
  const bound = draft.items.filter(item => item.boundToOriginal && !draftAttachmentNeedsReconciliation(item)).length;
  const other = draft.items.length - local - pending - completed - bound;
  return <>
    {local > 0 && (en ? ` · ${local} local files` : ` · 本地待上传 ${local}`)}
    {pending > 0 && (en ? ` · ${pending} uploads to verify` : ` · 上传待核对 ${pending}`)}
    {completed > 0 && (en ? ` · ${completed} uploaded, unbound` : ` · 已上传未关联 ${completed}`)}
    {bound > 0 && (en ? ` · ${bound} linked to the original turn` : ` · 原轮次已关联 ${bound}`)}
    {other > 0 && (en ? ` · ${other} failed or expired` : ` · 失败或过期 ${other}`)}
  </>;
}

/** Toggle compact on the same mounted consumer to reuse its authorized page.
 * No per-row detail reads. A draft flag must come from the owning shell. */
export function RentalAssistantHistory({ capability, isCapabilityCurrent, onConversationChange, compact = false, hasDraft, draftFields }:
  RentalAssistantHistoryProps) {
  const { locale } = useLocale(), en = locale === 'en-US';
  const history = useRentalAssistantConversations({ capability, isCapabilityCurrent,
    onConversationChange: (row, point) => onConversationChange(row.conversationId, point) });
  const latestHistory = useRef(history);
  const lastList = useRef<AssistantHistoryStatus | undefined>(undefined);
  useLayoutEffect(() => {
    latestHistory.current = history;
    if (compact) lastList.current = 'active';
    else if (history.status) lastList.current = history.status;
  });
  useEffect(() => {
    if (!history.available) return;
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const page = latestHistory.current, status = lastList.current;
        if (!status || document.hidden || !document.hasFocus() || page.state === 'loading') return;
        // A failed read waits for explicit retry. Switching back from the
        // archive is a new active-list request, never an archive preview.
        if (!page.state || compact && page.status === 'archived') void page.read(status);
      });
    };
    refresh();
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [compact, history.available, history.state, history.status, capability?.coreId, capability?.id, capability?.configuration?.templateDigest]);
  const rows = history.items.filter(history.matchesTemplate);
  const preview = compact ? rows.slice(0, 3) : rows;
  if (compact && (history.status !== 'active' || !preview.length)) return null;
  const active = history.available && history.state !== 'loading';
  const title = capability && corePageText(capability.title, locale);
  return <section aria-label={title} className="agent-assistant-history">
    {compact ? <h2>{en ? 'Recent conversations' : '最近对话'}</h2>
      : <div className="agent-role-tools"><strong>{title}</strong>
        <Button type="text" size="small" disabled={!active} onClick={() => void history.read('active')}>{en ? 'Recent' : '最近对话'}</Button>
        <Button type="text" size="small" disabled={!active} onClick={() => void history.read('archived')}>{en ? 'Archived' : '归档'}</Button>
      </div>}
    {!compact && <div role="status">
      {(!history.available || history.state === 'denied') ? (en ? 'History unavailable.' : '当前无权读取此对话记录。')
        : history.state === 'timeout' ? (en ? 'Read timed out. Select the list again.' : '读取超时，请重新选择列表。')
        : history.state === 'error' ? (en ? 'Retry the original list.' : '读取失败，请重新选择列表。')
        : history.state === 'loading' ? (en ? 'Reading…' : '正在读取…')
        : history.state === 'ready' && !rows.length ? (en ? 'No matching conversations on this page.' : '本页没有匹配的对话。') : null}
    </div>}
    {!!preview.length && <ul className="agent-resume-list">{preview.map(row => {
      const point = history.resumePoint(row), archived = row.status === 'archived';
      const fields = !archived ? draftFields?.(row.conversationId, point) : undefined;
      const draft = !archived && (hasDraft?.(row.conversationId, point) ?? !!fields);
      const kind = archived ? en ? 'Archived' : '已归档' : point?.taskId ? en ? 'Original task' : '原任务'
        : point ? en ? 'Original turn' : '原轮次' : en ? 'Conversation' : '对话';
      return <li key={row.conversationId}>
        <span>{title} · {kind}{draft && (en ? ' · Draft' : ' · 草稿')}
          {fields && <AssistantFileState fields={fields} row={row} point={point} en={en} />}
          {' · '}{new Date(row.updatedAt).toLocaleString(locale)}</span>
        <Button htmlType="button" disabled={!active} onClick={() => { if (history.resumePoint(row) === point) history.open(row, point); }}>
          {archived ? en ? 'View archive' : '查看归档' : draft ? en ? 'Continue editing' : '继续编辑'
            : point ? en ? 'Return to turn' : '返回原轮次' : en ? 'Open conversation' : '查看原对话'}</Button>
      </li>;
    })}</ul>}
    {!compact && history.next && <Button disabled={!active} onClick={() => void history.read(history.status, true)}>{en ? 'More' : '读取更多'}</Button>}
  </section>;
}

function StandardConversationContents({ conversationId, admissionKey, taskId, draft, onDraftChange, capability, contextDraft,
  onConversationChange, isCapabilityCurrent }: PlatformAgentChatProps) {
  const operator = useOperator(), controls = useAgentWorkspaceControls(), visible = useVisibleObservationHost();
  const { currentSessionEpoch, currentSessionSignal, aiConversationOriginalFilesApi, aiConversationsApi, aiTaskCenterApi, APP_ROUTES, canAccessRoute } = useRentalAssistant();
  const recordTaskRead = useAgentConversationTaskReadRecorder(capability, RENTAL_AGENT_TASK_SOURCE_ID);
  const navigateBusiness = useRentalNavigate(), taskNavigation = useAgentTaskNavigation();
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === 'en-US';
  const location = useLocation(), session = currentSessionSignal();
  const capabilityScope = JSON.stringify([operator.identity, capability?.coreId, capability?.id,
    capability?.configuration?.templateVersion, capability?.configuration?.templateDigest]);
  const visit = useMemo(() => {
    const intent = requestedTurnVisits.get(session);
    const requestedTask = intent?.view === 'draft' && intent.source.admissionOnly ? undefined : intent?.taskId;
    const requested = intent?.capabilityScope === capabilityScope && intent.conversationId === conversationId
      && intent.admissionKey === admissionKey && requestedTask === taskId
      ? intent : undefined;
    const pending = requested ? undefined : pendingWorkbenchGuiReturn(session, conversationId, admissionKey, taskId);
    return { locationKey: location.key, session, conversationId, admissionKey, taskId,
      guiReturn: pending && pending.anchor.capability === capability?.conversationScene?.code
        && pending.anchor.capabilityVersion === capability.conversationScene.version ? pending : undefined,
      requested };
  }, [location.key, session, conversationId, admissionKey, taskId, capabilityScope,
    capability?.conversationScene?.code, capability?.conversationScene?.version]);
  const liveVisit = useRef<typeof visit | null>(null);
  const [returned, setReturned] = useState<{ visit: typeof visit; intent: WorkbenchGuiReturn } | null>(null);
  const [verifiedTurnVisit, setVerifiedTurnVisit] = useState<typeof visit | null>(null);
  const [settingsReturnUnavailable, setSettingsReturnUnavailable] = useState<typeof visit | null>(null);
  const [retainedDraftError, setRetainedDraftError] = useState<{ visit: typeof visit; kind: 'denied' | 'erased' | 'unavailable' } | null>(null);
  const [failedTurnReturn, setFailedTurnReturn] = useState<typeof visit | null>(null);
  useLayoutEffect(() => { liveVisit.current = visit; return () => { if (liveVisit.current === visit) liveVisit.current = null; }; }, [visit]);
  const loaded = useRef(conversationId), opened = useRef<string | null>(null), latest = useRef(operator);
  const [resultNavigation, setResultNavigation] = useState<ConversationResultNavigation | null>(null);
  const [goalNavigation, setGoalNavigation] = useState<NativeGoalContextNavigation | null>(null);
  const [stageNavigation, setStageNavigation] = useState<NativeTaskStageNavigation | null>(null);
  const [filesNavigation, setFilesNavigation] = useState<NativeTurnFilesNavigation | null>(null);
  const draftFilesSection = useRef<HTMLDivElement>(null), deliverableSection = useRef<HTMLDivElement>(null);
  const originalTurnRead = useRef<{ controller: AbortController; files?: typeof aiConversationOriginalFilesApi } | null>(null);
  const originalFilesPort = useRef(aiConversationOriginalFilesApi);
  originalFilesPort.current = aiConversationOriginalFilesApi;
  useLayoutEffect(() => {
    const pending = originalTurnRead.current;
    if (pending?.files && pending.files !== aiConversationOriginalFilesApi) {
      originalTurnRead.current = null;
      pending.controller.abort();
    }
  }, [aiConversationOriginalFilesApi]);
  const retainedDraftReturn = useRef<HTMLDivElement>(null), retainedDraftsRegion = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const stop = () => { originalTurnRead.current?.controller.abort(); originalTurnRead.current = null; };
    const onVisibility = () => { if (document.hidden) stop(); };
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('keydown', stop, true);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop(); document.removeEventListener('pointerdown', stop, true); document.removeEventListener('keydown', stop, true);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [visit, operator.draftFileLocation]);
  useLayoutEffect(() => {
    const requested = visit.requested;
    if (!requested) return;
    // Once navigating, a new interaction can keep the task visit but retire
    // its automatic pane selection. The original read remains independent.
    const retire = () => { if (requestedTurnVisits.get(session) === requested) requestedTurnVisits.delete(session); };
    const onVisibility = () => { if (document.hidden) retire(); };
    document.addEventListener('pointerdown', retire, true);
    document.addEventListener('keydown', retire, true);
    document.addEventListener('wheel', retire, { capture: true, passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('pointerdown', retire, true); document.removeEventListener('keydown', retire, true);
      document.removeEventListener('wheel', retire, true);
      document.removeEventListener('visibilitychange', onVisibility);
      // A rehearsal can mount this same visit again before the microtask.
      queueMicrotask(() => { if (liveVisit.current !== visit) retire(); });
    };
  }, [visit, session]);
  const closedReplyOverlay = useRef<OriginalTurnVisit | null>(null);
  const replyOverlay = visit.requested?.view === 'reply' ? visit.requested.overlayId : undefined;
  const replyOverlayOpen = Boolean(replyOverlay && controls.open && resultOverlayId(controls.contentTarget) === replyOverlay);
  useLayoutEffect(() => {
    const requested = visit.requested;
    if (!requested || !replyOverlayOpen || closedReplyOverlay.current === requested || requestedTurnVisits.get(session) !== requested
      || liveVisit.current !== visit || session.aborted || document.hidden || resultOverlayId(controls.contentTarget) !== replyOverlay) return;
    closedReplyOverlay.current = requested;
    controls.toggle();
  }, [visit, session, replyOverlay, replyOverlayOpen, controls.contentTarget, controls.toggle]);
  latest.current = operator;
  // A route can still match a cached frame. Explicit returns and reply reads
  // wait for this visit's own original observation before displaying material.
  const awaitingGuiReturn = Boolean(visit.guiReturn && !operator.originalLocationUnavailable && returned?.visit !== visit);
  const awaitingTurnVisit = Boolean(visit.requested && verifiedTurnVisit !== visit);
  const linkedTurn = visit.requested?.view === 'return' ? undefined : visit.requested;
  const selected = Boolean(conversationId && !operator.originalLocationUnavailable && !awaitingGuiReturn && !awaitingTurnVisit
    && operator.matchesWorkbenchLocation(conversationId, admissionKey, taskId));
  const displayedFrame = operator.active.native;
  const locatedTurn = selected ? displayedFrame?.turn : undefined;
  const displayedTurn = displayedFrame?.taskRead ? undefined : locatedTurn;
  const editedGoalTaskId = contextDraft?.presentation?.read()?.editedGoalTaskId;
  const rememberEditedGoal = (originalTaskId?: string) => contextDraft?.presentation?.update(previous => {
    if (previous?.editedGoalTaskId === originalTaskId) return previous;
    if (originalTaskId) return { ...previous, editedGoalTaskId: originalTaskId };
    const { editedGoalTaskId: _origin, ...rest } = previous ?? {};
    return Object.keys(rest).length ? rest : undefined;
  });
  const takeGoalIntoDraft = (message: AiChatMessage) => {
    const live = latest.current, original = live.originalGoalForDraft(message);
    if (liveVisit.current !== visit || !original || live.readingOriginal || live.active.running || (conversationId && !selected)) return false;
    const conditions = live.orderId || live.orderQuestion || live.openingSections.length || live.quoteDeliverable || live.draftFiles?.items.length;
    const sameTask = original.source && original.source.admissionKey === displayedTurn?.admissionKey
      && original.source.taskId === displayedTurn.task?.taskId;
    if (conditions && !sameTask) return false;
    rememberEditedGoal(original.source?.taskId);
    return true;
  };
  useEffect(() => { if (!draft && typeof editedGoalTaskId === 'string') rememberEditedGoal(); }, [draft, editedGoalTaskId]);
  const readingScope = JSON.stringify([capabilityScope, conversationId ?? operator.activeId,
    admissionKey ?? locatedTurn?.admissionKey, taskId ?? locatedTurn?.task?.taskId]);
  const readingPosition = useMemo(() => ({
    scope: readingScope,
    read: () => session.aborted ? undefined : earlierReadingPositions.get(session)?.get(readingScope),
    write: (position: ChatReadingPosition) => {
      if (session.aborted) return;
      let positions = earlierReadingPositions.get(session);
      if (position.follow) { positions?.delete(readingScope); return; }
      if (!positions) {
        positions = new Map(); earlierReadingPositions.set(session, positions);
        session.addEventListener('abort', () => earlierReadingPositions.delete(session), { once: true });
      }
      positions.delete(readingScope);
      positions.set(readingScope, position);
      const oldest = positions.keys().next();
      if (positions.size > 64 && !oldest.done) positions.delete(oldest.value);
    },
  }), [session, readingScope]);
  const currentReplyForReading = selected && !displayedFrame?.taskRead && displayedTurn?.material === 'retained' && displayedTurn.task
    && displayedFrame?.snapshot?.taskId === displayedTurn.task.taskId && displayedFrame.snapshot.sceneCode === displayedTurn.capabilityCode
    && displayedFrame.snapshot.sceneVersion === displayedTurn.capabilityVersion ? displayedTurn : undefined;
  const readingKey = (nodeId: string) => {
    if (currentReplyForReading && operator.originalReplyNode() === nodeId) return `turn:${currentReplyForReading.turnId}`;
    const source = operator.originalReplyRead(nodeId);
    if (source?.kind === 'history') return `turn:${source.source.turnId}`;
  };
  const readReplyLabel = (nodeId: string) => {
    const source = operator.originalReplyRead(nodeId);
    if (source?.kind === 'current') return en ? 'Check original reply' : '核对原回复';
    if (source?.kind === 'history') return en ? 'Check this turn’s original reply' : '核对该轮原回复';
  };
  // Older turns are placeholders until opened. Only the selected turn can
  // publish a verified answer, including a replacement in the same message.
  const readingNode = currentReplyForReading && operator.originalReplyNode();
  const readingMessage = readingNode ? operator.chats.find(chat => chat.id === operator.activeId)?.nodes
    .find(node => node.id === readingNode && node.role === 'assistant') : undefined;
  const readingReference = visible && !operator.readingOriginal && readingMessage?.status === 'done'
    ? operator.visibleReference(readingMessage) : null;
  const verifiedReply = readingMessage && readingReference?.source.kind === 'model_result' && currentReplyForReading ? {
    nodeId: readingMessage.id,
    key: JSON.stringify([currentReplyForReading.turnId, readingReference.taskId, readingReference.runId, readingReference.source.resultId]),
    current: () => {
      const live = latest.current;
      if (liveVisit.current !== visit || session.aborted || currentSessionSignal() !== session || !live.current()
        || live.active.native !== displayedFrame || live.readingOriginal || live.originalReplyNode() !== readingMessage.id) return false;
      const reference = live.visibleReference(readingMessage);
      return reference?.source.kind === 'model_result' && readingReference.source.kind === 'model_result'
        && reference.taskId === readingReference.taskId && reference.runId === readingReference.runId
        && reference.source.resultId === readingReference.source.resultId;
    },
    action: (jump: () => void) => <div className="panel-toolbar" role="status">
      <Button htmlType="button" size="small" variant="outlined" onClick={jump}>
        {en ? 'Go to unread reply' : '定位未读回复'}</Button></div>,
  } : undefined;
  const openHistoricalReply = async (source: NativeReplyReference, sourceCurrent = () => true, fromResults = false) => {
    const live = latest.current;
    if (!capability || !conversationId || !visible || !selected || liveVisit.current !== visit || currentSessionSignal() !== session
      || session.aborted || document.hidden || !live.current() || live.active.running || live.readingOriginal || !sourceCurrent()
      || conversationId !== source.conversationId || !live.matchesWorkbenchLocation(conversationId, admissionKey, taskId))
      throw Error('AI_SCOPE_CHANGED');
    const { turnId, taskId: originalTaskId, admissionKey: originalAdmission, runId, capabilityVersion, inputRef, requestHash } = source;
    const requested: OriginalTurnVisit = { capabilityScope, view: 'reply', conversationId, admissionKey: originalAdmission, taskId: originalTaskId,
      turnId, runId, capabilityVersion, inputRef, requestHash, returnTo: { admissionKey, taskId },
      overlayId: fromResults ? resultOverlayId(controls.contentTarget) : undefined };
    requestedTurnVisits.set(session, requested);
    try {
      await navigate(conversationWorkbenchPath(capability, conversationId, originalAdmission, originalTaskId));
    } catch (error) {
      if (requestedTurnVisits.get(session) === requested) requestedTurnVisits.delete(session);
      throw error;
    }
  };
  const readReply = (nodeId: string) => {
    const live = latest.current, observed = live.originalReplyRead(nodeId);
    if (liveVisit.current !== visit || !observed || live.active.running || live.readingOriginal) return;
    if (observed.kind === 'current') { live.retryOriginal(nodeId); return; }
    void openHistoricalReply(observed.source).catch(() => undefined);
  };
  const openSelected = async (current: typeof operator, scene: NonNullable<typeof operator.capability.nativeScene>) => {
    if (!visit.conversationId) throw Error('AI_SCOPE_CHANGED');
    const draftVisit = linkedTurn?.view === 'draft' ? linkedTurn : undefined;
    try {
      await current.openNative(visit.conversationId, scene, visit.admissionKey, visit.taskId, draftVisit?.taskId, linkedTurn);
    } catch (error) {
      if (draftVisit && conversationReadAccessDenied(error, false)) contextDraft?.discardRetainedTaskDraft?.(draftVisit.source);
      throw error;
    }
    if (liveVisit.current !== visit || session.aborted || currentSessionSignal() !== session) return;
    if (visit.guiReturn && pendingWorkbenchGuiReturn(session, visit.conversationId, visit.admissionKey, visit.taskId) === visit.guiReturn)
      setReturned({ visit, intent: visit.guiReturn });
    if (visit.requested) setVerifiedTurnVisit(visit);
  };
  const returnedIntent = returned?.visit === visit ? returned.intent : undefined;
  const returnTurn = displayedFrame?.turn, returnSnapshot = displayedFrame?.snapshot;
  const observedReturn = returnedIntent && selected && !operator.readingOriginal && displayedFrame && !displayedFrame.taskRead
    && returnTurn?.task && returnSnapshot?.taskId === returnTurn.task.taskId && returnSnapshot.sceneCode === returnTurn.capabilityCode
    && returnSnapshot.sceneVersion === returnTurn.capabilityVersion
    ? workbenchTurnAnchor(displayedFrame.conversationId, returnTurn) : undefined;
  const guiReturn = returnedIntent && matchesWorkbenchAnchor(observedReturn, returnedIntent.anchor) ? returnedIntent : undefined;
  const mismatchedGuiReturn = observedReturn && !guiReturn ? returnedIntent : undefined;
  const replyNode = selected && !guiReturn && !replyOverlayOpen && visit.requested?.view === 'reply' && verifiedTurnVisit === visit && !operator.readingOriginal
    && displayedFrame?.snapshot && !displayedFrame.taskRead ? operator.originalReplyNode() : undefined;
  const replyFocus = useMemo(() => {
    const source = visit.requested;
    if (source?.view !== 'reply' || !replyNode) return;
    const current = () => {
      const live = latest.current, frame = live.active.native, snapshot = frame?.snapshot, turn = frame?.turn;
      return liveVisit.current === visit && !session.aborted && currentSessionSignal() === session && requestedTurnVisits.get(session) === source
        && live.current() && !live.readingOriginal && !!frame && !frame.taskRead && turn?.material === 'retained'
        && snapshot?.taskId === source.taskId && snapshot.sceneCode === turn.capabilityCode && snapshot.sceneVersion === turn.capabilityVersion
        && matchesNativeReply(source, frame.conversationId, turn)
        && live.matchesWorkbenchLocation(source.conversationId, source.admissionKey, source.taskId) && live.originalReplyNode() === replyNode;
    };
    return { nodeId: replyNode, current,
      acceptsRestoredFocus: (element: Element | null) => !!source.overlayId && closedReplyOverlay.current === source
        && element?.getAttribute('aria-controls') === source.overlayId && element.getAttribute('aria-expanded') === 'false',
      finish: () => { if (requestedTurnVisits.get(session) === source) requestedTurnVisits.delete(session); } };
  }, [visit, replyNode, session, currentSessionSignal]);
  useEffect(() => {
    const turn = displayedFrame?.turn, snapshot = displayedFrame?.snapshot;
    if (!visible || !selected || !displayedFrame || displayedFrame.taskRead || operator.readingOriginal || !turn?.task || !snapshot
      || displayedFrame.conversationId !== conversationId || snapshot.taskId !== turn.task.taskId
      || snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion) return;
    const controller = new AbortController(), session = currentSessionSignal(), epoch = currentSessionEpoch();
    // Recording follows a displayed original Task read. Deferred storage must
    // still belong to this frame, member and visit, never just its URL.
    recordTaskRead({ conversationId: displayedFrame.conversationId, admissionKey: turn.admissionKey, taskId: turn.task.taskId }, () => {
      const current = latest.current;
      return !controller.signal.aborted && !session.aborted && currentSessionSignal() === session && currentSessionEpoch() === epoch
        && current.activeId === operator.activeId && current.active.native === displayedFrame && !current.readingOriginal
        && current.current() && current.matchesWorkbenchLocation(displayedFrame.conversationId, admissionKey, taskId);
    });
    return () => controller.abort();
  }, [visible, selected, displayedFrame, operator.activeId, operator.readingOriginal, conversationId, admissionKey, taskId,
    currentSessionSignal, currentSessionEpoch, recordTaskRead]);
  useEffect(() => { setResultNavigation(null); setStageNavigation(null); setFilesNavigation(null); }, [operator.activeId, conversationId, admissionKey, taskId]);
  useLayoutEffect(() => {
    const previous = loaded.current;
    loaded.current = conversationId;
    if (previous && !conversationId) latest.current.createConversation();
  }, [conversationId]);
  useAssistantResumePoint({ capability, conversationId, admissionKey, taskId }, visible, selected);
  useEffect(() => {
    // Defer the permitted read until commit, so StrictMode's rehearsal cannot
    // mark an aborted read as loaded. This effect never starts a model.
    const frame = requestAnimationFrame(() => {
      const current = latest.current;
      if (conversationId && current.capability.nativeScene) {
        if (visit.guiReturn || visit.requested || !current.matchesWorkbenchLocation(conversationId, admissionKey, taskId))
          void openSelected(current, current.capability.nativeScene).catch(() => undefined);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [visit, operator.identity, operator.capability.id]);
  const hasUsefulWork = Boolean(operator.active.native?.turn || operator.active.hasOriginal && !operator.active.native?.readyForNext
    || operator.capability.nativeScene === 'order_explanation' || operator.capability.nativeScene === 'opening_diagnosis');
  const openedReturn = useRef<WorkbenchGuiReturn | undefined>(undefined);
  useEffect(() => {
    if (guiReturn && openedReturn.current !== guiReturn) {
      openedReturn.current = guiReturn;
      opened.current = operator.activeId;
      if (!controls.open) controls.toggle();
      return;
    }
    if (awaitingGuiReturn || visit.requested) return;
    if (hasUsefulWork && opened.current !== operator.activeId) {
      opened.current = operator.activeId; controls.ensureOpen?.();
    }
  }, [hasUsefulWork, guiReturn, awaitingGuiReturn, visit, operator.activeId, controls.open, controls.toggle, controls.ensureOpen]);
  useEffect(() => {
    if (operator.originalLocationUnavailable && visit.guiReturn) forgetWorkbenchGuiReturn(session, visit.guiReturn);
    if (mismatchedGuiReturn) forgetWorkbenchGuiReturn(session, mismatchedGuiReturn);
    if (operator.originalLocationUnavailable && visit.requested && requestedTurnVisits.get(session) === visit.requested) requestedTurnVisits.delete(session);
  }, [visit, operator.originalLocationUnavailable, session, mismatchedGuiReturn]);
  const models = operator.models;
  const descriptions = {
    runtime_unavailable: en ? 'This capability has no model runtime' : '此工作能力尚未接通模型运行服务',
    configuration_missing: en ? 'Model service is not configured' : '模型服务尚未配置',
    service_disabled: en ? 'Model service is disabled' : '模型服务已停用',
    no_allowed_model: en ? 'No authorized model is available' : '当前没有获准的模型',
    capability_unverified: en ? 'Required model capabilities are not verified' : '模型所需能力尚未通过验证',
    credential_missing: en ? 'Ask your administrator to configure the model service' : '请管理员完善模型服务配置',
    configuration_changed: en ? 'Model configuration has changed' : '模型配置已变化，请刷新后重新选择',
  };
  const modelNotices: Partial<Record<typeof models.status, string>> = {
    loading: en ? 'Reading authorized models…' : '正在读取获准模型…',
    denied: en ? 'You do not have access to this conversation’s model list.' : '当前没有读取此会话模型目录的权限。',
    error: en ? 'Model list could not be read. Refresh it before sending.' : '模型列表读取失败，请刷新后再发送。',
    invalid: en ? 'Choose an authorized model or organization policy again.' : '请重新选择获准模型或组织策略。',
  };
  const modelNotice = modelNotices[models.status] ?? (models.reason ? descriptions[models.reason] : '');
  const selectionLabel = models.source === 'personal' ? en ? 'Your selection' : '个人选择'
    : models.source === 'default' ? en ? 'Directory default' : '目录默认' : '';
  const policyLabel = models.policy === 'platform_routed' ? en ? 'The platform routes calls automatically.' : '平台托管，自动选择调用模型。'
    : models.policy === 'organization_only' ? en ? 'This assistant requires the organization policy.' : '此助手限定使用组织策略。'
    : models.policy === 'member_choice' ? en ? 'Choose from models and policies authorized for you.' : '可在获准范围内选择模型或策略。'
    : en ? 'Administrator lock status not provided' : '目录未提供管理员锁定状态';
  const modelNameCounts = new Map<string, number>();
  for (const candidate of models.candidates) {
    if (candidate.display === 'tenant_model') modelNameCounts.set(candidate.model, (modelNameCounts.get(candidate.model) ?? 0) + 1);
  }
  const modelChoices: ChatModel[] = models.candidates.map(candidate => {
    const id = aiGatewayModelSelectionKey(candidate.selection);
    const defaultNote = id === models.defaultId ? en ? 'Default · ' : '默认 · ' : '';
    if (candidate.display === 'organization') return { id, name: en ? 'Organization policy' : '组织模型策略',
      note: defaultNote + (en ? 'Selected by your organization' : '由组织策略选择') };
    const authorization = en ? 'Organization authorized model' : '企业授权模型';
    const note = modelNameCounts.get(candidate.model) === 1 ? authorization
      : `${authorization} · ${en ? 'Model configuration' : '模型配置'} ${candidate.selection.profileId}`;
    return { id, name: candidate.model, note: defaultNote + note };
  });
  if (!models.choice) modelChoices.unshift({ id: 'model-unavailable', disabled: true,
    name: models.status === 'loading' ? en ? 'Reading models…' : '读取模型…'
      : models.status === 'invalid' ? en ? 'Selection expired' : '原选择已失效' : en ? 'No model available' : '暂无可用模型', note: modelNotice });
  const selectedModel = models.choice ? aiGatewayModelSelectionKey(models.choice) : 'model-unavailable';
  const modelSettings = APP_ROUTES.aiSettings;
  const canConfigureModels = Boolean(modelSettings && canAccessRoute(modelSettings) && models.reason
    && ['configuration_missing', 'service_disabled', 'no_allowed_model', 'credential_missing', 'configuration_changed'].includes(models.reason));
  const openModelSettings = () => {
    const live = latest.current, frame = live.active.native;
    if (!visible || document.hidden || !canConfigureModels || !modelSettings || !live.current() || live.active.running || live.readingOriginal
      || live.models.reason !== models.reason || !canAccessRoute(modelSettings)) return;
    const task = frame?.turn?.task, snapshot = frame?.snapshot;
    const verifiedTask = frame && task && snapshot && !frame.taskRead
      && live.matchesWorkbenchLocation(frame.conversationId, admissionKey, taskId)
      && snapshot.taskId === task.taskId && snapshot.sceneCode === frame.turn?.capabilityCode
      && snapshot.sceneVersion === frame.turn.capabilityVersion;
    const state = verifiedTask ? taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: task.taskId }) : null;
    if (verifiedTask && !state) { setSettingsReturnUnavailable(visit); return; }
    if (liveVisit.current !== visit || !live.current()) return;
    setSettingsReturnUnavailable(null);
    navigateBusiness(modelSettings.path, { state });
  };
  const sendIssue = operator.sendBlocker(draft);
  const goalField = sendIssue?.reason === 'order' || sendIssue?.reason === 'question' || sendIssue?.reason === 'sections'
    ? sendIssue.reason : undefined;
  const stage = displayedFrame?.turn?.material === 'retained' && displayedFrame.snapshot && !displayedFrame.taskRead
    ? taskWorkspaceStage(displayedFrame) : null;
  const controlView = operator.taskGuiControlView;
  const controlHolding = controlView.pending !== null || controlView.observation?.fence.newDispatchPermitted === false;
  const controlStage = operator.taskGuiControl && (sendIssue?.reason === 'control' || controlHolding)
    ? taskWorkspaceStage(displayedFrame, 'control') : null;
  const executionStage = taskWorkspaceStage(displayedFrame, 'execution');
  const recoveryStage = taskWorkspaceStage(displayedFrame, 'recovery', controlView);
  const canLocateTurnFiles = Boolean(aiConversationOriginalFilesApi && visible && selected && displayedFrame?.turn?.material === 'retained'
    && displayedFrame.turn.task && displayedFrame.snapshot && !displayedFrame.taskRead && !operator.readingOriginal
    && displayedFrame.snapshot.taskId === displayedFrame.turn.task.taskId
    && displayedFrame.snapshot.sceneCode === displayedFrame.turn.capabilityCode
    && displayedFrame.snapshot.sceneVersion === displayedFrame.turn.capabilityVersion);
  const turnOrigin = linkedTurn?.returnTo;
  const turnReturnLabel = turnOrigin?.admissionKey ? en ? 'Return to the previous task' : '返回先前任务'
    : en ? 'Return to the current conversation' : '返回当前对话';
  const returnFromOriginalTurn = async () => {
    if (!capability || !conversationId || !linkedTurn || !visible || document.hidden || liveVisit.current !== visit
      || currentSessionSignal() !== session || session.aborted || !latest.current.current()) return;
    const { admissionKey: originalAdmission, taskId: originalTask } = linkedTurn.returnTo;
    const requested: OriginalTurnVisit = { capabilityScope, view: 'return', from: linkedTurn.view, conversationId,
      admissionKey: originalAdmission, taskId: originalTask };
    const previous = requestedTurnVisits.get(session);
    if (previous?.view === 'return' && previous.capabilityScope === capabilityScope && previous.conversationId === conversationId) return;
    requestedTurnVisits.set(session, requested);
    setFailedTurnReturn(null);
    try {
      await navigate(conversationWorkbenchPath(capability, conversationId, originalAdmission, originalTask));
    } catch {
      if (requestedTurnVisits.get(session) === requested) requestedTurnVisits.delete(session);
      if (liveVisit.current === visit && currentSessionSignal() === session && !session.aborted) setFailedTurnReturn(visit);
    }
  };
  const canReturnToConversation = Boolean(visible && selected && admissionKey
    && onConversationChange && displayedFrame?.historical && displayedFrame.observation?.status === 'active'
    && displayedFrame?.turn?.task && displayedFrame.snapshot && !displayedFrame.taskRead
    && displayedFrame.snapshot.taskId === displayedFrame.turn.task.taskId
    && displayedFrame.snapshot.sceneCode === displayedFrame.turn.capabilityCode
    && displayedFrame.snapshot.sceneVersion === displayedFrame.turn.capabilityVersion);
  const returnToConversation = () => {
    const live = latest.current, frame = live.active.native;
    if (!canReturnToConversation || !visible || document.hidden || frame !== displayedFrame || !frame || frame.taskRead
      || !live.current() || live.readingOriginal || live.active.running
      || !live.matchesWorkbenchLocation(frame.conversationId, admissionKey, taskId)) return;
    // Drop only the explicit historical locator. The route's original reader
    // checks the current head, while the shell keeps this Task's draft in its
    // own partition. This is not a creation receipt or a draft handoff.
    onConversationChange?.(frame.conversationId);
  };
  const retainedDrafts = visible && selected ? contextDraft?.retainedTaskDrafts?.() ?? [] : [];
  const openRetainedTaskDraft = async (source: RetainedTaskDraft) => {
    const live = latest.current, scene = live.capability.nativeScene;
    if (!contextDraft || !capability || !scene || !visible || !selected || source.conversationId !== conversationId) throw Error('AI_SCOPE_CHANGED');
    if (originalTurnRead.current) throw Error('AI_BUSY');
    const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
    const pending = { controller };
    const from = live.draftFileLocation;
    const current = () => {
      const active = latest.current;
      return originalTurnRead.current === pending && liveVisit.current === visit && currentSessionSignal() === session
        && !signal.aborted && !document.hidden && active.current() && !active.readingOriginal && !active.active.running && !active.draftFileWork
        && active.draftFileLocation === from && active.matchesWorkbenchLocation(source.conversationId, admissionKey, taskId);
    };
    const check = () => {
      if (!current() || !contextDraft.retainedTaskDrafts?.().includes(source)) throw Error('AI_SCOPE_CHANGED');
    };
    originalTurnRead.current = pending;
    const request = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId: source.conversationId, admissionKey: source.admissionKey };
    const readTurn = async () => {
      const result = await aiConversationsApi.admission(request, signal); check();
      if (!validateAiConversationAdmissionDraft(result, request)) throw Error('AI_RESOURCE_UNAVAILABLE');
      const turn = result.result, task = turn?.task;
      if (turn?.capabilityCode !== scene || task?.taskId !== source.taskId) throw Error('AI_RESULT_UNKNOWN');
      if (turn.material === 'erased') throw new OriginalConversationMaterialErased();
      return { turn, task };
    };
    try {
      check(); setRetainedDraftError(null);
      const { turn, task } = await readTurn();
      const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(source.taskId, signal), source.taskId); check();
      if (snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion
        || !displaySame(turn, (await readTurn()).turn)) throw Error('AI_REVISION_CONFLICT');
      check();
      const requested: OriginalTurnVisit = { capabilityScope, conversationId: source.conversationId, admissionKey: source.admissionKey,
        taskId: source.taskId, turnId: turn.turnId, runId: task.runId, capabilityVersion: turn.capabilityVersion,
        inputRef: turn.original.inputRef, requestHash: turn.requestHash, view: 'draft', source, returnTo: { admissionKey, taskId } };
      requestedTurnVisits.set(session, requested);
      try {
        await navigate(conversationWorkbenchPath(capability, source.conversationId, source.admissionKey, source.admissionOnly ? undefined : source.taskId));
      } catch (error) {
        if (requestedTurnVisits.get(session) === requested) requestedTurnVisits.delete(session);
        throw error;
      }
    } catch (error) {
      const denied = conversationReadAccessDenied(error, false);
      if (denied) contextDraft.discardRetainedTaskDraft?.(source);
      if (current()) setRetainedDraftError({ visit, kind: denied ? 'denied' : error instanceof OriginalConversationMaterialErased ? 'erased' : 'unavailable' });
      throw error;
    } finally { if (originalTurnRead.current === pending) originalTurnRead.current = null; }
  };
  const viewingRetainedDraft = linkedTurn?.view === 'draft' && verifiedTurnVisit === visit && selected;
  const returnError = failedTurnReturn === visit ? en ? 'Could not return. Try again to reopen the original location.'
    : '暂时无法返回，请重试打开原定位。' : undefined;
  const linkedTurnReturn = linkedTurn && <Button htmlType="button" size="small" variant="outlined"
    disabled={operator.active.running || !operator.current()} onClick={() => void returnFromOriginalTurn()}>{turnReturnLabel}</Button>;
  const returnToCurrentConversation = linkedTurnReturn ?? (canReturnToConversation && <Button htmlType="button" size="small" variant="outlined"
    disabled={operator.active.running || operator.readingOriginal || !operator.current()}
    onClick={returnToConversation}>{turnReturnLabel}</Button>);
  useLayoutEffect(() => {
    const requested = visit.requested;
    const returning = requested?.view === 'return' && verifiedTurnVisit === visit && selected;
    if (!requested || !viewingRetainedDraft && !returning) return;
    const frame = requestAnimationFrame(() => {
      const live = latest.current;
      if (liveVisit.current !== visit || requestedTurnVisits.get(session) !== requested || session.aborted || document.hidden
        || !live.current() || live.readingOriginal || live.active.native?.taskRead
        || !live.matchesWorkbenchLocation(requested.conversationId, visit.admissionKey, visit.taskId)) return;
      requestedTurnVisits.delete(session);
      const target = requested.view !== 'return' ? retainedDraftReturn.current
        : requested.from === 'files' ? draftFilesSection.current : requested.from === 'draft' ? retainedDraftsRegion.current : null;
      if (target?.isConnected && !target.closest('[hidden], [inert]') && target.ownerDocument.activeElement === target.ownerDocument.body) {
        target.focus({ preventScroll: true }); target.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [viewingRetainedDraft, verifiedTurnVisit, selected, operator.readingOriginal, displayedFrame, visit, session]);
  const openTurnFiles = (origin: Element) => {
    const live = latest.current, frame = live.active.native, turn = frame?.turn;
    if (!canLocateTurnFiles || !frame || frame !== displayedFrame || !frame.snapshot || !turn?.task || frame.taskRead
      || !live.current() || live.readingOriginal || !live.matchesWorkbenchLocation(frame.conversationId, admissionKey, taskId)) return;
    setFilesNavigation({ owner: live.draftFileLocation, conversationId: frame.conversationId,
      admissionKey: turn.admissionKey, turnId: turn.turnId, taskId: turn.task.taskId, runId: turn.task.runId,
      originalInputRef: turn.original.inputRef, requestHash: turn.requestHash,
      observationKey: taskCenterSnapshotKey(frame.snapshot), origin, opening: !controls.open });
    if (!controls.open) controls.toggle();
  };
  useEffect(() => {
    const requested = visit.requested, turn = displayedFrame?.turn;
    if (requested?.view !== 'files' || verifiedTurnVisit !== visit || !canLocateTurnFiles || liveVisit.current !== visit
      || !operator.current() || currentSessionSignal() !== session || requestedTurnVisits.get(session) !== requested) return;
    requestedTurnVisits.delete(session);
    if (!displayedFrame || !matchesNativeReply(requested, displayedFrame.conversationId, turn)) return;
    opened.current = operator.activeId;
    openTurnFiles(document.body);
  }, [visit, verifiedTurnVisit, canLocateTurnFiles, displayedFrame, controls.open]);
  const openDraftTurnFiles = (origin: Element) => {
    const live = latest.current, scope = live.draftFiles?.scope, frame = live.active.native;
    if (scope && frame?.conversationId === scope.conversationId && frame.turn?.admissionKey === scope.admissionKey) openTurnFiles(origin);
  };
  const draftScope = operator.draftFiles?.scope;
  const [draftFilesTurnIssue, setDraftFilesTurnIssue] = useState<{
    visit: typeof visit; scope: NonNullable<typeof draftScope>; kind: DraftFilesTurnIssue;
  } | null>(null);
  const canLocateDraftTurnFiles = canLocateTurnFiles && !!draftScope && displayedFrame?.conversationId === draftScope.conversationId
    && displayedFrame.turn?.admissionKey === draftScope.admissionKey;
  const draftFiles = operator.draftFiles;
  const checkDraftFilesTurn = aiConversationOriginalFilesApi && capability && visible && selected && draftScope && draftFiles
    && displayedFrame?.conversationId === draftScope.conversationId
    && draftFiles.items.some(item => item.attempt)
    ? async () => {
      const api = aiConversationOriginalFilesApi, owner = operator.draftFileLocation;
      const scene = operator.capability.nativeScene;
      const controller = new AbortController(), signal = AbortSignal.any([controller.signal, session]);
      const pending = { controller, files: api };
      const presenting = () => {
        const live = latest.current;
        return originalTurnRead.current === pending && originalFilesPort.current === api
          && liveVisit.current === visit && currentSessionSignal() === session
          && !signal.aborted && !document.hidden && live.current() && !live.readingOriginal && !live.active.running
          && live.draftFileLocation === owner && !live.draftFileWork
          && live.matchesWorkbenchLocation(draftScope.conversationId, admissionKey, taskId);
      };
      if (originalTurnRead.current) throw Error('AI_BUSY');
      if (originalFilesPort.current !== api) throw Error('AI_SCOPE_CHANGED');
      originalTurnRead.current = pending;
      let unobserved = false;
      const check = () => { if (!presenting() || latest.current.draftFiles !== draftFiles) throw Error('AI_SCOPE_CHANGED'); };
      const reference = { draftVersion: draftScope.draftVersion, conversationId: draftScope.conversationId, admissionKey: draftScope.admissionKey };
      const readTurn = async () => {
        const result = await aiConversationsApi.admission(reference, signal); check();
        if (!validateAiConversationAdmissionDraft(result, reference)) throw Error('AI_RESOURCE_UNAVAILABLE');
        const turn = result.result;
        if (!turn) { unobserved = true; throw Error('AI_RESULT_UNKNOWN'); }
        if (turn.capabilityCode !== scene || turn.capabilityVersion !== capability.conversationScene?.version) throw Error('AI_SCOPE_CHANGED');
        if (turn.material === 'erased') throw new OriginalConversationMaterialErased();
        if (!turn.task) throw Error('AI_RESULT_UNKNOWN');
        return { turn, task: turn.task };
      };
      try {
        check(); setDraftFilesTurnIssue(null);
        const { turn, task } = await readTurn();
        const readTask = async () => {
          const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(task.taskId, signal), task.taskId); check();
          if (snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion) throw Error('AI_REVISION_CONFLICT');
          return taskCenterSnapshotKey(snapshot);
        };
        const basis = await readTask();
        const observation = await api.read({ ...reference, originalInputRef: turn.original.inputRef }, signal); check();
        if (!displaySame(turn, (await readTurn()).turn) || await readTask() !== basis) throw Error('AI_REVISION_CONFLICT');
        check();
        const matched = latest.current.observeDraftFilesFromTurn(draftFiles, turn, observation);
        if (!matched) {
          setDraftFilesTurnIssue({ visit, scope: draftScope, kind: 'unmatched' });
          throw Error('AI_RESULT_UNKNOWN');
        }
        if (canLocateDraftTurnFiles) return;
        if (!presenting()) throw Error('AI_SCOPE_CHANGED');
        const requested: OriginalTurnVisit = { capabilityScope, view: 'files', conversationId: reference.conversationId, admissionKey: reference.admissionKey,
          taskId: task.taskId, runId: task.runId, turnId: turn.turnId, capabilityVersion: turn.capabilityVersion,
          inputRef: turn.original.inputRef, requestHash: turn.requestHash, returnTo: { admissionKey, taskId } };
        requestedTurnVisits.set(session, requested);
        try {
          await navigate(conversationWorkbenchPath(capability, reference.conversationId, reference.admissionKey, task.taskId));
        } catch (error) {
          if (requestedTurnVisits.get(session) === requested) requestedTurnVisits.delete(session);
          throw error;
        }
      } catch (error) {
        const denied = conversationReadAccessDenied(error, false), erased = error instanceof OriginalConversationMaterialErased;
        if ((denied || erased) && !session.aborted && currentSessionSignal() === session) {
          for (const item of draftFiles.items) if (item.boundToOriginal) withdrawDraftAttachmentReceipt(item);
        }
        if (!presenting()) throw error;
        if (unobserved || erased) {
          setDraftFilesTurnIssue({ visit, scope: draftScope, kind: erased ? 'erased' : 'unobserved' });
          const live = latest.current, frame = live.active.native;
          if (erased && frame?.conversationId === reference.conversationId
            && frame.turn?.admissionKey === reference.admissionKey && frame.turn.material === 'retained')
            live.withholdOriginalMaterial(frame, 'admission');
          throw error;
        }
        if (denied) throw Error(en ? 'Access to the original files or turn changed. The upload references are retained.'
          : '原附件或轮次的读权已变化。原上传定位仍保留。');
        throw Error(en ? 'The original files and turn could not be verified. The draft and upload references are retained.'
          : '暂时无法核实附件和原轮次。草稿与上传定位仍保留。');
      } finally { if (originalTurnRead.current === pending) originalTurnRead.current = null; }
    } : undefined;
  const openTaskStage = (origin: Element, target?: NativeTaskStageNavigation['target']) => {
    const live = latest.current, frame = live.active.native, turn = frame?.turn;
    const selectedStage = target === 'control' ? controlStage : target === 'execution' ? executionStage
      : target === 'recovery' ? recoveryStage : stage;
    if (!visible || !selected || liveVisit.current !== visit || !origin.isConnected || live.readingOriginal
      || !selectedStage || !frame || frame !== displayedFrame || !frame.snapshot || !turn?.task || turn.material !== 'retained'
      || frame.taskRead || !live.current() || target === 'control' && !live.taskGuiControl?.active()
      || taskWorkspaceStage(frame, target, live.taskGuiControl?.snapshot())?.key !== selectedStage.key) return;
    setStageNavigation({ owner: live.draftFileLocation, conversationId: frame.conversationId,
      admissionKey: turn.admissionKey, turnId: turn.turnId, taskId: turn.task.taskId, runId: turn.task.runId,
      observationKey: taskCenterSnapshotKey(frame.snapshot), stageKey: selectedStage.key, target, origin, opening: !controls.open });
    if (!controls.open) controls.toggle();
  };
  const focusDraftSection = (section: HTMLDivElement | null) => {
    if (!section || !operator.current() || operator.active.running) return;
    section.focus({ preventScroll: true }); section.scrollIntoView({ block: 'nearest' });
  };
  const reload = () => conversationId && operator.capability.nativeScene
    ? openSelected(operator, operator.capability.nativeScene) : operator.readOriginal();
  const pendingSubmission = operator.pendingSubmissionCount;
  const switchingBlocked = !visible || !operator.current() || operator.active.running || operator.readingOriginal
    || !!operator.draftFileWork || !onConversationChange;
  const conversations = useRentalAssistantConversations({ capability, isCapabilityCurrent, onConversationChange: (row, point) => {
    const id = row.conversationId;
    const live = latest.current;
    if (liveVisit.current !== visit || !live.current() || live.readingOriginal || live.active.running || live.draftFileWork
      || live.activeId !== operator.activeId || switchingBlocked || !id) return;
    if (point && row.status === 'active' && row.revision === point.revision && capability && id !== conversationId) {
      void navigate(conversationWorkbenchPath(capability, id, point.admissionKey, point.taskId));
    } else if (id === conversationId && !admissionKey && !taskId) void reload().catch(() => undefined);
    else onConversationChange?.(id);
  } });
  const newChat = () => {
    const live = latest.current;
    if (!conversationId || switchingBlocked || !live.current() || liveVisit.current !== visit || live.activeId !== operator.activeId
      || live.draftClearReason() !== null || live.readingOriginal || session.aborted || currentSessionSignal() !== session) return;
    // Both the composer and result workspace use the same confirmation.
    live.createConversation();
  };
  const overview = controlStage ?? stage;
  const historyPanel = <details key={visit.locationKey} style={{ maxHeight: '32dvh', overflowY: 'auto' }}>
    <summary>{en ? 'Conversations with this assistant' : '此助手的对话'}</summary>
    <div className="panel-toolbar">
      {conversationId && <Button htmlType="button" size="small" variant="outlined"
        disabled={switchingBlocked || operator.draftClearReason() !== null} onClick={newChat}>
        {en ? 'New conversation' : '新对话'}</Button>}
      {(['active', 'archived'] as const).map(status => <Button key={status} htmlType="button" size="small" variant="outlined"
        aria-pressed={conversations.status === status} disabled={switchingBlocked || conversations.state === 'loading'}
        onClick={() => void conversations.read(status)}>{status === 'active'
          ? en ? 'Recent conversations' : '最近对话' : en ? 'Archived' : '已归档'}</Button>)}
    </div>
    <p className="operator-caption">{operator.draftClearReason() === 'unknown'
      ? en ? 'Check the original submission or upload before starting a new conversation.' : '请先核对原提交或上传，再开始新对话。'
      : en ? 'Switching conversations keeps each draft separate. Starting over requires confirmation before clearing edits.'
        : '切换对话时分别保留草稿。新建对话前，须确认是否清空当前编辑。'}</p>
    {conversations.state === 'loading' && <p role="status">{en ? 'Reading conversations…' : '正在读取对话…'}</p>}
    {conversations.state === 'denied' && <p role="status">{en ? 'Conversation access changed.' : '对话读取权限已变化。'}</p>}
    {conversations.state === 'error' && <p role="status">{en ? 'Could not read conversations. Select the list again.' : '暂时无法读取，请重新选择对话列表。'}</p>}
    {conversations.state === 'timeout' && <p role="status">{en ? 'Read timed out. Select the list again.' : '读取超时，请重新选择对话列表。'}</p>}
    {conversations.state === 'ready' && !conversations.items.length && <p role="status">{en ? 'No conversations in this view.' : '此列表暂无对话。'}</p>}
    {conversations.items.map(row => <div key={row.conversationId} className="panel-toolbar">
      <span>{new Date(row.updatedAt).toLocaleString(locale)} · {en ? 'Revision' : '修订'} {row.revision}</span>
      {!conversations.matchesTemplate(row) ? <span>{en ? 'Assistant version changed' : '助手版本已变化'}</span>
        : <Button htmlType="button" size="small" variant="outlined" disabled={switchingBlocked}
          onClick={() => conversations.open(row)}>
          {row.conversationId === conversationId && !admissionKey && !taskId ? en ? 'Refresh this conversation' : '重读本对话'
            : row.status === 'archived' ? en ? 'View archive' : '查看归档' : en ? 'Resume' : '继续办理'}</Button>}
    </div>)}
    {conversations.next && <Button htmlType="button" size="small" variant="outlined" disabled={switchingBlocked}
      onClick={() => void conversations.read(conversations.status, true)}>{en ? 'Load more' : '读取更多'}</Button>}
  </details>;
  const submissionCheck = pendingSubmission && !operator.stoppedReply ? <Alert type="info"
    title={pendingSubmission === 1 ? en ? 'Previous submission needs verification' : '上次提交待核对'
      : en ? 'Several submissions need verification' : '多条提交待核对'}
    description={pendingSubmission === 1 ? undefined : en ? 'Check each original submission separately.' : '请逐条核对原提交。'}
    action={pendingSubmission === 1 ? <ActionButton type="button" variant="secondary" disabled={operator.active.running}
      pending={operator.readingOriginal} pendingLabel={en ? 'Checking…' : '正在核对…'}
      successLabel={en ? 'Original submission found' : '已读取原提交定位'}
      label={en ? 'Check previous submission' : '核对上次提交'} onAction={() => operator.recoverPendingSubmission()} />
      : <div className="panel-toolbar">{operator.pendingSubmissionIds.map((id, index) => <ActionButton key={id}
        type="button" variant="secondary" disabled={switchingBlocked}
        label={en ? `Check submission ${index + 1}` : `核对原提交 ${index + 1}`}
        onAction={() => operator.recoverPendingSubmission(id)} />)}</div>} /> : null;
  return <>
    <AgentWorkspaceNavigationPortal><StandardConversationNavigation conversations={conversations} disabled={switchingBlocked} /></AgentWorkspaceNavigationPortal>
    {conversationId && !selected ? <Alert type={operator.originalLocationUnavailable ? 'warning' : 'info'}
      title={operator.originalLocationUnavailable ? en ? 'Original task location unavailable' : '原任务定位已不可用'
        : en ? 'Read the original conversation to continue' : '读取原对话后继续'}
      description={returnError || operator.notice || (en ? 'Its original task and results must be verified before sending another message.' : '需要先核实原任务及结果，不能在未核实的定位下发送新消息。')}
      action={<div className="panel-toolbar">
        {operator.originalLocationUnavailable ? linkedTurnReturn ?? <Button onClick={() => {
          if (liveVisit.current === visit) navigate('/agent', { replace: true });
        }}>{en ? 'Return to workbench' : '返回工作台'}</Button> : <>
          <ActionButton variant="secondary" disabled={operator.active.running} pending={operator.readingOriginal}
            label={en ? 'Read original conversation' : '读取原对话'} onAction={reload} />
          {linkedTurnReturn}
        </>}
      </div>} /> : <AiChat className="operator-archive-chat platform-agent-chat"
      store={{ chats: operator.chats, setChats: operator.setChats, activeId: operator.activeId, objectUrls: operator.objectUrls,
        setActiveId: operator.selectConversation }} historyConversationIds={operator.capabilityThreads.map(thread => thread.id)}
      respond={(messages, options) => operator.respond(messages, options, visible)} autoPlay={false} models={modelChoices} defaultModel={selectedModel}
      onModelChange={model => models.choose(model.id)}
      suggestions={[]} disabled={!operator.enabled} greeting={operator.capability.description}
      placeholder={en ? 'Describe the goal and constraints…' : '描述目标及需要遵守的条件…'}
      host={{ header: false, scope: selectionLabel || (en ? 'Original task' : '原任务'), modelMenu: en ? 'Authorized models and policy' : '获准模型与组织策略',
        composerControls: <>{historyPanel}{submissionCheck}<ConversationReplyStopped />
          {overview && selected && !operator.readingOriginal && !operator.active.running && <div className="panel-toolbar">
            <span className="operator-caption">{overview.notice[en ? 1 : 0]}</span>
            <Button htmlType="button" size="small" variant="outlined" disabled={!operator.current()}
              onClick={event => openTaskStage(event.currentTarget, controlStage ? 'control' : undefined)}>
              {overview.action[en ? 1 : 0]}</Button>
          </div>}
          {!!retainedDrafts.length && <div className="panel-toolbar" role="group" ref={retainedDraftsRegion} tabIndex={-1}
            aria-label={en ? 'Original task drafts' : '原任务草稿'}>
            {retainedDrafts.map(source => <ActionButton key={JSON.stringify([source.admissionKey, source.taskId, source.admissionOnly])}
              variant="secondary" disabled={operator.active.running || operator.readingOriginal || !!operator.draftFileWork}
              label={retainedDrafts.length === 1 ? en ? 'Open original task draft' : '查看原任务草稿'
                : en ? `Open ${source.admissionOnly ? 'turn' : 'task'} draft · ${source.taskId}`
                  : `查看${source.admissionOnly ? '轮次' : '任务'}草稿 · ${source.taskId}`}
              pendingLabel={en ? 'Checking the original task…' : '正在核对原任务…'}
              successLabel={en ? 'Original task verified' : '原任务已核实'} onAction={() => openRetainedTaskDraft(source)} />)}
          </div>}
          {retainedDraftError?.visit === visit && <p className="operator-caption" role="status">{retainedDraftError.kind === 'denied'
            ? en ? 'Access to the original task was withdrawn. Your current draft is still here.' : '原任务读权已撤回，当前草稿仍保留。'
            : retainedDraftError.kind === 'erased'
              ? en ? 'The original turn content was erased. Its draft cannot be opened. Unsent input is retained.' : '原轮次正文已清理，无法打开该轮次的草稿。未发送输入仍保留。'
              : en ? 'The original task could not be verified. Both drafts are retained.' : '暂时无法核实原任务，两份草稿仍保留。'}</p>}
          {draft && typeof editedGoalTaskId === 'string' && <p className="operator-caption" role="status">
            {en ? `Editing a draft from original task ${editedGoalTaskId}. Review the new input before submitting it.`
              : `正在编辑来自原任务 ${editedGoalTaskId} 的草稿。请核对新输入后再提交。`}</p>}
          {viewingRetainedDraft ? <div className="panel-toolbar" ref={retainedDraftReturn}
            tabIndex={-1} role="group" aria-label={en ? 'Original task draft' : '原任务草稿'}>
            <p className="operator-caption">{en ? 'Viewing the original task’s draft.' : '正在查看原任务草稿。'}</p>
            {returnToCurrentConversation}
          </div> : returnToCurrentConversation}
          {returnError && <p className="operator-caption" role="status">{returnError}</p>}
          {displayedFrame?.startExecution && !operator.readingOriginal && !operator.active.running && <ConversationExecutionStatus
            originalAction={executionStage ? { label: executionStage.action[en ? 1 : 0], open: origin => openTaskStage(origin, 'execution') } : undefined}
            execution={displayedFrame.startExecution.value} current={() => {
              const now = latest.current;
              return !!visible && selected && liveVisit.current === visit && now.current()
                && now.activeId === operator.activeId && now.active.native === displayedFrame
                && !now.readingOriginal && !now.active.running && !displayedFrame.taskRead && !displayedFrame.historical
                && !!displayedFrame.snapshot && displayedFrame.startExecution?.taskBasis === taskCenterSnapshotKey(displayedFrame.snapshot)
                && now.matchesWorkbenchLocation(displayedFrame.conversationId, admissionKey, taskId);
            }} />}
          <ConversationGoalContext field={goalField} onOpen={(origin, field) => {
            const live = latest.current;
            if (liveVisit.current !== visit || !live.current() || live.readingOriginal || !origin.isConnected
              || (field && live.sendBlocker(draft)?.reason !== field)) return;
            setGoalNavigation({ owner: live.draftFileLocation, origin, opening: !controls.open, field });
            if (!controls.open) controls.toggle();
          }} />{operator.capability.nativeScene === 'quote_clarification' && <div ref={deliverableSection} tabIndex={-1}
          aria-label={en ? 'Goal deliverable' : '本次交付选择'}><QuoteDeliverableControl /></div>}
          {operator.draftFilesEnabled && <div ref={draftFilesSection} tabIndex={-1} role="group" aria-label={en ? 'Draft attachments' : '草稿附件'}>
            <ConversationDraftAttachments onOpenOriginalFiles={canLocateDraftTurnFiles ? openDraftTurnFiles : undefined}
              onCheckOriginalTurn={checkDraftFilesTurn}
              originalTurnIssue={draftFilesTurnIssue?.visit === visit && draftFilesTurnIssue.scope === draftScope
                ? draftFilesTurnIssue.kind : undefined} /></div>}
          {canLocateTurnFiles && <Button htmlType="button" size="small" variant="outlined" disabled={!operator.current()}
            onClick={event => openTurnFiles(event.currentTarget)}>{en ? 'Files from this turn' : '本轮附件'}</Button>}
          {mismatchedGuiReturn && <p className="operator-caption" role="status">{en
            ? 'The previous return location changed. You can verify results from the current turn.'
            : '上次返回定位已变化，可从当前原轮次重新核对成果。'}</p>}
          {sendIssue && ['original', 'locator', 'conversation', 'task'].includes(sendIssue.reason) && <ActionButton type="button" variant="secondary" disabled={operator.active.running || operator.readingOriginal}
            label={en ? 'Check original turn' : '核对原轮次'} onAction={reload} />}
          {recoveryStage && executionStage?.focus !== 'recovery' && <Button htmlType="button" size="small" variant="outlined"
            disabled={!operator.current() || operator.readingOriginal} onClick={event => openTaskStage(event.currentTarget, 'recovery')}>
            {recoveryStage.action[en ? 1 : 0]}</Button>}
          {sendIssue?.reason === 'files' && operator.draftFilesEnabled && <Button htmlType="button" size="small" variant="outlined"
            onClick={() => focusDraftSection(draftFilesSection.current)}>{en ? 'Review draft attachments' : '处理草稿附件'}</Button>}
          {sendIssue?.reason === 'deliverable' && <Button htmlType="button" size="small" variant="outlined"
            onClick={() => focusDraftSection(deliverableSection.current)}>{en ? 'Choose the deliverable' : '选择本次交付'}</Button>}
          {sendIssue?.reason === 'model' && models.status !== 'loading' && <ActionButton type="button" variant="secondary"
            disabled={operator.active.running || !operator.current()} label={en ? 'Refresh available models' : '刷新获准模型'} onAction={models.read} />}
          {canConfigureModels && <Button htmlType="button" size="small" variant="outlined"
            disabled={operator.active.running || operator.readingOriginal || !operator.current()} onClick={openModelSettings}>
            {en ? 'Open model service settings' : '打开模型服务设置'}</Button>}
          {canConfigureModels && settingsReturnUnavailable === visit && <div className="panel-toolbar">
            <p className="operator-caption" role="status">{en ? 'The original task return is unavailable.' : '原任务返回入口暂不可用。'}</p>
            <ActionButton type="button" variant="secondary" disabled={operator.active.running || operator.readingOriginal}
              label={en ? 'Check original turn' : '核对原轮次'} onAction={reload} />
          </div>}
          {sendIssue?.message && operator.notice && operator.notice !== sendIssue.message
            && <p className="operator-caption" role="status">{operator.notice}</p>}
          <ConversationDraftClear draft={draft} contextDraft={contextDraft} /></>,
        selectedModel, onModelMenuOpen: () => { void models.read().catch(() => undefined); },
        pendingReplyModel: { id: 'original-model-pending', name: en ? 'Call information pending' : '调用信息待核对' },
        modelActions: <>{modelNotice && <p className="operator-caption" role="status">{modelNotice}</p>}
          {models.candidates.length > 0 && <p className="operator-caption">{policyLabel}</p>}
          <ActionButton role="menuitem" variant="secondary" disabled={models.status === 'loading' || operator.active.running || !operator.current()}
            label={en ? 'Refresh model list' : '刷新模型列表'} onAction={models.read} /></>,
        notice: (sendIssue?.reason === 'model' ? modelNotice || sendIssue.message : sendIssue?.message) || operator.notice || modelNotice || (en ? 'Uses the original conversation and task. Business changes require their original approval.'
          : '使用原会话和任务；业务变更仍经过原审批与业务校验。'),
        maxInputLength: operator.capability.nativeScene === 'quote_clarification' ? AI_QUOTE_GOAL_LIMITS.goalCharacters : 4000,
        preserveInput: true, modelLocked: operator.active.running || models.status !== 'ready' && models.status !== 'invalid',
        attachments: false, composer: { value: draft, onChange: onDraftChange, retainUntilReply: true },
        editAsDraft: { label: en ? 'Edit as draft' : '编辑为草稿',
          conflict: en ? 'Finish or clear the unsent text and conditions before editing this message.' : '请先处理或清空未发送的正文和条件，再编辑这条消息。',
          accept: takeGoalIntoDraft },
        readingPosition, readingKey, verifiedReply, readReplyLabel, focusReply: replyFocus,
        receptionLabels: { stop: en ? 'Stop receiving' : '停止接收', latest: en ? 'Go to latest message' : '回到最新消息',
          stopped: en ? 'Reception stopped. Task cancellation is not confirmed.' : '已停止接收，原任务是否取消仍以任务记录为准。' },
        canCopyMessage: message => {
          const live = latest.current;
          return liveVisit.current === visit && live.activeId === operator.activeId && live.current()
            && (message.role === 'user' ? live.canUseChatInput(message) : !!live.visibleReference(message));
        },
        canSend: operator.canSend, sendAvailable: operator.sendAvailable, onRetry: readReply, onReplyStarted: operator.registerReply,
        onStop: operator.stopReceiving, receptionActive: operator.receivingReply === 'watching',
        renderText: (message, body) => {
          const snapshot = operator.replyTaskSnapshot(message);
          const progress = snapshot && <NativeTaskReplyProgress snapshot={snapshot}
            current={operator.taskObservation.status === 'watching' || operator.taskObservation.status === 'ended'} />;
          const liveText = operator.liveTextFor(message);
          if (liveText) return <>{progress}<div className="chat-markdown">
            <p className="chat-state-label" role="status">{en ? 'Generating · provisional' : '生成中 · 待核实'}</p>
            <p dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{liveText}</p>
          </div></>;
          const frame = operator.active.native, turn = frame?.turn, task = turn?.task;
          const receiptSteps = snapshot && task ? snapshot.steps.filter(step => step.kind === 'confirmation' && step.runId === task.runId
            && step.status !== 'pending' && step.status !== 'running') : [];
          const receiptStep = receiptSteps.length === 1 ? receiptSteps[0] : undefined;
          const receiptAction = visible && selected && snapshot && frame && turn && task && receiptStep && <Button htmlType="button"
            size="small" variant="outlined" onClick={event => {
              const live = latest.current, verified = live.replyTaskSnapshot(message), origin = event.currentTarget;
              const observationKey = taskCenterSnapshotKey(snapshot);
              if (liveVisit.current !== visit || !live.current() || live.readingOriginal || live.active.native !== frame
                || !verified || taskCenterSnapshotKey(verified) !== observationKey || !origin.isConnected) return;
              const opening = !controls.open;
              setStageNavigation({ owner: live.draftFileLocation, conversationId: frame.conversationId,
                admissionKey: turn.admissionKey, turnId: turn.turnId, taskId: task.taskId, runId: task.runId, observationKey, origin, opening,
                receipt: { runId: receiptStep.runId, stepId: receiptStep.stepId, stepRevision: receiptStep.revision } });
              if (opening) controls.toggle();
            }}>{en ? 'Check this turn’s original receipt' : '核对本轮原收据'}</Button>;
          const reference = operator.visibleReference(message);
          if (!reference) return progress || receiptAction ? <>{progress}{body}
            {receiptAction && <div className="panel-toolbar">{receiptAction}</div>}</> : body;
          const observed = frame?.result;
          const resultId = reference.source.kind === 'model_result' ? reference.source.resultId : undefined;
          const matching = frame?.snapshot && resultId && observed?.status === 'observed' && observed.result.status === 'available'
            && observed.result.taskId === reference.taskId && observed.result.runId === reference.runId && observed.result.resultId === resultId;
          const modelRevision = matching && observed.lineage.kind === 'model_control' ? observed.lineage.runSequence : undefined;
          const canOpenModelControls = matching && modelReplyControlsAvailable(frame) && !operator.active.running && operator.permitsTaskGuiDispatch();
          const navigateResult = (section: ConversationResultNavigation['section'], origin: Element) => {
            const live = latest.current, verified = live.visibleReference(message), currentFrame = live.active.native;
            const result = currentFrame?.result, turn = currentFrame?.turn, snapshot = currentFrame?.snapshot;
            if (liveVisit.current !== visit || !live.current() || live.readingOriginal || currentFrame !== frame
              || !currentFrame || !turn || !snapshot || !origin.isConnected
              || verified?.source.kind !== 'model_result' || verified.taskId !== reference.taskId
              || snapshot.taskId !== verified.taskId || snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion
              || verified.runId !== reference.runId || verified.source.resultId !== resultId
              || result?.status !== 'observed' || result.result.status !== 'available' || result.result.taskId !== verified.taskId
              || result.result.runId !== verified.runId || result.result.resultId !== resultId
              || section === 'sources' && result.result.sources.length === 0
              || section === 'model-controls' && (!modelReplyControlsAvailable(currentFrame) || live.active.running || !live.permitsTaskGuiDispatch())) return;
            const opening = !controls.open;
            setResultNavigation({ section, taskId: verified.taskId, runId: verified.runId, resultId: verified.source.resultId,
              conversationId: currentFrame.conversationId, admissionKey: turn.admissionKey, turnId: turn.turnId,
              observationKey: taskCenterSnapshotKey(snapshot), origin, opening });
            if (opening) controls.toggle();
          };
          return <>{progress}
            {matching && <TaskModelSummary result={observed.result} />}
            {modelRevision && <p className="chat-state-label">{en ? `Original model run ${modelRevision}` : `原模型运行 ${modelRevision}`}</p>}
            <VisibleObservationBoundary reference={reference} kind="text"
              ready={operator.current() && Boolean(message.content.trim())}>{body}</VisibleObservationBoundary>
            {(matching || receiptAction) && <div className="panel-toolbar">
              {matching && <><Button size="small" variant="outlined" onClick={event => navigateResult('answer', event.currentTarget)}>
                {en ? 'View original result' : '查看本条原成果'}</Button>
                {canOpenModelControls && <Button size="small" variant="outlined"
                  onClick={event => navigateResult('model-controls', event.currentTarget)}>{en ? 'Explanation and formatting' : '解释与排版'}</Button>}
                {observed.result.sources.length > 0 && <Button size="small" variant="outlined"
                  onClick={event => navigateResult('sources', event.currentTarget)}>{en ? 'View original sources' : '查看原依据'}</Button>}</>}
              {receiptAction}
            </div>}
          </>;
        } }} />}
    <AgentWorkspaceContentPortal>{reportAttention => (!conversationId || selected)
      ? <NativeOperatorWorkspace visible={controls.open} tabbed onAttention={reportAttention} resultNavigation={resultNavigation} goalNavigation={goalNavigation}
        guiReturn={guiReturn} onGuiReturnHandled={intent => forgetWorkbenchGuiReturn(session, intent)}
        onOpenHistoryReply={(source, current) => openHistoricalReply(source, current, true)}
        stageNavigation={stageNavigation} onStageNavigationHandled={handled => setStageNavigation(previous => previous === handled ? null : previous)}
        filesNavigation={filesNavigation} onFilesNavigationHandled={handled => setFilesNavigation(previous => previous === handled ? null : previous)}
        onGoalNavigationHandled={handled => setGoalNavigation(previous => previous === handled ? null : previous)} />
      : <Alert type="info" title={en ? 'Original work is not verified yet' : '原任务材料尚未核实'}
        description={en ? 'Read the original conversation before showing its results and review materials.' : '先读取原对话，再展示对应成果和审批材料。'} />}</AgentWorkspaceContentPortal>
  </>;
}

/** Reception resumes only the original Task's bounded read window. Neither
 * stopping nor continuing changes the Task or repeats its model request. */
function ConversationReplyStopped() {
  const operator = useOperator(), visible = useVisibleObservationHost(), { locale } = useLocale(), en = locale === 'en-US';
  const stopped = operator.stoppedReply, reception = operator.receivingReply;
  if (!visible || !operator.current()) return null;
  if (reception) return <Alert type="info" title={reception === 'watching'
    ? en ? 'Receiving original task updates' : '正在接收原任务进展'
    : en ? 'Original task reception has stopped' : '原任务接收已停止'}
    description={en ? 'Reads the same task and original receipts. It does not send another request or approve an action.'
      : '继续读取同一任务和原收据，不重新提交，也不代为批准。'}
    action={reception === 'watching' ? <Button htmlType="button" size="small" variant="outlined" onClick={operator.stopReceiving}>
      {en ? 'Stop receiving' : '停止接收'}</Button> : <ActionButton type="button" variant="secondary"
        disabled={!visible || !operator.current() || operator.active.running || operator.readingOriginal}
        label={en ? 'Check and continue receiving' : '核对并继续接收'} onAction={() => operator.continueReceiving()} />} />;
  if (!stopped) return operator.canReceiveCurrentReply && visible ? <ActionButton type="button" variant="secondary"
    disabled={!operator.current() || operator.readingOriginal || operator.active.running}
    label={en ? 'Receive the original reply' : '接收原回复'} pendingLabel={en ? 'Verifying…' : '正在核对…'}
    onAction={operator.receiveCurrentReply} /> : null;
  return <Alert type="info" title={en ? 'Stopped receiving this reply' : '已停止接收本次回复'}
    description={stopped.original === 'absent'
      ? en ? 'No original submission was observed. Your input is retained; review it before sending again.'
        : '尚未观察到原提交定位。输入仍保留，请核对后再手动发送。'
      : en ? 'Only browser reception stopped. Check the original submission and its current status. Your unsent input is retained.'
        : '浏览器接收已停止。请按原提交定位核对当前状态，未发送输入继续保留。'}
    action={stopped.original !== 'absent' ? <div className="panel-toolbar"><ActionButton type="button" variant="secondary"
      disabled={!visible || !operator.current() || operator.active.running || operator.readingOriginal}
      label={stopped.admission ? en ? 'Read this original reply again' : '重读本次原回复' : en ? 'Check the original submission' : '核对原提交'}
      pendingLabel={en ? 'Checking…' : '正在核对…'}
      onAction={() => operator.checkStoppedReply(stopped)} />
      {operator.canContinueReceiving && <ActionButton type="button" variant="secondary"
        disabled={!visible || !operator.current() || operator.active.running || operator.readingOriginal}
        label={en ? 'Continue receiving original results' : '继续接收原结果'} pendingLabel={en ? 'Verifying…' : '正在核对…'}
        onAction={() => operator.continueReceiving(stopped)} />}</div> : undefined} />;
}

/** The composer locates the original condition editor; it does not duplicate
 * a form or treat a retained business ID as current read authority. */
function ConversationGoalContext({ field, onOpen }: { field?: NativeGoalField; onOpen(origin: Element, field?: NativeGoalField): void }) {
  const operator = useOperator(), { locale } = useLocale(), en = locale === 'en-US';
  const frame = operator.active.native, scene = operator.capability.nativeScene;
  if (scene !== 'order_explanation' && scene !== 'opening_diagnosis') return null;
  const editable = frame ? frame.readyForNext === true && !frame.taskRead && !frame.requestedAdmissionKey : !operator.active.hasOriginal;
  if (!editable) return null;
  const questions = { status: ['订单状态', 'Order status'], fees: ['费用', 'Charges'], payments: ['支付与退款', 'Payments and refunds'], next_steps: ['下一步', 'Next steps'] } as const;
  const question = operator.orderQuestion && questions[operator.orderQuestion];
  const fields: Record<NativeGoalField, [string, string]> = {
    order: ['选择原订单', 'Choose the original order'], question: ['选择订单问题', 'Choose the order question'],
    sections: ['选择检查分区', 'Choose sections to check'],
  };
  const summary = scene === 'order_explanation'
    ? operator.orderId && question ? `${operator.orderId} · ${question[en ? 1 : 0]}`
      : en ? 'Choose an order and question before sending.' : '发送前选择原订单和本次问题。'
    : operator.openingSections.length ? en ? `${operator.openingSections.length} sections selected` : `已选择 ${operator.openingSections.length} 个检查分区`
      : en ? 'Choose the sections to check before sending.' : '发送前选择要检查的分区。';
  return <div className="panel-toolbar">
    <span className="operator-caption" style={{ overflowWrap: 'anywhere' }}>{summary}</span>
    <Button htmlType="button" size="small" variant="outlined" disabled={operator.active.running || operator.readingOriginal || !operator.current()}
      onClick={event => onOpen(event.currentTarget, field)}>{field ? fields[field][en ? 1 : 0] : en ? 'Edit goal conditions' : '编辑本次条件'}</Button>
  </div>;
}

/** Clear only the exact composer reviewed at the prompt. A changed draft or
 * location requires another confirmation; pending original operations survive. */
function ConversationDraftClear({ draft, contextDraft }: Pick<PlatformAgentChatProps, 'draft' | 'contextDraft'>) {
  const operator = useOperator(), visible = useVisibleObservationHost(), { locale } = useLocale(), en = locale === 'en-US';
  const fields = contextDraft?.read(), presentation = contextDraft?.presentation?.read();
  const material = useMemo(() => ({ draft, fields, presentation, location: operator.draftFileLocation }),
    [draft, fields, presentation, operator.draftFileLocation]);
  const latest = useRef(material); latest.current = material;
  const reason = operator.draftClearReason();
  const confirmation = useOriginalMaterialConfirmation(material, () => latest.current, () => Boolean(visible && contextDraft
    && operator.draftClearReason() === null && contextDraft.read() === fields && contextDraft.presentation?.read() === presentation));
  if (!contextDraft || !draft && !fields) return null;
  return <div>
    <ConfirmAction label={en ? 'Clear unsent draft' : '清空未发送草稿'} disabled={!visible || reason !== null}
      prompt={en ? 'Clear the unsent text, business conditions and draft files for this task? Existing tasks and uploaded files are not deleted.'
        : '清空当前任务未发送的文字、业务条件和草稿附件？已创建任务和已上传文件不会被删除。'}
      doneLabel={en ? 'Draft cleared' : '草稿已清空'} errorLabel={en ? 'Draft changed; review it again' : '草稿已变化，请重新确认'}
      onStateChange={confirmation.onStateChange} onConfirm={() => { confirmation.requireCurrent(); operator.clearGoalDraft(); }} />
    {reason === 'unknown' && <p className="operator-caption" role="status">{en
      ? 'Check the original submission or upload before clearing this draft.' : '请先核对原提交或原上传，再清空此草稿。'}</p>}
  </div>;
}

/** Sidebar projection only. Reading history never creates a conversation, and
 * its local list cannot authorize a send or provide a replacement operation. */
function StandardConversationNavigation({ conversations, disabled: blocked }: {
  conversations: ReturnType<typeof useRentalAssistantConversations>; disabled: boolean;
}) {
  const operator = useOperator(), controls = useAgentWorkspaceControls(), { setOpenMobile, state, isMobile } = useSidebar();
  const { locale } = useLocale(), en = locale === 'en-US';
  const { read, next, status } = conversations, reading = conversations.state === 'loading';
  const keyword = controls.navigationQuery?.trim().toLocaleLowerCase() ?? '';
  const matches = (label: string) => !keyword || label.toLocaleLowerCase().includes(keyword);
  const recent = en ? 'Capability conversations' : '本能力对话', archived = en ? 'Archived conversations' : '已归档对话';
  const more = en ? 'Read more conversations' : '读取更多对话';
  const active = operator.active.native?.conversationId;
  const rows = conversations.items.filter(conversations.matchesTemplate).map(row => ({ row, id: row.conversationId,
    title: `${operator.capability.name} · ${new Date(row.updatedAt).toLocaleString(locale)}` })).filter(row => matches(row.title));
  const expanded = isMobile || state === 'expanded';
  const hasMatches = expanded && (matches(recent) || matches(archived) || rows.length > 0 || Boolean(next && matches(more)));
  useEffect(() => { controls.reportNavigationMatches?.(hasMatches); return () => controls.reportNavigationMatches?.(false); },
    [controls.reportNavigationMatches, hasMatches]);
  const disabled = reading || blocked || !conversations.available;
  if (!expanded) return null;
  return <Highlight mode="parent" controlledItems value={active && rows.some(row => row.id === active) ? active : null}
    hover={false} click={false} containerClassName="rental-sidebar-navigation" className="rental-sidebar-route-highlight">
    <SidebarGroup className="agent-conversation-history"><SidebarMenu>
      {matches(recent) && <SidebarMenuItem><SidebarMenuButton disabled={disabled} tooltip={recent} data-sound="press"
        onClick={() => { void read(); }}><AnimatedIcon name="schedule" /><span>{reading ? en ? 'Reading…' : '读取中…' : recent}</span></SidebarMenuButton></SidebarMenuItem>}
      {matches(archived) && <SidebarMenuItem><SidebarMenuButton disabled={disabled} tooltip={archived} data-sound="press"
        onClick={() => { void read('archived'); }}><AnimatedIcon name="file" /><span>{archived}</span></SidebarMenuButton></SidebarMenuItem>}
      {rows.map(thread => <SidebarMenuItem key={thread.id}><HighlightItem value={thread.id} asChild><div className="rental-sidebar-route-target">
        <SidebarMenuButton tooltip={thread.title} disabled={disabled} isActive={active === thread.id} data-sound="page"
          aria-current={active === thread.id ? 'page' : undefined} onClick={() => {
            if (operator.current() && conversations.open(thread.row)) setOpenMobile(false);
          }}><AnimatedIcon name="messages" /><span>{thread.title}</span></SidebarMenuButton>
      </div></HighlightItem></SidebarMenuItem>)}
      {next && matches(more) && <SidebarMenuItem><SidebarMenuButton disabled={disabled} tooltip={more} data-sound="press"
        onClick={() => { void read(status, true); }}><AnimatedIcon name="refresh" /><span>{more}</span></SidebarMenuButton></SidebarMenuItem>}
    </SidebarMenu></SidebarGroup>
  </Highlight>;
}
