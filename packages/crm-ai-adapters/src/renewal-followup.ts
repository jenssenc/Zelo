/** 在当前请求内将原负责人 Step、提案和本人 CRM 收据串联。审批只记录决定，
 * 唯一业务提交由持有派发围栏、运行租约及计量凭据的原 Runner 调用。 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AI_PROPOSAL_DRAFT_VERSION, type AiProposalPayloadDraft } from '@rental-os/platform-contracts';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { createAiProposalBinding, createPublicAiApprovalPersistence, AiApprovalRepositoryError,
  type AiApprovalDecisionInput, type AiApprovalPrincipal } from '@rental-os/ai-native-server/approval-persistence';
import { bindPublicAiCollaborationDispatchAuthority, type createPublicAiCollaborationPersistence } from '@rental-os/ai-native-server/collaboration-persistence';
import type { createPublicTenantTaskAuthority } from '@rental-os/ai-native-server/public-tenant-task-authority';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import type { TaskRegisteredExecutor } from '@rental-os/ai-native-server/task-measured-effects';
import { bindAiBodyStorageTransaction } from '@rental-os/ai-native-server/task-persistence';
import { withRequiredHeldAiTaskTransaction } from '@rental-os/ai-native-server/task-transactions';
import { CreateCrmCustomerTaskSchema, CrmError, CrmRenewalApprovalReviewSchema, CrmRenewalDraftVersionSchema } from '@rental-os/crm-core/contracts';
import { isRenewalPreflightConflict } from './renewal-assignment';
import { readRenewalDraftsOn, verifyRenewalDraft } from './renewal-drafts';
import { assertRenewalUsageOn } from './renewal-policy';
import { createCrmRenewalTaskParticipant } from '@rental-os/crm-core/collaboration';
import type { createCrmRenewalInputParticipant } from './renewal-inputs';
import { createCrmRenewalAiParticipant, CrmRenewalAiActionSchema, CRM_RENEWAL_AI_TOOL as tool,
  CRM_RENEWAL_AI_ACTION_ID, CRM_RENEWAL_REGISTRATION_REF as registrationRef, prepareCrmRenewalAiAction } from './renewal-task';

type Tx = Prisma.TransactionClient;
type Authority = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>['bind']>>;
type Collaboration = ReturnType<typeof createPublicAiCollaborationPersistence>;
type Approval = Parameters<typeof createPublicAiApprovalPersistence>[0];
type Invocation = Parameters<NonNullable<Awaited<ReturnType<TaskRegisteredExecutor['resolve']>>>['execute']>[0];
type Options = {
  db: PrismaClient;
  /** 加密列只通过同库正文视图读取，原事务对象供 CRM 权限和收据使用。 */
  bodyDatabase?: PrismaClient;
  authority: Authority;
  collaboration: Collaboration;
  crm: Parameters<typeof createCrmRenewalAiParticipant>[0]['crm'];
  sources: ReturnType<typeof createCrmRenewalInputParticipant>;
  approval: Omit<Approval, 'db' | 'verifyDecisionOn'> & { verifyDecisionOn: NonNullable<Approval['verifyDecisionOn']> };
};
const id = z.string().min(1).max(36).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$(?![\s\S])/u);
const command = CreateCrmCustomerTaskSchema.omit({ operationId: true });
const publish = z.object({ taskId: id, runId: id, resultId: id, command, expiresAt: z.date(), draft: CrmRenewalDraftVersionSchema.optional() }).strict();
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
// 只从原审批仓储的写前钩子抛出。提交结果不明时不可据普通冲突错误释放原操作定位。
class ReviewChangedBeforeWrite extends AiApprovalRepositoryError {}
const options = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 } as const;

