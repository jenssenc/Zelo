import type { createAiTaskCenterApi } from "@rental-os/rental-legacy-ai-admin/source/api/aiTaskCenter";
type AiTaskCenterApi = ReturnType<typeof createAiTaskCenterApi>;
import { useNavigate, useRentalAssistant } from "../host";
/** Original approval stays separate from replacing rejected/expired material.
 * Only server-reviewed quotations are compared; uncertainty reads the original
 * receipt, and the replacement still requires its own approval and execution. */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { AiApprovalApplicationReferenceDraft, AiQuoteSelectionProofDraft, AiWorkbenchFieldMaterialDraft } from '@rental-os/shared';
import { useAgentTaskNavigation } from '@rental-os/platform-admin/core';


import { ActionButton, Alert, ConfirmAction, Select } from "@rental-os/platform-admin/ui";
import { QuoteReprepareSession, QuoteRequestReissueSession, readQuoteReprepareOriginal, retainQuoteReprepareOriginal,
  type QuoteRequestReissueState } from './quote-reprepare-session';
import { TaskHumanApproval, TaskOrderMaterialDetails, TaskOrderQuoteComparison } from './TaskHumanApproval';
import { useAiManagementLocale } from "@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale";
import { formatTimestamp } from "@rental-os/rental-legacy-ai-admin/source/ai-native/formatters";
import { safeDisplayText } from "@rental-os/rental-legacy-ai-admin/source/ai-native/safe-display";
import { QuoteCandidateFields, QuoteConditionDraftChanges, QuoteOrderFormBoundary, type QuoteCandidateFieldsHandle } from './QuoteCandidateFields';
import { quoteNeedsOriginalOrderForm } from './quote-condition-draft';
import { ConversationExecutionStatus } from './ConversationExecutionStatus';
import { OriginalQuoteSummary } from './OriginalQuoteSummary';
import { conversationReadAccessDenied } from './conversation-read-errors';
import { useOriginalExecutionConfirmation, useOriginalMaterialConfirmation } from './useOriginalExecutionConfirmation';
import { reviewDraftSignal, withdrawReviewDrafts } from './review-draft-lifetime';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { RENTAL_AGENT_TASK_SOURCE_ID } from '../agent-task-source';
import type { QuoteReprepareReturn } from './quote-workbench-return';


import type { WorkbenchQuoteParameterReview } from './workbench-input-review-session';

