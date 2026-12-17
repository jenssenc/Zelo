/** Standard operator task observations, human decisions and explicit original
 * clarification/continuation. Current owner/action policies remain mandatory;
 * execution delegates to existing hosts, never another runner or ledger. */
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { Body, Controller, Header, HttpCode, HttpException, Inject, Post, Req } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { z } from 'zod';
import { AI_TASK_CENTER_HTTP_DRAFT, AI_TASK_CENTER_ENTRY_PERMISSIONS, AI_TASK_CENTER_HISTORY_READ_OPERATIONS, AI_TASK_STATUSES_DRAFT,
  AI_TASK_DRAFT_VERSION, AI_SCENE_REQUEST_DRAFT_VERSION, AI_QUOTE_SELECTION_DRAFT_VERSION,
  aiMemberNameTaskApprovalQuery, isAiTaskBusinessLocatorPage, isAiTaskBusinessLocatorQuery, isAiTaskPendingApprovalQuery, isAiTaskPendingInputQuery, isAiTaskProfileReceiptQuery,
  isAiTaskTerminalSteps, isAiTaskTerminalStepsQuery, isAiTaskOriginalGoalLabelQuery, isAiTaskOriginalGoalLabelPage,
  type AiTaskTerminalStepsQueryDraft, type AiTaskOriginalGoalLabelQueryDraft,
  type AiTaskModelObservationDraft, type AiTaskClientVisibleReportDraft,
  type AiWorkbenchModelControlObservation, type AiSceneRequestReadDraft } from '@rental-os/shared';
import type { PrismaClient } from '@prisma/client';
import { runWithRequestIdentity } from '@rental-os/platform-server/request-identity';
import { captureRentalInternalAuthority } from '@rental-os/rental-core/application-internal-authority';
import { ExecutionContextHost } from '@nestjs/core/helpers/execution-context-host';
import type { ApiAuthGuard } from './rental-adapters/api-auth.guard';
import { withTaskCenterTransactions, type TaskCenterTransactionDb, type TaskCenterTransactionDependencies } from './task-center-transactions';
import { AiTaskRepositoryError, aiTaskAccessFromContext } from './ai-task.repository';
import { aiStepActionId } from './ai-step-registration.repository';
import { aiTaskMetadataQuerySchema } from './ai-task-list.repository';
import { composePersistedTaskCenter, type TaskCenterOriginalOwnerHistory } from './task-center.composition';
import { TASK_CENTER_RELATION_NOT_CONFIGURED, TaskCenterRelationNotConfigured } from './task-center-related-reads';
import type { AiTaskCredentialSource } from './task-current-action.authority';
import { AiTaskCurrentIdentityAuthority } from './task-current-identity.authority';
import { originalIdentityHash } from './task-request/original-request.authority';
import { waitForTaskApplicationDependency } from './runner/prisma-task-application';
import { withRequestAbort } from './scenes/request-abort';
import { respondAiScene } from './scenes/original-scenes.controller';
import { readOriginalTaskModelProvenance } from './task-request/prisma-original-request.repository';
import { BudgetError } from './budget/budget.ports';
import type { TaskBudgetUsageDb } from './budget/task-budget-usage.reader';
import { PrismaTaskConfirmationHistoryReader } from './runner/prisma-task-confirmation-history.reader';
import { composeTaskCenterApproval, readTaskCenterPendingApproval, taskCenterReviewSchema, taskCenterDecisionSchema, taskCenterStoredDecisionQuery,
  type TaskCenterApprovalDependencies } from './task-center-approval.composition';
import { readTaskCenterBusiness, readTaskCenterBusinessLocators, type TaskCenterBusinessDependencies } from './task-center-business.reader';
import { continueTaskCenterOriginal, taskCenterContinueSchema, type TaskCenterContinuationDependencies } from './task-center-continuation.composition';
import { callAiTaskRunnerDependency, AiTaskRunnerError } from '@rental-os/platform-server/ai-runtime';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_TEXT_MODEL_STEP_CODE, AI_IMAGE_MODEL_STEP_CODE, AI_AUDIO_MODEL_STEP_CODE } from '@rental-os/platform-contracts/ai-task';
import { callTaskCenterInput, readStoredTaskCenterAnswer, taskCenterInputQuery, taskCenterInputAnswer, taskCenterInputReceipt,
  taskCenterStoredAnswerQuery, type TaskCenterInputDependencies } from './task-center-input.composition';
import { readTaskCenterStoredReceiptPage, taskCenterAnswerReceiptPageQuery, taskCenterDecisionReceiptPageQuery } from './task-center-stored-receipts.reader';
import { recordTaskVisibleObservation, type TaskVisibleObservationDependencies } from './observability/task-visible-observation.service';
import { validateAiTaskObservation } from './task-contract-validation';
import { isAiTaskPlanRead, isAiTaskPlanObservation, type AiTaskPlanReadDraft } from '@rental-os/platform-contracts/ai-task-plan';
import { hasTaskCenterGoalLabelDatabase, hasTaskCenterPlanDatabase, readTaskCenterGoalLabels, readTaskCenterPlans } from './task-center-plan.reader';
import { isAiTaskGoalVerificationRead, isAiTaskGoalVerification, type AiTaskGoalVerificationReadDraft } from '@rental-os/platform-contracts/ai-goal-verification';
import { hasTaskCenterGoalVerificationDatabase, readTaskCenterGoalVerification } from './task-center-goal-verification.reader';
import { validateAiOrderReadResponse, validateAiSceneSourceObservation } from './scenes/scene-observation-contracts';
import { conversationResponse } from './conversation-contract';
import { hasTaskModelObservationDb, readTaskModelObservation } from './model-input/task-model-observation.reader';
import { readTaskWorkspaceReference, type TaskWorkspaceDb } from './task-center-workspace.reader';
import { isAiTaskWorkspaceReference } from '@rental-os/shared';
import { AI_TASK_READ_RELATIONS, isAiTaskMetadataQuery, isAiTaskRelatedRead, type AiTaskMetadataQueryDraft } from '@rental-os/platform-contracts';
import { CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION } from '@rental-os/core-contracts/ai';

