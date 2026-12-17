/** Public Runner aggregate commits under the original request and Native lease.
 * Persisted Steps decide outcomes; this entry grants no tool or business action. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { createPublicTenantTaskAuthority } from './public-tenant-task-authority';
import type { createPublicAiTaskPersistence } from './task-persistence';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from './task-transactions';
import { AiTaskRepositoryError } from './task-errors';
import { aiTaskAccessFromContext } from './runtime/task-owner-access';
import { isAiStepExecutionContext } from './execution-context-validation';
import { AiTaskTransitionResultUnknownError, lockTaskTransition, recordTaskTransition,
  taskTransitionCommandSchema, taskTransitionSelect } from './runtime/task-transition-commit';
import { createAiTaskRunnerOutcomePort } from './runtime/runner/ai-task-runner-outcome-adapter';
import type { AiTaskRunnerOutcomeAdapters } from './runtime/runner/ai-task-runner-outcome-adapter';
import { TaskPersistenceRepository } from './runtime/task-persistence.repository';

export { AiTaskTransitionResultUnknownError } from './runtime/task-transition-commit';
export { completeOriginalInputDeliveryIn, readOriginalInputDeliveryCompletion } from './runtime/task-original-input-delivery';
export type { AiTaskOriginalInputDelivery, AiTaskOriginalInputDeliveryVerifier } from './runtime/task-original-input-delivery';
type BoundAuthority = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>['bind']>>;
type Operation = 'transition_task' | 'read_step_terminal';
const transactionOptions = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 } as const;
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const metadataTransitions = new WeakMap<object, NonNullable<AiTaskRunnerOutcomeAdapters['observedTransition']>>();
export type PublicAiTaskTransitionDiagnostic = Readonly<{
  phase: 'metadata_authority' | 'authority' | 'native_commit' | 'delivery';
  outcome: 'returned' | 'failed'; elapsedMs: number;
  cause?: 'AI_ACCESS_DENIED' | 'AI_RESOURCE_UNAVAILABLE' | 'AI_STORAGE_UNAVAILABLE' | 'AI_INVALID_INPUT'
    | 'AI_REVISION_CONFLICT' | 'AI_RESULT_UNKNOWN' | 'P2024' | 'P2028' | 'P2034' | 'unclassified';
  writeAttempted?: boolean; callbackCompleted?: boolean;
}>;

/** Supply one request binding and the same strict boundary as Task/Step/Gateway.
 * Pauses requiring input/approval and cancellation retain their own repositories. */
