/** 销售助手的本人任务、人工审批与原收据。审阅单独核验工具和业务来源，读取不领取任务。 */
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { GatewayCapacityService } from '@rental-os/platform-server/ai-gateway';
import type { SecretBox } from '@rental-os/platform-server/secret-box';
import { AI_CONTRACT_DRAFT_VERSION, type AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION, type SystemDataScope } from '@rental-os/platform-contracts';
import { AI_TASK_DRAFT_VERSION, AI_TEXT_MODEL_STEP_CODE, AI_TOOL_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import type { AiProposalPayloadDraft } from '@rental-os/platform-contracts';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { createPublicTaskObservation, aiTaskAccessFromContext, aiTaskHasUnresolvedEffects,
  aiTaskHasUnsettledExecution } from '@rental-os/ai-native-server/task-observation';
import { createPublicTenantTaskAuthority } from '@rental-os/ai-native-server/public-tenant-task-authority';
import { createAiProposalBinding, AiApprovalRepositoryError } from '@rental-os/ai-native-server/approval-persistence';
import { bindAiBodyStorageTransaction, createAiBodyStorageDatabase } from '@rental-os/ai-native-server/task-persistence';
import { authorizePublicKnowledgeReadOn, createPublicAiKnowledgeSourceReader, KnowledgeError } from '@rental-os/ai-native-server/knowledge-persistence';
import { createAiTaskTransactionBoundary } from '@rental-os/ai-native-server/task-transactions';
import { createPrismaGuiFenceStore } from '@rental-os/ai-native-server/runtime/gui-takeover-fence';
import { createPublicAiCollaborationPersistence, observeAiCollaborationSessionOn } from '@rental-os/ai-native-server/collaboration-persistence';
import { collaborationQueueDeadline } from '@rental-os/ai-native-server/collaboration-policy';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { CRM_RENEWAL_SCENE as scene, CRM_RENEWAL_PROPOSAL_TARGET, CrmError,
  CrmRenewalTaskRecordSchema, CrmRenewalResultSchema, CrmRenewalParticipantResultSchema, crmRenewalProgressBlocker,
  canPrepareCrmRenewalTakeover, crmRenewalAwaitingSummary, crmRenewalBudgetBlocker,
  type CrmRenewalTaskRecord, type CrmRenewalObservation, type CrmRenewalComparison } from '@rental-os/crm-core/contracts';
import { createCrmAgentGoalAuthority, createCrmRenewalTaskParticipant } from '@rental-os/crm-core/collaboration';
import type { CrmHttpApplication } from '@rental-os/crm-core/nest';
import { CRM_RENEWAL_AI_TOOL as tool, CRM_RENEWAL_AI_ACTION_ID, renewalActionId, renewalOperationId } from './renewal-task';
import { createCrmRenewalInputParticipant, renewalFollowupSourcesHash } from './renewal-inputs';
import { createCrmRenewalFollowup, readFrozenRenewalProposalOn } from './renewal-followup';
import { readRenewalDraftChangesOn, readRenewalDraftsOn } from './renewal-drafts';
import { createRenewalAssignments, renewalInputRef, type RenewalSubscriptions } from './renewal-assignment';
import { advanceRenewal, childReference } from './renewal-progress';
import { checkRenewalPlan, renewalGoalEvidence } from './renewal-goal';
import { createRenewalPolicy, readRenewalPlanOn, readRenewalUsageOn, assertRenewalUsageOn } from './renewal-policy';
import { createRenewalMandates } from './renewal-mandates';
import { createRenewalSharing, type RenewalTaskMembers } from './renewal-sharing';
import type { RenewalWatchHost } from './renewal-watch';

type Tx = Prisma.TransactionClient;
type Reader = NonNullable<CrmHttpApplication['renewalTasks']>;
type Principal = Parameters<Reader['read']>[1];
type Options = Pick<Parameters<typeof createPublicTenantTaskAuthority>[0], 'auth' | 'assertDataAvailable' | 'clock'> & {
  db: PrismaClient; crm: Parameters<typeof createCrmRenewalTaskParticipant<Tx>>[0];
  mapping: Parameters<typeof createCrmRenewalInputParticipant>[0]['sources']['mapping'];
  configurationOn: NonNullable<Parameters<typeof createCrmRenewalInputParticipant>[0]['configurationOn']>;
  cipher: SecretBox;
  subscriptions: RenewalSubscriptions;
  taskMembers?: RenewalTaskMembers;
  watch?: RenewalWatchHost;
  workspacePrincipal?: {
    resolveOn(tx: Tx, subject: { tenantId: string; actorId: string }, workspaceId: string): Promise<{
      userId: string; tenantId: string; workspaceId: string;
      permissions: readonly string[]; dataScope: SystemDataScope;
      locationScope: { mode: 'all' | 'selected'; locationIds: readonly string[] };
      organizationId?: string;
    } | null>;
    listWorkspacesOn(tx: Tx, subject: { tenantId: string; actorId: string }): Promise<readonly { id: string; name: string }[]>;
  };
};
type Bound = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>['bind']>>;
type Permission = { kind: 'assign'; inputRef: string } | { kind: 'stop' | 'manual' | 'control' | 'progress'; taskId: string }
  | { kind: 'reconcile'; taskId: string; participantTaskId: string; settlementOnly: boolean }
  | { kind: 'review'; taskId: string; rejection?: Parameters<Reader['decide']>[3] };
const denied = () => new CrmError('denied', '当前成员无法读取原续租任务');
const conflict = () => new CrmError('state_conflict', '原任务依据不一致，请核对原记录');
const target = (legacy: boolean) => legacy ? 'crm.customer' : CRM_RENEWAL_PROPOSAL_TARGET;
const proposals = createAiProposalBinding({ admits(action) {
  return action.toolCode === tool.code && action.toolVersion === tool.version
    && action.target.resourceType === target(action.actionId === CRM_RENEWAL_AI_ACTION_ID);
} });

// 本人任务与客户待办分别核权。只撤下不可读的 CRM 收据，不能把拒绝读取当作尚未执行。
function omitRestrictedCrmData(error: unknown) {
  if (error instanceof CrmError && (error.code === 'denied' || error.code === 'not_found')) return undefined;
  throw error;
}

const receiptUnavailable = { state: 'unknown', reason: 'receipt_unavailable' } as const;

/** 登记至首次运行包含成员尚未发起分析的等待。端到端只认已结束的根运行，执行耗时只读原资源账。 */
async function comparisonTiming(tx: Tx, root: Pick<Prisma.AiCollaborationGetPayload<{}>, 'id' | 'scopeId' | 'ownerId' | 'createdAt'>,
  record: CrmRenewalTaskRecord) {
  const { scopeId, ownerId, createdAt } = root;
  const participants = record.participants.filter(item => item.taskId);
  const runs = await tx.aiRun.findMany({ where: { scopeId, actorId: ownerId, actorKind: 'USER', sequence: 1,
    taskId: { in: participants.map(item => item.taskId!) } }, select: { id: true, taskId: true, startedAt: true, endedAt: true } });
  const complete = participants.length === runs.length && participants.every(item => runs.some(run => run.id === item.runId && run.taskId === item.taskId));
  const ended = complete && runs.find(run => run.taskId === root.id)?.endedAt;
  const first = Math.min(...runs.flatMap(run => run.startedAt ? [run.startedAt.getTime()] : []));
  const approval = record.approval;
  const proposal = approval?.decidedAt && await tx.aiProposalVersion.findFirst({ where: { scopeId, taskId: root.id,
    proposalId: approval.proposalId, revision: approval.revision, payloadHash: approval.payloadHash }, select: { createdAt: true } });
  const active = record.resourceUsage?.find(item => item.resource === 'active_ms');
  const elapsed = (start: Date, end: number) => Number.isFinite(end) && end >= start.getTime() ? end - start.getTime() : null;
  return { createdAt: createdAt.toISOString(), firstStartMs: complete ? elapsed(createdAt, first) : null,
    elapsedMs: ended ? elapsed(createdAt, ended.getTime()) : null,
    approvalWaitMs: proposal && approval?.decidedAt ? elapsed(proposal.createdAt, Date.parse(approval.decidedAt)) : null,
    activeMs: active && !active.pending && !active.reserved ? active.consumed : null };
}

/** 原审批的定位来自负责人 Step。只在决定、消费及 Core 原收据三方一致时展示业务完成。 */
async function readEffect(tx: Tx, principal: Principal, taskId: string, scopeId: string,
  tasks: ReturnType<typeof createCrmRenewalTaskParticipant<Tx>>, now: Date, expected?: { runId: string; stepId: string }) {
  const key = { scopeId, taskId };
  const actions = [renewalActionId({ tenantId: principal.tenantId, collaborationId: taskId }), CRM_RENEWAL_AI_ACTION_ID];
  const steps = await tx.aiStep.findMany({ where: { ...key, OR: [{ toolCode: tool.code }, { actionId: { in: actions } }] },
    select: { id: true, runId: true, actionId: true, toolCode: true, toolVersion: true, requestFingerprint: true, effect: true, status: true }, take: 2 });
  const waiting = { state: 'unconfirmed' } as const, unknown = { state: 'unknown' } as const;
  if (expected && (steps[0]?.id !== expected.stepId || steps[0].runId !== expected.runId)) throw conflict();
  if (!steps.length) return { approval: null, business: waiting };
  const [step] = steps;
  if (steps.length !== 1 || !actions.includes(step.actionId) || step.toolCode !== tool.code || step.toolVersion !== tool.version) throw conflict();
  const records = await tx.aiProposalAction.findMany({ where: { ...key, actionId: step.actionId }, take: 2,
    include: { proposalVersion: { include: { proposal: true, approvals: { take: 2 } } }, consumptions: { take: 2 } } });
  const [record] = records;
  const possible = step.effect !== 'NONE' || ['RUNNING', 'SUCCEEDED', 'UNKNOWN'].includes(step.status);
  if (!record) return { approval: null, business: possible ? unknown : waiting };
  if (records.length !== 1 || record.requestFingerprint !== step.requestFingerprint || record.sequence !== 1) throw conflict();
  const version = record.proposalVersion, head = version.proposal, decision = version.approvals[0];
  const payload = version.payload as unknown as AiProposalPayloadDraft<string, string>;
  if (proposals.fingerprintAiProposalDraft(payload) !== version.payloadHash || payload.taskId !== taskId
    || payload.proposalId !== record.proposalId || payload.revision !== record.proposalRevision
    || version.revision !== payload.revision || head.id !== payload.proposalId
    || step.actionId !== CRM_RENEWAL_AI_ACTION_ID && (payload.proposalId !== step.id || payload.revision !== 1)
    || payload.scope.kind !== 'tenant' || payload.scope.tenantId !== principal.tenantId || payload.audience !== 'operator'
    || payload.actions.length !== 1 || payload.atomicity !== 'single_action' || new Date(payload.expiresAt).getTime() !== version.expiresAt.getTime()
    || version.approvals.length > 1 || record.consumptions.length > 1) throw conflict();
  const action = payload.actions[0], customerId = action.target.resourceId;
  const operationId = renewalOperationId({ tenantId: principal.tenantId, ownerId: principal.subjectId, collaborationId: taskId, customerId });
  if (action.actionId !== step.actionId || action.input.recordId !== operationId || action.input.contentHash !== step.requestFingerprint
    || hash(action.input) !== hash(action.preview)) throw conflict();
  if (decision && (decision.actorKind !== 'USER' || decision.actorId !== principal.subjectId || decision.audience !== 'OPERATOR'
    || decision.payloadHash !== version.payloadHash || decision.issuedAt > now || decision.issuedAt >= decision.expiresAt
    || decision.expiresAt.getTime() !== version.expiresAt.getTime() || head.currentRevision !== version.revision
    || head.status !== (decision.decision === 'APPROVED' ? 'CONFIRMED' : 'CANCELLED'))) throw conflict();
  if (!decision && head.status === 'CONFIRMED') throw conflict();
  const approval: NonNullable<CrmRenewalTaskRecord['approval']> = {
    proposalId: record.proposalId, revision: version.revision, payloadHash: version.payloadHash,
    decidedAt: decision?.issuedAt.toISOString() ?? null,
    expiresAt: version.expiresAt.toISOString(), state: decision ? decision.decision === 'APPROVED' ? 'approved' : 'rejected'
      : version.expiresAt <= now ? 'expired' : head.status === 'PENDING_CONFIRMATION' ? 'pending' : 'closed',
  };
  const [consumption] = record.consumptions;
  if (!consumption) return { approval, business: possible ? unknown : waiting };
  if (approval.state !== 'approved' || consumption.approvalId !== decision.id || consumption.businessIdempotencyKey !== operationId
    || consumption.actionFingerprint !== step.requestFingerprint) throw conflict();
  if (consumption.status !== 'COMMITTED' || !consumption.resultRef) return { approval, business: unknown };
  const original = await tasks.receiptOn(tx, principal, customerId, operationId).catch(omitRestrictedCrmData);
  if (original?.status !== 'recorded') return { approval, business: receiptUnavailable };
  const { receipt } = original;
  if (receipt.taskId !== consumption.resultRef || receipt.operationId !== operationId || receipt.customerId !== customerId
    || receipt.revision !== 1 || receipt.action !== 'created') throw conflict();
  return { approval, business: { state: 'recorded' as const, receipt: { ...receipt, action: receipt.action } } };
}

export function createCrmRenewalHistory(input: Options): Reader & Pick<ReturnType<typeof createRenewalMandates>, 'watch'> {
  const { db, crm, clock = () => new Date() } = input;
  const tasks = createCrmRenewalTaskParticipant(crm), members = createCrmAgentGoalAuthority(crm);
  const bodyDatabase = createAiBodyStorageDatabase(db, input.cipher);
  const transactions = createAiTaskTransactionBoundary<Tx>();
  const knowledgeClock = { now: () => clock().getTime() };
  const knowledge = input.workspacePrincipal ? {
    db: bodyDatabase,
    clock: knowledgeClock,
    files: { async read(): Promise<never> { throw new KnowledgeError('unavailable'); } },
    authority: {
      async resolveOn(native: Tx, subject: { tenantId: string; actorId: string }, workspaceId: string): Promise<AiExecutionContext> {
        const resolved = await input.workspacePrincipal!.resolveOn(native, subject, workspaceId);
        if (!resolved || resolved.tenantId !== subject.tenantId || resolved.userId !== subject.actorId
          || resolved.workspaceId !== workspaceId) throw new KnowledgeError('unavailable');
        return {
          contractVersion: AI_CONTRACT_DRAFT_VERSION, audience: 'operator', requestId: randomUUID(),
          authorizedAt: clock().toISOString(), actor: { kind: 'user', userId: resolved.userId },
          scope: { kind: 'workspace', tenantId: resolved.tenantId, workspaceId: resolved.workspaceId },
          access: {
            permissions: [...resolved.permissions], dataScope: resolved.dataScope,
            locationScope: resolved.locationScope.mode === 'all'
              ? { mode: 'all' as const, locationIds: [] as [] }
              : { mode: 'selected' as const, locationIds: [...resolved.locationScope.locationIds] },
            ...(resolved.organizationId ? { organizationId: resolved.organizationId } : {})
          }
        };
      },
      authorizeOn: (native: Tx, context: AiExecutionContext, request: Parameters<typeof authorizePublicKnowledgeReadOn>[2]) =>
        authorizePublicKnowledgeReadOn(native, context, request, knowledgeClock)
    }
  } : undefined;
  const knowledgeReader = knowledge && createPublicAiKnowledgeSourceReader(knowledge);
  const assignments = createRenewalAssignments({ ...input, bodyDatabase, transactions, knowledge, clock });
  const capacity = new GatewayCapacityService({ maxConcurrent: 4, maxQueued: 32, maxQueuedPerTenant: 4, maxWaitMs: 15000 });
  const childInputs = (root: string) => ['customer_analysis', 'rental_analysis', 'policy_knowledge']
    .flatMap(role => [childReference(root, role + ':1'), childReference(root, role + ':2')]);
  // 本人交办仅能登记同一输入的根任务。审阅和停止分别绑定到选中的原任务。
  const taskAuthority = (permission?: Permission) => createPublicTenantTaskAuthority({ db, clock, auth: input.auth, principals: crm.principals,
    assertDataAvailable: input.assertDataAvailable, creationPermission: 'crm:agent:run',
    entryPermission: operation => ['read_metadata', 'read_events', 'read_step_terminal'].includes(operation) ? 'crm:agent:read'
      : permission?.kind === 'reconcile' && (operation === 'claim_recovery_run' || operation === 'release_run') ? 'crm:agent:read'
      : permission?.kind === 'progress' && operation === 'release_run' ? 'crm:agent:read'
      : permission?.kind === 'progress' && operation === 'claim_run' ? 'crm:agent:run'
      : permission && (operation === 'transition_task' || permission.kind === 'review' && operation === 'claim_run') ? 'crm:agent:run' : undefined,
    async assertReference(tx, context, reference) {
      if (!permission) throw denied();
      if (permission.kind === 'progress' || permission.kind === 'reconcile') {
        const rootId = permission.taskId;
        if (permission.kind === 'reconcile' && (reference.kind !== 'task_control'
          || reference.taskId !== rootId && reference.taskId !== permission.participantTaskId)) throw denied();
        const access = aiTaskAccessFromContext(context, rootId, clock());
        const root = await tx.aiTask.findFirst({ where: { ...access.where, sceneCode: scene.code, sceneVersion: scene.version },
          select: { id: true, scopeId: true } });
        if (!root) throw denied();
        if (reference.kind === 'creation') {
          if (reference.sceneCode !== scene.code || !childInputs(rootId).includes(reference.inputRef)) throw denied();
        } else {
          const taskId = reference.kind === 'step' ? (await tx.aiStep.findFirst({ where: { id: reference.stepId,
            scopeId: root.scopeId }, select: { taskId: true } }))?.taskId
            : reference.kind === 'invocation' ? (await tx.aiGatewayInvocation.findFirst({ where: { scopeId: root.scopeId,
              callId: reference.callId, actorId: context.actor.userId, sceneCode: scene.code }, select: { taskId: true } }))?.taskId
              : reference.taskId;
          if (!taskId || taskId !== rootId && !await tx.aiCollaborationDispatch.findFirst({ where: {
            scopeId: root.scopeId, collaborationId: rootId, taskId }, select: { taskId: true } })) throw denied();
        }
      } else if (permission.kind === 'assign') {
        if (reference.kind === 'creation') {
          if (reference.inputRef !== permission.inputRef || reference.sceneCode !== scene.code) throw denied();
        } else {
          if (reference.kind !== 'task_control' || reference.operation) throw denied();
          const { where } = aiTaskAccessFromContext(context, reference.taskId, clock());
          const root = await tx.aiTask.findFirst({ where: { ...where, inputRef: permission.inputRef, status: 'QUEUED',
            sceneCode: scene.code, sceneVersion: scene.version }, select: { id: true } });
          if (!root) throw denied();
        }
      } else if ((reference.kind !== 'task' && reference.kind !== 'task_control') || reference.taskId !== permission.taskId
        || reference.kind === 'task_control' && reference.operation || permission.kind !== 'review' && reference.kind !== 'task_control') throw denied();
      const member = { tenantId: context.scope.tenantId, subjectId: context.actor.userId, audience: 'operator' as const };
      const release = (permission.kind === 'progress' || permission.kind === 'reconcile')
        && reference.kind === 'task_control' && reference.operation === 'release_run';
      const lease = release ? await members.human(tx, member, 'read', 'original_receipt')
        : await members.human(tx, member, 'run', permission.kind === 'reconcile' && permission.settlementOnly ? 'original_receipt' : 'business');
      // 停止和释放本人原 Run 均不依赖新工作所需的付费能力或已撤下的模板。
      if (!release && (permission.kind === 'review' || permission.kind === 'progress')) {
        await input.configurationOn(tx);
        await assignments.entitlementOn(tx, member.tenantId);
      }
      await lease.revalidate();
    },
    async assertTaskAction(reader, context, taskId, operation, tx) {
      const write = operation === 'transition_task' || operation === 'claim_run';
      if (permission?.kind === 'reconcile' && write && (operation !== 'transition_task'
        || permission.participantTaskId !== permission.taskId || taskId !== permission.taskId)) throw denied();
      const stoppingChild = tx && operation === 'transition_task' && (permission?.kind === 'stop' || permission?.kind === 'manual')
        && taskId !== permission.taskId ? permission.taskId : undefined;
      if (write) {
        if (!permission || !context.access.permissions.includes('crm:agent:run')
          || permission.kind !== 'progress' && !stoppingChild && (!tx || permission.kind !== 'assign' && taskId !== permission.taskId)) throw denied();
      } else if (!['read_metadata', 'read_events', 'read_step_terminal'].includes(operation)
        && !(permission?.kind === 'progress' && operation === 'release_run')
        && !(permission?.kind === 'reconcile' && permission.participantTaskId === taskId
          && (operation === 'claim_recovery_run' || operation === 'release_run'))) throw denied();
      const access = aiTaskAccessFromContext(context, taskId, clock());
      // 驳回和停止在同一事务内完成。只允许核准该成员刚驳回的原版本进入取消结算。
      const rejection = permission?.kind === 'review' && operation === 'transition_task' && tx ? permission.rejection : undefined;
      const reviewStates: Prisma.AiTaskWhereInput[] = [{ status: { in: ['WAITING_CONFIRMATION', 'RUNNING'] }, cancelRequestedAt: null }];
      if (rejection?.decision === 'rejected') reviewStates.push({ status: 'CANCEL_REQUESTED', cancelRequestedAt: { not: null },
        proposals: { some: { id: rejection.proposalId, status: 'CANCELLED', currentRevision: rejection.proposalRevision,
          currentVersion: { payloadHash: rejection.reviewedPayloadHash, approvals: { some: {
            actorId: context.actor.userId, actorKind: 'USER', audience: 'OPERATOR', decision: 'REJECTED' } } } } } });
      const task = await reader.aiTask.findFirst({ where: { ...access.where, contractVersion: AI_TASK_DRAFT_VERSION,
        ...(stoppingChild ? { inputRef: { in: childInputs(stoppingChild) },
          collaborationDispatches: { some: { collaborationId: stoppingChild, taskId } } } : {}),
        ...((permission?.kind === 'progress' || permission?.kind === 'reconcile') && taskId !== permission.taskId
          ? { inputRef: { in: childInputs(permission.taskId) } } : {}),
        ...(write && permission?.kind === 'assign' ? { inputRef: permission.inputRef, status: 'QUEUED', cancelRequestedAt: null } : {}),
        ...(write && permission?.kind === 'review' ? { OR: reviewStates } : {}),
        sceneCode: scene.code, sceneVersion: scene.version }, select: { id: true } });
      if (task?.id !== taskId) throw denied();
    } });
  async function withMember<T>(request: Parameters<Reader['read']>[0], principal: Principal,
    work: (bound: Bound) => Promise<T>, permission?: Permission) {
    if (principal.audience !== 'operator') throw denied();
    let bound: Bound | undefined;
    try {
      bound = await taskAuthority(permission).bind(request);
      const member = async () => {
        const current = await bound!.identities.resolve();
        if (current.actor.userId !== principal.subjectId || current.scope.tenantId !== principal.tenantId) throw denied();
        await db.$transaction(async tx => {
          const lease = await members.human(tx, principal, 'read', 'original_receipt');
          await lease.revalidate();
        }, { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 });
      };
      await member();
      const result = await work(bound);
      await member();
      bound.assertCurrent();
      return result;
    } catch (error) {
      if (error instanceof AiTaskRepositoryError) {
        if (error.code === 'AI_ACCESS_DENIED') throw denied();
        if (error.code === 'AI_INVALID_INPUT' || error.code === 'AI_REVISION_CONFLICT') throw conflict();
      }
      if (error instanceof AiApprovalRepositoryError) {
        if (error.code === 'FORBIDDEN') throw denied();
        if (error.code === 'CONFLICT' || error.code === 'INVALID') throw conflict();
      }
      throw error;
    } finally { bound?.close(); }
  }
  function coordinator(authority: Bound, principal: Principal, taskId: string) {
    const sources = createCrmRenewalInputParticipant({ db: bodyDatabase, transactions, sources: { mapping: input.mapping, knowledge },
      clock, configurationOn: input.configurationOn,
      currentOn: (tx, id, purpose) => purpose === 'work' ? authority.actionOn(tx, id, 'transition_task')
        : authority.readActionOn(tx, id, 'read_step_terminal') });
    const collaboration = createPublicAiCollaborationPersistence({ db, authority, transactions, clock,
      assertDataAvailable: input.assertDataAvailable,
      async assertNodeInput(tx, root, node, source) {
        if (root.id !== taskId || root.ownerId !== principal.subjectId || node.nodeId !== 'coordinator:1') throw denied();
        await sources.assertReviewInputOn(tx, root.scopeId, taskId, source);
      } });
    return { collaboration, sources };
  }
  function approvals(authority: Bound, principal: Principal, taskId: string, dispatch?: ReturnType<typeof createPublicAiCollaborationPersistence>) {
    const { collaboration: review, sources } = coordinator(authority, principal, taskId);
    const collaboration = dispatch ?? review;
    return createCrmRenewalFollowup({ db, bodyDatabase, authority, collaboration, crm, sources, approval: {
      clock, transactions, catalogue: { admits: action => action.toolCode === tool.code && action.toolVersion === tool.version
        && action.target.resourceType === CRM_RENEWAL_PROPOSAL_TARGET
        && action.actionId === renewalActionId({ tenantId: principal.tenantId, collaborationId: taskId }) },
      decisions: { async authorize(context, decision) {
        const current = await authority.identities.resolve();
        if (decision.taskId !== taskId || current.actor.userId !== principal.subjectId || current.scope.tenantId !== principal.tenantId
          || !current.access.permissions.includes('crm:agent:run') || context.actor.kind !== 'user' || context.actor.userId !== current.actor.userId
          || context.scope.kind !== 'tenant' || context.scope.tenantId !== current.scope.tenantId || context.audience !== 'operator') return null;
        return { scopeId: decision.scopeId, actorKind: 'user', actorId: current.actor.userId, audience: 'operator' };
      } },
      async verifyDecisionOn(tx, decision, actor) {
        if (decision.taskId !== taskId || actor.actorId !== principal.subjectId) throw denied();
        await authority.actionOn(tx, taskId, 'transition_task');
      },
    } });
  }
  function originalPlan(bound: Bound, principal: Principal, taskId: string) {
    const { sources } = coordinator(bound, principal, taskId);
    const checks = renewalGoalEvidence(step => db.$transaction(async tx => {
      const context = await bound.readActionOn(tx, taskId, 'read_step_terminal');
      const { where } = aiTaskAccessFromContext(context, taskId, clock());
      const task = await tx.aiTask.findFirst({ where, select: { scopeId: true } });
      if (!task) throw denied();
      const effect = await readEffect(tx, principal, taskId, task.scopeId, tasks, clock(), step);
      await bound.readActionOn(tx, taskId, 'read_step_terminal');
      return effect;
    }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    const reader = createPublicTaskObservation({ db: bodyDatabase, planDb: bodyDatabase, clock,
      actions: bound.actions, list: bound.identities.resolve, resultKind: code => code === tool.code ? 'confirmation' : undefined,
      verification: { db: bodyDatabase, sources: checks, resultSources: sources.resultSources } });
    async function assertCurrent(plans: Awaited<ReturnType<typeof reader.plans>>) {
      await db.$transaction(async tx => {
        const original = await assignments.originalOn(tx, bound, taskId);
        checkRenewalPlan(plans, original);
        const row = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: original.root.scopeId,
          revision: plans.task.revision, eventCursor: BigInt(plans.task.cursor) }, select: { id: true } });
        if (!row) throw conflict();
      }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 });
      await bound.actions.resolve(taskId, 'read_events');
    }
    return { reader, assertCurrent };
  }
  // 旧版草稿和最新方案必须通过同一条原成果、映射、知识及本人待办权限链。
  type Assignment = Awaited<ReturnType<typeof assignments.originalOn>>;
  async function analysisOn(tx: Tx, authority: Bound, principal: Principal, taskId: string, checked?: Assignment) {
    const { basis, root, original } = checked ?? await assignments.originalOn(tx, authority, taskId);
    const { sources } = coordinator(authority, principal, taskId);
    const result = await sources.readAnalysisOn(tx, root.scopeId, taskId);
    if (result.manifest.nodeId !== 'coordinator:1' || result.manifest.collaborationId !== taskId
      || result.manifest.goalHash !== root.confirmedInputHash || result.manifest.planRevision !== root.planRevision
      || hash(result.knowledge) !== hash(original.documents.selection)) throw denied();
    const draftBasis = { scopeId: root.scopeId, taskId, ownerId: root.ownerId, runId: result.runId,
      resultId: result.resultId, contentHash: result.contentHash };
    const withDraftAccess = <T>(read: (native: Tx) => Promise<T>) => tasks.readDraftOn(tx, principal, basis.orders.customerId,
      () => read(bindAiBodyStorageTransaction(bodyDatabase, tx)));
    const readDrafts = (revision?: number) => withDraftAccess(async native => {
      const latest = await readRenewalDraftsOn(native, draftBasis);
      if (revision === undefined) return { drafts: latest };
      if (!latest.length || revision > latest[0].revision) throw conflict();
      const latestRevision = latest[0].revision;
      const drafts = revision === latestRevision ? latest : await readRenewalDraftsOn(native, draftBasis, revision);
      return { drafts, latestRevision };
    });
    const validity = async () => {
      await authority.readActionOn(tx, taskId, 'read_step_terminal');
      const checkedAt = clock(), visibleUntil = new Date(Math.min(result.readUntil, Date.parse(basis.visibleUntil)));
      if (visibleUntil <= checkedAt) throw denied();
      return { checkedAt: checkedAt.toISOString(), visibleUntil: visibleUntil.toISOString() };
    };
    const readChanges = () => withDraftAccess(native => readRenewalDraftChangesOn(native, draftBasis));
    return { basis, result, readDrafts, readChanges, validity };
  }
  const mandates = createRenewalMandates({ db, clock, crm, transactions, watch: input.watch, assertDataAvailable: input.assertDataAvailable,
    entitlementOn: assignments.entitlementOn, withMember });
  const { sharedList, ...sharing } = createRenewalSharing({ db, crm, clock, members: input.taskMembers, withMember });
  const service: Reader & Pick<ReturnType<typeof createRenewalMandates>, 'watch'> = {
    ...createRenewalPolicy({ db, crm, clock, watch: mandates.watch, authority: taskAuthority(), assertDataAvailable: input.assertDataAvailable,
      entitlementOn: assignments.entitlementOn }),
    ...mandates,
    ...sharing,
    knowledgeSources(request, principal, query) {
      return withMember(request, principal, async () => {
        if (!input.workspacePrincipal || !knowledgeReader) {
          return { workspaces: [], selectedWorkspaceId: null, items: [], nextAfter: null, truncated: false, unavailable: true };
        }
        return bodyDatabase.$transaction(async tx => {
          const subject = { tenantId: principal.tenantId, actorId: principal.subjectId };
          const workspaces = [...await input.workspacePrincipal!.listWorkspacesOn(tx, subject)];
          const selectedWorkspaceId = query.workspaceId ?? workspaces[0]?.id ?? null;
          if (!selectedWorkspaceId || !workspaces.some(item => item.id === selectedWorkspaceId)) {
            return { workspaces, selectedWorkspaceId: null, items: [], nextAfter: null, truncated: false, unavailable: !!query.workspaceId };
          }
          try {
            const page = await knowledgeReader.listSelectableOn(tx, subject, selectedWorkspaceId, query.after, query.afterChunk);
            const checkedAt = clock();
            if (page.readUntilMs !== undefined && page.readUntilMs <= checkedAt.getTime()) throw new KnowledgeError('unavailable');
            return { workspaces, selectedWorkspaceId: page.workspaceId, items: [...page.items],
              ...(page.readUntilMs !== undefined && { readWindow: { checkedAt: checkedAt.toISOString(),
                visibleUntil: new Date(page.readUntilMs).toISOString() } }),
              nextAfter: page.nextAfter, nextChunk: page.nextChunk, partial: page.partial, truncated: page.truncated, unavailable: false };
          } catch (error) {
            if (error instanceof KnowledgeError) {
              return { workspaces, selectedWorkspaceId, items: [], nextAfter: null, truncated: false, unavailable: true };
            }
            throw error;
          }
        }, { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 });
      });
    },
    progress(request, principal, taskId, command) {
      return withMember(request, principal, authority => advanceRenewal({ db: bodyDatabase, transactions,
        clock, authority, assignments, capacity, secrets: input.cipher, assertDataAvailable: input.assertDataAvailable,
        approvals: collaboration => approvals(authority, principal, taskId, collaboration),
        async receiptOn(tx, id, scopeId) {
          if (id !== taskId) throw denied();
          const { business } = await readEffect(tx, principal, id, scopeId, tasks, clock());
          if (business.state !== 'recorded') return null;
          return { operationId: business.receipt.operationId, taskId: business.receipt.taskId };
        } }, taskId, command), command.action === 'reconcile'
          ? { kind: 'reconcile', taskId, participantTaskId: command.participantTaskId, settlementOnly: !command.approval }
          : { kind: 'progress', taskId });
    },
    plan(request, principal, taskId) {
      return withMember(request, principal, async bound => {
        const { reader, assertCurrent } = originalPlan(bound, principal, taskId);
        const plans = await reader.plans({ taskId });
        await assertCurrent(plans);
        return plans;
      });
    },
    verification(request, principal, taskId) {
      return withMember(request, principal, async bound => {
        const { reader, assertCurrent } = originalPlan(bound, principal, taskId);
        const report = await reader.verification({ taskId });
        await assertCurrent(report.plans);
        return report;
      });
    },
    participantResult(request, principal, taskId, participantTaskId) {
      return withMember(request, principal, authority => db.$transaction(async tx => {
        if (taskId === participantTaskId) throw denied();
        const { basis, root, original } = await assignments.originalOn(tx, authority, taskId);
        const { scopeId } = root;
        // 在读取正文前先核对父子关系。负责人汇总尚未完成时，专业岗位可独立交付已核实的分析。
        await authority.readActionOn(tx, participantTaskId, 'read_step_terminal');
        const dispatch = await tx.aiCollaborationDispatch.findFirst({ where: { scopeId, collaborationId: taskId,
          taskId: participantTaskId, task: { status: 'SUCCEEDED', ownerId: root.ownerId, archivedAt: null } },
          select: { nodeId: true, planRevision: true, inputHash: true } });
        if (!dispatch || root.mode !== 'multi' || dispatch.planRevision > root.planRevision) throw denied();
        const { sources } = coordinator(authority, principal, taskId);
        const result = await sources.readAnalysisOn(tx, scopeId, participantTaskId);
        const { manifest, node, runId, stepId, resultId, actualModel, generatedAt, text } = result;
        const { role, roleVersion, generation } = node;
        if (role === 'coordinator' || manifest.collaborationId !== taskId || manifest.goalHash !== root.confirmedInputHash
          || manifest.nodeId !== dispatch.nodeId || manifest.planRevision !== dispatch.planRevision
          || hash(manifest) !== dispatch.inputHash || hash(manifest.sources) !== hash(original)) throw denied();
        await authority.readActionOn(tx, taskId, 'read_step_terminal');
        const checkedAt = clock(), visibleUntil = new Date(Math.min(result.readUntil, Date.parse(basis.visibleUntil)));
        if (visibleUntil <= checkedAt) throw denied();
        const fields = original.objects.target.fields;
        const evidence = role === 'customer_analysis' ? { customer: { id: basis.orders.customerId, revision: basis.orders.revision,
          kind: fields.kind, lifecycle: fields.lifecycle } } : role === 'rental_analysis'
          ? { orders: basis.orders, selection: basis.selection } : { knowledge: basis.knowledge };
        return CrmRenewalParticipantResultSchema.parse({ taskId, participantTaskId, collaborationRevision: root.revision,
          runId, stepId, role, roleVersion, generation, resultId, planRevision: manifest.planRevision, actualModel, generatedAt, text,
          checkedAt: checkedAt.toISOString(), visibleUntil: visibleUntil.toISOString(), ...evidence });
      }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    },
    result(request, principal, taskId) {
      return withMember(request, principal, authority => db.$transaction(async tx => {
        const { basis, result, readDrafts, validity } = await analysisOn(tx, authority, principal, taskId);
        const saved = await readDrafts().catch(omitRestrictedCrmData);
        return CrmRenewalResultSchema.parse({ taskId, resultId: result.resultId, contentHash: result.contentHash,
          recommendation: result.text, generatedAt: result.generatedAt, sources: basis.orders, goal: basis.goal, drafts: saved?.drafts,
          selection: basis.selection, analyses: result.analyses, actualModel: result.actualModel,
          knowledge: basis.knowledge ?? [],
          customerName: basis.customerName, ...await validity() });
      }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    },
    approvalSnapshot(request, principal, taskId, query) {
      return withMember(request, principal, bound => db.$transaction(async tx => {
        const checked = await assignments.originalOn(tx, bound, taskId);
        const { basis, result, readDrafts, validity } = await analysisOn(tx, bound, principal, taskId, checked);
        const { scopeId } = checked.root;
        const { approval } = await readEffect(tx, principal, taskId, scopeId, tasks, clock(), {
          runId: result.runId, stepId: query.proposalId });
        if (!approval || approval.proposalId !== query.proposalId || approval.revision !== query.proposalRevision
          || approval.payloadHash !== query.reviewedPayloadHash) throw conflict();
        // 即便提审前没有保存草稿，也要先核本人客户与待办的正文读权。原审批到期仅结束执行资格。
        const { drafts } = await readDrafts();
        const { value, payload, step } = await readFrozenRenewalProposalOn(bindAiBodyStorageTransaction(bodyDatabase, tx), scopeId, taskId);
        const { operationId, ...fields } = value.command;
        if (step.runId !== result.runId || proposals.fingerprintAiProposalDraft(payload) !== approval.payloadHash
          || value.tenantId !== principal.tenantId || value.ownerId !== principal.subjectId || value.resultId !== result.resultId
          || value.customerId !== basis.orders.customerId || value.customerRevision !== String(basis.orders.revision)
          || value.planHash !== result.manifest.planHash || value.planRevision !== result.manifest.planRevision
          || value.goalHash !== result.manifest.goalHash || operationId !== basis.operationId
          || value.sourcesHash !== renewalFollowupSourcesHash(result.resultId, result.contentHash, result.manifest, checked.configuration)
          || drafts.length && hash(drafts[0].fields) !== hash(fields)) throw conflict();
        return { taskId, approval, ownerId: value.ownerId, planRevision: value.planRevision, resultId: result.resultId,
          command: value.command, customerName: basis.customerName, drafts, ...await validity() };
      }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    },
    compare(request, principal, taskId, query) {
      return withMember(request, principal, bound => db.$transaction(async tx => {
        if (taskId === query.otherTaskId) throw conflict();
        const first = await assignments.originalOn(tx, bound, taskId);
        const second = await assignments.originalOn(tx, bound, query.otherTaskId);
        if (!first.comparisonKey || first.comparisonKey !== second.comparisonKey || first.root.mode === second.root.mode)
          throw new CrmError('state_conflict', '请选取相同交办依据和政策下的另一种办理方式');
        const deadlines: number[] = [];
        const sample = async (checked: Assignment, expected: number): Promise<CrmRenewalComparison['original']> => {
          const { root, basis } = checked;
          const record = await recordReader(bound, principal, root.id)(tx);
          const primary = record.participants.filter(row => row.generation === 1);
          const supplements = record.participants.filter(row => row.generation === 2);
          if (record.revision !== expected || record.role !== 'coordinator' || !primary.length
            || primary.length !== basis.limits.roles.length || !basis.limits.roles.every(role => primary.some(row => row.role === role))
            || supplements.some(row => !basis.limits.supplementsPerRole || row.role === 'coordinator'
              || !basis.limits.roles.includes(row.role))) throw conflict();
          deadlines.push(Date.parse(record.visibleUntil), Date.parse(basis.visibleUntil));
          let analysis: CrmRenewalComparison['original']['analysis'] = null;
          if (record.hasAnalysis) {
            const { result, readChanges, validity } = await analysisOn(tx, bound, principal, root.id, checked);
            const observed = [result.actualModel, ...result.analyses.map(item => item.actualModel)];
            if (observed.some(model => model?.state !== 'observed' || model.serviceMode !== 'tenant_managed'
              || model.model !== basis.limits.organizationModel?.model || model.configRevision !== basis.limits.organizationModel.routeRevision))
              throw conflict();
            const changes = await readChanges().catch(omitRestrictedCrmData);
            analysis = { actualModel: result.actualModel, resultId: result.resultId, recommendation: result.text,
              ...(changes ?? { savedVersions: null, changedFields: null, editHistory: null }) };
            deadlines.push(Date.parse((await validity()).visibleUntil));
          }
          const timing = await comparisonTiming(tx, root, record);
          const { revision, mode, status, modelUsage, settlement, approval, business, control } = record;
          return { taskId: root.id, revision, mode, status, settlement, modelUsage, analysis, ...timing,
            outcome: business.state, manualSaved: control.manualSaved, approval: approval?.state ?? null,
            roles: record.participants.map(({ role, status, generation }) => ({ role, status, generation })) };
        };
        const original = await sample(first, query.revision);
        const other = await sample(second, query.otherRevision);
        await bound.readActionOn(tx, taskId, 'read_step_terminal');
        await bound.readActionOn(tx, query.otherTaskId, 'read_step_terminal');
        const checkedAt = clock(), visibleUntil = new Date(Math.min(...deadlines));
        if (visibleUntil <= checkedAt) throw denied();
        const { orders, knowledge } = first.basis;
        return { original, other, checkedAt: checkedAt.toISOString(), visibleUntil: visibleUntil.toISOString(),
          sources: { orderCount: orders.orders.length, mappingCoverage: orders.mappingCoverage, knowledgeCount: knowledge?.length ?? 0 } };
      }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    },
    draftHistory(request, principal, taskId, revision) {
      return withMember(request, principal, authority => db.$transaction(async tx => {
        const { result, readDrafts, validity } = await analysisOn(tx, authority, principal, taskId);
        const { latestRevision, drafts } = await readDrafts(revision);
        if (!latestRevision) throw conflict();
        return { taskId, resultId: result.resultId, latestRevision, drafts, ...await validity() };
      }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    },
    prepare(request, principal, command) {
      return withMember(request, principal, bound => assignments.prepare(bound, command));
    },
    basis(request, principal, taskId) {
      return withMember(request, principal, bound => assignments.basis(bound, taskId));
    },
    assign(request, principal, command) {
      const inputRef = renewalInputRef(principal, command.operationId);
      return withMember(request, principal, bound => assignments.assign(bound, command),
        { kind: 'assign', inputRef });
    },
    assignment(request, principal, operationId) {
      return withMember(request, principal, bound => assignments.lookup(bound, operationId));
    },
    control(request, principal, taskId, command) {
      return withMember(request, principal, async bound => {
        const { collaboration } = coordinator(bound, principal, taskId);
        const result = await collaboration.control({ collaborationId: taskId, ...command }, async (tx, root) => {
          await assignments.basisOn(tx, bound, taskId, true);
          const task = await tx.aiTask.findUnique({ where: { id: taskId }, select: { status: true } });
          if (!task) throw conflict();
          await assertRenewalUsageOn(tx, root.scopeId, taskId, principal.tenantId, task.status === 'QUEUED');
        });
        if (result.controlState === 'cancelled') throw conflict();
        return { taskId, revision: result.controlRevision, state: result.controlState };
      }, { kind: 'control', taskId });
    },
    manual(request, principal, taskId, submitted) {
      return withMember(request, principal, async bound => {
        const { customerId, command, reviewedHash, ...revision } = submitted;
        const { collaboration } = coordinator(bound, principal, taskId);
        return collaboration.commitManual({ collaborationId: taskId, ...revision }, async (tx, root) => {
          const basis = await assignments.basisOn(tx, bound, taskId);
          if (basis.orders.customerId !== customerId || basis.limits.reviewedHash !== reviewedHash
            || basis.operationId !== command.operationId) throw conflict();
          const effect = await readEffect(tx, principal, taskId, root.scopeId, tasks, clock());
          if (effect.business.state !== 'unconfirmed' || effect.approval?.state === 'approved') throw conflict();
          // 只有持有服务端接管修订的人，才能沿原动作键走人工表单。旧审批不参与这笔保存。
          await tasks.verifyCreationOn(tx, principal, customerId, command);
          const receipt = await tasks.createManualOn(tx, principal, customerId, command);
          if (receipt.action !== 'created' || receipt.revision !== 1 || receipt.operationId !== basis.operationId
            || receipt.customerId !== customerId) throw conflict();
          return { result: { ...receipt, action: 'created' as const }, object: { coreId: 'crm', resourceType: 'customer-followup',
            resourceId: customerId, revision: basis.orders.revision, stateHash: hash(receipt),
            updatedAt: clock().toISOString(), updatedBySubjectId: principal.subjectId } };
        });
      }, { kind: 'manual', taskId });
    },
    stop(request, principal, taskId, expectedRevision, settle) {
      return withMember(request, principal, async bound => {
        const { collaboration } = coordinator(bound, principal, taskId);
        const result = settle ? await collaboration.settleInterruptedStop({ collaborationId: taskId, expectedRevision, settle })
          : await collaboration.cancel({ collaborationId: taskId, expectedRevision });
        return { taskId: result.collaborationId, revision: result.revision, cancellationRequested: true as const };
      }, settle ? { kind: 'reconcile', taskId, participantTaskId: settle.participantTaskId, settlementOnly: true } : { kind: 'stop', taskId });
    },
    review(request, principal, taskId) {
      return withMember(request, principal, bound => approvals(bound, principal, taskId).review(taskId), { kind: 'review', taskId });
    },
    decide(request, principal, taskId, command) {
      return withMember(request, principal, async bound => {
        const result = await approvals(bound, principal, taskId).decide({ ...command, taskId });
        return { taskId: result.taskId, proposalId: result.proposalId, proposalRevision: result.proposalRevision,
          reviewedPayloadHash: result.payloadHash, decision: result.decision, decidedAt: result.issuedAt.toISOString() };
      }, { kind: 'review', taskId, rejection: command.decision === 'rejected' ? command : undefined });
    },
    list(request, principal, query) {
      if (query.relation === 'participant') return sharedList(request, principal, query);
      return withMember(request, principal, async bound => {
        if (query.relation !== undefined || query.initiatorId && query.initiatorId !== principal.subjectId) throw denied();
        if (query.sceneCode && query.sceneCode !== scene.code) return { items: [], nextCursor: null,
          readValidity: { checkedAt: clock().toISOString(), items: [] } };
        const observation = createPublicTaskObservation({ db, clock, actions: bound.actions, list: bound.identities.resolve,
          resultKind: code => code === tool.code ? 'confirmation' : undefined, observePersistedMetadataPolicy: true,
          collaborationRootsOnly: true });
        return observation.list({ ...query, sceneCode: scene.code, initiatorId: principal.subjectId });
      });
    },
    async observe(request, principal, taskId) {
      const record = await service.read(request, principal, taskId);
      const { revision, status, approval, business, control } = record;
      const deliveries: CrmRenewalObservation['deliveries'] = [];
      let savedDraftRevision: number | undefined;
      let attention: CrmRenewalObservation['attention'] = null, incomplete = false;
      let until = Date.parse(record.visibleUntil);
      if (record.role === 'coordinator') {
        if (business.state === 'recorded') deliveries.push('original_core_receipt');
        const open = !record.cancellationRequested && business.state === 'unconfirmed' && !control.manualSaved
          && record.expiresAt > record.checkedAt;
        const blocker = crmRenewalProgressBlocker(record);
        const available = open && !blocker && control.state === 'active';
        // 人工办理保留独立的 CRM 准入，模型额度耗尽不应遮住已接管的事项。
        const manual = canPrepareCrmRenewalTakeover(record);
        const pendingTakeover = open && control.state === 'taken_over_by_human' && !manual;
        if ((blocker && blocker !== 'working' || pendingTakeover) && !manual) {
          deliveries.push('unresolved');
          attention = { kind: 'exception', id: taskId, revision, expiresAt: null };
        }
        if (!record.modelUsage || !record.resourceUsage || business.state === 'unknown' && business.reason) incomplete = true;
        if (crmRenewalAwaitingSummary(record)) {
          // 每次追加岗位都会使旧提醒失效。打开原任务后才重新取各岗位获权正文。
          attention = { kind: 'analysis_review', id: taskId, revision: record.collaborationRevision, expiresAt: record.expiresAt };
        }
        if (manual) {
          // 手动保存不依赖模型成果。打开事项前先核对本人接管版本、客户与当前待办资格。
          try {
            const basis = await withMember(request, principal, bound => db.$transaction(async tx => {
              const { basis, root } = await assignments.originalOn(tx, bound, taskId);
              const fence = await createPrismaGuiFenceStore({ db: tx, clock }).get(principal.tenantId, taskId);
              if (root.revision !== record.collaborationRevision || root.cancelRequestedAt || !fence
                || fence.controlState !== 'taken_over_by_human' || fence.controlRevision !== control.revision
                || fence.activeOwnerSubjectId !== principal.subjectId || Object.keys(fence.observedBusinessObjects).length) throw conflict();
              await tasks.verifyAssignmentOn(tx, principal, basis.orders.customerId);
              return basis;
            }, { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
            until = Math.min(until, Date.parse(basis.visibleUntil));
            attention = { kind: 'handoff', id: taskId, revision: control.revision, expiresAt: record.expiresAt };
          } catch { incomplete = true; }
        }
        if (record.hasAnalysis) {
          // 一项来源失权时保留独立核实的 CRM 收据。工作台不会预取任何客户正文。
          try {
            const analysis = await service.result(request, principal, taskId);
            until = Math.min(until, Date.parse(analysis.visibleUntil));
            deliveries.push('original_model_output');
            if (analysis.drafts?.length) {
              savedDraftRevision = analysis.drafts[0].revision;
              deliveries.push('original_saved_output');
            }
            if (available && !attention && status === 'waiting_input' && !approval) {
              if (!analysis.drafts) incomplete = true;
              else attention = { kind: 'input', id: analysis.resultId, revision, expiresAt: record.expiresAt };
            }
            if (available && !attention && approval && approval.expiresAt > record.checkedAt
              && (status === 'waiting_confirmation' && approval.state === 'pending'
                || (status === 'waiting_confirmation' || status === 'running') && approval.state === 'approved')) {
              const review = await service.review(request, principal, taskId);
              // 批准写原提案，Task 修订可能不变。不能用同一提案号把旧审批入口当作新执行入口。
              if (review.collaborationRevision !== record.collaborationRevision || review.approvalState !== approval.state || review.expiresAt !== approval.expiresAt
                || review.proposalId !== approval.proposalId || review.proposalRevision !== approval.revision
                || review.reviewedPayloadHash !== approval.payloadHash || review.resultId !== analysis.resultId) throw conflict();
              until = Math.min(until, Date.parse(review.visibleUntil), Date.parse(review.expiresAt));
              attention = { kind: review.approvalState === 'approved' ? 'execution' : 'approval',
                id: review.proposalId, revision: review.proposalRevision, expiresAt: review.expiresAt };
            }
          } catch { incomplete = true; }
        }
        // 核不清的原材料不能生成补充、审批或执行入口。保留任务定位供本人核对，避免待办静默消失。
        if (!attention && (manual || available && (status === 'waiting_input' || status === 'waiting_confirmation'
          || status === 'running' && approval?.state === 'approved'))) {
          incomplete = true;
          attention = { kind: 'exception', id: taskId, revision, expiresAt: null };
          deliveries.push('unresolved');
        }
      }
      const checkedAt = clock();
      if (until <= checkedAt.getTime()) throw denied();
      if (attention?.expiresAt && Date.parse(attention.expiresAt) <= checkedAt.getTime()) attention = null;
      return { taskId, revision, status, checkedAt: checkedAt.toISOString(), visibleUntil: new Date(until).toISOString(),
        attention, deliveries, ...(savedDraftRevision && { savedDraftRevision }), incomplete };
    },
    read(request, principal, taskId) {
      return withMember(request, principal, bound => db.$transaction(recordReader(bound, principal, taskId),
        { isolationLevel: 'RepeatableRead', maxWait: 2500, timeout: 5000 }));
    },
  };
  return service;

  // 原任务与对照共用同一套本人读权、原审批、收据和用量判定。对照的两端必须属于同一读快照。
  function recordReader(bound: Bound, principal: Principal, taskId: string) {
    return async (tx: Tx) => {
        const deadlines: number[] = [];
        async function metadata(id: string, terminal = false) {
          const context = await bound.readActionOn(tx, id, terminal ? 'read_step_terminal' : 'read_metadata');
          const { where } = aiTaskAccessFromContext(context, id, clock());
          const operation = terminal ? 'read_step_terminal' : 'read_metadata';
          const row = await tx.aiTask.findFirst({ where: { ...where, sceneCode: scene.code, sceneVersion: scene.version },
            select: { id: true, scopeId: true, revision: true, eventCursor: true, status: true, updatedAt: true, cancelRequestedAt: true,
              creationKey: true, inputHash: true, actionPolicies: { where: { operation: { in: [operation, 'read_events'] } },
                select: { operation: true, expiresAt: true } } } });
          const policy = row?.actionPolicies.find(item => item.operation === operation);
          if (!row || row.id !== id || !policy) throw denied();
          deadlines.push(policy.expiresAt.getTime());
          return row;
        }
        const task = await metadata(taskId), { scopeId } = task;
        const linked = await tx.aiCollaborationDispatch.findUnique({ where: { scopeId_taskId: { scopeId, taskId } } });
        const rootId = linked?.collaborationId ?? taskId;
        const rootTask = taskId === rootId ? task : await metadata(rootId);
        const root = await tx.aiCollaboration.findUnique({ where: { scopeId_id: { scopeId, id: rootId } } });
        if (!root || root.rootTaskId !== rootId || root.ownerId !== principal.subjectId || root.scopeKind !== 'TENANT'
          || root.templateId !== scene.code || String(root.templateVersion) !== scene.version || root.creationKey !== rootTask.creationKey
          || root.confirmedInputHash !== rootTask.inputHash) throw denied();
        const participants: CrmRenewalTaskRecord['participants'] = [];
        const queued = new Map<string, Date>();
        let incomplete = false;
        const tasksToVerify = new Set([rootId]);
        let role: CrmRenewalTaskRecord['role'] | undefined = rootId === taskId ? 'coordinator' : undefined;
        if (root.planRevision) {
          const plan = await readRenewalPlanOn(tx, root);
          const dispatched = await tx.aiCollaborationDispatch.findMany({ where: { scopeId, collaborationId: root.id }, take: 8 });
          if (dispatched.length > plan.nodes.length || dispatched.some(item => !plan.nodes.some(node => node.nodeId === item.nodeId))) throw conflict();
          // A coordinator can remain queued while a specialist has already lost its lease.
          // Read the original execution, never create a replacement from the task view.
          const now = clock();
          for (const node of plan.nodes) {
            const dispatch = dispatched.find(row => row.nodeId === node.nodeId);
            let item: typeof rootTask | undefined;
            if (node.role === 'coordinator') item = rootTask;
            else if (dispatch) {
              try {
                item = await metadata(dispatch.taskId, true);
              } catch (error) {
                // A withdrawn specialist read must not disclose its identifiers or
                // reduce the aggregate to a partial total. Core receipts have their own read grant.
                if (!(error instanceof CrmError && error.code === 'denied')
                  && !(error instanceof AiTaskRepositoryError && error.code === 'AI_ACCESS_DENIED')) throw error;
                incomplete = true;
                continue;
              }
            }
            if (item && (item.scopeId !== scopeId || item.creationKey !== node.taskKey)
              || dispatch && (dispatch.taskId !== item?.id || dispatch.dispatchKey !== node.dispatchKey)) throw conflict();
            if (item?.id === taskId) role = node.role;
            if (item) tasksToVerify.add(item.id);
            const runs = item ? await tx.aiRun.findMany({ where: { scopeId, taskId: item.id }, take: 2,
              select: { id: true, revision: true, actorKind: true, actorId: true, sequence: true, status: true, fencingToken: true,
                leaseOwnerId: true, leaseExpiresAt: true,
                steps: { orderBy: { sequence: 'desc' }, take: 3, select: { id: true, status: true, effect: true,
                  sequence: true, toolCode: true, toolVersion: true, resultRef: true, errorCode: true } } } }) : [];
            const [run] = runs;
            const verified = runs.length === 1 && run.actorKind === 'USER' && run.actorId === root.ownerId && run.sequence === 1 && run.steps.length <= 2;
            const held = !!run?.leaseOwnerId && !!run.leaseExpiresAt && run.leaseExpiresAt > now;
            const inProgress = held || !!dispatch && dispatch.leaseExpiresAt > now
              && (item?.status === 'QUEUED' || item?.status === 'RUNNING');
            const last = run?.steps[0];
            const missingAnalysis = node.role !== 'coordinator' && item?.status === 'SUCCEEDED'
              && (run?.status !== 'SUCCEEDED' || run.steps.length !== 1 || last.sequence !== 1 || last.status !== 'SUCCEEDED'
                || last.toolCode !== AI_TEXT_MODEL_STEP_CODE || last.toolVersion !== AI_TOOL_DRAFT_VERSION || !last.resultRef);
            const interruptedApproval = taskId === rootId && item?.id === rootId && !root.cancelRequestedAt
              && item.status === 'RUNNING' && verified && run.status === 'RUNNING' && run.leaseOwnerId
              && run.leaseExpiresAt && run.leaseExpiresAt <= now && dispatch && dispatch.leaseExpiresAt <= now
              && last?.status === 'PENDING' && last.effect === 'NONE' && run.steps[1]?.status === 'SUCCEEDED';
            const interrupted = !!item && !held && (root.cancelRequestedAt ? item.status === 'CANCEL_REQUESTED'
              : item.status === 'RUNNING' || item.status === 'WAITING_EXTERNAL')
              && last && ['RUNNING', 'UNKNOWN', 'SUCCEEDED', 'FAILED'].includes(last.status);
            // 仅提供核对定位。租约过期并不能证明该步骤或原用量已结清。
            const interruptedStop = root.cancelRequestedAt && item?.status === 'CANCEL_REQUESTED' && item.cancelRequestedAt
              && verified && !held && dispatch && dispatch.leaseExpiresAt <= now
              && (!last || last.status === 'PENDING' && last.effect === 'NONE')
              ? { participantTaskId: item.id, participantRevision: item.revision, runId: run.id,
                runRevision: run.revision, stepId: last?.id ?? null } : undefined;
            const needsReconciliation = !!item && (!verified || missingAnalysis || !!interrupted || ['WAITING_EXTERNAL', 'CANCEL_REQUESTED'].includes(item.status)
              || !held && item.status === 'QUEUED' && (run.status !== 'QUEUED' || !run.fencingToken.isZero() || !!last)
              || run.steps.some(step => step.status === 'UNKNOWN' || !held && (step.status === 'RUNNING' || step.effect === 'POSSIBLE'))
              || !held && (item.status === 'RUNNING' && node.role !== 'coordinator' || !!run.leaseOwnerId || !!run.leaseExpiresAt));
            if (item?.status === 'QUEUED' && dispatch && !needsReconciliation && !inProgress) queued.set(item.id, dispatch.createdAt);
            // 只传达本人可读的原失败码，未知码及供应商原文不进入任务页。
            const failure = verified && last?.status === 'FAILED' && last.resultRef
              ? CrmRenewalTaskRecordSchema.shape.participants.element.shape.failureCode.safeParse(last.errorCode) : undefined;
            participants.push({ role: node.role, roleVersion: node.roleVersion, generation: node.generation, required: node.required,
              dispatched: !!dispatch,
              ...(failure?.success && { failureCode: failure.data }),
              ...(item && { taskId: item.id, needsReconciliation, inProgress, interruptedStop }),
              ...(interruptedApproval && { interruptedApprovalRunRevision: run.revision }),
              ...(item && verified && interrupted && dispatch && dispatch.leaseExpiresAt <= now
                && { reconcileRevision: item.revision }),
              ...(verified ? { runId: run.id, stepId: run.steps[0]?.id } : {}),
              status: item ? CrmRenewalTaskRecordSchema.shape.status.parse(item.status.toLowerCase()) : null });
          }
        }
        if (!role) throw denied();
        await metadata(taskId, true);
        const hasAnalysis = taskId === rootId && !!await tx.aiStep.findFirst({ where: { scopeId, taskId, sequence: 1,
          toolCode: AI_TEXT_MODEL_STEP_CODE, toolVersion: AI_TOOL_DRAFT_VERSION, status: 'SUCCEEDED', resultRef: { not: null } },
          select: { id: true } });
        const effect = taskId === rootId ? await readEffect(tx, principal, taskId, scopeId, tasks, clock())
          : { approval: null, business: { state: 'unconfirmed' } };
        const fence = await createPrismaGuiFenceStore({ db: tx, clock }).get(principal.tenantId, rootId);
        const state = fence?.controlState ?? 'active';
        if (state === 'cancelled' || fence && fence.activeOwnerSubjectId !== principal.subjectId) throw denied();
        const changes = Object.values(fence?.observedBusinessObjects ?? {});
        const control: CrmRenewalTaskRecord['control'] = { state, revision: fence?.controlRevision ?? 0, manualSaved: changes.length > 0 };
        if (control.manualSaved && taskId === rootId) {
          const [saved] = changes;
          if (changes.length !== 1 || saved.coreId !== 'crm' || saved.resourceType !== 'customer-followup'
            || saved.updatedBySubjectId !== principal.subjectId || control.state !== 'taken_over_by_human'
            || effect.business.state !== 'unconfirmed') throw conflict();
          const operationId = renewalOperationId({ tenantId: principal.tenantId, ownerId: principal.subjectId,
            collaborationId: rootId, customerId: saved.resourceId });
          const original = await tasks.receiptOn(tx, principal, saved.resourceId, operationId).catch(omitRestrictedCrmData);
          effect.business = original?.status === 'recorded' && original.receipt.action === 'created'
            && original.receipt.operationId === operationId && original.receipt.customerId === saved.resourceId
            && original.receipt.revision === 1 && hash(original.receipt) === saved.stateHash
            ? { state: 'recorded', receipt: { ...original.receipt, action: original.receipt.action } } : receiptUnavailable;
        }
        let settlement: CrmRenewalTaskRecord['settlement'] = 'unverified';
        if (taskId === rootId && ['SUCCEEDED', 'PARTIALLY_SUCCEEDED', 'FAILED', 'CANCELLED'].includes(rootTask.status)) {
          settlement = 'settled';
          for (const id of tasksToVerify) {
            if (await aiTaskHasUnresolvedEffects(tx, scopeId, id, { kind: 'TENANT', tenantId: principal.tenantId, workspaceId: null })) {
              settlement = 'pending';
              break;
            }
          }
        }
        let usage;
        if (taskId === rootId && !incomplete) {
          try { usage = await readRenewalUsageOn(tx, root, principal.tenantId, participants); }
          catch (error) {
            if (!(error instanceof AiTaskRepositoryError && error.code === 'AI_RESOURCE_UNAVAILABLE')) throw error;
          }
        }
        const { modelUsage, resourceUsage } = usage ?? { modelUsage: null, resourceUsage: null };
        if (usage) for (const item of participants) {
          const registered = item.taskId && queued.get(item.taskId);
          if (registered) item.queueDeadline = collaborationQueueDeadline(registered, usage.maxQueueMs).toISOString();
        }
        if (taskId === rootId && control.state === 'taken_over_by_human' && !control.manualSaved && !root.cancelRequestedAt) {
          // 接管只拦新派发。待办录入前，按与人工提交相同的原运行和占用检查核实是否还有在途工作。
          const budget = crmRenewalBudgetBlocker({ modelUsage, resourceUsage }, false);
          control.executionSettled = !incomplete && (!budget || budget === 'exhausted')
            && !participants.some(item => item.inProgress || item.needsReconciliation);
          if (control.executionSettled) {
            for (const id of tasksToVerify) {
              if (await aiTaskHasUnsettledExecution(tx, scopeId, id, { kind: 'TENANT', tenantId: principal.tenantId, workspaceId: null })) {
                control.executionSettled = false;
                break;
              }
            }
          }
        }
        if (settlement === 'settled' && (!modelUsage || !resourceUsage || resourceUsage.some(row => row.reserved || row.pending))) {
          settlement = 'pending';
        }
        // 旧交办没有登记事件读取政策。保留原收据入口，禁止补造计划读权。
        const events = taskId === rootId && task.actionPolicies.find(item => item.operation === 'read_events');
        // 换会话后仍可独立核对原收据。只在尚能推进的岗位任务上提示续签。
        const grant = taskId === rootId && !root.cancelRequestedAt && !task.cancelRequestedAt && root.expiresAt > clock()
          && effect.business.state === 'unconfirmed' && !control.manualSaved
          && ['QUEUED', 'RUNNING', 'WAITING_INPUT', 'WAITING_CONFIRMATION'].includes(task.status)
          ? await observeAiCollaborationSessionOn(tx, root, bound, clock) : undefined;
        const reader = await bound.readActionOn(tx, taskId, 'read_step_terminal');
        const shareUntil = taskId === rootId && input.taskMembers && 'access' in reader
          && reader.access.permissions.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)
          ? task.actionPolicies.find(item => item.operation === 'read_metadata')?.expiresAt : undefined;
        const checkedAt = clock();
        if (grant?.state === 'current' && grant.expiresAt > checkedAt) deadlines.push(grant.expiresAt.getTime());
        const grantState = grant?.state === 'current' && grant.expiresAt <= checkedAt ? 'renewal_required' : grant?.state;
        const visibleUntil = new Date(Math.min(...deadlines));
        if (visibleUntil <= checkedAt) throw denied();
        return CrmRenewalTaskRecordSchema.parse({ taskId, role, revision: task.revision, status: task.status.toLowerCase(),
          ...(shareUntil && { shareUntil: shareUntil.toISOString() }),
          ...(events && events.expiresAt >= visibleUntil && { planCursor: task.eventCursor.toString() }),
          updatedAt: task.updatedAt.toISOString(), expiresAt: root.expiresAt.toISOString(), mode: root.mode, planRevision: root.planRevision,
          collaborationRevision: root.revision, cancellationRequested: Boolean(task.cancelRequestedAt || root.cancelRequestedAt), participants, ...effect,
          control, settlement, modelUsage, resourceUsage, roleUsage: usage?.roleUsage, hasAnalysis, grantState,
          ...(root.mode === 'multi' && usage?.supplementsPerRole && { supplementsPerRole: usage.supplementsPerRole }),
          checkedAt: checkedAt.toISOString(), visibleUntil: visibleUntil.toISOString() });
    };
  }
}
