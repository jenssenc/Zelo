/** Owner-scoped original Task list, snapshots, events and saved Run plans.
 * Current read actions and original persistence come from the selected host;
 * none of these observations can start, approve, re-plan or dispatch work. */
import type { PrismaClient } from '@prisma/client';
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_TASK_DRAFT_VERSION, type AiTaskStatusDraft, type AiStepStatusDraft } from '@rental-os/platform-contracts/ai-task';
import { AI_TASK_PLAN_OBSERVATION_LIMITS, AI_TASK_PLAN_OBSERVATION_VERSION, isAiTaskPlanRead,
  AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER, type AiTaskPlanObservationDraft, type AiTaskPlanReadDraft, type AiTaskRunPlanObservationDraft }
  from '@rental-os/platform-contracts/ai-task-plan';
import { AiTaskListRepository, type AiTaskListAuthority } from './runtime/ai-task-list.repository';
import { TaskEventReader, type TaskEventDatabase, type TaskResultKind } from './runtime/task-event-reader';
import { aiTaskAccessFromContext } from './runtime/task-owner-access';
import type { AiTaskRepositoryAuthority, AiTaskResultSourceAuthority } from './task-persistence';
import type { TaskPersistenceRepository } from './runtime/task-persistence.repository';
import { aiTaskRunPlanSchema } from './runtime/runner/task-run-plan.repository';
import { aiStepActionId } from './runtime/task-step-registration.repository';
import { isAiBodyErasureMark } from './runtime/privacy/ai-body-storage.codec';
import { AiTaskRepositoryError } from './task-errors';
import { TaskGoalVerificationReader, type TaskGoalEvidenceSource, type TaskGoalVerificationDatabase } from './runtime/task-goal-verification.reader';
import type { AiTaskGoalVerificationReadDraft } from '@rental-os/platform-contracts/ai-goal-verification';

export { aiTaskMetadataQuerySchema, type AiTaskListAuthority } from './runtime/ai-task-list.repository';
export { TaskEventReader, type TaskEventDatabase, type TaskResultKind } from './runtime/task-event-reader';
export { aiTaskAccessFromContext } from './runtime/task-owner-access';
export { aiTaskHasUnresolvedEffects, aiTaskHasUnsettledExecution, canSettlePendingCancellation } from './runtime/task-unresolved-effects';
export { createRelatedTaskObservation, type TaskReadRelationSource, type TaskRelationSubject } from './runtime/task-related-read';
export { createPersistedTaskReadRelationSource, type TaskReadRelationDatabase, type TaskReadRelationPolicy } from './runtime/task-read-relation.source';
export { createTaskReadRelationManagement, readStoredTaskReadRelation, type TaskReadRelationLocator,
  type TaskReadRelationMutation, type TaskReadRelationManagementAuthority, type TaskReadRelationManagementLease }
  from './runtime/task-read-relation.management';
export { createExplicitTaskReadRelationPolicy, prepareExplicitTaskReadRelation, EXPLICIT_TASK_RELATION_PRODUCER } from './runtime/task-read-relation.policy';
export { TaskGoalVerificationReader, type TaskGoalEvidenceSource, type TaskGoalEvidenceContext,
  type TaskGoalVerificationDatabase } from './runtime/task-goal-verification.reader';

export type TaskPlanObservationDatabase = Pick<PrismaClient, '$transaction' | 'aiTask' | 'aiRun' | 'aiStep' | 'aiTaskRunPlan'>;
export function hasTaskPlanObservationDatabase(db: Partial<TaskPlanObservationDatabase>): db is TaskPlanObservationDatabase {
  return typeof db.$transaction === 'function' && typeof db.aiTask?.findFirst === 'function'
    && typeof db.aiRun?.findMany === 'function' && typeof db.aiStep?.findMany === 'function'
    && typeof db.aiTaskRunPlan?.findMany === 'function';
}

/** Read the immutable original plans, including their not-yet-registered suffix.
 * Current owner/action checks surround one RepeatableRead snapshot. Plans are
 * never rebuilt from today's policy and original hashes/limits stay untouched. */
export class TaskPlanObservationReader {
  constructor(private readonly db: TaskPlanObservationDatabase,
    private readonly tasks: Pick<TaskPersistenceRepository, 'resolveAccess'>,
    private readonly clock: () => Date = () => new Date()) {
    if (!hasTaskPlanObservationDatabase(db) || typeof tasks?.resolveAccess !== 'function')
      throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  }