/** 仅还原原 Step 冻结的单一提案。读取方须核正文读权，办理方另核执行策略、有效期与当前状态。 */
export async function readFrozenRenewalProposalOn(tx: Tx, scopeId: string, taskId: string) {
  const [step, extra] = await tx.aiStep.findMany({ where: { scopeId, taskId, toolCode: tool.code }, take: 2 });
  if (!step?.inputRef || extra || step.sequence !== 2 || step.toolVersion !== tool.version) throw denied();
  const row = await tx.aiTaskActionInput.findUnique({ where: { scopeId_taskId_runId_registrationRef: {
    scopeId, taskId, runId: step.runId, registrationRef } } });
  if (!row || row.id !== step.inputRef || row.toolCode !== tool.code || row.toolVersion !== tool.version
    || row.fingerprint !== step.requestFingerprint || hash(row.payload) !== row.fingerprint) throw denied();
  const value = CrmRenewalAiActionSchema.parse(row.payload);
  if (!value.resultId || value.collaborationId !== taskId) throw denied();
  const prepared = prepareCrmRenewalAiAction(value);
  if (step.actionId !== prepared.proposalAction.actionId || row.fingerprint !== prepared.fingerprint) throw conflict();
  const payload: AiProposalPayloadDraft<string, string> = { contractVersion: AI_PROPOSAL_DRAFT_VERSION,
    proposalId: step.id, taskId, revision: 1, audience: 'operator', scope: { kind: 'tenant', tenantId: value.tenantId },
    actions: [prepared.proposalAction], atomicity: 'single_action', failurePolicy: 'stop_and_reconcile', expiresAt: row.expiresAt.toISOString() };
  return { scopeId, taskId, step, value, payload, policyRevision: row.policyRevision, expiresAt: row.expiresAt };
}

