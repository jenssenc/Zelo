/** GoalSpec and versioned bounded PlanGraph stored with the original Run plan.
 * These describe intent and dependencies, not a second execution ledger.
 * Current Core authority, original approvals, receipts and budgets remain mandatory. */
import { AI_TASK_PLAN_LIMITS_SCHEMA, type AiTaskPlanLimitsDraft } from './ai-task-plan-limits';
import { AI_STEP_STATUSES_DRAFT, type AiStepStatusDraft } from './ai-task';
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafRef, leafText, leafTime, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';

export const AI_GOAL_SPEC_VERSION = 'agent-goal-spec-1' as const;
export const AI_PLAN_GRAPH_VERSION = 'agent-plan-graph-1' as const;
export const AI_GOAL_PLAN_LIMITS = Object.freeze({ nodes: 1000, criteria: 32, cores: 32, objects: 128, bytes: 524288 });
export const AI_PLAN_NODE_KINDS = ['fact_read', 'clarify', 'analysis', 'draft_prepare', 'approval_gate', 'core_commit', 'external_wait', 'verify'] as const;
export interface AiGoalCapabilityReference { coreId: string; id: string; version: string }
export interface AiGoalSpecDraft {
  contractVersion: typeof AI_GOAL_SPEC_VERSION; rootTaskId: string;
  /** The exact objective lives in the original input body. Persist its binding,
   * not another prompt copy that cannot be erased without changing planHash. */
  objective: { source: 'original_task_input'; kind: 'human_goal' | 'structured_request' };
  source: { inputRef: string; inputRevision: number; inputHash: string };
  frozenScope: { tenantId: string; workspaceId: string | null; coreIds: string[];
    /** Explicit locators only, never evidence or permission inferred from text. */
    objects: Array<{ coreId: string; resourceType: string; resourceId: string }> };
  budgetCeiling: { resourceOriginRunId: string; limits: AiTaskPlanLimitsDraft; financial: 'original_gateway_single_ledger' };
  deadline: string | null;
  autonomyBoundary: { automaticEffectCeiling: 'read' | 'simulate' | 'draft' | 'commit'; commitApproval: 'original_proposal_required' };
  criteriaState: 'defined' | 'requires_clarification';
  completionCriteria: Array<{ id: string; title: string; kind: 'scheme_output' | 'business_commit' | 'external_terminal';
    capability: AiGoalCapabilityReference; evidencePolicy: string;
    /** Some Core draft operations use the original input/answer receipt rather
     * than a Runner Step. Omission preserves the registered-Step contract. */
    verificationSource?: 'original_input_operation' }>;
}
export interface AiPlanNodeDraft {
  id: string; kind: typeof AI_PLAN_NODE_KINDS[number]; title: string; dependsOn: string[];
  capability: AiGoalCapabilityReference; checkpoints: string[];
  effectLevel: 'read' | 'simulate' | 'draft' | 'commit';
  tool: { code: string; version: string };
  operation: 'readonly' | 'idempotent' | 'external_unknown';
  approval: 'none' | 'original_proposal_required';
  binding: { runId: string; registrationRef: string };
  /** Plan annotations only. Runtime status is always read from original Step. */
  disposition: 'planned' | 'retained' | 'superseded';
}
export interface AiPlanGraphDraft {
  contractVersion: typeof AI_PLAN_GRAPH_VERSION; rootTaskId: string; runId: string;
  planRevision: number; parentPlanRevision: number | null; parentRunId: string | null;
  reason: { code: 'initial' | 'human_input' | 'model_revision' | 'business_stage' | 'source_changed' | 'execution_failed'; text: string };
  nodes: AiPlanNodeDraft[];
  /** Exact nodes compiled into this original Run. Never a model-owned dispatch queue. */
  executionNodeIds: string[];
}
export interface AiGoalPlanDraft { goal: AiGoalSpecDraft; graph: AiPlanGraphDraft }
export interface AiGoalPlanRunShape {
  taskId: string; runId: string; limits: AiTaskPlanLimitsDraft;
  steps: readonly { registrationRef: string; toolCode: string; toolVersion: string; operation: 'readonly' | 'idempotent' | 'external_unknown' }[];
  goalPlan?: AiGoalPlanDraft;
}
const nullable = (schema: AiLeafSchemaDraft): AiLeafSchemaDraft => ({ ...schema, type: [schema.type as string, 'null'] });
const identifier = leafId(), revision = leafInt(1, 4294967294);
const unique = (schema: AiLeafSchemaDraft, limit: number): AiLeafSchemaDraft => ({ ...leafList(schema, limit), uniqueItems: true });
const coreId = { ...leafText(64), pattern: '^[a-z](?:[a-z0-9]|-(?=[a-z0-9])){0,63}$(?![\\s\\S])' };
const capability = leafClosed({ coreId, id: identifier, version: leafText(64) });
export const AI_GOAL_PLAN_SCHEMAS: Readonly<Record<string, AiLeafSchemaDraft>> = Object.freeze({
  AiGoalSpecDraft: leafClosed({ contractVersion: leafEnum(AI_GOAL_SPEC_VERSION), rootTaskId: identifier,
    objective: leafClosed({ source: leafEnum('original_task_input'), kind: leafEnum('human_goal', 'structured_request') }),
    source: leafClosed({ inputRef: identifier, inputRevision: revision,
      inputHash: { ...leafText(64, 64), pattern: '^[a-f0-9]{64}$(?![\\s\\S])' } }),
    frozenScope: leafClosed({ tenantId: identifier, workspaceId: nullable(identifier), coreIds: { ...unique(coreId, AI_GOAL_PLAN_LIMITS.cores), minItems: 1 },
      objects: unique(leafClosed({ coreId, resourceType: identifier, resourceId: identifier }), AI_GOAL_PLAN_LIMITS.objects) }),
    budgetCeiling: leafClosed({ resourceOriginRunId: identifier, limits: AI_TASK_PLAN_LIMITS_SCHEMA, financial: leafEnum('original_gateway_single_ledger') }),
    deadline: nullable(leafTime), autonomyBoundary: leafClosed({ automaticEffectCeiling: leafEnum('read', 'simulate', 'draft', 'commit'),
      commitApproval: leafEnum('original_proposal_required') }), criteriaState: leafEnum('defined', 'requires_clarification'),
    completionCriteria: leafList(leafClosed({ id: identifier, title: leafText(512), kind: leafEnum('scheme_output', 'business_commit', 'external_terminal'),
      capability, evidencePolicy: identifier, verificationSource: leafEnum('original_input_operation') },
      ['id', 'title', 'kind', 'capability', 'evidencePolicy']), AI_GOAL_PLAN_LIMITS.criteria) }),
  AiPlanNodeDraft: leafClosed({ id: identifier, kind: leafEnum(...AI_PLAN_NODE_KINDS), title: leafText(512),
    dependsOn: unique(identifier, AI_GOAL_PLAN_LIMITS.nodes), capability, checkpoints: unique(identifier, 64),
    effectLevel: leafEnum('read', 'simulate', 'draft', 'commit'),
    tool: leafClosed({ code: identifier, version: identifier }), operation: leafEnum('readonly', 'idempotent', 'external_unknown'),
    approval: leafEnum('none', 'original_proposal_required'), binding: leafClosed({ runId: identifier, registrationRef: identifier }),
    disposition: leafEnum('planned', 'retained', 'superseded') }),
  AiPlanGraphDraft: leafClosed({ contractVersion: leafEnum(AI_PLAN_GRAPH_VERSION), rootTaskId: identifier, runId: identifier, planRevision: revision,
    parentPlanRevision: nullable(revision), parentRunId: nullable(identifier), reason: leafClosed({
      code: leafEnum('initial', 'human_input', 'model_revision', 'business_stage', 'source_changed', 'execution_failed'), text: leafText(512) }),
    nodes: leafList(leafRef('AiPlanNodeDraft'), AI_GOAL_PLAN_LIMITS.nodes), executionNodeIds: unique(identifier, AI_GOAL_PLAN_LIMITS.nodes) }),
  AiGoalPlanDraft: leafClosed({ goal: leafRef('AiGoalSpecDraft'), graph: leafRef('AiPlanGraphDraft') }),
});

