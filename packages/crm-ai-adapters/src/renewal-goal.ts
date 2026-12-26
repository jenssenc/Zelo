/** 在原 Run 上发布本岗位的目标、来源与执行顺序。跨岗位依赖归原协作图，
 * 计划中的人工关口只描述等待条件，审批资格仍由原提案和 CRM 同事务核验。 */
import type { Prisma } from '@prisma/client';
import { AI_GOAL_SPEC_VERSION, AI_PLAN_GRAPH_VERSION, type AiGoalPlanDraft, type AiPlanNodeDraft } from '@rental-os/platform-contracts/ai-goal-plan';
import { AI_TEXT_MODEL_STEP_CODE, AI_TOOL_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { validatePlanGraphGuardrails } from '@rental-os/ai-native-server/runtime/plan-graph-replan';
import { AI_CRM_RENEWAL_TEMPLATE_V1 as template } from '@rental-os/ai-native-server/collaboration-plan';
import type { TaskGoalEvidenceSource } from '@rental-os/ai-native-server/task-observation';
import type { AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import type { AiTaskPreparationDefinition } from '@rental-os/platform-server/ai-runtime';
import { CRM_CORE_ID, CRM_FOLLOWUP_CHECKPOINTS, CRM_FOLLOWUP_CREATE, CRM_FOLLOWUP_RECEIPT, CRM_FOLLOWUP_TOOL,
  type CrmRenewalTaskRecord } from '@rental-os/crm-core/contracts';
import type { RenewalRunHost } from './renewal-runner';

const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const model = { code: AI_TEXT_MODEL_STEP_CODE, version: AI_TOOL_DRAFT_VERSION };
const create = { coreId: CRM_CORE_ID, ...CRM_FOLLOWUP_CREATE };
const { link, review } = CRM_FOLLOWUP_CHECKPOINTS;
const analysisCriterion = (role: RenewalRunHost['node']['role']) => ({ kind: 'scheme_output' as const,
  capability: { coreId: CRM_CORE_ID, id: role, version: String(template.roles[role].version) }, evidencePolicy: 'original_gateway_result' });
const followupCriterion = { kind: 'business_commit' as const, capability: create, evidencePolicy: CRM_FOLLOWUP_RECEIPT.id };

function goalScope({ principal, basis }: RenewalRunHost['original']) {
  return { tenantId: principal.tenantId, workspaceId: null, coreIds: [CRM_CORE_ID, 'rental'], objects: [
    { coreId: CRM_CORE_ID, resourceType: 'customer', resourceId: basis.orders.customerId },
    ...basis.orders.orders.map(order => ({ coreId: 'rental', resourceType: 'order', resourceId: order.orderId }))
  ] };
}

export function renewalGoal(host: RenewalRunHost, definition: AiTaskPreparationDefinition) {
  const { node, taskId, runId, original, manifest, inputRef } = host;
  const { root, basis } = original;
  const lead = node.role === 'coordinator';
  const [analysis, followup] = definition.steps;
  const criterion = analysisCriterion(node.role), { capability } = criterion;
  if (!basis.orders.orders.length || node.roleVersion !== template.roles[node.role].version
    || taskId !== definition.taskId || runId !== definition.runId || lead !== (taskId === root.id)
    || manifest.nodeId !== node.nodeId || manifest.collaborationId !== root.id || manifest.goalHash !== root.confirmedInputHash
    || basis.limits.reviewedHash !== root.confirmedInputHash || definition.steps.length !== (lead ? 2 : 1)) throw unavailable();
  const source = lead ? { inputRef, inputRevision: original.inputRevision, inputHash: root.confirmedInputHash }
    : { inputRef, inputRevision: manifest.inputRevision, inputHash: hash(manifest) };
  const titles = { coordinator: '汇总专业依据，等待填写跟进安排并审阅', customer_analysis: '核对客户情况和待确认事项',
    rental_analysis: '核对已关联订单的到期时间', policy_knowledge: '核对所选政策片段及适用范围' };
  const nodes: AiPlanNodeDraft[] = [{ id: analysis.registrationRef, title: titles[node.role],
    kind: lead ? 'approval_gate' : 'analysis', dependsOn: [], capability, checkpoints: [link], effectLevel: 'read',
    operation: analysis.operation, tool: model, approval: 'none', binding: { runId, registrationRef: analysis.registrationRef }, disposition: 'planned' }];
  if (lead) nodes.push({ id: followup.registrationRef, title: '按本人原批准创建一条跟进待办', kind: 'core_commit',
    dependsOn: [analysis.registrationRef], capability: create, checkpoints: [link, review], effectLevel: 'commit',
    operation: followup.operation, tool: CRM_FOLLOWUP_TOOL, approval: 'original_proposal_required',
    binding: { runId, registrationRef: followup.registrationRef }, disposition: 'planned' });
  const plan: AiGoalPlanDraft = {
    goal: { contractVersion: AI_GOAL_SPEC_VERSION, rootTaskId: taskId, source,
      objective: { source: 'original_task_input', kind: lead ? 'human_goal' : 'structured_request' },
      frozenScope: goalScope(original),
      budgetCeiling: { resourceOriginRunId: runId, limits: { ...definition.limits, maxConcurrent: 1 }, financial: 'original_gateway_single_ledger' },
      deadline: root.expiresAt.toISOString(), autonomyBoundary: { automaticEffectCeiling: 'read', commitApproval: 'original_proposal_required' },
      criteriaState: 'defined', completionCriteria: [{ id: 'analysis', title: '交付可核对来源的分析', ...criterion }] },
    graph: { contractVersion: AI_PLAN_GRAPH_VERSION, rootTaskId: taskId, runId, planRevision: 1, parentPlanRevision: null, parentRunId: null,
      reason: { code: 'initial', text: lead && manifest.parents.length ? '专业分析已核实，汇总后交本人审阅' : titles[node.role] },
      nodes, executionNodeIds: nodes.map(step => step.id) }
  };
  if (lead) plan.goal.completionCriteria.push({ id: 'followup', title: '核实原 CRM 跟进待办收据', ...followupCriterion });

  // 调用方已在同一派发事务复读原客户、显式映射和各岗位来源。仅首轮发布时核算
  // 待执行切片；恢复沿原绑定和原资源账，不把已完成的分析再算成下一次调用。
  async function verifyPublicationOn(tx: Prisma.TransactionClient) {
    const key = { scopeId: root.scopeId, taskId };
    const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: key.scopeId, ...source,
      ownerId: root.ownerId, cancelRequestedAt: null, archivedAt: null }, select: { id: true } });
    const budget = await tx.aiTaskExecutionBudget.findUnique({ where: { scopeId_taskId: key } });
    const limits = definition.limits;
    if (!task || !budget || limits.maxConcurrent !== 1 || budget.maxSteps !== BigInt(limits.maxSteps)
      || budget.maxCalls !== BigInt(limits.maxCalls) || budget.maxActiveMs !== BigInt(limits.maxTotalMs)
      || budget.maxOutputBytes !== BigInt(limits.maxOutputBytes)
      || await tx.aiStep.findFirst({ where: key, select: { id: true } })) throw unavailable();
    const unknown = await tx.aiTaskExecutionCharge.count({ where: { ...key, status: 'UNKNOWN' } });
    if (unknown) throw unavailable();
    const result = validatePlanGraphGuardrails({ plan, catalogue: {
      capabilities: [
        { ...capability, effectLevel: 'read', tool: model, modelCall: true, approvalGate: lead,
          approvalPolicy: 'none', preconditions: [link], hasReconcileRead: false },
        { ...create, effectLevel: 'commit', tool: CRM_FOLLOWUP_TOOL, approvalPolicy: 'mandatory_proposal', preconditions: [link, review], hasReconcileRead: true }
      ],
      checkpoints: [{ coreId: CRM_CORE_ID, id: link }, { coreId: CRM_CORE_ID, id: review, satisfiedByCapabilityIds: ['coordinator'] }]
    }, attestedCheckpoints: new Set([JSON.stringify([CRM_CORE_ID, link])]), cumulativeUsage: {
      rootTaskId: taskId, completedSteps: Number(budget.consumedSteps + budget.reservedSteps),
      usedCalls: Number(budget.consumedCalls + budget.reservedCalls), elapsedMs: Number(budget.consumedActiveMs),
      outputBytes: Number(budget.consumedOutputBytes + budget.reservedOutputBytes), unresolvedUnknownCount: unknown
    } });
    if (!result.ok) throw unavailable();
  }
  return { plan, verifyPublicationOn };
}