export const AI_NATIVE_TASK_CENTER_REQUESTS = Symbol('AI_NATIVE_TASK_CENTER_REQUESTS');
type Request = { headers: { authorization?: unknown }; body?: unknown } & Partial<Pick<IncomingMessage, 'aborted' | 'once' | 'removeListener'>>;
type Dependencies = Omit<Parameters<typeof composePersistedTaskCenter>[0], 'credentials' | 'usageDb' | 'db' | 'originalOwnerHistory'> & {
  db: Parameters<typeof composePersistedTaskCenter>[0]['db'] & Partial<TaskCenterTransactionDb & TaskWorkspaceDb & Pick<PrismaClient, 'aiTaskInputReceipt'>>;
  /** Same host Guard and original facts; omission is legacy-only. */
  guard?: Pick<ApiAuthGuard, 'canActivate'>;
  transactions?: TaskCenterTransactionDependencies;
  originalDb?: Pick<PrismaClient, 'aiTaskOriginalRequest'>;
  usageDb?: TaskBudgetUsageDb;
  visibleDb?: TaskVisibleObservationDependencies['db'];
  originalResults?: { readModelResult(request: Request, value: unknown): Promise<unknown>;
    readQuoteReceipt?(request: Request, value: AiSceneRequestReadDraft): Promise<unknown>;
    readClarifiedQuoteReceipt?(request: Request, value: import('@rental-os/shared').AiSceneModelAnswerQueryDraft): Promise<unknown>;
    readOrderAnswer?(request: Request, value: AiSceneRequestReadDraft): Promise<unknown>;
    reopenModelSource?(request: Request, value: unknown): Promise<unknown> };
  originalModelControls?: { readOperation(request: Request, value: { taskId: string; operationId: string }, signal?: AbortSignal): Promise<unknown>;
    readResult?(request: Request, value: { taskId: string; resultId: string }, signal?: AbortSignal): Promise<unknown> };
  humanApprovals?: TaskCenterApprovalDependencies;
  /** Trusted registration from an installed original scene. Only historical
   * handlers can obtain this request's bound read authority. */
  originalOwnerHistory?(credentials: AiTaskCredentialSource): TaskCenterOriginalOwnerHistory | undefined;
  business?: TaskCenterBusinessDependencies;
  continuation?: TaskCenterContinuationDependencies;
  originalInputs?: TaskCenterInputDependencies;
  selectedOrderCancellation?: { db: PrismaClient;
    settleUnstartedCancellation(request: Request, value: unknown, signal?: AbortSignal): Promise<unknown> };
};
const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const schemas = {
  visibleReport: z.custom<AiTaskClientVisibleReportDraft>(value => { try { validateAiTaskObservation('AiTaskClientVisibleReportDraft', value); return true; } catch { return false; } }),
  performance: z.object({ taskId: id.max(36), usageLimit: z.number().int().min(1).max(20), usageAfter: id.max(36).optional(), includeTaskFinancial: z.boolean().optional() }).strict(),
  usageSummary: z.object({ taskId: id.max(36) }).strict(),
  outcomes: z.object({ taskIds: z.array(id.max(36)).min(1).max(50).refine(ids => new Set(ids).size === ids.length) }).strict(),
  list: z.union([aiTaskMetadataQuerySchema, z.custom<AiTaskMetadataQueryDraft>(value => isAiTaskMetadataQuery(value) && !!value.relation)]),
  workspace: z.object({ taskId: id, relation: z.enum(AI_TASK_READ_RELATIONS).optional() }).strict(),
  plans: z.union([z.custom<AiTaskPlanReadDraft>(isAiTaskPlanRead), z.custom<AiTaskOriginalGoalLabelQueryDraft>(isAiTaskOriginalGoalLabelQuery)]),
  verification: z.custom<AiTaskGoalVerificationReadDraft>(isAiTaskGoalVerificationRead),
  snapshot: z.union([z.object({ taskId: id, relation: z.enum(AI_TASK_READ_RELATIONS).optional() }).strict(),
    z.custom<AiTaskTerminalStepsQueryDraft>(isAiTaskTerminalStepsQuery)]),
  events: z.object({ taskId: id, after: z.string().max(20).regex(/^(0|[1-9][0-9]*)$/u), limit: z.number().int().min(1).max(100) }).strict(),
  result: z.object({ taskId: id, resultId: id, includeModel: z.literal(true).optional(),
    step: z.object({ runId: id, stepId: id }).strict().optional() }).strict(),
  source: z.object({ taskId: id, resultId: id, source: z.object({ kind: z.enum(['order', 'knowledge']),
    index: z.number().int().min(0).max(4), referenceHash: z.string().regex(/^[a-f0-9]{64}$/u) }).strict() }).strict(),
  confirmation: z.object({ taskId: id.max(36), runId: id.max(36), stepId: id.max(36) }).strict(),
  review: z.union([taskCenterReviewSchema, aiMemberNameTaskApprovalQuery, z.custom(isAiTaskPendingApprovalQuery)]),
  business: z.union([taskCenterReviewSchema, z.custom(isAiTaskBusinessLocatorQuery), z.custom(isAiTaskProfileReceiptQuery)]),
  decision: taskCenterDecisionSchema, decisionReceipt: z.union([taskCenterDecisionSchema, taskCenterStoredDecisionQuery, taskCenterDecisionReceiptPageQuery]),
  continue: taskCenterContinueSchema,
  input: z.union([taskCenterInputQuery, z.custom(isAiTaskPendingInputQuery)]), resumeInput: taskCenterInputAnswer,
  inputReceipt: z.union([taskCenterInputReceipt, taskCenterStoredAnswerQuery, taskCenterAnswerReceiptPageQuery]),
  continueInput: taskCenterInputReceipt,
  stop: z.object({ taskId: id, expectedRevision: z.number().int().min(1).max(4294967294) }).strict(),
  stopReceipt: z.object({ taskId: id, expectedRevision: z.number().int().min(1).max(4294967294) }).strict(),
  usage: z.object({ taskId: id.max(36), limit: z.number().int().min(1).max(20), after: id.max(36).optional() }).strict()
};
const historyReadActions: ReadonlySet<keyof typeof schemas> = new Set(AI_TASK_CENTER_HISTORY_READ_OPERATIONS);
const modelObservation = z.object({ taskId: id, runId: id, resultId: id, sceneCode: z.enum(['order_explanation', 'opening_diagnosis', 'quote_clarification']),
  status: z.enum(['available', 'stale', 'unknown', 'failed']),
  text: z.object({ value: z.string().max(131072), trust: z.literal('unverified_model_text_not_execution_evidence') }).strict().nullable(),
  observedAt: z.string().datetime({ offset: true }), businessExecution: z.literal('not_inferred_from_model_result') }).passthrough();

