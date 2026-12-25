/** Read declared goal criteria through exact server-registered Core sources.
 * The platform owns plan/Step/artifact binding and current read authority;
 * sources own business facts and their ACL. No dispatch, transition or ledger. */
import { z } from 'zod';
import { callAiTaskRunnerDependency } from '@rental-os/platform-server/ai-runtime';
import { aiPlanGraphOrder, type AiGoalSpecDraft, type AiPlanNodeDraft } from '@rental-os/platform-contracts/ai-goal-plan';
import { AI_GOAL_VERIFICATION_VERSION, aiTaskGoalVerificationState, createAiGoalCriterionVerificationValidator,
  isAiTaskGoalVerification, isAiTaskGoalVerificationRead, type AiGoalCriterionEvidenceDraft,
  type AiGoalCriterionVerificationDraft, type AiTaskGoalVerificationDraft, type AiTaskGoalVerificationReadDraft }
  from '@rental-os/platform-contracts/ai-goal-verification';
import { aiTaskOriginalGoalPlan, aiTaskOriginalGoalSpec, isAiTaskPlanObservation,
  type AiTaskPlanObservationDraft, type AiTaskPlanStepObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '../task-errors';
import type { TaskPersistenceRepository } from './task-persistence.repository';
import { AiTaskResultRepository, type AiTaskResultProjection, type AiTaskResultSourceAuthority } from './runner/ai-task-result.repository';

type Criterion = AiGoalSpecDraft['completionCriteria'][number];
type Tasks = Pick<TaskPersistenceRepository, 'resolveAccess'>;
type Access = Awaited<ReturnType<Tasks['resolveAccess']>>;
export type TaskGoalVerificationDatabase = ConstructorParameters<typeof AiTaskResultRepository>[0];
type OriginalResult = Pick<AiTaskResultProjection, 'taskId' | 'runId' | 'stepId' | 'resultId' | 'contentHash'>;
export interface TaskGoalEvidenceContext {
  taskId: string; access: Access; plans: AiTaskPlanObservationDraft; criterion: Criterion;
  node: AiPlanNodeDraft | null; step: AiTaskPlanStepObservationDraft | null;
  /** Only the shared original repository supplies this verified artifact binding. */
  originalResult: OriginalResult | null;
  signal?: AbortSignal;
}
type Selector = Pick<Criterion, 'capability' | 'kind' | 'evidencePolicy' | 'verificationSource'>;
/** A trusted host registration, never an HTTP/model-supplied function or URL.
 * Historical versions require explicit registrations with their original rules. */
export interface TaskGoalEvidenceSource {
  selector: Selector;
  evidenceKind: AiGoalCriterionEvidenceDraft['kind'];
  /** Mandatory exact tool for registered-Step evidence; absent for input receipts. */
  tool?: AiPlanNodeDraft['tool'];
  read(context: TaskGoalEvidenceContext): Promise<AiGoalCriterionVerificationDraft>;
}

const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const selectorSchema = z.object({
  capability: z.object({ coreId: z.string().min(1).max(64).regex(/^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){0,63}$/u),
    id, version: z.string().min(1).max(64) }).strict(),
  kind: z.enum(['scheme_output', 'business_commit', 'external_terminal']), evidencePolicy: id,
  verificationSource: z.literal('original_input_operation').optional(),
}).strict();
const toolSchema = z.object({ code: id, version: id }).strict();
const selectorKey = (selector: Selector) => JSON.stringify([selector.capability.coreId, selector.capability.id,
  selector.capability.version, selector.kind, selector.evidencePolicy, selector.verificationSource ?? null]);
const capabilityKey = (value: Criterion['capability']) => JSON.stringify([value.coreId, value.id, value.version]);
const planHash = ({ observedAt: _at, ...plans }: AiTaskPlanObservationDraft) => hash(plans);
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const changed = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const item = (criterionId: string, state: AiGoalCriterionVerificationDraft['state']): AiGoalCriterionVerificationDraft =>
  ({ criterionId, state, evidence: null });
const fail = (error: unknown): void => {
  const value = error as { getStatus?: () => number; status?: number; statusCode?: number; code?: string } | null;
  const status = typeof value?.getStatus === 'function' ? value.getStatus() : value?.status ?? value?.statusCode;
  if (status === 401 || status === 403 || value?.code === 'AI_ACCESS_DENIED' || value?.code === 'AI_SCOPE_CHANGED') {
    // A source bound to a changed principal invalidates the report as a
    // whole; other condition proofs may have been read under the old scope.
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  }
  if (value?.code === 'AI_REVISION_CONFLICT') throw changed();
};

