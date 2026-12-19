/** Bind the existing recovery controls to one admitted original conversation
 * turn. Result navigation matches the displayed Task and recovery step before
 * entering an original reader. Historical views retain read-only recovery. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AI_CONVERSATION_DRAFT_VERSION, validateAiConversationAdmissionDraft, validateAiConversationTurnDraft,
  type AiConversationTurnObservationDraft, type AiTaskSnapshotDraft } from '@rental-os/shared';
import { Alert } from '@rental-os/platform-admin/ui';
import { displaySame } from '@rental-os/rental-legacy-ai-admin/source/ai-native/workbench-display-host';
import { taskCenterSnapshotKey } from '@rental-os/rental-legacy-ai-admin/source/ai-native/task-center-reader';
import { useAiManagementLocale } from '@rental-os/rental-legacy-ai-admin/source/ai-native/management-locale';
import { TaskRecovery, type TaskRecoveryStepNavigation, type TaskRecoveryStepReference } from '../../task-center/TaskRecovery';
import { useRentalTaskCenter } from '../../task-center/runtime';
import type { TaskRecoveryLocator } from '../../task-center/task-recovery-session';
import { conversationReadAccessDenied } from './conversation-read-errors';

export type ConversationRecoveryResultTarget = { taskId: string; runId: string; stepId: string; stepRevision: number } & (
  { kind: 'model'; resultId: string; evidence: { kind: 'task_snapshot'; status: 'succeeded' | 'failed' }
    | { kind: 'recovery_unknown'; status: 'unknown' } } | { kind: 'receipt'; evidence:
    | { kind: 'unknown'; status: 'unknown' }
    | { kind: 'original_receipt'; status: 'succeeded' | 'failed' | 'cancelled' } });
export type ConversationRecoveryResultNavigation = {
  canOpen(target: ConversationRecoveryResultTarget): boolean;
  open(target: ConversationRecoveryResultTarget, origin: Element, current: () => boolean): void | Promise<void>;
};
type NavigationFeedback = { owner: string; observationKey: string; kind: 'reading' | 'changed' | 'unavailable' };

/** A recovery resultRef is a locator. Match it to this turn's current Task
 * registration before choosing the original model or business-result reader. */
export function conversationRecoveryResultTarget(snapshot: AiTaskSnapshotDraft | undefined,
  turn: AiConversationTurnObservationDraft, reference: TaskRecoveryStepReference): ConversationRecoveryResultTarget | null {
  const recovery = reference.snapshot, original = reference.step;
  if (!snapshot || turn.material !== 'retained' || 'creation' in turn || !turn.task
    || turn.task.taskId !== snapshot.taskId || snapshot.taskId !== recovery.task.taskId
    || snapshot.sceneCode !== turn.capabilityCode || snapshot.sceneVersion !== turn.capabilityVersion
    || snapshot.revision !== recovery.task.revision || snapshot.cursor !== recovery.task.eventCursor
    || snapshot.status !== recovery.task.status || !recovery.steps.includes(original)) return null;
  const matches = snapshot.steps.filter(step => step.runId === recovery.run.runId && step.stepId === original.stepId
    && step.revision === original.revision && step.sequence === original.sequence && step.status === original.status);
  if (matches.length !== 1) return null;
  const step = matches[0], target = { taskId: snapshot.taskId, runId: step.runId, stepId: step.stepId, stepRevision: step.revision };
  if (step.kind === 'model' && step.resultId && step.resultId === original.resultRef
    && (step.status === 'succeeded' || step.status === 'failed')
    && original.artifacts.filter(artifact => artifact.resultRef === step.resultId).length === 1)
    return { ...target, kind: 'model', resultId: step.resultId, evidence: { kind: 'task_snapshot', status: step.status } };
  if (step.kind === 'model' && step.status === 'unknown' && step.resultId === undefined
    && original.status === 'unknown' && original.resultRef) {
    const matchingArtifacts = original.artifacts.filter(artifact => artifact.resultRef === original.resultRef);
    if (matchingArtifacts.length > 1 || matchingArtifacts.length === 1 && matchingArtifacts[0].outcome !== 'unknown') return null;
    return { ...target, kind: 'model', resultId: original.resultRef, evidence: { kind: 'recovery_unknown', status: 'unknown' } };
  }
  if (step.kind === 'confirmation') {
    if (step.status === 'unknown') return { ...target, kind: 'receipt', evidence: { kind: 'unknown', status: step.status } };
    if (step.status === 'pending' || step.status === 'running') return null;
    return { ...target, kind: 'receipt', evidence: { kind: 'original_receipt', status: step.status } };
  }
  return null;
}

