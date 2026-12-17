/** Reads for the installed ordinary-name scene. History is independent of
 * current approval eligibility. Neither path approves, continues or executes. */
import { AI_MEMBER_NAME_TASK_APPROVAL, AI_TASK_DRAFT_VERSION, AI_TASK_PROFILE_RECEIPT, AI_TOOL_DRAFT_VERSION,
  aiMemberNameTaskApprovalObservation, isAiTaskProfileReceipt, type AiMemberNameTaskApprovalObservation,
  type AiMemberNameTaskApprovalQuery, type AiTaskProfileReceiptDraft, type AiTaskProfileReceiptQueryDraft,
  type AiTaskReviewQueryDraft } from '@rental-os/shared';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepository } from './ai-task.repository';
import { composeApprovedProfileApplication } from './approval-execution/approved-profile-application.composition';
import { ApprovedProfileTaskAuthority, PROFILE_NAME_TOOL_CODE, profileConflict, profileDenied, profileUnavailable,
  type ApprovedProfileApplicationDependencies } from './approval-execution/approved-profile-task.authority';
import { PrismaApprovedProfileParticipant } from './approval-execution/prisma-approved-profile.participant';
import { ApprovedProfileResultUnknownError } from './profile/approved-profile-change.ports';
import { ApprovedProfileRouteAuthority } from './profile/approved-profile-route.authority';
import { PrismaTaskApplication } from './runner/prisma-task-application';
import { PrismaTaskConfirmationHistoryReader } from './runner/prisma-task-confirmation-history.reader';
import { composeOriginalProfileReadAuthority } from './scenes/profile-original-read.authority';
import type { TaskCenterOriginalDecisionReference, TaskCenterOriginalOwnerHistory } from './task-center.composition';