export function createCrmRenewalFollowup(input: Options) {
  const { db, bodyDatabase = db, authority, collaboration, approval } = input;
  const { transactions, clock = () => new Date() } = approval;
  if (authority.audience !== 'operator' || typeof approval.verifyDecisionOn !== 'function'
    || typeof collaboration.assertCoordinatorOn !== 'function') throw denied();
  const { sources } = input, tasks = createCrmRenewalTaskParticipant(input.crm);
  const binding = createAiProposalBinding(approval.catalogue, { strictExtensibleTargets: true });
  const crm = createCrmRenewalAiParticipant({ crm: input.crm, approval: { ...approval, db }, authority: {
    resolveOn: (tx, held, purpose) => authority.actionOn(tx, held.taskId,
      purpose === 'execute' ? 'transition_task' : 'read_step_terminal'),
    revalidateSourcesOn: sources.revalidateSourcesOn,
  } });

  // 计划写入时冻结可编辑字段。原操作键、客户、成果版本和来源摘要不能由表单指定。
  async function publishOn(native: Tx, request: z.input<typeof publish>) {
    const { taskId, runId, resultId, command, expiresAt, draft } = publish.parse(request);
    return withRequiredHeldAiTaskTransaction(transactions, native, { kind: 'task', taskId }, async () => {
      const root = await collaboration.assertCoordinatorOn(native, taskId), { scopeId } = root;
      const tx = bindAiBodyStorageTransaction(bodyDatabase, native);
      const prepared = await sources.prepareFollowupOn(native, { scopeId, taskId, resultId, command });
      await assertRenewalUsageOn(native, scopeId, taskId, prepared.value.tenantId, false);
      const [latest] = await readRenewalDraftsOn(tx, { scopeId, taskId, runId, ownerId: root.ownerId, resultId, contentHash: prepared.contentHash });
      verifyRenewalDraft(latest, { draft, command });
      await tasks.verifyCreationOn(native, { tenantId: prepared.value.tenantId, subjectId: root.ownerId, audience: 'operator' },
        prepared.value.customerId, prepared.value.command);
      const run = await tx.aiRun.findFirst({ where: { id: runId, scopeId, taskId, status: 'RUNNING',
        actorKind: 'USER', actorId: root.ownerId, endedAt: null }, select: { leaseExpiresAt: true } });
      const policy = await tx.aiTaskActionPolicy.findUnique({ where: { scopeId_taskId_operation: {
        scopeId, taskId, operation: 'transition_task' } } });
      if (!run?.leaseExpiresAt || run.leaseExpiresAt <= clock() || !policy || expiresAt > policy.expiresAt
        || expiresAt > root.expiresAt || expiresAt <= clock() || root.planHash !== prepared.value.planHash) throw denied();
      const key = { scopeId, taskId, runId, registrationRef };
      const previous = await tx.aiTaskActionInput.findUnique({ where: { scopeId_taskId_runId_registrationRef: key } });
      if (previous) {
        if (previous.fingerprint !== prepared.fingerprint || hash(previous.payload) !== prepared.fingerprint
          || previous.toolCode !== tool.code || previous.toolVersion !== tool.version
          || previous.policyRevision !== policy.revision || previous.expiresAt.getTime() !== expiresAt.getTime()) throw conflict();
        return { inputRef: previous.id, fingerprint: previous.fingerprint, replayed: true };
      }
      const existing = await tx.aiStep.findFirst({ where: { scopeId, taskId,
        actionId: { in: [CRM_RENEWAL_AI_ACTION_ID, prepared.proposalAction.actionId] } }, select: { id: true } });
      if (existing) throw conflict();
      const saved = await tx.aiTaskActionInput.create({ data: { ...key, id: randomUUID(), toolCode: tool.code,
        toolVersion: tool.version, fingerprint: prepared.fingerprint, policyRevision: policy.revision,
        expiresAt, payload: prepared.value }, select: { id: true } });
      return { inputRef: saved.id, fingerprint: prepared.fingerprint, replayed: false };
    });
  }

  async function registered(native: Tx, taskId: string, status: 'PENDING' | 'RUNNING', expectedRevision?: number) {
    const root = await collaboration.assertCoordinatorOn(native, taskId, expectedRevision), { scopeId } = root;
    const tx = bindAiBodyStorageTransaction(bodyDatabase, native);
    const record = await readFrozenRenewalProposalOn(tx, scopeId, taskId);
    const { step, value, expiresAt, policyRevision } = record;
    if (step.status !== status || step.resultRef || status === 'PENDING' && step.effect !== 'NONE') throw denied();
    const policy = await tx.aiTaskActionPolicy.findUnique({ where: { scopeId_taskId_operation: {
      scopeId, taskId, operation: 'transition_task' } } });
    if (!policy || policyRevision !== policy.revision || expiresAt > policy.expiresAt || expiresAt > root.expiresAt
      || expiresAt <= clock() || value.ownerId !== root.ownerId
      || value.planHash !== root.planHash || value.planRevision !== root.planRevision || value.goalHash !== root.goalHash) throw denied();
    return { ...record, collaborationRevision: root.collaborationRevision, payloadHash: binding.fingerprintAiProposalDraft(record.payload) };
  }
  type Registered = Awaited<ReturnType<typeof registered>>;
  async function verifyProposal(tx: Tx, record: Registered) {
    const { scopeId, taskId, step, payload, payloadHash } = record;
    const key = { scopeId, taskId, proposalId: payload.proposalId };
    const version = await tx.aiProposalVersion.findFirst({ where: key, orderBy: { revision: 'desc' },
      include: { actions: true, proposal: { select: { status: true, currentRevision: true } } } });
    if (!version || version.revision !== payload.revision || version.payloadHash !== payloadHash
      || binding.fingerprintAiProposalDraft(version.payload) !== payloadHash || version.expiresAt.toISOString() !== payload.expiresAt
      || version.actions.length !== 1 || version.actions[0].actionId !== step.actionId
      || version.actions[0].requestFingerprint !== step.requestFingerprint || version.actions[0].sequence !== 1) throw conflict();
    return version.proposal;
  }
  async function currentReview(tx: Tx, taskId: string, expectedRevision?: number) {
    const record = await registered(tx, taskId, 'PENDING', expectedRevision);
    const head = await verifyProposal(tx, record);
    if (expectedRevision === undefined && head.status === 'CONFIRMED') {
      // A granted decision remains visible in history even while execution is underway.
      // Only a still idle, uncharged original may be offered for execution again.
      await collaboration.assertApprovedReviewOn(tx, taskId, { proposalId: record.payload.proposalId,
        proposalRevision: record.payload.revision, reviewedPayloadHash: record.payloadHash });
    } else if (head.status !== 'PENDING_CONFIRMATION' || head.currentRevision !== null) throw conflict();
    const { operationId: _, ...fields } = record.value.command;
    const prepared = await sources.prepareFollowupOn(tx, { scopeId: record.scopeId, taskId,
      resultId: id.parse(record.value.resultId), command: fields });
    if (prepared.fingerprint !== record.step.requestFingerprint) throw conflict();
    await tasks.verifyCreationOn(tx, { tenantId: record.value.tenantId, subjectId: record.value.ownerId, audience: 'operator' },
      record.value.customerId, record.value.command);
    const drafts = await readRenewalDraftsOn(bindAiBodyStorageTransaction(bodyDatabase, tx), { scopeId: record.scopeId, taskId,
      runId: record.step.runId, ownerId: record.value.ownerId, resultId: id.parse(record.value.resultId), contentHash: prepared.contentHash });
    if (drafts.length && hash(drafts[0].fields) !== hash(fields)) throw conflict();
    return { record, review: { ...prepared.review, drafts }, approvalState: head.status === 'CONFIRMED' ? 'approved' as const : 'pending' as const };
  }
  const persistenceFor = (expectedRevision?: number) => createPublicAiApprovalPersistence({ ...approval, db,
    onRejected: (tx, decision) => collaboration.stopRejectedOn(tx, decision),
    async verifyDecisionOn(tx, decision, principal) {
      if (expectedRevision === undefined) throw new AiApprovalRepositoryError('FORBIDDEN');
      const { record } = await currentReview(tx, decision.taskId, expectedRevision).catch(error => {
        if (isRenewalPreflightConflict(error)) throw new ReviewChangedBeforeWrite('CONFLICT');
        throw error;
      });
      if (decision.scopeId !== record.scopeId || decision.reviewedPayloadHash !== record.payloadHash
        || principal.actorKind !== 'user' || principal.audience !== 'operator' || principal.actorId !== record.value.ownerId)
        throw new AiApprovalRepositoryError('FORBIDDEN');
      if (decision.decision === 'approved') await assertRenewalUsageOn(tx, record.scopeId, decision.taskId, record.value.tenantId, false);
      await approval.verifyDecisionOn(tx, decision, principal);
    } });
  async function proposeOn(tx: Tx, taskId: string, transaction: Authority['transaction']) {
    return withRequiredHeldAiTaskTransaction(transactions, tx, { kind: 'task', taskId }, async () => {
      const { scopeId, step, value, payload, payloadHash } = await registered(tx, taskId, 'PENDING');
      await sources.revalidateSourcesOn(tx, value, scopeId);
      await persistenceFor().createPending(transaction, { scopeId, taskId, payload,
        actions: [{ actionId: step.actionId, requestFingerprint: step.requestFingerprint }] }, tx);
      return { taskId, proposalId: step.id, proposalRevision: payload.revision, payloadHash };
    });
  }
  async function inspect(taskId: string, expectedRevision?: number) {
    id.parse(taskId);
    const result = await transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(tx =>
      transactions.withAiTaskTransaction(tx, { kind: 'task_control', taskId }, async () => {
        const context = await authority.actionOn(tx, taskId, 'read_step_terminal');
        const review = await currentReview(tx, taskId, expectedRevision);
        await authority.actionOn(tx, taskId, 'read_step_terminal');
        return { context, ...review };
      }), options));
    authority.assertCurrent();
    return result;
  }
  async function review(taskId: string) {
    const { record: { payload, payloadHash, value, collaborationRevision }, review, approvalState } = await inspect(taskId);
    const checkedAt = clock();
    if (Math.min(Date.parse(payload.expiresAt), Date.parse(review.visibleUntil)) <= checkedAt.getTime()) throw conflict();
    return CrmRenewalApprovalReviewSchema.parse({ taskId, proposalId: payload.proposalId, proposalRevision: payload.revision,
      reviewedPayloadHash: payloadHash, approvalState, collaborationRevision, checkedAt: checkedAt.toISOString(),
      expiresAt: payload.expiresAt, ownerId: value.ownerId, planRevision: value.planRevision,
      resultId: id.parse(value.resultId), command: value.command, ...review });
  }
  async function decide(request: Pick<AiApprovalDecisionInput, 'taskId' | 'proposalId' | 'proposalRevision' | 'reviewedPayloadHash' | 'decision'>
    & { expectedRevision: number }) {
    const { taskId, proposalId, proposalRevision, reviewedPayloadHash, decision, expectedRevision } = structuredClone(request);
    const stale = () => new CrmError('decision_not_submitted', '审批依据已变化，请重新核对原提案');
    const { context, record } = await inspect(taskId, expectedRevision).catch(error => {
      if (isRenewalPreflightConflict(error)) throw stale();
      throw error;
    });
    if (record.collaborationRevision !== expectedRevision || record.payloadHash !== reviewedPayloadHash || record.payload.proposalId !== proposalId
      || record.payload.revision !== proposalRevision) throw stale();
    return persistenceFor(expectedRevision).decide(authority.transaction, { context, scopeId: record.scopeId, taskId, proposalId,
      proposalRevision, reviewedPayloadHash, decision, payload: record.payload }).catch(error => {
        if (error instanceof ReviewChangedBeforeWrite) throw stale();
        throw error;
      });
  }

  async function verifyApprovedOn(tx: Tx, taskId: string, expected: { proposalId: string; proposalRevision: number; reviewedPayloadHash: string }) {
    const record = await registered(tx, taskId, 'PENDING');
    const head = await verifyProposal(tx, record);
    const { scopeId, payload, payloadHash, value } = record;
    if (head.status !== 'CONFIRMED' || head.currentRevision !== payload.revision || expected.proposalId !== payload.proposalId
      || expected.proposalRevision !== payload.revision || expected.reviewedPayloadHash !== payloadHash) throw conflict();
    const decision = await tx.aiApproval.findFirst({ where: { scopeId, taskId, proposalId: payload.proposalId,
      proposalRevision: payload.revision, payloadHash, actorKind: 'USER', actorId: value.ownerId,
      audience: 'OPERATOR', decision: 'APPROVED', expiresAt: new Date(payload.expiresAt), issuedAt: { lte: clock() } } });
    if (!decision || decision.expiresAt <= clock() || await tx.aiApprovalConsumption.findFirst({ where: { scopeId, taskId } })) throw denied();
    await assertRenewalUsageOn(tx, scopeId, taskId, value.tenantId, false);
    await sources.revalidateSourcesOn(tx, value, scopeId);
    await tasks.verifyCreationOn(tx, { tenantId: value.tenantId, subjectId: value.ownerId, audience: 'operator' }, value.customerId, value.command);
  }

  // 执行资格来自本次领取，不能由批准页恢复。计量开始标记已持久化才允许进入 CRM。
  function executor(claim: Awaited<ReturnType<Collaboration['claimDispatch']>>): TaskRegisteredExecutor {
    if (claim.purpose !== 'new_work' || claim.nodeId !== 'coordinator:1' || claim.taskId !== claim.collaborationId) throw denied();
    const transaction = bindPublicAiCollaborationDispatchAuthority({ original: authority, collaboration, claim });
    async function execute(invocation: Invocation, signal: AbortSignal) {
      const { taskId, runId, lease, stepId, actionId, inputRef, fingerprint, clarifications } = structuredClone(invocation);
      if (signal.aborted || clarifications?.length || taskId !== claim.taskId || runId !== lease.runId
        || taskId !== lease.taskId || lease.holderId !== claim.holderId) throw denied();
      return transactions.withAiTaskTransactionAuthority(transaction, () => db.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: 'task', taskId }, async () => {
          const record = await registered(tx, taskId, 'RUNNING');
          const { step, scopeId, value, payload, payloadHash } = record;
          if (step.id !== stepId || step.inputRef !== inputRef || step.actionId !== actionId || step.runId !== runId
            || step.requestFingerprint !== fingerprint || step.effect !== 'POSSIBLE') throw denied();
          const head = await verifyProposal(tx, record);
          if (head.status !== 'CONFIRMED' || head.currentRevision !== payload.revision) throw denied();
          const markers = await bindAiBodyStorageTransaction(bodyDatabase, tx).aiTaskResultArtifact.findMany({ where: { scopeId, taskId, stepId }, take: 2 });
          const marker = markers[0];
          if (markers.length !== 1 || marker.runId !== runId || marker.actionId !== actionId || marker.stepFingerprint !== fingerprint
            || marker.leaseOwnerId !== lease.holderId || marker.fencingToken.toFixed(0) !== lease.fencingToken
            || marker.outcome !== 'RUNNING' || marker.completeMeasurement || marker.outputBytes !== 0n || marker.activeMs !== 0n
            || marker.contentHash !== hash({}) || hash(marker.payload) !== marker.contentHash) throw denied();
          const principal: AiApprovalPrincipal = { actorKind: 'user', actorId: value.ownerId, audience: 'operator', scopeId };
          const decision = { scopeId, taskId, proposalId: payload.proposalId, proposalRevision: payload.revision };
          const approved = await tx.aiApproval.findFirst({ where: { ...decision, actorKind: 'USER', actorId: value.ownerId,
            audience: 'OPERATOR', decision: 'APPROVED', payloadHash } });
          if (!approved || approved.issuedAt > clock() || approved.expiresAt <= clock() || approved.expiresAt.toISOString() !== payload.expiresAt) throw denied();
          await approval.verifyDecisionOn(tx, { ...decision, decision: 'approved', payload, reviewedPayloadHash: payloadHash }, principal);
          const context = await authority.actionOn(tx, taskId, 'transition_task');
          if (signal.aborted) throw denied();
          const receipt = await crm.executeOn(tx, { ...decision, context, approvalId: approved.id, actionId,
            businessIdempotencyKey: value.command.operationId, actionFingerprint: fingerprint,
            lease: { runId, holderId: lease.holderId, revision: lease.revision, fencingToken: lease.fencingToken } }, value);
          if (signal.aborted) throw denied();
          return { kind: 'succeeded' as const, payload: { operationId: receipt.operationId, taskId: receipt.taskId } };
        }), options));
    }
    return { async resolve(code, version) {
      return code === tool.code && version === tool.version ? { operation: 'idempotent', execute } : null;
    } };
  }
  return Object.freeze({ publishOn, proposeOn, review, decide, verifyApprovedOn, executor, sources });
}
