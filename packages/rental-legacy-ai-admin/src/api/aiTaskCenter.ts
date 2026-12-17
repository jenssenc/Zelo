/** Observation methods never execute. Only explicit human decision/continue
 * methods mutate; original server domain policies and hosts remain mandatory.
 * Canonical HTTP retains tenant/session handling and abort lifetimes. */
import { AI_TASK_CENTER_HTTP_DRAFT, AI_TASK_BUSINESS_LOCATORS, isAiTaskBusinessLocatorPage,
  isAiTaskProfileReceipt, type AiTaskProfileReceiptQueryDraft,
  type AiTaskMetadataPageDraft, type AiTaskMetadataQueryDraft,
  type AiTaskSnapshotDraft, type AiTaskEventPageDraft, type AiTaskEventResetDraft,
  type AiTaskModelObservationDraft, type AiTaskBudgetUsagePageDraft, type AiTaskBudgetUsageSummaryDraft,
  type AiTaskOutcomeSampleDraft, type AiTaskPerformanceObservationDraft, type AiTaskClientVisibleReportDraft,
  type AiTaskClientVisibleReceiptDraft, type AiTaskConfirmationHistoryDraft,
  type AiTaskReviewQueryDraft, type AiTaskDecisionQueryDraft, type AiTaskHumanReviewDraft, type AiTaskHumanDecisionReceiptDraft,
  type AiTaskBusinessObservationDraft, type AiTaskHumanContinueDraft, type AiTaskHumanContinuationDraft,
  type AiTaskModelSourceQueryDraft, type AiTaskModelSourceObservationDraft,
  type AiTaskStopQueryDraft, type AiTaskStopObservationDraft, type AiTaskClarificationAnswerDraft,
  type AiTaskClarificationObservationDraft, type AiTaskClarificationProgressDraft, type AiTaskClarificationReceiptQueryDraft } from "@rental-os/shared/ai-admin";
import type { AdminRuntime } from "@rental-os/platform-admin/runtime";
import { isAiTaskWorkspaceReference, type AiTaskWorkspaceReferenceDraft } from '@rental-os/shared/ai-admin';
import { AI_TASK_PENDING_APPROVAL, AI_TASK_PENDING_INPUT, AI_TASK_STORED_RECEIPT, AI_TASK_STORED_RECEIPT_PAGE, AI_TASK_TERMINAL_STEPS, aiMemberNameTaskApprovalObservation,
  AI_TASK_ORIGINAL_GOAL_LABELS, isAiTaskOriginalGoalLabelPage, isAiTaskOriginalGoalLabelQuery,
  isAiTaskPendingApproval, isAiTaskPendingInput, isAiTaskStoredReceipt, isAiTaskStoredReceiptPage, isAiTaskTerminalSteps,
  type AiTaskOriginalGoalLabelBasisDraft,
  type AiMemberNameTaskApprovalQuery, type AiTaskPendingApprovalQueryDraft, type AiTaskPendingInputQueryDraft,
  type AiTaskStoredReceiptDraft, type AiTaskStoredReceiptQueryDraft, type AiTaskStoredReceiptPageDraft, type AiTaskStoredReceiptPageQueryDraft } from '@rental-os/shared';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, isAiTaskPlanObservation,
  type AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { isAiTaskGoalVerification, type AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { AI_APPROVAL_RESPONSE_TIMEOUT_MS, AI_EXECUTION_RESPONSE_TIMEOUT_MS } from "./aiRequestTiming";
import { isAiTaskRelatedRead, type AiTaskRelatedRead, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import { captureTaskCenterWriteRefresh, observeTaskCenterReceipt, watchTaskCenterAttentionChanges, type TaskCenterAttentionListener,
  type TaskCenterWorkspace } from './task-center-attention-changes';

export { captureTaskCenterAttentionChange, captureTaskCenterWriteRefresh } from './task-center-attention-changes';

type TaskCenterAction = Exclude<keyof typeof AI_TASK_CENTER_HTTP_DRAFT, 'basePath'>;
const sameStep = (result: AiTaskReviewQueryDraft | undefined, input: AiTaskReviewQueryDraft) =>
  result?.taskId === input.taskId && result.runId === input.runId && result.stepId === input.stepId;

/** A legacy or otherwise generic 404 does not identify an unconfigured source. */
export function isTaskCenterRelatedSourceNotConfigured(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { code?: unknown; reason?: unknown } } } | null)?.response;
  return response?.status === 404 && response.data?.code === 'AI_RESOURCE_UNAVAILABLE'
    && response.data.reason === 'task_relation_not_configured';
}

