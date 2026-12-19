/** Locate the retained model ancestor of one original selected-quote workflow.
 * Answer/selection/quote evidence identifies the exact parent, including after
 * the business Step ends. Approval and Core-result readers remain independent. */
import type { AiRun, AiStep, AiTask, AiTaskActionInput } from '@prisma/client';
import { AI_SCENE_REQUEST_DRAFT_VERSION, AI_TOOL_DRAFT_VERSION } from '@rental-os/shared';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
import { aiStepActionId } from './ai-step-registration.repository';
import type { AiOriginalSceneDependencies, composeAiOriginalScenes } from './scenes/original-scenes.composition';
import type { WorkbenchModelControlOrigin } from './workbench-model-control.contract';
import type { AiTaskRunnerPlan } from '@rental-os/platform-server/ai-runtime';
import { PrismaTaskInputRepository } from './task-input/prisma-task-input.repository';
import { PrismaQuoteSelectionRepository } from './task-request/prisma-quote-selection.repository';
import { parseQuoteSelectionProof, validateQuoteSelectionResponse } from './task-request/quote-selection.validation';
import { originalIdentityHash } from './task-request/original-request.authority';
import { resolveTaskCenterBusinessTarget, readTaskCenterOrderSelection } from './task-center-business.reader';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';

const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const same = (a: unknown, b: unknown) => requestFingerprint(a) === requestFingerprint(b);
type Scenes = Pick<ReturnType<typeof composeAiOriginalScenes>, 'requests' | 'tools'>;
type QuoteExecution = { task: AiTask; run: AiRun; steps: readonly AiStep[]; inputs: readonly AiTaskActionInput[];
  plan: AiTaskRunnerPlan; planHash: string; originRunId: string; lineage: WorkbenchModelControlOrigin };