export function composeRequestBoundTaskCenter(input: Dependencies) {
  const readOriginalResult = input.originalResults?.readModelResult.bind(input.originalResults);
  const call = async (request: Request, value: unknown, action: keyof typeof schemas, signal?: AbortSignal) => {
    const header = z.string().max(8192).regex(/^Bearer [A-Za-z0-9._~+/-]+=*$/u).safeParse(request?.headers?.authorization);
    if (!header.success) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    let command: unknown;
    try {
      command = structuredClone(value);
      const limit = ['resumeInput', 'inputReceipt', 'continueInput'].includes(action) ? 65536 : 8192;
      if (Buffer.byteLength(JSON.stringify(command) ?? '', 'utf8') > limit) throw Error();
    }
    catch { throw new AiTaskRepositoryError('AI_INVALID_INPUT'); }
    if (!schemas[action].safeParse(command).success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const locatorQuery = action === 'business' && isAiTaskBusinessLocatorQuery(command) ? command : undefined;
    const profileReceiptQuery = action === 'business' && isAiTaskProfileReceiptQuery(command) ? command : undefined;
    const profileApprovalQuery = action === 'review' ? aiMemberNameTaskApprovalQuery.safeParse(command) : undefined;
    const pendingApprovalQuery = action === 'review' && isAiTaskPendingApprovalQuery(command) ? command : undefined;
    const decisionPage = action === 'decisionReceipt' ? taskCenterDecisionReceiptPageQuery.safeParse(command) : undefined;
    const answerPage = action === 'inputReceipt' ? taskCenterAnswerReceiptPageQuery.safeParse(command) : undefined;
    const requestId = randomUUID();
    let active = true;
    const close = () => { active = false; };
    const credentials = { current: async () => {
      if (!active) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      return { authorization: header.data, requestId, audience: 'operator' as const };
    } };
    signal?.addEventListener('abort', close, { once: true });
    if (signal?.aborted) close();
    try {
      const work = async (activeSignal = signal) => {
        const internal = captureRentalInternalAuthority();
        return runWithRequestIdentity({}, async () => {
          if (internal) {
            if (!input.guard) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            const url = '/' + AI_TASK_CENTER_HTTP_DRAFT.basePath + '/' + AI_TASK_CENTER_HTTP_DRAFT[action];
            const guarded = { method: 'POST', url, originalUrl: url, headers: { authorization: header.data }, query: {}, body: command };
            if (await input.guard.canActivate(new ExecutionContextHost([guarded])) !== true) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
          }
          const consume = async () => {
        const identity = new AiTaskCurrentIdentityAuthority(input.auth, credentials, input.clock);
        const before = await identity.resolve();
        // Historical reads use their exact Task/action and original source
        // authorities below. Do not require a new-work entry permission for
        // those read-only handlers; every mutation keeps the existing gate.
        if (before.audience !== 'operator' || !('access' in before)
          || (!historyReadActions.has(action)
            && !AI_TASK_CENTER_ENTRY_PERMISSIONS.some(permission => hasEffectivePermission(before.access.permissions, permission))))
          throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
        const originalOwnerHistory = (profileReceiptQuery || profileApprovalQuery?.success || pendingApprovalQuery
          || ['list', 'workspace', 'snapshot', 'events', 'confirmation', 'decisionReceipt'].includes(action))
          ? input.originalOwnerHistory?.(credentials) : undefined;
        const root = composePersistedTaskCenter({ ...input, credentials, originalOwnerHistory,
          includeCancellation: action === 'stop' || action === 'stopReceipt' });
        let assertPerformancePolicy: (() => void) | undefined;
        const originalResult = async (query = schemas.result.parse(command)): Promise<AiTaskModelObservationDraft> => {
          if (!input.originalDb || !readOriginalResult) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const access = await root.tasks.resolveAccess(query.taskId, 'read_step_terminal');
          const task = structuredClone(await input.db.aiTask.findFirst({ where: access.where }));
          if (!task || !['order_explanation', 'opening_diagnosis', 'quote_clarification'].includes(task.sceneCode))
            throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const { step: exact, ...legacyQuery } = query;
          const readExactStep = async () => {
            if (!exact) return;
            const locator = { scopeId: task.scopeId, taskId: task.id, runId: exact.runId };
            const [step, artifact] = await Promise.all([
              input.db.aiStep.findFirst({ where: { ...locator, id: exact.stepId }, select: { id: true, scopeId: true, taskId: true,
                runId: true, revision: true, status: true,
                toolCode: true, resultRef: true, actionId: true, requestFingerprint: true } }),
              input.db.aiTaskResultArtifact.findFirst({ where: { ...locator, id: query.resultId, stepId: exact.stepId },
                select: { id: true, scopeId: true, taskId: true, runId: true, stepId: true, stepFingerprint: true, actionId: true } })
            ]);
            if (!step || !artifact || step.id !== exact.stepId || artifact.stepId !== step.id || artifact.id !== query.resultId
              || step.scopeId !== locator.scopeId || step.taskId !== locator.taskId || step.runId !== locator.runId
              || artifact.scopeId !== step.scopeId || artifact.taskId !== step.taskId || artifact.runId !== step.runId
              || step.resultRef !== artifact.id || step.actionId !== artifact.actionId
              || step.requestFingerprint !== artifact.stepFingerprint || !['SUCCEEDED', 'FAILED'].includes(step.status)
              || ![AI_TEXT_MODEL_STEP_CODE, AI_IMAGE_MODEL_STEP_CODE, AI_AUDIO_MODEL_STEP_CODE].some(code => code === step.toolCode))
              throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return requestFingerprint({ step, artifact });
          };
          if (exact && (await root.tasks.resolveAccess(query.taskId, 'read_metadata')).bindingKey !== access.bindingKey)
            throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
          const originalStep = exact ? await readExactStep() : undefined;
          // Task ID and result ID are lookup keys, not caller-selected original
          // input or permission. Use the stored immutable task provenance.
          const provenance = await readOriginalTaskModelProvenance(input.originalDb, task, { includeModelSelection: true });
          const original = { draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: provenance.inputRef };
          let observed: unknown;
          if (task.sceneCode === 'order_explanation' && input.originalResults?.readOrderAnswer) {
            const artifact = await input.db.aiTaskResultArtifact.findFirst({ where: { scopeId: task.scopeId,
              taskId: task.id, id: query.resultId }, select: { stepId: true, runId: true } });
            const step = artifact ? await input.db.aiStep.findFirst({ where: { scopeId: task.scopeId,
              taskId: task.id, runId: artifact.runId, id: artifact.stepId } }) : null;
            const answerActionId = aiStepActionId(access.scope, task.id, `scene-answer:${provenance.inputRef}`);
            if (step?.actionId === answerActionId) {
              const response = validateAiOrderReadResponse('readAnswer', await input.originalResults.readOrderAnswer(
                { headers: { authorization: header.data } }, original), original);
              const answer = response.result;
              if (answer.status === 'not_observed' || answer.resultId !== query.resultId || step.resultRef !== query.resultId
                || step.toolCode !== 'ai.model.text') throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
              observed = { taskId: task.id, runId: step.runId, resultId: query.resultId, sceneCode: task.sceneCode,
                status: answer.status, text: answer.status === 'available'
                  ? { value: answer.text, trust: 'unverified_model_text_not_execution_evidence' } : null,
                observedAt: answer.status === 'available' ? answer.snapshotObservedAt : (input.clock?.() ?? new Date()).toISOString(),
                sources: [], businessExecution: 'not_inferred_from_model_result' };
            }
          }
          if (observed === undefined && task.sceneCode === 'order_explanation' && input.originalModelControls?.readResult) {
            observed = await input.originalModelControls.readResult({ headers: { authorization: header.data } }, legacyQuery, activeSignal);
          }
          const result = modelObservation.safeParse(structuredClone(observed ?? await readOriginalResult(
            { headers: { authorization: header.data } }, { original, resultId: query.resultId })));
          if (!result.success || result.data.taskId !== query.taskId || result.data.resultId !== query.resultId || result.data.sceneCode !== task.sceneCode
            || exact && result.data.runId !== exact.runId
            || (result.data.status === 'available') !== (result.data.text !== null)
            || result.data.text && Buffer.byteLength(result.data.text.value, 'utf8') > 131072)
            throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const latestAccess = await root.tasks.resolveAccess(query.taskId, 'read_step_terminal');
          const latest = structuredClone(await input.db.aiTask.findFirst({ where: latestAccess.where }));
          if (!latest || task.revision !== latest.revision || access.bindingKey !== latestAccess.bindingKey
            || (await readOriginalTaskModelProvenance(input.originalDb, latest)).bindingHash !== provenance.bindingHash)
            throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
          const r = result.data;
          const sources: AiTaskModelObservationDraft['sources'] = [];
          if (r.status === 'available') {
            const references = z.object({ sources: z.array(z.record(z.unknown())).max(5).optional(),
              knowledge: z.object({ material: z.object({ sources: z.array(z.object({ source: z.record(z.unknown()) }).passthrough()).max(4) }).passthrough() }).passthrough().optional() })
              .passthrough().safeParse(r);
            if (!references.success) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            for (const [index, reference] of (references.data.sources ?? []).entries())
              sources.push({ kind: 'order', index, referenceHash: requestFingerprint(reference) });
            for (const [index, entry] of (references.data.knowledge?.material.sources ?? []).entries())
              sources.push({ kind: 'knowledge', index, referenceHash: requestFingerprint(entry.source) });
          }
          // Legacy hosts may not supply the original Invocation participant.
          // Missing optional metadata must not hide otherwise authorized text.
          const model = query.includeModel === true && hasTaskModelObservationDb(input.db) ? await readTaskModelObservation({ db: input.db, task, resultId: r.resultId, runId: r.runId,
            originalAuthorizationHash: provenance.authorizationHash, modelSelection: provenance.modelSelection,
            current: async () => {
              const currentAccess = await root.tasks.resolveAccess(query.taskId, 'read_step_terminal');
              const currentTask = await input.db.aiTask.findFirst({ where: currentAccess.where });
              if (!currentTask || currentAccess.bindingKey !== access.bindingKey || currentTask.revision !== task.revision
                || (await readOriginalTaskModelProvenance(input.originalDb!, currentTask)).bindingHash !== provenance.bindingHash)
                throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
            } }) : undefined;
          if (exact) {
            // The exact result port has its own business/source authorization.
            // Its separate locator must still name the same authorized Task
            // and retained terminal Step after that reader returns.
            if (!originalStep || await readExactStep() !== originalStep) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
            const metadata = await root.tasks.resolveAccess(query.taskId, 'read_metadata');
            const terminal = await root.tasks.resolveAccess(query.taskId, 'read_step_terminal');
            if (metadata.bindingKey !== access.bindingKey || terminal.bindingKey !== access.bindingKey)
              throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
            const same = await input.db.aiTask.findFirst({ where: metadata.where, select: { id: true, revision: true } });
            if (same?.id !== task.id || same.revision !== task.revision) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
          }
          return { contractVersion: AI_TASK_DRAFT_VERSION, taskId: r.taskId, runId: r.runId, resultId: r.resultId,
            sceneCode: r.sceneCode, status: r.status, text: r.text, sources, ...(model ? { model } : {}), observedAt: r.observedAt,
            businessExecution: r.businessExecution, execution: 'read_only_no_start_no_reconnect_side_effect' };
        };
        const originalSource = async () => {
          const query = schemas.source.parse(command), lookup = { taskId: query.taskId, resultId: query.resultId };
          const before = await originalResult(lookup), reference = query.source;
          const matches = (result: AiTaskModelObservationDraft) => result.status === 'available'
            && result.sources.some(source => source.kind === reference.kind && source.index === reference.index
              && source.referenceHash === reference.referenceHash);
          if (!matches(before)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          if (!input.originalDb || !input.originalResults?.reopenModelSource) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const access = await root.tasks.resolveAccess(query.taskId, 'read_step_terminal');
          const row = await input.db.aiTask.findFirst({ where: access.where });
          if (!row) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
          const original = await readOriginalTaskModelProvenance(input.originalDb, row);
          const sourceCommand = { original: { draftVersion: AI_SCENE_REQUEST_DRAFT_VERSION, inputRef: original.inputRef },
            resultId: query.resultId, sourceKind: reference.kind, sourceIndex: reference.index };
          const opened = validateAiSceneSourceObservation(await input.originalResults.reopenModelSource(
            { headers: { authorization: header.data } }, structuredClone(sourceCommand)), sourceCommand);
          if (opened.resultId !== query.resultId || opened.sourceIndex !== reference.index
            || requestFingerprint(opened.reference) !== reference.referenceHash) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          // Text/JSON are inert source data, never rich HTML, a route or tool instructions.
          const content = opened.sourceKind === 'knowledge'
            ? { format: 'text' as const, value: opened.source.text }
            : { format: 'json' as const, value: JSON.stringify(opened.source) };
          if (typeof content.value !== 'string' || Buffer.byteLength(content.value, 'utf8') > 65536)
            throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const after = await originalResult(lookup);
          if (!matches(after) || after.runId !== before.runId || after.text?.value !== before.text?.value)
            throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          return { contractVersion: AI_TASK_DRAFT_VERSION, ...lookup, runId: after.runId, source: reference,
            observedAt: after.observedAt, content: { ...content, trust: 'source_data_not_instructions' as const },
            execution: 'read_only_no_start_no_reconnect_side_effect' as const };
        };
        const confirmationHistory = async () => {
          const query = schemas.confirmation.parse(command);
          if (originalOwnerHistory) {
            // Choose the installed domain by its persisted scene, never by a
            // client-supplied tool or page flag. The domain rechecks its ACL.
            const access = aiTaskAccessFromContext(before, query.taskId, input.clock?.() ?? new Date());
            const selected = await input.db.aiTask.findFirst({ where: { ...access.where,
              sceneCode: originalOwnerHistory.scene.code, sceneVersion: originalOwnerHistory.scene.version }, select: { id: true } });
            if (selected?.id === query.taskId) {
              if (!originalOwnerHistory.readProfileConfirmation) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
              return originalOwnerHistory.readProfileConfirmation(query, activeSignal);
            }
          }
          return new PrismaTaskConfirmationHistoryReader(input.db, root.tasks).read(query);
        };
        const approvalAction = async () => {
          const standard = () => {
            const registered = input.humanApprovals;
            if (!registered || registered.order.db !== input.db) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return { approvals: composeTaskCenterApproval(registered, credentials, root.tasks, originalOwnerHistory), db: registered.order.db };
          };
          if (pendingApprovalQuery) return readTaskCenterPendingApproval({ db: input.db, tasks: root.tasks, originalHistory: originalOwnerHistory,
            clock: input.clock, readStandard: target => standard().approvals.review(target) }, pendingApprovalQuery, activeSignal);
          if (profileApprovalQuery?.success) {
            if (!originalOwnerHistory?.readProfileApproval) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return originalOwnerHistory.readProfileApproval(profileApprovalQuery.data, activeSignal);
          }
          const { approvals, db } = standard();
          if (action === 'review') return approvals.review(command);
          if (action === 'decision') return approvals.decision(command, activeSignal);
          if (decisionPage?.success) return readTaskCenterStoredReceiptPage({ db, tasks: root.tasks,
            query: decisionPage.data, readReceipt: selection => approvals.storedDecision(selection, activeSignal), signal: activeSignal });
          const stored = taskCenterStoredDecisionQuery.safeParse(command);
          return stored.success ? approvals.storedDecision(stored.data, activeSignal) : approvals.decisionReceipt(command);
        };
        const originalStop = async () => {
          const query = schemas.stop.parse(command);
          if (!root.cancellation) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const access = await root.tasks.resolveAccess(query.taskId, 'read_metadata');
          const task = await input.db.aiTask.findFirst({ where: access.where });
          if (!task) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
          const readCancellation = async () => {
            const result = z.object({ taskId: id, expectedRevision: z.number().int(),
              status: z.enum(['observed', 'not_observed']), cancellation: z.literal('request_not_rollback'),
              snapshot: z.object({ revision: z.number().int().min(1), status: z.enum(AI_TASK_STATUSES_DRAFT) }).passthrough(),
              automaticRetry: z.literal(false), remoteCancellation: z.literal('not_attested') }).passthrough()
              .safeParse(await root.cancellation!.read(query));
            if (!result.success || result.data.taskId !== query.taskId || result.data.expectedRevision !== query.expectedRevision)
              throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return result.data;
          };
          if (action === 'stop') {
            const transition = await root.tasks.resolveAccess(query.taskId, 'transition_task');
            if (transition.bindingKey !== access.bindingKey) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
            // 原请求已落库时沿其事件续办，保持原修订定位和当前动作权限。
            // 新请求的 CAS、审计和取消状态仍由原仓储原子提交。
            if ((await readCancellation()).status !== 'observed') {
              try { await root.cancellation.request(query); }
              catch (error) {
                if (!(error instanceof AiTaskRepositoryError) || error.code !== 'AI_REVISION_CONFLICT') throw error;
                // 另一个同请求可能已提交。核对原事件后才能认定冲突发生在提交前。
                if ((await readCancellation()).status !== 'observed') throw error;
              }
            }
          }
          try {
            const result = await readCancellation();
            if (action === 'stop' && result.status !== 'observed') throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
            if (action === 'stop' && result.snapshot.status === 'cancel_requested'
              && task.sceneCode === 'quote_clarification' && task.inputRef && input.selectedOrderCancellation) {
              const cancellation = input.selectedOrderCancellation;
              if (!Object.is(cancellation.db, input.db)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
              const runs = await cancellation.db.aiRun.findMany({ where: { scopeId: task.scopeId, taskId: task.id,
                actorKind: access.actorKind, actorId: access.actorId }, orderBy: { sequence: 'desc' }, take: 2 });
              const run = runs[0];
              if (run && runs[1]?.sequence === run.sequence) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
              if (run) {
                const key = { scopeId: task.scopeId, taskId: task.id, runId: run.id };
                const selections = await cancellation.db.aiTaskQuoteSelection.findMany({ where: { ...key,
                  originalRequestId: task.inputRef, ownerKind: access.actorKind, ownerId: access.actorId,
                  audience: access.audience }, take: 2 });
                if (selections.length > 1) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
                if (selections[0] && !await cancellation.db.aiTaskRunPlan.findFirst({ where: key })) {
                  // The original selected host checks absence and consumed-answer
                  // lineage under the Task lock. The completed model prefix and
                  // original charges stay intact, with no plan or lease minted here.
                  await cancellation.settleUnstartedCancellation({ headers: { authorization: header.data } }, {
                    selection: { draftVersion: AI_QUOTE_SELECTION_DRAFT_VERSION, originalInputRef: task.inputRef,
                      taskId: task.id, runId: run.id, selectionId: selections[0].id, inputHash: selections[0].inputHash },
                    expectedRevision: result.snapshot.revision
                  }, activeSignal);
                }
              }
            }
            const latest = await root.tasks.resolveAccess(query.taskId, 'read_metadata');
            if (access.bindingKey !== latest.bindingKey) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
            return { ...query, status: result.status, cancellation: 'request_not_rollback' as const,
              automaticRetry: false as const, remoteCancellation: 'not_attested' as const, budgetRelease: 'not_attempted' as const };
          } catch (error) {
            if (error instanceof AiTaskRepositoryError && error.code === 'AI_ACCESS_DENIED') throw error;
            if (action === 'stop') throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
            throw error;
          }
        };
        const business = (query: unknown = command) => {
          if (!input.business || input.business.db !== input.db) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          return readTaskCenterBusiness(input.business, input.humanApprovals?.settings, credentials, root.tasks,
            { headers: { authorization: header.data } }, query, input.clock);
        };
        const readBusiness = () => {
          if (profileReceiptQuery) {
            if (!originalOwnerHistory?.readProfileReceipt) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return originalOwnerHistory.readProfileReceipt(profileReceiptQuery, activeSignal);
          }
          if (!locatorQuery) return business();
          if (!input.business || input.business.db !== input.db) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          return readTaskCenterBusinessLocators({ db: input.db, tasks: root.tasks, taskId: locatorQuery.taskId,
            readReceipt: business, signal: activeSignal });
        };
        const continueOriginal = () => {
          if (!input.continuation || input.continuation.db !== input.db || !input.humanApprovals) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          return continueTaskCenterOriginal(input.continuation, input.humanApprovals, credentials, root.tasks,
            { headers: { authorization: header.data } }, command, activeSignal);
        };
        const originalInput = () => {
          if (!input.originalDb || !input.originalInputs) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const dependencies = { db: { aiTask: input.db.aiTask, aiTaskOriginalRequest: input.originalDb.aiTaskOriginalRequest,
            aiTaskInputReceipt: input.db.aiTaskInputReceipt }, original: input.originalInputs, tasks: root.tasks, credentials, clock: input.clock };
          const request = { headers: { authorization: header.data } };
          if (answerPage?.success) return readTaskCenterStoredReceiptPage({ db: dependencies.db, tasks: root.tasks,
            query: answerPage.data, readReceipt: selection => readStoredTaskCenterAnswer(dependencies, request, selection, activeSignal), signal: activeSignal });
          const stored = action === 'inputReceipt' ? taskCenterStoredAnswerQuery.safeParse(command) : undefined;
          if (stored?.success) return readStoredTaskCenterAnswer(dependencies, request, stored.data, activeSignal);
          return callTaskCenterInput(dependencies, request, command,
            action as 'input' | 'resumeInput' | 'inputReceipt' | 'continueInput', activeSignal);
        };
        const clientVisibleSource = async (report: AiTaskClientVisibleReportDraft): Promise<string | null> => {
              const access = await root.tasks.resolveAccess(report.taskId, 'read_step_terminal');
              const task = await input.db.aiTask.findFirst({ where: access.where });
              if (!task) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
              if (report.trigger === 'original_model_start') {
                if (!input.originalDb || (await readOriginalTaskModelProvenance(input.originalDb, task)).inputRef !== report.originKey)
                  throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
              }
              let control: AiWorkbenchModelControlObservation | undefined;
              if (report.trigger === 'original_model_control') {
                if (report.surface !== 'task_center' || report.kind !== 'text' || report.source.kind !== 'model_result')
                  throw new AiTaskRepositoryError('AI_INVALID_INPUT');
                if (!input.originalModelControls) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
                const reference = { taskId: report.taskId, operationId: report.originKey };
                control = conversationResponse('model-control-read', await input.originalModelControls.readOperation(
                  { headers: { authorization: header.data } }, reference, activeSignal), reference) as AiWorkbenchModelControlObservation;
                if (control.status !== 'available') return null;
                if (control.taskId !== report.taskId || control.operationId !== report.originKey
                  || control.runId !== report.runId || control.resultId !== report.source.resultId)
                  throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
              }
              if (report.source.kind === 'model_result') {
                const result = await originalResult({ taskId: report.taskId, resultId: report.source.resultId });
                if (result.status !== 'available' || result.runId !== report.runId || !result.text?.value.trim())
                  return null;
              } else {
                if (!input.humanApprovals || input.humanApprovals.order.db !== input.db) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
                const result = await composeTaskCenterApproval(input.humanApprovals, credentials, root.tasks).review({
                  taskId: report.taskId, runId: report.runId, stepId: report.source.stepId });
                if (result.review.proposal.payload.proposalId !== report.source.proposalId
                  || result.review.proposal.payload.revision !== report.source.proposalRevision
                  || !['pending_confirmation', 'confirmed'].includes(result.review.proposal.status))
                  return null;
              }
              return requestFingerprint({ taskId: report.taskId, runId: report.runId, source: report.source,
                ...(control ? { originalControl: control } : {}) });
        };
        const result = action === 'visibleReport' ? await (async () => {
          if (!input.visibleDb || !Object.is(input.db, input.visibleDb)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          return recordTaskVisibleObservation({ db: input.visibleDb, tasks: root.tasks, clock: input.clock,
            sourceBinding: clientVisibleSource
          }, command, activeSignal);
        })() : action === 'performance'  ? await (async () => {
          if (!root.performance) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          const captured = await root.performance.capture(schemas.performance.parse(command), clientVisibleSource);
          assertPerformancePolicy = captured.assertCurrentPolicy;
          return captured.value;
        })() : action === 'outcomes' ? await (async () => {
          if (!root.performance) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
          return root.performance.sample(schemas.outcomes.parse(command));
        })() : ['input', 'resumeInput', 'inputReceipt', 'continueInput'].includes(action) ? await originalInput()
          : action === 'stop' || action === 'stopReceipt' ? await originalStop() : action === 'continue' ? await continueOriginal() : action === 'business' ? await readBusiness() : ['review', 'decision', 'decisionReceipt'].includes(action) ? await approvalAction() : action === 'list' ? await (async () => {
            const query = schemas.list.parse(command);
            return 'relation' in query && query.relation ? root.related.list(query) : root.list.readPage(query);
          })()
          : action === 'workspace' ? await (async () => {
            const query = schemas.workspace.parse(command);
            if (query.relation) {
              const task = await root.related.metadata(query.taskId, query.relation);
              // Related readers receive no other member's conversation/admission.
              return { referenceVersion: CORE_AI_TASK_WORKSPACE_REFERENCE_VERSION, taskId: task.taskId,
                sceneCode: task.sceneCode, sceneVersion: task.sceneVersion, conversation: null,
                execution: 'read_only_no_start_no_dispatch' as const };
            }
            return readTaskWorkspaceReference(input.db, root.tasks, query.taskId);
          })() : action === 'plans' ? await (async () => {
            if (!input.originalDb || !Object.is(input.db, input.originalDb)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            const query = schemas.plans.parse(command);
            if ('view' in query) {
              if (!hasTaskCenterGoalLabelDatabase(input.db)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
              return readTaskCenterGoalLabels(input.db, root.tasks, query, input.clock, activeSignal);
            }
            if (!hasTaskCenterPlanDatabase(input.db)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return readTaskCenterPlans(input.db, root.tasks, query.taskId, input.clock);
          })() : action === 'verification' ? await (async () => {
            if (!input.originalDb || !Object.is(input.db, input.originalDb) || !hasTaskCenterGoalVerificationDatabase(input.db))
              throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
            return readTaskCenterGoalVerification(input.db, root.tasks, schemas.verification.parse(command).taskId,
              { model: query => originalResult(query), business,
                ...(input.originalResults?.readQuoteReceipt ? { quote: query => input.originalResults!.readQuoteReceipt!({ headers: { authorization: header.data } }, query) } : {}),
                ...(input.originalResults?.readClarifiedQuoteReceipt ? { clarifiedQuote: query => input.originalResults!.readClarifiedQuoteReceipt!({ headers: { authorization: header.data } }, query) } : {}),
              }, input.clock, activeSignal);
          })() : action === 'snapshot'
          ? await (async () => { const query = schemas.snapshot.parse(command);
            if ('view' in query) return root.events.readTerminalSteps(query);
            return query.relation ? root.related.detail(query.taskId, query.relation) : root.events.readSnapshot({ taskId: query.taskId }, true);
          })() : action === 'events' ? await root.events.readPage(command)
            : action === 'result' ? await originalResult() : action === 'source' ? await originalSource() : action === 'confirmation'
              ? await confirmationHistory() : await (async () => {
              if (!root.usage) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
              try { return action === 'usageSummary' ? await root.usage.summary(command) : await root.usage.read(command); }
              catch (error) {
                if (!(error instanceof BudgetError)) throw error;
                throw new AiTaskRepositoryError(error.code === 'FORBIDDEN' ? 'AI_ACCESS_DENIED' : error.code === 'INVALID'
                  ? 'AI_INVALID_INPUT' : error.code === 'PENDING_RECONCILIATION' ? 'AI_REVISION_CONFLICT' : 'AI_RESOURCE_UNAVAILABLE');
              }
            })();
        if (!active || originalIdentityHash(await identity.resolve()) !== originalIdentityHash(before))
          throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
        assertPerformancePolicy?.();
        return structuredClone(result);
          };
          const run = () => {
            // Registered read handlers retain the verified host request and
            // each original reader's own policy and snapshot. The execution
            // participant requires new-work dependencies even before a write
            // transaction starts. Do not require it for history or receipts;
            // the host still decides which exact receipt forms it admits.
            if (historyReadActions.has(action)) return consume();
            const parsed = command as { taskId?: string; submission?: { taskId?: string }; reference?: { taskId?: string } };
            const taskId = parsed.taskId ?? parsed.submission?.taskId ?? parsed.reference?.taskId;
            return withTaskCenterTransactions(input.transactions, input.db, credentials, taskId, consume);
          };
          // Only the original Guard above can satisfy the single-use bridge. It
          // resumes the selected stores, never a copied or client-provided identity.
          return internal ? internal.runVerified(run) : consume();
        });
      };
      if (action === 'decision') {
        try { return await callAiTaskRunnerDependency(work, 20000, 'task_center_explicit_decision', signal); }
        catch (error) {
          if (error instanceof AiTaskRunnerError && ['AI_RESULT_UNKNOWN', 'AI_RUN_LIMIT'].includes(error.code))
            throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
          throw error;
        }
      }
      if (!['continue', 'resumeInput', 'continueInput'].includes(action)) return await waitForTaskApplicationDependency(work, action === 'stop' || action === 'visibleReport', signal);
      try { return await callAiTaskRunnerDependency(work, 120000, 'task_center_original_continue', signal); }
      catch (error) {
        if (error instanceof AiTaskRunnerError && ['AI_RESULT_UNKNOWN', 'AI_RUN_LIMIT'].includes(error.code))
          throw new AiTaskRunnerError('AI_RESULT_UNKNOWN');
        throw error;
      }
    } finally { close(); signal?.removeEventListener('abort', close); }
  };
  return Object.freeze({ list: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'list', signal),
    workspace: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'workspace', signal),
    plans: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'plans', signal),
    verification: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'verification', signal),
    snapshot: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'snapshot', signal),
    events: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'events', signal),
    result: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'result', signal),
    source: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'source', signal),
    stop: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'stop', signal),
    stopReceipt: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'stopReceipt', signal),
    usage: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'usage', signal),
    usageSummary: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'usageSummary', signal),
    visibleReport: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'visibleReport', signal),
    performance: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'performance', signal),
    outcomes: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'outcomes', signal),
    review: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'review', signal),
    decision: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'decision', signal),
    decisionReceipt: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'decisionReceipt', signal),
    business: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'business', signal),
    continue: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'continue', signal),
    input: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'input', signal),
    resumeInput: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'resumeInput', signal),
    inputReceipt: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'inputReceipt', signal),
    continueInput: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'continueInput', signal),
    confirmation: (request: Request, value: unknown, signal?: AbortSignal) => call(request, value, 'confirmation', signal) });
}

