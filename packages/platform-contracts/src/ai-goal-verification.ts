/** Read-only verification of declared criteria against original observations.
 * This neither changes Task state nor grants a new action, approval or budget.
 * Model availability, Core receipts and financial accounting remain distinct. */
import { AI_GOAL_PLAN_LIMITS, type AiGoalPlanDraft, type AiPlanNodeDraft } from './ai-goal-plan';
import { AI_TASK_PLAN_OBSERVATION_SCHEMAS, aiTaskOriginalGoalPlan, aiTaskOriginalGoalSpec,
  isAiTaskPlanObservation, type AiTaskPlanObservationDraft } from './ai-task-plan-observation';
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafRef, leafText, leafTime, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';

export const AI_GOAL_VERIFICATION_VERSION = 'agent-goal-verification-1' as const;
export const AI_GOAL_VERIFICATION_LIMITS = Object.freeze({ criteria: AI_GOAL_PLAN_LIMITS.criteria, bytes: 1114112 });
export interface AiTaskGoalVerificationReadDraft { taskId: string }
export type AiGoalCriterionEvidenceDraft = ({
  nodeId: string; runId: string; stepId: string;
} & (
  | { kind: 'source_revalidated_result'; resultId: string; contentHash: string; observationHash: string }
  | { kind: 'original_core_receipt'; receiptHash: string; resource: { coreId: string; resourceType: string; resourceId: string } }
)) | {
  /** An exact original Core draft receipt has no fabricated Runner Step. */
  kind: 'original_input_core_receipt'; inputRef: string; inputRevision: number; inputHash: string; receiptHash: string;
  source: { kind: 'original_request' } | { kind: 'original_answer'; requestId: string; expectedRevision: number;
    submissionKey: string; receiptId: string; runId: string };
  resource: { coreId: string; resourceType: string; resourceId: string };
};
export interface AiGoalCriterionVerificationDraft {
  criterionId: string;
  state: 'verified' | 'pending' | 'stale' | 'unknown' | 'failed' | 'unavailable';
  evidence: AiGoalCriterionEvidenceDraft | null;
}
export interface AiTaskGoalVerificationDraft {
  verificationVersion: typeof AI_GOAL_VERIFICATION_VERSION;
  plans: AiTaskPlanObservationDraft;
  state: 'observed' | 'not_recorded' | 'requires_clarification' | 'plan_not_published' | 'material_erased' | 'limit_exceeded';
  criteria: AiGoalCriterionVerificationDraft[];
  satisfied: boolean;
  observedAt: string;
  coverage: 'declared_criteria_only';
  consistency: 'revalidated_reads_not_atomic_snapshot';
  financialAccounting: 'read_original_usage_separately';
  execution: 'read_only_no_start_no_dispatch_no_task_transition';
  automaticRetry: false;
}

const id = leafId(), hash = { ...leafText(64, 64), pattern: '^[a-f0-9]{64}$(?![\\s\\S])' };
const binding = { nodeId: id, runId: id, stepId: id };
const resource = leafClosed({ coreId: id, resourceType: id, resourceId: id });
const inputSource: AiLeafSchemaDraft = { oneOf: [leafClosed({ kind: leafEnum('original_request') }),
  leafClosed({ kind: leafEnum('original_answer'), requestId: id, expectedRevision: leafInt(1, 4294967294),
    submissionKey: id, receiptId: id, runId: id })] };
