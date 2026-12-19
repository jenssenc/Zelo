/** 共享入口复用原聊天、会话消费者和成果控件，外壳持有导航/草稿/侧窗。
 * 标准能力须有当前目录及准确绑定；演示仍是独立虚构内存回放。 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AgentConversationIntro, AgentConversationSearch, AgentWorkspaceContentPortal, AgentWorkspaceNavigationPortal, agentCapabilityPath, useAgentWorkspaceControls, type PlatformAgentChatProps } from "@rental-os/platform-admin/application";
import { useLocale } from "@rental-os/platform-admin/locale";
import { useAgentConversationTaskReadRecorder, useAgentTaskNavigation } from '@rental-os/platform-admin/core';
import { ActionButton, Alert, AnimatedIcon, Button, ConfirmAction } from '@rental-os/platform-admin/ui';
import { SidebarGroup, SidebarMenu, SidebarMenuItem, SidebarMenuButton, useSidebar } from '@rental-os/platform-admin/source/components/animate-sidebar/runtime/sidebar';
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight';
import { corePageText } from '@rental-os/core-contracts';
import { CoreAiConversationPresetSchema } from '@rental-os/core-contracts/ai';
import { RENTAL_STANDARD_AI_SCENES, type RentalStandardAiPresetId } from '@rental-os/rental-core/ai';
import { VisibleObservationHost, useVisibleObservationHost } from '@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost';
import { VisibleObservationBoundary } from '@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationBoundary';
import { conversationReadAccessDenied } from '../ai-native/conversation-read-errors';
import { AI_CONVERSATION_DRAFT_VERSION, AI_QUOTE_GOAL_LIMITS } from '@rental-os/shared';
import { AiChat } from "./archive/ai-chat/AiChat";
import type { ChatModel, ChatRespond } from "./archive/ai-chat/chat-state";
import { NativeOperatorWorkspace, NativeTaskReplyProgress, taskWorkspaceStage,
  type NativeGoalContextNavigation, type NativeTaskStageNavigation, type NativeTurnFilesNavigation } from './NativeOperatorWorkspace';
import type { ConversationResultNavigation } from '../ai-native/ConversationResult';
import { QuoteDeliverableControl } from './QuoteDeliverableControl';
import { TaskModelSummary } from './TaskModelSummary';
import { ConversationDraftAttachments } from './ConversationDraftAttachments';
import { ConversationExecutionStatus } from '../ai-native/ConversationExecutionStatus';
import { OperatorProvider, useOperator, type OperatorWorkbenchBinding } from './OperatorContext';
import { agentModelMenu, AgentConversationHistory, type AgentHistoryProps, type AgentHistorySource } from '@rental-os/platform-admin/application';
import { OPERATOR_CAPABILITIES } from './capabilities';
import { useNavigate as useRentalNavigate, useOptionalRentalAssistantContext, useRentalAssistant } from '../host';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import { useOriginalMaterialConfirmation } from '../ai-native/useOriginalExecutionConfirmation';
import { taskCenterSnapshotKey } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import "./archive-adapter.css";

// 空模型数组会触发原组件的演示模型回退；显式不可用项只说明状态，不能作为可执行模型。
const unavailableModels: ChatModel[] = [{ id: "unavailable", name: "暂无可用模型", note: "当前环境未接通模型服务" }];
const unavailableEnglishModels: ChatModel[] = [{ id: "unavailable", name: "No model available", note: "Model service is not connected" }];
const unavailable: ChatRespond = async function* () { throw new Error("当前环境未接通 Agent 执行"); };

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
        language: locale,
        header: false,
        readOnly: true,
        scope: en ? "Demo" : "演示",
        emptyState: ({ send, disabled, hasDraft }) => <AgentConversationIntro
          title={en ? "Plan a multimodal shipment" : "规划一票多式联运"}
          description={en ? "Pick a scenario to follow the plan and review its draft in the results workspace." : "选择一个示例，跟进方案生成，在成果区核对并确认草稿。"}
          actions={demoSession.suggestions.map(suggestion => ({ id: suggestion.label, title: suggestion.label,
            description: suggestion.description, icon: suggestion.icon === 'search' ? 'report' : 'file',
            disabled: disabled || hasDraft, onSelect: () => send(suggestion.prompt ?? suggestion.label) }))} />,
        composerContext: <span className="agent-conversation-demo-note">{en ? "Demo shipment · DEMO-001" : "演示订单 · DEMO-001"}</span>,
        notice: en
          ? "Interactive demo. No model call or business change."
          : "交互演示，不调用真实模型或写入业务。",
        modelMenu: en ? "Demo mode" : "演示模式",
        modelLocked: true,
        demoSourceLinks: true,
        attachments: false,
        maxInputLength: 1000,
        preserveInput: false,
        canSend: demoSession.canSend ?? (() => false),
        sendAvailable: demoSession.canSend,
        onStop: demoSession.onStop,
      }}
    />;
  }
  const models = preview ? [{ id: "preview", name: en ? "Demo · No model call" : "演示 · 无模型调用", note: en ? "Fixed fictional conversation" : "固定虚构对话" }]
    : en ? unavailableEnglishModels : unavailableModels;
  const suggestedGoal = props.capability ? corePageText(props.capability.prompt, locale) : "";
  return <AiChat className="operator-archive-chat platform-agent-chat" autoPlay={false} initialMessages={preview ? [...preview.messages] : []}
    historyConversationIds={[]}
    respond={unavailable} models={models} defaultModel={models[0].id} suggestions={[]} disabled={Boolean(preview)}
    greeting={en ? home ? "What would you like to move forward?" : "What would you like to achieve?"
      : home ? "今天，想推进什么？" : "告诉我你要达成的目标"}
    placeholder={preview ? en ? "Read-only demo — use the results panel to continue" : "只读演示，请在右侧工作区继续体验" : en ? "Describe the outcome and any constraints…" : "描述你要完成的事情，以及需要遵守的条件…"}
    host={{ header: false, language: locale, readOnly: Boolean(preview), scope: preview ? en ? "Demo" : "演示" : en ? "Task goal" : "任务目标",
      emptyState: ({ fill, disabled, hasDraft }) => <AgentConversationIntro title={en ? "What would you like to accomplish?" : "想完成什么任务？"}
        description={props.capability ? corePageText(props.capability.description, locale) : undefined}
        actions={suggestedGoal && !preview ? [{ id: 'goal', title: en ? 'Use a suggested goal' : '填入目标示例', description: suggestedGoal,
          disabled: disabled || hasDraft, onSelect: () => { if (props.isCapabilityCurrent?.()) fill(suggestedGoal); } }] : []} />,
      composerContext: !preview && <AgentConversationSearch />,
      notice: preview ? en ? "Fictional playback. No real task or receipt is created." : "虚构回放，不创建真实任务或收据。" : en ? "Agent execution is not connected. Unsent input survives page navigation, but is not saved after refresh or sign-out."
      : "Agent 执行尚未接通。未发送输入在页面切换时保留，刷新或退出后不保存。", modelMenu: en ? "Available models" : "可用模型",
      modelLocked: true, attachments: false, maxInputLength: 4000, preserveInput: true, canSend: () => false, sendAvailable: () => false,
      composer: { value: draft, onChange: onDraftChange } }} />;
}

/** The original Assistant host supplies transport and identity. A metadata
 * mismatch stays unavailable instead of opening an unbound legacy dialogue. */
