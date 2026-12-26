import type { Prisma, PrismaClient } from '@prisma/client';
import { performance } from 'node:perf_hooks';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary } from '../../task-transactions';
import { consumePublicTenantEffectAuthority } from '../../public-tenant-task-authority';
import { aiStepActionId } from '../task-step-registration.repository';
import { aiTaskAccessFromContext, type TaskPersistenceRepository } from '../task-persistence.repository';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { AiTaskExecutionBudgetError } from '../task-execution-budget.ports';
import type { AiTaskRunnerEffectPort, AiTaskRunnerStepPlan, AiTaskRunnerLease, AiTaskRunnerConfirmationContinuation } from '@rental-os/platform-server/ai-runtime';
import type { AiTaskRunnerObservedResult } from './ai-task-runner.ports';
import type { TaskRunEvidenceRepository } from './task-run-evidence.repository';
import type { TaskInputContext, TaskInputReader } from '../task-input/task-input-context.ports';
export interface AiTaskExecutionAuthorization {
  authorize(taskId: string, transaction?: Prisma.TransactionClient): Promise<AiExecutionContext>;
}

type NativeEffectBinding = { db: PrismaClient; tasks: Pick<TaskPersistenceRepository, 'resolveAccess'>;
  actions: object; execution: AiTaskExecutionAuthorization;
  evidence: Pick<TaskRunEvidenceRepository, 'capture' | 'recoverResult' | 'assertExecutable'>;
  transactions: AiTaskTransactionBoundary<Prisma.TransactionClient>; authority: object;
  tools: readonly { code: string; version: string }[] };
const nativeEffectTokens = new WeakMap<object, NativeEffectBinding & {
  actionOn: ReturnType<typeof consumePublicTenantEffectAuthority> }>();
export type EffectReadDiagnostic = { phase: 'step_read' | 'tool_registration' | 'capture_enter' | 'execution_read';
  elapsedMs: number; state: 'returned' | 'failed'; native: boolean };

/** Internal strict-factory participant. Exact database/repositories and a real
 * public tenant authority are required; method names cannot opt a consumer in. */
export function originalTaskMeasuredEffectObservation(input: NativeEffectBinding): object {
  if (!isStrictAiTaskTransactionBoundary(input.transactions) || !input.tools.length || input.tools.length > 64
    || input.tools.some(t => !t.code || !t.version)
    || new Set(input.tools.map(t => JSON.stringify([t.code, t.version]))).size !== input.tools.length)
    throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
  const actionOn = consumePublicTenantEffectAuthority(input.authority, input.db, input.actions, input.execution, input.transactions), token = Object.freeze({});
  nativeEffectTokens.set(token, { ...input, tools: Object.freeze(input.tools.map(t => Object.freeze({ ...t }))), actionOn });
  return token;
}

export type TaskInputAnswer = { fieldId: string; value: string | number };

export interface TaskRegisteredExecutor<Answer = TaskInputAnswer> {
  resolve(toolCode: string, toolVersion: string): Promise<{
    operation: AiTaskRunnerStepPlan['operation'];
    phase?: 'confirmation';
    /** Same-database idempotent Core writes only. Use the supplied transaction
     * for every write and receipt. No external I/O or independent commit. */
    commitWithResult?: true;
    /** Must call the current-authorized business application/Gateway, never a
     * provider SDK or caller-selected HTTP/SQL/terminal. No default executor. */
    execute(input: { taskId: string; runId: string; stepId: string; actionId: string; inputRef: string; fingerprint: string; lease: AiTaskRunnerLease; clarifications?: readonly TaskInputContext<Answer>[] },
      signal: AbortSignal, transaction?: Prisma.TransactionClient): Promise<AiTaskRunnerObservedResult>;
  } | null>;
}

/** Explicit persistence/measuring boundary around registered application tools.
 * Receives the runner's exact lease; never silently adopts a new owner's lease.
 * Recovery reads artifacts only and does not call execute or a supplier.
 */