export const AI_GOAL_VERIFICATION_SCHEMAS: Readonly<Record<string, AiLeafSchemaDraft>> = Object.freeze({
  ...AI_TASK_PLAN_OBSERVATION_SCHEMAS,
  AiTaskGoalVerificationReadDraft: leafClosed({ taskId: id }),
  AiGoalCriterionEvidenceDraft: { oneOf: [
    leafClosed({ ...binding, kind: leafEnum('source_revalidated_result'), resultId: id, contentHash: hash, observationHash: hash }),
    leafClosed({ ...binding, kind: leafEnum('original_core_receipt'), receiptHash: hash,
      resource }),
    leafClosed({ kind: leafEnum('original_input_core_receipt'), inputRef: id, inputRevision: leafInt(1, 4294967294), inputHash: hash,
      receiptHash: hash, source: inputSource, resource }),
  ] },
  AiGoalCriterionVerificationDraft: leafClosed({ criterionId: id,
    state: leafEnum('verified', 'pending', 'stale', 'unknown', 'failed', 'unavailable'),
    evidence: { oneOf: [leafRef('AiGoalCriterionEvidenceDraft'), { type: 'null' }] } }),
  AiTaskGoalVerificationDraft: leafClosed({ verificationVersion: leafEnum(AI_GOAL_VERIFICATION_VERSION), plans: leafRef('AiTaskPlanObservationDraft'),
    state: leafEnum('observed', 'not_recorded', 'requires_clarification', 'plan_not_published', 'material_erased', 'limit_exceeded'),
    criteria: leafList(leafRef('AiGoalCriterionVerificationDraft'), AI_GOAL_VERIFICATION_LIMITS.criteria), satisfied: { type: 'boolean' }, observedAt: leafTime,
    coverage: leafEnum('declared_criteria_only'), consistency: leafEnum('revalidated_reads_not_atomic_snapshot'),
    financialAccounting: leafEnum('read_original_usage_separately'), execution: leafEnum('read_only_no_start_no_dispatch_no_task_transition'),
    automaticRetry: { type: 'boolean', const: false } }),
});

export function isAiTaskGoalVerificationRead(value: unknown): value is AiTaskGoalVerificationReadDraft {
  return validateAiLeafSchemaValue(AI_GOAL_VERIFICATION_SCHEMAS.AiTaskGoalVerificationReadDraft, value, {});
}

export function aiTaskGoalVerificationState(plans: AiTaskPlanObservationDraft): AiTaskGoalVerificationDraft['state'] {
  const last = plans.runs.at(-1)?.plan, root = plans.runs[0]?.plan, goal = aiTaskOriginalGoalSpec(plans);
  return plans.status === 'limit_exceeded' ? 'limit_exceeded' : plans.goal.state === 'material_erased' ? 'material_erased'
    : root?.state === 'material_erased' || last?.state === 'material_erased' ? 'material_erased'
      : goal ? goal.criteriaState === 'defined' ? 'observed' : 'requires_clarification'
        : last?.state === 'not_published' ? 'plan_not_published' : 'not_recorded';
}

/** A topological sort can put an older independent branch last. Only the
 * original Run sequence and its published execution slice express recency. */
export function aiGoalCriterionNodeIndex(plans: AiTaskPlanObservationDraft, graph: AiGoalPlanDraft['graph']) {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const key = (capability: AiPlanNodeDraft['capability']) => JSON.stringify([capability.coreId, capability.id, capability.version]);
  const latest = new Map<string, AiPlanNodeDraft>();
  for (const { runId, plan } of plans.runs) {
    if (plan.state !== 'observed' || !plan.goalPlan) continue;
    for (const id of plan.goalPlan.graph.executionNodeIds) {
      const node = nodes.get(id);
      if (node && node.binding.runId === runId && node.disposition !== 'superseded') latest.set(key(node.capability), node);
    }
  }
  return (capability: AiPlanNodeDraft['capability']) => latest.get(key(capability));
}

/** Bind once to a validated plan; each criterion uses the same immutable goal,
 * latest published graph and original registration index. */