const same = (left: unknown, right: unknown): boolean => {
  if (left === right) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
  if (Array.isArray(left) || Array.isArray(right)) return Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => same(value, right[index]));
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
};
/** Equality of a frozen goal description, never a grant to read or execute. */
export const aiGoalSpecEquals = (left: AiGoalSpecDraft, right: AiGoalSpecDraft): boolean => same(left, right);

/** Kahn traversal is bounded and deterministic; it cannot invoke tool code. */
export function aiPlanGraphOrder(graph: AiPlanGraphDraft): string[] | null {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  if (nodes.size !== graph.nodes.length) return null;
  const outgoing = new Map<string, string[]>(), incoming = new Map<string, number>();
  for (const node of graph.nodes) {
    if (node.dependsOn.includes(node.id) || node.dependsOn.some(id => !nodes.has(id)) || new Set(node.dependsOn).size !== node.dependsOn.length) return null;
    incoming.set(node.id, node.dependsOn.length);
    for (const id of node.dependsOn) { const edges = outgoing.get(id) ?? []; edges.push(node.id); outgoing.set(id, edges); }
  }
  const ready = graph.nodes.filter(node => incoming.get(node.id) === 0).map(node => node.id), ordered: string[] = [];
  for (let index = 0; index < ready.length; index++) {
    const id = ready[index]; ordered.push(id);
    for (const next of outgoing.get(id) ?? []) { const left = incoming.get(next)! - 1; incoming.set(next, left); if (left === 0) ready.push(next); }
  }
  return ordered.length === graph.nodes.length ? ordered : null;
}