export function createAiTaskCenterApi(runtime: AdminRuntime, workspace?: TaskCenterWorkspace) {
const { currentSessionSignal } = runtime;
async function read<T>(action: TaskCenterAction, data: unknown, signal: AbortSignal): Promise<T> {
  if (typeof AI_TASK_CENTER_HTTP_DRAFT[action] !== 'string' || signal.aborted) throw Error('AI_RESOURCE_UNAVAILABLE');
  const result = await runtime.request<T>(`/${AI_TASK_CENTER_HTTP_DRAFT.basePath}/${AI_TASK_CENTER_HTTP_DRAFT[action]}`,
    { method: "post", data, signal: AbortSignal.any([signal, currentSessionSignal()]),
      ...(action === 'stop' ? { retryAuthentication: false } : {}),
      ...(action === 'decision' ? { timeout: AI_APPROVAL_RESPONSE_TIMEOUT_MS }
        : ['continue', 'continueInput'].includes(action) ? { timeout: AI_EXECUTION_RESPONSE_TIMEOUT_MS } : {}) });
  return result;
}
async function observeChange<T>(action: TaskCenterAction, input: unknown, signal: AbortSignal, confirmed?: (value: T) => boolean): Promise<T> {
  if (action === 'decisionReceipt' || action === 'inputReceipt' || action === 'stopReceipt')
    return observeTaskCenterReceipt(runtime, workspace, signal, () => read<T>(action, input, signal), value => confirmed?.(value) === true);
  const refresh = captureTaskCenterWriteRefresh(runtime, workspace, signal);
  try {
    const result = await read<T>(action, input, signal);
    refresh.settled();
    return result;
  } catch (error) {
    refresh.failed(error);
    throw error;
  }
}
const clarification = (action: 'resumeInput' | 'inputReceipt' | 'continueInput',
  input: AiTaskClarificationAnswerDraft | AiTaskClarificationReceiptQueryDraft, signal: AbortSignal) => {
  const original = 'submission' in input ? input.submission : input.reference;
  return observeChange<AiTaskClarificationProgressDraft>(action, input, signal, result =>
    result?.taskId === original.taskId && result.requestId === original.requestId && result.automaticRetry === false
    && result.businessExecution === 'not_inferred_from_input' && result.receipt?.state === 'observed');
};
const decision = (action: 'decision' | 'decisionReceipt', input: AiTaskDecisionQueryDraft, signal: AbortSignal) =>
  observeChange<AiTaskHumanDecisionReceiptDraft>(action, input, signal, result => {
    if (!sameStep(result, input) || result.businessExecution !== 'not_attested' || result.receipt?.kind !== 'recorded') return false;
    const record = result.receipt.record;
    return record?.proposalId === input.proposal.proposalId && record.proposalRevision === input.proposal.proposalRevision
      && record.payloadHash === input.proposal.reviewedPayloadHash
      && record.decision === (input.proposal.decision === 'approve' ? 'approved' : 'rejected');
  });
const stop = (action: 'stop' | 'stopReceipt', input: AiTaskStopQueryDraft, signal: AbortSignal) =>
  observeChange<AiTaskStopObservationDraft>(action, input, signal, result => result?.status === 'observed'
    && result.taskId === input.taskId && result.expectedRevision === input.expectedRevision
    && result.cancellation === 'request_not_rollback' && result.automaticRetry === false
    && result.remoteCancellation === 'not_attested' && result.budgetRelease === 'not_attempted');
return Object.freeze({
  subscribeAttentionChanges: (listener: TaskCenterAttentionListener) =>
    workspace ? watchTaskCenterAttentionChanges(runtime, workspace, listener) : () => {},
  storedReceipt: async (query: AiTaskStoredReceiptQueryDraft, signal: AbortSignal): Promise<AiTaskStoredReceiptDraft> => {
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    return observeTaskCenterReceipt(runtime, workspace, active, async () => {
      const result = await read<unknown>(query.view === AI_TASK_STORED_RECEIPT.decision ? 'decisionReceipt' : 'inputReceipt', query, active);
      if (active.aborted) throw Error('AI_SCOPE_CHANGED');
      if (!isAiTaskStoredReceipt(result, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
      return result;
    }, value => value.receipt !== null);
  },
  storedReceiptPage: async (query: AiTaskStoredReceiptPageQueryDraft, signal: AbortSignal): Promise<AiTaskStoredReceiptPageDraft> => {
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    const result = await read<unknown>(query.view === AI_TASK_STORED_RECEIPT_PAGE.decisions ? 'decisionReceipt' : 'inputReceipt', query, active);
    if (active.aborted) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskStoredReceiptPage(result, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  verification: async (taskId: string, signal: AbortSignal): Promise<AiTaskGoalVerificationDraft> => {
    const result = await read<unknown>('verification', { taskId }, signal);
    if (!isAiTaskGoalVerification(result, taskId)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  plans: async (taskId: string, signal: AbortSignal): Promise<AiTaskPlanObservationDraft> => {
    const result = await read<unknown>('plans', { taskId }, signal);
    if (!isAiTaskPlanObservation(result, taskId)
      || new TextEncoder().encode(JSON.stringify(result)).length > AI_TASK_PLAN_OBSERVATION_LIMITS.bytes) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  originalGoalLabels: async (tasks: readonly AiTaskOriginalGoalLabelBasisDraft[], signal: AbortSignal) => {
    const request = { view: AI_TASK_ORIGINAL_GOAL_LABELS.view, tasks };
    if (!isAiTaskOriginalGoalLabelQuery(request)) throw Error('AI_INVALID_INPUT');
    const result = await read<unknown>('plans', request, signal);
    if (signal.aborted) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskOriginalGoalLabelPage(result, request)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  workspace: async (taskId: string, signal: AbortSignal, relation?: AiTaskReadRelation): Promise<AiTaskWorkspaceReferenceDraft> => {
    const result = await read<unknown>('workspace', { taskId, ...(relation ? { relation } : {}) }, signal);
    const observedId = result && typeof result === 'object' && 'taskId' in result ? result.taskId : undefined;
    if (typeof observedId !== 'string' || !isAiTaskWorkspaceReference(result, observedId)) throw Error('AI_RESOURCE_UNAVAILABLE');
    // A valid reference to another Task must not use the unavailable-reader fallback.
    if (result.taskId !== taskId) throw Error('AI_SCOPE_CHANGED');
    return result;
  },
  input: (taskId: string, signal: AbortSignal) => read<AiTaskClarificationObservationDraft>('input', { taskId }, signal),
  pendingInput: async (taskId: string, signal: AbortSignal, reference?: AiTaskPendingInputQueryDraft['reference']) => {
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    const query = { view: AI_TASK_PENDING_INPUT, taskId, ...(reference && { reference }) };
    const value = await read<unknown>('input', query, active);
    if (active.aborted) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskPendingInput(value, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return value;
  },
  resumeInput: (input: AiTaskClarificationAnswerDraft, signal: AbortSignal) => clarification('resumeInput', input, signal),
  inputReceipt: (input: AiTaskClarificationAnswerDraft | AiTaskClarificationReceiptQueryDraft, signal: AbortSignal) => clarification('inputReceipt', input, signal),
  continueInput: (input: AiTaskClarificationAnswerDraft | AiTaskClarificationReceiptQueryDraft, signal: AbortSignal) => clarification('continueInput', input, signal),
  list: (input: AiTaskMetadataQueryDraft, signal: AbortSignal) => read<AiTaskMetadataPageDraft>("list", input, signal),
  snapshot: (taskId: string, signal: AbortSignal) => read<AiTaskSnapshotDraft>("snapshot", { taskId }, signal),
  terminalSteps: async (taskId: string, signal: AbortSignal, stepId?: string) => {
    const query = { view: AI_TASK_TERMINAL_STEPS.view, taskId, ...(stepId === undefined ? {} : { stepId }) };
    const value = await read<unknown>('snapshot', query, signal);
    if (!isAiTaskTerminalSteps(value, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return value;
  },
  relatedSnapshot: async (taskId: string, relation: AiTaskReadRelation, signal: AbortSignal): Promise<AiTaskRelatedRead> => {
    const value = await read<unknown>('snapshot', { taskId, relation }, signal);
    if (!isAiTaskRelatedRead(value, taskId, relation)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return value;
  },
  events: (taskId: string, after: string, signal: AbortSignal) => read<AiTaskEventPageDraft | AiTaskEventResetDraft>("events", { taskId, after, limit: 50 }, signal),
  result: (taskId: string, resultId: string, signal: AbortSignal) => read<AiTaskModelObservationDraft>("result", { taskId, resultId, includeModel: true }, signal),
  resultForStep: (taskId: string, { runId, stepId, resultId }: Omit<AiTaskReviewQueryDraft, 'taskId'> & { resultId: string }, signal: AbortSignal) =>
    read<AiTaskModelObservationDraft>('result', { taskId, resultId, includeModel: true, step: { runId, stepId } }, signal),
  source: (input: AiTaskModelSourceQueryDraft, signal: AbortSignal) => read<AiTaskModelSourceObservationDraft>("source", input, signal),
  stop: (input: AiTaskStopQueryDraft, signal: AbortSignal) => stop('stop', input, signal),
  stopReceipt: (input: AiTaskStopQueryDraft, signal: AbortSignal) => stop('stopReceipt', input, signal),
  usage: (taskId: string, signal: AbortSignal, after?: string) => read<AiTaskBudgetUsagePageDraft>("usage", { taskId, limit: 20, ...(after ? { after } : {}) }, signal),
  usageSummary: (taskId: string, signal: AbortSignal) => read<AiTaskBudgetUsageSummaryDraft>('usageSummary', { taskId }, signal),
  outcomes: (taskIds: readonly string[], signal: AbortSignal) => read<AiTaskOutcomeSampleDraft>('outcomes', { taskIds: [...taskIds] }, signal),
  performance: (taskId: string, signal: AbortSignal) => read<AiTaskPerformanceObservationDraft>('performance', { taskId, usageLimit: 20 }, signal),
  reportVisible: (input: AiTaskClientVisibleReportDraft, signal: AbortSignal) => read<AiTaskClientVisibleReceiptDraft>('visibleReport', structuredClone(input), signal),
  confirmation: (input: AiTaskReviewQueryDraft, signal: AbortSignal) => read<AiTaskConfirmationHistoryDraft>("confirmation", input, signal),
  review: (input: AiTaskReviewQueryDraft, signal: AbortSignal) => read<AiTaskHumanReviewDraft>("review", input, signal),
  pendingApproval: async (taskId: string, signal: AbortSignal, reference?: AiTaskPendingApprovalQueryDraft['reference']) => {
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    const query = { view: AI_TASK_PENDING_APPROVAL.view, taskId, ...(reference && { reference }) };
    const value = await read<unknown>('review', query, active);
    if (active.aborted) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskPendingApproval(value, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return value;
  },
  profileApproval: async (input: AiMemberNameTaskApprovalQuery, signal: AbortSignal) => {
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    const result = aiMemberNameTaskApprovalObservation.parse(await read<unknown>('review', input, active));
    if (active.aborted || !sameStep(result, input)) throw Error('AI_SCOPE_CHANGED');
    if (result.approval && (input.reference ? result.approval.view !== 'review' || result.approval.proposalId !== input.reference.proposalId
      || result.approval.proposalRevision !== input.reference.proposalRevision : result.approval.view !== 'locator')) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  decision: (input: AiTaskDecisionQueryDraft, signal: AbortSignal) => decision('decision', input, signal),
  decisionReceipt: (input: AiTaskDecisionQueryDraft, signal: AbortSignal) => decision('decisionReceipt', input, signal),
  business: (input: AiTaskReviewQueryDraft, signal: AbortSignal) => read<AiTaskBusinessObservationDraft>('business', input, signal),
  businessLocators: async (taskId: string, signal: AbortSignal) => {
    const result = await read<unknown>('business', { taskId, view: AI_TASK_BUSINESS_LOCATORS.view }, signal);
    if (!isAiTaskBusinessLocatorPage(result, taskId)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  profileReceipt: async (input: AiTaskProfileReceiptQueryDraft, signal: AbortSignal) => {
    const result = await read<unknown>('business', input, signal);
    if (!isAiTaskProfileReceipt(result, input)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  continue: (input: AiTaskHumanContinueDraft, signal: AbortSignal) => observeChange<AiTaskHumanContinuationDraft>('continue', input, signal)
});

}
