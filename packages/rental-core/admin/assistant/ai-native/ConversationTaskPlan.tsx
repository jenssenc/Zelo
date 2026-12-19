/** The saved-plan pane stays bound to the exact admitted conversation turn.
 * Its disposable reads neither adopt model candidates nor continue execution. */
import { useMemo, useRef } from 'react';
import type { AgentTaskPlanProps } from '@rental-os/platform-admin/core';
import { AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER } from '@rental-os/platform-contracts/ai-task-plan';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  type AiConversationTurnObservationDraft, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { taskCenterSnapshotKey, validateTaskCenterSnapshot } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { useRentalAssistant } from '../host';
import { TaskSavedPlans } from '../../task-center/TaskSavedPlans';

export type ConversationPlanResultReference = Parameters<NonNullable<AgentTaskPlanProps['resultNavigation']>['canOpen']>[0];

/** Match the registration against the exact original Task observation before
 * offering a route to an independent result or approval reader. */
function registeredPlanStep(snapshot: AiTaskSnapshotDraft | undefined, turn: AiConversationTurnObservationDraft | null | undefined,
  reference: ConversationPlanResultReference) {
  const basis = reference.task, registration = reference.step.registration;
  if (!snapshot || turn?.material !== 'retained' || turn.task?.taskId !== basis.taskId
    || snapshot.taskId !== basis.taskId || snapshot.revision !== basis.revision || snapshot.cursor !== basis.cursor
    || snapshot.status !== basis.status || snapshot.sceneCode !== basis.sceneCode || snapshot.sceneVersion !== basis.sceneVersion
    || turn.capabilityCode !== basis.sceneCode || turn.capabilityVersion !== basis.sceneVersion) return null;
  const steps = snapshot.steps.filter(step => step.runId === reference.runId && step.stepId === registration.stepId
    && step.revision === registration.revision && step.sequence === registration.sequence && step.status === registration.status);
  return steps.length === 1 ? steps[0] : null;
}

export function conversationPlanApprovalTarget(snapshot: AiTaskSnapshotDraft | undefined, turn: AiConversationTurnObservationDraft | null | undefined,
  reference: ConversationPlanResultReference) {
  if (reference.evidence || snapshot?.status !== 'waiting_confirmation' || turn?.quoteDeliverable === 'saved_quote') return null;
  const step = registeredPlanStep(snapshot, turn, reference);
  return step?.kind === 'confirmation' && (step.status === 'pending' || step.status === 'running') ? step : null;
}

export function conversationPlanResultTarget(snapshot: AiTaskSnapshotDraft | undefined, turn: AiConversationTurnObservationDraft | null | undefined,
  reference: ConversationPlanResultReference): { kind: 'model'; reference: { runId: string; resultId: string } }
  | { kind: 'receipt'; step: { runId: string; stepId: string; stepRevision: number } } | null {
  const step = registeredPlanStep(snapshot, turn, reference);
  if (!step) return null;
  const { registration } = reference.step;
  if (step.kind === 'model' && registration.resultId && step.resultId === registration.resultId
    && (!reference.evidence || reference.evidence.kind === 'source_revalidated_result'))
    return { kind: 'model', reference: { runId: step.runId, resultId: registration.resultId } };
  if (step.kind === 'confirmation' && step.status !== 'pending' && step.status !== 'running'
    && (!reference.evidence || reference.evidence.kind === 'original_core_receipt'))
    return { kind: 'receipt', step: { runId: step.runId, stepId: step.stepId, stepRevision: step.revision } };
  return null;
}

export function ConversationTaskPlan({ identity, conversationId, turn, taskSnapshot, current, onAccessDenied, onAdmissionChanged,
  autoRead, resultNavigation, stepFocus }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; taskSnapshot?: AiTaskSnapshotDraft;
  current(): boolean; onAccessDenied(): void; onAdmissionChanged(): void; autoRead: boolean;
  resultNavigation?: AgentTaskPlanProps['resultNavigation'];
  stepFocus?: AgentTaskPlanProps['stepFocus'];
}) {
  const { aiConversationsApi, aiTaskCenterApi } = useRentalAssistant();
  const taskId = turn.task?.taskId;
  const snapshotKey = taskSnapshot && taskSnapshot.taskId === taskId && taskSnapshot.sceneCode === turn.capabilityCode
    && taskSnapshot.sceneVersion === turn.capabilityVersion ? taskCenterSnapshotKey(taskSnapshot) : undefined;
  const owner = JSON.stringify([identity, conversationId, turn]), scope = useRef({ owner, snapshotKey, current, onAdmissionChanged });
  const presentationIdentity = JSON.stringify([identity, conversationId, turn.capabilityCode,
    turn.capabilityVersion, turn.admissionKey, turn.turnId, turn.task?.taskId]);
  scope.current = { owner, snapshotKey, current, onAdmissionChanged };
  const readFence = useMemo(() => {
    const check = (signal: AbortSignal) => {
      if (signal.aborted || document.hidden || scope.current.owner !== owner || scope.current.snapshotKey !== snapshotKey
        || !snapshotKey || !taskId || !scope.current.current() || !validateAiConversationTurnDraft(turn)) throw Error('AI_SCOPE_CHANGED');
      return taskId;
    };
    const verifyAdmission = async (signal: AbortSignal) => {
      check(signal);
      const reference = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
      const result = await aiConversationsApi.admission(reference, signal);
      const verified = validateAiConversationAdmissionDraft(result, reference);
      if (verified && result.result && !displaySame(result.result, turn)) {
        if (scope.current.owner === owner && scope.current.snapshotKey === snapshotKey) scope.current.onAdmissionChanged();
        throw Error('AI_REVISION_CONFLICT');
      }
      check(signal);
      if (!verified) throw Error('AI_REVISION_CONFLICT');
      if (!result.result) throw Error('AI_RESULT_UNKNOWN');
    };
    const afterRead = async (signal: AbortSignal) => {
      // The shared reader has already rechecked the Admission after the plan.
      // Complete the fence with the full Task projection just before publish.
      const expectedTaskId = check(signal);
      const latest = validateTaskCenterSnapshot(await aiTaskCenterApi.snapshot(expectedTaskId, signal), expectedTaskId); check(signal);
      if (taskCenterSnapshotKey(latest) !== snapshotKey) throw Error('AI_REVISION_CONFLICT');
    };
    return { beforeRead: verifyAdmission, afterRead };
  }, [owner, snapshotKey, aiConversationsApi, aiTaskCenterApi]);
  // The shared reader retracts hidden material itself. Keep its pure run and
  // section selections alive while this same admitted turn is folded away.
  if (!taskId) return null;
  return <TaskSavedPlans identity={owner} presentationIdentity={presentationIdentity} taskId={taskId} taskSnapshot={taskSnapshot}
    current={() => Boolean(snapshotKey) && current()} onAccessDenied={onAccessDenied} {...readFence} autoRead={autoRead}
    resultNavigation={resultNavigation} artifactRenderer={AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER} stepFocus={stepFocus} />;
}