export function isAiGoalPlan(value: unknown): value is AiGoalPlanDraft {
  try { if (new TextEncoder().encode(JSON.stringify(value)).length > AI_GOAL_PLAN_LIMITS.bytes) return false; }
  catch { return false; }
  if (!validateAiLeafSchemaValue(AI_GOAL_PLAN_SCHEMAS.AiGoalPlanDraft, value, AI_GOAL_PLAN_SCHEMAS)) return false;
  const { goal, graph } = value as AiGoalPlanDraft;
  if (goal.rootTaskId !== graph.rootTaskId || goal.budgetCeiling.limits.maxStepMs > goal.budgetCeiling.limits.maxTotalMs
    || graph.nodes.filter(node => node.disposition !== 'superseded').length > goal.budgetCeiling.limits.maxSteps || !aiPlanGraphOrder(graph)
    || new Set(goal.completionCriteria.map(item => item.id)).size !== goal.completionCriteria.length
    || goal.criteriaState === 'defined' && !goal.completionCriteria.length
    || goal.criteriaState === 'requires_clarification' && goal.completionCriteria.length
    || goal.frozenScope.objects.some(object => !goal.frozenScope.coreIds.includes(object.coreId))
    || goal.completionCriteria.some(item => !item.title.trim() || !goal.frozenScope.coreIds.includes(item.capability.coreId)
      || item.verificationSource === 'original_input_operation' && item.kind !== 'scheme_output')) return false;
  if (graph.planRevision === 1 ? graph.parentPlanRevision !== null || graph.parentRunId !== null || graph.reason.code !== 'initial'
      || goal.budgetCeiling.resourceOriginRunId !== graph.runId
    : graph.parentPlanRevision !== graph.planRevision - 1 || !graph.parentRunId || graph.parentRunId === graph.runId || graph.reason.code === 'initial') return false;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const effects = ['read', 'simulate', 'draft', 'commit'];
  // Step action IDs are derived from the root task and registration, not the
  // Run. Two live nodes cannot own the same action even across revisions.
  const active = graph.nodes.filter(node => node.disposition !== 'superseded');
  if (new Set(active.map(node => node.binding.registrationRef)).size !== active.length) return false;
  if (graph.nodes.some(node => !node.title.trim() || !goal.frozenScope.coreIds.includes(node.capability.coreId)
    || graph.planRevision === 1 && node.disposition !== 'planned'
    || node.disposition !== 'superseded' && node.dependsOn.some(id => nodes.get(id)?.disposition === 'superseded')
    || node.disposition === 'retained' && node.dependsOn.some(id => nodes.get(id)?.disposition !== 'retained')
    || node.disposition === 'planned' && node.binding.runId !== graph.runId
    || node.disposition === 'retained' && node.binding.runId === graph.runId
    || (node.kind === 'core_commit') !== (node.effectLevel === 'commit')
    || node.kind === 'core_commit' && (node.operation !== 'idempotent' || node.approval !== 'original_proposal_required')
    || node.kind === 'draft_prepare' && node.effectLevel !== 'draft'
    || effects.indexOf(node.effectLevel) > effects.indexOf(goal.autonomyBoundary.automaticEffectCeiling)
      && node.approval !== 'original_proposal_required')) return false;
  return graph.executionNodeIds.every(id => nodes.get(id)?.disposition === 'planned')
    && graph.nodes.filter(node => node.disposition === 'planned').length === graph.executionNodeIds.length;
}

