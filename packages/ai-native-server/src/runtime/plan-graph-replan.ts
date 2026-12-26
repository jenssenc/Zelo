/** Two-tier GoalSpec + PlanGraph guardrail validator & partial re-plan engine (AGW-05.3).
 *
 * Responsibilities:
 * - Validates every GoalSpec + PlanGraph DAG against registered Core capabilities,
 *   rigid checkpoints (cannot be bypassed before commit), effect ceilings, and task limits.
 * - Executes versioned partial re-planning: freezes all succeeded / unknown / non-pending
 *   nodes with immutable locators & receipts, replaces only unexecuted pending subgraphs,
 *   and enforces cumulative task resource limits without ever resetting quota.
 *
 * Non-responsibilities:
 * - Does NOT dispatch models or Core actions, does NOT grant permissions or approvals,
 *   and does NOT create a second task/run/budget ledger outside the original Runner. */
import {
  aiGoalSpecEquals,
  aiPlanGraphOrder,
  AI_AUDIO_MODEL_STEP_CODE,
  AI_IMAGE_MODEL_STEP_CODE,
  AI_TEXT_MODEL_STEP_CODE,
  AI_TEXT_CAPABILITY_PROBE_STEP_CODE,
  isAiGoalPlan,
  isAiGoalPlanBoundToRun,
  isAiPlanGraphSuccessor,
  type AiGoalPlanDraft,
  type AiPlanGraphDraft,
  type AiPlanNodeDraft,
  type AiStepStatusDraft,
  type AiTaskPlanLimitsDraft,
} from '@rental-os/platform-contracts';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';

export interface RegisteredPlanCapability {
  readonly coreId: string;
  readonly id: string;
  readonly version: string;
  readonly effectLevel: 'read' | 'simulate' | 'draft' | 'commit';
  readonly tool: { readonly code: string; readonly version: string };
  readonly approvalPolicy: 'none' | 'policy_conditional' | 'mandatory_proposal';
  /** Core rigid checkpoint IDs that must precede execution of this capability. */
  readonly preconditions: readonly string[];
  /** Whether a commit/draft capability declares original reconcileRead recovery. */
  readonly hasReconcileRead: boolean;
  /** The registered tool catalogue classifies additional Gateway tools. */
  readonly modelCall?: boolean;
  /** The Core has registered this exact capability version as a review boundary. */
  readonly approvalGate?: boolean;
}

export interface RegisteredPlanCheckpoint {
  readonly coreId: string;
  readonly id: string;
  /** Capabilities that satisfy/produce this checkpoint in the DAG. */
  readonly satisfiedByCapabilityIds?: readonly string[];
}

export interface RegisteredPlanCapabilityCatalogue {
  readonly capabilities: readonly RegisteredPlanCapability[];
  readonly checkpoints: readonly RegisteredPlanCheckpoint[];
}

export interface ObservedPlanNodeStatus {
  readonly nodeId: string;
  readonly status: AiStepStatusDraft;
  /** Original observed receipt locator when status is succeeded or unknown. */
  readonly originalReceiptRef?: string | null;
}

/** Cumulative task usage observed across ALL prior runs of the same root Task,
 * aligned strictly with the original Runner's named resource units (never mixed with financial money).
 * Partial re-planning NEVER resets these counters. */
export interface TaskCumulativeResourceSnapshot {
  readonly rootTaskId: string;
  readonly completedSteps: number;
  readonly usedCalls: number;
  readonly elapsedMs: number;
  readonly outputBytes: number;
  readonly unresolvedUnknownCount: number;
}

