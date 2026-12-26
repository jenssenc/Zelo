/** Original saved Run plans, independently of registered Step progress.
 * References and bounds are observations, never approval, a new plan or quota.
 * The owning Core supplies any original human goal under its current ACL. */
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT,
  type AiTaskStatusDraft, type AiStepStatusDraft } from './ai-task';
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafRef, leafTime, leafText,
  type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';
import { AI_TASK_PLAN_LIMITS_SCHEMA, type AiTaskPlanLimitsDraft } from './ai-task-plan-limits';
import { AI_GOAL_PLAN_SCHEMAS, aiGoalSpecEquals, isAiGoalPlanBoundToRun, isAiPlanGraphSuccessor,
  type AiGoalPlanDraft, type AiGoalSpecDraft } from './ai-goal-plan';
export { AI_TASK_PLAN_LIMITS_SCHEMA, type AiTaskPlanLimitsDraft } from './ai-task-plan-limits';

export const AI_TASK_PLAN_OBSERVATION_VERSION = 'task-plan-observation-1' as const;
export const AI_TASK_PLAN_OBSERVATION_LIMITS = Object.freeze({ runs: 32, steps: 1000, goalCharacters: 4096, bytes: 1048576 });
export interface AiTaskPlanReadDraft { taskId: string }
export type AiTaskPlanRegistrationDraft = { state: 'not_registered' } | {
  state: 'observed'; stepId: string; sequence: number; revision: number; status: AiStepStatusDraft;
  effect: 'none' | 'possible' | 'committed'; resultId: string | null;
};
export interface AiTaskPlanStepObservationDraft {
  position: number; registrationRef: string; toolCode: string; toolVersion: string;
  operation: 'readonly' | 'idempotent' | 'external_unknown'; registration: AiTaskPlanRegistrationDraft;
}
export type AiTaskRunPlanObservationDraft = { state: 'not_published' | 'material_erased' } | {
  state: 'observed'; planHash: string; createdAt: string; taskRevision: number;
  limits: AiTaskPlanLimitsDraft; steps: AiTaskPlanStepObservationDraft[];
  goalPlan?: AiGoalPlanDraft;
};
export type AiTaskOriginalGoalObservationDraft = { state: 'not_recorded' | 'material_erased' } | {
  state: 'observed'; text: string; inputRef: string; inputRevision: number; inputHash: string;
  trust: 'original_human_goal_not_business_fact_or_authority';
};
export interface AiTaskPlanObservationDraft {
  observationVersion: typeof AI_TASK_PLAN_OBSERVATION_VERSION;
  contractVersion: typeof AI_TASK_DRAFT_VERSION;
  task: { taskId: string; revision: number; cursor: string; status: AiTaskStatusDraft; sceneCode: string; sceneVersion: string };
  status: 'observed' | 'limit_exceeded';
  goal: AiTaskOriginalGoalObservationDraft;
  /** The immutable root Task goal stays readable when a successor Run has not
   * published its execution plan yet. It grants no successor dispatch. */
  goalSpec?: AiGoalSpecDraft;
  runs: Array<{ runId: string; sequence: number; revision: number; status: AiTaskStatusDraft; plan: AiTaskRunPlanObservationDraft }>;
  observedAt: string;
  coverage: 'all_original_runs' | 'not_computed';
  completionCriteria: 'not_recorded' | 'defined' | 'requires_clarification';
  consistency: 'revalidated_reads_not_atomic_snapshot';
  execution: 'read_only_no_start_no_dispatch';
  businessExecution: 'not_inferred_from_plan_or_step_status';
  financialBudget: 'not_inferred_from_task_limits';
}

