/** Goal/graph metadata for an exact standard Core conversation's original plan.
 * It is saved in AiTaskRunPlan, never a second Task or execution ledger.
 * Only current Core policy and original input/Step evidence may bind a node. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { AI_GOAL_SPEC_VERSION, AI_PLAN_GRAPH_VERSION, AI_GOAL_PLAN_LIMITS, isAiGoalPlan, isAiGoalPlanBoundToRun,
  isAiPlanGraphSuccessor, type AiGoalPlanDraft, type AiGoalSpecDraft, type AiPlanNodeDraft } from '@rental-os/platform-contracts/ai-goal-plan';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiTaskRunnerPlan } from '@rental-os/platform-server/ai-runtime';
import type { CoreAiConversationSelection } from '@rental-os/core-contracts/ai';
import { preparePartialReplan } from '@rental-os/ai-native-server/runtime/plan-graph-replan';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from './ai-task.repository';
import { aiStepActionId } from './ai-step-registration.repository';
import { aiTaskAccessFromContext } from './ai-task.repository';
import { aiTaskRunPlanSchema } from './runner/task-run-plan.repository';
import { readOriginalTaskModelProvenance } from './task-request/prisma-original-request.repository';
import { parseStoredOriginalRequest } from './task-request/original-request.validation';
import type { AiCoreConversationBindings } from './core-conversation-bindings';

type Database = Pick<PrismaClient, 'aiTask' | 'aiRun' | 'aiStep' | 'aiTaskRunPlan' | 'aiTaskOriginalRequest' | 'aiTaskResultArtifact'
  | 'aiConversationTurn' | 'aiConversation'>;
export function hasCoreConversationGoalDatabase(db: Partial<Database>): db is Database {
  return ['aiTask', 'aiRun', 'aiTaskOriginalRequest', 'aiConversation'].every(key =>
    typeof (db[key as keyof Database] as { findFirst?: unknown } | undefined)?.findFirst === 'function')
    && typeof db.aiStep?.findMany === 'function' && typeof db.aiTaskResultArtifact?.findMany === 'function'
    && typeof db.aiConversationTurn?.findMany === 'function'
    && typeof db.aiTaskRunPlan?.findUnique === 'function';
}
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');

function nodeFor(step: AiTaskRunnerPlan['steps'][number], runId: string, index: number, selection: CoreAiConversationSelection): AiPlanNodeDraft {
  const capability = selection.capabilities.find(item => item.tool.code === step.toolCode && item.tool.version === step.toolVersion);
  if (!capability) throw unavailable();
  const approval = capability.approvalPolicy !== 'none' || selection.limits.requireApprovalFor.some(item =>
    item.id === capability.id && item.version === capability.version);
  const kind = capability.effectLevel === 'commit' ? 'core_commit' : capability.effectLevel === 'draft' ? 'draft_prepare'
    : step.operation === 'external_unknown' ? 'analysis' : 'fact_read';
  return { id: `run:${runId}:${index + 1}`, kind, title: step.toolCode === 'ai.model.text' ? '分析已授权资料'
      : kind === 'core_commit' ? '按原审批提交业务' : kind === 'draft_prepare' ? '准备业务草稿' : '读取原业务依据',
    dependsOn: [], capability: { coreId: selection.binding.coreId, id: capability.id, version: capability.version },
    effectLevel: capability.effectLevel,
    tool: { code: step.toolCode, version: step.toolVersion }, operation: step.operation,
    checkpoints: [...capability.preconditions], approval: approval ? 'original_proposal_required' : 'none',
    binding: { runId, registrationRef: step.registrationRef }, disposition: 'planned' };
}

/** The caller supplies its already-entered original Native. No transaction,
 * model call, Core write or resource admission is opened by this reader. */