export function composeTaskCenterProfileHistory(d: ApprovedProfileApplicationDependencies, decisionEnabled = false): TaskCenterOriginalOwnerHistory {
  const authority = composeOriginalProfileReadAuthority(d);
  const tasks = new AiTaskRepository(d.db, authority, d.clock);
  const original = composeApprovedProfileApplication({ ...d, originalReadAuthority: authority });
  const clock = d.clock ?? (() => new Date());
  const assertCurrent = (signal?: AbortSignal) => { if (signal?.aborted) throw profileDenied(); };
  const basis = async (taskId: string, signal?: AbortSignal, reference?: Readonly<{ runId: string; stepId: string }>) => {
    assertCurrent(signal);
    const access = await tasks.resolveAccess(taskId, 'read_step_terminal');
    const task = await d.db.aiTask.findFirst({ where: access.where, select: { id: true, scopeId: true, revision: true, status: true,
      eventCursor: true, inputRef: true, inputHash: true, inputRevision: true, archivedAt: true, cancelRequestedAt: true } });
    if (!task || task.id !== taskId || !task.inputRef || !task.inputHash || task.inputRevision !== 1 || task.archivedAt !== null
      || access.scope.kind !== 'WORKSPACE' || access.actorKind !== 'USER' || access.audience !== 'OPERATOR') throw profileDenied();
    const key = { taskId, scopeId: task.scopeId };
    const [run, steps] = await Promise.all([
      d.db.aiRun.findFirst({ where: { ...key, sequence: 1 }, select: { id: true, taskId: true, scopeId: true, sequence: true,
        actorId: true, actorKind: true, revision: true, status: true } }),
      d.db.aiStep.findMany({ where: { ...key, ...(reference ? { id: reference.stepId, runId: reference.runId } : { toolCode: PROFILE_NAME_TOOL_CODE }) },
        select: { id: true, taskId: true, scopeId: true, runId: true, actionId: true, toolCode: true, toolVersion: true,
          inputRef: true, requestFingerprint: true, revision: true, status: true, effect: true }, take: 2 })
    ]);
    assertCurrent(signal);
    if (!run || run.taskId !== taskId || run.scopeId !== task.scopeId || run.sequence !== 1
      || run.actorId !== access.actorId || run.actorKind !== access.actorKind || steps.length > 1) throw profileUnavailable();
    const step = steps[0] ?? null;
    if (reference && (run.id !== reference.runId || step?.id !== reference.stepId)) throw profileConflict();
    if (step && (step.taskId !== taskId || step.scopeId !== task.scopeId || step.runId !== run.id || step.toolCode !== PROFILE_NAME_TOOL_CODE
      || step.toolVersion !== AI_TOOL_DRAFT_VERSION || step.inputRef !== task.inputRef || step.requestFingerprint !== task.inputHash)) throw profileUnavailable();
    return { binding: access.bindingKey, scope: access.scope, actorId: access.actorId,
      task: { ...task, inputRef: task.inputRef, inputHash: task.inputHash, eventCursor: String(task.eventCursor),
        cancelRequestedAt: task.cancelRequestedAt?.toISOString() ?? null }, run, step };
  };
  type Basis = Awaited<ReturnType<typeof basis>>;
  const verifyBasis = (before: Basis, after: Basis) => {
    if (before.binding !== after.binding) throw profileDenied();
    if (requestFingerprint(before) !== requestFingerprint(after)) throw profileConflict();
  };
  const stepDigest = ({ task, run }: Basis, step: NonNullable<Basis['step']>) => requestFingerprint({
    scopeId: task.scopeId, taskId: task.id, runId: run.id, stepId: step.id, actionId: step.actionId,
    inputRef: step.inputRef, fingerprint: step.requestFingerprint });
  const readProfileApproval = async (query: AiMemberNameTaskApprovalQuery, signal?: AbortSignal): Promise<AiMemberNameTaskApprovalObservation> => {
    const { taskId, runId, stepId, reference } = query;
    const before = await basis(taskId, signal, query), { task, run, step } = before;
    if (!step || before.scope.kind !== 'WORKSPACE') throw profileConflict();
    const { actionId } = step;
    const { tenantId, workspaceId } = before.scope;
    if (!tenantId || !workspaceId) throw profileDenied();
    const verifyCurrent = async () => { verifyBasis(before, await basis(taskId, signal, query)); assertCurrent(signal); };
    const output = (approval: AiMemberNameTaskApprovalObservation['approval']) => {
      const now = clock();
      return aiMemberNameTaskApprovalObservation.parse({ view: AI_MEMBER_NAME_TASK_APPROVAL, taskId, runId, stepId,
        taskRevision: task.revision, stepRevision: step.revision, observedAt: now.toISOString(),
        approval: approval && Date.parse(approval.expiresAt) > now.getTime() ? approval : null,
        execution: 'read_only_no_decision_no_continue' });
    };
    if (!decisionEnabled || task.status !== 'WAITING_CONFIRMATION' || task.cancelRequestedAt !== null) {
      await verifyCurrent(); return output(null);
    }
    if (!actionId || run.status !== 'RUNNING' || step.status !== 'RUNNING' || step.effect !== 'POSSIBLE') throw profileUnavailable();
    const wait = await PrismaTaskApplication.readConfirmation({ db: d.db, tasks }, { taskId, runId, stepId });
    const { proposalId, proposalRevision, reviewedPayloadHash: payloadHash } = wait.proposal;
    const digest = stepDigest(before, step);
    assertCurrent(signal);
    if (wait.taskRevision !== task.revision || proposalId !== `ap-${digest.slice(0, 32)}` || proposalRevision !== 1) throw profileConflict();
    if (reference && (reference.proposalId !== proposalId || reference.proposalRevision !== proposalRevision)) {
      await verifyCurrent(); return output(null);
    }
    const action = new ApprovedProfileTaskAuthority({ ...d, originalReadAuthority: authority });
    const participant = new PrismaApprovedProfileParticipant(action);
    const proposal = { taskId, proposalId, proposalRevision, payloadHash };
    const { scopeId } = task;
    const policyWindow = async () => {
      const [policies, plan] = await Promise.all([
        d.db.aiTaskActionPolicy.findMany({ where: { scopeId, taskId, operation: { in: ['read_metadata', 'decide_approval'] } },
          orderBy: { operation: 'asc' }, select: { operation: true, revision: true, expiresAt: true } }),
        d.db.aiTaskPlanPolicy.findFirst({ where: { scopeId, sceneCode: d.scene.code, sceneVersion: d.scene.version },
          select: { enabled: true, revision: true, expiresAt: true } })
      ]);
      if (policies.length !== 2 || new Set(policies.map(row => row.operation)).size !== 2 || !plan) throw profileUnavailable();
      const expiresAt = Math.min(plan.expiresAt.getTime(), ...policies.map(row => row.expiresAt.getTime()));
      if (!Number.isFinite(expiresAt)) throw profileUnavailable();
      return { enabled: plan.enabled, expiresAt, stamp: requestFingerprint({ plan: [plan.revision, plan.enabled, plan.expiresAt.getTime()],
        policies: policies.map(row => [row.operation, row.revision, row.expiresAt.getTime()]) }) };
    };
    const observe = async () => {
      assertCurrent(signal);
      const target = await participant.load(proposal, 'read');
      if (target.step.id !== stepId || target.step.runId !== runId || target.step.actionId !== actionId || target.step.revision !== step.revision
        || target.grant.task.revision !== task.revision || target.grant.scopeId !== scopeId
        || target.change.id !== task.inputRef || target.change.changeHash !== task.inputHash) throw profileConflict();
      const [decision, consumption, operation] = await Promise.all([
        d.db.aiApproval.findFirst({ where: { scopeId, taskId, proposalId, proposalRevision }, select: { id: true } }),
        d.db.aiApprovalConsumption.findUnique({ where: { scopeId_taskId_actionId: { scopeId, taskId, actionId } }, select: { approvalId: true } }),
        // Any row linked by the original change's unique key disqualifies a
        // pending offer. It does not attest commit or expose a receipt here.
        d.db.customerApprovedProfileOperation.findUnique({ where: { tenantId_customerId_changeId: {
          tenantId, customerId: target.change.customerId, changeId: target.change.id } }, select: { id: true } })
      ]);
      assertCurrent(signal);
      const expiresAt = Math.min(Date.parse(target.payload.expiresAt), target.change.expiresAt.getTime());
      const pending = target.head.status === 'PENDING_CONFIRMATION' && target.head.currentRevision === null
        && !decision && !consumption && !operation;
      return { target, pending, expiresAt, stamp: requestFingerprint({ status: target.head.status, revision: target.head.stateRevision,
        currentRevision: target.head.currentRevision, decision, consumption, operation, expiresAt }) };
    };
    const initial = await observe();
    if (!initial.pending || initial.expiresAt <= clock().getTime()) { await verifyCurrent(); return output(null); }
    const window = await policyWindow();
    // A known expired or disabled original policy removes this item. A missing
    // or broken policy remains unavailable instead of masquerading as no work.
    if (!window.enabled || window.expiresAt <= clock().getTime()) { await verifyCurrent(); return output(null); }
    const customerId = initial.target.change.customerId;
    const route = new ApprovedProfileRouteAuthority(d.guard, d.credentials);
    // The original PUT Guard is used for its permission decision only; the
    // actual member action/approval handlers are never called by this reader.
    return route.withAuthorization('write', customerId, async (actor, revalidate) => {
      if (actor.tenantId !== tenantId || actor.workspaceId !== workspaceId || actor.actorId !== before.actorId) throw profileDenied();
      const current = await original.readCurrent({ customerId });
      if (current.ordinaryRevision !== initial.target.change.baseRevision || current.name !== initial.target.change.beforeName) {
        await verifyCurrent(); await revalidate(); assertCurrent(signal); return output(null);
      }
      const admitted = await participant.load(proposal, 'decide');
      if (admitted.head.stateRevision !== initial.target.head.stateRevision || admitted.step.id !== stepId
        || admitted.step.revision !== step.revision || admitted.grant.task.revision !== task.revision) throw profileConflict();
      const [latestWindow, final] = await Promise.all([policyWindow(), observe()]);
      // Approval may close without a Task transition yet. Only the same head,
      // unconsumed decision and same current task/member can publish a notice.
      if (final.stamp !== initial.stamp || latestWindow.stamp !== window.stamp
        || (await action.resolve(taskId, 'decide')).bindingHash !== admitted.grant.bindingHash)
        throw profileConflict();
      await verifyCurrent();
      const change = await original.readAuthorizedChange({ customerId, changeId: task.inputRef, changeHash: task.inputHash });
      if (change.fields.length !== 1 || change.fields[0].field !== 'name') throw profileUnavailable();
      await revalidate(); assertCurrent(signal);
      const expiresAt = Math.min(initial.expiresAt, window.expiresAt);
      const locator = { proposalId, proposalRevision, expiresAt: new Date(expiresAt).toISOString() };
      return output(reference ? { ...locator, view: 'review', customerId, change: { before: change.fields[0].before, after: change.fields[0].after,
        baseRevision: change.baseRevision, expiresAt: change.expiresAt, source: 'original_core_profile', sharing: change.sharing } }
        : { ...locator, view: 'locator' });
    });
  };

  return Object.freeze({ db: d.db, scene: Object.freeze({ ...d.scene }), authority, readProfileApproval,
    async readProfileConfirmation(query: AiTaskReviewQueryDraft, signal?: AbortSignal) {
      // A matching Task alone is insufficient. Use the canonical profile Run
      // and bound Step before giving the original phase/event reader access.
      const before = await basis(query.taskId, signal, query);
      const history = await new PrismaTaskConfirmationHistoryReader(d.db, tasks).read(query);
      verifyBasis(before, await basis(query.taskId, signal, query));
      if (history.task.revision !== before.task.revision || history.task.status !== before.task.status.toLowerCase()
        || history.task.cursor !== before.task.eventCursor) throw profileConflict();
      assertCurrent(signal);
      return history;
    },
    async readDecision(query: TaskCenterOriginalDecisionReference, signal?: AbortSignal) {
      const { taskId, proposalId, proposalRevision, payloadHash } = query;
      const before = await basis(taskId, signal, query);
      if (!before.step || proposalId !== `ap-${stepDigest(before, before.step).slice(0, 32)}` || proposalRevision !== 1) throw profileUnavailable();
      const receipt = await original.readDecisionReceipt({ taskId, proposalId, proposalRevision, payloadHash });
      verifyBasis(before, await basis(taskId, signal, query));
      return receipt.state === 'recorded' ? receipt.approval : null;
    },
    async readProfileReceipt(query: AiTaskProfileReceiptQueryDraft, signal?: AbortSignal) {
      const { taskId, reference } = query;
      // Discover only the installed scene's original name step. An explicit
      // return never selects another step or another revision of a receipt.
      const before = await basis(taskId, signal);
      const { task, run, step } = before;
      const requestedStep = query.step ?? reference;
      if (requestedStep && (run.id !== requestedStep.runId || step?.id !== requestedStep.stepId)) throw profileConflict();
      const change = await d.db.customerApprovedProfileChange.findUnique({ where: { id: task.inputRef },
        select: { id: true, tenantId: true, workspaceId: true, actorId: true, customerId: true, changeHash: true, baseRevision: true } });
      if (!change || change.id !== task.inputRef || change.changeHash !== task.inputHash || change.actorId !== before.actorId
        || change.tenantId !== before.scope.tenantId || change.workspaceId !== before.scope.workspaceId) throw profileDenied();
      const observe = async () => {
        assertCurrent(signal);
        if (!step) return { state: 'not_observed' as const };
        // Same immutable step binding as the original profile operation writer.
        // Only the read method verifies the actual Core record and its original
        // approval consumption; a successful Step alone proves no commit.
        const operationKey = `profile-operation-${stepDigest(before, step)}`;
        try {
          const found = await original.readOriginalOperation({ customerId: change.customerId, operationKey });
          assertCurrent(signal);
          if (found.state !== 'committed') return { state: 'not_observed' as const };
          const { receipt } = found;
          if (receipt.customerId !== change.customerId || receipt.changeId !== change.id || receipt.changeHash !== change.changeHash
            || receipt.operationKey !== operationKey || receipt.baseRevision !== change.baseRevision || receipt.resultRevision !== change.baseRevision + 1)
            throw profileConflict();
          return { state: 'committed' as const, receipt };
        } catch (error) {
          if (!(error instanceof ApprovedProfileResultUnknownError)) throw error;
          assertCurrent(signal);
          return { state: 'unknown' as const };
        }
      };
      const first = await observe(), latest = await observe();
      verifyBasis(before, await basis(taskId, signal));
      if (requestFingerprint(first) !== requestFingerprint(latest)) throw profileConflict();
      const common = { view: AI_TASK_PROFILE_RECEIPT.view, contractVersion: AI_TASK_DRAFT_VERSION, taskId,
        taskRevision: task.revision, runId: run.id, observedAt: clock().toISOString(), execution: AI_TASK_PROFILE_RECEIPT.execution } as const;
      let result: AiTaskProfileReceiptDraft;
      if (latest.state === 'committed' && step) {
        const { receiptId, resultRevision, committedAt, customerId } = latest.receipt;
        if (reference && (receiptId !== reference.receiptId || resultRevision !== reference.resultRevision)) throw profileConflict();
        result = { ...common, status: 'committed', stepId: step.id, receipt: { receiptId, resultRevision, committedAt, customerId } };
      } else {
        if (reference) throw profileUnavailable();
        const uncertain = latest.state === 'unknown' || step && (step.status === 'UNKNOWN' || step.status === 'SUCCEEDED'
          || step.effect === 'COMMITTED' || step.effect === 'POSSIBLE' && task.status !== 'WAITING_CONFIRMATION');
        result = uncertain && step ? { ...common, status: 'unknown', stepId: step.id, receipt: null, retryable: false }
          : { ...common, status: 'not_observed', stepId: step?.id ?? null, receipt: null, retryable: false };
      }
      if (!isAiTaskProfileReceipt(result, query)) throw profileUnavailable();
      return result;
    }
  });
}
