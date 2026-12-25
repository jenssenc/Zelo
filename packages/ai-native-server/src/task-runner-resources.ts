/** Persisted Task plans and Runner accounting shared with the original host.
 * The caller owns current authorization, measured effect evidence and the
 * Gateway. This factory does not register or execute a tool. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from './task-transactions';
import { AiTaskExecutionBudgetError, createPublicAiTaskResourceLedger, type AiTaskExecutionEvidenceSource,
  type AiTaskExecutionScopeSource } from './task-resource-ledger';
import { TaskRunPlanRepository, originalTaskRunPlanObservation, type AiTaskControlResourceOrigin, type TaskRunPlanAuthority } from './runtime/runner/task-run-plan.repository';
import { bindOriginalPreparationObservation, PrismaTaskRunPreparation } from './runtime/runner/prisma-task-run-preparation';
import { PrismaTaskRunOverhead } from './runtime/runner/prisma-task-run-overhead';
import { PersistedPlanResourcePolicySource } from './runtime/runner/persisted-plan-resource-policy.source';
import { PrismaTaskRunnerResourceSource, type AiTaskToolResourceCatalog,
  type AiTaskModelInvocationPreparation } from './runtime/runner/prisma-task-runner-resource.source';
import { PersistentTaskRunnerResourceGate } from './runtime/runner/persistent-task-runner-resource-gate';
import { originalTaskMetadataObservation, type TaskPersistenceRepository } from './runtime/task-persistence.repository';
import { originalTaskRunEvidenceObservation } from './runtime/runner/task-run-evidence.repository';

export { aiTaskRunPlanSchema, aiTaskRunnerLimitsSchema } from './runtime/runner/task-run-plan.repository';
export type { TaskRunPlanAuthority, AiTaskControlResourceOrigin, AiTaskToolResourceCatalog, AiTaskModelInvocationPreparation };

export function createPublicAiTaskRunnerResources(input: {
  db: PrismaClient;
  scopes: AiTaskExecutionScopeSource;
  tasks: Pick<TaskPersistenceRepository, 'readMetadata'>;
  transactions: AiTaskTransactionBoundary<Prisma.TransactionClient>;
  collaborationBudget?: object;
  planAuthority: TaskRunPlanAuthority & Required<Pick<TaskRunPlanAuthority, 'authorizePreparation'>>;
  toolCatalog: AiTaskToolResourceCatalog;
  invocations?: AiTaskModelInvocationPreparation;
  /** The measured effect adapter uses this same clock observer and reads
   * original artifacts and, for model steps, the single Gateway ledger. */
  bindEffectEvidence(observe: PrismaTaskRunOverhead['excludeToolActivity']): AiTaskExecutionEvidenceSource;
  controlResourceOrigin?: AiTaskControlResourceOrigin;
  wall?: () => Date;
  monotonic?: () => number;
  /** Explicit bounded original-time observation; never an accounting authority. */
  diagnostic?: ConstructorParameters<typeof PrismaTaskRunOverhead>[5];
}): Readonly<{ plans: TaskRunPlanRepository<PrismaClient>; resources: PersistentTaskRunnerResourceGate }> {
  if (!isStrictAiTaskTransactionBoundary(input?.transactions) || typeof input.planAuthority?.authorizePreparation !== 'function'
    || typeof input.bindEffectEvidence !== 'function') throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
  const { db, scopes, transactions, planAuthority, controlResourceOrigin, monotonic } = input;
  const wall = input.wall ?? (() => new Date());
  const plans = new TaskRunPlanRepository(db, scopes, planAuthority, wall, controlResourceOrigin, transactions, true);
  const planObservation = originalTaskRunPlanObservation(plans, transactions);
  const preparation = new PrismaTaskRunPreparation(db, plans, planAuthority, wall, monotonic, controlResourceOrigin, true, input.diagnostic);
  if (!controlResourceOrigin) bindOriginalPreparationObservation(preparation, plans, transactions);
  const overhead = new PrismaTaskRunOverhead(db, plans, wall, monotonic, true, input.diagnostic, planObservation);
  const effects = input.bindEffectEvidence(overhead.excludeToolActivity.bind(overhead));
  if (typeof effects?.read !== 'function') throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
  // The metadata port is registered only by the original repository with an
  // explicit host actionOn and strict boundary. Custom/legacy task objects do
  // not opt in merely by exposing a same-named method.
  const metadata = originalTaskMetadataObservation(input.tasks, transactions);
  const policies = new PersistedPlanResourcePolicySource(input.tasks, plans, preparation, metadata ? {
    metadata, preparation: (taskId, lease, originalOnly, tx) => preparation.resourcePolicy(taskId, lease, originalOnly, tx),
    ...(planObservation ? { planObservation, accountingPlanObservation: planObservation } : {})
  } : undefined);
  const accounting = createPublicAiTaskResourceLedger({ db, scopes, policies, transactions, clock: wall,
    collaborationBudget: input.collaborationBudget, evidence: {
    read: (request, reconcile) => request.evidenceRef.startsWith('overhead:') ? overhead.read(request, reconcile)
      : request.evidenceRef.startsWith('preparation:') ? preparation.read(request, reconcile) : effects.read(request, reconcile)
  } });
  const originalEvidence = metadata ? originalTaskRunEvidenceObservation(effects,
    { db, scopes, planAuthority, transactions, controlResourceOrigin }, policies) : undefined;
  if (metadata) accounting.bindReadObservation({
    withObservation: (lease, read) => plans.withRunObservation({ ...lease, expiresAt: '' }, tx => {
      if (!tx) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
      return read(tx);
    }),
    policy: (taskId, lease, originalOnly, tx) => policies.readInTransaction(taskId, lease, originalOnly, tx),
    ...(originalEvidence ? { originalEvidence } : {})
  });
  overhead.bindLedger(accounting, metadata ? { observeFinalization: true, observeRotation: true } : undefined);
  const source = new PrismaTaskRunnerResourceSource(db, scopes, plans, input.toolCatalog, wall, input.invocations, true,
    plans.withRunObservation.bind(plans));
  return Object.freeze({ plans, resources: new PersistentTaskRunnerResourceGate(accounting, source, preparation, overhead) });
}
