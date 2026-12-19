/** 企业工具限制参加原 Step 的新工作检查。只读原 Run 计划与累计资源账；
 * 不修改计划、额度、收据或审批，不把可执行的限制误作已获批准的证明。 */
import type { Prisma } from '@prisma/client';
import type { CoreAiConversationToolSelection } from '@rental-os/core-contracts/ai';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from './ai-task.repository';
import { AiTaskExecutionBudgetError } from './task-execution-budget.ports';
import { aiTaskRunPlanSchema, aiTaskRunnerLimitsSchema } from './runner/task-run-plan.repository';
import { isRentalConfirmationTool } from './runner/prisma-task-measured-effects';

type Step = Pick<Prisma.AiStepGetPayload<{}>, 'scopeId' | 'taskId' | 'runId' | 'toolCode' | 'toolVersion'>;
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
// Same units as PersistedPlanResourcePolicySource: maxTotalMs bounds active_ms.
// The step duration and concurrency limits are plan bounds, not ledger counters.
const ledgerFields = { maxSteps: 'maxSteps', maxCalls: 'maxCalls', maxTotalMs: 'maxActiveMs', maxOutputBytes: 'maxOutputBytes' } as const;

export async function assertCoreConversationToolPolicyIn(native: Prisma.TransactionClient,
  step: Step, selection: CoreAiConversationToolSelection): Promise<void> {
  step = { ...step };
  if (!native || '$transaction' in native || !selection || selection.capability.tool.code !== step.toolCode
    || selection.capability.tool.version !== step.toolVersion) throw unavailable();
  // Only these original executors have a proposal/decision/consumption phase.
  // Extra approval on a read/model tool stays unavailable until an actual
  // original approval consumer is registered; a prompt or boolean cannot fill it.
  if (selection.minimumApprovalRequired && !isRentalConfirmationTool(step.toolCode)) throw unavailable();
  const limits = selection.limits.resourceLimits, entries = Object.entries(limits);
  if (!entries.length) return;
  if (entries.some(([name, value]) => !Object.hasOwn(aiTaskRunnerLimitsSchema.shape, name)
    || !Number.isSafeInteger(value) || value < 0)) throw unavailable();
  const key = { scopeId: step.scopeId, taskId: step.taskId, runId: step.runId };
  const row = await native.aiTaskRunPlan.findUnique({ where: { scopeId_taskId_runId: key } });
  const parsed = aiTaskRunPlanSchema.safeParse(row?.payload);
  if (!row || row.scopeId !== key.scopeId || row.taskId !== key.taskId || row.runId !== key.runId || !parsed.success
    || parsed.data.taskId !== key.taskId || parsed.data.runId !== key.runId || requestFingerprint(parsed.data) !== row.planHash
    || !parsed.data.steps.some(item => item.toolCode === step.toolCode && item.toolVersion === step.toolVersion)) throw unavailable();
  for (const [name, ceiling] of entries) {
    if (parsed.data.limits[name as keyof typeof parsed.data.limits] > ceiling) throw new AiTaskExecutionBudgetError('AI_RUN_LIMIT');
  }
  const budget = await native.aiTaskExecutionBudget.findUnique({ where: { scopeId_taskId: { scopeId: step.scopeId, taskId: step.taskId } } });
  // No reset or zero-usage inference from absence. First initialization and all
  // consumption still belong to the original cumulative resource repository.
  if (!budget) return;
  if (budget.scopeId !== step.scopeId || budget.taskId !== step.taskId) throw unavailable();
  for (const [name, ceiling] of entries) {
    if (!Object.hasOwn(ledgerFields, name)) continue;
    const field = ledgerFields[name as keyof typeof ledgerFields], original = budget[field];
    if (typeof original !== 'bigint' || original <= 0n) throw unavailable();
    // Replanning or a new Run cannot hide the original Task's larger bounds.
    // Tightening requires compatible original plans; it never rewrites debt.
    if (original > BigInt(ceiling)) throw new AiTaskExecutionBudgetError('AI_RUN_LIMIT');
  }
}