export type PlanGraphGuardrailErrorCode =
  | 'INVALID_GOAL_PLAN_SCHEMA'
  | 'PLAN_GRAPH_CYCLE_OR_INVALID_DAG'
  | 'UNREGISTERED_CAPABILITY'
  | 'CAPABILITY_TOOL_OR_EFFECT_MISMATCH'
  | 'MISSING_RECONCILE_READ_DECLARATION'
  | 'MANDATORY_APPROVAL_BYPASSED'
  | 'CORE_RIGID_CHECKPOINT_BYPASSED'
  | 'CUMULATIVE_BUDGET_EXCEEDED'
  | 'PARTIAL_REPLAN_FROZEN_NODE_TAMPERED'
  | 'PARTIAL_REPLAN_GOAL_MUTATED'
  | 'PARTIAL_REPLAN_REVISION_CONFLICT'
  | 'PARTIAL_REPLAN_DEPENDENCY_UNVERIFIED'
  | 'RUN_BINDING_MISMATCH';

export interface PlanGraphGuardrailIssue {
  readonly code: PlanGraphGuardrailErrorCode;
  readonly nodeId?: string;
  readonly detail: string;
}

export interface CompiledRunnerStepSlice {
  readonly nodeId: string;
  readonly registrationRef: string;
  readonly toolCode: string;
  readonly toolVersion: string;
  readonly operation: AiPlanNodeDraft['operation'];
  readonly effectLevel: AiPlanNodeDraft['effectLevel'];
  readonly requiresOriginalApproval: boolean;
  readonly checkpoints: readonly string[];
}

export type PlanGraphValidationResult =
  | {
      readonly ok: true;
      readonly planHash: string;
      readonly topologicalOrder: readonly string[];
      readonly compiledExecutionSlice: readonly CompiledRunnerStepSlice[];
      readonly remainingLimits: {
        readonly steps: number;
        readonly calls: number;
        readonly totalMs: number;
        readonly outputBytes: number;
      };
    }
  | {
      readonly ok: false;
      readonly issues: readonly PlanGraphGuardrailIssue[];
    };

export interface PartialReplanInput {
  readonly previous: AiGoalPlanDraft;
  readonly proposed: AiGoalPlanDraft;
  readonly observedStatuses: readonly ObservedPlanNodeStatus[];
  readonly cumulativeUsage: TaskCumulativeResourceSnapshot;
  readonly catalogue: RegisteredPlanCapabilityCatalogue;
  /** Optional explicit checkpoint IDs already attested by verified prior receipts. */
  readonly attestedCheckpoints?: ReadonlySet<string>;
  /** Only original unchanged gates revalidated for the proposed action by the host. */
  readonly revalidatedApprovalGates?: ReadonlySet<string>;
}

export type PartialReplanResult =
  | {
      readonly ok: true;
      readonly planRevision: number;
      readonly planHash: string;
      readonly frozenNodeIds: readonly string[];
      readonly supersededNodeIds: readonly string[];
      readonly newlyPlannedNodeIds: readonly string[];
      readonly compiledExecutionSlice: readonly CompiledRunnerStepSlice[];
      readonly remainingLimits: {
        readonly steps: number;
        readonly calls: number;
        readonly totalMs: number;
        readonly outputBytes: number;
      };
    }
  | {
      readonly ok: false;
      readonly issues: readonly PlanGraphGuardrailIssue[];
    };

function capabilityKey(coreId: string, id: string, version: string): string {
  return JSON.stringify([coreId, id, version]);
}

const gatewayTools = new Set<string>([AI_TEXT_MODEL_STEP_CODE, AI_IMAGE_MODEL_STEP_CODE,
  AI_AUDIO_MODEL_STEP_CODE, AI_TEXT_CAPABILITY_PROBE_STEP_CODE]);

function collectAncestors(graph: AiPlanGraphDraft): Map<string, Set<string>> {
  const byId = new Map(graph.nodes.map(node => [node.id, node]));
  const memo = new Map<string, Set<string>>();
  const visit = (id: string, stack = new Set<string>()): Set<string> => {
    const cached = memo.get(id);
    if (cached) return cached;
    const ancestors = new Set<string>();
    const node = byId.get(id);
    if (!node || stack.has(id)) return ancestors;
    stack.add(id);
    for (const dep of node.dependsOn) {
      ancestors.add(dep);
      for (const grand of visit(dep, stack)) ancestors.add(grand);
    }
    stack.delete(id);
    memo.set(id, ancestors);
    return ancestors;
  };
  for (const node of graph.nodes) visit(node.id);
  return memo;
}

