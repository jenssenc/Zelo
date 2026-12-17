/** Human consumer of original order/settings approvals. Never prepares a
 * proposal, claims a lease, continues a runner or writes Rental Core. */
import { z } from 'zod';
import type { PrismaClient } from '@prisma/client';
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import { AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION, AI_APPROVED_SETTINGS_DRAFT_VERSION,
  AI_MEMBER_NAME_TASK_APPROVAL, AI_PROPOSAL_DRAFT_VERSION, AI_TASK_DRAFT_VERSION, AI_TASK_PENDING_APPROVAL,
  AI_TASK_STORED_RECEIPT, isAiTaskPendingApproval, isAiTaskStoredReceipt, type AiTaskHumanReviewDraft,
  type AiTaskPendingApprovalDraft, type AiTaskPendingApprovalQueryDraft, type AiTaskReviewQueryDraft,
  type AiTaskHumanDecisionReceiptDraft, type AiTaskStoredDecisionDraft } from '@rental-os/shared';
import { AiTaskRepositoryError, type AiTaskRepository } from './ai-task.repository';
import type { AiTaskCredentialSource } from './task-current-action.authority';
import { PrismaTaskApplication } from './runner/prisma-task-application';
import { composeApprovedOrderHumanApproval } from './approval-execution/approved-order-human.composition';
import type { ControlledApprovedOrderDependencies } from './approval-execution/controlled-approved-order.composition';
import { approvalApplicationContract } from './approval-execution/approval-application-contracts';
import { composeApprovedSettingsApplication } from './approval-execution/approved-settings-application.composition';
import type { ApprovedSettingsApplicationDependencies } from './approval-execution/approved-settings-task.authority';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { resolveTaskCenterBusinessTarget, readTaskCenterOrderSelection } from './task-center-business.reader';
import { parseQuoteSelectionProof, validateQuoteSelectionResponse } from './task-request/quote-selection.validation';
import { PROFILE_NAME_TOOL_CODE } from './approval-execution/approved-profile-task.authority';
import type { TaskCenterOriginalOwnerHistory } from './task-center.composition';

const id = z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const standardApprovalTools: readonly string[] = ['rental.order.commit', 'tenant.notifications.commit'];
export const taskCenterReviewSchema = z.object({ taskId: id, runId: id, stepId: id }).strict();
export const taskCenterDecisionSchema = taskCenterReviewSchema.extend({ proposal: z.object({
  contractVersion: z.literal(AI_PROPOSAL_DRAFT_VERSION), proposalId: id,
  proposalRevision: z.number().int().min(1).max(4294967294),
  reviewedPayloadHash: z.string().regex(/^[a-f0-9]{64}$/u), decision: z.enum(['approve', 'reject']),
  reviewVersion: z.literal(AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION).optional()
}).strict() }).strict();
export const taskCenterStoredDecisionQuery = z.object({ view: z.literal(AI_TASK_STORED_RECEIPT.decision), taskId: id, proposalId: id,
  proposalRevision: z.number().int().min(1).max(AI_TASK_STORED_RECEIPT.revisionMax) }).strict();

/** Discover the original waiting Step, then let the registered proposal reader
 * prove that it still needs review. No timeline, payload export or write admission. */
