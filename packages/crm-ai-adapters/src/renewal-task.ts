/** 负责人唯一CRM写动作。原批准消费与CRM收据同Native；这里不发模型、不认证worker、不开始事务。 */
import type { Prisma } from '@prisma/client';
import { createPrismaGuiFenceStore } from '@rental-os/ai-native-server/runtime/gui-takeover-fence';
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import type { AiProposalPayloadDraft } from '@rental-os/platform-contracts';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { createPublicAiApprovalPersistence, createAiProposalBinding, AiApprovalConsumptionRepositoryError,
  type HeldApprovalConsumptionInput } from '@rental-os/ai-native-server/approval-persistence';
import { identifyAiCollaborationCustomerTaskIntent } from '@rental-os/ai-native-server/collaboration-plan';
import { aiPersistenceScopeColumns, aiStepActionId } from '@rental-os/ai-native-server/task-steps';
import { withRequiredHeldAiTaskTransaction } from '@rental-os/ai-native-server/task-transactions';
import { createCrmRenewalTaskParticipant } from '@rental-os/crm-core/collaboration';
import { CRM_RENEWAL_PROPOSAL_TARGET, CRM_FOLLOWUP_TOOL, CreateCrmCustomerTaskSchema, CrmIdSchema, CrmMemberIdSchema } from '@rental-os/crm-core/contracts';

type Tx = Prisma.TransactionClient;
export const CRM_RENEWAL_AI_TOOL = CRM_FOLLOWUP_TOOL;
/** 旧提案的字面动作号仅用于核对历史。新 Step 用它作唯一登记引用。 */
export const CRM_RENEWAL_AI_ACTION_ID = 'crm-renewal-followup';
export const CRM_RENEWAL_REGISTRATION_REF = CRM_RENEWAL_AI_ACTION_ID;
const locator = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const hash = z.string().regex(/^[a-f0-9]{64}$(?![\s\S])/u);
export const CrmRenewalAiActionSchema = z.object({
  contractVersion: z.literal('crm-renewal-task-action-v1'), tenantId: locator, ownerId: CrmMemberIdSchema,
  collaborationId: locator.max(36), planRevision: z.number().int().min(1).max(8),
  planHash: hash, goalHash: hash, sourcesHash: hash, customerId: CrmIdSchema,
  customerRevision: z.string().min(1).max(191), resultId: locator.max(36).optional(), command: CreateCrmCustomerTaskSchema
}).strict();
export type CrmRenewalAiAction = z.infer<typeof CrmRenewalAiActionSchema>;
const denied = () => new AiApprovalConsumptionRepositoryError('INVALID_BINDING');
export function renewalActionId(value: Pick<CrmRenewalAiAction, 'tenantId' | 'collaborationId'>) {
  const scope = aiPersistenceScopeColumns({ kind: 'tenant', tenantId: value.tenantId });
  return aiStepActionId(scope, value.collaborationId, CRM_RENEWAL_REGISTRATION_REF);
}
export const renewalOperationId = (value: Pick<CrmRenewalAiAction, 'tenantId' | 'ownerId' | 'collaborationId' | 'customerId'>) =>
  identifyAiCollaborationCustomerTaskIntent({ tenantId: value.tenantId, ownerId: value.ownerId,
    collaborationId: value.collaborationId, customerId: value.customerId,
    crmContainerId: value.tenantId, originalIntentId: 'renewal-followup' });

/** 输入必须来自服务器已获权的冻结依据；计划修订、持有者和新Run不会改变业务键。 */
export function prepareCrmRenewalAiAction(input: Omit<CrmRenewalAiAction, 'command'> & {
  command: Omit<CrmRenewalAiAction['command'], 'operationId'>
}) {
  const value = CrmRenewalAiActionSchema.parse({ ...input, command: { ...input.command, operationId: renewalOperationId(input) } });
  if (value.command.remindAt && value.command.remindAt > value.command.dueAt) throw denied();
  const fingerprint = requestFingerprint(value), snapshot = { recordId: value.command.operationId,
    revision: value.planRevision, contentHash: fingerprint };
  return { value, fingerprint, proposalAction: { actionId: renewalActionId(value),
    toolCode: CRM_RENEWAL_AI_TOOL.code, toolVersion: CRM_RENEWAL_AI_TOOL.version,
    input: snapshot, preview: { ...snapshot },
    target: { resourceType: CRM_RENEWAL_PROPOSAL_TARGET, resourceId: value.customerId, version: value.customerRevision } } };
}