function computeRemainingLimits(
  limits: AiTaskPlanLimitsDraft,
  usage: TaskCumulativeResourceSnapshot,
  plannedCount: number,
  plannedCalls: number,
  issues: PlanGraphGuardrailIssue[],
) {
  const remainingSteps = limits.maxSteps - usage.completedSteps - plannedCount;
  const remainingCalls = limits.maxCalls - usage.usedCalls;
  const remainingMs = limits.maxTotalMs - usage.elapsedMs;
  const remainingOutputBytes = limits.maxOutputBytes - usage.outputBytes;

  if (
    [usage.completedSteps, usage.usedCalls, usage.elapsedMs, usage.outputBytes, usage.unresolvedUnknownCount]
      .some(value => !Number.isSafeInteger(value) || value < 0) ||
    remainingSteps < 0 ||
    remainingCalls < plannedCalls ||
    remainingMs <= 0 ||
    remainingOutputBytes <= 0
  ) {
    issues.push({
      code: 'CUMULATIVE_BUDGET_EXCEEDED',
      detail: '累计任务资源账已达上限或重规划节点超出剩余步数/调用/时长/输出上限，禁止重置额度继续执行',
    });
  }

  return {
    steps: Math.max(0, remainingSteps),
    calls: Math.max(0, remainingCalls - plannedCalls),
    totalMs: Math.max(0, remainingMs),
    outputBytes: Math.max(0, remainingOutputBytes),
  };
}

/** Validates a GoalSpec + PlanGraph against structural invariants, Core rigid checkpoints,
 * registered capability/tool bindings, approval gates, and cumulative task limits. */