export class TaskMeasuredEffects<Answer = TaskInputAnswer> implements AiTaskRunnerEffectPort {
  private readonly nativeReads?: NativeEffectBinding & { actionOn: ReturnType<typeof consumePublicTenantEffectAuthority> };
  constructor(private readonly db: Pick<PrismaClient, 'aiTask' | 'aiStep'>,
    private readonly tasks: Pick<TaskPersistenceRepository, 'resolveAccess'>,
    private readonly evidence: Pick<TaskRunEvidenceRepository, 'capture' | 'recoverResult' | 'assertExecutable'>,
    private readonly tools: TaskRegisteredExecutor<Answer>,
    private readonly executionAuthorization: AiTaskExecutionAuthorization,
    private readonly inputs: TaskInputReader<Answer> | undefined, private readonly wall: () => Date,
    private readonly acceptsConfirmation: (toolCode: string) => boolean,
    private readonly originalRecovery = false, nativeObservation?: object,
    private readonly diagnostic?: (event: EffectReadDiagnostic) => void) {
    if (typeof tasks?.resolveAccess !== 'function' || typeof evidence?.capture !== 'function'
      || typeof evidence?.recoverResult !== 'function' || typeof evidence?.assertExecutable !== 'function' || typeof tools?.resolve !== 'function'
      || typeof executionAuthorization?.authorize !== 'function') throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    if (nativeObservation) {
      const registered = nativeEffectTokens.get(nativeObservation);
      nativeEffectTokens.delete(nativeObservation);
      if (new.target !== TaskMeasuredEffects || !registered || registered.db !== db
        || registered.tasks !== tasks || registered.evidence !== evidence || registered.execution !== executionAuthorization)
        throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
      this.nativeReads = registered;
    }
  }
  private async observed<T>(phase: EffectReadDiagnostic['phase'], native: boolean, read: () => Promise<T>) {
    const at = performance.now(); let state: EffectReadDiagnostic['state'] = 'failed';
    try { const value = await read(); state = 'returned'; return value; }
    finally { try { this.diagnostic?.({ phase, elapsedMs: Math.ceil(performance.now() - at), state, native }); } catch {} }
  }
  private observation<T>(lease: AiTaskRunnerLease, read: (tx: Prisma.TransactionClient) => Promise<T>) {
    const participant = this.nativeReads;
    if (!participant) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    return participant.db.$transaction(tx => participant.transactions.withAiTaskTransaction(tx,
      { kind: 'task_control', taskId: lease.taskId }, () => read(tx)),
    { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 });
  }
  private async step(plan: AiTaskRunnerStepPlan, lease?: AiTaskRunnerLease, recovery = false, native?: Prisma.TransactionClient) {
    if (!lease) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    plan = structuredClone(plan); lease = structuredClone(lease);
    const access = native ? aiTaskAccessFromContext(await this.nativeReads!.actionOn(native, lease.taskId), lease.taskId, this.wall())
      : structuredClone(await this.tasks.resolveAccess(lease.taskId, recovery && this.originalRecovery ? 'read_step_terminal' : 'transition_task'));
    const reader = native ?? this.db;
    const task = await reader.aiTask.findFirst({ where: access.where, select: { scopeId: true } });
    if (!task) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    const actionId = aiStepActionId(access.scope, lease.taskId, plan.registrationRef);
    const step = await reader.aiStep.findFirst({ where: { scopeId: task.scopeId, taskId: lease.taskId, runId: lease.runId,
      actionId, toolCode: plan.toolCode, toolVersion: plan.toolVersion } });
    if (!step) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    if (native && (step.scopeId !== task.scopeId || step.taskId !== lease.taskId || step.runId !== lease.runId
      || step.actionId !== actionId || step.toolCode !== plan.toolCode || step.toolVersion !== plan.toolVersion || !step.inputRef))
      throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    return { step, lease, plan, access };
  }
  execute(plan: AiTaskRunnerStepPlan, signal: AbortSignal, lease?: AiTaskRunnerLease) {
    return this.runEffect(plan, signal, lease);
  }
  executePrepared(plan: AiTaskRunnerStepPlan, signal: AbortSignal, lease: AiTaskRunnerLease, prepare: () => Promise<void>) {
    if (typeof prepare !== 'function') throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    return this.runEffect(plan, signal, lease, undefined, prepare);
  }
  continueConfirmation(plan: AiTaskRunnerStepPlan, signal: AbortSignal, lease: AiTaskRunnerLease, continuation: AiTaskRunnerConfirmationContinuation) {
    return this.runEffect(plan, signal, lease, structuredClone(continuation));
  }
  private async runEffect(plan: AiTaskRunnerStepPlan, signal: AbortSignal, lease?: AiTaskRunnerLease,
    continuation?: AiTaskRunnerConfirmationContinuation, prepare?: () => Promise<void>) {
    plan = structuredClone(plan); lease = lease && structuredClone(lease);
    const useNative = !!this.nativeReads && !!lease && !continuation && !prepare
      && ['readonly', 'idempotent'].includes(plan.operation)
      && this.nativeReads.tools.some(t => t.code === plan.toolCode && t.version === plan.toolVersion);
    const binding = await this.observed('step_read', useNative, () => useNative
      ? this.observation(lease!, tx => this.step(plan, lease, false, tx)) : this.step(plan, lease));
    const inputRef = binding.step.inputRef;
    if (!inputRef) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    const tool = await this.observed('tool_registration', false, () => this.tools.resolve(binding.plan.toolCode, binding.plan.toolVersion));
    if (!tool || tool.operation !== binding.plan.operation || typeof tool.execute !== 'function') throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    // Capture the validated registered method before persistence/policy awaits.
    // A shared registry object's later mutation must not swap the executable.
    const execute = tool.execute.bind(tool), phase = tool.phase, commitWithResult = tool.commitWithResult;
    if (commitWithResult !== undefined && (commitWithResult !== true || binding.plan.operation !== 'idempotent'
      || useNative || this.inputs || phase !== undefined || continuation || prepare)) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    if (useNative && phase !== undefined) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    if (phase !== undefined && (phase !== 'confirmation' || binding.plan.operation !== 'idempotent'
      || !this.acceptsConfirmation(binding.plan.toolCode))) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    if (continuation && (phase !== 'confirmation' || continuation.stepId !== binding.step.id
      || continuation.stepRevision !== binding.step.revision)) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    if (prepare && (phase || binding.plan.operation !== 'external_unknown')) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    // A persisted human rejection authorizes observation/settlement, not a new
    // execution phase. RecoverResult rechecks the exact original decision and
    // no-submission witness; a missing or later uncertain phase stays unknown.
    if (continuation?.decision === 'rejected') return this.evidence.recoverResult(binding.lease, binding.step.id);
    try { this.diagnostic?.({ phase: 'capture_enter', elapsedMs: 0, state: 'returned', native: useNative }); } catch {}
    return this.evidence.capture(binding.lease, binding.step.id, signal, async transaction => {
      if (!!transaction !== !!commitWithResult) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
      const clarifications = this.inputs ? structuredClone(await this.inputs.readForStep(binding.lease, binding.plan.registrationRef)) : undefined;
      if (signal.aborted) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
      await this.observed('execution_read', useNative, async () => {
        const read = async (tx?: Prisma.TransactionClient) => {
          const context = structuredClone(useNative && tx ? await this.nativeReads!.actionOn(tx, binding.lease.taskId)
            : await this.executionAuthorization.authorize(binding.lease.taskId, tx));
          const current = aiTaskAccessFromContext(context, binding.lease.taskId, this.wall());
          if (current.bindingKey !== binding.access.bindingKey) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
          await this.evidence.assertExecutable(binding.lease, tx);
        };
        if (useNative) await this.observation(binding.lease, read);
        else await read(transaction);
      });
      if (signal.aborted) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
      return execute({ taskId: binding.lease.taskId, runId: binding.lease.runId, stepId: binding.step.id,
        actionId: binding.step.actionId, inputRef, fingerprint: binding.step.requestFingerprint,
        lease: structuredClone(binding.lease), ...(clarifications ? { clarifications } : {}) }, signal, transaction);
    }, continuation ?? phase, prepare, commitWithResult ? binding.plan.registrationRef : undefined);
  }
  async reconcile(plan: AiTaskRunnerStepPlan, signal: AbortSignal, lease?: AiTaskRunnerLease) {
    if (signal.aborted) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    const binding = await this.step(plan, lease, true);
    if (signal.aborted) throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
    return this.evidence.recoverResult(binding.lease, binding.step.id);
  }
  readInterrupted(plan: AiTaskRunnerStepPlan, signal: AbortSignal, lease: AiTaskRunnerLease) {
    return this.reconcile(plan, signal, lease);
  }
}
