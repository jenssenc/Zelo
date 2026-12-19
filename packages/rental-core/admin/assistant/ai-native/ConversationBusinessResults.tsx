/** Independent original Core receipts beside the retained model answer.
 * Reads never approve, start, resume or reconcile execution; current admission,
 * Task revision and per-step authority govern all displayed material. An
 * link from a plan, approval or GUI return reads the located step first. A
 * single-step read preserves sibling receipts at the same Task waterline and
 * withdraws prior deliverable verification until rechecked. */
import { useEffect, useReducer, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  type AiConversationTurnObservationDraft, type AiTaskBusinessObservationDraft, type AiTaskSnapshotDraft,
  type AiTaskBudgetUsageSummaryDraft } from '@rental-os/shared';
import { ActionButton, Alert, Select } from '@rental-os/platform-admin/ui';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { TaskActionResults, originalBusinessObservation, taskHumanSteps, taskHumanStepKey,
  taskHumanStepQuery, type TaskHumanStep } from './TaskHumanApproval';
import { useRentalAssistant } from '../host';
import { conversationPresentationInterrupted, conversationReadAccessDenied, conversationReceiptUnavailable } from './conversation-read-errors';
import { validateTaskUsageSummary, formatTaskCostAtoms } from '../../task-center/TaskUsageObservation';
import { isAiTaskGoalVerification, type AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { AgentGoalVerificationSummary } from '@rental-os/platform-admin/core';
import type { ActivityReceiptStep } from './ConversationTaskActivity';
import { ConversationSavedQuote } from './ConversationSavedQuote';
import { safeDisplayText } from '@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display';
import type { OrderTaskReturn } from './RegisteredOrderActions';
import type { QuoteWorkbenchDestination } from './quote-workbench-return';

type Results = { snapshot: AiTaskSnapshotDraft; steps: TaskHumanStep[]; observations: Record<string, AiTaskBusinessObservationDraft>;
  checkedSteps: ReadonlySet<string>; unavailable: number; usage: AiTaskBudgetUsageSummaryDraft | null; usageRequested: boolean; usageUnavailable: boolean;
  verification: AiTaskGoalVerificationDraft | null; verificationUnavailable: boolean };
export type ConversationReceiptNavigation = ActivityReceiptStep & { taskId: string; origin: Element; current?(): boolean };
type ReturnedReceipt = Extract<QuoteWorkbenchDestination, { kind: 'step_order' }>;
type ReceiptTarget = ConversationReceiptNavigation | ReturnedReceipt;
type ReceiptRead = { kind: 'automatic' | 'receipts' | 'usage' } | { kind: 'step'; step: TaskHumanStep }
  | { kind: 'located'; target: ReceiptTarget };
type ReadKind = ReceiptRead['kind'];
type ResultView = { owner: string; result: Results | null; busy: ReadKind | null; error: boolean };

function matchesReceiptStep(step: TaskHumanStep, target: ReceiptTarget): boolean {
  return step.runId === target.runId && step.stepId === target.stepId && step.status !== 'pending' && step.status !== 'running'
    && (!('stepRevision' in target) || step.taskId === target.taskId && step.revision === target.stepRevision);
}
function matchesReturnedOrder(receipt: AiTaskBusinessObservationDraft | undefined, target: ReturnedReceipt) {
  return receipt?.kind === 'order' && receipt.status === 'committed' && receipt.order.id === target.orderId;
}

export function ConversationBusinessResults({ identity, conversationId, turn, revision, observationKey, current, onAccessDenied, onAdmissionChanged,
  autoRead = false, verifyDeliverable = false, receiptNavigation, returnedReceipt, returnFocusCurrent, orderReturn, onOpenPlan,
  onReceiptSelectionChange }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft;
  revision?: number; observationKey?: string; current(): boolean; onAccessDenied(): void; onAdmissionChanged?(): void;
  autoRead?: boolean; verifyDeliverable?: boolean; receiptNavigation?: ConversationReceiptNavigation | null;
  returnedReceipt?: ReturnedReceipt;
  returnFocusCurrent?(target: HTMLElement): boolean;
  orderReturn?(step: Pick<TaskHumanStep, 'taskId' | 'runId' | 'stepId'>): OrderTaskReturn | undefined;
  onOpenPlan?(step: TaskHumanStep, origin: Element): void;
  onReceiptSelectionChange?(step: TaskHumanStep): void;
}) {
  const { aiConversationsApi, aiTaskCenterApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), { t, locale } = useAiManagementLocale(), epoch = currentSessionEpoch();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const session = currentSessionSignal(), actor = JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user, epoch]);
  const reviewOwner = JSON.stringify([actor, identity, conversationId, turn.admissionKey, turn.turnId, turn.capabilityCode, turn.capabilityVersion,
    turn.task?.taskId, turn.task?.runId, turn.original, turn.requestHash, turn.material]);
  const owner = JSON.stringify([reviewOwner, turn, revision, observationKey]);
  const [state, setState] = useState<ResultView>(() => ({ owner, result: null, busy: null, error: false }));
  const [usageReviewOwner, setUsageReviewOwner] = useState<string | null>(null);
  const [stepSelection, setStepSelection] = useState<{ reviewOwner: string; key: string } | null>(null);
  const latestState = useRef(state); latestState.current = state;
  const scope = useRef({ owner, reviewOwner, current, onAccessDenied, onAdmissionChanged });
  scope.current = { owner, reviewOwner, current, onAccessDenied, onAdmissionChanged };
  const receiptTarget = receiptNavigation ?? returnedReceipt;
  const activeTarget = useRef(receiptTarget); activeTarget.current = receiptTarget;
  const attemptedTarget = useRef<{ owner: string; target: ReceiptTarget } | null>(null);
  const targetCurrent = (target: ReceiptTarget) => activeTarget.current === target
    && (!('stepRevision' in target) || target.current?.() !== false);
  const mounted = useRef(false), generation = useRef(0), flight = useRef<{ kind: ReadKind; controller: AbortController; target?: ReceiptTarget } | null>(null);
  const renderGeneration = generation.current;
  const [visibilityRevision, visibleAgain] = useReducer(value => value + 1, 0);
  const owns = () => {
    const now = useAuthStore.getState();
    return scope.current.reviewOwner === reviewOwner && currentSessionEpoch() === epoch && currentSessionSignal() === session && !session.aborted
      && !!now.token && now.sessionVerified && !!now.user && !now.user.isSaasAdmin && !!now.tenant?.tenantId && !!now.currentWorkspaceId
      && actor === JSON.stringify([now.tenant.tenantId, now.currentWorkspaceId, now.user, epoch]);
  };
  const permitted = () => owns() && scope.current.owner === owner && !document.hidden && scope.current.current();
  const interrupt = () => { generation.current++; flight.current?.controller.abort(); flight.current = null; };
  const forgetReview = () => {
    setUsageReviewOwner(previous => previous === reviewOwner ? null : previous);
    setStepSelection(previous => previous?.reviewOwner === reviewOwner ? null : previous);
  };
  useEffect(() => {
    setUsageReviewOwner(previous => previous === reviewOwner ? previous : null);
    setStepSelection(previous => previous?.reviewOwner === reviewOwner ? previous : null);
  }, [reviewOwner]);
  useEffect(() => {
    const clear = () => { interrupt(); setState({ owner, result: null, busy: null, error: false }); };
    const revoke = () => { clear(); forgetReview(); };
    clear(); mounted.current = true;
    const unsubscribe = useAuthStore.subscribe(() => { if (!owns()) revoke(); else if (!permitted()) clear(); });
    const visibility = () => { attemptedTarget.current = null; clear(); if (!document.hidden) visibleAgain(); };
    document.addEventListener('visibilitychange', visibility); session.addEventListener('abort', revoke);
    return () => { mounted.current = false; interrupt();
      unsubscribe(); document.removeEventListener('visibilitychange', visibility); session.removeEventListener('abort', revoke); };
  }, [owner, session]);
  const read = async (readRequest: ReceiptRead = { kind: 'receipts' }) => {
    if (!mounted.current || !permitted() || !validateAiConversationTurnDraft(turn) || !turn.task) throw Error('AI_SCOPE_CHANGED');
    const { kind } = readRequest;
    const selectedStep = readRequest.kind === 'step' ? readRequest.step : undefined;
    const location = readRequest.kind === 'located' ? readRequest.target : undefined;
    const returnedOrder = location && 'orderId' in location ? location : undefined;
    if (location && !targetCurrent(location)) throw conversationPresentationInterrupted();
    const singleStep = Boolean(selectedStep || location);
    const previous = singleStep && latestState.current.owner === owner ? latestState.current.result : null;
    if (selectedStep && !previous?.steps.includes(selectedStep)) throw Error('AI_REVISION_CONFLICT');
    // A manual check can replace a routine read. Subsequent automatic reads
    // cannot take over the current manual attempt or include usage.
    if (flight.current) {
      if (kind === 'automatic' || flight.current.kind !== 'automatic') throw Error('AI_BUSY');
      interrupt();
    }
    const includeUsage = kind === 'usage', selected = structuredClone(turn), taskId = selected.task!.taskId;
    const reference = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: selected.admissionKey };
    const request = { kind, controller: new AbortController(), target: location }, token = ++generation.current;
    const signal = AbortSignal.any([request.controller.signal, session]); flight.current = request;
    if (includeUsage) setUsageReviewOwner(reviewOwner);
    if (selectedStep) setStepSelection({ reviewOwner, key: taskHumanStepKey(selectedStep) });
    const retained = previous ? { ...previous, observations: { ...previous.observations }, verification: null,
      verificationUnavailable: previous.verificationUnavailable || !!previous.verification } : null;
    const retainedStep = selectedStep ?? (location && retained?.steps.find(step => matchesReceiptStep(step, location)));
    if (retained && retainedStep) {
      const key = taskHumanStepKey(retainedStep), checkedSteps = new Set(retained.checkedSteps);
      delete retained.observations[key];
      if (checkedSteps.delete(key) && !previous?.observations[key]) retained.unavailable--;
      retained.checkedSteps = checkedSteps;
    }
    setState({ owner, result: retained, busy: kind, error: false });
    const active = () => mounted.current && token === generation.current && flight.current === request && !signal.aborted && permitted()
      && (!location || targetCurrent(location));
    const check = () => { if (!active()) throw conversationPresentationInterrupted(); };
    let selectedUnavailable = false;
    const admission = async () => {
      check(); const result = await aiConversationsApi.admission(reference, signal);
      const verified = validateAiConversationAdmissionDraft(result, reference);
      if (verified && result.result && !displaySame(result.result, selected)) {
        if (mounted.current && owns() && scope.current.owner === owner) scope.current.onAdmissionChanged?.();
        throw Error('AI_REVISION_CONFLICT');
      }
      check();
      if (!verified) throw Error('AI_REVISION_CONFLICT');
      if (!result.result) throw Error('AI_RESULT_UNKNOWN');
    };
    try {
      await admission();
      const snapshot = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, signal), taskId); check();
      if (snapshot.sceneCode !== selected.capabilityCode || snapshot.sceneVersion !== selected.capabilityVersion
        || revision !== undefined && snapshot.revision !== revision
        || observationKey && taskCenterSnapshotKey(snapshot) !== observationKey) throw Error('AI_REVISION_CONFLICT');
      if (previous && taskCenterSnapshotKey(snapshot) !== taskCenterSnapshotKey(previous.snapshot)) throw Error('AI_REVISION_CONFLICT');
      const steps = taskHumanSteps(snapshot, taskId), observations: Results['observations'] = { ...retained?.observations };
      const checkedSteps = new Set(previous?.checkedSteps);
      const selectedSteps = selectedStep ? steps.filter(step => displaySame(step, selectedStep))
        : location ? steps.filter(step => matchesReceiptStep(step, location)) : steps;
      if (singleStep && selectedSteps.length !== 1) throw Error('AI_REVISION_CONFLICT');
      // Receipt endpoints can have narrower access than the Task. The final
      // admission and snapshot reads still gate publication of the whole view.
      for (let offset = 0; offset < selectedSteps.length; offset += 4) {
        const reads = await Promise.allSettled(selectedSteps.slice(offset, offset + 4).map(async step => {
          check(); const query = taskHumanStepQuery(taskId, step), result = await aiTaskCenterApi.business(query, signal); check();
          if (!originalBusinessObservation(result, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
          if (returnedOrder && result.status === 'committed' && !matchesReturnedOrder(result, returnedOrder))
            throw Error('AI_REVISION_CONFLICT');
          return { key: taskHumanStepKey(step), result: structuredClone(result) };
        }));
        check();
        for (const result of reads) {
          if (result.status === 'fulfilled') observations[result.value.key] = result.value.result;
        }
      }
      for (const step of selectedSteps) checkedSteps.add(taskHumanStepKey(step));
      const unavailable = [...checkedSteps].filter(key => !observations[key]).length;
      if (singleStep) {
        const selectedReceipt = observations[taskHumanStepKey(selectedSteps[0])];
        selectedUnavailable = !selectedReceipt || !!returnedOrder && !matchesReturnedOrder(selectedReceipt, returnedOrder);
      }
      let usage: AiTaskBudgetUsageSummaryDraft | null = previous?.usage ?? null, usageUnavailable = previous?.usageUnavailable ?? false;
      let verification: AiTaskGoalVerificationDraft | null = null;
      let verificationUnavailable = previous ? previous.verificationUnavailable || !!previous.verification : false;
      if (!singleStep && (includeUsage || verifyDeliverable)) {
        try {
          verification = await aiTaskCenterApi.verification(taskId, signal); check();
          const task = verification.plans.task;
          if (!isAiTaskGoalVerification(verification, taskId) || task.revision !== snapshot.revision || task.cursor !== snapshot.cursor
            || task.status !== snapshot.status || task.sceneCode !== snapshot.sceneCode || task.sceneVersion !== snapshot.sceneVersion)
            throw Error('AI_REVISION_CONFLICT');
        } catch (error) {
          // The original verifier reports source denial and changed evidence
          // for the whole observation. A transient verification failure remains
          // independent of receipts already read under the same Task fence.
          if (conversationReadAccessDenied(error, false) || conversationReceiptUnavailable(error)) throw error;
          check(); verification = null; verificationUnavailable = true;
        }
      }
      if (includeUsage) {
        try { usage = validateTaskUsageSummary(await aiTaskCenterApi.usageSummary(taskId, signal), taskId); check(); }
        catch { check(); usageUnavailable = true; }
      }
      await admission();
      const after = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(taskId, signal), taskId); check();
      if (taskCenterSnapshotKey(snapshot) !== taskCenterSnapshotKey(after)) throw Error('AI_REVISION_CONFLICT');
      setState({ owner, result: { snapshot, steps, observations, checkedSteps, unavailable, usage, usageRequested: includeUsage || !!previous?.usageRequested, usageUnavailable,
        verification, verificationUnavailable }, busy: null, error: false });
    } catch (error) {
      const stillReading = active();
      // Admission and Task refusals still apply after a Task revision
      // change or collapse. Individual receipt/usage refusals stay local above.
      if (mounted.current && owns() && conversationReadAccessDenied(error, stillReading)) {
        interrupt(); forgetReview();
        setState({ owner: scope.current.owner, result: null, busy: null, error: true });
        scope.current.onAccessDenied();
      } else if (stillReading) setState({ owner, result: null, busy: null, error: true });
      throw error;
    } finally {
      if (flight.current === request) {
        flight.current = null;
        if (location && !targetCurrent(location) && mounted.current && permitted()) {
          setState(view => view.owner === owner && view.busy === 'located' ? { ...view, busy: null } : view);
        }
      }
    }
    // A local receipt refusal preserves independently read siblings, but the
    // selected action must still reject so its command cannot announce success.
    if (selectedUnavailable) throw Error('AI_RESOURCE_UNAVAILABLE');
  };
  const latestRead = useRef(read); latestRead.current = read;
  const allowed = permitted();
  useEffect(() => {
    if (allowed) return;
    // A tab switch/collapse ends the disposable read. Otherwise a response
    // arriving while hidden can leave busy set and block the next visible read.
    attemptedTarget.current = null;
    interrupt(); setState({ owner, result: null, busy: null, error: false });
  }, [allowed, owner]);
  useEffect(() => {
    const request = flight.current;
    if (!request?.target || targetCurrent(request.target)) return;
    interrupt();
    setState(view => view.owner === owner && view.busy === 'located' ? { ...view, busy: null } : view);
  }, [owner, receiptTarget]);
  useEffect(() => {
    if (!allowed || !receiptTarget || !turn.task) return;
    const frame = requestAnimationFrame(() => {
      if (!mounted.current || !permitted() || !targetCurrent(receiptTarget)
        || attemptedTarget.current?.owner === owner && attemptedTarget.current.target === receiptTarget
        || flight.current && flight.current.kind !== 'automatic') return;
      attemptedTarget.current = { owner, target: receiptTarget };
      void latestRead.current({ kind: 'located', target: receiptTarget }).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [owner, receiptTarget, allowed, state.busy, visibilityRevision]);
  useEffect(() => {
    if (!autoRead || !allowed || !turn.task || activeTarget.current) return;
    const frame = requestAnimationFrame(() => {
      if (mounted.current && permitted() && !activeTarget.current) void latestRead.current({ kind: 'automatic' }).catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [owner, autoRead, verifyDeliverable, allowed, visibilityRevision]);
  const receiptRow = useRef<HTMLLIElement>(null), focusedReceipt = useRef<object | null>(null);
  const selectedReceipt = useRef<object | null>(null);
  const available = allowed && state.owner === owner ? state.result : null;
  const returnedOrder = returnedReceipt && receiptTarget === returnedReceipt && targetCurrent(returnedReceipt) ? returnedReceipt : undefined;
  const receiptStep = receiptTarget && available?.steps.find(step => {
    if (!matchesReceiptStep(step, receiptTarget) || !available.checkedSteps.has(taskHumanStepKey(step))) return false;
    return !!receiptNavigation || !!returnedOrder && matchesReturnedOrder(available.observations[taskHumanStepKey(step)], returnedOrder);
  });
  useEffect(() => {
    if (!receiptTarget || !receiptStep || selectedReceipt.current === receiptTarget || !targetCurrent(receiptTarget)) return;
    selectedReceipt.current = receiptTarget;
    const key = taskHumanStepKey(receiptStep);
    // Each explicit target selects its step once. A later refresh can replace
    // that row object while the member is reading a different step.
    setStepSelection(previous => previous?.reviewOwner === reviewOwner && previous.key === key ? previous : { reviewOwner, key });
  }, [owner, reviewOwner, receiptTarget, receiptStep]);
  useEffect(() => {
    if (!receiptTarget || !receiptStep || state.busy || focusedReceipt.current === receiptTarget || !targetCurrent(receiptTarget)) return;
    const frame = requestAnimationFrame(() => {
      const row = receiptRow.current;
      if (!row?.isConnected || !mounted.current || !permitted() || latestState.current.result !== available
        || !targetCurrent(receiptTarget)) return;
      focusedReceipt.current = receiptTarget;
      const activeElement = row.ownerDocument.activeElement;
      // The explicit GUI return also admits the panel's initial focus. The
      // workspace retires that intent as soon as the member interacts.
      if (receiptNavigation ? activeElement === receiptNavigation.origin || activeElement === row.ownerDocument.body
        : returnFocusCurrent?.(row)) {
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: 'nearest' });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [receiptTarget, receiptStep, available, state.busy]);
  if (!allowed || !turn.task) return null;
  const shown = state.owner === owner ? state : { result: null, busy: null, error: false };
  const usageReview = usageReviewOwner === reviewOwner, manualRead = Boolean(shown.busy && shown.busy !== 'automatic');
  // The selection belongs to the original turn; the selected row and its
  // contents still come from the newly verified Task snapshot.
  const selectedStepKey = stepSelection?.reviewOwner === reviewOwner ? stepSelection.key : receiptStep ? taskHumanStepKey(receiptStep) : undefined;
  const selectedStep = shown.result?.steps.find(step => taskHumanStepKey(step) === selectedStepKey);
  const currentResult = () => mounted.current && permitted() && renderGeneration === generation.current
    && latestState.current === state && state.owner === owner && !state.busy;
  const withdrawReceipt = (step: TaskHumanStep, observation: AiTaskBusinessObservationDraft) => {
    if (!currentResult()) return;
    const key = taskHumanStepKey(step);
    setState(previous => {
      const result = previous.result;
      if (previous.owner !== owner || previous.busy || result?.observations[key] !== observation) return previous;
      const observations = { ...result.observations }; delete observations[key];
      const dependsOnReceipt = result.verification?.criteria.some(({ evidence }) => evidence?.kind === 'original_core_receipt'
        && (evidence.runId === step.runId && evidence.stepId === step.stepId
          || observation.kind === 'order' && observation.status === 'committed' && evidence.resource.coreId === 'rental'
            && evidence.resource.resourceType === 'order' && evidence.resource.resourceId === observation.order.id)) ?? false;
      return { ...previous, result: { ...result, observations, unavailable: result.unavailable + 1,
        verification: dependsOnReceipt ? null : result.verification, verificationUnavailable: result.verificationUnavailable || dependsOnReceipt } };
    });
  };
  return <section aria-label={t('业务结果')} aria-busy={Boolean(shown.busy)}>
    <div className="panel-toolbar">
      {returnedOrder && <ActionButton variant="secondary" label={label('核对刚查看的订单收据', 'Check receipt for the order you visited')}
        pendingLabel={label('正在核对原订单收据…', 'Checking the original order receipt…')} disabled={manualRead}
        onAction={() => read({ kind: 'located', target: returnedOrder })} />}
      <ActionButton variant="secondary" label={label('核对全部业务结果', 'Check all business results')} disabled={manualRead} onAction={() => read()} />
      <ActionButton variant="secondary" label={label('核对业务与用量', 'Verify business and usage')} disabled={manualRead} onAction={() => read({ kind: 'usage' })} />
    </div>
    {shown.error && <Alert type="warning" title={t('当前结果不可读取或任务已变化，请重新核对。')} />}
    {returnedOrder && available && !shown.busy && !receiptStep && <p role="status">{label('刚查看的订单仍待核实。可以重新读取该步骤的原收据。',
      'The order from your last visit is still unverified. You can reread the original receipt for that step.')}</p>}
    {usageReview && !shown.busy && !shown.result && !shown.error && <p role="status">
      {label('请重新核对当前业务结果和用量。', 'Check the current business results and usage again.')}</p>}
    {shown.result && <>
      {!shown.result.steps.length && !shown.result.verification && <p className="muted">
        {label('当前尚无已登记的批准步骤。', 'No approval steps are registered.')}</p>}
      {!shown.busy && shown.result.checkedSteps.size < shown.result.steps.length && <p role="status">{label(
        '可选择其他原步骤，或核对全部业务结果。', 'Choose another original step or check all business results.')}</p>}
      {shown.result.unavailable > 0 && <Alert type="warning" title={t('部分动作的原结果不可读取，已保留可核对的结果。')} />}
       {shown.result.steps.length > 0 && <div className="panel-toolbar">
         <Select aria-label={label('选择原业务步骤', 'Select original business step')}
           placeholder={label('选择要核对的步骤', 'Select a step to check')} value={selectedStep ? selectedStepKey : undefined}
           disabled={!!shown.busy} options={shown.result.steps.map(step => ({ value: taskHumanStepKey(step),
             label: `${label('动作', 'Action')} ${step.sequence} · ${safeDisplayText(step.runId, 36)} · ${safeDisplayText(step.stepId, 36)}` }))}
           onChange={key => {
              const step = shown.result?.steps.find(row => taskHumanStepKey(row) === key);
              if (!step || !currentResult()) return;
             if (receiptTarget) { selectedReceipt.current = receiptTarget; focusedReceipt.current = receiptTarget; }
              setStepSelection({ reviewOwner, key });
              onReceiptSelectionChange?.(step);
           }} />
         <ActionButton variant="secondary" label={label('核对所选步骤收据', 'Check selected step receipt')}
           pendingLabel={label('核对中…', 'Checking…')} disabled={!!shown.busy || !selectedStep}
            onAction={() => selectedStep ? read({ kind: 'step', step: selectedStep }) : Promise.reject(Error('AI_SCOPE_CHANGED'))} />
       </div>}
      <TaskActionResults steps={shown.result.steps} observations={shown.result.observations} identity={identity}
        current={currentResult} onReceiptUnavailable={withdrawReceipt} orderReturn={orderReturn} onOpenPlan={onOpenPlan}
        focusStep={receiptStep ? { step: receiptStep, elementRef: receiptRow } : undefined} />
      {shown.result.verification && <AgentGoalVerificationSummary report={shown.result.verification} includeCriteria />}
      {shown.result.verification && <ConversationSavedQuote identity={identity} conversationId={conversationId} turn={turn}
        snapshot={shown.result.snapshot} report={shown.result.verification} current={currentResult}
        onAccessDenied={onAccessDenied} onAdmissionChanged={onAdmissionChanged} onReceiptUnavailable={evidence => {
          if (!currentResult()) return;
          setState(previous => {
            const result = previous.result;
            if (previous.owner !== owner || previous.busy || !result?.verification?.criteria.some(item => item.evidence === evidence)) return previous;
            return { ...previous, result: { ...result, verification: null, verificationUnavailable: true } };
          });
        }} />}
       {shown.result.verificationUnavailable && <p role="status">{label('交付条件尚未核实，可核对业务与用量后重新读取。',
         'Deliverable criteria are unverified. Check business results and usage to read them again.')}</p>}
      {usageReview && <BusinessVerification result={shown.result} label={label} />}
    </>}
  </section>;
}

/** These are three independently sourced observations, not a new completion
 * state or proof that a natural-language goal, payment or fulfillment is done. */
function BusinessVerification({ result, label }: { result: Results; label(zh: string, en: string): string }) {
  const observations = Object.values(result.observations);
  const committed = observations.filter(row => row.status === 'committed').length;
  const unknown = observations.filter(row => row.status === 'unknown').length;
  const notObserved = observations.filter(row => row.status === 'not_observed').length;
  const usage = result.usage;
  const statuses: Record<AiTaskSnapshotDraft['status'], [string, string]> = {
    queued: ['排队中', 'Queued'], running: ['执行中', 'Running'], waiting_input: ['等待补充', 'Awaiting input'],
    waiting_confirmation: ['等待批准', 'Awaiting approval'], waiting_external: ['等待外部结果', 'Awaiting external result'],
    cancel_requested: ['已请求取消', 'Cancellation requested'], succeeded: ['原任务已结束', 'Original task finished'],
    partially_succeeded: ['原任务部分完成', 'Original task partly completed'], failed: ['原任务失败', 'Original task failed'],
    cancelled: ['原任务已取消', 'Original task cancelled'],
  };
  return <section aria-label={label('结果核对', 'Result verification')}>
    <h4>{label('结果核对', 'Result verification')}</h4>
    <dl>
      <div><dt>{label('任务进度', 'Task progress')}</dt><dd>{label(...statuses[result.snapshot.status])}</dd></div>
      <div><dt>{label('业务收据', 'Business receipts')}</dt><dd>{result.steps.length
        ? label(`已提交 ${committed} 项；待核对 ${unknown} 项；未观察到收据 ${notObserved} 项；读取失败 ${result.unavailable} 项。`,
          `${committed} committed; ${unknown} uncertain; ${notObserved} without an observed receipt; ${result.unavailable} unreadable.`)
        : label('本轮尚无已登记的业务提交步骤。', 'No business commit step is registered for this turn.')}</dd></div>
      <div><dt>{label('用量记录', 'Usage records')}</dt><dd>{!result.usageRequested ? label('请重新核对当前用量。', 'Check the current usage again.')
        : !usage ? label('当前无法核实。', 'Could not be verified.')
        : usage.state === 'limit_exceeded' ? label('调用超过观察上限，未计算。', 'The invocation window was exceeded; no total was computed.')
          : usage.invocationCount === 0 ? label('未观察到登记调用，不能据此判定零消耗。', 'No registered invocation was observed; this does not prove zero consumption.')
            : usage.accountingComplete ? label('已登记调用的账务记录已齐。', 'Accounting records for registered invocations are complete.')
              : label('已登记调用仍有待核对账务。', 'Registered invocations still have accounting to reconcile.')}</dd></div>
    </dl>
    {usage?.state === 'observed' && usage.invocationCount > 0 && <dl>{usage.groups.map(group => <div key={`${group.unit}:${group.currency}`}>
      <dt>{group.currency ?? group.unit}</dt><dd>{label('已结算', 'Settled')} · {formatTaskCostAtoms(group, group.settledAtoms)}
        {' · '}{label('待核对占用', 'Uncertain reservation')} · {formatTaskCostAtoms(group, group.pendingAtoms)}
        {' · '}{label('预留', 'Reserved')} · {formatTaskCostAtoms(group, group.reservedAtoms)}</dd>
    </div>)}</dl>}
    {result.usageUnavailable && <p role="status">{label('用量读取失败，已保留独立核实的业务收据。', 'Usage could not be read. Independently verified business receipts are retained.')}</p>}
    <p className="muted">{label('以上覆盖原任务及已登记动作；业务收据不代表付款或履约完成，用量记录不代表供应商账单。',
      'These observations cover the original task and registered actions. Business receipts do not prove payment or fulfillment, and usage records are not provider invoices.')}</p>
  </section>;
}