export interface CrmRenewalAiAuthority {
  /** 原Task当前权威；replay只核原结果资格，不要求已失效的执行委托重新有效。 */
  resolveOn(tx: Tx, input: Readonly<HeldApprovalConsumptionInput>, action: 'execute' | 'replay'): Promise<AiExecutionContext>;
  /** 原来源/知识参加者核完整依赖与版本；不得只信模型引用或此schema。 */
  revalidateSourcesOn(tx: Tx, action: Readonly<CrmRenewalAiAction>, scopeId: string): Promise<void>;
}

export function createCrmRenewalAiParticipant(input: {
  crm: Parameters<typeof createCrmRenewalTaskParticipant<Tx>>[0];
  approval: Parameters<typeof createPublicAiApprovalPersistence>[0];
  authority: CrmRenewalAiAuthority;
}) {
  if (typeof input.authority?.resolveOn !== 'function' || typeof input.authority.revalidateSourcesOn !== 'function') throw denied();
  const approvals = createPublicAiApprovalPersistence(input.approval), tasks = createCrmRenewalTaskParticipant(input.crm);
  const proposals = createAiProposalBinding(input.approval.catalogue);
  const transactions = input.approval.transactions, clock = input.approval.clock ?? (() => new Date());
  const principal = (action: CrmRenewalAiAction) => ({ tenantId: action.tenantId, subjectId: action.ownerId, audience: 'operator' as const });

  function bind(held: HeldApprovalConsumptionInput, value: unknown) {
    held = structuredClone(held);
    const action = CrmRenewalAiActionSchema.parse(value), actor = held.context.actor, scope = held.context.scope;
    const legacy = held.actionId === CRM_RENEWAL_AI_ACTION_ID;
    if (actor.kind !== 'user' || scope.kind !== 'tenant' || held.context.audience !== 'operator'
      || actor.userId !== action.ownerId || scope.tenantId !== action.tenantId || held.taskId !== action.collaborationId
      || held.businessIdempotencyKey !== renewalOperationId(action) || action.command.operationId !== held.businessIdempotencyKey
      || !legacy && held.actionId !== renewalActionId(action)
      || held.actionFingerprint !== requestFingerprint(action)) throw denied();
    const receiptOn = (tx: Tx) => tasks.creationReceiptOn(tx, principal(action), action.customerId, action.command);
    const effect = approvals.attachEffect(held, CRM_RENEWAL_AI_TOOL.code, {
      async resolve(binding, candidate: Readonly<CrmRenewalAiAction>, purpose, tx) {
        if (!tx || '$transaction' in tx || requestFingerprint(candidate) !== held.actionFingerprint) throw denied();
        const context = await input.authority.resolveOn(tx, binding, purpose);
        // 原scope→根→Task锁序由外层Native开始，根锁防止取消或计划变更穿过业务提交。
        await tx.$queryRaw`SELECT "id" FROM "ai_scopes" WHERE "id" = ${held.scopeId} FOR UPDATE`;
        await tx.$queryRaw`SELECT "id" FROM "ai_collaborations" WHERE "scopeId" = ${held.scopeId} AND "id" = ${action.collaborationId} FOR UPDATE`;
        const root = await tx.aiCollaboration.findUnique({ where: { scopeId_id: { scopeId: held.scopeId, id: action.collaborationId } } });
        const plan = await tx.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_revision: {
          scopeId: held.scopeId, collaborationId: action.collaborationId, revision: action.planRevision } } });
        if (!root || root.scopeKind !== 'TENANT' || root.ownerId !== action.ownerId || root.rootTaskId !== held.taskId
          || root.templateId !== 'crm-customer-renewal' || root.templateVersion !== 1 || root.confirmedInputHash !== action.goalHash
          || !plan || plan.contentHash !== action.planHash || requestFingerprint(plan.content) !== plan.contentHash) throw denied();
        const version = await tx.aiProposalVersion.findFirst({ where: { scopeId: held.scopeId, taskId: held.taskId,
          proposalId: held.proposalId, revision: held.proposalRevision }, select: { payload: true, payloadHash: true } });
        if (!version || proposals.fingerprintAiProposalDraft(version.payload) !== version.payloadHash) throw denied();
        const payload = version.payload as unknown as AiProposalPayloadDraft<string, string>;
        const proposed = payload.actions[0];
        if (payload.taskId !== held.taskId || payload.proposalId !== held.proposalId || payload.revision !== held.proposalRevision
          || payload.audience !== 'operator' || payload.scope.kind !== 'tenant' || payload.scope.tenantId !== action.tenantId
          || payload.atomicity !== 'single_action' || payload.actions.length !== 1 || proposed.actionId !== held.actionId
          || proposed.toolCode !== CRM_RENEWAL_AI_TOOL.code || proposed.toolVersion !== CRM_RENEWAL_AI_TOOL.version
          || proposed.target.resourceType !== (legacy ? 'crm.customer' : CRM_RENEWAL_PROPOSAL_TARGET)
          || proposed.target.resourceId !== action.customerId
          || proposed.target.version !== action.customerRevision || proposed.input.recordId !== action.command.operationId
          || proposed.input.revision !== action.planRevision || proposed.input.contentHash !== held.actionFingerprint
          || requestFingerprint(proposed.preview) !== requestFingerprint(proposed.input)) throw denied();
        if (purpose === 'execute') {
          const fence = await createPrismaGuiFenceStore({ db: tx, clock }).get(action.tenantId, held.taskId);
          if (fence && (fence.controlState !== 'active' || fence.activeOwnerSubjectId !== action.ownerId)) throw denied();
          if (legacy || !action.resultId || root.cancelRequestedAt || root.expiresAt <= clock() || root.planRevision !== action.planRevision) throw denied();
          // 旧槽位可能已开始但尚无收据。升级不能给同一责任动作再发一把执行钥匙。
          const previous = await tx.aiStep.findFirst({ where: { scopeId: held.scopeId, taskId: held.taskId,
            actionId: CRM_RENEWAL_AI_ACTION_ID }, select: { id: true } });
          if (previous) throw denied();
          await input.authority.revalidateSourcesOn(tx, structuredClone(action), held.scopeId);
        }
        return context;
      },
      async assertCommitted(tx, _action, resultRef) {
        const original = await receiptOn(tx);
        if (original.status !== 'recorded' || original.receipt.action !== 'created' || original.receipt.taskId !== resultRef) throw denied();
      }
    });
    return { held, action, effect, receiptOn };
  }
  return Object.freeze({
    async executeOn(native: Tx, original: HeldApprovalConsumptionInput, value: unknown) {
      const { held, action, effect } = bind(original, value);
      return withRequiredHeldAiTaskTransaction(transactions, native, { kind: 'task_control', taskId: held.taskId }, async () => {
        // 先读消费并固定根锁。RESERVED/unknown拒绝，null本身不构成重发许可。
        const recorded = await effect.recoverOn(native, action);
        if (recorded === null) await effect.authorizeOn(native, action);
        const result = await tasks.createOn(native, principal(action), action.customerId, action.command, {
          prepare: async tx => { if (recorded !== null) throw denied(); await effect.prepare(tx, action); },
          commit: (tx, receipt) => effect.commit(tx, action, receipt.taskId),
          replay: (tx, receipt) => effect.replayOn(tx, action, receipt.taskId)
        });
        return result;
      });
    },
    async recoverOn(native: Tx, original: HeldApprovalConsumptionInput, value: unknown) {
      const { held, action, effect, receiptOn } = bind(original, value);
      return withRequiredHeldAiTaskTransaction(transactions, native, { kind: 'task_control', taskId: held.taskId }, async () => {
        const resultRef = await effect.recoverOn(native, action), original = await receiptOn(native);
        if (resultRef === null && original.status === 'unavailable') return { status: 'unavailable' as const };
        if (original.status !== 'recorded' || original.receipt.taskId !== resultRef) throw denied();
        await effect.replayOn(native, action, resultRef);
        return original;
      });
    }
  });
}