/** Structural binding to the existing serial Runner. Core approval/checkpoint
 * proof is a separate server authority; a valid DAG cannot grant execution. */
export function isAiGoalPlanBoundToRun(plan: AiGoalPlanRunShape): boolean {
  if (!plan.goalPlan) return true;
  if (!isAiGoalPlan(plan.goalPlan)) return false;
  const { goal, graph } = plan.goalPlan;
  if (goal.rootTaskId !== plan.taskId || graph.runId !== plan.runId || graph.executionNodeIds.length !== plan.steps.length
    || Object.entries(goal.budgetCeiling.limits).some(([name, limit]) => plan.limits[name as keyof AiTaskPlanLimitsDraft] > limit)) return false;
  const nodes = new Map(graph.nodes.map(node => [node.id, node]));
  const positions = new Map(aiPlanGraphOrder(graph)!.map((id, index) => [id, index]));
  let previous = -1;
  return plan.steps.every((step, index) => {
    const node = nodes.get(graph.executionNodeIds[index])!;
    const position = positions.get(node.id)!;
    if (position <= previous) return false;
    previous = position;
    return node.binding.runId === plan.runId && node.binding.registrationRef === step.registrationRef
      && node.tool.code === step.toolCode && node.tool.version === step.toolVersion && node.operation === step.operation
      && (node.kind !== 'core_commit' || step.operation === 'idempotent');
  });
}

/** Caller-owned original Step observations only. The current transaction must
 * prove these locators and reauthorize before it publishes any successor.
 * Non-pending nodes are frozen even when failed/cancelled, not silently replayed. */
export function isAiPlanGraphSuccessor(previous: AiGoalPlanDraft, next: AiGoalPlanDraft,
  observations: readonly { nodeId: string; status: AiStepStatusDraft }[]): boolean {
  if (!isAiGoalPlan(previous) || !isAiGoalPlan(next) || !same(previous.goal, next.goal)
    || next.graph.parentRunId !== previous.graph.runId || next.graph.parentPlanRevision !== previous.graph.planRevision
    || new Set(observations.map(item => item.nodeId)).size !== observations.length) return false;
  const before = new Map(previous.graph.nodes.map(node => [node.id, node])), after = new Map(next.graph.nodes.map(node => [node.id, node]));
  const states = new Map(observations.map(item => [item.nodeId, item.status]));
  if (observations.some(item => !before.has(item.nodeId) || !AI_STEP_STATUSES_DRAFT.includes(item.status))) return false;
  for (const node of previous.graph.nodes) {
    const successor = after.get(node.id), status = states.get(node.id);
    if (node.disposition === 'superseded') { if (!same(node, successor)) return false; continue; }
    // Unknown original state also freezes the locator. Absence is never proof
    // that removing/replacing a potentially issued action is safe.
    if (node.disposition === 'retained' || status !== 'pending') {
      if (!successor || successor.disposition !== 'retained' || !same({ ...node, disposition: 'retained' }, successor)) return false;
    } else if (successor && (successor.disposition !== 'superseded' && successor.disposition !== 'retained'
      || !same({ ...node, disposition: successor.disposition }, successor))) return false;
  }
  return next.graph.nodes.every(node => before.has(node.id) || node.disposition === 'planned' && node.binding.runId === next.graph.runId);
}