export function validatePlanGraphGuardrails(input: {
  readonly plan: AiGoalPlanDraft;
  readonly catalogue: RegisteredPlanCapabilityCatalogue;
  readonly cumulativeUsage: TaskCumulativeResourceSnapshot;
  readonly attestedCheckpoints?: ReadonlySet<string>;
  readonly revalidatedApprovalGates?: ReadonlySet<string>;
}): PlanGraphValidationResult {
  const { plan, catalogue, cumulativeUsage, attestedCheckpoints } = input;
  const issues: PlanGraphGuardrailIssue[] = [];

  if (!isAiGoalPlan(plan)) {
    return {
      ok: false,
      issues: [{ code: 'INVALID_GOAL_PLAN_SCHEMA', detail: 'GoalSpec 或 PlanGraph 未通过封闭结构校验' }],
    };
  }
  if (cumulativeUsage.rootTaskId !== plan.goal.rootTaskId) {
    return {
      ok: false,
      issues: [{ code: 'CUMULATIVE_BUDGET_EXCEEDED', detail: '累计资源账与当前根 Task 不一致' }],
    };
  }

  const order = aiPlanGraphOrder(plan.graph);
  if (!order) {
    return {
      ok: false,
      issues: [{ code: 'PLAN_GRAPH_CYCLE_OR_INVALID_DAG', detail: 'PlanGraph 存在循环依赖或未登记前置节点' }],
    };
  }

  const capIndex = new Map<string, RegisteredPlanCapability>();
  for (const cap of catalogue.capabilities) {
    const key = capabilityKey(cap.coreId, cap.id, cap.version);
    if (capIndex.has(key)) return { ok: false, issues: [{ code: 'UNREGISTERED_CAPABILITY', detail: '能力登记存在重复版本' }] };
    capIndex.set(key, cap);
  }
  const checkpoints = new Map<string, RegisteredPlanCheckpoint>();
  const checkpointNames = new Map<string, number>();
  for (const checkpoint of catalogue.checkpoints) {
    const key = JSON.stringify([checkpoint.coreId, checkpoint.id]);
    if (checkpoints.has(key)) return { ok: false, issues: [{ code: 'CORE_RIGID_CHECKPOINT_BYPASSED', detail: '同一 Core 检查点登记重复' }] };
    checkpoints.set(key, checkpoint);
    checkpointNames.set(checkpoint.id, (checkpointNames.get(checkpoint.id) ?? 0) + 1);
  }
  const nodeById = new Map(plan.graph.nodes.map(node => [node.id, node]));
  const ancestorsByNode = collectAncestors(plan.graph);
  let plannedCalls = 0;

  for (const node of plan.graph.nodes) {
    if (node.disposition === 'superseded') continue;
    const cap = capIndex.get(capabilityKey(node.capability.coreId, node.capability.id, node.capability.version));
    if (!cap) {
      issues.push({
        code: 'UNREGISTERED_CAPABILITY',
        nodeId: node.id,
        detail: `节点引用了未登记能力 ${node.capability.coreId}:${node.capability.id}@${node.capability.version}`,
      });
      continue;
    }

    if (node.disposition === 'planned' && (cap.modelCall || gatewayTools.has(cap.tool.code))) plannedCalls++;
    if (
      cap.effectLevel !== node.effectLevel ||
      cap.tool.code !== node.tool.code ||
      cap.tool.version !== node.tool.version
    ) {
      issues.push({
        code: 'CAPABILITY_TOOL_OR_EFFECT_MISMATCH',
        nodeId: node.id,
        detail: `节点工具或影响级别与 Core 正式登记不一致（${node.tool.code}@${node.tool.version}）`,
      });
    }

    if ((cap.effectLevel === 'draft' || cap.effectLevel === 'commit') && !cap.hasReconcileRead) {
      issues.push({
        code: 'MISSING_RECONCILE_READ_DECLARATION',
        nodeId: node.id,
        detail: '持久化写入能力必须声明原结果读取恢复能力（reconcileRead）',
      });
    }

    const ancestors = ancestorsByNode.get(node.id) ?? new Set<string>();
    // A saved gate explains its original execution. A fresh action can use it
    // only after the host has matched the original approval to this action.
    const ancestorNodes = [...ancestors].map(id => nodeById.get(id)!).filter(ancestor =>
      ancestor.kind !== 'approval_gate' || node.disposition === 'retained' || ancestor.disposition === 'planned'
      || input.revalidatedApprovalGates?.has(JSON.stringify([ancestor.id, node.id])));

    // A node label alone cannot designate a registered review boundary.
    if (node.kind === 'approval_gate' && cap.approvalGate !== true) {
      issues.push({ code: 'MANDATORY_APPROVAL_BYPASSED', nodeId: node.id, detail: '该能力版本未登记为审批关口' });
    }
    if (cap.approvalPolicy === 'mandatory_proposal' || node.kind === 'core_commit' || node.effectLevel === 'commit') {
      if (node.approval !== 'original_proposal_required') {
        issues.push({
          code: 'MANDATORY_APPROVAL_BYPASSED',
          nodeId: node.id,
          detail: '强制审批或 Core 提交动作禁止绕过 original_proposal_required 门禁',
        });
      }
      const hasApprovalAncestor = ancestorNodes.some(ancestor => ancestor.kind === 'approval_gate'
        && ancestor.capability.coreId === cap.coreId);
      if (node.kind === 'core_commit' && !hasApprovalAncestor) {
        issues.push({
          code: 'MANDATORY_APPROVAL_BYPASSED',
          nodeId: node.id,
          detail: 'core_commit 节点必须依赖前置 approval_gate 节点，禁止直接派发写入',
        });
      }
    }

    // Rigid Core checkpoints: every declared precondition checkpoint must be listed on the node
    // AND satisfied either by an attested prior checkpoint or by an active non-superseded ancestor node.
    for (const requiredCheckpoint of cap.preconditions) {
      const cpKey = JSON.stringify([cap.coreId, requiredCheckpoint]);
      const cpMeta = checkpoints.get(cpKey);
      if (!cpMeta || !node.checkpoints.includes(requiredCheckpoint)) {
        issues.push({
          code: 'CORE_RIGID_CHECKPOINT_BYPASSED',
          nodeId: node.id,
          detail: `节点缺少 Core 刚性前置检查点声明：${requiredCheckpoint}`,
        });
        continue;
      }
      // A model can name a checkpoint on any node. Only the registered Core
      // producer or a trusted attestation for this Core can satisfy it.
      const attested = attestedCheckpoints?.has(cpKey) || (checkpointNames.get(requiredCheckpoint) === 1
        && attestedCheckpoints?.has(requiredCheckpoint));
      const produced = ancestorNodes.some(ancestor => ancestor.capability.coreId === cap.coreId
        && cpMeta.satisfiedByCapabilityIds?.includes(ancestor.capability.id));
      if (!attested && !produced) {
        issues.push({
          code: 'CORE_RIGID_CHECKPOINT_BYPASSED',
          nodeId: node.id,
          detail: `Core 刚性检查点 ${requiredCheckpoint} 未在前置 DAG 路径或已核实收据中满足`,
        });
      }
    }
  }

  const positionById = new Map(order.map((id, idx) => [id, idx]));
  const compiledExecutionSlice: CompiledRunnerStepSlice[] = [...plan.graph.executionNodeIds]
    .sort((a, b) => (positionById.get(a) ?? 0) - (positionById.get(b) ?? 0))
    .map(nodeId => {
      const node = nodeById.get(nodeId)!;
      return {
        nodeId: node.id,
        registrationRef: node.binding.registrationRef,
        toolCode: node.tool.code,
        toolVersion: node.tool.version,
        operation: node.operation,
        effectLevel: node.effectLevel,
        requiresOriginalApproval: node.approval === 'original_proposal_required',
        checkpoints: [...node.checkpoints],
      };
    });

  // Verify compiled Runner binding using the canonical contract invariant
  const runBound = isAiGoalPlanBoundToRun({
    taskId: plan.goal.rootTaskId,
    runId: plan.graph.runId,
    limits: plan.goal.budgetCeiling.limits,
    steps: compiledExecutionSlice.map(step => ({
      registrationRef: step.registrationRef,
      toolCode: step.toolCode,
      toolVersion: step.toolVersion,
      operation: step.operation,
    })),
    goalPlan: plan,
  });
  if (!runBound) {
    issues.push({
      code: 'RUN_BINDING_MISMATCH',
      detail: 'PlanGraph 执行切片与 Runner 顺序/注册引用/幂等操作约束不一致',
    });
  }

  const remainingLimits = computeRemainingLimits(
    plan.goal.budgetCeiling.limits,
    cumulativeUsage,
    compiledExecutionSlice.length,
    plannedCalls,
    issues,
  );

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  return {
    ok: true,
    planHash: requestFingerprint(plan),
    topologicalOrder: order,
    compiledExecutionSlice,
    remainingLimits,
  };
}