@Controller(AI_TASK_CENTER_HTTP_DRAFT.basePath)
export class AiTaskCenterController {
  constructor(@Inject(AI_NATIVE_TASK_CENTER_REQUESTS) private readonly center: ReturnType<typeof composeRequestBoundTaskCenter>) {}
  private respond(request: Request, value: unknown, action: keyof typeof schemas) {
    const read = () => withRequestAbort(request, async signal => {
      const result = await this.center[action](request, value, signal);
      if (action === 'list') return validateAiTaskObservation('AiTaskMetadataPageDraft', result);
      if (action === 'business' && isAiTaskBusinessLocatorQuery(value) && !isAiTaskBusinessLocatorPage(result, value.taskId))
        throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      if (action === 'workspace' && !isAiTaskWorkspaceReference(result, schemas.workspace.parse(value).taskId))
        throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      if (action === 'plans') {
        const query = schemas.plans.parse(value);
        if (!('view' in query ? isAiTaskOriginalGoalLabelPage(result, query) : isAiTaskPlanObservation(result, query.taskId)))
          throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      }
      if (action === 'verification' && !isAiTaskGoalVerification(result, schemas.verification.parse(value).taskId))
        throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      if (action === 'snapshot') {
        const query = schemas.snapshot.parse(value);
        if ('view' in query) {
          if (!isAiTaskTerminalSteps(result, query)) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
          return result;
        }
        const { taskId, relation } = query;
        if (!relation) return validateAiTaskObservation('AiTaskSnapshotDraft', result);
        if (!isAiTaskRelatedRead(result, taskId, relation)) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      }
      if (action === 'events') return validateAiTaskObservation('AiTaskEventsObservationDraft', result);
      if (action === 'usageSummary') return validateAiTaskObservation('AiTaskBudgetUsageSummaryDraft', result);
      if (action === 'visibleReport') return validateAiTaskObservation('AiTaskClientVisibleReceiptDraft', result);
      if (action === 'performance') return validateAiTaskObservation('AiTaskPerformanceObservationDraft', result);
      if (action === 'outcomes') return validateAiTaskObservation('AiTaskOutcomeSampleDraft', result);
      return result;
    });
    if (action === 'list' || action === 'workspace' || action === 'snapshot') return read().catch(error => {
      // Keep the old status and code. Only a proven missing registration can
      // carry this extra reason; an ordinary 404 is never configuration evidence.
      if (error instanceof TaskCenterRelationNotConfigured)
        throw new HttpException({ code: error.code, reason: TASK_CENTER_RELATION_NOT_CONFIGURED, retryable: false }, 404);
      return respondAiScene(() => { throw error; });
    });
    return respondAiScene(read,
      action === 'decision' || action === 'decisionReceipt' ? 'read_decision_receipt' : action === 'stop' ? 'read_stop_receipt' : action === 'continue' ? 'read_original_business' : 'reconcile');
  }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.list) @HttpCode(200) @Header('Cache-Control', 'no-store')
  list(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'list'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.workspace) @HttpCode(200) @Header('Cache-Control', 'no-store')
  workspace(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'workspace'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.plans) @HttpCode(200) @Header('Cache-Control', 'no-store')
  plans(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'plans'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.verification) @HttpCode(200) @Header('Cache-Control', 'no-store')
  verification(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'verification'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.snapshot) @HttpCode(200) @Header('Cache-Control', 'no-store')
  snapshot(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'snapshot'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.events) @HttpCode(200) @Header('Cache-Control', 'no-store')
  events(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'events'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.result) @HttpCode(200) @Header('Cache-Control', 'no-store')
  result(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'result'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.source) @HttpCode(200) @Header('Cache-Control', 'no-store')
  source(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'source'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.stop) @HttpCode(200) @Header('Cache-Control', 'no-store')
  stop(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'stop'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.stopReceipt) @HttpCode(200) @Header('Cache-Control', 'no-store')
  stopReceipt(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'stopReceipt'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.usage) @HttpCode(200) @Header('Cache-Control', 'no-store')
  usage(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'usage'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.usageSummary) @HttpCode(200) @Header('Cache-Control', 'no-store')
  usageSummary(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'usageSummary'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.visibleReport) @HttpCode(200) @Header('Cache-Control', 'no-store')
  visibleReport(@Req() request: Request, @Body() _value: unknown) { return this.respond(request, request.body, 'visibleReport'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.performance) @HttpCode(200) @Header('Cache-Control', 'no-store')
  performance(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'performance'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.outcomes) @HttpCode(200) @Header('Cache-Control', 'no-store')
  outcomes(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'outcomes'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.confirmation) @HttpCode(200) @Header('Cache-Control', 'no-store')
  confirmation(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'confirmation'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.review) @HttpCode(200) @Header('Cache-Control', 'no-store')
  review(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'review'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.decision) @HttpCode(200) @Header('Cache-Control', 'no-store')
  decision(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'decision'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.decisionReceipt) @HttpCode(200) @Header('Cache-Control', 'no-store')
  decisionReceipt(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'decisionReceipt'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.business) @HttpCode(200) @Header('Cache-Control', 'no-store')
  business(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'business'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.continue) @HttpCode(200) @Header('Cache-Control', 'no-store')
  continue(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'continue'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.input) @HttpCode(200) @Header('Cache-Control', 'no-store')
  input(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'input'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.resumeInput) @HttpCode(200) @Header('Cache-Control', 'no-store')
  resumeInput(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'resumeInput'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.inputReceipt) @HttpCode(200) @Header('Cache-Control', 'no-store')
  inputReceipt(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'inputReceipt'); }
  @Post(AI_TASK_CENTER_HTTP_DRAFT.continueInput) @HttpCode(200) @Header('Cache-Control', 'no-store')
  continueInput(@Req() request: Request, @Body() value: unknown) { return this.respond(request, value, 'continueInput'); }
}