async function readQuoteModelAncestor(input: AiOriginalSceneDependencies, scenes: Scenes,
  tasks: Pick<AiTaskRepository, 'resolveAccess'>, execution: QuoteExecution) {
  const { task, run, plan, lineage } = execution, dependencies = input.historySelection, clock = input.clock ?? (() => new Date());
  if (!dependencies) throw unavailable();
  if (task.sceneCode !== 'quote_clarification' || !task.inputRef || run.sequence < 2 || run.resourceOriginRunId !== execution.originRunId
    || !run.inputReceiptId || !lineage.continuation || lineage.control || !lineage.history.length
    || execution.steps.length !== 1 || execution.inputs.length !== 1 || plan.steps.length !== 1) throw denied();
  const step = execution.steps[0], frozen = execution.inputs[0], planned = plan.steps[0];
  const query = { taskId: task.id, runId: run.id, stepId: step.id };
  const target = await resolveTaskCenterBusinessTarget({ db: input.db }, tasks, query);
  const selected = await readTaskCenterOrderSelection(input.db, target), proof = parseQuoteSelectionProof(selected.selection);
  if (target.task.revision !== task.revision || target.task.status !== task.status
    || target.access.actorId !== task.ownerId || planned.registrationRef !== `quote-selection:${proof.selectionId}`
    || planned.toolCode !== 'rental.order.commit' || planned.toolVersion !== AI_TOOL_DRAFT_VERSION || planned.operation !== 'idempotent'
    || step.sequence !== 1
    || step.actionId !== aiStepActionId(target.access.scope, task.id, planned.registrationRef)
    || step.toolCode !== planned.toolCode || step.toolVersion !== planned.toolVersion || step.inputRef !== frozen.id
    || frozen.scopeId !== task.scopeId || frozen.taskId !== task.id || frozen.runId !== run.id
    || frozen.registrationRef !== planned.registrationRef || frozen.toolCode !== planned.toolCode || frozen.toolVersion !== planned.toolVersion
    || frozen.fingerprint !== step.requestFingerprint || frozen.fingerprint !== proof.inputHash
    || requestFingerprint(frozen.payload) !== frozen.fingerprint) throw denied();

  const original = await scenes.requests.readHistorical({ draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: task.inputRef });
  if (original.receipt.state === 'revoked' || original.receipt.contentHash !== task.inputHash
    || original.receipt.revision !== task.inputRevision || original.receipt.sceneCode !== task.sceneCode
    || original.receipt.sceneVersion !== task.sceneVersion) throw denied();
  const selections = new PrismaQuoteSelectionRepository({ ...input, ...dependencies, originals: scenes.requests });
  const selection = validateQuoteSelectionResponse('AiQuoteSelectionReceiptDraft', await selections.read({
    draftVersion: proof.draftVersion, originalInputRef: proof.originalInputRef, selectionId: proof.selectionId }));
  if (selection.taskId !== task.id || selection.runId !== run.id
    || selection.originalInputRef !== task.inputRef || selection.selectionId !== proof.selectionId
    || selection.inputHash !== frozen.fingerprint || selection.quoteId !== selected.quoteId) throw denied();

  // The consumed question names the display parent exactly, including its
  // result/input. Neither a newer model nor another selected quote can replace it.
  const key = { scopeId: task.scopeId, taskId: task.id };
  const answer = await input.db.aiTaskInputReceipt.findUnique({ where: { scopeId_taskId_id: { ...key, id: run.inputReceiptId } } });
  const question = answer && await input.db.aiTaskInputRequest.findUnique({ where: { scopeId_taskId_id: { ...key, id: answer.requestId } } });
  if (!answer || !question || question.status !== 'CONSUMED' || answer.id !== lineage.continuation.receiptId
    || answer.id !== lineage.history.at(-1)?.receiptId || question.inputHash !== lineage.continuation.inputHash
    || !same(answer.answers, lineage.continuation.answers)) throw denied();
  const receipt = await PrismaTaskInputRepository.receiptReader(input.db, tasks, clock).readSubmissionReference({
    taskId: task.id, requestId: question.id, expectedRevision: question.revision - 1, submissionKey: answer.submissionKey });
  if (receipt.state !== 'observed' || receipt.receiptId !== answer.id || receipt.runId !== run.id) throw denied();
  const displayRun = await input.db.aiRun.findFirst({ where: { ...key, id: question.runId } });
  if (!displayRun || displayRun.scopeId !== task.scopeId || displayRun.taskId !== task.id || displayRun.status !== 'SUCCEEDED'
    || displayRun.actorKind !== run.actorKind || displayRun.actorId !== run.actorId
    || displayRun.sequence + 1 !== run.sequence) throw denied();

  const quote = await scenes.tools.quote.recoverOriginal(`scene-answer:${task.inputRef}:${answer.id}`, originalIdentityHash(original.context));
  if (!['quoted', 'expired'].includes(quote.status) || quote.quotePersistence !== 'saved' || !quote.quote
    || quote.quote.id !== selection.quoteId || !same(quote.scope, original.context.scope)) throw denied();
  const provenance = { selection, receipt,
    execution: { planHash: execution.planHash, stepId: step.id, stepRevision: step.revision, status: step.status,
      effect: step.effect, resultRef: step.resultRef, inputId: frozen.id, inputHash: frozen.fingerprint,
      policyRevision: frozen.policyRevision, expiresAt: frozen.expiresAt.toISOString() },
    question: { id: question.id, revision: question.revision, requestHash: question.requestHash, runId: question.runId,
      inputId: question.inputRef, inputHash: question.inputHash, resultId: question.basisResultRef },
    answerHash: answer.answerHash, quote: quote.quote };
  await selected.verify();
  if ((await tasks.resolveAccess(task.id, 'read_step_terminal')).bindingKey !== target.access.bindingKey) throw denied();
  return { task, run, step, frozen, query, target, selected, selection, key, question, displayRun, quote, provenance };
}

/** The business workflow's current state is not a new model result. Preserve
 * its exact original answer, while the UI reads Core success independently.
 * No live approval, lease, model availability or quote renewal is required. */
export async function readConversationQuoteExecutionResult(input: AiOriginalSceneDependencies, scenes: Scenes,
  tasks: Pick<AiTaskRepository, 'resolveAccess'>, execution: QuoteExecution) {
  const origin = await readQuoteModelAncestor(input, scenes, tasks, execution);
  return { run: origin.displayRun, stepId: origin.question.stepId, inputId: origin.question.inputRef,
    resultId: origin.question.basisResultRef, proofHash: requestFingerprint({ version: 'conversation-quote-execution-display-1',
      ...origin.provenance }) };
}
