/** Rental adapter for the platform's original-input draft delivery. Pricing,
 * quote authority and full original answer provenance stay in the Core host;
 * Task/Run transitions and resource/event checks belong to the public runtime. */
import type { Prisma, PrismaClient } from '@prisma/client';
import type { AiSceneRequestReceiptDraft, AiTaskInputReceiptObservationDraft, RentalQuoteSnapshotV1 } from '@rental-os/shared';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { completeOriginalInputDeliveryIn, readOriginalInputDeliveryCompletion,
  type AiTaskOriginalInputDelivery } from '@rental-os/ai-native-server/task-transitions';
import { AiTaskRepositoryError, type AiTaskRepository } from '../ai-task.repository';
import { rentalTaskTransactions } from '../task-transaction-authority';
import { readTaskModelRunOrigin } from '../task-input/prisma-task-input.repository';
import { parseStoredOriginalRequest } from '../task-request/original-request.validation';

type Tasks = Pick<AiTaskRepository, 'resolveAccess'>;
type Answer = Extract<AiTaskInputReceiptObservationDraft, { state: 'observed' }>;
type Basis = { original: AiSceneRequestReceiptDraft; answer: Answer; quoteId: string };
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const witness = ({ original, answer, quoteId }: Basis) => ({ version: 'saved-quote-delivery-1',
  inputRef: original.inputRef, inputRevision: original.revision, inputHash: original.contentHash,
  requestId: answer.requestId, receiptId: answer.receiptId, runId: answer.runId, quoteId });
const delivery = ({ original, answer, quoteId }: Basis): AiTaskOriginalInputDelivery => ({
  taskId: answer.taskId, expectedRevision: answer.taskRevision,
  source: { inputRef: original.inputRef, inputRevision: original.revision, inputHash: original.contentHash },
  requestId: answer.requestId, receiptId: answer.receiptId, runId: answer.runId,
  criterionId: 'original-quote-saved', capability: { coreId: 'rental', id: 'rental.quote.prepare' },
  evidencePolicy: 'original-saved-quote', operationRef: `scene-answer:${original.inputRef}:${answer.receiptId}`, resultRef: quoteId,
});

export async function completeSavedQuoteIn(native: Prisma.TransactionClient, tasks: Tasks,
  original: AiSceneRequestReceiptDraft, answer: Answer, quote: Readonly<RentalQuoteSnapshotV1>,
  revalidateQuote: () => Promise<void>) {
  if (!quote.id) throw unavailable();
  // The surrounding Core participant enters before Auth/Tenant/Workspace locks,
  // using the same body-codec view. This call cannot acquire it late or nest a transaction.
  return completeOriginalInputDeliveryIn(native, { transactions: rentalTaskTransactions, tasks,
    delivery: delivery({ original, answer, quoteId: quote.id }), verifier: {
      assertCurrentDelivery: async tx => {
        if (tx !== native) throw unavailable();
        await revalidateQuote();
      },
      async assertOriginalEvidence(tx, context) {
        const { access, scopeId, originRunId, runSequence } = context;
        if (access.scope.kind !== 'WORKSPACE' || access.actorKind !== 'USER' || access.audience !== 'OPERATOR'
          || quote.tenantId !== access.scope.tenantId || context.sceneCode !== 'quote_clarification'
          || context.sceneCode !== original.sceneCode || context.sceneVersion !== original.sceneVersion) throw denied();
        const stored = await tx.aiTaskOriginalRequest.findFirst({ where: { id: original.inputRef, scopeId,
          ownerKind: access.actorKind, ownerId: access.actorId, audience: access.audience } });
        if (!stored) throw denied();
        const request = parseStoredOriginalRequest(stored);
        if (request.sceneCode !== 'quote_clarification' || request.input.deliverable !== 'saved_quote') throw denied();
        const lineage = await readTaskModelRunOrigin(tx, access, { scopeId, taskId: answer.taskId, runId: answer.runId,
          originRunId, registrationRef: `scene-model:${original.inputRef}`, includeHistory: true });
        if (lineage.continuation?.receiptId !== answer.receiptId || lineage.history.length !== runSequence - 1) throw denied();
      },
    } });
}

/** Original event observation only; a saved quote alone never completes a Task.
 * Receipt reads can recover a lost response without repeating the quote write. */
export async function readSavedQuoteCompletion(db: Pick<PrismaClient, 'aiTask' | 'aiRun' | 'aiTaskEvent'>,
  tasks: Tasks, basis: Basis): Promise<boolean> {
  if (await readOriginalInputDeliveryCompletion(db, tasks, delivery(basis))) return true;
  // Historical Rental witness stays readable without backfilling or retrying Core work.
  const access = await tasks.resolveAccess(basis.answer.taskId, 'read_metadata');
  const task = await db.aiTask.findFirst({ where: access.where });
  if (!task || task.id !== basis.answer.taskId || task.inputRef !== basis.original.inputRef
    || task.inputHash !== basis.original.contentHash || task.inputRevision !== basis.original.revision) throw denied();
  const key = { scopeId: task.scopeId, taskId: task.id };
  const event = await db.aiTaskEvent.findFirst({ where: { ...key, taskRevision: basis.answer.taskRevision + 1, type: 'task.transition' } });
  const run = await db.aiRun.findFirst({ where: { ...key, id: basis.answer.runId } });
  const value = event?.payload as { data?: { from?: string; to?: string; reason?: string }; savedQuoteDelivery?: unknown;
    initiator?: { actorKind?: string; actorId?: string } } | undefined;
  const observed = !!event && task.status === 'SUCCEEDED' && task.revision === basis.answer.taskRevision + 1
    && task.eventCursor === event.cursor && run?.status === 'SUCCEEDED' && run.inputReceiptId === basis.answer.receiptId
    && value?.data?.from === 'running' && value.data.to === 'succeeded' && value.data.reason === 'completed'
    && value.initiator?.actorKind === access.actorKind && value.initiator.actorId === access.actorId
    && value.savedQuoteDelivery !== undefined && hash(value.savedQuoteDelivery) === hash(witness(basis));
  const closing = await db.aiTask.findFirst({ where: access.where });
  if (!closing || closing.status !== task.status || closing.revision !== task.revision || closing.eventCursor !== task.eventCursor
    || closing.inputRef !== task.inputRef || closing.inputHash !== task.inputHash || closing.inputRevision !== task.inputRevision) throw conflict();
  if ((await tasks.resolveAccess(task.id, 'read_metadata')).bindingKey !== access.bindingKey) throw denied();
  return observed;
}
