import type { PrismaClient } from '@prisma/client';
import { ForbiddenException } from '@nestjs/common';
import type { AuthService } from './rental-adapters/auth.service';
import { AiTaskEventRepository } from './ai-task-event.repository';
import { AiTaskListRepository, AiTaskMetadataRowExcluded } from './ai-task-list.repository';
import { AiTaskRepository, AiTaskRepositoryError, aiTaskAccessFromContext, type AiTaskRepositoryAuthority } from './ai-task.repository';
import { AiTaskResultRepository } from './runner/ai-task-result.repository';
import { AiScopeRepository } from './ai-scope.repository';
import { AiTaskCurrentIdentityAuthority } from './task-current-identity.authority';
import type { AiTaskCredentialSource } from './task-current-action.authority';
import { composePrismaTaskCurrentActionAuthority } from './prisma-task-action-policy.source';
import { TaskBudgetUsageReader, type TaskBudgetUsageDb } from './budget/task-budget-usage.reader';
import { TaskPerformanceReader } from './observability/task-performance.reader';
import type { TaskFaultObservationOptions } from './observability/task-fault-observation.reader';
import { AiTaskTransitionRepository } from './ai-task-transition.repository';
import type { AiApprovalRecordDraft, AiMemberNameTaskApprovalObservation, AiMemberNameTaskApprovalQuery, AiTaskConfirmationHistoryDraft,
  AiTaskProfileReceiptDraft, AiTaskProfileReceiptQueryDraft, AiTaskReviewQueryDraft,
  AiTaskStopQueryDraft } from '@rental-os/shared';
import { createRelatedTaskObservation, type TaskReadRelationSource, type TaskRelationSubject } from '@rental-os/ai-native-server/task-observation';
import { createTaskCenterRelatedReadSources, type TaskCenterPersistedRelationRegistration } from './task-center-related-reads';

type Db = Pick<PrismaClient, '$transaction' | 'aiTask' | 'aiRun' | 'aiStep' | 'aiTaskResultArtifact' | 'aiScope' | 'aiTaskActionPolicy'>
  & Partial<Pick<PrismaClient, '$queryRaw'>>;

export type TaskCenterOriginalDecisionReference = AiTaskReviewQueryDraft & { proposalId: string; proposalRevision: number; payloadHash: string };
/** An installed domain may own the current read policy for one exact original
 * scene. Registration does not authorize any actor, task or executable action. */
export interface TaskCenterOriginalOwnerHistory {
  db: Db;
  scene: Readonly<{ code: string; version: string }>;
  authority: AiTaskRepositoryAuthority;
  readDecision(value: TaskCenterOriginalDecisionReference, signal?: AbortSignal): Promise<AiApprovalRecordDraft | null>;
  readProfileConfirmation?(value: AiTaskReviewQueryDraft, signal?: AbortSignal): Promise<AiTaskConfirmationHistoryDraft>;
  readProfileApproval?(value: AiMemberNameTaskApprovalQuery, signal?: AbortSignal): Promise<AiMemberNameTaskApprovalObservation>;
  readProfileReceipt?(value: AiTaskProfileReceiptQueryDraft, signal?: AbortSignal): Promise<AiTaskProfileReceiptDraft>;
}

/**
 * Read-only by default. It exposes metadata, events and
 * durable results through the same current identity/action-policy boundary;
 * explicit server opt-in exposes only cancellation intent and its exact
 * receipt, not arbitrary transitions. No worker, lease, execution or refund.
 */