export function createPublicAiTaskTransitions(input: {
  db: Pick<PrismaClient, '$transaction'>;
  transactions: AiTaskTransactionBoundary<Prisma.TransactionClient>;
  authority: Pick<BoundAuthority, 'actions' | 'actionOn' | 'transaction'>;
  clock?: () => Date;
  /** Optional finite diagnostics, invoked only outside each Native. No IDs,
   * input, SQL, error messages or authority facts are passed to this callback. */
  diagnostic?(event: PublicAiTaskTransitionDiagnostic): void;
}) {
  if (!isStrictAiTaskTransactionBoundary(input?.transactions) || typeof input.db?.$transaction !== 'function'
    || typeof input.authority?.actions?.resolve !== 'function' || typeof input.authority.actionOn !== 'function'
    || !input.authority.transaction?.binding || typeof input.authority.transaction.begin !== 'function')
    throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const { db, transactions, authority } = input, clock = input.clock ?? (() => new Date());
  const report = (phase: PublicAiTaskTransitionDiagnostic['phase'], at: number, error?: unknown,
    state?: Pick<PublicAiTaskTransitionDiagnostic, 'writeAttempted' | 'callbackCompleted'>) => {
    if (!input.diagnostic) return;
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    const allowed = ['AI_ACCESS_DENIED', 'AI_RESOURCE_UNAVAILABLE', 'AI_STORAGE_UNAVAILABLE', 'AI_INVALID_INPUT',
      'AI_REVISION_CONFLICT', 'AI_RESULT_UNKNOWN', 'P2024', 'P2028', 'P2034'];
    try { input.diagnostic({ phase, elapsedMs: Math.ceil(performance.now() - at), outcome: error === undefined ? 'returned' : 'failed',
      ...(error === undefined ? {} : { cause: typeof code === 'string' && allowed.includes(code)
        ? code as PublicAiTaskTransitionDiagnostic['cause'] : 'unclassified' }), ...state }); } catch {}
  };
  const resolve = async (taskId: string, operation: Operation, tx?: Prisma.TransactionClient) => {
    try {
      const context = await (tx ? authority.actionOn(tx, taskId, operation) : authority.actions.resolve(taskId, operation));
      if (!isAiStepExecutionContext(context)) throw denied();
      return aiTaskAccessFromContext(context, taskId, clock());
    } catch { throw denied(); }
  };
  const parse = (value: unknown) => {
    const parsed = taskTransitionCommandSchema.safeParse(value);
    if (!parsed.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const command = parsed.data;
    if (!command.lease || !['running', 'succeeded', 'partially_succeeded', 'failed', 'waiting_external'].includes(command.to))
      throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    return command;
  };
  const commit = async (command: ReturnType<typeof parse>, before: Awaited<ReturnType<typeof resolve>>) => {
    const start = command.reason === 'start', operation = start ? 'transition_task' : 'read_step_terminal';
    let writeAttempted = false, callbackCompleted = false;
    let phase: PublicAiTaskTransitionDiagnostic['phase'] = 'native_commit', at = performance.now();
    try {
      const result = await transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(async tx => {
        const result = await transactions.withAiTaskTransaction(tx,
          { kind: start ? 'task' : 'task_control', taskId: command.taskId }, async () => {
            const task = await tx.aiTask.findFirst({ where: before.where, select: taskTransitionSelect });
            if (!task || task.id !== command.taskId) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            if (!['QUEUED', 'RUNNING', 'WAITING_EXTERNAL'].includes(task.status))
              throw new AiTaskRepositoryError('AI_INVALID_INPUT');
            const rows = await lockTaskTransition(tx, before, task, command, () => { writeAttempted = true; });
            return recordTaskTransition(tx, before, task, rows, command, false,
              () => resolve(command.taskId, operation, tx));
          });
        // The Native participant has also revalidated. A lost COMMIT reply or
        // denied delivery must now be reconciled against the original facts.
        callbackCompleted = true;
        return result;
      }, transactionOptions));
      report(phase, at, undefined, { writeAttempted, callbackCompleted });
      phase = 'delivery'; at = performance.now();
      const after = await resolve(command.taskId, 'read_step_terminal');
      if (after.bindingKey !== before.bindingKey) throw denied();
      report(phase, at);
      return result;
    } catch (error) {
      report(phase, at, error, { writeAttempted, callbackCompleted });
      if (callbackCompleted) throw new AiTaskTransitionResultUnknownError();
      if (error instanceof AiTaskRepositoryError) throw error;
      if (writeAttempted) throw new AiTaskTransitionResultUnknownError();
      throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
    }
  };
  const transitions = Object.freeze({ async transition(value: unknown) {
    const command = parse(value), at = performance.now();
    let before: Awaited<ReturnType<typeof resolve>>;
    try { before = await resolve(command.taskId, command.reason === 'start' ? 'transition_task' : 'read_step_terminal'); }
    catch (error) { report('authority', at, error); throw error; }
    report('authority', at);
    return commit(command, before);
  } });
  metadataTransitions.set(transitions, async (taskId, select) => {
    const at = performance.now();
    let observed: { command: ReturnType<typeof parse>; before: Awaited<ReturnType<typeof resolve>> };
    try {
      observed = await transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: 'task_control', taskId }, async () => {
          // Construct the original metadata repository with this exact request
          // authority. Neither a duck-typed reader nor a cached prior snapshot
          // selects the new path. Empty/failed reads retain both access checks.
          const tasks = new TaskPersistenceRepository(tx, { resolve: authority.actions.resolve.bind(authority.actions),
            readMetadataInTransaction: (id, native) => authority.actionOn(native, id, 'read_metadata') }, clock, transactions);
          const command = parse(select(await tasks.readMetadata(taskId, tx)));
          if (command.taskId !== taskId || command.reason === 'start') throw denied();
          return { command, before: await resolve(taskId, 'read_step_terminal', tx) };
        }), transactionOptions));
    } catch (error) { report('metadata_authority', at, error); throw error; }
    report('metadata_authority', at);
    // The observation has closed. Only the original comparison basis crosses
    // this boundary; the writer locks/revalidates anew and delivery reauthorizes.
    return commit(observed.command, observed.before);
  });
  return transitions;
}

/** Preserve the original Runner acknowledgement and read-before-resume rules. */
export function createPublicAiTaskRunnerOutcomePort(transitions: ReturnType<typeof createPublicAiTaskTransitions>,
  tasks: Pick<ReturnType<typeof createPublicAiTaskPersistence>, 'readMetadata'>,
  options?: { observeMetadata: true }) {
  const observedTransition = options?.observeMetadata ? metadataTransitions.get(transitions) : undefined;
  if (options?.observeMetadata && !observedTransition) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  return createAiTaskRunnerOutcomePort({ transitions, tasks, commands: { transition: value => value },
    ...(observedTransition ? { observedTransition } : {}) });
}
