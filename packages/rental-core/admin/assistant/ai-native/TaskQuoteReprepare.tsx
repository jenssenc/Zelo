
/** Task-center consumer of the server-derived original quote selection.
 * The existing human review and linked reprepare keep their separate receipts,
 * approvals and Core execution. Mounting this consumer performs no request. */
import { useEffect, useMemo, useRef, useState } from 'react';
import { TaskHumanApproval, type TaskApprovalStepNavigation, type TaskOrderReceipt, type TaskOrderReviewReference } from './TaskHumanApproval';
import { QuoteReprepare } from './QuoteReprepare';
import type { AiWorkbenchFieldMaterialDraft, AiApprovalApplicationReferenceDraft, AiTaskHumanReviewDraft, AiTaskReviewQueryDraft } from '@rental-os/shared';
import type { WorkbenchQuoteParameterReview } from './workbench-input-review-session';
import { useRentalAssistant } from '../host';
import { withdrawReviewDrafts } from './review-draft-lifetime';
import type { QuoteWorkbenchDestination, RememberQuoteGuiDeparture } from './quote-workbench-return';

export function TaskQuoteReprepare({ taskId, identity, current, onAccessDenied, parameterReview,
  revalidateParameters, onParameterReviewed, requestedProposal, observationKey = '', quoteReturn, onOpenGui, newWorkAllowed = true,
  stepNavigation, onOpenPlan, onOpenOrderReceipt, onOpenLinkedOrderReceipt }: {
  taskId: string; identity: string; current(): boolean; onAccessDenied(): void;
  parameterReview?: WorkbenchQuoteParameterReview | null;
  revalidateParameters?(review: WorkbenchQuoteParameterReview, signal: AbortSignal): Promise<AiWorkbenchFieldMaterialDraft>;
  onParameterReviewed?(status: 'adopted' | 'conflict'): void;
  requestedProposal?: AiTaskReviewQueryDraft & { proposal: AiApprovalApplicationReferenceDraft };
  observationKey?: string;
  quoteReturn?: QuoteWorkbenchDestination;
  onOpenGui?: RememberQuoteGuiDeparture;
  newWorkAllowed?: boolean;
  stepNavigation?: TaskApprovalStepNavigation;
  onOpenPlan?(review: AiTaskHumanReviewDraft, origin: Element): void;
  onOpenOrderReceipt?(receipt: TaskOrderReceipt, origin: Element): void;
  onOpenLinkedOrderReceipt?(destination: QuoteWorkbenchDestination, origin: Element): void;
}) {
  const { currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalAssistant();
  const auth = useAuthStore(), epoch = currentSessionEpoch(), signal = currentSessionSignal();
  const authority = (state: typeof auth) => JSON.stringify([state.tenant?.tenantId, state.currentWorkspaceId, state.user, state.sessionVerified]);
  const authorization = authority(auth), owner = JSON.stringify([identity, taskId, authorization, epoch]);
  const dispatch = useMemo(() => ({}), [owner, observationKey, newWorkAllowed]);
  const [source, setSource] = useState<{ owner: string; dispatch: object; value: TaskOrderReviewReference; reviewed: boolean } | null>(null);
  const [documentVisible, setDocumentVisible] = useState(() => !document.hidden);
  const scope = useRef({ owner, current, onAccessDenied }); scope.current = { owner, current, onAccessDenied };
  const owns = () => scope.current.owner === owner && !signal.aborted && currentSessionEpoch() === epoch
    && authorization === authority(useAuthStore.getState());
  const active = () => owns() && !document.hidden && scope.current.current();
  const clear = () => setSource(previous => previous?.owner === owner ? null : previous);
  const requireReview = () => setSource(previous => previous?.owner === owner && previous.reviewed ? { ...previous, reviewed: false } : previous);
  const deny = () => { if (owns()) { withdrawReviewDrafts(signal, identity, taskId); clear(); scope.current.onAccessDenied(); } };
  const visible = documentVisible && active();
  useEffect(() => {
    const retract = () => { setDocumentVisible(!document.hidden); if (document.hidden) requireReview(); };
    setSource(previous => previous?.owner === owner ? previous : null);
    document.addEventListener('visibilitychange', retract);
    signal.addEventListener('abort', clear);
    return () => { document.removeEventListener('visibilitychange', retract); signal.removeEventListener('abort', clear); };
  }, [owner, signal]);
  useEffect(() => { if (!visible) requireReview(); }, [owner, visible]);
  const stage = quoteReturn?.kind === 'reprepare' && quoteReturn.host === 'approval' && quoteReturn.stage.selection.taskId === taskId
    ? quoteReturn.stage : undefined;
  const returnSource = stage?.stepId ? { taskId, runId: stage.selection.runId, stepId: stage.stepId,
    selection: stage.selection, original: stage.original } : null;
  const readReturnedProposal = stage?.kind === 'reissue_conditions' && returnSource && !requestedProposal && !stepNavigation;
  const reviewed = source?.owner === owner ? source : null;
  const value = reviewed?.value ?? returnSource;
  return <>
    <TaskHumanApproval key={owner} taskId={taskId} identity={identity} current={active} onAccessDenied={deny} newWorkAllowed={newWorkAllowed}
      stepNavigation={stepNavigation} onOpenPlan={onOpenPlan} onOpenOrderReceipt={onOpenOrderReceipt}
      requestedProposal={readReturnedProposal ? { taskId, runId: returnSource.runId, stepId: returnSource.stepId,
        proposal: returnSource.original } : requestedProposal} observationKey={observationKey}
      reviewOnReturn={readReturnedProposal ? stage : undefined}
      orderReturn={onOpenGui ? (step, receipt) => ({ taskId, remember: orderId => onOpenGui({ kind: 'step_order',
        runId: step.runId, stepId: step.stepId, orderId, quoteId: receipt.order.quoteId }) }) : undefined}
      onOrderReviewed={value => {
        if (!active()) return;
        setSource(value?.taskId === taskId && value.selection ? { owner, dispatch, value: structuredClone(value), reviewed: true } : null);
      }} />
    <div hidden={!visible} inert={!visible}>
    {value?.selection && value.taskId === taskId && <QuoteReprepare
      key={JSON.stringify([owner, value.selection])} selection={value.selection}
      parameterReview={parameterReview?.candidate.binding.taskId === taskId ? parameterReview : null}
      revalidateParameters={revalidateParameters} onParameterReviewed={onParameterReviewed}
      newWorkAllowed={newWorkAllowed && !!reviewed?.reviewed && reviewed.dispatch === dispatch}
      original={value.original} showOriginalApproval={false} identity={identity} current={active} onAccessDenied={deny}
      onOpenResult={onOpenLinkedOrderReceipt ? (next, origin) => onOpenLinkedOrderReceipt({ kind: 'reprepare', host: 'approval',
        stage: { ...next, stepId: value.stepId } }, origin) : undefined}
      returnStage={stage} onOpenGui={onOpenGui ? next => onOpenGui({ kind: 'reprepare', host: 'approval',
        stage: { ...next, stepId: value.stepId } }) : undefined} />}
    </div>
  </>;
}