export function QuoteReprepare({ selection, identity, current, onAccessDenied, original, showOriginalApproval = true,
  parameterReview, revalidateParameters, onParameterReviewed, newWorkAllowed = true, receiptOnly = false, workbenchTaskId, returnStage,
  onOpenGui, onOpenResult }: {
  selection: AiQuoteSelectionProofDraft; identity: string; current: () => boolean; onAccessDenied: () => void;
  original?: AiApprovalApplicationReferenceDraft | null; showOriginalApproval?: boolean;
  parameterReview?: WorkbenchQuoteParameterReview | null;
  revalidateParameters?(review: WorkbenchQuoteParameterReview, signal: AbortSignal): Promise<AiWorkbenchFieldMaterialDraft>;
  onParameterReviewed?(status: 'adopted' | 'conflict'): void;
  /** A changed Task observation stops new drafts/approvals. Existing unknown
   * operations retain their independent original receipt reads. */
  newWorkAllowed?: boolean;
  receiptOnly?: boolean;
  workbenchTaskId?: string;
  returnStage?: QuoteReprepareReturn;
  onOpenGui?(stage: QuoteReprepareReturn): void | (() => void);
  onOpenResult?(stage: Extract<QuoteReprepareReturn, { kind: 'replacement_order' }>, origin: Element): void;
}) {
  const { aiQuoteSelectionsApi, aiTaskCenterApi, currentSessionEpoch, currentSessionSignal, useAuthStore,
    APP_ROUTES, canAccessRoute } = useRentalAssistant();
  const navigate = useNavigate(), taskNavigation = useAgentTaskNavigation();

  const { t, locale } = useAiManagementLocale(), labelId = useId(), auth = useAuthStore();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const epoch = currentSessionEpoch(), signal = reviewDraftSignal(currentSessionSignal(), identity, selection.taskId), owner = JSON.stringify([identity, selection.draftVersion, selection.taskId,
    selection.runId, selection.selectionId, selection.originalInputRef, selection.inputHash, auth.user, auth.tenant?.tenantId, auth.currentWorkspaceId, epoch]);
  const key = `ai-quote-reprepare:${identity}:${selection.selectionId}`;
  const storage = useMemo(() => {
    try { return window.sessionStorage; } catch { return undefined; }
  }, [owner]);
  const [reference, setReference] = useState<AiApprovalApplicationReferenceDraft | null>(() => {
    try { return readQuoteReprepareOriginal(storage, `${key}:source`, selection); } catch { return null; }
  });
  const [selected, setSelected] = useState<string | null>(null), [message, setMessage] = useState<string | null>(null);
  const effectiveReference = original === undefined ? reference : original;
  const writesAllowed = newWorkAllowed && !receiptOnly;
  const scope = useRef({ owner, reference: effectiveReference, current, onAccessDenied, parameterReview, revalidateParameters,
    onParameterReviewed, newWorkAllowed: writesAllowed });
  scope.current = { owner, reference: effectiveReference, current, onAccessDenied, parameterReview, revalidateParameters,
    onParameterReviewed, newWorkAllowed: writesAllowed };
  const openedCandidate = useRef<WorkbenchQuoteParameterReview | null>(null);
  const originalStep = useRef<string | undefined>(undefined);
  const restoredStage = useRef<QuoteReprepareReturn | undefined>(undefined);
  const linkedNavigation = useRef<{ cancelled: boolean; address: string } | null>(null);
  const [linkedNavigationError, setLinkedNavigationError] = useState<{ owner: string;
    operation: QuoteRequestReissueState['operation']; denied: boolean } | null>(null);
  const conditionFields = useRef<QuoteCandidateFieldsHandle>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, [owner]);
  const permitted = () => scope.current.owner === owner && epoch === currentSessionEpoch() && !signal.aborted && !document.hidden && scope.current.current();
  const active = () => mounted.current && permitted();
  const allowWrites = () => active() && scope.current.newWorkAllowed && useAuthStore.getState().hasPermission('rental-os:order:create');
  const session = useMemo(() => new QuoteReprepareSession(selection,
    { ...aiQuoteSelectionsApi, list: aiTaskCenterApi.list }, active, () => scope.current.reference, allowWrites, storage, key), [owner]);
  const state = useSyncExternalStore(session.subscribe, session.snapshot, session.snapshot);
  const materials = useMemo(() => new QuoteRequestReissueSession(selection, { ...aiQuoteSelectionsApi,
    revalidateParameters: async (review, signal) => {
      if (!scope.current.revalidateParameters) throw Error('AI_RESOURCE_UNAVAILABLE');
      return scope.current.revalidateParameters(review, signal);
    } }, active,
    () => scope.current.reference, allowWrites, { tenantId: auth.tenant?.tenantId ?? '', workspaceId: auth.currentWorkspaceId ?? '' }, storage,
    `ai-quote-linked-request:${JSON.stringify([auth.tenant?.tenantId, auth.currentWorkspaceId, auth.user?.id, selection.selectionId])}`,
    { owner, signal }), [owner, signal]);
  const materialState = useSyncExternalStore(materials.subscribe, materials.snapshot, materials.snapshot);
  useEffect(() => { session.activate(); return () => session.dispose(); }, [session]);
  useEffect(() => {
    materials.activate();
    return () => materials.dispose();
  }, [materials]);
  const sourceRevision = JSON.stringify(effectiveReference);
  useLayoutEffect(() => {
    if (effectiveReference) materials.reviewOriginal(effectiveReference);
    session.retract(); materials.retract(); setSelected(null); setMessage(null);
  }, [session, materials, sourceRevision]);
  const parameterRevision = JSON.stringify(parameterReview);
  useEffect(() => { materials.clearConditionPreview(); }, [materials, parameterRevision]);
  const withdraw = (preserveDraft: boolean) => {
    session.retract(); materials.retract(preserveDraft); setSelected(null); setMessage(null);
  };
  const visible = permitted();
  useLayoutEffect(() => { if (!visible || !newWorkAllowed) withdraw(!signal.aborted); }, [session, materials, visible, newWorkAllowed]);
  useEffect(() => {
    const visibility = () => { if (document.hidden) { materials.parkDraft(); withdraw(true); } };
    const revoked = () => withdraw(false);
    document.addEventListener('visibilitychange', visibility); signal.addEventListener('abort', revoked);
    return () => { document.removeEventListener('visibilitychange', visibility); signal.removeEventListener('abort', revoked); };
  }, [session, materials, signal]);
  useLayoutEffect(() => {
    const cancel = () => { if (linkedNavigation.current) linkedNavigation.current.cancelled = true; };
    const visibility = () => { if (document.hidden) cancel(); };
    document.addEventListener('pointerdown', cancel, true);
    document.addEventListener('keydown', cancel, true);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('popstate', cancel);
    return () => {
      linkedNavigation.current = null;
      document.removeEventListener('pointerdown', cancel, true);
      document.removeEventListener('keydown', cancel, true);
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('popstate', cancel);
    };
  }, [owner]);
  const denyOriginal = () => {
    withdrawReviewDrafts(currentSessionSignal(), identity, selection.taskId);
    materials.forgetHiddenDraft(); withdraw(false); scope.current.onAccessDenied();
  };
  const run = async <T,>(action: () => Promise<T>, newWork = false) => {
    if (!active()) throw Error('AI_SCOPE_CHANGED');
    if (newWork && !scope.current.newWorkAllowed) throw Error('AI_REVISION_CONFLICT');
    setMessage(null);
    try { return await action(); } catch (error) {
      if (scope.current.owner === owner && epoch === currentSessionEpoch()) {
        if (conversationReadAccessDenied(error, active())) {
          materials.forgetHiddenDraft();
          if (mounted.current) denyOriginal();
        } else if (active()) setMessage(session.snapshot().locked || materials.snapshot().phase
          ? t('重新准备结果待核对，请读取原收据。')
          : error instanceof Error && error.message === 'AI_REVISION_CONFLICT'
            ? label('原条件或版本已变化，请重新读取并核对。', 'The original conditions or version changed. Read and review them again.')
            : t('暂时无法重新准备，请核对旧提案状态及新报价。'));
      }
      throw error;
    }
  };
  const preparation = state.preparation, replacement = state.replacement;
  const returnedOrder = returnStage?.kind === 'replacement_order' ? returnStage : undefined;
  const readReprepareReceipt = () => run(() => session.reconcile(returnedOrder));
  const conditions = materialState.preparation?.preparation, quoteConditions = materialState.quoteReview?.facts;
  const quoteReceipt = materialState.quoteReceipt;
  const selectionReceipt = materialState.selection?.selection.state === 'observed' ? materialState.selection.selection.receipt : null;
  const newSelection = materials.selectionProof();
  const canCreate = auth.hasPermission('rental-os:order:create'), busy = state.busy || materialState.busy;
  const linkedRequest = materialState.operation?.status === 'linked_request_recorded' ? materialState.operation : null;
  const linkedTask = linkedRequest?.task.state === 'observed' ? linkedRequest.task : null;
  const linkedFailure = linkedRequest && linkedNavigationError?.owner === owner
    && linkedNavigationError.operation === linkedRequest ? linkedNavigationError : null;
  const taskRoute = APP_ROUTES.aiTasks;
  const openLinkedTask = async () => {
    if (!active() || !linkedTask || linkedFailure?.denied || !taskRoute || !canAccessRoute(taskRoute) || busy || linkedNavigation.current)
      throw Error('AI_SCOPE_CHANGED');
    const navigation = { cancelled: false, address: window.location.href };
    linkedNavigation.current = navigation;
    setLinkedNavigationError(null);
    const current = () => active() && linkedNavigation.current === navigation && !navigation.cancelled
      && window.location.href === navigation.address && canAccessRoute(taskRoute);
    let verifying = true, linkedTaskDenied = false;
    let forget: void | (() => void) = undefined;
    try {
      const checked = await materials.verifyLinkedTask(materialState, async (receipt, readSignal) => {
        if (!current() || readSignal.aborted) throw Error('AI_SCOPE_CHANGED');
        const value = await aiTaskCenterApi.snapshot(receipt.taskId, readSignal).catch(error => {
          linkedTaskDenied = conversationReadAccessDenied(error, false);
          throw error;
        });
        if (!current() || readSignal.aborted) throw Error('AI_SCOPE_CHANGED');
        const snapshot = validateTaskCenterSnapshot(value, receipt.taskId);
        if (snapshot.sceneCode !== 'quote_clarification' || snapshot.revision !== receipt.revision || snapshot.status !== receipt.status)
          throw Error('AI_REVISION_CONFLICT');
        return taskCenterSnapshotKey(snapshot);
      });
      if (!current() || materials.snapshot() !== checked) throw Error('AI_SCOPE_CHANGED');
      verifying = false;
      const returnState = taskNavigation({ coreId: 'rental', sourceId: RENTAL_AGENT_TASK_SOURCE_ID,
        taskId: workbenchTaskId ?? selection.taskId });
      if (!current() || materials.snapshot() !== checked || workbenchTaskId && !returnState) throw Error('AI_SCOPE_CHANGED');
      if (returnState) forget = remember({ kind: 'reissue_conditions' });
      if (!current() || materials.snapshot() !== checked) throw Error('AI_SCOPE_CHANGED');
      await navigate(`${taskRoute.path}?taskId=${encodeURIComponent(linkedTask.taskId)}`, { state: returnState });
    } catch (error) {
      if (typeof forget === 'function') forget();
      const sameOwner = mounted.current && scope.current.owner === owner && scope.current.reference === effectiveReference
        && epoch === currentSessionEpoch() && !signal.aborted;
      if (linkedTaskDenied && sameOwner && materials.snapshot().operation === linkedRequest)
        setLinkedNavigationError({ owner, operation: linkedRequest, denied: true });
      else if (verifying && !linkedTaskDenied && sameOwner && conversationReadAccessDenied(error, false)) denyOriginal();
      else if (current()) setLinkedNavigationError({ owner, operation: linkedRequest, denied: false });
      throw error;
    } finally { if (linkedNavigation.current === navigation) linkedNavigation.current = null; }
  };
  const currentWork = () => active() && scope.current.newWorkAllowed && scope.current.reference === effectiveReference;
  const currentMaterialRead = (basis = materialState) => active() && !receiptOnly && !!effectiveReference
    && scope.current.reference === effectiveReference && !session.snapshot().busy && !session.snapshot().locked
    && !basis.busy && !basis.unknown && !basis.invalid;
  const mayCreateOrder = () => useAuthStore.getState().hasPermission('rental-os:order:create');
  const currentMaterials = (basis = materialState) => currentMaterialRead(basis) && scope.current.newWorkAllowed && mayCreateOrder();
  const currentUnsubmittedConditions = (basis = materialState) => !basis.phase && currentMaterialRead(basis) && mayCreateOrder();
  const currentLinkedConditions = (basis = materialState) => basis.phase === 'request' && currentMaterialRead(basis)
    && basis.operation?.status === 'linked_request_recorded' && basis.operation.task.state === 'observed';
  const readConditions = (action = materials.prepareConditions) => {
    if (!currentUnsubmittedConditions(materials.snapshot())) return Promise.reject(Error('AI_SCOPE_CHANGED'));
    return run(action);
  };
  const readLinkedConditions = () => {
    if (!currentLinkedConditions(materials.snapshot())) return Promise.reject(Error('AI_SCOPE_CHANGED'));
    return run(materials.inspectQuote);
  };
  const readLinkedReceipts = () => run(() => {
    if (session.snapshot().busy) throw Error('AI_BUSY');
    // A new read owns the selection and quote evidence used in a comparison.
    if (!session.snapshot().locked && session.snapshot().preparation) session.clearPreparation();
    return materials.reconcile();
  });
  useEffect(() => {
    if (!visible || !returnStage || restoredStage.current === returnStage || !displaySame(returnStage.selection, selection)
      || !displaySame(returnStage.original, effectiveReference)) return;
    const restoringOrder = returnStage.kind === 'replacement_order';
    const restoringLinkedRequest = !restoringOrder && !!materialState.phase;
    if (restoringOrder && !state.locked || restoringLinkedRequest && materialState.invalid
      || !restoringOrder && !restoringLinkedRequest && state.locked) return;
    const frame = requestAnimationFrame(() => {
      if (!active()) return;
      if (restoringOrder && session.snapshot().busy || restoringLinkedRequest && materials.snapshot().busy
        || !restoringOrder && !restoringLinkedRequest && !currentUnsubmittedConditions(materials.snapshot())) return;
      restoredStage.current = returnStage;
      const read = restoringOrder ? readReprepareReceipt() : restoringLinkedRequest ? readLinkedReceipts().then(async () => {
        if (restoredStage.current === returnStage && currentLinkedConditions(materials.snapshot())) await readLinkedConditions();
      }) : readConditions();
      void read.catch(() => undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [returnStage, visible, session, materials, newWorkAllowed, sourceRevision, state.locked, state.busy,
    materialState.phase, materialState.invalid, materialState.busy]);
  const remember = (stage: { kind: 'reissue_conditions' } | { kind: 'replacement_order'; target: NonNullable<typeof replacement>; orderId: string }) => {
    if (!onOpenGui) return;
    if (!active() || !effectiveReference || !displaySame(scope.current.reference, effectiveReference)) throw Error('AI_SCOPE_CHANGED');
    return onOpenGui({ ...stage, selection, original: effectiveReference, stepId: originalStep.current });
  };
  const saveRequest = useOriginalMaterialConfirmation(materialState, materials.snapshot,
    () => currentMaterials() && !materialState.phase && !materialState.conditionConflicts.length && conditions?.status === 'ready');
  const resolveConditions = useOriginalMaterialConfirmation(materialState, materials.snapshot,
    () => currentMaterials() && !materialState.phase && !!materialState.candidate && materialState.conditionConflicts.length > 0);
  const saveQuote = useOriginalMaterialConfirmation(materialState, materials.snapshot,
    () => currentMaterials() && materialState.phase === 'request' && quoteConditions?.status === 'ready');
  const selectQuote = useOriginalMaterialConfirmation(materialState, materials.snapshot,
    () => currentMaterials() && materialState.phase === 'quote' && !!materialState.selectionPreparation);
  const selectionCanStart = !!linkedTask && linkedRequest?.admission === 'current_policies_available'
    && selectionReceipt?.state === 'selected_not_approved';
  const startSelection = useOriginalMaterialConfirmation(materialState, materials.snapshot,
    () => currentMaterials() && materialState.phase === 'selection' && !!newSelection && selectionCanStart);
  const readLinkedPreparation = () => run(async () => {
    if (!newSelection) throw Error('AI_RESULT_UNKNOWN');
    const current = () => scope.current.reference === effectiveReference && materials.currentSelection(materialState, newSelection);
    await session.inspectLinked(newSelection, current);
    const compared = session.snapshot().preparation?.replacement;
    if (!compared || !current()) { session.clearPreparation(); throw Error('AI_REVISION_CONFLICT'); }
    materials.acknowledgePrepared(materialState, compared);
  });
  const prepareApproval = useOriginalExecutionConfirmation(state, session.snapshot, () => currentWork() && allowWrites() && !materials.snapshot().busy);
  const confirm = (requireCurrent: () => void, action: () => Promise<unknown>) => async () => {
    requireCurrent();
    await run(action, true);
  };
  const replacementReceipt = returnedOrder && displaySame(returnedOrder.target, replacement) ? returnedOrder : undefined;
  const replacementReview = replacement && (!receiptOnly || replacementReceipt) &&
    <TaskHumanApproval key={JSON.stringify([owner, replacement.taskId, replacement.runId])} taskId={replacement.taskId}
      runId={replacement.runId} identity={identity} current={() => active() && session.snapshot().replacement === replacement}
      onAccessDenied={() => {
        withdrawReviewDrafts(currentSessionSignal(), identity, replacement.taskId);
        if (!mounted.current || !permitted() || session.snapshot().replacement !== replacement) return;
        session.retract();
        setMessage(label('新提案或原订单当前不可读取，可重新核对原报价准备收据。',
          'The replacement proposal or order is unavailable. Check the original quote preparation receipt again.'));
      }} expectedProposal={replacement} readReceiptOnReturn={replacementReceipt}
      receiptOnly={receiptOnly} newWorkAllowed={writesAllowed}
      onOpenOrderReceipt={onOpenResult && !receiptOnly ? (receipt, origin) => {
        if (!active() || !effectiveReference || scope.current.reference !== effectiveReference || session.snapshot().replacement !== replacement
          || receipt.taskId !== replacement.taskId || receipt.runId !== replacement.runId || receipt.stepId !== replacement.stepId
          || receipt.order.quoteId !== replacement.quoteId) return;
        onOpenResult({ kind: 'replacement_order', selection, original: effectiveReference, stepId: originalStep.current,
          target: replacement, orderId: receipt.order.id }, origin);
      } : undefined}
      orderReturn={step => step.runId === replacement.runId && step.stepId === replacement.stepId
        ? { taskId: workbenchTaskId ?? selection.taskId, remember: orderId => remember({ kind: 'replacement_order', target: replacement, orderId }) }
        : undefined} />;
  if (receiptOnly) return <section aria-label={label('新报价原订单收据', 'Original order receipt for the replacement quote')} aria-busy={state.busy}>
    <ActionButton label={label('核对原报价准备收据', 'Check the original quote preparation receipt')}
      disabled={state.busy || !state.locked || !returnedOrder} onAction={readReprepareReceipt} />
    {(message || !state.locked || state.feedback === 'unknown' && !replacementReceipt) && <Alert type="warning"
      title={message || label('新提案与原订单暂未核实。请使用原定位重新核对。', 'The replacement proposal and order are unverified. Check their original references again.')} />}
    {replacementReview}
  </section>;
  return <>
    {!newWorkAllowed && <Alert type="warning" title={label('继续报价前请核对原提案和任务控制。已填写条件和原操作定位保留。',
      'Check the original proposal and task control before proceeding with the quote. Your conditions and original operation reference are retained.')} />}
    {showOriginalApproval && <TaskHumanApproval taskId={selection.taskId} runId={selection.runId} identity={identity} current={active}
      onAccessDenied={denyOriginal} newWorkAllowed={newWorkAllowed} onOrderReviewed={value => {
        if (!active()) return;
        originalStep.current = value?.stepId;
        if (value === null) {
          // Keep only manual edits while the original proposal is reverified.
          materials.parkDraft(); scope.current.reference = null; setReference(null); session.retract(); materials.retract();
          return;
        }
        if (value.taskId !== selection.taskId || value.runId !== selection.runId) return;
        try {
          const saved = retainQuoteReprepareOriginal(storage, `${key}:source`, selection, value.original);
          scope.current.reference = saved; setReference(saved);
        } catch {
          session.retract(); scope.current.reference = null; setReference(null);
          setMessage(t('原提案定位未能保留，不能重新准备。'));
        }
      }} />}
    <section aria-label={t('重新准备报价')} aria-busy={state.busy}>
      <h4>{t('重新准备报价')}</h4>
      <p className="muted">{t('旧提案拒绝或失效后，可选择已准备的新报价重新提交审批。')}</p>
      <section aria-label={t('按新条件准备报价')} aria-busy={materialState.busy}>
        <div className="panel-toolbar">
          {parameterReview?.candidate.binding.taskId === selection.taskId && <ConfirmAction label={t('采用候选租赁条件')}
            disabled={!newWorkAllowed || busy || state.locked || !!materialState.phase || materialState.unknown || materialState.invalid
              || materialState.conditionConflicts.length > 0 || !effectiveReference || !canCreate || !revalidateParameters || Date.parse(parameterReview.expiresAt) <= Date.now()}
            prompt={t('将已核对候选填入新条件？已填写的合法输入会保留，关联请求、Core 报价、选单和新批准仍需分别确认。')}
            onStateChange={next => {
              if (next === 'confirming') openedCandidate.current = parameterReview;
              if (next === 'idle') openedCandidate.current = null;
            }}
            onConfirm={() => run(async () => {
              const review = openedCandidate.current;
              openedCandidate.current = null;
              if (!review || scope.current.parameterReview !== review) throw Error('AI_REVISION_CONFLICT');
              await materials.adoptParameters(review, () => scope.current.parameterReview ?? null);
              if (active()) scope.current.onParameterReviewed?.(materials.snapshot().parameterFeedback ?? 'conflict');
            }, true)} />}
          {materialState.phase ? <ActionButton label={label('核对关联请求及原收据', 'Check the linked request and original receipts')} disabled={busy || materialState.invalid}
            onAction={readLinkedReceipts} /> : <ActionButton label={newWorkAllowed ? t('输入新的租赁条件') : label('读取原表单条件', 'Read original form conditions')}
            disabled={!currentUnsubmittedConditions()} onAction={() => readConditions()} />}
        </div>
        {materialState.invalid && <Alert type="warning" title={t('原新材料定位不可读取，不能重新发起。')} />}
        {materialState.parameterFeedback === 'conflict' && <Alert type="warning"
          title={t('候选与已填写内容不同；已保留原输入，请逐项核对。')} />}
        {materialState.candidate && !materialState.phase && <>
          {materialState.conditionConflicts.length > 0 && <>
            <QuoteConditionDraftChanges changes={materialState.conditionConflicts} current={materialState.candidate}
              disabled={!newWorkAllowed || busy || state.locked || !canCreate}
              onEditField={field => {
                if (!currentMaterials() || materials.snapshot() !== materialState) return;
                if (!conditionFields.current?.focusField(field)) setMessage(label('当前字段不可编辑，请重新核对条件。',
                  'This field is not editable. Read the current conditions again.'));
              }} />
            <h4>{label('当前条件', 'Current conditions')}</h4>
          </>}
          <QuoteCandidateFields ref={conditionFields} value={materialState.candidate} preparation={conditions}
            taskOrigin={{ taskId: workbenchTaskId ?? selection.taskId,
              current: () => currentUnsubmittedConditions() && materials.snapshot() === materialState && !materialState.conditionConflicts.length,
              verifyDeparture: () => run(async () => {
                const verified = await materials.verifyManualForm(materialState);
                if (!verified) throw Error('AI_REVISION_CONFLICT');
                return () => currentUnsubmittedConditions(verified) && materials.snapshot() === verified;
              }),
              reread: () => readConditions(),
              remember: () => remember({ kind: 'reissue_conditions' }) }}
            disabled={!newWorkAllowed || busy || state.locked || !canCreate}
            onChange={(value, listEdit) => {
              if (!scope.current.newWorkAllowed) throw Error('AI_REVISION_CONFLICT');
              materials.editConditions(value, listEdit);
            }} />
          {materialState.conditionConflicts.length > 0 && <ConfirmAction
            label={label('保留当前表单，结束旧输入对照', 'Keep this form and finish comparing edits')}
            disabled={!newWorkAllowed || busy || state.locked || !canCreate}
            prompt={label('确认已处理上方保留的人工改动？将只保留当前表单，随后仍需核对新条件；此步不保存请求或执行。',
              'Have you reviewed the retained edits above? Keep only the current form, then review its conditions. This does not save a request or execute it.')}
            onStateChange={resolveConditions.onStateChange}
            onConfirm={confirm(resolveConditions.requireCurrent, async () => materials.resolveConditionConflicts())} />}
          <ActionButton label={t('核对新租赁条件')} disabled={!currentUnsubmittedConditions() || materialState.conditionConflicts.length > 0}
            onAction={() => readConditions(materials.inspectConditions)} />
        </>}
        {conditions && !materialState.phase && <>
          {'request' in conditions && <p>{formatTimestamp(conditions.request.startAt).value} → {formatTimestamp(conditions.request.endAt).value}
            {' · '}{t(conditions.request.fulfillmentMode)}{' · '}{t('商品行数')}: {conditions.request.lines.length}</p>}
          {conditions.status === 'ready' ? <ConfirmAction label={t('保存关联的新请求')}
            disabled={!newWorkAllowed || busy || state.locked || !canCreate || materialState.conditionConflicts.length > 0}
            prompt={t('按已核对的客户、商品、租期和履约条件保存关联的新请求？Core 报价、选单和新批准仍需分别确认。')}
            onStateChange={saveRequest.onStateChange} onConfirm={confirm(saveRequest.requireCurrent, materials.createRequest)} />
            : <Alert type="warning" title={t('新条件尚未齐备，请完成当前 Core 候选选择或补充信息。')} />}
        </>}
        {linkedRequest && <p role="status">{linkedTask
          ? label('关联新请求已记录，后续任务已核到。', 'The linked request is recorded and its follow-up task has been observed.')
          : label('关联新请求已记录，后续任务尚未核到。请按原操作继续核对。',
            'The linked request is recorded. Its follow-up task is unverified. Check the same original operation.')}</p>}
        {linkedTask && !linkedFailure?.denied && taskRoute && canAccessRoute(taskRoute) && <ActionButton variant="secondary" disabled={busy}
          label={label('查看原关联任务', 'View the linked task')}
          pendingLabel={label('正在核对原关联任务', 'Checking the linked task')}
          successLabel={label('已打开原关联任务', 'Linked task opened')} onAction={openLinkedTask} />}
        {linkedFailure && <Alert type="warning" title={linkedFailure.denied
          ? label('当前无权打开原关联任务。可继续核对获权的原收据。', 'Access to the linked task is unavailable. Authorized original receipts can still be checked.')
          : label('原关联任务暂不可打开，可按原操作重读后再试。', 'The linked task cannot be opened. Read the original operation and try again.')} />}
        {linkedTask && materialState.phase === 'request' && <>
          <ActionButton label={t('读取新请求的报价条件')} disabled={!currentLinkedConditions()} onAction={readLinkedConditions} />
          {quoteConditions && <>
            {'request' in quoteConditions && <p>{formatTimestamp(quoteConditions.request.startAt).value} → {formatTimestamp(quoteConditions.request.endAt).value}
              {' · '}{t(quoteConditions.request.fulfillmentMode)}{' · '}{t('商品行数')}: {quoteConditions.request.lines.length}</p>}
            {quoteConditions.status === 'ready' ? <ConfirmAction label={t('核价并保存新报价')} disabled={!newWorkAllowed || busy || state.locked || !canCreate}
              prompt={t('确认当前租赁条件，请求 Core 核价并保存这张新报价？此步不批准或创建订单。')}
              onStateChange={saveQuote.onStateChange} onConfirm={confirm(saveQuote.requireCurrent, materials.confirmQuote)} />
              : quoteNeedsOriginalOrderForm(null, quoteConditions) ? <QuoteOrderFormBoundary taskOrigin={{ taskId: workbenchTaskId ?? selection.taskId,
                current: () => currentLinkedConditions() && materials.snapshot() === materialState,
                verifyDeparture: () => run(async () => {
                  const verified = await materials.verifyLinkedManualForm(materialState);
                  if (!verified) throw Error('AI_REVISION_CONFLICT');
                  return () => currentLinkedConditions(verified) && materials.snapshot() === verified;
                }),
                reread: readLinkedConditions,
                remember: () => remember({ kind: 'reissue_conditions' }) }} />
              : <Alert type="warning" title={t('当前新请求的报价条件已变化或未齐备，请按原业务流程处理。')} />}
          </>}
        </>}
        {quoteReceipt.state === 'saved' && <section aria-label={label('关联请求的已保存报价', 'Saved quote for the linked request')}>
          <h5>{label('关联请求的已保存报价', 'Saved quote for the linked request')}</h5>
          {quoteReceipt.result.status === 'expired' && <p role="status">{label('原报价已过期，以下为保存时的材料。',
            'The original quote has expired. Its saved details are shown below.')}</p>}
          <OriginalQuoteSummary quote={quoteReceipt.result.quote} />
        </section>}
        {quoteReceipt.state === 'unverified' && <p role="status">{label('报价原收据待核实，请继续核对同一关联请求。',
          'The quote receipt is unverified. Check the same linked request again.')}</p>}
        {quoteReceipt.state === 'unavailable' && <p role="status">{label('当前无法读取这张报价的原收据。',
          'The original receipt for this quote is unavailable.')}</p>}
        {linkedTask && materialState.phase === 'quote' && quoteReceipt.state === 'saved' && quoteReceipt.result.status === 'quoted'
          && <ActionButton label={t('读取新报价选单')} disabled={busy || state.locked || materialState.unknown}
            onAction={() => run(materials.inspectSelection)} />}
        {materialState.selectionPreparation && <>
          <TaskOrderMaterialDetails order={materialState.selectionPreparation.material} />
          <ConfirmAction label={t('明确选择新报价')} disabled={!newWorkAllowed || busy || state.locked || !canCreate || materialState.unknown}
            prompt={t('确认这张新报价的客户、商品、租期、履约和金额，保存原选单？仍需对比新旧材料并取得新批准。')}
            onStateChange={selectQuote.onStateChange} onConfirm={confirm(selectQuote.requireCurrent, materials.selectQuote)} />
        </>}
        {selectionReceipt && <p role="status">{selectionReceipt.state === 'selected_not_approved'
          ? label('新报价选单已保存。可从原提案核对审批状态。', 'The new quote selection is saved. Check the original proposal for approval status.')
          : label('已核到原选单，当前版本已失效。', 'The original selection was found. Its version is no longer current.')}</p>}
        {materialState.selectionUnavailable && <p role="status">{label('当前无法读取这份原选单。', 'This original quote selection is unavailable.')}</p>}
        {materialState.phase === 'selection' && newSelection && <ConfirmAction label={t('准备新报价提案')}
          disabled={!newWorkAllowed || busy || state.locked || !canCreate || materialState.unknown || !selectionCanStart}
          prompt={t('启动这份新选单的原提案准备？随后核对新旧材料并重新批准，不沿用旧批准。')}
          onStateChange={startSelection.onStateChange} onConfirm={confirm(startSelection.requireCurrent, materials.startSelection)} />}
        {materialState.phase === 'start' && newSelection && <ActionButton label={t('核对这份新旧报价')} disabled={busy || state.locked}
          onAction={readLinkedPreparation} />}
        {materialState.startResponse && <ConversationExecutionStatus execution={materialState.startResponse}
          current={() => active() && materials.snapshot().startResponse === materialState.startResponse} />}
        {materialState.unknown && <Alert type="warning" title={t('原新材料操作待核对，只读取原收据；不重新发起请求、报价或选单。')} />}
        {materialState.requestEditsRetained && <p role="status">{label('本次人工条件已保留。请核对关联请求的原收据。',
          'Your edits for this request are retained. Check the original receipt for the linked request.')}</p>}
        {materialState.operation?.status === 'not_observed' && <p>{t('未观察到原新请求，不证明没有提交；保留原定位继续核对。')}</p>}
        {materialState.phase === 'selection' && linkedTask && linkedRequest?.admission === 'unavailable'
          && <p>{t('当前新任务尚不可启动，仍可核对已记录的原操作。')}</p>}
      </section>
      <div className="panel-toolbar">
        <ActionButton label={t(state.locked ? '核对原重新准备结果' : '读取待审批的新报价')}
          disabled={state.busy || !state.locked && !effectiveReference}
          onAction={() => state.locked ? readReprepareReceipt() : run(async () => { setSelected(null); await session.list(); })} />
        {!state.locked && state.items.length > 0 && <>
          <label id={labelId}>{t('新报价任务')}</label>
          <Select aria-labelledby={labelId} value={selected} disabled={state.busy}
            options={state.items.map(row => ({ value: row.taskId,
              label: `${formatTimestamp(row.createdAt).value} · ${safeDisplayText(row.taskId, 36)}` }))}
            onChange={(value: unknown) => { setSelected(typeof value === 'string' ? value : null); session.clearPreparation(); }} />
          <ActionButton label={t('核对新旧报价')} disabled={state.busy || !selected}
            onAction={() => run(() => selected ? session.inspect(selected) : Promise.reject(Error('AI_INVALID_INPUT')))} />
        </>}
        {!state.locked && state.nextCursor && <ActionButton label={t('读取下一页新报价')} disabled={state.busy}
          onAction={() => run(async () => { setSelected(null); await session.list(state.nextCursor ?? undefined); })} />}
      </div>
      {!effectiveReference && !state.locked && <p className="muted">{t('请先审阅原等待提案，保留这次报价的审批定位。')}</p>}
      {state.listed && !state.items.length && <p>{t('当前没有可选的新报价，可在上方输入并准备新的租赁条件。')}</p>}
      {preparation && <>
        <TaskOrderQuoteComparison key={JSON.stringify([preparation.originalReview.proposal.payloadHash, preparation.replacementReview.proposal.payloadHash])}
          before={preparation.originalReview} after={preparation.replacementReview} />
        <section aria-label={t('旧报价材料')}><h4>{t('旧报价材料')}</h4>
          <TaskOrderMaterialDetails order={preparation.originalReview.deterministic.order} /></section>
        <section aria-label={t('新报价材料')}><h4>{t('新报价材料')}</h4>
          <TaskOrderMaterialDetails order={preparation.replacementReview.deterministic.order} /></section>
        <ConfirmAction label={t('按新报价重新准备审批')} disabled={!newWorkAllowed || busy || !canCreate || !state.ready || state.locked}
          prompt={t('确认客户、租期、履约、服务和金额的变化？原提案保留，新提案仍须重新批准，此步不创建订单。')}
          onStateChange={prepareApproval.onStateChange} onConfirm={confirm(prepareApproval.requireCurrent, session.confirm)} />
      </>}
      {replacementReview && <>
        {!replacementReceipt && <Alert type="success" title={label('新报价提案已准备', 'Replacement quote proposal prepared')}
          description={label('请核对本次提案的审批和原订单收据。', 'Review this proposal’s approval and original order receipt.')} />}
        {replacementReview}
      </>}
      {message && <Alert type="warning" title={message} />}
      {state.feedback === 'unknown' && state.locked && <Alert type="warning"
        title={t('原重新准备结果未确认，保留原定位，只读取原收据。')} />}
    </section>
  </>;
}
