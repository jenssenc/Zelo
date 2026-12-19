/** Reopen decisions and business receipts for the installed ordinary-name scene through its original
 * membership authority. A recorded decision does not establish a Core write. */
import { AI_TOOL_DRAFT_VERSION, AI_TASK_DRAFT_VERSION, AI_TASK_PROFILE_RECEIPT, isAiTaskProfileReceipt,
  type AiTaskProfileReceiptDraft, type AiTaskProfileReceiptQueryDraft } from '@rental-os/shared';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { ApprovedProfileResultUnknownError } from './profile/approved-profile-change.ports';
import { AiTaskRepository } from './ai-task.repository';
import { composeApprovedProfileApplication } from './approval-execution/approved-profile-application.composition';
import { PROFILE_NAME_TOOL_CODE, profileConflict, profileDenied, profileUnavailable,
  type ApprovedProfileApplicationDependencies } from './approval-execution/approved-profile-task.authority';
import { composeOriginalProfileReadAuthority } from './scenes/profile-original-read.authority';
import type { TaskCenterOriginalDecisionReference, TaskCenterOriginalOwnerHistory } from './task-center.composition';

export function composeTaskCenterProfileHistory(d: ApprovedProfileApplicationDependencies): TaskCenterOriginalOwnerHistory {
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

  return Object.freeze({ db: d.db, scene: Object.freeze({ ...d.scene }), authority,
    async readDecision(query: TaskCenterOriginalDecisionReference, signal?: AbortSignal) {
      const { taskId, proposalId, proposalRevision, payloadHash } = query;
      const before = await basis(taskId, signal, query);
      if (!before.step) throw profileConflict();
      const digest = stepDigest(before, before.step);
      if (proposalId !== `ap-${digest.slice(0, 32)}` || proposalRevision !== 1) throw profileUnavailable();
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
      const requestedStep = reference;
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