/** Performs versioned Partial Re-plan (AGW-05.3):
 * - Rejects any mutation to GoalSpec (scope, objective binding, budget ceiling, autonomy boundary).
 * - Freezes ALL non-pending nodes (succeeded / unknown / running / failed / cancelled) so no
 *   completed or uncertain operation is ever dropped, edited, or re-dispatched under a new key.
 * - Replaces ONLY unexecuted pending subgraph nodes, compiles the new serial Runner slice,
 *   and checks cumulative resource usage across the entire root Task without resetting quota. */
export function preparePartialReplan(input: PartialReplanInput): PartialReplanResult {
  const { previous, proposed, observedStatuses, cumulativeUsage, catalogue, attestedCheckpoints } = input;
  const issues: PlanGraphGuardrailIssue[] = [];

  if (!isAiGoalPlan(previous) || !isAiGoalPlan(proposed)) {
    return {
      ok: false,
      issues: [{ code: 'INVALID_GOAL_PLAN_SCHEMA', detail: '旧计划或新重规划草稿未通过封闭结构校验' }],
    };
  }

  if (!aiGoalSpecEquals(previous.goal, proposed.goal)) {
    issues.push({
      code: 'PARTIAL_REPLAN_GOAL_MUTATED',
      detail: '局部重规划禁止修改原 GoalSpec 的范围、预算上限或自动边界',
    });
  }

  if (
    proposed.graph.planRevision !== previous.graph.planRevision + 1 ||
    proposed.graph.parentPlanRevision !== previous.graph.planRevision ||
    proposed.graph.parentRunId !== previous.graph.runId
  ) {
    issues.push({
      code: 'PARTIAL_REPLAN_REVISION_CONFLICT',
      detail: `重规划版本或父 Run 定位不连续（期望 planRevision=${previous.graph.planRevision + 1}）`,
    });
  }

  // Canonical successor invariant: freezes every non-pending node including unknown/succeeded
  const canonicalOk = isAiPlanGraphSuccessor(
    previous,
    proposed,
    observedStatuses.map(obs => ({ nodeId: obs.nodeId, status: obs.status })),
  );
  if (!canonicalOk) {
    issues.push({
      code: 'PARTIAL_REPLAN_FROZEN_NODE_TAMPERED',
      detail: '局部重规划试图篡改、删除或重排已执行/unknown 冻结节点，已被拒绝',
    });
  }

  if (issues.length) return { ok: false, issues };
  // Retaining an old locator does not satisfy a new dependency. Independent
  // branches can still advance while a separate original result is unknown.
  const observations = new Map(observedStatuses.map(item => [item.nodeId, item]));
  const retained = new Set(proposed.graph.nodes.filter(node => node.disposition === 'retained').map(node => node.id));
  const ancestors = collectAncestors(proposed.graph);
  const outstanding = observedStatuses.filter(item => item.status === 'unknown');
  const succeeded = observedStatuses.filter(item => item.status === 'succeeded');
  if (outstanding.length > cumulativeUsage.unresolvedUnknownCount || succeeded.length > cumulativeUsage.completedSteps) {
    issues.push({ code: 'CUMULATIVE_BUDGET_EXCEEDED', detail: '原任务资源快照遗漏了已完成步骤或待核结果' });
  }
  const priorRegistrations = new Set(previous.graph.nodes.map(node => node.binding.registrationRef));
  for (const node of proposed.graph.nodes) {
    if (node.disposition !== 'planned') continue;
    if (priorRegistrations.has(node.binding.registrationRef)) {
      issues.push({ code: 'RUN_BINDING_MISMATCH', nodeId: node.id, detail: '新步骤不能复用原任务已登记的动作定位' });
    }
    for (const id of ancestors.get(node.id) ?? []) {
      if (!retained.has(id)) continue;
      const original = observations.get(id);
      if (original?.status !== 'succeeded' || typeof original.originalReceiptRef !== 'string' || !original.originalReceiptRef.trim()) {
        issues.push({ code: 'PARTIAL_REPLAN_DEPENDENCY_UNVERIFIED', nodeId: node.id, detail: '前置步骤仍缺少已核实的原成果' });
        break;
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const guardrails = validatePlanGraphGuardrails({
    plan: proposed,
    catalogue,
    cumulativeUsage,
    attestedCheckpoints,
    revalidatedApprovalGates: input.revalidatedApprovalGates,
  });
  if (!guardrails.ok) {
    return { ok: false, issues: guardrails.issues };
  }

  const frozenNodeIds: string[] = [];
  const supersededNodeIds: string[] = [];
  const newlyPlannedNodeIds: string[] = [];

  for (const node of proposed.graph.nodes) {
    if (node.disposition === 'retained') {
      frozenNodeIds.push(node.id);
    } else if (node.disposition === 'superseded') {
      supersededNodeIds.push(node.id);
    } else if (node.disposition === 'planned') {
      newlyPlannedNodeIds.push(node.id);
    }
  }

  return {
    ok: true,
    planRevision: proposed.graph.planRevision,
    planHash: guardrails.planHash,
    frozenNodeIds,
    supersededNodeIds,
    newlyPlannedNodeIds,
    compiledExecutionSlice: guardrails.compiledExecutionSlice,
    remainingLimits: guardrails.remainingLimits,
  };
}
