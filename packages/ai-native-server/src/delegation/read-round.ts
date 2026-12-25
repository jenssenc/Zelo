/** A bounded, read-only capability check. The original Task, lease, Step, source
 * fingerprint and wakeup commit on one Native. The caller holds the mandate and
 * principal locks. No model, external I/O or business mutation is permitted here. */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { validateAiDelegationMandateDraft, type AiDelegationMandateDraft } from '@rental-os/platform-contracts/ai-delegation-mandate';
import { AI_CONTRACT_DRAFT_VERSION, type AiOperatorAccess, type AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import type { AiStepStateDraft } from '@rental-os/platform-contracts/ai-task';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '../task-errors';
import { isStrictAiTaskTransactionBoundary, type AiTaskTransactionBoundary, type AiTaskTransactionReference } from '../task-transactions';
import { TaskCreationPersistenceRepository } from '../runtime/task-creation-persistence.repository';
import { TaskPersistenceRepository, aiTaskAccessFromContext } from '../runtime/task-persistence.repository';
import { TaskStepRegistrationRepository, aiStepActionId } from '../runtime/task-step-registration.repository';
import { TaskStepTransitionRepository } from '../runtime/task-step-transition.repository';
import { isPublicAiStepState } from '../runtime/task-step-state-validation';
import { lockTaskTransition, recordTaskTransition, taskTransitionSelect } from '../runtime/task-transition-commit';

type Tx = Prisma.TransactionClient;
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
export async function runDelegatedReadOn(tx: Tx, input: {
  db: PrismaClient;
  transactions: AiTaskTransactionBoundary<Tx>;
  mandate: Readonly<AiDelegationMandateDraft>;
  dispatchKey: string;
  wakeupId: string;
  scene: { code: string; version: string };
  capability: { id: string; version: string };
  inputHash: string;
  clock(): Date;
  authorizeOn(native: Tx): Promise<AiOperatorAccess>;
  readOn(native: Tx): Promise<{ resultHash: string }>;
}) {
  const { db, transactions, mandate, dispatchKey, wakeupId, scene, clock, capability, inputHash } = input;
  if ('$transaction' in tx || !isStrictAiTaskTransactionBoundary(transactions) || !validateAiDelegationMandateDraft(mandate)
    || mandate.scope.kind !== 'tenant' || mandate.autonomyBoundary !== 'read' || mandate.principal.audience !== 'operator'
    || mandate.budget.perWakeup.maxCalls !== 1 || mandate.allowedCapabilities.length !== 1
    || mandate.status !== 'active' || !mandate.target || mandate.target.tenantId !== mandate.tenantId
    || !mandate.allowedCapabilities.some(item => item.id === capability.id && item.version === capability.version)) throw denied();
  const owner = mandate.principal.userId, deadline = Date.parse(mandate.expiresAt);
  const context = async (): Promise<Extract<AiExecutionContext, { audience: 'automation' }>> => {
    const access = await input.authorizeOn(tx);
    const at = clock();
    if (!(Date.parse(mandate.validFrom) <= at.getTime() && at.getTime() < deadline)) throw denied();
    return { contractVersion: AI_CONTRACT_DRAFT_VERSION, audience: 'automation', requestId: wakeupId,
      authorizedAt: at.toISOString(), access, scope: { kind: 'tenant', tenantId: mandate.tenantId }, actor: {
        kind: 'automation', subjectId: owner, policyId: mandate.mandateId, policyRevision: mandate.revision, expiresAt: mandate.expiresAt } };
  };
  let taskId: string | undefined;
  const reference = { kind: 'creation' as const, inputRef: wakeupId, sceneCode: scene.code };
  const verifyReference = async (next: AiTaskTransactionReference) => {
    if (next.kind === 'creation' ? next.inputRef !== wakeupId || next.sceneCode !== scene.code
      : !taskId || (next.kind !== 'task' && next.kind !== 'task_control') || next.taskId !== taskId) throw denied();
  };
  const authority = { binding: hash([mandate.tenantId, mandate.mandateId, dispatchKey, inputHash]),
    async begin(native: Tx, ref: AiTaskTransactionReference) {
      if (native !== tx || ref.kind !== 'creation') throw denied();
      await verifyReference(ref);
      const initial = await context();
      return { verifyReference, async revalidate() {
        if (hash((await context()).access) !== hash(initial.access)) throw denied();
      } };
    } };
  return transactions.withAiTaskTransactionAuthority(authority, () => transactions.withAiTaskTransaction(tx, reference, async () => {
    const creator = new TaskCreationPersistenceRepository(db, {
      async resolve(code, ref, native) {
        if (native !== tx || code !== scene.code || ref !== wakeupId) throw denied();
        return { context: await context(), creationAllowed: true, sceneCode: code, sceneVersion: scene.version,
          inputRef: ref, inputRevision: mandate.revision, inputHash };
      }
    }, clock, randomUUID, transactions, undefined, true);
    const created = await creator.create({ sceneCode: scene.code, inputRef: wakeupId, creationKey: dispatchKey }, tx);
    // An existing task without its original event marker is inconsistent. Never execute it again.
    if (created.replayed || created.status !== 'queued') throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    taskId = created.taskId;
    const { runId } = created, id = created.taskId;
    const actions = { async resolve(key: string) { if (key !== id) throw denied(); return context(); } };
    const tasks = new TaskPersistenceRepository(db, actions, clock, transactions);
    const held = await tasks.claimRun({ taskId: id, runId, holderId: randomUUID(), expectedTaskRevision: created.revision,
      expectedRunRevision: 1, expectedFencingToken: '0', leaseMs: Math.min(10000, deadline - clock().getTime()) }, tx);
    const lease = { runId, revision: held.revision, holderId: held.holderId, fencingToken: held.fencingToken };
    const access = async () => aiTaskAccessFromContext(await context(), id, clock());
    async function transition(expectedRevision: number, to: 'running' | 'succeeded') {
      const initial = await access();
      const task = await tx.aiTask.findFirst({ where: initial.where, select: taskTransitionSelect });
      if (!task) throw denied();
      const command = { taskId: id, expectedRevision, lease, to, reason: to === 'running' ? 'start' as const : 'completed' as const };
      const steps = await lockTaskTransition(tx, initial, task, command, () => {});
      const result = await recordTaskTransition(tx, initial, task, steps, command, false, access);
      if (!result.runRevision) throw denied();
      lease.revision = result.runRevision;
      return result.event.taskRevision;
    }
    const started = await transition(created.revision, 'running');
    const registrationRef = 'delegated-read:' + wakeupId;
    const tool = { toolCode: capability.id, toolVersion: capability.version };
    const admits = (code: string, version: string) => code === tool.toolCode && version === tool.toolVersion;
    const registrations = new TaskStepRegistrationRepository(db, { async resolve(command, native) {
      if (native !== tx || command.taskId !== id || command.lease.runId !== runId || command.registrationRef !== registrationRef) throw denied();
      return { context: await context(), registrationAllowed: true, authorizationKey: authority.binding, taskId: id,
        registrationRef, expiresAt: mandate.expiresAt, ...tool, inputRef: wakeupId, requestFingerprint: inputHash };
    } }, clock, randomUUID, { resolve: command => actions.resolve(command.taskId) }, transactions, admits, true);
    const step = await registrations.register({ taskId: id, expectedTaskRevision: started, lease, registrationRef }, false, tx);
    if (step.replayed || !step.runRevision) throw denied();
    lease.revision = step.runRevision;
    const descriptor = { stepId: step.stepId, runId, sequence: step.sequence, ...tool,
      actionId: aiStepActionId((await access()).scope, id, registrationRef), requestFingerprint: inputHash };
    let resultHash: string | undefined;
    const stepChanges = new TaskStepTransitionRepository(db, { async resolve(command, native) {
      const start = command.reason === 'start';
      if (native !== tx || command.taskId !== id || command.stepId !== step.stepId || command.lease.runId !== runId
        || (start ? command.evidenceId !== wakeupId : !resultHash || command.evidenceId !== resultHash)) throw denied();
      const previous: AiStepStateDraft = { ...descriptor, revision: start ? 1 : 2,
        outcome: { status: start ? 'pending' : 'running', effect: 'none' } };
      const next: AiStepStateDraft = { ...descriptor, revision: previous.revision + 1,
        outcome: start ? { status: 'running', effect: 'none' } : { status: 'succeeded', effect: 'none', facts: [] } };
      return { context: await context(), transitionAllowed: true, authorizationKey: authority.binding, taskId: id,
        evidenceId: command.evidenceId, evidenceRevision: previous.revision, expiresAt: mandate.expiresAt,
        reason: command.reason, previous, next, previousResultRef: null, resultRef: start ? null : command.evidenceId };
    } }, clock, transactions, isPublicAiStepState, actions);
    const common = { taskId: id, stepId: step.stepId, lease };
    const running = await stepChanges.transition({ ...common, expectedTaskRevision: step.taskRevision,
      expectedStepRevision: step.stepRevision, evidenceId: wakeupId, reason: 'start' }, tx);
    lease.revision = running.runRevision;
    resultHash = (await input.readOn(tx)).resultHash;
    if (!/^[a-f0-9]{64}$/.test(resultHash)) throw denied();
    const done = await stepChanges.transition({ ...common, expectedTaskRevision: running.event.taskRevision,
      expectedStepRevision: running.event.data.stepRevision, evidenceId: resultHash, reason: 'result_observed' }, tx);
    lease.revision = done.runRevision;
    const finished = await transition(done.event.taskRevision, 'succeeded');
    await tasks.releaseRun({ taskId: id, runId, holderId: held.holderId, expectedFencingToken: held.fencingToken,
      expectedTaskRevision: finished, expectedRunRevision: lease.revision }, tx);
    return { status: 'dispatched' as const, taskId: id, runId };
  }));
}
