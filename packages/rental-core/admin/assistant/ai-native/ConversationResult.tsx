import type { AiConversationsApi } from "../api/aiConversations";
import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
import { useRentalAssistant } from "../host";
/** Original admission plus server-proven model successors in the chat host.
 * Display candidates only open the existing human review. Explicit approval,
 * answers and model controls retain their original keys/receipts; reopening
 * and result reads never start another model or business action. */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore,
  type ForwardedRef } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, AI_TASK_CENTER_ENTRY_PERMISSIONS, validateAiConversationAdmissionDraft, validateAiConversationTaskResultDraft,
  type AiConversationTurnObservationDraft, type AiTaskHumanReviewDraft, type AiTaskModelObservationDraft,
  type AiWorkbenchModelControlObservation, type AiTaskSnapshotDraft } from '@rental-os/shared';



import { ActionButton, Alert, Button } from "@rental-os/platform-admin/ui";

import { VisibleObservationBoundary } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationBoundary";
import { useVisibleObservationHost } from "@rental-os/rental-legacy-ai-admin/source/ai-native/VisibleObservationHost";
import { TaskWorkbenchDisplay } from "@rental-os/rental-legacy-ai-admin/source/ai-native/TaskWorkbenchDisplay";
import { TaskWorkbenchModelControls } from "@rental-os/rental-legacy-ai-admin/source/ai-native/TaskWorkbenchModelControls";
import { ConversationResultSources } from './ConversationResultSources';
import { ConversationModelCopy } from './ConversationModelCopy';
import { TaskModelSummary } from '../ai-operator/TaskModelSummary';
import { TaskClarification, type TaskClarificationHandle, type TaskInputFocusTarget } from './TaskClarification';
import { TaskQuoteReprepare } from './TaskQuoteReprepare';
import { TaskHumanApproval, type TaskApprovalStepNavigation, type TaskOrderReceipt } from './TaskHumanApproval';
import { createConversationWorkbenchHost, type ConversationRequestedProposal, type ConversationWorkbenchSource } from './conversation-workbench-host';
import { ModelText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/ModelText";
import { formatTimestamp } from '@rental-os/rental-legacy-ai-admin/source/ai-native/formatters';
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import type { QuoteAnswerReference } from './conversation-quote-confirmation-session';
import { conversationReadAccessDenied, conversationReceiptUnavailable, conversationResultRefusalNeedsProof } from './conversation-read-errors';
import { withdrawReviewDrafts } from './review-draft-lifetime';
import type { QuoteWorkbenchDestination, RememberQuoteGuiDeparture } from './quote-workbench-return';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import styles from "@rental-os/rental-legacy-ai-admin/source/ai-native/AiManagement.module.css";

type Result = Awaited<ReturnType<AiConversationsApi["currentResult"]>>;
type DisplayReference = Pick<AiTaskModelObservationDraft, 'taskId' | 'runId' | 'resultId'>;
export type ConversationResultNavigation = DisplayReference & {
  conversationId: string; admissionKey: string; turnId: string; observationKey: string;
  section: 'answer' | 'sources' | 'model-controls'; origin: Element; opening: boolean;
};

export type ConversationReviewNavigation = { conversationId: string; admissionKey: string; turnId: string; taskId: string;
  observationKey: string; section: 'input' | 'approval'; origin: Element; step?: TaskApprovalStepNavigation };
export type ConversationResultHandle = { focusInput(origin: Element, target?: TaskInputFocusTarget): void };
type ResultInspection = { reference: Pick<DisplayReference, 'runId' | 'resultId'>; origin: Element | null };
type ResultDisclosure = { owner: string; runId: string; resultId: string; open: boolean };
type View = { owner: string; basisKey: string; result: Result | null; display: DisplayReference | null; busy: boolean; error: boolean;
  recheckedUnavailable?: object | null };
const emptyView = (owner: string, basisKey = ''): View => ({ owner, basisKey, result: null, display: null, busy: false, error: false });
const emptyReview = { busy: false, review: null, parameters: null, unavailable: false };
const noSubscribe = () => () => {};
const emptyReviewSnapshot = () => emptyReview;
class ConversationModelResultRefusal extends Error {
  constructor(cause: unknown) { super('AI_RESOURCE_UNAVAILABLE', { cause }); }
}
export const ConversationResult = forwardRef(function ConversationResult({ identity, conversationId, turn, current, onAccessDenied, onAnswerReceipt,
  embedded = false, autoRead = false, readOnly = false, onResultChange, view: paneView, onReviewRequested, taskSnapshot,
  presentationVisible = true, resultUnavailable = false, inspectResult, resultNavigation, reviewNavigation, onAdmissionChanged, quoteReturn, onQuoteGuiDeparture,
  onTaskVerificationUnavailable, onOpenPlan, onOpenApprovalPlan, onOpenOrderReceipt, onOpenLinkedOrderReceipt, newWorkAllowed = true }: {
  identity?: string; conversationId: string; turn: AiConversationTurnObservationDraft; current: () => boolean;
  onAccessDenied?: () => void;
  onAdmissionChanged?: () => void;
  onTaskVerificationUnavailable?: () => void;
  onAnswerReceipt?: (receipt: QuoteAnswerReference | null) => void;
  quoteReturn?: QuoteWorkbenchDestination;
  onQuoteGuiDeparture?: RememberQuoteGuiDeparture;
  onOpenPlan?(reference: Pick<DisplayReference, 'runId' | 'resultId'>, origin: Element): void;
  onOpenApprovalPlan?(review: AiTaskHumanReviewDraft, origin: Element): void;
  onOpenOrderReceipt?(receipt: TaskOrderReceipt, origin: Element): void;
  onOpenLinkedOrderReceipt?(destination: QuoteWorkbenchDestination, origin: Element): void;
  newWorkAllowed?: boolean;
  onResultChange?: (result: Result | null, basis?: AiTaskSnapshotDraft) => void;
  /** Current persisted observation withdraws old display authority without
   * re-keying the user's draft editor or executing any original action. */
  taskSnapshot?: AiTaskSnapshotDraft;
  resultUnavailable?: boolean;
  /** The shared pane may mirror the verified result without reporting another
   * first text observation. The original console owns the chat. */
  embedded?: boolean; autoRead?: boolean; readOnly?: boolean;
  /** Shared results/review tabs retain one source and the original review state. */
  view?: 'results' | 'reviews'; onReviewRequested?(): void;
  inspectResult?: ResultInspection;
  resultNavigation?: ConversationResultNavigation | null;
  /** Presentation only. The original question/proposal must still be read. */
  reviewNavigation?: ConversationReviewNavigation | null;
  /** Collapsing the pane suspends its display ports, not the original editor
   * or an already-dispatched human operation. It grants no new read authority. */
  presentationVisible?: boolean;
}, ref: ForwardedRef<ConversationResultHandle>) {
  const { aiConversationsApi, aiTaskCenterApi, createAiWorkbenchDisplayPort, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();

  const visible = useVisibleObservationHost();
  const { t, locale } = useAiManagementLocale(), auth = useAuthStore();
  const tenantId = auth.tenant?.tenantId, workspaceId = auth.currentWorkspaceId;
  const epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const authorization = JSON.stringify([tenantId, workspaceId, auth.user, epoch]);
  const reviewIdentity = identity ?? JSON.stringify([tenantId, workspaceId, auth.user?.id]);
  const owner = JSON.stringify([reviewIdentity, authorization, conversationId, turn]);
  const basisKey = taskSnapshot ? taskCenterSnapshotKey(taskSnapshot) : '';
  const [view, setView] = useState(() => emptyView(owner, basisKey)), latest = useRef(view);
  const [displayEpoch, setDisplayEpoch] = useState(0);
  const [reviewSection, setReviewSection] = useState<'input' | 'approval' | null>(null);
  const [requestedProposal, setRequestedProposal] = useState<ConversationRequestedProposal | null>(null);
  const [resultDisclosure, setResultDisclosure] = useState<ResultDisclosure | null>(null);
  const liveHost = useRef<ReturnType<typeof createConversationWorkbenchHost> | null>(null);
  const reviewRequested = useRef(onReviewRequested); reviewRequested.current = onReviewRequested;
  const request = useRef<AbortController | null>(null), generation = useRef(0), mounted = useRef(false);
  const renderGeneration = generation.current;
  const scope = useRef({ owner, basisKey, current, onAccessDenied, onResultChange, onAnswerReceipt, onAdmissionChanged, onTaskVerificationUnavailable, newWorkAllowed });
  scope.current = { owner, basisKey, current, onAccessDenied, onResultChange, onAnswerReceipt, onAdmissionChanged, onTaskVerificationUnavailable, newWorkAllowed };
  const inputShown = reviewSection === 'input' || !!onAnswerReceipt || paneView === 'reviews';
  const approvalShown = reviewSection === 'approval' || paneView === 'reviews';
  const unavailableScope = useMemo(() => resultUnavailable ? {} : null, [resultUnavailable]);
  const presentation = useRef({ visible: presentationVisible, view: paneView, inputShown, approvalShown, unavailableScope });
  presentation.current = { visible: presentationVisible, view: paneView, inputShown, approvalShown, unavailableScope };
  const readVisible = useRef(autoRead || presentationVisible); readVisible.current = autoRead || presentationVisible;
  const originalMember = () => {
    const now = useAuthStore.getState();
    return currentSessionEpoch() === epoch && currentSessionSignal() === signal && !signal.aborted
      && !!now.token && now.sessionVerified && !!tenantId && !!workspaceId && !!now.user && !now.user.isSaasAdmin
      && authorization === JSON.stringify([now.tenant?.tenantId, now.currentWorkspaceId, now.user, currentSessionEpoch()]);
  };
  const ownsOriginal = () => scope.current.owner === owner && originalMember()
    && AI_TASK_CENTER_ENTRY_PERMISSIONS.some(useAuthStore.getState().hasPermission);
  const permitted = () => ownsOriginal() && !document.hidden && scope.current.current();
  const active = () => mounted.current && permitted();
  const reviewing = () => active() && presentation.current.visible && presentation.current.view !== 'results';
  const displaying = () => active() && presentation.current.visible && presentation.current.view !== 'reviews';
  const publish = (next: View) => { latest.current = next; setView(next); };
  const resultReadCurrent = (value: View) => value.owner === owner && value.basisKey === scope.current.basisKey
    && (!presentation.current.unavailableScope || value.recheckedUnavailable === presentation.current.unavailableScope);
  const originalResult = (): ConversationWorkbenchSource | null => {
    const snapshot = latest.current;
    return presentation.current.visible && resultReadCurrent(snapshot) && !snapshot.busy && snapshot.result?.status === 'observed'
      && snapshot.result.result.status === 'available' ? snapshot.result : null;
  };
  const host = useMemo(() => {
    if (!turn.task || turn.material !== 'retained' || 'creation' in turn || !tenantId || !workspaceId) return null;
    const scoped = createConversationWorkbenchHost({ createAiWorkbenchDisplayPort, conversationId, turn, tenantId, workspaceId,
      source: originalResult, current: () => liveHost.current === scoped && active(),
      displaying, reviewing,
      admission: aiConversationsApi.admission, tasks: aiTaskCenterApi,
      onAdmissionUnavailable: reason => withdrawOriginalMaterial(reason),
      onReview: section => { if (readOnly || !scope.current.newWorkAllowed || !displaying()) throw Error('AI_RESOURCE_UNAVAILABLE'); setRequestedProposal(null); setReviewSection(section); reviewRequested.current?.(); },
      onConfirmation: reference => { if (readOnly || !scope.current.newWorkAllowed || !displaying()) throw Error('AI_RESOURCE_UNAVAILABLE'); setRequestedProposal(reference); setReviewSection('approval'); reviewRequested.current?.(); },
    });
    return scoped;
  }, [owner, displayEpoch, readOnly]);
  const reviewState = useSyncExternalStore(host?.inputReview.subscribe ?? noSubscribe,
    host?.inputReview.snapshot ?? emptyReviewSnapshot, host?.inputReview.snapshot ?? emptyReviewSnapshot);
  const clear = () => {
    generation.current++; request.current?.abort(); request.current = null; liveHost.current = null; host?.port.dispose();
    publish(emptyView(owner, scope.current.basisKey)); setReviewSection(null); setRequestedProposal(null); setDisplayEpoch(previous => previous + 1);
  };
  const deny = () => {
    if (turn.task) withdrawReviewDrafts(signal, reviewIdentity, turn.task.taskId);
    clear(); setResultDisclosure(null); scope.current.onAccessDenied?.();
  };
  function withdrawOriginalMaterial(reason: 'access_denied' | 'admission_changed') {
    if (!originalMember()) return;
    // GUI navigation may already have unmounted the editor. Withdraw its
    // parked input without publishing into another task or an unmounted view.
    if (turn.task) withdrawReviewDrafts(signal, reviewIdentity, turn.task.taskId);
    if (!mounted.current || scope.current.owner !== owner) return;
    clear(); setResultDisclosure(null);
    if (reason === 'access_denied') scope.current.onAccessDenied?.();
    else scope.current.onAdmissionChanged?.();
  }
  useEffect(() => {
    mounted.current = true; liveHost.current = host;
    if (presentation.current.visible) host?.port.activate();
    publish(emptyView(owner, basisKey));
    setReviewSection(null); setRequestedProposal(null);
    const revoke = () => { clear(); setResultDisclosure(null); };
    const revoked = () => { if (!permitted()) revoke(); };
    document.addEventListener('visibilitychange', clear); signal.addEventListener('abort', revoke, { once: true });
    const unsubscribe = useAuthStore.subscribe(revoked);
    return () => { mounted.current = false; generation.current++; request.current?.abort(); request.current = null;
      if (liveHost.current === host) liveHost.current = null;
      host?.port.dispose(); latest.current = emptyView(owner, basisKey); unsubscribe();
      document.removeEventListener('visibilitychange', clear); signal.removeEventListener('abort', revoke); };
  }, [host, owner]);
  useLayoutEffect(() => {
    if (latest.current.basisKey === basisKey) return;
    // A new Task observation invalidates the old read ports and candidates,
    // while the same original editor retains its unsent, unapproved input.
    generation.current++; request.current?.abort(); request.current = null;
    host?.port.suspend(); host?.inputReview.clear(); publish(emptyView(owner, basisKey));
    setRequestedProposal(null); setReviewSection(null);
  }, [owner, host, basisKey]);
  useEffect(() => {
    if (!presentationVisible) host?.port.suspend();
    else if (active() && originalResult()) host?.port.activate();
  }, [host, presentationVisible]);
  useLayoutEffect(() => {
    if (autoRead || presentationVisible || !request.current && !latest.current.result && !latest.current.error) return;
    // Withdraw the displayed result on collapse even if its read already
    // ended. The original approval editors retain their separate draft state.
    generation.current++; request.current?.abort(); request.current = null;
    publish(emptyView(owner, basisKey));
  }, [owner, basisKey, autoRead, presentationVisible]);
  const allowed = permitted();
  useEffect(() => { if (!allowed) clear(); }, [allowed, owner]);
  const withdrawModelPresentation = (error: boolean) => {
    host?.port.suspend(); host?.inputReview.clear();
    setResultDisclosure(null); publish({ ...emptyView(owner, basisKey), error });
    setReviewSection(null); setRequestedProposal(null);
  };
  useLayoutEffect(() => {
    if (!unavailableScope || latest.current.recheckedUnavailable === unavailableScope
      || !latest.current.result && !latest.current.display) return;
    generation.current++; request.current?.abort(); request.current = null;
    withdrawModelPresentation(true);
  }, [unavailableScope, owner, basisKey, host]);
  const ownsResultRead = (controller: AbortController, token: number) => mounted.current && originalMember()
    && scope.current.owner === owner && scope.current.basisKey === basisKey
    && generation.current === token && request.current === controller;
  const recheckTaskAfterResultRefusal = async (controller: AbortController) => {
    const token = generation.current, abort = controller.signal, taskId = turn.task?.taskId;
    const owns = () => ownsResultRead(controller, token);
    const checking = () => owns() && !abort.aborted && readVisible.current && active();
    if (!taskId || !checking()) { if (owns()) scope.current.onTaskVerificationUnavailable?.(); return; }
    publish({ ...emptyView(owner, basisKey), busy: true });
    const reference = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
    const verifyAdmission = async () => {
      const admission = await aiConversationsApi.admission(reference, abort);
      if (!owns()) return false;
      if (!validateAiConversationAdmissionDraft(admission, reference) || !admission.result) throw Error('AI_RESULT_UNKNOWN');
      if (displaySame(admission.result, turn)) return true;
      withdrawOriginalMaterial('admission_changed');
      return false;
    };
    try {
      if (!await verifyAdmission()) return;
      if (!checking()) { scope.current.onTaskVerificationUnavailable?.(); return; }
      const after = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, abort), taskId);
      if (!owns()) return;
      if (!checking() || after.sceneCode !== turn.capabilityCode || after.sceneVersion !== turn.capabilityVersion
        || taskSnapshot && taskCenterSnapshotKey(after) !== basisKey) { scope.current.onTaskVerificationUnavailable?.(); return; }
      if (!await verifyAdmission()) return;
      if (!checking()) scope.current.onTaskVerificationUnavailable?.();
    } catch (error) {
      if (!owns()) return;
      if (conversationReadAccessDenied(error, false)) withdrawOriginalMaterial('access_denied');
      else scope.current.onTaskVerificationUnavailable?.();
    } finally {
      if (owns()) publish({ ...emptyView(owner, basisKey), error: true });
    }
  };
  const loadOriginalResult = async (control: AiWorkbenchModelControlObservation | undefined, abort: AbortSignal, check: () => void) => {
    check();
    const reference = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
    const pending = control ? aiConversationsApi.controlResult(reference, turn, control, abort)
      : aiConversationsApi.currentResult(reference, turn, abort);
    const value = await pending.catch(error => {
      if (!control && turn.task && scope.current.onTaskVerificationUnavailable && conversationResultRefusalNeedsProof(error))
        throw new ConversationModelResultRefusal(error);
      throw error;
    });
    check();
    if (!validateAiConversationTaskResultDraft(value, reference, turn)) throw Error('AI_RESOURCE_UNAVAILABLE');
    if (control && (value.status !== 'observed' || value.result.runId !== control.runId
      || value.result.resultId !== control.resultId || value.lineage.kind !== 'model_control'
      || value.result.status !== 'available')) throw Error('AI_REVISION_CONFLICT');
    if (taskSnapshot && !control && turn.task) {
      const after = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(turn.task.taskId, abort), turn.task.taskId); check();
      if (taskCenterSnapshotKey(after) !== basisKey) throw Error('AI_REVISION_CONFLICT');
    }
    return value;
  };
  const read = async (control?: AiWorkbenchModelControlObservation, controlSignal?: AbortSignal) => {
    if (!active() || !readVisible.current || request.current || generation.current !== renderGeneration) throw Error('AI_SCOPE_CHANGED');
    if (control && control.taskId !== turn.task?.taskId) throw Error('AI_RESOURCE_UNAVAILABLE');
    const controller = new AbortController(); request.current = controller;
    const recheckedUnavailable = presentation.current.unavailableScope;
    const abort = controlSignal ? AbortSignal.any([controller.signal, controlSignal]) : controller.signal;
    // Keep the display instance and its unsubmitted candidate while the
    // original result is being reread, but revoke every old read port now.
    host?.port.suspend(); publish({ ...latest.current, result: null, busy: true, error: false });
    const ownsRead = () => active() && scope.current.basisKey === basisKey && generation.current === renderGeneration && request.current === controller;
    const reading = () => ownsRead() && readVisible.current && !abort.aborted && presentation.current.unavailableScope === recheckedUnavailable;
    try {
      const value = await loadOriginalResult(control, abort, () => {
        if (!reading()) throw Error(readVisible.current ? 'AI_SCOPE_CHANGED' : 'AI_OBSERVATION_HIDDEN');
      });
      const result = value.status === 'observed' && value.result.status === 'available' ? value.result : null;
      publish({ owner, basisKey, result: value, display: result ? { taskId: result.taskId, runId: result.runId, resultId: result.resultId } : null,
        busy: false, error: false, recheckedUnavailable });
      scope.current.onResultChange?.(value, control ? undefined : taskSnapshot);
      setRequestedProposal(null); if (!result) setReviewSection(null);
      if (result && presentation.current.visible) host?.port.activate();
    } catch (failure) {
      const report = reading();
      // An explicit original result or Task refusal still applies after the
      // pane suspends its read. A cancelled local read has no such authority.
      const originalRefusal = !control && originalMember() && conversationReadAccessDenied(failure, false);
      if (failure instanceof ConversationModelResultRefusal && ownsResultRead(controller, renderGeneration)) {
        withdrawModelPresentation(true);
        scope.current.onResultChange?.(null, taskSnapshot);
        await recheckTaskAfterResultRefusal(controller);
      } else if (originalRefusal) {
        if (!embedded && turn.task) visible?.cancelTask(turn.task.taskId);
        withdrawOriginalMaterial('access_denied');
      } else if (report && conversationReadAccessDenied(failure)) {
        if (!embedded && turn.task) visible?.cancelTask(turn.task.taskId);
        deny();
      } else if (ownsRead()) {
        if (!embedded && report && turn.task) visible?.cancelTask(turn.task.taskId);
        host?.port.suspend(); publish({ ...emptyView(owner, basisKey), error: report });
        setReviewSection(null); setRequestedProposal(null);
        if (report) scope.current.onResultChange?.(null, taskSnapshot);
      }
      throw failure; }
    finally { if (request.current === controller) request.current = null; }
  };
  const currentRead = useRef(read); currentRead.current = read;
  useEffect(() => {
    if (!autoRead || !active()) return;
    // Reopening may read an existing result, never start or repeat its model.
    // Defer until commit so a StrictMode rehearsal cannot consume its read
    // generation. Failed reads remain visible and require an explicit retry.
    const frame = requestAnimationFrame(() => { if (active()) void currentRead.current().catch(() => undefined); });
    return () => cancelAnimationFrame(frame);
  }, [owner, host, autoRead, basisKey]);
  const modelControlsCurrent = () => displaying() && liveHost.current === host && generation.current === renderGeneration;
  const refreshModelControl = (value: AiWorkbenchModelControlObservation, abort: AbortSignal) => {
    if (!modelControlsCurrent() || abort.aborted) return Promise.reject(Error('AI_SCOPE_CHANGED'));
    return currentRead.current(value, abort);
  };
  const shown = view.owner === owner && view.basisKey === basisKey ? view : emptyView(owner, basisKey);
  const { result, display, busy, error } = unavailableScope && shown.recheckedUnavailable !== unavailableScope
    ? { ...shown, result: null, display: null, error: !shown.busy } : shown;
  const showResult = presentationVisible && paneView !== 'reviews';
  const observed = showResult && result?.status === 'observed' ? result.result : null;
  const available = observed?.status === 'available' ? observed : null;
  const displayEnabled = showResult && !busy && available !== null;
  const modelControlResult = result?.status === 'observed' && result.lineage.kind === 'model_control';
  const sources = available?.sources.length ? available : null;
  const withdrawObservedResult = (source: AiTaskModelObservationDraft) => {
    const observed = latest.current.result;
    // A source refusal can outlast the pane. It still applies to this exact
    // result and Task basis, without withdrawing a newer result's authority.
    if (!active() || liveHost.current !== host || scope.current.basisKey !== basisKey
      || observed && (observed.status !== 'observed' || observed.result.taskId !== source.taskId
        || observed.result.runId !== source.runId || observed.result.resultId !== source.resultId)) return false;
    request.current?.abort(); request.current = null;
    withdrawModelPresentation(true);
    scope.current.onResultChange?.(null, taskSnapshot);
    return true;
  };
  const showEmbeddedText = embedded && paneView === 'results';
  const resultSection = useRef<HTMLElement>(null);
  const disclosure = useRef<HTMLDetailsElement>(null), disclosedRequest = useRef<typeof inspectResult>(undefined);
  const sourceSection = useRef<HTMLDivElement>(null), modelSection = useRef<HTMLDivElement>(null);
  const focusedNavigation = useRef<typeof resultNavigation>(null);
  const inputSection = useRef<HTMLElement>(null), approvalSection = useRef<HTMLElement>(null);
  const inputEditor = useRef<TaskClarificationHandle>(null);
  useImperativeHandle(ref, () => ({
    focusInput(origin, target) {
      const section = inputSection.current;
      if (readOnly || !reviewing() || !presentation.current.inputShown || !section?.isConnected
        || section.closest('[hidden], [inert]') || !origin.isConnected || section.ownerDocument !== origin.ownerDocument) return;
      const focused = section.ownerDocument.activeElement;
      if (focused !== origin && focused !== section.ownerDocument.body) return;
      if (target && inputEditor.current?.focusField(origin, target)) return;
      section.focus({ preventScroll: true }); section.scrollIntoView({ block: 'nearest' });
    },
  }));
  const focusedReview = useRef<typeof reviewNavigation>(null), liveReviewNavigation = useRef(reviewNavigation);
  liveReviewNavigation.current = reviewNavigation;
  const currentReview = reviewNavigation && !readOnly && taskSnapshot && turn.material === 'retained' && !('creation' in turn)
    && turn.task?.taskId === reviewNavigation.taskId && conversationId === reviewNavigation.conversationId
    && turn.admissionKey === reviewNavigation.admissionKey && turn.turnId === reviewNavigation.turnId
    && basisKey === reviewNavigation.observationKey && taskSnapshot.taskId === turn.task.taskId
    && taskSnapshot.sceneCode === turn.capabilityCode && taskSnapshot.sceneVersion === turn.capabilityVersion ? reviewNavigation : undefined;
  const approvalStep = currentReview?.section === 'approval' ? currentReview.step : undefined;
  const inputRead = currentReview?.section === 'input' && taskSnapshot?.status === 'waiting_input'
    ? currentReview : quoteReturn?.kind === 'quote_conditions' ? quoteReturn : undefined;
  useLayoutEffect(() => { if (approvalStep) setRequestedProposal(null); }, [approvalStep]);
  useEffect(() => {
    if (!currentReview || approvalStep || focusedReview.current === currentReview || !reviewing()) return;
    const section = currentReview.section === 'input' ? inputSection.current : approvalSection.current;
    if (!section) return;
    const request = requestAnimationFrame(() => {
      if (!section.isConnected || section.closest('[hidden], [inert]') || !reviewing() || liveReviewNavigation.current !== currentReview
        || scope.current.basisKey !== currentReview.observationKey) return;
      focusedReview.current = currentReview;
      const focused = section.ownerDocument.activeElement;
      if (focused === currentReview.origin || focused === section.ownerDocument.body) {
        section.focus({ preventScroll: true }); section.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(request);
  }, [currentReview, approvalStep, owner, basisKey, paneView, presentationVisible, allowed]);
  useLayoutEffect(() => {
    // A reread removes the old body, not the user's choice to expand this
    // result. A different result or a definitive unavailable response resets it.
    setResultDisclosure(previous => previous?.owner === owner && (!result || result.status === 'observed'
      && result.result.status === 'available' && previous.runId === result.result.runId && previous.resultId === result.result.resultId)
      ? previous : null);
  }, [owner, result]);
  const resultOpen = !!available && resultDisclosure?.owner === owner
    && resultDisclosure.runId === available.runId && resultDisclosure.resultId === available.resultId && resultDisclosure.open;
  useLayoutEffect(() => {
    const section = resultSection.current, detail = disclosure.current;
    if (!section || !observed || !showEmbeddedText || !inspectResult || disclosedRequest.current === inspectResult || !displaying()
      || observed.runId !== inspectResult.reference.runId || observed.resultId !== inspectResult.reference.resultId) return;
    disclosedRequest.current = inspectResult;
    if (available && detail) {
      setResultDisclosure({ owner, runId: available.runId, resultId: available.resultId, open: true });
      detail.open = true;
    }
    const focused = section.ownerDocument.activeElement;
    if (inspectResult.origin && (focused === inspectResult.origin || focused === section.ownerDocument.body)) {
      const target = detail?.querySelector('summary') ?? section;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'nearest' });
    }
  }, [inspectResult, showEmbeddedText, observed, available, allowed]);
  useEffect(() => {
    if (!resultNavigation || focusedNavigation.current === resultNavigation || !displaying()
      || conversationId !== resultNavigation.conversationId || turn.admissionKey !== resultNavigation.admissionKey
      || turn.turnId !== resultNavigation.turnId || basisKey !== resultNavigation.observationKey) return;
    const toAnswer = resultNavigation.section === 'answer';
    const toSources = resultNavigation.section === 'sources';
    const section = toAnswer ? resultSection.current : toSources ? sourceSection.current : modelSection.current;
    const detail = toAnswer && showEmbeddedText ? disclosure.current : null;
    const modelControlsAllowed = !readOnly && !busy && !!host && newWorkAllowed;
    const value = toSources ? sources : (toAnswer || modelControlsAllowed ? available : null);
    if (toAnswer && !detail) return;
    if (!section || !value || value.taskId !== resultNavigation.taskId || value.runId !== resultNavigation.runId
      || value.resultId !== resultNavigation.resultId) return;
    // The shell records return focus and focuses its first control on open.
    // Move on to the verified result only if the user is still at that entry.
    const frame = requestAnimationFrame(() => {
      if (!section.isConnected || section.closest('[hidden], [inert]') || !displaying() || originalResult()?.result !== value
        || scope.current.basisKey !== resultNavigation.observationKey
        || detail && detail !== disclosure.current
        || !toSources && !toAnswer && !scope.current.newWorkAllowed) return;
      focusedNavigation.current = resultNavigation;
      const focused = section.ownerDocument.activeElement;
      const entry = resultNavigation.opening
        ? section.closest('[role="dialog"], [role="complementary"]')?.querySelector('button, a[href], [tabindex="0"]') : undefined;
      if (focused === resultNavigation.origin || focused === section.ownerDocument.body || focused === entry) {
        if (detail) {
          setResultDisclosure({ owner, runId: value.runId, resultId: value.resultId, open: true });
          detail.open = true;
        }
        const target = detail?.querySelector('summary') ?? section;
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [resultNavigation, sources, available, readOnly, busy, host, allowed, showEmbeddedText,
    newWorkAllowed, conversationId, turn.admissionKey, turn.turnId, basisKey, owner]);
  if (!allowed) return null;
  return <section ref={resultSection} tabIndex={showEmbeddedText ? -1 : undefined} aria-label={t('原轮次模型结果')} aria-busy={busy}>
    {!embedded && <p>{safeDisplayText(turn.turnId, 191)}</p>}
    {(!embedded || error) && <ActionButton label={t(result ? '重读原模型结果' : '读取原模型结果')} disabled={busy || !active()} onAction={() => read()} />}
    {error && <Alert type="warning" title={t('原结果当前不可读取，旧正文已清除；不自动重试或重新生成。')} />}
    {result && showResult && <>
      {!embedded && <p className={styles.help}>{t('模型文本不证明业务已完成；本次只读，不启动模型或业务。')}</p>}
      {result.status === 'observed' && <TaskModelSummary result={result.result} details={readOnly} />}
      {onOpenPlan && result.status === 'observed' && (!taskSnapshot || taskSnapshot.steps.some(step => step.kind === 'model'
        && step.runId === result.result.runId && step.resultId === result.result.resultId)) && <Button size="small" variant="outlined" onClick={event => {
        if (displaying() && resultReadCurrent(latest.current) && !latest.current.busy && latest.current.result === result)
          onOpenPlan(result.result, event.currentTarget);
      }}>{locale === 'en-US' ? 'View original plan step' : '查看原计划步骤'}</Button>}
      {available?.text && <div className="panel-toolbar"><ConversationModelCopy identity={owner} result={available}
        current={() => displaying() && originalResult()?.result === available}
        read={async (signal, check) => {
          const value = await loadOriginalResult(undefined, signal, check);
          if (value.status !== 'observed') throw Error('AI_REVISION_CONFLICT');
          return value.result;
        }} onUnavailable={error => {
          if (error instanceof ConversationModelResultRefusal) {
            if (!withdrawObservedResult(available)) return;
            const controller = new AbortController(); request.current = controller;
            void recheckTaskAfterResultRefusal(controller).finally(() => {
              if (request.current === controller) request.current = null;
            });
          } else if (conversationReadAccessDenied(error)) deny();
          else if (conversationReceiptUnavailable(error)) withdrawObservedResult(available);
        }} /></div>}
      {result.status === 'material_erased' ? <p>{t('原输入已清理，不恢复正文或执行权限。')}</p>
        : result.status === 'no_task_observed' ? <p>{t('未观察到任务关联，不推断模型未调用。')}</p>
          : result.status === 'no_unique_result' ? <p>{t('该原轮次没有唯一可定位结果，不猜测其他轮次或补造答案。')}</p>
            : available ? (showEmbeddedText ? <details ref={disclosure} key={JSON.stringify([available.runId, available.resultId])}
                open={resultOpen} onToggle={event => {
                  // Queued toggle events from a withdrawn or replaced body do
                  // not overwrite the current result's presentation choice.
                  if (event.currentTarget !== disclosure.current || !displaying() || originalResult()?.result !== available) return;
                  const open = event.currentTarget.open;
                  setResultDisclosure(previous => previous?.owner === owner && previous.runId === available.runId
                    && previous.resultId === available.resultId && previous.open === open ? previous
                    : { owner, runId: available.runId, resultId: available.resultId, open });
                }}>
                <summary>{t('查看原模型结果')}</summary>
                <p className="muted">{t('原运行')} · {safeDisplayText(available.runId, 191)} · {t('原结果')} · {safeDisplayText(available.resultId, 191)}</p>
                <p className="muted">{t('观察时间')} · {formatTimestamp(available.observedAt).value}</p>
                <ModelText text={available.text!.value} />
              </details> : !embedded && <VisibleObservationBoundary kind="text"
                reference={{ taskId: available.taskId, runId: available.runId, source: { kind: 'model_result', resultId: available.resultId } }}
                ready={available.text!.value.trim().length > 0 && active()}><ModelText text={available.text!.value} /></VisibleObservationBoundary>)
              : result.status === 'observed' && <p>{t(result.result.status === 'stale' ? '事实已变化，旧正文不显示，请回原业务页核对。'
                : result.result.status === 'unknown' ? '结果待核对，不自动重试。' : '原步骤失败，未产生可展示答案。')}</p>}
    </>}
    {sources && <div ref={sourceSection} tabIndex={-1} role="group" aria-label={t('原结果依据')}>
      <ConversationResultSources result={sources} current={() => displaying() && originalResult()?.result === sources}
        onUnavailable={() => withdrawObservedResult(sources)} />
    </div>}
    {host && turn.task && tenantId && workspaceId && <>
      <div ref={modelSection} tabIndex={-1} role="group" aria-label={t('原模型操作与展示')}
        hidden={paneView === 'reviews'} inert={paneView === 'reviews'}>
      {!readOnly && showResult && modelControlsCurrent() && <TaskWorkbenchModelControls identity={owner} taskId={turn.task.taskId}
        current={modelControlsCurrent} sourceEnabled={displayEnabled && newWorkAllowed}
        sourceRunId={display?.runId ?? turn.task.runId} sourceResultId={display?.resultId} onAvailable={refreshModelControl} />}
      <TaskWorkbenchDisplay identity={owner} expected={{ tenantId, workspaceId, taskId: turn.task.taskId,
        runId: display?.runId ?? turn.task.runId, ...(display ? { resultId: display.resultId } : {}) }}
        embedded={embedded && paneView === undefined} autoRead={showResult && (autoRead || modelControlResult)}
        readOnly={readOnly || !showResult || !newWorkAllowed} port={host.port} enabled={displayEnabled}
        current={() => active() && generation.current === renderGeneration} />
      </div>
      <div hidden={paneView === 'results'} inert={paneView === 'results'}>
      {!readOnly && <section ref={inputSection} tabIndex={-1} aria-label={t('补充信息')} hidden={!inputShown} inert={!inputShown}>
        <TaskClarification ref={inputEditor} key={`input:${owner}`} taskId={turn.task.taskId} identity={reviewIdentity} observationKey={basisKey}
          visibleConversation={{ conversationId, turnId: turn.turnId }}
          current={() => reviewing() && presentation.current.inputShown} onAccessDenied={deny}
          newWorkAllowed={newWorkAllowed} readOnReturn={inputRead}
          onReceiptChange={onAnswerReceipt}
          candidateReview={host.reviewCurrent() ? reviewState.review : null}
          onCandidateReviewed={status => { if (status === 'adopted') host.inputReview.clear(); }} />
      </section>}
      {!readOnly && turn.quoteDeliverable !== 'saved_quote' && <section ref={approvalSection} tabIndex={-1} aria-label={t('人工确认')} hidden={!approvalShown} inert={!approvalShown}>
        {turn.capabilityCode === 'quote_clarification' ? <TaskQuoteReprepare key={`approval:${owner}`}
            taskId={turn.task.taskId} identity={reviewIdentity} observationKey={basisKey}
            current={() => reviewing() && presentation.current.approvalShown} onAccessDenied={deny}
            newWorkAllowed={newWorkAllowed} stepNavigation={approvalStep} onOpenPlan={onOpenApprovalPlan} onOpenOrderReceipt={onOpenOrderReceipt}
            requestedProposal={approvalStep ? undefined : requestedProposal ?? undefined} parameterReview={host.reviewCurrent() ? reviewState.parameters : null}
            quoteReturn={quoteReturn} onOpenGui={onQuoteGuiDeparture} onOpenLinkedOrderReceipt={onOpenLinkedOrderReceipt}
            revalidateParameters={host.revalidateParameters} onParameterReviewed={status => { if (status === 'adopted') host.inputReview.clear(); }} />
            : <TaskHumanApproval key={`approval:${owner}`} taskId={turn.task.taskId} identity={reviewIdentity}
              observationKey={basisKey} current={() => reviewing() && presentation.current.approvalShown}
              onAccessDenied={deny} requestedProposal={approvalStep ? undefined : requestedProposal ?? undefined} newWorkAllowed={newWorkAllowed}
              stepNavigation={approvalStep} onOpenPlan={onOpenApprovalPlan} />}
      </section>}
      </div>
    </>}
  </section>;
});