export async function readTaskCenterPendingApproval(d: {
  db: Pick<PrismaClient, '$transaction'>;
  tasks: Pick<AiTaskRepository, 'resolveAccess'>;
  readStandard(target: AiTaskReviewQueryDraft): Promise<AiTaskHumanReviewDraft>;
  originalHistory?: TaskCenterOriginalOwnerHistory;
  clock?: () => Date;
}, query: AiTaskPendingApprovalQueryDraft, signal?: AbortSignal): Promise<AiTaskPendingApprovalDraft> {
  const { taskId, reference } = query;
  const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
  const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const live = () => { if (signal?.aborted) throw denied(); };
  const authorize = async () => {
    live();
    const metadata = await d.tasks.resolveAccess(taskId, 'read_metadata');
    const steps = await d.tasks.resolveAccess(taskId, 'read_step_terminal');
    live();
    if (metadata.bindingKey !== steps.bindingKey || steps.scope.kind !== 'WORKSPACE'
      || steps.actorKind !== 'USER' || steps.audience !== 'OPERATOR') throw denied();
    return { binding: steps.bindingKey, actorId: steps.actorId, where: { AND: [metadata.where, steps.where] } };
  };
  const readTarget = async (offer?: NonNullable<AiTaskPendingApprovalDraft['approval']>) => {
    const access = await authorize();
    return d.db.$transaction(async tx => {
      live();
      const task = await tx.aiTask.findFirst({ where: access.where, select: { id: true, scopeId: true, contractVersion: true,
        revision: true, sceneCode: true, sceneVersion: true, status: true, cancelRequestedAt: true } });
      if (!task || task.id !== taskId) throw denied();
      if (task.contractVersion !== AI_TASK_DRAFT_VERSION) throw unavailable();
      const memberScene = d.originalHistory?.scene;
      const profile = !!memberScene && task.sceneCode === memberScene.code && task.sceneVersion === memberScene.version;
      const basis = { binding: access.binding, task: { ...task, cancelRequestedAt: task.cancelRequestedAt?.toISOString() ?? null }, profile };
      if (task.status !== 'WAITING_CONFIRMATION' || task.cancelRequestedAt !== null)
        return { target: { ...basis, step: null }, pending: false };
      const rows = await tx.aiStep.findMany({ where: { scopeId: task.scopeId, taskId, status: 'RUNNING', effect: 'POSSIBLE',
        toolCode: { in: profile ? [PROFILE_NAME_TOOL_CODE] : [...standardApprovalTools] },
        run: { is: { status: 'RUNNING', actorKind: 'USER', actorId: access.actorId } } },
        select: { id: true, scopeId: true, taskId: true, runId: true, revision: true, actionId: true, requestFingerprint: true }, take: 2 });
      const [step] = rows;
      if (rows.length !== 1 || !step || step.scopeId !== task.scopeId || step.taskId !== taskId) throw unavailable();
      // A decision can close the proposal before the Task/Step advances. Read
      // its original head again while verifying the final Step locator.
      const pending = offer && offer.runId === step.runId && offer.stepId === step.id && offer.stepRevision === step.revision
        ? !!await tx.aiProposal.findFirst({ where: { id: offer.proposalId, taskId, scopeId: task.scopeId,
          status: 'PENDING_CONFIRMATION', currentRevision: null, versions: {
            none: { revision: { gt: offer.proposalRevision } },
            some: { revision: offer.proposalRevision, approvals: { none: {} },
              actions: { some: { actionId: step.actionId, requestFingerprint: step.requestFingerprint } },
              ...(offer.kind === 'standard' && { payloadHash: offer.reviewedPayloadHash }) },
          } }, select: { id: true } }) : false;
      return { target: { ...basis, step }, pending };
    }, { isolationLevel: prismaRuntime.TransactionIsolationLevel.RepeatableRead, maxWait: 2500, timeout: 5000 });
  };
  const { target: first } = await readTarget();
  const matches = (proposalId: string, proposalRevision: number) => !reference
    || proposalId === reference.proposalId && proposalRevision === reference.proposalRevision;
  let approval: AiTaskPendingApprovalDraft['approval'] = null;
  if (first.step) {
    const target = { taskId, runId: first.step.runId, stepId: first.step.id }, stepRevision = first.step.revision;
    const verifyTarget = (value: AiTaskReviewQueryDraft & { taskRevision: number }) => {
      live();
      if (value.taskId !== taskId || value.runId !== target.runId || value.stepId !== target.stepId
        || value.taskRevision !== first.task.revision) throw conflict();
    };
    if (first.profile) {
      if (!d.originalHistory?.readProfileApproval) throw unavailable();
      const value = await d.originalHistory.readProfileApproval({ ...target, view: AI_MEMBER_NAME_TASK_APPROVAL }, signal);
      verifyTarget(value);
      if (value.stepRevision !== stepRevision || value.approval && value.approval.view !== 'locator') throw conflict();
      if (value.approval && matches(value.approval.proposalId, value.approval.proposalRevision)) {
        const { proposalId, proposalRevision, expiresAt } = value.approval;
        approval = { kind: 'member_name', runId: target.runId, stepId: target.stepId, stepRevision, proposalId, proposalRevision, expiresAt };
      }
    } else {
      const value = await d.readStandard(target);
      verifyTarget(value);
      const { proposal } = value.review;
      const { proposalId, revision: proposalRevision } = proposal.payload;
      if (value.businessExecution !== 'not_attested' || proposal.payload.taskId !== taskId
        || proposal.payload.contractVersion !== AI_PROPOSAL_DRAFT_VERSION) throw unavailable();
      if (proposal.status === 'pending_confirmation' && matches(proposalId, proposalRevision)) {
        const expires = Math.min(Date.parse(proposal.payload.expiresAt),
          value.kind === 'order' ? Date.parse(value.review.deterministic.quoteExpiresAt) : Infinity);
        if (!Number.isFinite(expires)) throw unavailable();
        approval = { kind: 'standard', runId: target.runId, stepId: target.stepId, stepRevision, proposalId, proposalRevision,
          checkpointRef: value.checkpointRef, reviewedPayloadHash: proposal.payloadHash, expiresAt: new Date(expires).toISOString() };
      }
    }
  }
  const { target: last, pending } = await readTarget(approval ?? undefined);
  if (last.binding !== first.binding || (await authorize()).binding !== first.binding) throw denied();
  if (requestFingerprint(first) !== requestFingerprint(last)) throw conflict();
  const now = (d.clock ?? (() => new Date()))().getTime();
  if (!Number.isFinite(now)) throw unavailable();
  if (approval && (!pending || Date.parse(approval.expiresAt) <= now)) approval = null;
  const result = { view: query.view, taskId, contractVersion: AI_TASK_DRAFT_VERSION, taskRevision: last.task.revision,
    sceneCode: last.task.sceneCode, sceneVersion: last.task.sceneVersion, approval, execution: AI_TASK_PENDING_APPROVAL.execution };
  if (!isAiTaskPendingApproval(result, query)) throw unavailable();
  return result;
}