  async read(query: AiTaskPlanReadDraft): Promise<AiTaskPlanObservationDraft> {
    if (!isAiTaskPlanRead(query)) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const taskId = query.taskId, operations = ['read_metadata', 'read_events', 'read_step_terminal'] as const;
    const access = await this.tasks.resolveAccess(taskId, operations[0]);
    const check = async () => {
      for (const operation of operations) {
        if ((await this.tasks.resolveAccess(taskId, operation)).bindingKey !== access.bindingKey)
          throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      }
    };
    await check();
    let output: AiTaskPlanObservationDraft;
    try {
      output = await this.db.$transaction(async tx => {
        const task = await tx.aiTask.findFirst({ where: access.where });
        if (!task || task.id !== taskId || task.contractVersion !== AI_TASK_DRAFT_VERSION)
          throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
        const base: Omit<AiTaskPlanObservationDraft, 'status' | 'coverage' | 'runs'> = {
          observationVersion: AI_TASK_PLAN_OBSERVATION_VERSION, contractVersion: AI_TASK_DRAFT_VERSION,
          task: { taskId, revision: task.revision, cursor: task.eventCursor.toString(),
            status: task.status.toLowerCase() as AiTaskStatusDraft, sceneCode: task.sceneCode, sceneVersion: task.sceneVersion },
          goal: { state: 'not_recorded' }, observedAt: this.clock().toISOString(), completionCriteria: 'not_recorded',
          consistency: 'revalidated_reads_not_atomic_snapshot',
          execution: 'read_only_no_start_no_dispatch', businessExecution: 'not_inferred_from_plan_or_step_status',
          financialBudget: 'not_inferred_from_task_limits',
        };
        const key = { scopeId: task.scopeId, taskId };
        const runs = await tx.aiRun.findMany({ where: key,
          orderBy: { sequence: 'asc' }, take: AI_TASK_PLAN_OBSERVATION_LIMITS.runs + 1 });
        if (runs.length > AI_TASK_PLAN_OBSERVATION_LIMITS.runs)
          return { ...base, status: 'limit_exceeded', coverage: 'not_computed', runs: [] };
        if (!runs.length || runs.some((run, index) => run.taskId !== taskId || run.scopeId !== task.scopeId
          || run.actorKind !== task.ownerKind || run.actorId !== task.ownerId || run.sequence !== index + 1))
          throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
        const runIds = runs.map(run => run.id);
        const saved = await tx.aiTaskRunPlan.findMany({ where: { ...key, runId: { in: runIds } } });
        const registered = await tx.aiStep.findMany({ where: { ...key, runId: { in: runIds } },
          orderBy: [{ runId: 'asc' }, { sequence: 'asc' }], take: AI_TASK_PLAN_OBSERVATION_LIMITS.steps + 1 });
        if (registered.length > AI_TASK_PLAN_OBSERVATION_LIMITS.steps)
          return { ...base, status: 'limit_exceeded', coverage: 'not_computed', runs: [] };
        const plans = new Map(saved.map(row => [row.runId, row]));
        if (plans.size !== saved.length || saved.some(row => row.taskId !== taskId || row.scopeId !== task.scopeId || !runIds.includes(row.runId))
          || new Set(registered.map(row => row.id)).size !== registered.length
          || registered.some(row => row.taskId !== taskId || row.scopeId !== task.scopeId || !runIds.includes(row.runId)))
          throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
        let total = 0;
        const items: AiTaskPlanObservationDraft['runs'] = runs.map(run => {
          const row = plans.get(run.id);
          let plan: AiTaskRunPlanObservationDraft = { state: 'not_published' };
          if (row) {
            if (isAiBodyErasureMark(row.payload)) plan = { state: 'material_erased' };
            else {
              const original = aiTaskRunPlanSchema.parse(row.payload);
              if (original.taskId !== taskId || original.runId !== run.id || original.taskRevision > task.revision
                || requestFingerprint(original) !== row.planHash || !/^[a-f0-9]{64}$/u.test(row.authorityHash))
                throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
              if (original.goalPlan && (original.goalPlan.goal.source.inputRef !== task.inputRef
                || original.goalPlan.goal.source.inputHash !== task.inputHash || original.goalPlan.goal.source.inputRevision !== task.inputRevision
                || original.goalPlan.goal.frozenScope.tenantId !== access.scope.tenantId
                || original.goalPlan.goal.frozenScope.workspaceId !== access.scope.workspaceId))
                throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
              total += original.steps.length;
              const steps = registered.filter(step => step.runId === run.id);
              const byAction = new Map(steps.map(step => [step.actionId, step]));
              if (byAction.size !== steps.length) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
              const used = new Set<string>();
              plan = { state: 'observed', planHash: row.planHash, createdAt: row.createdAt.toISOString(), taskRevision: original.taskRevision,
                limits: original.limits,
                ...(original.goalPlan ? { goalPlan: original.goalPlan } : {}),
                steps: original.steps.map((definition, index) => {
                  const actionId = aiStepActionId(access.scope, taskId, definition.registrationRef), step = byAction.get(actionId);
                  if (step && (step.toolCode !== definition.toolCode || step.toolVersion !== definition.toolVersion))
                    throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
                  if (step) used.add(step.id);
                  return { ...definition, position: index + 1, registration: step ? { state: 'observed', stepId: step.id,
                    sequence: step.sequence, revision: step.revision, status: step.status.toLowerCase() as AiStepStatusDraft,
                    effect: step.effect.toLowerCase() as 'none' | 'possible' | 'committed',
                    resultId: step.resultRef } : { state: 'not_registered' } };
                }) };
              if (used.size !== steps.length) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
            }
          }
          return { runId: run.id, sequence: run.sequence, revision: run.revision,
            status: run.status.toLowerCase() as AiTaskStatusDraft, plan };
        });
        if (total > AI_TASK_PLAN_OBSERVATION_LIMITS.steps)
          return { ...base, status: 'limit_exceeded', coverage: 'not_computed', runs: [] };
        const first = items[0]?.plan, goalSpec = first?.state === 'observed' ? first.goalPlan?.goal : undefined;
        return { ...base, status: 'observed', coverage: 'all_original_runs', runs: items,
          ...(goalSpec ? { goalSpec } : {}), completionCriteria: goalSpec?.criteriaState ?? 'not_recorded' };
      }, { isolationLevel: prismaRuntime.TransactionIsolationLevel.RepeatableRead, maxWait: 2500, timeout: 5000 });
    } catch (error) {
      await check();
      if (error instanceof AiTaskRepositoryError) throw error;
      throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
    }
    await check();
    try { return AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER.schema.parse(output, taskId); }
    catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
  }
}