function StandardChatHost(props: PlatformAgentChatProps) {
  const host = useOptionalRentalAssistantContext();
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
    beginDraftHandoff: props.beginDraftHandoff, contextDraft: props.contextDraft };
  return <OperatorProvider workbench={workbench}><StandardConversationPage {...props} /></OperatorProvider>;
}

function StandardConversationPage(props: PlatformAgentChatProps) {
  const operator = useOperator();
  return <VisibleObservationHost surface="server_conversation" scopeKey={JSON.stringify([operator.identity, props.capability?.configuration,
    operator.activeId])} current={operator.current}><StandardConversationContents {...props} /></VisibleObservationHost>;
}

function StandardConversationContents({ conversationId, admissionKey, taskId, draft, onDraftChange, capability, contextDraft,
  onConversationChange }: PlatformAgentChatProps) {
  const operator = useOperator(), controls = useAgentWorkspaceControls(), visible = useVisibleObservationHost();
  const { currentSessionEpoch, currentSessionSignal, aiConversationOriginalFilesApi, APP_ROUTES, canAccessRoute } = useRentalAssistant();
  const recordTaskRead = useAgentConversationTaskReadRecorder(capability, RENTAL_AGENT_TASK_SOURCE_ID);
  const navigateBusiness = useRentalNavigate(), taskNavigation = useAgentTaskNavigation();
  const navigate = useNavigate(), { locale } = useLocale(), en = locale === 'en-US';
  const loaded = useRef<string | undefined>(undefined), opened = useRef<string | null>(null), latest = useRef(operator);
  const [resultNavigation, setResultNavigation] = useState<ConversationResultNavigation | null>(null);
  const [goalNavigation, setGoalNavigation] = useState<NativeGoalContextNavigation | null>(null);
  const [stageNavigation, setStageNavigation] = useState<NativeTaskStageNavigation | null>(null);
  const [filesNavigation, setFilesNavigation] = useState<NativeTurnFilesNavigation | null>(null);
  const draftFilesSection = useRef<HTMLDivElement>(null), deliverableSection = useRef<HTMLDivElement>(null);
  latest.current = operator;
  const selected = Boolean(conversationId && operator.matchesWorkbenchLocation(conversationId, admissionKey, taskId));
  useAssistantResumePoint({ capability, conversationId, admissionKey, taskId }, visible, selected);
  const displayedFrame = operator.active.native;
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
  useEffect(() => {
    // Defer the permitted read until commit, so StrictMode's rehearsal cannot
    // mark an aborted read as loaded. This effect never starts a model.
    const frame = requestAnimationFrame(() => {
      const current = latest.current, previous = loaded.current;
      loaded.current = conversationId;
      if (conversationId && current.capability.nativeScene) {
        if (!current.matchesWorkbenchLocation(conversationId, admissionKey, taskId))
          void current.openNative(conversationId, current.capability.nativeScene, admissionKey, taskId).catch(() => undefined);
      } else if (previous && current.native.frame(current.activeId)?.conversationId === previous) current.createConversation();
    });
    return () => cancelAnimationFrame(frame);
  }, [conversationId, admissionKey, taskId, operator.identity, operator.capability.id]);
  const hasUsefulWork = Boolean(operator.active.native?.turn || operator.active.hasOriginal && !operator.active.native?.readyForNext
    || operator.capability.nativeScene === 'order_explanation' || operator.capability.nativeScene === 'opening_diagnosis');
  useEffect(() => {
    if (hasUsefulWork && opened.current !== operator.activeId) {
      opened.current = operator.activeId; controls.ensureOpen?.();
    }
  }, [hasUsefulWork, operator.activeId, controls.ensureOpen]);
  const models = operator.models;
  const { modelNotice, policyNote, modelChoices, selectedModel, modelLocked } = agentModelMenu(models, en);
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
    navigateBusiness(modelSettings.path, { state: verifiedTask
      ? taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID, taskId: task.taskId }) : null });
  };
  const sendIssue = operator.sendBlocker(draft);
  const stage = displayedFrame?.turn?.material === 'retained' && displayedFrame.snapshot && !displayedFrame.taskRead
    ? taskWorkspaceStage(displayedFrame) : null;
  const canLocateTurnFiles = Boolean(aiConversationOriginalFilesApi && visible && selected && displayedFrame?.turn?.material === 'retained'
    && displayedFrame.turn.task && displayedFrame.snapshot && !displayedFrame.taskRead && !operator.readingOriginal
    && displayedFrame.snapshot.taskId === displayedFrame.turn.task.taskId
    && displayedFrame.snapshot.sceneCode === displayedFrame.turn.capabilityCode
    && displayedFrame.snapshot.sceneVersion === displayedFrame.turn.capabilityVersion);
  const canReturnToConversation = Boolean(onConversationChange && visible && selected && admissionKey && displayedFrame?.historical
    && displayedFrame.observation?.status === 'active' && displayedFrame.turn?.task && displayedFrame.snapshot && !displayedFrame.taskRead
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
  const openTaskStage = (origin: Element) => {
    const live = latest.current, frame = live.active.native, turn = frame?.turn;
    if (!stage || !frame || frame !== displayedFrame || !frame.snapshot || !turn?.task || turn.material !== 'retained'
      || frame.taskRead || !live.current() || taskWorkspaceStage(frame)?.key !== stage.key) return;
    setStageNavigation({ owner: live.draftFileLocation, conversationId: frame.conversationId,
      admissionKey: turn.admissionKey, turnId: turn.turnId, taskId: turn.task.taskId, runId: turn.task.runId,
      observationKey: taskCenterSnapshotKey(frame.snapshot), stageKey: stage.key, origin, opening: !controls.open });
    if (!controls.open) controls.toggle();
  };
  const focusDraftSection = (section: HTMLDivElement | null) => {
    if (!section || !operator.current() || operator.active.running) return;
    section.focus({ preventScroll: true }); section.scrollIntoView({ block: 'nearest' });
  };
  const reload = () => conversationId && operator.capability.nativeScene
    ? operator.openNative(conversationId, operator.capability.nativeScene, admissionKey, taskId) : operator.readOriginal();
  const pendingSubmission = operator.pendingSubmissionCount;
  const submissionCheck = pendingSubmission && !operator.stoppedReply ? <Alert type="info"
    title={pendingSubmission === 1 ? en ? 'Previous submission needs verification' : '上次提交待核对'
      : en ? 'Several submissions need verification' : '多条提交待核对'}
    description={pendingSubmission === 1 ? undefined : en ? 'Choose the original submission under Capability conversations.' : '请在「本能力对话」选择原提交。'}
    action={pendingSubmission === 1 ? <ActionButton type="button" variant="secondary" disabled={operator.active.running}
      pending={operator.readingOriginal} pendingLabel={en ? 'Checking…' : '正在核对…'}
      successLabel={en ? 'Original submission found' : '已读取原提交定位'}
      label={en ? 'Check previous submission' : '核对上次提交'} onAction={() => operator.recoverPendingSubmission()} /> : undefined} /> : null;
  return <>
    <AgentWorkspaceNavigationPortal><StandardConversationNavigation capability={capability} /></AgentWorkspaceNavigationPortal>
    {conversationId && !selected ? <Alert type={operator.originalLocationUnavailable ? 'warning' : 'info'}
      title={operator.originalLocationUnavailable ? en ? 'Original task location unavailable' : '原任务定位已不可用'
        : en ? 'Read the original conversation to continue' : '读取原对话后继续'}
      description={operator.notice || (en ? 'Its original task and results must be verified before sending another message.' : '需要先核实原任务及结果，不能在未核实的定位下发送新消息。')}
      action={operator.originalLocationUnavailable ? <Button onClick={() => navigate('/agent', { replace: true })}>
        {en ? 'Return to workbench' : '返回工作台'}</Button>
        : <ActionButton variant="secondary" disabled={operator.active.running} pending={operator.readingOriginal}
          label={en ? 'Read original conversation' : '读取原对话'} onAction={reload} />} /> : <AiChat className="operator-archive-chat platform-agent-chat"
      store={{ chats: operator.chats, setChats: operator.setChats, activeId: operator.activeId, objectUrls: operator.objectUrls,
        setActiveId: operator.selectConversation }} historyConversationIds={operator.capabilityThreads.map(thread => thread.id)}
      respond={(messages, options) => operator.respond(messages, options, visible)} autoPlay={false} models={modelChoices} defaultModel={selectedModel}
      onModelChange={model => models.choose(model.id)}
      suggestions={[]} disabled={!operator.enabled} greeting={operator.capability.description}
      placeholder={en ? 'Describe the goal and constraints…' : '描述目标及需要遵守的条件…'}
      host={{ header: false, language: locale, scope: en ? 'Original task' : '原任务', modelMenu: en ? 'Authorized models and policy' : '获准模型与组织策略',
        emptyState: ({ fill, disabled, hasDraft }) => <AgentConversationIntro title={en ? 'What would you like to accomplish?' : '想完成什么任务？'}
          description={operator.capability.description} actions={operator.capability.prompt ? [{ id: 'goal',
            title: en ? 'Use a suggested goal' : '填入目标示例', description: operator.capability.prompt,
            disabled: disabled || hasDraft, onSelect: () => { if (operator.current()) fill(operator.capability.prompt); } }] : []} />,
        composerContext: <AgentConversationSearch />,
        composerControls: <>{submissionCheck}<ConversationReplyStopped />
          {canReturnToConversation && <Button htmlType="button" size="small" variant="outlined"
            disabled={operator.active.running || operator.readingOriginal || !operator.current()}
            onClick={returnToConversation}>{en ? 'Return to the current conversation' : '返回当前对话'}</Button>}
          {displayedFrame?.startExecution && !operator.readingOriginal && !operator.active.running && <ConversationExecutionStatus
            execution={displayedFrame.startExecution.value} current={() => {
              const now = latest.current;
              return !!visible && now.current() && now.activeId === operator.activeId && now.active.native === displayedFrame
                && !now.readingOriginal && !now.active.running && !displayedFrame.taskRead && !displayedFrame.historical
                && !!displayedFrame.snapshot && displayedFrame.startExecution?.taskBasis === taskCenterSnapshotKey(displayedFrame.snapshot)
                && now.matchesWorkbenchLocation(displayedFrame.conversationId, admissionKey, taskId);
            }} />}
          <ConversationGoalContext onOpen={origin => {
          if (!operator.current()) return;
          setGoalNavigation({ owner: operator.draftFileLocation, origin, opening: !controls.open });
          if (!controls.open) controls.toggle();
        }} />{operator.capability.nativeScene === 'quote_clarification' && <div ref={deliverableSection} tabIndex={-1}
          aria-label={en ? 'Goal deliverable' : '本次交付选择'}><QuoteDeliverableControl /></div>}
          {operator.draftFilesEnabled && <div ref={draftFilesSection} tabIndex={-1} aria-label={en ? 'Draft attachments' : '草稿附件'}><ConversationDraftAttachments /></div>}
          {canLocateTurnFiles && <Button htmlType="button" size="small" variant="outlined" disabled={!operator.current()}
            onClick={event => openTurnFiles(event.currentTarget)}>{en ? 'Files from this turn' : '本轮附件'}</Button>}
          {sendIssue && ['original', 'locator', 'conversation', 'task'].includes(sendIssue.reason) && <ActionButton type="button" variant="secondary" disabled={operator.active.running || operator.readingOriginal}
            label={en ? 'Check original turn' : '核对原轮次'} onAction={reload} />}
          {sendIssue?.reason === 'original' && stage && <Button htmlType="button" size="small" variant="outlined"
            disabled={!operator.current() || operator.readingOriginal} onClick={event => openTaskStage(event.currentTarget)}>
            {stage.action[en ? 1 : 0]}</Button>}
          {sendIssue?.reason === 'files' && operator.draftFilesEnabled && <Button htmlType="button" size="small" variant="outlined"
            onClick={() => focusDraftSection(draftFilesSection.current)}>{en ? 'Review draft attachments' : '处理草稿附件'}</Button>}
          {sendIssue?.reason === 'deliverable' && <Button htmlType="button" size="small" variant="outlined"
            onClick={() => focusDraftSection(deliverableSection.current)}>{en ? 'Choose the deliverable' : '选择本次交付'}</Button>}
          {sendIssue?.reason === 'model' && models.status !== 'loading' && <ActionButton type="button" variant="secondary"
            disabled={operator.active.running || !operator.current()} label={en ? 'Refresh available models' : '刷新获准模型'} onAction={models.read} />}
          {canConfigureModels && <Button htmlType="button" size="small" variant="outlined"
            disabled={operator.active.running || operator.readingOriginal || !operator.current()} onClick={openModelSettings}>
            {en ? 'Open model service settings' : '打开模型服务设置'}</Button>}
          {sendIssue?.message && operator.notice && operator.notice !== sendIssue.message
            && <p className="operator-caption" role="status">{operator.notice}</p>}
          <ConversationDraftClear draft={draft} contextDraft={contextDraft} /></>,
        selectedModel, onModelMenuOpen: () => { void models.read().catch(() => undefined); },
        pendingReplyModel: { id: 'original-model-pending', name: en ? 'Call information pending' : '调用信息待核对' },
        modelActions: <>{policyNote && <p className="operator-caption">{policyNote}</p>}
          {modelNotice && <p className="operator-caption" role="status">{modelNotice}</p>}
          <ActionButton role="menuitem" variant="secondary" disabled={models.status === 'loading' || operator.active.running || !operator.current()}
            label={en ? 'Refresh model list' : '刷新模型列表'} onAction={models.read} /></>,
        notice: (sendIssue?.reason === 'model' ? modelNotice || sendIssue.message : sendIssue?.message) || operator.notice || modelNotice || (en ? 'Uses the original conversation and task. Business changes require their original approval.'
          : '使用原会话和任务；业务变更仍经过原审批与业务校验。'),
        maxInputLength: operator.capability.nativeScene === 'quote_clarification' ? AI_QUOTE_GOAL_LIMITS.goalCharacters : 4000,
        preserveInput: true, modelLocked: operator.active.running || modelLocked,
        attachments: false, composer: { value: draft, onChange: onDraftChange, retainUntilReply: true,
          settlement: contextDraft?.captureSubmittedText ? 'host' : undefined },
        editAsDraft: { label: en ? 'Edit as draft' : '编辑为草稿',
          conflict: en ? 'Finish or clear the unsent draft before editing this message.' : '请先处理或清空未发送的草稿，再编辑这条消息。' },
        originalReplyLabel: en ? 'Check original reply' : '核对原回复',
        canSend: operator.canSend, sendAvailable: operator.sendAvailable, onRetry: operator.retryOriginal, onReplyStarted: operator.registerReply, onStop: operator.stopReceiving,
        renderText: (message, body) => {
          const snapshot = operator.replyTaskSnapshot(message);
          const progress = snapshot && <NativeTaskReplyProgress snapshot={snapshot}
            current={operator.taskObservation.status === 'watching' || operator.taskObservation.status === 'ended'} />;
          const liveText = operator.liveTextFor(message);
          if (liveText) return <>{progress}<div className="chat-markdown">
            <p className="chat-state-label" role="status">{en ? 'Generating · provisional' : '生成中 · 待核实'}</p>
            <p dir="auto" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{liveText}</p>
          </div></>;
          const reference = operator.visibleReference(message);
          if (!reference) return progress ? <>{progress}{body}</> : body;
          const frame = operator.active.native, observed = frame?.result;
          const resultId = reference.source.kind === 'model_result' ? reference.source.resultId : undefined;
          const matching = frame && resultId && observed?.status === 'observed' && observed.result.status === 'available'
            && observed.result.taskId === reference.taskId && observed.result.runId === reference.runId && observed.result.resultId === resultId;
          const modelRevision = matching && observed.lineage.kind === 'model_control' ? observed.lineage.runSequence : undefined;
          const navigateResult = (section: ConversationResultNavigation['section'], origin: Element) => {
            const live = latest.current, verified = live.visibleReference(message), currentFrame = live.active.native;
            const result = currentFrame?.result;
            if (!currentFrame || verified?.source.kind !== 'model_result' || verified.taskId !== reference.taskId
              || verified.runId !== reference.runId || verified.source.resultId !== resultId
              || result?.status !== 'observed' || result.result.status !== 'available' || result.result.taskId !== verified.taskId
              || result.result.runId !== verified.runId || result.result.resultId !== resultId
              || (section === 'sources' ? result.result.sources.length === 0 : currentFrame.historical || live.active.running)) return;
            const opening = !controls.open;
            setResultNavigation({ section, taskId: verified.taskId, runId: verified.runId, resultId: verified.source.resultId, origin, opening });
            if (opening) controls.toggle();
          };
          return <>{progress}
            <VisibleObservationBoundary reference={reference} kind="text"
              ready={operator.current() && Boolean(message.content.trim())}>
              {matching && <TaskModelSummary result={observed.result} />}
              {modelRevision && <p className="chat-state-label">{en ? `Original model run ${modelRevision}` : `原模型运行 ${modelRevision}`}</p>}
              {body}
            </VisibleObservationBoundary>
            {matching && (!frame.historical && !operator.active.running || observed.result.sources.length > 0) && <div className="panel-toolbar">
              {!frame.historical && !operator.active.running && <Button size="small" variant="outlined"
                onClick={event => navigateResult('model-controls', event.currentTarget)}>{en ? 'Model operations' : '模型操作'}</Button>}
              {observed.result.sources.length > 0 && <Button size="small" variant="outlined"
                onClick={event => navigateResult('sources', event.currentTarget)}>{en ? 'View original sources' : '查看原依据'}</Button>}
            </div>}
          </>;
        } }} />}
    <AgentWorkspaceContentPortal>{reportAttention => (!conversationId || selected)
      ? <NativeOperatorWorkspace visible={controls.open} tabbed onAttention={reportAttention} resultNavigation={resultNavigation} goalNavigation={goalNavigation}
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
  if (reception) return <Alert type="info" title={reception === 'watching'
    ? en ? 'Receiving original task updates' : '正在接收原任务进展'
    : en ? 'Original task reception has stopped' : '原任务接收已停止'}
    description={en ? 'Reads the same task and original receipts. It does not send another request or approve an action.'
      : '继续读取同一任务和原收据，不重新提交，也不代为批准。'}
    action={reception === 'watching' ? <Button htmlType="button" size="small" variant="outlined" onClick={operator.stopReceiving}>
      {en ? 'Stop receiving' : '停止接收'}</Button> : <ActionButton type="button" variant="secondary"
        disabled={!visible || !operator.current() || operator.active.running || operator.readingOriginal}
        label={en ? 'Check and continue receiving' : '核对并继续接收'} onAction={() => operator.continueReceiving()} />} />;
  if (!stopped) return null;
  return <Alert type="info" title={en ? 'Stopped receiving this reply' : '已停止接收本次回复'}
    description={stopped.original === 'absent'
      ? en ? 'No original submission was observed. Your input is retained; review it before sending again.'
        : '尚未观察到原提交定位。输入仍保留，请核对后再手动发送。'
      : en ? 'The original task has not been cancelled. Calls or business work may still be in progress; verify the original result. Your unsent input is retained.'
        : '原任务没有因此取消；调用或业务仍可能在途，请核对原结果。未发送输入继续保留。'}
    action={stopped.original !== 'absent' ? <div className="panel-toolbar"><ActionButton type="button" variant="secondary"
      disabled={!visible || !operator.current() || operator.active.running || operator.readingOriginal}
      label={en ? 'Check the original submission' : '核对原提交'} pendingLabel={en ? 'Checking…' : '正在核对…'}
      successLabel={en ? 'Original observation read' : '已读取原观察'} onAction={() => operator.checkStoppedReply(stopped)} />
      {operator.canContinueReceiving && <ActionButton type="button" variant="secondary"
        disabled={!visible || !operator.current() || operator.active.running || operator.readingOriginal}
        label={en ? 'Continue receiving original results' : '继续接收原结果'} pendingLabel={en ? 'Verifying…' : '正在核对…'}
        onAction={() => operator.continueReceiving(stopped)} />}</div> : undefined} />;
}

/** The composer locates the original condition editor; it does not duplicate
 * a form or treat a retained business ID as current read authority. */
function ConversationGoalContext({ onOpen }: { onOpen(origin: Element): void }) {
  const operator = useOperator(), { locale } = useLocale(), en = locale === 'en-US';
  const frame = operator.active.native, scene = operator.capability.nativeScene;
  if (scene !== 'order_explanation' && scene !== 'opening_diagnosis') return null;
  const editable = frame ? frame.readyForNext === true && !frame.taskRead && !frame.requestedAdmissionKey : !operator.active.hasOriginal;
  if (!editable) return null;
  const questions = { status: ['订单状态', 'Order status'], fees: ['费用', 'Charges'], payments: ['支付与退款', 'Payments and refunds'], next_steps: ['下一步', 'Next steps'] } as const;
  const question = operator.orderQuestion && questions[operator.orderQuestion];
  const summary = scene === 'order_explanation'
    ? operator.orderId && question ? `${operator.orderId} · ${question[en ? 1 : 0]}`
      : en ? 'Choose an order and question before sending.' : '发送前选择原订单和本次问题。'
    : operator.openingSections.length ? en ? `${operator.openingSections.length} sections selected` : `已选择 ${operator.openingSections.length} 个检查分区`
      : en ? 'Choose the sections to check before sending.' : '发送前选择要检查的分区。';
  return <div className="panel-toolbar">
    <span className="operator-caption" style={{ overflowWrap: 'anywhere' }}>{summary}</span>
    <Button htmlType="button" size="small" variant="outlined" disabled={operator.active.running || !operator.current()}
      onClick={event => onOpen(event.currentTarget)}>{en ? 'Edit goal conditions' : '编辑本次条件'}</Button>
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
function StandardConversationNavigation({ capability }: Pick<PlatformAgentChatProps, 'capability'>) {
  const operator = useOperator(), controls = useAgentWorkspaceControls(), { setOpenMobile, state, isMobile } = useSidebar();
  const { locale } = useLocale(), en = locale === 'en-US';
  const [reading, setReading] = useState(false), pending = useRef(false), mounted = useRef(false);
  const keyword = controls.navigationQuery?.trim().toLocaleLowerCase() ?? '';
  const matches = (label: string) => !keyword || label.toLocaleLowerCase().includes(keyword);
  const recent = en ? 'Capability conversations' : '本能力对话', archived = en ? 'Archived conversations' : '已归档对话';
  const more = en ? 'Read more conversations' : '读取更多对话';
  const rows = operator.capabilityThreads.filter(thread => (thread.hasOriginal || thread.native) && matches(thread.title));
  const expanded = isMobile || state === 'expanded';
  const hasMatches = expanded && (matches(recent) || matches(archived) || rows.length > 0 || Boolean(operator.historyPage?.next && matches(more)));
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => { controls.reportNavigationMatches?.(hasMatches); return () => controls.reportNavigationMatches?.(false); },
    [controls.reportNavigationMatches, hasMatches]);
  const read = async (status: 'active' | 'archived' = 'active', beforeId?: string) => {
    if (pending.current || operator.active.running || !operator.current()) return;
    pending.current = true; setReading(true);
    try { await operator.history(status, beforeId); }
    finally { pending.current = false; if (mounted.current) setReading(false); }
  };
  const disabled = reading || operator.active.running || !operator.current();
  if (!expanded) return null;
  return <Highlight mode="parent" controlledItems value={rows.some(row => row.id === operator.activeId) ? operator.activeId : null}
    hover={false} click={false} containerClassName="rental-sidebar-navigation" className="rental-sidebar-route-highlight">
    <SidebarGroup className="agent-conversation-history"><SidebarMenu>
      {matches(recent) && <SidebarMenuItem><SidebarMenuButton disabled={disabled} tooltip={recent} data-sound="press"
        onClick={() => { void read(); }}><AnimatedIcon name="schedule" /><span>{reading ? en ? 'Reading…' : '读取中…' : recent}</span></SidebarMenuButton></SidebarMenuItem>}
      {matches(archived) && <SidebarMenuItem><SidebarMenuButton disabled={disabled} tooltip={archived} data-sound="press"
        onClick={() => { void read('archived'); }}><AnimatedIcon name="file" /><span>{archived}</span></SidebarMenuButton></SidebarMenuItem>}
      {rows.map(thread => <SidebarMenuItem key={thread.id}><HighlightItem value={thread.id} asChild><div className="rental-sidebar-route-target">
        <SidebarMenuButton tooltip={thread.title} disabled={disabled} isActive={operator.activeId === thread.id} data-sound="page"
          aria-current={operator.activeId === thread.id ? 'page' : undefined} onClick={() => {
            if (!operator.current()) return;
            setOpenMobile(false);
            if (thread.native?.conversationId && capability && controls.navigateFromSidebar) {
              controls.navigateFromSidebar(`${agentCapabilityPath(capability)}&conversation=${encodeURIComponent(thread.native.conversationId)}`);
            } else operator.selectConversation(thread.id);
          }}><AnimatedIcon name="messages" /><span>{thread.title}</span></SidebarMenuButton>
      </div></HighlightItem></SidebarMenuItem>)}
      {operator.historyPage?.next && matches(more) && <SidebarMenuItem><SidebarMenuButton disabled={disabled} tooltip={more} data-sound="press"
        onClick={() => { void read(operator.historyPage!.status, operator.historyPage!.next!); }}><AnimatedIcon name="refresh" /><span>{more}</span></SidebarMenuButton></SidebarMenuItem>}
    </SidebarMenu></SidebarGroup>
  </Highlight>;
}

type AssistantResumePoint = Readonly<{ revision: number; admissionKey: string; taskId?: string }>;
const assistantResumePoints = new WeakMap<AbortSignal, Map<string, AssistantResumePoint>>();
function resumeKey(identity: string, capability: PlatformAgentChatProps['capability'], conversationId: string) {
  return JSON.stringify([identity, capability?.coreId, capability?.id, capability?.configuration?.configurationRevision, capability?.configuration?.templateVersion,
    capability?.configuration?.templateDigest, capability?.conversationScene?.code, capability?.conversationScene?.version, conversationId]);
}

/** Store only a previously displayed route. A head-only route keeps its own
 * draft partition. Opening a saved locator always re-reads the original turn. */
function useAssistantResumePoint({ capability, conversationId, admissionKey, taskId }:
  Pick<PlatformAgentChatProps, 'capability' | 'conversationId' | 'admissionKey' | 'taskId'>,
  visible: ReturnType<typeof useVisibleObservationHost>, selected: boolean) {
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
    if (!visible || document.hidden || !selected || !operator.current() || operator.readingOriginal || !observation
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

/** Only Rental scene binding, current identity and the original list transport. */
export function useRentalHistorySource(props: Pick<AgentHistoryProps, 'capability'>): AgentHistorySource {
  const { capability } = props;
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
      && now.tenant.tenantId === auth.tenant?.tenantId && now.currentWorkspaceId === auth.currentWorkspaceId;
  };
  const identity = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id]);
  return {
    api: aiConversationsApi, scope, signal, current: valid,
    accessDenied: error => conversationReadAccessDenied(error, false),
    resumePoint: id => assistantResumePoints.get(signal)?.get(resumeKey(identity, capability, id)),
    list(query, requestSignal) {
      if (!valid() || !scene || !preset.success) throw Error('AI_SCOPE_CHANGED');
      return aiConversationsApi.list({ ...query, draftVersion: AI_CONVERSATION_DRAFT_VERSION,
        capabilityCode: scene.code, capabilityPreset: { coreId: preset.data.coreId, presetId: preset.data.presetId,
          templateVersion: preset.data.templateVersion } }, requestSignal);
    },
  };
}

/** Compatibility for hosts using the previous global history slot. */
export function RentalAssistantHistory(props: AgentHistoryProps) {
  const source = useRentalHistorySource(props);
  return <AgentConversationHistory {...props} source={source} />;
}