export interface TaskCenterApprovalDependencies {
  order: Omit<ControlledApprovedOrderDependencies, 'credentials'>;
  settings: Omit<ApprovedSettingsApplicationDependencies, 'credentials'>;
  decisions: { order: boolean; settings: boolean };
  /** The original selected-quote decision host owns its explicit admission.
   * The task center derives this selection from the owned native step. */
  selectedOrderDecision?: {
    decideSelectedProposal(request: { headers: { authorization?: unknown } }, value: unknown): Promise<unknown>;
    prepareTaskCenterApproval?(request: { headers: { authorization?: unknown } }, value: unknown,
      intent: 'explicit_decide' | 'explicit_continue', signal?: AbortSignal): Promise<void>;
  };
  settingsAdmission?: {
    prepareTaskCenterApproval?(request: { headers: { authorization?: unknown } }, value: unknown,
      intent: 'explicit_decide' | 'explicit_continue', signal?: AbortSignal): Promise<void>;
  };
}
/** Only explicit decisions/continuations enter domain admission. Each original
 * host selects its own currently owned step before its full policy authority. */
export async function prepareTaskCenterApprovalPolicies(d: TaskCenterApprovalDependencies, credentials: AiTaskCredentialSource,
  value: unknown, intent: 'explicit_decide' | 'explicit_continue', signal?: AbortSignal): Promise<void> {
  const order = d.decisions.order ? d.selectedOrderDecision?.prepareTaskCenterApproval?.bind(d.selectedOrderDecision) : undefined;
  const settings = d.decisions.settings ? d.settingsAdmission?.prepareTaskCenterApproval?.bind(d.settingsAdmission) : undefined;
  if (!order && !settings) return;
  const current = await credentials.current(), request = { headers: { authorization: current.authorization } };
  if (order) await order(request, value, intent, signal);
  if (settings) await settings(request, value, intent, signal);
}
export function composeTaskCenterApproval(d: TaskCenterApprovalDependencies, credentials: AiTaskCredentialSource,
  tasks: Pick<AiTaskRepository, 'resolveAccess'>, originalHistory?: TaskCenterOriginalOwnerHistory) {
  if (d.order.db !== d.settings.db || originalHistory && originalHistory.db !== d.order.db)
    throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const db = d.order.db;
  // Do not construct the other domain's dependencies for an unrelated step.
  const order = () => composeApprovedOrderHumanApproval({ ...d.order, credentials });
  const settings = () => composeApprovedSettingsApplication({ ...d.settings, credentials });
  const ownedTask = async (taskId: string) => {
    const access = structuredClone(await tasks.resolveAccess(taskId, 'read_step_terminal'));
    const task = structuredClone(await db.aiTask.findFirst({ where: access.where, select: {
      id: true, scopeId: true, revision: true, status: true, cancelRequestedAt: true, sceneCode: true, sceneVersion: true
    } }));
    if (!task || task.id !== taskId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    return { access, task };
  };
  const ownedStep = async (query: z.infer<typeof taskCenterReviewSchema>) => {
    const { access, task } = await ownedTask(query.taskId);
    const key = { scopeId: task.scopeId, taskId: query.taskId, runId: query.runId, id: query.stepId };
    const step = structuredClone(await db.aiStep.findFirst({ where: key, select: {
      id: true, scopeId: true, taskId: true, runId: true, actionId: true, toolCode: true,
      toolVersion: true, revision: true, status: true, inputRef: true, requestFingerprint: true, effect: true
    } }));
    const run = structuredClone(await db.aiRun.findFirst({ where: { scopeId: task.scopeId, taskId: query.taskId, id: query.runId },
      select: { id: true, taskId: true, scopeId: true, actorId: true, actorKind: true } }));
    if (!step || Object.entries(key).some(([k, v]) => step[k as keyof typeof step] !== v)
      || !run || run.scopeId !== task.scopeId || run.taskId !== query.taskId || run.id !== query.runId
      || run.actorId !== access.actorId || run.actorKind !== access.actorKind
      || !standardApprovalTools.includes(step.toolCode))
      throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
    return { access, task, step, kind: step.toolCode === 'rental.order.commit' ? 'order' as const : 'settings' as const };
  };
  const recheck = async (query: z.infer<typeof taskCenterReviewSchema>, before: Awaited<ReturnType<typeof ownedStep>>) => {
    const after = await ownedStep(query);
    if (before.access.bindingKey !== after.access.bindingKey) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    if (requestFingerprint({ task: before.task, step: before.step }) !== requestFingerprint({ task: after.task, step: after.step }))
      throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
  };
  const checkpoint = (query: z.infer<typeof taskCenterReviewSchema>) =>
    PrismaTaskApplication.readConfirmation({ db, tasks, clock: d.order.runnerClock }, query);
  const settingsReference = (taskId: string, reference: z.infer<typeof taskCenterDecisionSchema>['proposal']) => ({
    draftVersion: AI_APPROVED_SETTINGS_DRAFT_VERSION, taskId, proposalId: reference.proposalId,
    proposalRevision: reference.proposalRevision, reviewedPayloadHash: reference.reviewedPayloadHash
  });
  const decideOrder = async (query: z.infer<typeof taskCenterReviewSchema>, proposal: z.infer<typeof taskCenterDecisionSchema>['proposal']) => {
    if (!d.selectedOrderDecision) return order().decide(query.taskId, proposal);
    const target = await resolveTaskCenterBusinessTarget({ db }, tasks, query);
    // Older published action-input plans retain their existing authority. A
    // selected-quote failure cannot fall back to that different provenance.
    if (target.task.inputRef === null) return order().decide(query.taskId, proposal);
    const selected = await readTaskCenterOrderSelection(db, target);
    await selected.verify();
    const current = await credentials.current();
    const result = await d.selectedOrderDecision.decideSelectedProposal({ headers: { authorization: current.authorization } },
      { selection: selected.selection, proposal });
    const approval = validateQuoteSelectionResponse('AiHumanQuoteOrderDecisionResponseDraft', result, true).approval;
    if (approval.proposalId !== proposal.proposalId || approval.proposalRevision !== proposal.proposalRevision
      || approval.payloadHash !== proposal.reviewedPayloadHash || approval.decision !== (proposal.decision === 'approve' ? 'approved' : 'rejected'))
      throw Object.assign(new Error('AI_RESULT_UNKNOWN'), { code: 'AI_RESULT_UNKNOWN', retryable: false });
    return approval;
  };
  const read = async (value: unknown): Promise<AiTaskHumanReviewDraft> => {
    const query = taskCenterReviewSchema.parse(structuredClone(value)), before = await ownedStep(query);
    const wait = await checkpoint(query);
    if (before.kind === 'order') {
      const { proposal, deterministic, generatedText } = await order().readProposal(query.taskId, wait.proposal);
      const review = approvalApplicationContract('AiApprovalApplicationReviewDraft', {
        draftVersion: AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION, proposal, deterministic, generatedText
      }, true);
      const target = await resolveTaskCenterBusinessTarget({ db }, tasks, query);
      const selected = target.task.inputRef ? await readTaskCenterOrderSelection(db, target) : null;
      if (selected) await selected.verify();
      else await target.verify();
      await recheck(query, before);
      return { ...query, taskRevision: wait.taskRevision, checkpointRef: wait.checkpointRef,
        kind: 'order', review, ...(selected ? { selection: parseQuoteSelectionProof(selected.selection) } : {}),
        businessExecution: 'not_attested' };
    }
    const review = await settings().readProposal(settingsReference(query.taskId, { ...wait.proposal, decision: 'approve' }));
    await recheck(query, before);
    return { ...query, taskRevision: wait.taskRevision, checkpointRef: wait.checkpointRef,
      kind: 'settings', review, businessExecution: 'not_attested' };
  };
  const act = async (value: unknown, write: boolean, signal?: AbortSignal): Promise<AiTaskHumanDecisionReceiptDraft> => {
    const command = taskCenterDecisionSchema.parse(structuredClone(value)), { proposal, ...query } = command;
    // The explicit decision owns admission. Pure review/receipt reads never
    // enter this bridge, and the normal policy checks remain after it.
    if (write) await prepareTaskCenterApprovalPolicies(d, credentials, command, 'explicit_decide', signal);
    const before = await ownedStep(query);
    const { decision, reviewVersion, ...reference } = proposal;
    if (write) {
      if (before.kind === 'order' && decision === 'approve' && reviewVersion !== AI_APPROVAL_ORDER_REVIEW_DRAFT_VERSION)
        throw new AiTaskRepositoryError('AI_INVALID_INPUT');
      if (!d.decisions[before.kind]) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      const wait = await checkpoint(query);
      if (requestFingerprint(wait.proposal) !== requestFingerprint(reference)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
      if (before.kind === 'order') {
        const original = await order().readProposal(query.taskId, reference);
        // Match the existing selected-quote consumer: no independent enterprise
        // payer/qualification authority is available to this human host.
        if (original.facts.input.payload.bookingIdentity?.enterpriseContractAndPayer === true)
          throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      }
    }
    // Receipt reads do not require the old wait, an unexpired decision or the
    // server's new-decision gate. They still bind this exact owned step/action.
    const version = structuredClone(await db.aiProposalVersion.findFirst({ where: {
      scopeId: before.task.scopeId, taskId: query.taskId, proposalId: reference.proposalId, revision: reference.proposalRevision
    } }));
    const payload = version?.payload;
    const action = z.object({ actions: z.tuple([z.object({ actionId: z.string(), toolCode: z.string() }).passthrough()]) }).passthrough().safeParse(payload);
    if (!version || version.scopeId !== before.task.scopeId || version.taskId !== query.taskId
      || version.proposalId !== reference.proposalId || version.revision !== reference.proposalRevision
      || version.payloadHash !== reference.reviewedPayloadHash || requestFingerprint(payload) !== reference.reviewedPayloadHash
      || !action.success || action.data.actions[0].actionId !== before.step.actionId
      || action.data.actions[0].toolCode !== before.step.toolCode) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    await recheck(query, before);
    const receipt = before.kind === 'order'
      ? write ? { kind: 'recorded' as const, record: await decideOrder(query, proposal) }
        : await order().readReceipt(query.taskId, proposal)
      : await (async () => {
        const ref = settingsReference(query.taskId, proposal);
        const result = write ? await settings().decide({ ...ref, decision }) : await settings().readDecisionReceipt(ref);
        if (result.state !== 'recorded') return { kind: 'unknown' as const, retryable: false as const, nextAction: 'read_decision_receipt' as const };
        if (result.approval.decision !== (decision === 'approve' ? 'approved' : 'rejected'))
          throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
        return { kind: 'recorded' as const, record: result.approval };
      })();
    try { await recheck(query, before); }
    catch (error) {
      if (!write || error instanceof AiTaskRepositoryError && error.code === 'AI_ACCESS_DENIED') throw error;
      throw Object.assign(new Error('AI_RESULT_UNKNOWN'), { code: 'AI_RESULT_UNKNOWN', retryable: false, nextAction: 'read_decision_receipt' });
    }
    return { ...query, receipt: approvalApplicationContract('AiApprovalApplicationReceiptDraft', receipt, true), businessExecution: 'not_attested' };
  };
  const storedDecision = async (value: unknown, signal?: AbortSignal): Promise<AiTaskStoredDecisionDraft> => {
    const query = taskCenterStoredDecisionQuery.parse(value), { taskId, proposalId, proposalRevision } = query;
    const assertCurrent = () => { if (signal?.aborted) throw new AiTaskRepositoryError('AI_ACCESS_DENIED'); };
    const lookup = async () => {
      assertCurrent();
      const { access, task } = await ownedTask(taskId);
      assertCurrent();
      const rows = await db.aiApproval.findMany({ where: { scopeId: task.scopeId, taskId, proposalId, proposalRevision,
        actorKind: access.actorKind, actorId: access.actorId, audience: access.audience }, take: 2,
      select: { id: true, payloadHash: true, decision: true, proposalVersion: { select: {
        actions: { take: 2, select: { step: { select: { id: true, runId: true } } } }
      } } } });
      assertCurrent();
      const row = rows[0];
      if (rows.length > 1 || row && row.proposalVersion.actions.length !== 1) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      return { task, binding: access.bindingKey, row: row ?? null };
    };
    const before = await lookup(), candidate = before.row;
    let receipt: AiTaskStoredDecisionDraft['receipt'] = null;
    if (candidate) {
      const { step } = candidate.proposalVersion.actions[0];
      const decision = candidate.decision === 'APPROVED' ? 'approve' : candidate.decision === 'REJECTED' ? 'reject' : null;
      const exact = taskCenterDecisionSchema.safeParse({ taskId, runId: step.runId, stepId: step.id, proposal: {
        contractVersion: AI_PROPOSAL_DRAFT_VERSION, proposalId, proposalRevision, reviewedPayloadHash: candidate.payloadHash, decision } });
      if (!exact.success) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      // The row only locates evidence. The original domain still rechecks the
      // exact Step, immutable proposal digest, current object ACL and actor.
      const original = originalHistory && before.task.sceneCode === originalHistory.scene.code && before.task.sceneVersion === originalHistory.scene.version
        ? await originalHistory.readDecision({ taskId, runId: exact.data.runId, stepId: exact.data.stepId,
          proposalId, proposalRevision, payloadHash: candidate.payloadHash }, signal)
        : await act(exact.data, false).then(result => result.receipt.kind === 'recorded' ? result.receipt.record : null);
      if (!original || original.approvalId !== candidate.id || original.proposalId !== proposalId
        || original.proposalRevision !== proposalRevision || original.payloadHash !== candidate.payloadHash
        || original.decision !== (decision === 'approve' ? 'approved' : 'rejected')) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      receipt = { runId: exact.data.runId, stepId: exact.data.stepId, approvalId: original.approvalId,
        decision: original.decision, issuedAt: original.issuedAt };
    }
    const after = await lookup();
    if (before.binding !== after.binding) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    if (requestFingerprint(before) !== requestFingerprint(after)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    await credentials.current();
    assertCurrent();
    const result = { ...query, receipt };
    if (!isAiTaskStoredReceipt(result, query)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
    return result;
  };
  return Object.freeze({ review: read, storedDecision, decision: (value: unknown, signal?: AbortSignal) => act(value, true, signal),
    decisionReceipt: (value: unknown) => act(value, false) });
}