function criterionVerifier(plans: AiTaskPlanObservationDraft) {
  const last = plans.runs.at(-1), goal = aiTaskOriginalGoalSpec(plans), goalPlan = aiTaskOriginalGoalPlan(plans);
  if (aiTaskGoalVerificationState(plans) !== 'observed' || !goal || !goalPlan) return () => false;
  const { graph } = goalPlan;
  const latestNode = aiGoalCriterionNodeIndex(plans, graph);
  const criteria = new Map(goal.completionCriteria.map(criterion => [criterion.id, criterion]));
  const registrations = new Map(plans.runs.flatMap(run => run.plan.state === 'observed'
    ? run.plan.steps.map(step => [`${run.runId}\0${step.registrationRef}`, step.registration] as const) : []));
  return (item: AiGoalCriterionVerificationDraft) => {
    const expected = criteria.get(item.criterionId);
    if (!expected || (item.state === 'verified') !== (item.evidence !== null)) return false;
    if (!item.evidence) return true;
    const evidence = item.evidence;
    if (evidence.kind === 'original_input_core_receipt') {
      if (expected.verificationSource !== 'original_input_operation' || expected.kind !== 'scheme_output'
        || evidence.inputRef !== goal.source.inputRef || evidence.inputRevision !== goal.source.inputRevision
        || evidence.inputHash !== goal.source.inputHash || evidence.resource.coreId !== expected.capability.coreId) return false;
      if (evidence.source.kind === 'original_request') return goal.objective.kind === 'structured_request' && last?.plan.state === 'observed';
      const source = evidence.source, sourceRun = plans.runs.find(run => run.runId === source.runId);
      return Boolean(sourceRun) && (last?.plan.state === 'observed' || last?.runId === source.runId);
    }
    if (expected.verificationSource || last?.plan.state !== 'observed' || !last.plan.goalPlan
      || last.plan.goalPlan.graph.runId !== graph.runId) return false;
    const node = latestNode(expected.capability);
    if (!node || node.id !== evidence.nodeId || node.binding.runId !== evidence.runId) return false;
    const registered = registrations.get(`${node.binding.runId}\0${node.binding.registrationRef}`);
    if (registered?.state !== 'observed' || registered.stepId !== evidence.stepId) return false;
    if (evidence.kind === 'source_revalidated_result') return expected.kind === 'scheme_output' && registered.status === 'succeeded'
      && registered.effect === 'none' && registered.resultId === evidence.resultId;
    return expected.kind === 'business_commit' && node.kind === 'core_commit' && node.effectLevel === 'commit'
      && node.approval === 'original_proposal_required' && evidence.resource.coreId === expected.capability.coreId;
  };
}

/** Validate individual source observations without accepting a partial report.
 * The private snapshot prevents a source from changing the plan being checked.
 * This is structural binding only; current source ACL and receipts remain required. */
export function createAiGoalCriterionVerificationValidator(plans: AiTaskPlanObservationDraft):
  (value: unknown, criterionId: string) => value is AiGoalCriterionVerificationDraft {
  let snapshot: AiTaskPlanObservationDraft;
  try { snapshot = structuredClone(plans); } catch { return (_value): _value is AiGoalCriterionVerificationDraft => false; }
  if (!isAiTaskPlanObservation(snapshot, snapshot?.task?.taskId)) return (_value): _value is AiGoalCriterionVerificationDraft => false;
  const matches = criterionVerifier(snapshot);
  return (value, criterionId): value is AiGoalCriterionVerificationDraft => {
    if (!validateAiLeafSchemaValue(AI_GOAL_VERIFICATION_SCHEMAS.AiGoalCriterionVerificationDraft, value, AI_GOAL_VERIFICATION_SCHEMAS)) return false;
    const item = value as AiGoalCriterionVerificationDraft;
    return item.criterionId === criterionId && matches(item);
  };
}

/** Step proofs bind the current published graph; input-operation proofs bind
 * the immutable root input and its exact answer receipt. An unpublished
 * successor never licenses an older Step result as its deliverable. */
export function isAiTaskGoalVerification(value: unknown, taskId: string): value is AiTaskGoalVerificationDraft {
  try { if (new TextEncoder().encode(JSON.stringify(value)).length > AI_GOAL_VERIFICATION_LIMITS.bytes) return false; }
  catch { return false; }
  if (!validateAiLeafSchemaValue(AI_GOAL_VERIFICATION_SCHEMAS.AiTaskGoalVerificationDraft, value, AI_GOAL_VERIFICATION_SCHEMAS)) return false;
  const report = value as AiTaskGoalVerificationDraft, plans = report.plans;
  if (!isAiTaskPlanObservation(plans, taskId)) return false;
  const goal = aiTaskOriginalGoalSpec(plans), goalPlan = aiTaskOriginalGoalPlan(plans), state = aiTaskGoalVerificationState(plans);
  if (report.state !== state || new Set(report.criteria.map(item => item.criterionId)).size !== report.criteria.length) return false;
  if (state !== 'observed' || !goal || !goalPlan) return !report.satisfied && report.criteria.length === 0;
  if (report.criteria.length !== goal.completionCriteria.length
    || report.satisfied !== (report.criteria.length > 0 && report.criteria.every(item => item.state === 'verified'))) return false;
  const matches = criterionVerifier(plans);
  return report.criteria.every((item, index) => item.criterionId === goal.completionCriteria[index].id && matches(item));
}