/** 计划含有原客户和订单定位。交付前以当前获权的显式映射核对全部对象。 */
export function checkRenewalPlan(plans: AiTaskPlanObservationDraft, original: RenewalRunHost['original']) {
  const { root, inputRef, inputRevision } = original;
  if (plans.task.taskId !== root.id || plans.task.sceneCode !== template.id || plans.task.sceneVersion !== String(template.version)
    || plans.runs.length !== 1 || plans.goal.state !== 'not_recorded') throw unavailable();
  const saved = plans.runs[0].plan;
  const goal = saved.state === 'observed' ? saved.goalPlan?.goal : undefined;
  if (goal && (goal.source.inputRef !== inputRef || goal.source.inputRevision !== inputRevision
    || goal.source.inputHash !== root.confirmedInputHash || hash(goal.frozenScope) !== hash(goalScope(original)))) throw unavailable();
}

/** 仅消费公共核验器已经复核来源的原产物，以及同一待办步骤的批准消费和 CRM 收据。 */
export function renewalGoalEvidence(readEffect: (step: { runId: string; stepId: string }) =>
  Promise<Pick<CrmRenewalTaskRecord, 'business' | 'approval'>>): TaskGoalEvidenceSource[] {
  return [{ selector: analysisCriterion('coordinator'), tool: model, evidenceKind: 'source_revalidated_result',
    async read({ node, criterion, originalResult, plans, signal }) {
      if (signal?.aborted || !node || !originalResult || !plans.goalSpec) throw unavailable();
      const { resultId, contentHash, runId, stepId } = originalResult;
      return { criterionId: criterion.id, state: 'verified', evidence: { kind: 'source_revalidated_result',
        nodeId: node.id, runId, stepId, resultId, contentHash, observationHash: hash({ originalResult, source: plans.goalSpec.source }) } };
    } },
  { selector: followupCriterion, tool: CRM_FOLLOWUP_TOOL, evidenceKind: 'original_core_receipt',
    async read({ step, node, criterion, signal }) {
      const registration = step?.registration;
      if (signal?.aborted || !node || registration?.state !== 'observed') throw unavailable();
      const binding = { stepId: registration.stepId, runId: node.binding.runId };
      const { business, approval } = await readEffect(binding);
      if (signal?.aborted) throw unavailable();
      if (business.state === 'recorded' && business.receipt.action === 'created' && approval?.state === 'approved') {
        return { criterionId: criterion.id, state: 'verified', evidence: { kind: 'original_core_receipt', nodeId: node.id,
          ...binding, receiptHash: hash(business.receipt), resource: { coreId: CRM_CORE_ID, resourceType: 'customer-task',
            resourceId: business.receipt.taskId } } };
      }
      const uncertain = business.state !== 'unconfirmed' || registration.effect !== 'none'
        || ['unknown', 'running', 'succeeded'].includes(registration.status);
      const failed = ['failed', 'cancelled'].includes(registration.status) || approval?.state === 'rejected';
      return { criterionId: criterion.id, evidence: null, state: uncertain ? 'unknown' : failed ? 'failed' : 'pending' };
    } }];
}