export function composePersistedTaskCenter(input: {
  db: Db;
  auth: Pick<AuthService, 'resolveAccessContext'>;
  credentials: AiTaskCredentialSource;
  clock?: () => Date;
  usageDb?: TaskBudgetUsageDb;
  performanceDb?: ConstructorParameters<typeof TaskPerformanceReader>[0];
  /** Trusted server-only diagnostic sources; never copied from HTTP input. */
  faultOptions?: TaskFaultObservationOptions;
  includeCancellation?: boolean;
  originalOwnerHistory?: TaskCenterOriginalOwnerHistory;
  /** Explicit host registration for current related reads. An absent producer
   * is unavailable; ownership and every executable repository remain unchanged. */
  relatedReadSources?: readonly TaskReadRelationSource[];
  /** Selected persisted producers. The factory uses this request's original
   * subject resolver; a database or migration is not a registration. */
  persistedRelatedReadPolicies?: readonly TaskCenterPersistedRelationRegistration[]
    | ((subject: () => Promise<TaskRelationSubject>) => readonly TaskCenterPersistedRelationRegistration[]);
}) {
  const clock = input.clock ?? (() => new Date());
  const identity = new AiTaskCurrentIdentityAuthority(input.auth, input.credentials, clock);
  const scopes = new AiScopeRepository(input.db, identity, clock);
  const actions = composePrismaTaskCurrentActionAuthority({ ...input, scopes, clock });
  const original = input.originalOwnerHistory;
  if (original && (!Object.is(original.db, input.db) || typeof original.authority?.resolve !== 'function'))
    throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const taskReadAuthority: AiTaskRepositoryAuthority = original ? { async resolve(taskId, operation) {
    if (operation !== 'read_metadata' && operation !== 'read_events' && operation !== 'read_step_terminal')
      return actions.resolve(taskId, operation);
    const context = await identity.resolve();
    const { where } = aiTaskAccessFromContext(context, taskId, clock());
    const selected = await input.db.aiTask.findFirst({ where: { ...where, sceneCode: original.scene.code, sceneVersion: original.scene.version },
      select: { id: true, sceneCode: true, sceneVersion: true } });
    if (!selected) return actions.resolve(taskId, operation);
    if (selected.id !== taskId || selected.sceneCode !== original.scene.code || selected.sceneVersion !== original.scene.version)
      throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    return original.authority.resolve(taskId, operation);
  } } : actions;
  const tasks = new AiTaskRepository(input.db, taskReadAuthority, clock);
  const list = new AiTaskListRepository(input.db, {
    resolveList: async () => (await scopes.resolveCurrent()).context,
    authorizeMetadata: taskId => actions.resolve(taskId, 'read_metadata'),
    observePersistedMetadataPolicy: true,
    ...(original ? { originalMetadata: { scene: original.scene, async authorizeMetadata(taskId: string) {
      try { return await original.authority.resolve(taskId, 'read_metadata'); }
      catch (error) {
        if (error instanceof ForbiddenException || error instanceof AiTaskRepositoryError && error.code === 'AI_ACCESS_DENIED') {
          // Only suppress this row if the list can independently confirm that
          // the same current member is still browsing this scope.
          throw new AiTaskMetadataRowExcluded(taskId, (await scopes.resolveCurrent()).context);
        }
        throw error;
      }
    } } } : {})
  }, clock);
  const events = new AiTaskEventRepository(input.db, taskReadAuthority, clock);
  const results = new AiTaskResultRepository(input.db, tasks, clock);
  const subject = async () => { const current = await scopes.resolveCurrent(); return { context: current.context, scopeId: current.scope.id }; };
  let related: ReturnType<typeof createRelatedTaskObservation> | undefined;
  if (input.usageDb && !Object.is(input.db, input.usageDb)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const usage = input.usageDb ? new TaskBudgetUsageReader(input.usageDb, actions, scopes, clock) : undefined;
  if (input.performanceDb && (!usage || !Object.is(input.db, input.performanceDb))) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const performance = usage && input.performanceDb ? new TaskPerformanceReader(input.performanceDb, actions, usage, clock, input.faultOptions) : undefined;
  const transitions = input.includeCancellation === true ? new AiTaskTransitionRepository(input.db, actions, clock) : undefined;
  const cancellation = transitions && Object.freeze({
    request: (query: AiTaskStopQueryDraft) => transitions.transition({ ...query, to: 'cancel_requested', reason: 'cancel_requested' }),
    read: (query: AiTaskStopQueryDraft) => transitions.readCancellationReceipt(query)
  });
  return Object.freeze({ tasks, list, events, results, usage, performance, ...(cancellation ? { cancellation } : {}),
    get related() {
      // A broken optional relation registration must not prevent the same
      // request factory from serving the independent owner history.
      return related ??= createRelatedTaskObservation({ db: input.db, timelineDb: input.db, clock, subject,
        sources: input.relatedReadSources ?? createTaskCenterRelatedReadSources({ db: input.db, clock,
          registrations: typeof input.persistedRelatedReadPolicies === 'function'
            ? input.persistedRelatedReadPolicies(subject) : input.persistedRelatedReadPolicies }) });
    } });
}
