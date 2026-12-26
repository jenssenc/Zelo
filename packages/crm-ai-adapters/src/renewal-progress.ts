/** 续租单层委派。每次从本人原 Task 还原已确认范围，只处理尚未派发的角色、
 * 有确切首跑证据的节点或经本人批准的原待办。已有动作只读取原结果。 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { AiCollaborationNodeId, AiCollaborationPlan, AiCollaborationPlanNode } from '@rental-os/platform-contracts/ai-collaboration';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { prepareAiCollaborationPlan } from '@rental-os/ai-native-server/collaboration-plan';
import { bindPublicAiCollaborationTaskCreation, createPublicAiCollaborationPersistence } from '@rental-os/ai-native-server/collaboration-persistence';
import { createPublicAiTaskPersistence } from '@rental-os/ai-native-server/task-persistence';
import { aiTaskHasUnresolvedEffects } from '@rental-os/ai-native-server/task-observation';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { CRM_RENEWAL_SCENE as scene, type CrmRenewalProgress } from '@rental-os/crm-core/contracts';
import { initialProposal, registerRenewalActions, type createRenewalAssignments } from './renewal-assignment';
import { CrmRenewalSourceManifestSchema, type CrmRenewalSourceManifest } from './renewal-inputs';
import { createRenewalRun, type RenewalRunHost } from './renewal-runner';
import { appendRenewalDraftOn } from './renewal-drafts';
import { assertRenewalUsageOn } from './renewal-policy';

type Tx = Prisma.TransactionClient;
type Host = Pick<RenewalRunHost, 'db' | 'authority' | 'transactions' | 'clock' | 'capacity' | 'secrets' | 'receiptOn'> & {
  assignments: ReturnType<typeof createRenewalAssignments>;
  assertDataAvailable(tx: Tx): Promise<void>;
  approvals(collaboration: RenewalRunHost['collaboration']): RenewalRunHost['followup'];
};
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const options = { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 } as const;
const lead: AiCollaborationNodeId = 'coordinator:1';
export const childReference = (taskId: string, nodeId: string) => 'renewal-node:' + hash([taskId, nodeId]);

export async function advanceRenewal(host: Host, taskId: string, command: CrmRenewalProgress) {
  const { db, authority, transactions, clock, assignments } = host;
  const recovery = command.action === 'reconcile' ? command : undefined;
  const original = await db.$transaction(async tx => {
    const data = await assignments.originalOn(tx, authority, taskId, !recovery);
    if (command.action === 'analyze' || command.action === 'execute') {
      await assertRenewalUsageOn(tx, data.root.scopeId, taskId, data.principal.tenantId, command.action === 'analyze');
    }
    return data;
  }, options);
  const { root, limits, basis, principal } = original, { scopeId, ownerId } = root;
  if (root.revision !== command.expectedRevision || !recovery && (root.cancelRequestedAt || root.expiresAt <= clock())) throw conflict();
  const task = await db.aiTask.findFirst({ where: { scopeId, id: taskId, revision: command.taskRevision,
    cancelRequestedAt: root.cancelRequestedAt ? { not: null } : null } });
  if (!task || task.ownerId !== ownerId || task.inputHash !== root.confirmedInputHash) throw conflict();
  const initial = await db.aiCollaborationGrant.findUnique({ where: { id: taskId } });
  const active = await db.aiCollaborationGrant.findUnique({ where: { id: root.activeGrantId ?? '' } });
  if (!initial || !active || [initial, active].some(item => item.scopeId !== scopeId || item.actorId !== ownerId
    || item.collaborationId !== taskId || item.confirmedInputHash !== task.inputHash)) throw conflict();
  const proposal = initialProposal(basis.limits.roles);
  const plan = prepareAiCollaborationPlan({ collaborationId: taskId, rootCreationKey: root.creationKey,
    mode: basis.limits.mode, currentPlan: null, dispatchedNodes: new Set(), proposal });
  const coordinator = plan.nodes.find(node => node.nodeId === lead);
  if (!coordinator || (root.planRevision !== 1 && (root.planRevision !== 2 || !coordinator.dependsOn.length))) throw conflict();
  const saved = await db.aiCollaborationPlan.findUnique({ where: { scopeId_collaborationId_revision: {
    scopeId, collaborationId: taskId, revision: root.planRevision } } });
  if (!saved || saved.contentHash !== hash(saved.content) || hash({ ...plan, revision: root.planRevision }) !== saved.contentHash) throw conflict();
  const manifests = new Map<AiCollaborationNodeId, CrmRenewalSourceManifest>();
  const parents: { role: string; text: string }[] = [];
  const refs: CrmRenewalSourceManifest['parents'] = [];
  function freeze(node: AiCollaborationPlanNode, version: AiCollaborationPlan) {
    manifests.set(node.nodeId, CrmRenewalSourceManifestSchema.parse({ contractVersion: 'crm-renewal-input-v1',
      scopeId, tenantId: principal.tenantId, ownerId, collaborationId: taskId, nodeId: node.nodeId,
      planRevision: version.revision, planHash: hash(version), inputRevision: version.revision,
      goalHash: root.confirmedInputHash, sources: original.original, parents: node.nodeId === lead ? refs : [] }));
  }
  const collaboration = createPublicAiCollaborationPersistence({ db, transactions, authority, clock,
    assertDataAvailable: host.assertDataAvailable,
    async assertNodeInput(tx, row, node, source) {
      const manifest = manifests.get(node.nodeId);
      if (!manifest || row.id !== taskId || row.ownerId !== ownerId || row.scopeId !== scopeId
        || row.confirmedInputHash !== manifest.goalHash || source.inputRevision !== manifest.inputRevision
        || hash(manifest) !== source.inputHash || row.policyHash !== root.policyHash) throw conflict();
      const live = await assignments.originalOn(tx, authority, taskId, !recovery);
      if (live.original.hash !== original.original.hash || live.basis.limits.reviewedHash !== root.confirmedInputHash) throw conflict();
    } });
  const followup = host.approvals(collaboration);
  if (command.action === 'reauthorize') {
    if (command.reviewedHash !== basis.limits.reviewedHash || !['QUEUED', 'WAITING_INPUT', 'WAITING_CONFIRMATION', 'RUNNING'].includes(task.status)) throw conflict();
    await collaboration.renewGrant({ collaborationId: taskId, expectedRevision: root.revision, creationOperationKey: initial.operationKey,
      operationKey: hash([root.id, root.revision, command.reviewedHash]) }, async tx => {
      const live = await assignments.basisOn(tx, authority, taskId, true);
      await assertRenewalUsageOn(tx, scopeId, taskId, principal.tenantId, task.status === 'QUEUED');
      if (live.limits.reviewedHash !== command.reviewedHash || !await tx.aiTask.findFirst({ where: {
        scopeId, id: taskId, revision: command.taskRevision, status: task.status, cancelRequestedAt: null }, select: { id: true } })) throw conflict();
    });
    return { taskId, state: 'reauthorized' as const };
  }
  if (!recovery && (active.revokedAt || active.expiresAt <= clock()) || command.action === 'analyze' && task.status !== 'QUEUED') throw conflict();
  const { actionPolicyRevision } = active;
  const leaseDeadline = () => new Date(Math.min(root.expiresAt.getTime(), active.expiresAt.getTime(), clock().getTime() + limits.maxLeaseMs));
  let revision = root.revision, planRevision = root.planRevision;
  const dispatchKey = (node: AiCollaborationPlanNode) => ({ scopeId, collaborationId: taskId, nodeId: node.nodeId });
  const dispatchFor = (node: AiCollaborationPlanNode) => db.aiCollaborationDispatch.findUnique({
    where: { scopeId_collaborationId_nodeId: dispatchKey(node) } });
  async function associate(node: AiCollaborationPlanNode, holderId: string, manifest: CrmRenewalSourceManifest) {
    const dispatch = { collaborationId: taskId, expectedRevision: revision, planRevision, nodeId: node.nodeId,
      holderId, leaseExpiresAt: leaseDeadline() };
    if (node.nodeId === lead) {
      await transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: 'task_control', taskId }, () =>
          collaboration.registerDispatchOn(tx, { ...dispatch, taskId })), options));
    } else {
      const inputRef = childReference(taskId, node.nodeId), inputHash = hash(manifest);
      const binding = async (code: string, ref: string, tx?: Tx) => {
        if (code !== scene.code || ref !== inputRef || root.expiresAt <= clock()) throw conflict();
        const context = tx ? await authority.principalOn(tx) : await authority.identities.resolve();
        if (context.actor.userId !== ownerId || context.scope.tenantId !== principal.tenantId) throw conflict();
        return { context, sceneCode: code, sceneVersion: scene.version, inputRef, inputRevision: manifest.inputRevision, inputHash };
      };
      const creation = bindPublicAiCollaborationTaskCreation({ collaboration,
        async select(_tx, ref) {
          if (ref !== inputRef) throw conflict();
          return { kind: 'node', command: dispatch };
        }, original: {
          async resolve(code, ref, tx) { return { ...await binding(code, ref, tx), creationAllowed: true }; },
          async assertCreationOpen(tx, request, grant) {
            if (grant.scopeId !== scopeId || request.creationKey !== node.taskKey || grant.inputHash !== inputHash
              || !await tx.aiTask.findFirst({ where: { scopeId, id: taskId, revision: command.taskRevision,
                status: 'QUEUED', cancelRequestedAt: null } })) throw conflict();
          },
          async registerActions(tx, created) {
            if (created.scopeId !== scopeId || created.inputRef !== inputRef) throw conflict();
            await registerRenewalActions(tx, scopeId, created.taskId, root.expiresAt, new Date(basis.visibleUntil));
          }
        } });
      const tasks = createPublicAiTaskPersistence({ db, actions: authority.actions, transactions, creation, clock,
        creationReceipt: { resolve: binding } });
      const saved = await tasks.create(authority.transaction, { sceneCode: scene.code, inputRef, creationKey: node.taskKey });
      if (saved.replayed) throw conflict();
    }
    revision++;
  }
  async function advance(node: AiCollaborationPlanNode) {
    const manifest = manifests.get(node.nodeId), holderId = randomUUID();
    if (!manifest) throw conflict();
    let dispatch = await dispatchFor(node);
    if (!dispatch) {
      if (command.action !== 'analyze') throw conflict();
      await associate(node, holderId, manifest);
      dispatch = await dispatchFor(node);
    }
    if (!dispatch || dispatch.dispatchKey !== node.dispatchKey || dispatch.inputHash !== hash(manifest)
      || dispatch.inputRevision !== manifest.inputRevision || (dispatch.taskId === taskId) !== (node.nodeId === lead)) throw conflict();
    const id = dispatch.taskId;
    const [run, extra] = await db.aiRun.findMany({ where: { scopeId, taskId: id }, take: 2 });
    if (!run || extra || run.sequence !== 1 || run.actorKind !== 'USER' || run.actorId !== ownerId) throw conflict();
    if (recovery && (recovery.participantTaskId !== id || recovery.runId !== run.id || run.status !== 'RUNNING')) throw conflict();
    if (recovery?.approval) {
      const { runRevision, ...approval } = recovery.approval;
      if (node.nodeId !== lead || run.revision !== runRevision || recovery.stepId !== approval.proposalId
        || recovery.participantRevision !== command.taskRevision || task?.status !== 'RUNNING') throw conflict();
      await collaboration.reconcileApprovedWait({ collaborationId: taskId, expectedRevision: revision,
        taskRevision: command.taskRevision, runId: run.id, runRevision, approval }, async tx => {
        const analysis = await followup.sources.readAnalysisOn(tx, scopeId, taskId);
        if (analysis.runId !== run.id || hash(analysis.manifest) !== hash(manifest) || analysis.readUntil <= clock().getTime()) throw conflict();
      });
      return { taskId, state: 'read_original' as const };
    }
    if (node.nodeId !== lead && run.status === 'SUCCEEDED') return;
    if (command.action === 'save_draft') {
      if (node.nodeId !== lead || task?.status !== 'WAITING_INPUT') throw conflict();
      return transactions.withAiTaskTransactionAuthority(authority.transaction, () => db.$transaction(tx =>
        transactions.withAiTaskTransaction(tx, { kind: 'task_control', taskId }, async () => {
          const held = await collaboration.assertCoordinatorOn(tx, taskId);
          const result = await followup.sources.readAnalysisOn(tx, scopeId, taskId);
          if (held.scopeId !== scopeId || held.ownerId !== ownerId || result.runId !== run.id || hash(result.manifest) !== hash(manifest)
            || held.planHash !== result.manifest.planHash || held.expiresAt <= clock()) throw conflict();
          const { resultId, contentHash } = result;
          const draft = await appendRenewalDraftOn(tx, { scopeId, taskId, runId: run.id, ownerId, resultId, contentHash },
            command, actionPolicyRevision, new Date(result.readUntil), clock());
          if (held.expiresAt <= clock()) throw conflict();
          return { state: 'draft_saved' as const, taskId, resultId, contentHash, draft };
        }), options));
    }
    const runtime = createRenewalRun({ ...host, collaboration, followup, original, node, manifest,
      inputRef: node.nodeId === lead ? original.inputRef : childReference(taskId, node.nodeId),
      parents: node.nodeId === lead ? parents : [], taskId: id, runId: run.id });
    if (recovery) {
      const { participantTaskId, participantRevision, runId, stepId } = recovery;
      const claim = await collaboration.claimDispatch({ collaborationId: taskId, expectedRevision: revision, nodeId: node.nodeId,
        holderId, leaseExpiresAt: new Date(clock().getTime() + limits.maxLeaseMs), planRevision, expectedFence: String(dispatch.fence),
        reconcile: { participantTaskId, participantRevision, runId, stepId } });
      if (claim.replayed || claim.purpose !== 'original_only') throw conflict();
      await runtime.reconcile(claim, recovery);
      return { taskId, state: 'read_original' as const };
    }
    if (command.action === 'propose') {
      await runtime.propose(command);
      return;
    }
    if (command.action === 'execute' && task?.status === 'WAITING_CONFIRMATION') {
      await collaboration.continueCoordinator({ taskId, expectedRevision: revision, taskRevision: command.taskRevision,
        from: 'WAITING_CONFIRMATION' }, async (tx, current) => {
        await followup.verifyApprovedOn(tx, taskId, command);
        return { result: null, taskRevision: current.taskRevision, runRevision: current.lease.revision };
      });
      revision++;
      dispatch = await dispatchFor(node);
      if (!dispatch) throw conflict();
    }
    if (command.action === 'analyze' && (run.status !== 'QUEUED' || !run.fencingToken.isZero())) throw conflict();
    const claim = await collaboration.claimDispatch({ collaborationId: taskId, expectedRevision: revision, nodeId: node.nodeId,
      holderId, leaseExpiresAt: leaseDeadline(), planRevision, expectedFence: String(dispatch.fence) },
      command.action === 'execute' ? { proposalId: command.proposalId, proposalRevision: command.proposalRevision,
        reviewedPayloadHash: command.reviewedPayloadHash } : undefined);
    if (claim.replayed || claim.purpose !== 'new_work') throw conflict();
    revision = claim.revision;
    const result = await runtime.run(claim, command.action === 'execute');
    if (node.nodeId !== lead && result.status !== 'succeeded') throw conflict();
  }
  // 单独核对某个岗位时不读取无关岗位的模型正文，也不触发后续岗位或汇总。
  if (recovery && recovery.participantTaskId !== taskId) {
    const target = await db.aiCollaborationDispatch.findFirst({ where: { scopeId, collaborationId: taskId,
      taskId: recovery.participantTaskId }, select: { nodeId: true } });
    const node = plan.nodes.find(item => item.nodeId === target?.nodeId && item.nodeId !== lead);
    if (!node) throw conflict();
    freeze(node, plan);
    const result = await advance(node);
    if (!result) throw conflict();
    return result;
  }
  for (const node of plan.nodes.filter(item => item.nodeId !== lead)) {
    freeze(node, plan);
    if (command.action === 'analyze') await advance(node);
    const dispatch = await dispatchFor(node);
    if (!dispatch || dispatch.dispatchKey !== node.dispatchKey) throw conflict();
    const originalResult = await db.$transaction(async tx => {
      if (await aiTaskHasUnresolvedEffects(tx, scopeId, dispatch.taskId,
        { kind: 'TENANT', tenantId: principal.tenantId, workspaceId: null })) throw conflict();
      return followup.sources.readAnalysisOn(tx, scopeId, dispatch.taskId);
    }, options);
    if (hash(originalResult.manifest) !== dispatch.inputHash || originalResult.manifest.nodeId !== node.nodeId) throw conflict();
    refs.push({ nodeId: node.nodeId, taskId: dispatch.taskId, resultId: originalResult.resultId,
      contentHash: originalResult.contentHash, manifestHash: dispatch.inputHash });
    parents.push({ role: node.role, text: originalResult.text });
  }
  if (refs.length) {
    // 只替换尚未派发的汇总输入，已完成的专业节点继续绑定第一版任务及原账。
    const next = { ...proposal, expectedRevision: plan.revision };
    const revisionPlan = prepareAiCollaborationPlan({ collaborationId: taskId, rootCreationKey: root.creationKey,
      mode: basis.limits.mode, currentPlan: plan, dispatchedNodes: new Set(refs.map(ref => ref.nodeId as AiCollaborationNodeId)), proposal: next });
    freeze(coordinator, revisionPlan);
    if (planRevision === 1) {
      if (command.action !== 'analyze') throw conflict();
      const inputs = new Map([...manifests].map(([id, value]) => [id, { inputHash: hash(value), inputRevision: value.inputRevision }]));
      const saved = await collaboration.replacePlan({ collaborationId: taskId, expectedRevision: revision }, next, inputs);
      revision = saved.revision;
      planRevision = saved.plan.revision;
    }
  } else freeze(coordinator, plan);
  const receipt = await advance(coordinator);
  if (receipt) return receipt;
  if (command.action === 'save_draft') throw conflict();
  return { taskId, state: command.action === 'propose' ? 'awaiting_approval' as const : 'read_original' as const };
}