/** The readPlans port must use the selected original database and current ACL.
 * It may project the original human goal, but cannot fabricate a saved plan.
 * The standard public factory supplies TaskPlanObservationReader directly. */
export class TaskGoalVerificationReader {
  private readonly sources = new Map<string, TaskGoalEvidenceSource>();
  private readonly results: AiTaskResultRepository;
  constructor(db: TaskGoalVerificationDatabase, private readonly tasks: Tasks,
    private readonly readPlans: (query: AiTaskGoalVerificationReadDraft) => Promise<AiTaskPlanObservationDraft>,
    sources: readonly TaskGoalEvidenceSource[], private readonly clock: () => Date = () => new Date(),
    resultSources?: AiTaskResultSourceAuthority) {
    if (typeof readPlans !== 'function' || !Array.isArray(sources)) throw unavailable();
    this.results = new AiTaskResultRepository(db, tasks, clock, resultSources);
    for (const source of sources) {
      const parsed = selectorSchema.safeParse(source?.selector), tool = source?.tool === undefined ? undefined : toolSchema.safeParse(source.tool);
      if (!parsed.success || (tool && !tool.success) || typeof source?.read !== 'function') throw unavailable();
      const selector = parsed.data, input = selector.verificationSource === 'original_input_operation';
      const valid = source.evidenceKind === 'original_input_core_receipt' ? input && selector.kind === 'scheme_output' && !tool
        : source.evidenceKind === 'source_revalidated_result' ? !input && selector.kind === 'scheme_output' && tool?.success
          : source.evidenceKind === 'original_core_receipt' && !input && selector.kind === 'business_commit' && tool?.success;
      // external_terminal deliberately has no verified proof in the current
      // contract. A similarly named Core receipt cannot stand in for it.
      if (!valid || this.sources.has(selectorKey(selector))) throw unavailable();
      this.sources.set(selectorKey(selector), { selector, evidenceKind: source.evidenceKind,
        ...(tool?.success ? { tool: tool.data } : {}), read: source.read.bind(source) });
    }
  }

  async read(query: AiTaskGoalVerificationReadDraft, signal?: AbortSignal): Promise<AiTaskGoalVerificationDraft> {
    if (!isAiTaskGoalVerificationRead(query)) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const taskId = query.taskId;
    try {
      return await callAiTaskRunnerDependency(active => this.observe(taskId, active), 5000, 'task_goal_verification', signal);
    } catch (error) {
      const code = (error as { code?: string } | null)?.code;
      if (code === 'AI_RUN_LIMIT' || code === 'AI_RESULT_UNKNOWN') throw unavailable();
      throw error;
    }
  }