const nullable = (schema: AiLeafSchemaDraft): AiLeafSchemaDraft => ({ ...schema, type: [schema.type as string, 'null'] });
const hash = { ...leafText(64, 64), pattern: '^[a-f0-9]{64}$(?![\\s\\S])' };
const revision = leafInt(1, 4294967295);
export const AI_TASK_PLAN_OBSERVATION_SCHEMAS: Readonly<Record<string, AiLeafSchemaDraft>> = Object.freeze({
  ...AI_GOAL_PLAN_SCHEMAS,
  AiTaskPlanReadDraft: leafClosed({ taskId: leafId() }),
  AiTaskOriginalGoalObservationDraft: { oneOf: [leafClosed({ state: leafEnum('not_recorded', 'material_erased') }),
    leafClosed({ state: leafEnum('observed'), text: leafText(AI_TASK_PLAN_OBSERVATION_LIMITS.goalCharacters), inputRef: leafId(), inputRevision: revision, inputHash: hash,
      trust: leafEnum('original_human_goal_not_business_fact_or_authority') })] },
  AiTaskPlanRegistrationDraft: { oneOf: [leafClosed({ state: leafEnum('not_registered') }),
    leafClosed({ state: leafEnum('observed'), stepId: leafId(), sequence: revision, revision,
      status: leafEnum(...AI_STEP_STATUSES_DRAFT), effect: leafEnum('none', 'possible', 'committed'), resultId: nullable(leafId()) })] },
  AiTaskPlanStepObservationDraft: leafClosed({ position: leafInt(1, 1000), registrationRef: leafId(), toolCode: leafId(), toolVersion: leafId(),
    operation: leafEnum('readonly', 'idempotent', 'external_unknown'), registration: leafRef('AiTaskPlanRegistrationDraft') }),
  AiTaskRunPlanObservationDraft: { oneOf: [leafClosed({ state: leafEnum('not_published', 'material_erased') }),
    leafClosed({ state: leafEnum('observed'), planHash: hash, createdAt: leafTime, taskRevision: revision, limits: AI_TASK_PLAN_LIMITS_SCHEMA,
      steps: leafList(leafRef('AiTaskPlanStepObservationDraft'), AI_TASK_PLAN_OBSERVATION_LIMITS.steps), goalPlan: leafRef('AiGoalPlanDraft') },
      ['state', 'planHash', 'createdAt', 'taskRevision', 'limits', 'steps'])] },
  AiTaskPlanObservationDraft: leafClosed({ observationVersion: leafEnum(AI_TASK_PLAN_OBSERVATION_VERSION),
    contractVersion: leafEnum(AI_TASK_DRAFT_VERSION),
    task: leafClosed({ taskId: leafId(), revision, cursor: { ...leafText(20), pattern: '^(0|[1-9][0-9]*)$(?![\\s\\S])' },
      status: leafEnum(...AI_TASK_STATUSES_DRAFT), sceneCode: leafId(), sceneVersion: leafId() }),
    status: leafEnum('observed', 'limit_exceeded'), goal: leafRef('AiTaskOriginalGoalObservationDraft'), goalSpec: leafRef('AiGoalSpecDraft'),
    runs: leafList(leafClosed({ runId: leafId(), sequence: revision, revision, status: leafEnum(...AI_TASK_STATUSES_DRAFT),
      plan: leafRef('AiTaskRunPlanObservationDraft') }), AI_TASK_PLAN_OBSERVATION_LIMITS.runs),
    observedAt: leafTime, coverage: leafEnum('all_original_runs', 'not_computed'), completionCriteria: leafEnum('not_recorded', 'defined', 'requires_clarification'),
    consistency: leafEnum('revalidated_reads_not_atomic_snapshot'),
    execution: leafEnum('read_only_no_start_no_dispatch'), businessExecution: leafEnum('not_inferred_from_plan_or_step_status'),
    financialBudget: leafEnum('not_inferred_from_task_limits') }, ['observationVersion', 'contractVersion', 'task', 'status', 'goal', 'runs', 'observedAt',
      'coverage', 'completionCriteria', 'consistency', 'execution', 'businessExecution', 'financialBudget']),
});

/** Closed shape plus relational bounds; validity cannot grant current access.
 * An absent registration is not non-dispatch evidence, and a saved plan is not
 * the final GoalSpec/PlanGraph or proof that its user's objective was achieved. */
