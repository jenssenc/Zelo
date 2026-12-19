/** Exact owned Task -> original turn -> immutable conversation capability.
 * Metadata only; archive/deletion never cancels Task or grants a new round.
 * No executable path, body, credential or current-model dependency is read. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { CoreAiConversationBindingSchema, CoreAiConversationPresetSchema } from '@rental-os/core-contracts/ai';
import { AI_TASK_DRAFT_VERSION, AI_TASK_WORKSPACE_REFERENCE_VERSION, type AiTaskWorkspaceReferenceDraft } from '@rental-os/shared';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
type ConversationStore = Pick<PrismaClient, 'aiConversationTurn' | 'aiConversation'>;
export type TaskWorkspaceDb = Pick<PrismaClient, 'aiTask'> & Partial<ConversationStore>;
const taskFields = { id: true, scopeId: true, scopeKind: true, ownerId: true, ownerKind: true, audience: true, archivedAt: true,
  contractVersion: true, sceneCode: true, sceneVersion: true, revision: true, status: true,
  inputRef: true, inputHash: true, inputRevision: true } satisfies Prisma.AiTaskSelect;
const turnFields = { id: true, scopeId: true, ownerId: true, originalRequestId: true, conversationId: true, admissionKey: true,
  capabilityCode: true, capabilityVersion: true } satisfies Prisma.AiConversationTurnSelect;
const conversationFields = { id: true, scopeId: true, ownerId: true, deletedAt: true, status: true, capabilityCode: true,
  capabilityVersion: true, coreAiBinding: true } satisfies Prisma.AiConversationSelect;
const unavailable = () => new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
function conversationStore(db: TaskWorkspaceDb): ConversationStore | undefined {
  const { aiConversationTurn, aiConversation } = db;
  // Older TaskCenter hosts may have original Task metadata without a
  // conversation reader. Partially wired or failing readers are errors.
  if (aiConversationTurn === undefined && aiConversation === undefined) return undefined;
  if (typeof aiConversationTurn?.findMany !== 'function' || typeof aiConversation?.findFirst !== 'function') throw unavailable();
  return { aiConversationTurn, aiConversation };
}

export async function readTaskWorkspaceReference(db: TaskWorkspaceDb, tasks: Pick<AiTaskRepository, 'resolveAccess'>,
  taskId: string): Promise<AiTaskWorkspaceReferenceDraft> {
  const access = await tasks.resolveAccess(taskId, 'read_metadata');
  const read = async () => {
    let task;
    try { task = await db.aiTask.findFirst({ where: access.where, select: taskFields }); }
    catch { throw unavailable(); }
    if (!task || task.id !== taskId || task.ownerKind !== 'USER' || task.ownerId !== access.actorId || task.audience !== 'OPERATOR'
      || task.scopeKind !== access.scope.kind || task.archivedAt !== null || task.contractVersion !== AI_TASK_DRAFT_VERSION)
      throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    let target: AiTaskWorkspaceReferenceDraft['conversation'] = null;
    const store = task.inputRef ? conversationStore(db) : undefined;
    let turns: Prisma.AiConversationTurnGetPayload<{ select: typeof turnFields }>[];
    try {
      turns = store && task.inputRef ? await store.aiConversationTurn.findMany({ where: { scopeId: task.scopeId,
        ownerId: task.ownerId, originalRequestId: task.inputRef }, take: 2, select: turnFields }) : [];
    } catch { throw unavailable(); }
    if (turns.length > 1) throw unavailable();
    const turn = turns[0];
    let conversation: Prisma.AiConversationGetPayload<{ select: typeof conversationFields }> | null = null;
    if (turn && store) {
      if (turn.scopeId !== task.scopeId || turn.ownerId !== task.ownerId || turn.originalRequestId !== task.inputRef
        || turn.capabilityCode !== task.sceneCode || turn.capabilityVersion !== task.sceneVersion)
        throw unavailable();
      try {
        conversation = await store.aiConversation.findFirst({ where: { id: turn.conversationId, scopeId: task.scopeId,
          ownerId: task.ownerId, deletedAt: null, status: { in: ['active', 'archived'] } }, select: conversationFields });
      } catch { throw unavailable(); }
      if (conversation && (conversation.id !== turn.conversationId || conversation.scopeId !== task.scopeId
        || conversation.ownerId !== task.ownerId || conversation.deletedAt !== null || !['active', 'archived'].includes(conversation.status)))
        throw unavailable();
      if (conversation?.coreAiBinding != null) {
        const parsed = CoreAiConversationBindingSchema.safeParse(conversation.coreAiBinding);
        if (!parsed.success) throw unavailable();
        const binding = parsed.data;
        if (binding.subjectId !== task.ownerId || binding.audience !== 'operator' || binding.tenantId !== access.scope.tenantId
          || conversation.capabilityCode !== turn.capabilityCode || conversation.capabilityVersion !== turn.capabilityVersion)
          throw unavailable();
        target = { conversationId: conversation.id, admissionKey: turn.admissionKey,
          capabilityPreset: CoreAiConversationPresetSchema.parse({ coreId: binding.coreId, presetId: binding.presetId,
            templateVersion: binding.templateVersion, templateDigest: binding.templateDigest }) };
      }
    }
    const projection: AiTaskWorkspaceReferenceDraft = { referenceVersion: AI_TASK_WORKSPACE_REFERENCE_VERSION,
      taskId, sceneCode: task.sceneCode, sceneVersion: task.sceneVersion, conversation: target, execution: 'read_only_no_start_no_dispatch' };
    return { projection, hash: requestFingerprint({ task, storeAvailable: !!store, turn: turn ?? null, conversation }) };
  };
  const before = await read(), current = await tasks.resolveAccess(taskId, 'read_metadata');
  if (current.bindingKey !== access.bindingKey) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const after = await read();
  if (after.hash !== before.hash) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  if ((await tasks.resolveAccess(taskId, 'read_metadata')).bindingKey !== access.bindingKey)
    throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  return after.projection;
}
