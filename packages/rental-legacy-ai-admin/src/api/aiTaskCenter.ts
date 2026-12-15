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
import { AI_TASK_STORED_RECEIPT, AI_TASK_STORED_RECEIPT_PAGE, isAiTaskStoredReceipt, isAiTaskStoredReceiptPage,
  type AiTaskStoredReceiptDraft, type AiTaskStoredReceiptQueryDraft, type AiTaskStoredReceiptPageDraft, type AiTaskStoredReceiptPageQueryDraft } from '@rental-os/shared';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, isAiTaskPlanObservation,
  type AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { isAiTaskGoalVerification, type AiTaskGoalVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { AI_APPROVAL_RESPONSE_TIMEOUT_MS, AI_EXECUTION_RESPONSE_TIMEOUT_MS } from "./aiRequestTiming";
import { isAiTaskRelatedRead, type AiTaskRelatedRead, type AiTaskReadRelation } from '@rental-os/platform-contracts';
import { captureTaskCenterAttentionChange, watchTaskCenterAttentionChanges, type TaskCenterAttentionChange,
  type TaskCenterWorkspace } from './task-center-attention-changes';

export { captureTaskCenterAttentionChange } from './task-center-attention-changes';

type TaskCenterAction = Exclude<keyof typeof AI_TASK_CENTER_HTTP_DRAFT, 'basePath'>;
const sameStep = (result: AiTaskReviewQueryDraft | undefined, input: AiTaskReviewQueryDraft) =>
  result?.taskId === input.taskId && result.runId === input.runId && result.stepId === input.stepId;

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
async function observeChange<T>(action: TaskCenterAction, input: unknown, signal: AbortSignal, changed: (value: T) => boolean): Promise<T> {
  const notify = captureTaskCenterAttentionChange(runtime, workspace, signal);
  const observation = action === 'decisionReceipt' || action === 'inputReceipt' || action === 'stopReceipt';
  try {
    const result = await read<T>(action, input, signal);
    if (changed(result)) notify(observation ? 'receipt_observed' : 'work_changed');
    return result;
  } catch (error) {
    // A write whose response was lost can still change the original item.
    // Recheck the source; the signal says nothing about the command outcome.
    const fault = error as { message?: string; code?: string; response?: { status?: number; data?: { code?: string } } } | null;
    const code = fault?.response?.data?.code ?? fault?.code ?? fault?.message;
    const status = fault?.response?.status;
    if (!observation && (status === undefined || status >= 500 || status === 403
      || code === 'AI_ACCESS_DENIED' || code === 'AI_REVISION_CONFLICT' || code === 'AI_RESULT_UNKNOWN')) notify();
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
  subscribeAttentionChanges: (listener: (change: TaskCenterAttentionChange) => void) =>
    workspace ? watchTaskCenterAttentionChanges(runtime, workspace, listener) : () => {},
  storedReceipt: async (query: AiTaskStoredReceiptQueryDraft, signal: AbortSignal): Promise<AiTaskStoredReceiptDraft> => {
    const active = AbortSignal.any([signal, currentSessionSignal()]);
    const result = await read<unknown>(query.view === AI_TASK_STORED_RECEIPT.decision ? 'decisionReceipt' : 'inputReceipt', query, active);
    if (active.aborted) throw Error('AI_SCOPE_CHANGED');
    if (!isAiTaskStoredReceipt(result, query)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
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
  workspace: async (taskId: string, signal: AbortSignal, relation?: AiTaskReadRelation): Promise<AiTaskWorkspaceReferenceDraft> => {
    const result = await read<unknown>('workspace', { taskId, ...(relation ? { relation } : {}) }, signal);
    if (!isAiTaskWorkspaceReference(result, taskId)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  input: (taskId: string, signal: AbortSignal) => read<AiTaskClarificationObservationDraft>('input', { taskId }, signal),
  resumeInput: (input: AiTaskClarificationAnswerDraft, signal: AbortSignal) => clarification('resumeInput', input, signal),
  inputReceipt: (input: AiTaskClarificationAnswerDraft | AiTaskClarificationReceiptQueryDraft, signal: AbortSignal) => clarification('inputReceipt', input, signal),
  continueInput: (input: AiTaskClarificationAnswerDraft | AiTaskClarificationReceiptQueryDraft, signal: AbortSignal) => clarification('continueInput', input, signal),
  list: (input: AiTaskMetadataQueryDraft, signal: AbortSignal) => read<AiTaskMetadataPageDraft>("list", input, signal),
  snapshot: (taskId: string, signal: AbortSignal) => read<AiTaskSnapshotDraft>("snapshot", { taskId }, signal),
  relatedSnapshot: async (taskId: string, relation: AiTaskReadRelation, signal: AbortSignal): Promise<AiTaskRelatedRead> => {
    const value = await read<unknown>('snapshot', { taskId, relation }, signal);
    if (!isAiTaskRelatedRead(value, taskId, relation)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return value;
  },
  events: (taskId: string, after: string, signal: AbortSignal) => read<AiTaskEventPageDraft | AiTaskEventResetDraft>("events", { taskId, after, limit: 50 }, signal),
  result: (taskId: string, resultId: string, signal: AbortSignal) => read<AiTaskModelObservationDraft>("result", { taskId, resultId, includeModel: true }, signal),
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
  decision: (input: AiTaskDecisionQueryDraft, signal: AbortSignal) => decision('decision', input, signal),
  decisionReceipt: (input: AiTaskDecisionQueryDraft, signal: AbortSignal) => decision('decisionReceipt', input, signal),
  business: (input: AiTaskReviewQueryDraft, signal: AbortSignal) => read<AiTaskBusinessObservationDraft>('business', input, signal),
  profileReceipt: async (input: AiTaskProfileReceiptQueryDraft, signal: AbortSignal) => {
    const result = await read<unknown>('business', input, signal);
    if (!isAiTaskProfileReceipt(result, input)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  businessLocators: async (taskId: string, signal: AbortSignal) => {
    const result = await read<unknown>('business', { taskId, view: AI_TASK_BUSINESS_LOCATORS.view }, signal);
    if (!isAiTaskBusinessLocatorPage(result, taskId)) throw Error('AI_RESOURCE_UNAVAILABLE');
    return result;
  },
  continue: (input: AiTaskHumanContinueDraft, signal: AbortSignal) => observeChange<AiTaskHumanContinuationDraft>('continue', input, signal,
    result => sameStep(result, input) && result.automaticRetry === false
      && result.businessExecution === 'read_original_receipt' && result.kind === 'run_outcome')
});

}