export function isAiTaskPlanRead(value: unknown): value is AiTaskPlanReadDraft {
  return validateAiLeafSchemaValue(AI_TASK_PLAN_OBSERVATION_SCHEMAS.AiTaskPlanReadDraft, value, {});
}
export function isAiTaskPlanObservation(value: unknown, taskId: string): value is AiTaskPlanObservationDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_PLAN_OBSERVATION_SCHEMAS.AiTaskPlanObservationDraft, value, AI_TASK_PLAN_OBSERVATION_SCHEMAS)) return false;
  const observation = value as AiTaskPlanObservationDraft;
  if (observation.task.taskId !== taskId || BigInt(observation.task.cursor) > 18446744073709551615n
    || new Set(observation.runs.map(run => run.runId)).size !== observation.runs.length
    || observation.goal.state === 'observed' && !observation.goal.text.trim().length) return false;
  if (observation.status === 'limit_exceeded') return observation.coverage === 'not_computed' && observation.runs.length === 0
    && observation.goalSpec === undefined && observation.completionCriteria === 'not_recorded';
  if (observation.coverage !== 'all_original_runs' || !observation.runs.length
    || observation.runs.some((run, index) => run.sequence !== index + 1)) return false;
  const root = observation.runs[0].plan;
  const rootGoal = root.state === 'observed' ? root.goalPlan?.goal : undefined;
  if (observation.goalSpec && (!rootGoal || !aiGoalSpecEquals(rootGoal, observation.goalSpec))) return false;
  const original = observation.goal;
  if (rootGoal && original.state === 'observed' && (rootGoal.source.inputRef !== original.inputRef
    || rootGoal.source.inputRevision !== original.inputRevision || rootGoal.source.inputHash !== original.inputHash
    || rootGoal.objective.kind !== 'human_goal')) return false;
  const steps = new Set<string>(); let total = 0;
  const publishedNodes = new Set<string>();
  for (const run of observation.runs) {
    const plan = run.plan;
    if (plan.state !== 'observed') continue;
    if (plan.taskRevision > observation.task.revision || plan.limits.maxStepMs > plan.limits.maxTotalMs
      || plan.steps.length > plan.limits.maxSteps || new Set(plan.steps.map(step => step.registrationRef)).size !== plan.steps.length) return false;
    if (!isAiGoalPlanBoundToRun({ taskId, runId: run.runId, limits: plan.limits, steps: plan.steps, goalPlan: plan.goalPlan })
      || plan.goalPlan && (plan.goalPlan.graph.planRevision !== run.sequence || !rootGoal)
      || rootGoal && !plan.goalPlan) return false;
    if (plan.goalPlan && run.sequence > 1) {
      const parent = observation.runs[run.sequence - 2].plan;
      if (parent.state !== 'observed' || !parent.goalPlan) return false;
      // Bind the previous execution slice to its own registrations. Missing
      // evidence freezes a node, even if a newer plan labels it replaceable.
      const ids = parent.goalPlan.graph.executionNodeIds;
      const statuses = parent.steps.flatMap(({ registration }, index) => registration.state === 'observed'
        ? [{ nodeId: ids[index], status: registration.status }] : []);
      if (!isAiPlanGraphSuccessor(parent.goalPlan, plan.goalPlan, statuses)) return false;
    }
    for (const id of plan.goalPlan?.graph.executionNodeIds ?? []) {
      if (publishedNodes.has(id)) return false;
      publishedNodes.add(id);
    }
    total += plan.steps.length;
    if (total > AI_TASK_PLAN_OBSERVATION_LIMITS.steps) return false;
    const sequences = new Set<number>();
    for (const [index, step] of plan.steps.entries()) {
      if (step.position !== index + 1) return false;
      const registered = step.registration;
      if (registered.state !== 'observed') continue;
      if (steps.has(registered.stepId) || sequences.has(registered.sequence)) return false;
      steps.add(registered.stepId); sequences.add(registered.sequence);
      if (registered.status === 'unknown' ? registered.effect !== 'possible'
        : ['pending', 'failed', 'cancelled'].includes(registered.status) ? registered.effect !== 'none'
          : registered.status === 'running' ? registered.effect === 'committed' : registered.effect === 'possible') return false;
    }
  }
  const last = observation.runs.at(-1)?.plan;
  // The original response omitted goalSpec and derived this field from the
  // last Run. Accept those exact old observations without rewriting history.
  return observation.completionCriteria === (observation.goalSpec ? observation.goalSpec.criteriaState
    : last?.state === 'observed' ? last.goalPlan?.goal.criteriaState ?? 'not_recorded' : 'not_recorded');
}

/** The artifact payload is the original plan observation, not a second plan
 * protocol or model object. Shape validation cannot grant source access. Hosts
 * pass the exact task ID and retain their current read and display fences. */
export const AI_ORIGINAL_TASK_PLAN_ARTIFACT_RENDERER = Object.freeze({
  kind: 'original-task-plan' as const,
  view: 'workflow' as const,
  schema: Object.freeze({
    parse(value: unknown, expectedTaskId?: string): AiTaskPlanObservationDraft {
      let detached: unknown;
      try { detached = structuredClone(value); }
      catch { throw Error('AI_INVALID_INPUT'); }
      const task = detached !== null && typeof detached === 'object' && 'task' in detached ? detached.task : undefined;
      const taskId = expectedTaskId ?? (task !== null && typeof task === 'object' && 'taskId' in task
        && typeof task.taskId === 'string' ? task.taskId : undefined);
      if (typeof taskId !== 'string' || !isAiTaskPlanObservation(detached, taskId)
        || new TextEncoder().encode(JSON.stringify(detached)).byteLength > AI_TASK_PLAN_OBSERVATION_LIMITS.bytes)
        throw Error('AI_INVALID_INPUT');
      return detached;
    },
  }),
});

export function aiTaskOriginalGoalSpec(observation: AiTaskPlanObservationDraft): AiGoalSpecDraft | undefined {
  const root = observation.runs[0]?.plan;
  return observation.goalSpec ?? (root?.state === 'observed' ? root.goalPlan?.goal : undefined);
}

/** Latest published graph of the same root goal. Later unpublished Runs must
 * not be treated as completed nodes or silently replaced by earlier results. */
export function aiTaskOriginalGoalPlan(observation: AiTaskPlanObservationDraft): AiGoalPlanDraft | undefined {
  for (let index = observation.runs.length - 1; index >= 0; index--) {
    const plan = observation.runs[index].plan;
    if (plan.state === 'observed' && plan.goalPlan) return plan.goalPlan;
  }
  return undefined;
}