  private async observe(taskId: string, signal: AbortSignal): Promise<AiTaskGoalVerificationDraft> {
    const check = () => { if (signal.aborted) throw unavailable(); };
    check();
    const access = structuredClone(await this.tasks.resolveAccess(taskId, 'read_step_terminal'));
    const assertAccess = async () => {
      check();
      if ((await this.tasks.resolveAccess(taskId, 'read_step_terminal')).bindingKey !== access.bindingKey)
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      check();
    };
    const readPlans = async () => {
      check();
      const value = await this.readPlans({ taskId }); check();
      if (!isAiTaskPlanObservation(value, taskId)) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      return structuredClone(value);
    };
    const plans = await readPlans(), state = aiTaskGoalVerificationState(plans);
    await assertAccess();
    const criteria: AiGoalCriterionVerificationDraft[] = [], revalidate: Array<{ index: number; read: () => Promise<AiGoalCriterionVerificationDraft> }> = [];
    const goal = aiTaskOriginalGoalSpec(plans), goalPlan = aiTaskOriginalGoalPlan(plans);
    if (state === 'observed' && goal && goalPlan) {
      const nodes = new Map(goalPlan.graph.nodes.map(node => [node.id, node])), latest = new Map<string, AiPlanNodeDraft>();
      for (const id of aiPlanGraphOrder(goalPlan.graph)!) {
        const node = nodes.get(id)!;
        if (node.disposition !== 'superseded') latest.set(capabilityKey(node.capability), node);
      }
      const steps = new Map(plans.runs.flatMap(run => run.plan.state === 'observed'
        ? run.plan.steps.map(step => [`${run.runId}\0${step.registrationRef}`, step] as const) : []));
      const validate = createAiGoalCriterionVerificationValidator(plans), last = plans.runs.at(-1)?.plan;
      for (const criterion of goal.completionCriteria) {
        check();
        const source = this.sources.get(selectorKey(criterion));
        if (!source) { criteria.push(item(criterion.id, 'unavailable')); continue; }
        const input = source.evidenceKind === 'original_input_core_receipt';
        const node = input ? null : latest.get(capabilityKey(criterion.capability)) ?? null;
        const step = node ? steps.get(`${node.binding.runId}\0${node.binding.registrationRef}`) ?? null : null;
        if (!input) {
          if (last?.state !== 'observed' || !last.goalPlan || !node) { criteria.push(item(criterion.id, 'pending')); continue; }
          if (!step || node.tool.code !== source.tool?.code || node.tool.version !== source.tool?.version
            || step.toolCode !== node.tool.code || step.toolVersion !== node.tool.version
            || (source.evidenceKind === 'original_core_receipt' && (node.kind !== 'core_commit'
              || node.effectLevel !== 'commit' || node.approval !== 'original_proposal_required'))) {
            criteria.push(item(criterion.id, 'unavailable')); continue;
          }
          const registration = step.registration;
          if (registration.state !== 'observed') { criteria.push(item(criterion.id, 'pending')); continue; }
          if (source.evidenceKind === 'source_revalidated_result') {
            if (registration.status === 'unknown') { criteria.push(item(criterion.id, 'unknown')); continue; }
            if (registration.status === 'failed' || registration.status === 'cancelled') { criteria.push(item(criterion.id, 'failed')); continue; }
            if (registration.status !== 'succeeded') { criteria.push(item(criterion.id, 'pending')); continue; }
          }
        }
        const observe = async (): Promise<AiGoalCriterionVerificationDraft> => {
          await assertAccess();
          let originalResult: OriginalResult | null = null;
          if (source.evidenceKind === 'source_revalidated_result') {
            const registration = step!.registration;
            if (registration.state !== 'observed' || registration.effect !== 'none' || !registration.resultId) throw unavailable();
            const original = await this.results.read({ taskId, resultId: registration.resultId }); check();
            if (original.taskId !== taskId || original.runId !== node!.binding.runId || original.stepId !== registration.stepId
              || original.resultId !== registration.resultId || original.status !== 'succeeded' || !original.completeMeasurement) throw unavailable();
            originalResult = { taskId, runId: original.runId, stepId: original.stepId, resultId: original.resultId, contentHash: original.contentHash };
          }
          // A source receives detached data, not the report's retained plan or
          // the live authority object. Awaited reads are checked again on return.
          const observed = structuredClone(await source.read({ ...structuredClone({ taskId, access, plans, criterion, node, step, originalResult }), signal }));
          await assertAccess();
          if (!validate(observed, criterion.id) || (observed.evidence && observed.evidence.kind !== source.evidenceKind)) throw unavailable();
          if (observed.evidence?.kind === 'source_revalidated_result' && observed.evidence.contentHash !== originalResult?.contentHash) throw unavailable();
          return observed;
        };
        try {
          const observed = await observe(), index = criteria.length;
          criteria.push(observed);
          if (observed.state === 'verified') revalidate.push({ index, read: observe });
        } catch (error) { check(); fail(error); criteria.push(item(criterion.id, 'unavailable')); }
      }
    }
    for (const { index, read } of revalidate) {
      check();
      try {
        const current = await read();
        if (current.state !== 'verified') criteria[index] = current;
        else if (hash(current) !== hash(criteria[index])) throw changed();
      }
      catch (error) {
        check(); fail(error);
        // A failed confirmation read withdraws this proof, not unrelated ones.
        // Authority/revision changes still invalidate the whole observation.
        criteria[index] = item(criteria[index].criterionId, 'unavailable');
      }
    }
    await assertAccess();
    const after = await readPlans();
    if (planHash(after) !== planHash(plans)) throw changed();
    await assertAccess();
    const report: AiTaskGoalVerificationDraft = { verificationVersion: AI_GOAL_VERIFICATION_VERSION, plans: after, state, criteria,
      satisfied: state === 'observed' && criteria.length > 0 && criteria.every(value => value.state === 'verified'), observedAt: this.clock().toISOString(),
      coverage: 'declared_criteria_only', consistency: 'revalidated_reads_not_atomic_snapshot', financialAccounting: 'read_original_usage_separately',
      execution: 'read_only_no_start_no_dispatch_no_task_transition', automaticRetry: false };
    if (!isAiTaskGoalVerification(report, taskId)) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
    return report;
  }
}