export async function prepareCoreConversationGoalPlan(db: Database, native: Prisma.TransactionClient,
  plan: AiTaskRunnerPlan, context: AiExecutionContext, bindings: AiCoreConversationBindings): Promise<AiGoalPlanDraft | undefined> {
  if (context.actor.kind !== 'user' || context.audience !== 'operator' || context.scope.kind !== 'workspace'
    || '$transaction' in native) throw denied();
  const scope = context.scope, ownerId = context.actor.userId;
  const access = aiTaskAccessFromContext(context, plan.taskId, new Date(context.authorizedAt));
  const task = await db.aiTask.findFirst({ where: access.where });
  if (!task || task.id !== plan.taskId || task.scopeKind !== 'WORKSPACE' || task.ownerKind !== 'USER'
    || task.ownerId !== ownerId || task.audience !== 'OPERATOR') throw denied();
  const key = { scopeId: task.scopeId, taskId: task.id };
  const run = await db.aiRun.findFirst({ where: { ...key, id: plan.runId, actorKind: task.ownerKind, actorId: task.ownerId } });
  if (!run || run.id !== plan.runId || run.scopeId !== key.scopeId || run.taskId !== task.id
    || run.actorKind !== task.ownerKind || run.actorId !== ownerId
    || run.sequence < 1 || run.sequence > AI_GOAL_PLAN_LIMITS.nodes) throw unavailable();
  const saved = await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: run.id } } });
  const existing = saved ? aiTaskRunPlanSchema.parse(saved.payload) : undefined;
  if (saved && (saved.planHash !== hash(existing) || existing?.taskId !== plan.taskId || existing.runId !== plan.runId)) throw unavailable();
  if (!task.inputRef) { if (plan.goalPlan || existing?.goalPlan) throw unavailable(); return undefined; }
  const turns = await db.aiConversationTurn.findMany({ where: { scopeId: task.scopeId, originalRequestId: task.inputRef, ownerId }, take: 2 });
  if (turns.length > 1) throw unavailable();
  const turn = turns[0], head = turn && await db.aiConversation.findFirst({ where: { id: turn.conversationId, scopeId: task.scopeId, ownerId } });
  if (!head?.coreAiBinding) { if (plan.goalPlan || existing?.goalPlan) throw unavailable(); return undefined; }
  if (turn.capabilityCode !== task.sceneCode || turn.capabilityVersion !== task.sceneVersion) throw denied();
  const selection = await bindings.readOriginalSelectionIn(native, { scopeId: task.scopeId, ownerId,
    tenantId: scope.tenantId, workspaceId: scope.workspaceId, originalRequestId: task.inputRef,
    sceneCode: task.sceneCode, sceneVersion: task.sceneVersion });
  for (const [name, limit] of Object.entries(selection.limits.resourceLimits)) {
    if (!Object.hasOwn(plan.limits, name) || plan.limits[name as keyof typeof plan.limits] > limit) throw unavailable();
  }
  const provenance = await readOriginalTaskModelProvenance(db, task);
  const original = await db.aiTaskOriginalRequest.findFirst({ where: { id: task.inputRef, scopeId: task.scopeId,
    ownerKind: task.ownerKind, ownerId, audience: task.audience } });
  if (!original || original.id !== provenance.inputRef || original.revision !== provenance.revision
    || original.contentHash !== provenance.contentHash) throw denied();
  const request = parseStoredOriginalRequest(original);
  const objectiveKind = request.sceneCode === 'quote_clarification' && request.input.kind === 'quote_goal' ? 'human_goal' : 'structured_request';
  const checkStored = (goalPlan: AiGoalPlanDraft) => {
    if (!isAiGoalPlanBoundToRun({ ...plan, limits: { ...plan.limits, maxConcurrent: 1 }, goalPlan })
      || goalPlan.goal.source.inputRef !== task.inputRef || goalPlan.goal.source.inputRevision !== task.inputRevision
      || goalPlan.goal.source.inputHash !== task.inputHash || goalPlan.graph.planRevision !== run.sequence
      || goalPlan.goal.objective.kind !== objectiveKind
      || goalPlan.goal.budgetCeiling.resourceOriginRunId !== (run.resourceOriginRunId ?? run.id)
      || goalPlan.goal.frozenScope.tenantId !== scope.tenantId || goalPlan.goal.frozenScope.workspaceId !== scope.workspaceId
      || hash(goalPlan.goal.frozenScope.coreIds) !== hash([selection.binding.coreId])) throw denied();
    for (const id of goalPlan.graph.executionNodeIds) {
      const node = goalPlan.graph.nodes.find(item => item.id === id)!;
      const capability = selection.capabilities.find(item => item.id === node.capability.id && item.version === node.capability.version);
      if (!capability || capability.tool.code !== node.tool.code || capability.tool.version !== node.tool.version || capability.effectLevel !== node.effectLevel
        || hash(capability.preconditions) !== hash(node.checkpoints)
        || (capability.approvalPolicy !== 'none' || selection.limits.requireApprovalFor.some(item =>
          item.id === capability.id && item.version === capability.version)) && node.approval !== 'original_proposal_required') throw unavailable();
    }
  };
  // Historical unextended plans are never reinterpreted or backfilled. Their
  // original readers/runner stay compatible; only new initial plans acquire IR.
  if (existing) { if (existing.goalPlan) checkStored(existing.goalPlan); return existing.goalPlan; }
  const root = run.sequence === 1 ? undefined : await db.aiRun.findFirst({ where: { ...key, sequence: 1 } });
  const rootSaved = root && await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: root.id } } });
  const rootPlan = rootSaved ? aiTaskRunPlanSchema.parse(rootSaved.payload) : undefined;
  if (run.sequence > 1 && !rootPlan?.goalPlan) { if (plan.goalPlan) throw unavailable(); return undefined; }
  let goal: AiGoalSpecDraft;
  if (rootPlan?.goalPlan) {
    if (rootSaved!.planHash !== hash(rootPlan) || rootPlan.taskId !== task.id || rootPlan.runId !== root!.id
      || root!.scopeId !== key.scopeId || root!.taskId !== task.id || root!.actorKind !== task.ownerKind || root!.actorId !== ownerId
      || root!.sequence !== 1 || root!.status !== 'SUCCEEDED' || root!.inputReceiptId !== null || root!.resourceOriginRunId !== null
      || rootPlan.goalPlan.graph.planRevision !== 1) throw unavailable();
    goal = structuredClone(rootPlan.goalPlan.goal);
  } else {
    const model = selection.capabilities.find(item => item.tool.code === 'ai.model.text');
    const criteria: AiGoalSpecDraft['completionCriteria'] = request.sceneCode === 'quote_clarification' || !model ? [] : [{ id: 'original-analysis-delivered',
      title: '原分析结果可读取并关联原业务依据', kind: 'scheme_output' as const,
      capability: { coreId: selection.binding.coreId, id: model.id, version: model.version }, evidencePolicy: 'original-scene-analysis' }];
    if (request.sceneCode === 'quote_clarification' && request.input.deliverable !== undefined) {
      const quote = selection.capabilities.find(item => item.tool.code === 'rental.quote.preview' && item.effectLevel === 'draft');
      if (!quote || !selection.limits.capabilities.some(item => item.id === quote.id && item.version === quote.version)) throw unavailable();
      criteria.push({ id: 'original-quote-saved', title: '原 Core 报价方案已保存并可按原操作核对', kind: 'scheme_output',
        capability: { coreId: selection.binding.coreId, id: quote.id, version: quote.version },
        evidencePolicy: 'original-saved-quote', verificationSource: 'original_input_operation' });
      if (request.input.deliverable === 'approved_order') {
        const order = selection.capabilities.find(item => item.tool.code === 'rental.order.commit' && item.effectLevel === 'commit'
          && item.approvalPolicy === 'mandatory_proposal' && item.idempotencyPolicy === 'original-approved-order');
        if (!order || !selection.limits.capabilities.some(item => item.id === order.id && item.version === order.version)) throw unavailable();
        criteria.push({ id: 'original-order-committed', title: '经原审批创建订单并取得原 Core 收据', kind: 'business_commit',
          capability: { coreId: selection.binding.coreId, id: order.id, version: order.version }, evidencePolicy: 'original-approved-order' });
      }
    }
    goal = { contractVersion: AI_GOAL_SPEC_VERSION, rootTaskId: task.id,
      objective: { source: 'original_task_input', kind: objectiveKind },
      source: { inputRef: provenance.inputRef, inputRevision: provenance.revision, inputHash: provenance.contentHash },
      frozenScope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId, coreIds: [selection.binding.coreId],
        objects: request.sceneCode === 'order_explanation' ? [{ coreId: selection.binding.coreId, resourceType: 'order', resourceId: request.input.orderId }] : [] },
      budgetCeiling: { resourceOriginRunId: run.id, limits: { ...plan.limits, maxConcurrent: 1 }, financial: 'original_gateway_single_ledger' },
      deadline: null, autonomyBoundary: { automaticEffectCeiling: selection.capabilities.some(item => item.effectLevel === 'draft' || item.effectLevel === 'commit') ? 'draft' : 'read',
        commitApproval: 'original_proposal_required' }, criteriaState: criteria.length ? 'defined' : 'requires_clarification', completionCriteria: criteria };
  }
  const parent = run.sequence === 1 ? undefined : await db.aiRun.findFirst({ where: { ...key, sequence: run.sequence - 1 } });
  const parentSaved = parent && await db.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: { ...key, runId: parent.id } } });
  const parentPlan = parentSaved ? aiTaskRunPlanSchema.parse(parentSaved.payload) : undefined;
  if (run.sequence > 1 && (!parent || parent.status !== 'SUCCEEDED' || parent.actorKind !== task.ownerKind || parent.actorId !== ownerId
    || parent.scopeId !== key.scopeId || parent.taskId !== task.id || !parentPlan?.goalPlan || parentSaved!.planHash !== hash(parentPlan)
    || parentPlan.taskId !== task.id || parentPlan.runId !== parent.id || parentPlan.goalPlan.graph.planRevision !== parent.sequence)) throw unavailable();
  const retained = parentPlan?.goalPlan?.graph.nodes.map(node => ({ ...structuredClone(node), disposition: 'retained' as const })) ?? [];
  const active = plan.steps.map((step, index) => nodeFor(step, run.id, index, selection));
  for (const [index, node] of active.entries()) node.dependsOn = index ? [active[index - 1].id]
    : parentPlan?.goalPlan?.graph.executionNodeIds.slice(-1) ?? [];
  const result: AiGoalPlanDraft = { goal, graph: { contractVersion: AI_PLAN_GRAPH_VERSION, rootTaskId: task.id, runId: run.id,
    planRevision: run.sequence, parentPlanRevision: parent ? parent.sequence : null, parentRunId: parent?.id ?? null,
    reason: { code: !parent ? 'initial' : run.inputReceiptId ? 'human_input' : plan.steps.some(step => step.toolCode === 'rental.order.commit')
      ? 'business_stage' : 'model_revision', text: !parent ? '依据原请求建立计划' : run.inputReceiptId ? '依据原补充信息继续计划' : '保留原结果并推进当前阶段' },
    nodes: [...retained, ...active], executionNodeIds: active.map(node => node.id) } };
  if (parentPlan?.goalPlan) {
    const rows = await db.aiStep.findMany({ where: key, take: AI_GOAL_PLAN_LIMITS.nodes + 1 });
    if (rows.length > AI_GOAL_PLAN_LIMITS.nodes) throw unavailable();
    const byAction = new Map(rows.map(step => [`${step.runId}\0${step.actionId}`, step]));
    if (byAction.size !== rows.length) throw unavailable();
    const retainedSteps = parentPlan.goalPlan.graph.nodes.map(node => {
      const step = byAction.get(`${node.binding.runId}\0${aiStepActionId(access.scope, task.id, node.binding.registrationRef)}`);
      if (!step || step.scopeId !== key.scopeId || step.taskId !== task.id || step.toolCode !== node.tool.code
        || step.toolVersion !== node.tool.version || step.status !== 'SUCCEEDED' || !step.resultRef) throw unavailable();
      return step;
    });
    const artifacts = await db.aiTaskResultArtifact.findMany({ where: { ...key, id: { in: retainedSteps.map(step => step.resultRef!) } },
      take: AI_GOAL_PLAN_LIMITS.nodes + 1 });
    const byId = new Map(artifacts.map(artifact => [artifact.id, artifact]));
    if (artifacts.length > AI_GOAL_PLAN_LIMITS.nodes || byId.size !== artifacts.length) throw unavailable();
    const observations = parentPlan.goalPlan.graph.nodes.map((node, index) => {
      const step = retainedSteps[index];
      const artifact = byId.get(step.resultRef!);
      // A resultRef alone is not evidence. Retaining a locator requires the
      // original complete artifact and its exact Step/content binding.
      if (!artifact || artifact.scopeId !== key.scopeId || artifact.taskId !== task.id || artifact.runId !== step.runId
        || artifact.stepId !== step.id || artifact.actionId !== step.actionId || artifact.stepFingerprint !== step.requestFingerprint
        || artifact.outcome !== 'SUCCEEDED' || !artifact.completeMeasurement || artifact.errorCode !== null
        || hash(artifact.payload) !== artifact.contentHash || BigInt(Buffer.byteLength(JSON.stringify(artifact.payload), 'utf8')) !== artifact.outputBytes
        || artifact.outputBytes > BigInt(goal.budgetCeiling.limits.maxOutputBytes)
        || artifact.activeMs < 0n || artifact.activeMs > BigInt(goal.budgetCeiling.limits.maxStepMs)) throw unavailable();
      return { nodeId: node.id, status: 'succeeded' as const, originalReceiptRef: artifact.id };
    });
    // Standard model revisions and clarification continuations have no Core
    // writes. Check their exact execution slice again inside savePlan's Native.
    // Quote/order operations retain their dedicated Core checkpoint readers.
    if (result.graph.nodes.every(node => node.effectLevel === 'read' && !node.checkpoints.length)) {
      if (!rootPlan || !root || rows.length !== retainedSteps.length) throw unavailable();
      const budget = await native.aiTaskExecutionBudget.findUnique({ where: { scopeId_taskId: key } });
      const policy = { version: 'saved-plan-resource-1', taskId: task.id, runId: root.id,
        steps: rootPlan.steps, limits: rootPlan.limits };
      const limits = goal.budgetCeiling.limits;
      if (!budget || budget.scopeId !== key.scopeId || budget.taskId !== key.taskId
        || budget.policyVersion !== policy.version || budget.policyFingerprint !== hash(policy)
        || budget.maxSteps !== BigInt(limits.maxSteps) || budget.maxCalls !== BigInt(limits.maxCalls)
        || budget.maxActiveMs !== BigInt(limits.maxTotalMs) || budget.maxOutputBytes !== BigInt(limits.maxOutputBytes)
        || budget.reservedSteps !== 0n || budget.reservedCalls !== 0n || budget.reservedOutputBytes !== 0n
        || budget.reservedActiveMs < 0n || budget.consumedActiveMs < 0n
        || await native.aiTaskExecutionCharge.findFirst({ where: { ...key, status: 'UNKNOWN' }, select: { chargeId: true } }))
        throw unavailable();
      const checked = preparePartialReplan({ previous: parentPlan.goalPlan, proposed: result, observedStatuses: observations,
        catalogue: { capabilities: selection.capabilities.map(capability => ({ ...capability, coreId: selection.binding.coreId,
          hasReconcileRead: !!capability.reconcileRead })), checkpoints: [] },
        cumulativeUsage: { rootTaskId: task.id, completedSteps: Number(budget.consumedSteps), usedCalls: Number(budget.consumedCalls),
          elapsedMs: Number(budget.consumedActiveMs + budget.reservedActiveMs), outputBytes: Number(budget.consumedOutputBytes),
          unresolvedUnknownCount: 0 } });
      if (!checked.ok || checked.planHash !== hash(result)) throw unavailable();
    } else if (!isAiPlanGraphSuccessor(parentPlan.goalPlan, result, observations)) throw unavailable();
  }
  if (!isAiGoalPlan(result) || Buffer.byteLength(JSON.stringify(result), 'utf8') > AI_GOAL_PLAN_LIMITS.bytes) throw unavailable();
  checkStored(result);
  return result;
}
