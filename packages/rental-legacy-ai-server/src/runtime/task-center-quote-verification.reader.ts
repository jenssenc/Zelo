/** Verify a saved Core quote through its original request/answer operation.
 * Database reads locate metadata only; the existing receipt ports validate
 * the answer, original owner, Run lineage, Core quote and current ACL. No
 * candidate adoption, quote creation, model call or Task transition occurs. */
import type { PrismaClient } from '@prisma/client';
import { AI_SCENE_REQUEST_DRAFT_VERSION, validateAiSceneQuoteHttpResponse,
  type AiSceneModelAnswerQueryDraft, type AiSceneRequestReadDraft } from '@rental-os/shared';
import { aiTaskOriginalGoalPlan, aiTaskOriginalGoalSpec, type AiTaskPlanObservationDraft } from '@rental-os/platform-contracts/ai-task-plan';
import type { AiGoalCriterionEvidenceDraft, AiGoalCriterionVerificationDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
import { parseStoredOriginalRequest } from './task-request/original-request.validation';

type Database = Pick<PrismaClient, 'aiTask' | 'aiTaskOriginalRequest' | 'aiTaskInputRequest' | 'aiTaskInputReceipt'>;
export interface TaskCenterQuoteVerificationReads {
  quote?(original: AiSceneRequestReadDraft): Promise<unknown>;
  clarifiedQuote?(query: AiSceneModelAnswerQueryDraft): Promise<unknown>;
}
export function hasTaskCenterQuoteVerificationDatabase(db: Partial<Database>): db is Database {
  return typeof db.aiTask?.findFirst === 'function' && typeof db.aiTaskOriginalRequest?.findFirst === 'function'
    && typeof db.aiTaskInputRequest?.findFirst === 'function' && typeof db.aiTaskInputReceipt?.findUnique === 'function';
}
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const changed = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
type Access = Awaited<ReturnType<AiTaskRepository['resolveAccess']>>;

export async function readTaskCenterQuoteVerification(db: Database, access: Access, plans: AiTaskPlanObservationDraft,
  criterionId: string, reads: TaskCenterQuoteVerificationReads, signal?: AbortSignal): Promise<AiGoalCriterionVerificationDraft> {
  const taskId = plans.task.taskId, goal = aiTaskOriginalGoalSpec(plans), plan = aiTaskOriginalGoalPlan(plans);
  const item = (state: AiGoalCriterionVerificationDraft['state']): AiGoalCriterionVerificationDraft => ({ criterionId, state, evidence: null });
  const check = () => { if (signal?.aborted) throw unavailable(); };
  const metadata = async () => {
    check();
    const task = await db.aiTask.findFirst({ where: access.where });
    if (!task || !goal || !plan || task.id !== taskId || task.inputRef !== goal.source.inputRef
      || task.inputRevision !== goal.source.inputRevision || task.inputHash !== goal.source.inputHash
      || task.sceneCode !== 'quote_clarification' || task.scopeKind !== 'WORKSPACE' || task.ownerKind !== 'USER') throw unavailable();
    if (task.revision !== plans.task.revision || task.eventCursor.toString() !== plans.task.cursor
      || task.status.toLowerCase() !== plans.task.status) throw changed();
    const row = await db.aiTaskOriginalRequest.findFirst({ where: { id: task.inputRef, scopeId: task.scopeId,
      ownerKind: task.ownerKind, ownerId: task.ownerId, audience: task.audience } });
    if (!row || row.id !== task.inputRef || row.scopeId !== task.scopeId || row.ownerId !== task.ownerId
      || row.ownerKind !== task.ownerKind || row.audience !== task.audience || row.sceneCode !== task.sceneCode
      || row.sceneVersion !== task.sceneVersion || row.revision !== task.inputRevision || row.contentHash !== task.inputHash
      || row.erasedAt || row.status !== 'STORED') throw unavailable();
    const request = parseStoredOriginalRequest(row);
    if (request.sceneCode !== 'quote_clarification' || request.input.deliverable === undefined) throw unavailable();
    // waitingTaskRevision comes from the original Task transition. Locate the
    // latest question, never a convenient older successful quote or answer.
    const key = { scopeId: task.scopeId, taskId };
    const question = await db.aiTaskInputRequest.findFirst({ where: key, orderBy: { waitingTaskRevision: 'desc' },
      select: { id: true, runId: true, revision: true, status: true, waitingTaskRevision: true, planHash: true } });
    const answer = question?.status === 'CONSUMED' ? await db.aiTaskInputReceipt.findUnique({
      where: { scopeId_taskId_requestId: { ...key, requestId: question.id } },
      select: { id: true, requestId: true, submissionKey: true, planHash: true, consumedAt: true, consumedTaskRevision: true },
    }) : null;
    check();
    return { original: { draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: row.id },
      source: { inputRef: row.id, inputRevision: row.revision, inputHash: row.contentHash },
      humanGoal: request.input.kind === 'quote_goal', question, answer,
      fingerprint: hash({ scopeId: task.scopeId, taskId, inputRef: task.inputRef, inputRevision: task.inputRevision,
        inputHash: task.inputHash, question, answer: answer ? { ...answer, consumedAt: answer.consumedAt?.toISOString() ?? null } : null }) };
  };
  const before = await metadata(), last = plans.runs.at(-1)!;
  const stable = async () => { if ((await metadata()).fingerprint !== before.fingerprint) throw changed(); };
  let source: Extract<AiGoalCriterionEvidenceDraft, { kind: 'original_input_core_receipt' }>['source'];
  let original: typeof before.source;
  let result: import('@rental-os/shared').AiCoreQuotePreviewResultDraft;
  if (before.question) {
    const questionRun = plans.runs.find(run => run.runId === before.question!.runId);
    if (!questionRun || before.question.waitingTaskRevision > plans.task.revision) throw unavailable();
    const modelRuns = plan!.graph.nodes.filter(node => node.disposition !== 'superseded' && node.tool.code === 'ai.model.text')
      .map(node => plans.runs.find(run => run.runId === node.binding.runId)?.sequence ?? Number.MAX_SAFE_INTEGER);
    if (modelRuns.some(sequence => sequence > questionRun.sequence) || before.question.status === 'PENDING') {
      await stable(); return item('pending');
    }
    if (!before.answer || before.question.revision < 2 || before.answer.requestId !== before.question.id
      || before.answer.planHash !== before.question.planHash || !before.answer.consumedAt) { await stable(); return item('unknown'); }
    if (!reads.clarifiedQuote) throw unavailable();
    const reference = { taskId, requestId: before.question.id, expectedRevision: before.question.revision - 1,
      submissionKey: before.answer.submissionKey };
    const receipt = await reads.clarifiedQuote({ original: before.original, reference }); check();
    if (!validateAiSceneQuoteHttpResponse('AiSceneModelQuoteReceiptResponseDraft', receipt)) throw unavailable();
    if (!('result' in receipt)) { await stable(); return item('unknown'); }
    if (receipt.receipt.taskId !== taskId || receipt.receipt.requestId !== reference.requestId
      || receipt.receipt.receiptId !== before.answer.id || !plans.runs.some(run => run.runId === receipt.receipt.runId)) throw unavailable();
    // A genuinely unplanned human successor may await this explicit quote.
    // An unrelated later Run cannot borrow its predecessor's receipt.
    if (last.plan.state !== 'observed' && last.runId !== receipt.receipt.runId) { await stable(); return item('pending'); }
    source = { kind: 'original_answer', requestId: reference.requestId, expectedRevision: reference.expectedRevision,
      submissionKey: reference.submissionKey, receiptId: receipt.receipt.receiptId, runId: receipt.receipt.runId };
    original = { inputRef: receipt.original.inputRef, inputRevision: receipt.original.revision, inputHash: receipt.original.contentHash };
    result = receipt.result;
  } else {
    if (before.humanGoal || last.plan.state !== 'observed') { await stable(); return item('pending'); }
    if (!reads.quote) throw unavailable();
    const receipt = await reads.quote(before.original); check();
    if (!validateAiSceneQuoteHttpResponse('AiOriginalQuoteReceiptResponseDraft', receipt)) throw unavailable();
    source = { kind: 'original_request' };
    original = { inputRef: receipt.original.inputRef, inputRevision: receipt.original.revision, inputHash: receipt.original.contentHash };
    result = receipt.result;
  }
  if (hash(original) !== hash(before.source) || result.scope.tenantId !== access.scope.tenantId
    || result.scope.workspaceId !== access.scope.workspaceId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  await stable(); check();
  if (!result.quote || result.quotePersistence !== 'saved' || !['quoted', 'expired'].includes(result.status))
    return item(result.quotePersistence === 'unknown' ? 'unknown' : 'unavailable');
  // Expiry changes usability for a new order, not the fact that the exact quote
  // was saved. Preserve its immutable expiry and all original amount/version
  // fields in this proof; no current price or amount is calculated here.
  const receiptHash = hash({ original, source, scope: result.scope, quote: result.quote, quotePersistence: result.quotePersistence });
  return { criterionId, state: 'verified', evidence: { kind: 'original_input_core_receipt', ...original, source, receiptHash,
    resource: { coreId: 'rental', resourceType: 'quote', resourceId: result.quote.id } } };
}
