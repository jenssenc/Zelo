import type { PrismaClient } from '@prisma/client';
import { assertOriginalTaskRecoveryLease } from '../task-persistence.repository';
import { isRecoveryTimeLease } from './task-execution-budget.repository';
import type { AiTaskRepository } from '../ai-task.repository';
import { AiTaskExecutionBudgetError, type AiTaskExecutionLease } from '../task-execution-budget.ports';
import type { AiTaskExecutionScopeSource } from './prisma-task-execution-budget.repository';

/** Reuses the existing owner/audience/scope resolver, not caller-supplied scope.
 * resolveAccess must itself be wired to current credentials by the composition
 * root. This adapter does not invent an AI route or authorize an unknown action.
 */
export class PrismaTaskExecutionScopeAuthority implements AiTaskExecutionScopeSource {
  constructor(private readonly tasks: Pick<AiTaskRepository, 'resolveAccess'>,
    private readonly db: Pick<PrismaClient, 'aiTask' | 'aiRun'>) {
    if (typeof tasks?.resolveAccess !== 'function' || typeof db?.aiTask?.findFirst !== 'function') throw new AiTaskExecutionBudgetError('AI_RESOURCE_UNAVAILABLE');
  }

  async resolve(taskId: string, lease: AiTaskExecutionLease,
    operation: Parameters<AiTaskExecutionScopeSource['resolve']>[2], tx?: Parameters<AiTaskExecutionScopeSource['resolve']>[3]) {
    if (lease?.taskId !== taskId || !['read', 'write', 'settle_released_run', 'recovery_time'].includes(operation)) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    // A released Run cannot transition again. Its final, already-reserved time
    // is settled under current receipt access; the ledger checks the exact
    // release revision, holder, fence and pure ACTIVE_MS charge before writing.
    const action = operation === 'recovery_time' ? 'claim_recovery_run'
      : operation === 'read' ? 'read_metadata'
      : operation === 'settle_released_run' ? 'read_step_terminal' : 'transition_task';
    const access = await this.tasks.resolveAccess(taskId, action);
    const reader = tx ?? this.db;
    // Recovery may meter only the current holder of the original Run. Repeat
    // the persisted check under the same lock as the marker or reservation.
    if (operation === 'recovery_time') {
      if (!isRecoveryTimeLease(lease)) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
      await assertOriginalTaskRecoveryLease(reader, lease, access);
    }
    const row = await reader.aiTask.findFirst({ where: access.where, select: { scopeId: true } });
    if (!row) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    const current = await this.tasks.resolveAccess(taskId, action);
    if (current.bindingKey !== access.bindingKey || operation === 'recovery_time'
      && (!isRecoveryTimeLease(lease) || Date.parse(lease.expiresAt) <= current.now.getTime())) throw new AiTaskExecutionBudgetError('AI_ACCESS_DENIED');
    return { scopeId: row.scopeId, bindingKey: current.bindingKey, taskWhere: structuredClone(current.where) };
  }
}
