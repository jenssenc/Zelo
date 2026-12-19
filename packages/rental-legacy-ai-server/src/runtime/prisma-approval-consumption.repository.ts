/** Original Rental order participant; generic C05 rows and fencing stay public. */
import { ApprovalConsumptionPersistenceRepository, AiApprovalConsumptionRepositoryError,
  type ApprovalConsumptionDatabase } from './approval-consumption-persistence.repository';
import type { ApprovedOrderBinding, ApprovedOrderTransaction } from './rental-adapters/approved-order-transaction.ports';
import type { AiApprovedOrderInput, AiApprovedOrderAuthority } from './approval-execution/approved-order.ports';
import { readAiCoreConversationDatabase, requireOriginalConversationToolBindingIn } from './core-conversation-bindings';
import { assertCoreConversationToolPolicyIn } from './core-conversation-tool-policy';
import { assertOriginalGuiStepDispatchIn } from './task-gui-step-guard';
export { AiApprovalConsumptionRepositoryError } from './approval-consumption-persistence.repository';

export class PrismaAiApprovalConsumptionRepository extends ApprovalConsumptionPersistenceRepository {
  constructor(private readonly bodyDatabase: ApprovalConsumptionDatabase, clock?: () => Date) { super(bodyDatabase, clock); }
  createOrderTransaction(value: AiApprovedOrderInput, authority: AiApprovedOrderAuthority): ApprovedOrderTransaction {
    if (!authority || typeof authority.resolve !== 'function') throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
    return this.effectTransaction<ApprovedOrderBinding>(value, 'rental.order.commit', {
      resolve: async (input, binding, action, tx) => {
        if (input.context.actor.kind !== 'user' || input.context.scope.kind !== 'workspace'
          || binding.tenantId !== input.context.scope.tenantId || binding.workspaceId !== input.context.scope.workspaceId
          || binding.idempotencyKey !== input.businessIdempotencyKey || binding.requestFingerprint !== input.actionFingerprint)
          throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
        if (action !== 'execute' || !tx) return authority.resolve(input, binding, action, tx);
        const steps = await tx.aiStep.findMany({ where: { scopeId: input.scopeId, taskId: input.taskId,
          runId: input.lease.runId, actionId: input.actionId, toolCode: 'rental.order.commit',
          requestFingerprint: input.actionFingerprint, status: 'RUNNING' }, take: 2 });
        if (steps.length !== 1) throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
        // The exact stored Step rechecks current standard-template/tool and
        // resource limits in Core's own transaction, including direct approved
        // entrypoints. Existing receipt replay retains its independent rights.
        const task = await tx.aiTask.findFirst({ where: { scopeId: input.scopeId, id: input.taskId,
          ownerKind: 'USER', ownerId: input.context.actor.userId, scopeKind: 'WORKSPACE',
          audience: input.context.audience === 'staff' ? 'STAFF' : 'OPERATOR', archivedAt: null } });
        if (!task) throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
        const participant = readAiCoreConversationDatabase(this.bodyDatabase);
        if (!task.inputRef) {
          if (participant) throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
        } else {
          const step = steps[0];
          const selection = await requireOriginalConversationToolBindingIn(tx, { scopeId: task.scopeId,
            ownerId: input.context.actor.userId, tenantId: input.context.scope.tenantId, workspaceId: input.context.scope.workspaceId,
            originalRequestId: task.inputRef, sceneCode: task.sceneCode, sceneVersion: task.sceneVersion },
          { code: step.toolCode, version: step.toolVersion, stepId: step.id }, participant);
          if (selection) await assertCoreConversationToolPolicyIn(tx, step, selection);
        }
        return authority.resolve(input, binding, action, tx);
      },
      async assertNewEffectIn(tx, input) {
        const { actor, audience, scope } = input.context;
        if (actor.kind !== 'user' || scope.kind !== 'workspace') throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
        // Core's ReadCommitted transaction keeps the Task lock through the order and receipt writes.
        if (audience === 'operator') await assertOriginalGuiStepDispatchIn(tx,
          { id: input.taskId, scopeId: input.scopeId }, scope.tenantId, actor.userId);
      },
      async assertCommitted(tx, binding, orderId) {
        const order = await tx.rentalOrder.findFirst({ where: { tenantId: binding.tenantId, workspaceId: binding.workspaceId,
          id: orderId }, select: { id: true } });
        const receipt = await tx.rentalOrderIdempotencyRecord.findFirst({ where: { tenantId: binding.tenantId,
          workspaceId: binding.workspaceId, action: 'rental.order.create', idempotencyKey: binding.idempotencyKey,
          requestHash: binding.requestFingerprint, orderId, status: 'succeeded' }, select: { id: true } });
        if (!order || !receipt) throw new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
      }
    });
  }
}