export function createPublicTaskObservation(input: { db: TaskEventDatabase;
  actions: AiTaskRepositoryAuthority; list: AiTaskListAuthority['resolveList']; resultKind: TaskResultKind; clock?: () => Date;
  /** Only for sources using this database's own per-task read_metadata policy. */
  observePersistedMetadataPolicy?: true;
  /** Filter before pagination so child executions cannot consume the goal window. */
  collaborationRootsOnly?: true;
  /** Same selected database, explicitly supplied; never an alternate store. */
  planDb?: TaskPlanObservationDatabase;
  /** Exact server-owned Core readers. This adds no HTTP route or execution permission. */
  verification?: { db: TaskGoalVerificationDatabase; sources: readonly TaskGoalEvidenceSource[];
    /** Recheck restricted inputs before the original artifact can serve as evidence. */
    resultSources?: AiTaskResultSourceAuthority } }) {
  const { db, actions, list, resultKind } = input, clock = input.clock ?? (() => new Date());
  if (typeof actions?.resolve !== 'function' || typeof list !== 'function' || typeof resultKind !== 'function')
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const rows = new AiTaskListRepository(db, { resolveList: list, authorizeMetadata: id => actions.resolve(id, 'read_metadata'),
    observePersistedMetadataPolicy: input.observePersistedMetadataPolicy, collaborationRootsOnly: input.collaborationRootsOnly }, clock);
  const access: Pick<TaskPersistenceRepository, 'resolveAccess'> = { async resolveAccess(taskId, operation) {
    try { return aiTaskAccessFromContext(await actions.resolve(taskId, operation), taskId, clock()); }
    catch { throw new AiTaskRepositoryError('AI_ACCESS_DENIED'); }
  } };
  const read = new TaskEventReader(db, access, resultKind);
  if (input.planDb && !Object.is(input.planDb, db)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const plans = input.planDb ? new TaskPlanObservationReader(input.planDb, access, clock) : undefined;
  if (input.verification && (!plans || !Object.is(input.verification.db, db))) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const verification = input.verification && plans ? new TaskGoalVerificationReader(input.verification.db, access,
    query => plans.read(query), input.verification.sources, clock, input.verification.resultSources) : undefined;
  return Object.freeze({ list: rows.readPage.bind(rows), snapshot: (query: unknown) => read.readSnapshot(query, true), events: read.readPage.bind(read),
    plans: (query: AiTaskPlanReadDraft) => {
      if (!plans) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      return plans.read(query);
    },
    verification: (query: AiTaskGoalVerificationReadDraft, signal?: AbortSignal) => {
      if (!verification) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      return verification.read(query, signal);
    } });
}