export function ConversationTaskRecovery({ identity, conversationId, turn, snapshot, readOnly, current, onAccessDenied, onAdmissionChanged,
  resultNavigation }: {
  identity: string; conversationId: string; turn: AiConversationTurnObservationDraft; snapshot?: AiTaskSnapshotDraft;
  readOnly: boolean; current(): boolean; onAccessDenied(): void; onAdmissionChanged(): void;
  resultNavigation?: ConversationRecoveryResultNavigation;
}) {
  const { aiConversationsApi, aiTaskRecoveryApi, currentSessionEpoch, currentSessionSignal, useAuthStore } = useRentalTaskCenter();
  const auth = useAuthStore(), session = currentSessionSignal();
  const { locale, t } = useAiManagementLocale();
  const label = (zh: string, en: string) => locale === 'en-US' ? en : t(zh);
  const actorKey = (state: typeof auth) => JSON.stringify([state.tenant?.tenantId, state.currentWorkspaceId,
    state.user, Boolean(state.token), state.sessionVerified, currentSessionEpoch()]);
  const actor = actorKey(auth), owner = JSON.stringify([identity, conversationId, turn, actor]);
  const observationKey = snapshot ? taskCenterSnapshotKey(snapshot) : '';
  const scope = useRef({ owner, snapshot, current, onAccessDenied, onAdmissionChanged, resultNavigation });
  scope.current = { owner, snapshot, current, onAccessDenied, onAdmissionChanged, resultNavigation };
  const mounted = useRef(false), denied = useRef<string | null>(null), changed = useRef<string | null>(null);
  const navigationFlight = useRef<NavigationFeedback | null>(null);
  const [navigationFeedback, setNavigationFeedback] = useState<NavigationFeedback | null>(null);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { navigationFlight.current = null; mounted.current = false; };
  }, [owner, session]);
  const owns = () => mounted.current && scope.current.owner === owner && actorKey(useAuthStore.getState()) === actor
    && currentSessionSignal() === session && !session.aborted;
  const sourceCurrent = () => owns() && !document.hidden && scope.current.current()
    && denied.current !== owner && changed.current !== owner;
  const accessDenied = () => {
    if (owns() && denied.current !== owner) { denied.current = owner; scope.current.onAccessDenied(); }
  };
  const navigationTarget = (reference: TaskRecoveryStepReference) => sourceCurrent()
    ? conversationRecoveryResultTarget(scope.current.snapshot, turn, reference) : null;
  const navigationEnabled = !!resultNavigation, visible = current() && !document.hidden;
  useLayoutEffect(() => {
    navigationFlight.current = null;
    setNavigationFeedback(null);
  }, [owner, session, observationKey, navigationEnabled, visible]);
  // A read can update the parent presentation. Keep the source adapter stable
  // within this turn while validating the latest frame through scope.current.
  const stepNavigation = useMemo<TaskRecoveryStepNavigation | undefined>(() => navigationEnabled ? {
    canOpen(reference) {
      const target = navigationTarget(reference);
      return !!target && scope.current.resultNavigation?.canOpen(target) === true;
    },
    async open(reference, origin, stillSelected) {
      const navigation = scope.current.resultNavigation, target = navigationTarget(reference);
      if (!stillSelected() || !target || !navigation?.canOpen(target) || !origin.isConnected) throw Error('AI_SCOPE_CHANGED');
      if (navigationFlight.current) throw Error('AI_BUSY');
      const feedback: NavigationFeedback = { owner, observationKey: taskCenterSnapshotKey(scope.current.snapshot!), kind: 'reading' };
      navigationFlight.current = feedback;
      setNavigationFeedback(feedback);
      const selected = () => navigationFlight.current === feedback && stillSelected() && scope.current.resultNavigation?.canOpen(target) === true
        && displaySame(navigationTarget(reference), target);
      // The destination validates its reads while this source still owns the
      // action. Switching panes then deliberately ends the source lifetime.
      try {
        await navigation.open(target, origin, selected);
      } catch (error) {
        if (navigationFlight.current === feedback && sourceCurrent()
          && scope.current.snapshot && taskCenterSnapshotKey(scope.current.snapshot) === feedback.observationKey) {
          setNavigationFeedback({ ...feedback, kind: error instanceof Error && error.message === 'AI_REVISION_CONFLICT'
            ? 'changed' : 'unavailable' });
        }
        throw error;
      } finally {
        if (navigationFlight.current === feedback) {
          navigationFlight.current = null;
          if (owns()) setNavigationFeedback(previous => previous === feedback ? null : previous);
        }
      }
    },
  } : undefined, [owner, session, navigationEnabled]);
  const locate = useMemo<TaskRecoveryLocator>(() => async (taskId, signal) => {
    const basis = scope.current.snapshot, key = basis ? taskCenterSnapshotKey(basis) : '';
    const check = () => {
      if (signal.aborted || !sourceCurrent()
        || !validateAiConversationTurnDraft(turn) || turn.material !== 'retained' || turn.task?.taskId !== taskId) throw Error('AI_SCOPE_CHANGED');
      if (key !== (scope.current.snapshot ? taskCenterSnapshotKey(scope.current.snapshot) : '')) throw Error('AI_REVISION_CONFLICT');
    };
    const reference = { draftVersion: AI_CONVERSATION_DRAFT_VERSION, conversationId, admissionKey: turn.admissionKey };
    const admission = async () => {
      check();
      const result = await aiConversationsApi.admission(reference, signal).catch(error => {
        if (conversationReadAccessDenied(error, false)) accessDenied();
        throw error;
      });
      const verified = validateAiConversationAdmissionDraft(result, reference);
      // A real change/refusal belongs to this turn even after a fold. A local
      // cancellation or a temporary network failure does not withdraw its draft.
      if (verified && result.result && !displaySame(result.result, turn)) {
        if (owns() && changed.current !== owner) { changed.current = owner; scope.current.onAdmissionChanged(); }
        throw Error('AI_REVISION_CONFLICT');
      }
      check();
      if (!verified) throw Error('AI_REVISION_CONFLICT');
      if (!result.result) throw Error('AI_RESULT_UNKNOWN');
    };
    await admission();
    const target = await aiTaskRecoveryApi.locate(taskId, signal); check();
    if (!displaySame(target.original, turn.original) || target.snapshot.task.taskId !== taskId
      || basis && (target.snapshot.task.revision !== basis.revision || target.snapshot.task.eventCursor !== basis.cursor
        || target.snapshot.task.status !== basis.status)) throw Error('AI_REVISION_CONFLICT');
    await admission();
    check();
    return target;
  }, [owner, session, aiConversationsApi, aiTaskRecoveryApi]);
  if (!turn.task || !current()) return null;
  const feedback = visible && navigationFeedback?.owner === owner && navigationFeedback.observationKey === observationKey
    ? navigationFeedback : null;
  return <><TaskRecovery identity={identity} taskId={turn.task.taskId} locate={locate} observationKey={observationKey}
    current={current} readOnly={readOnly} onAccessDenied={accessDenied} stepNavigation={stepNavigation} />
    {feedback?.kind === 'reading' && <p role="status" aria-live="polite">{label('正在核对原步骤成果…', 'Checking the original step result…')}</p>}
    {feedback && feedback.kind !== 'reading' && <Alert type="warning" title={feedback.kind === 'changed'
      ? label('原任务已变化，请重新核对原对话与恢复目标。', 'The task changed. Recheck the original conversation and recovery target.')
      : label('原步骤成果暂不可读，可重新核对同一步骤。', 'The original step result is unavailable. You can check the same step again.')} />}
  </>;
}
