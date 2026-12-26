/** 续租单层委派。每次从本人原 Task 还原已确认范围，只处理尚未派发的角色、
 * 有确切首跑证据的节点或经本人批准的原待办。已有动作只读取原结果。 */
import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import type { AiCollaborationNodeId, AiCollaborationPlan, AiCollaborationPlanNode } from '@rental-os/platform-contracts/ai-collaboration';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { bindPublicAiCollaborationTaskCreation, createPublicAiCollaborationPersistence } from '@rental-os/ai-native-server/collaboration-persistence';
import { createPublicAiTaskPersistence } from '@rental-os/ai-native-server/task-persistence';
import { aiTaskHasUnresolvedEffects } from '@rental-os/ai-native-server/task-observation';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import { CRM_RENEWAL_SCENE as scene, type CrmRenewalProgress } from '@rental-os/crm-core/contracts';
import { registerRenewalActions, waitingRenewalInput, type createRenewalAssignments } from './renewal-assignment';
import { readRenewalStagesOn, reviseRenewalPlan } from './renewal-stages';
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
  const analyzing = command.action === 'analyze' || command.action === 'specialists' || command.action === 'supplement';
  const { original, stages } = await db.$transaction(async tx => {
    const data = await assignments.originalOn(tx, authority, taskId, !recovery);
    if (analyzing || command.action === 'execute') {
      await assertRenewalUsageOn(tx, data.root.scopeId, taskId, data.principal.tenantId, analyzing);
    }
    return { original: data, stages: await readRenewalStagesOn(tx, data) };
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
  const { plan } = stages;
  const coordinator = plan.nodes.find(node => node.nodeId === lead);
  if (!coordinator || (command.action === 'specialists' || command.action === 'supplement') && stages.ready) throw conflict();
  if (command.action === 'supplement' && !limits.supplementsPerRole) throw conflict();
  const manifests = new Map<AiCollaborationNodeId, CrmRenewalSourceManifest>();
  const results = new Map<AiCollaborationNodeId, { reference: CrmRenewalSourceManifest['parents'][number];
    role: string; text: string }>();
  function previous(id: AiCollaborationNodeId) {
    const result = results.get(id);
    if (!result) throw conflict();
    return result;
  }
  function freeze(node: AiCollaborationPlanNode, version: AiCollaborationPlan) {
    manifests.set(node.nodeId, CrmRenewalSourceManifestSchema.parse({ contractVersion: 'crm-renewal-input-v1',
      scopeId, tenantId: principal.tenantId, ownerId, collaborationId: taskId, nodeId: node.nodeId,
      planRevision: version.revision, planHash: hash(version), inputRevision: version.revision,
      goalHash: root.confirmedInputHash, sources: original.original,
      parents: node.dependsOn.map(id => previous(id).reference) }));
  }
  let supplement: { waiting: ReturnType<typeof waitingRenewalInput>; role: Exclude<AiCollaborationPlanNode['role'], 'coordinator'> } | undefined;
  const collaboration = createPublicAiCollaborationPersistence({ db, transactions, authority, clock,
    assertDataAvailable: host.assertDataAvailable,
    async assertNodeInput(tx, row, node, source) {
      if (row.id !== taskId || row.ownerId !== ownerId || row.scopeId !== scopeId || row.policyHash !== root.policyHash
        || row.confirmedInputHash !== root.confirmedInputHash) throw conflict();
      if (supplement && node.nodeId === lead) {
        const { waiting, role } = supplement;
        if (command.action !== 'supplement' || source.inputRevision !== waiting.inputRevision || source.inputHash !== waiting.inputHash
          || !await tx.aiTask.findFirst({ where: { scopeId, id: taskId, revision: command.taskRevision,
            status: 'QUEUED', cancelRequestedAt: null }, select: { id: true } })) throw conflict();
        await assertRenewalUsageOn(tx, scopeId, taskId, principal.tenantId, true, role);
        return;
      }
      const manifest = manifests.get(node.nodeId);
      if (!manifest || row.confirmedInputHash !== manifest.goalHash || source.inputRevision !== manifest.inputRevision
        || hash(manifest) !== source.inputHash) throw conflict();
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
  if (!recovery && (active.revokedAt || active.expiresAt <= clock()) || analyzing && task.status !== 'QUEUED') throw conflict();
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
      if (!analyzing) throw conflict();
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
      parents: node.dependsOn.map(id => {
        const { role, text } = previous(id);
        return { role: id.endsWith(':2') ? role + ':2' : role, text };
      }), taskId: id, runId: run.id });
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
    if (analyzing && (run.status !== 'QUEUED' || !run.fencingToken.isZero())) throw conflict();
    const claim = await collaboration.claimDispatch({ collaborationId: taskId, expectedRevision: revision, nodeId: node.nodeId,
      holderId, leaseExpiresAt: leaseDeadline(), planRevision, expectedFence: String(dispatch.fence) },
      command.action === 'execute' ? { proposalId: command.proposalId, proposalRevision: command.proposalRevision,
        reviewedPayloadHash: command.reviewedPayloadHash } : undefined);
    if (claim.replayed || claim.purpose !== 'new_work') throw conflict();
    revision = claim.revision;
    const result = await runtime.run(claim, command.action === 'execute');
    if (node.nodeId !== lead && result.status !== 'succeeded') throw conflict();
  }
  async function readSpecialist(node: AiCollaborationPlanNode) {
    const dispatch = await dispatchFor(node);
    if (!dispatch || dispatch.dispatchKey !== node.dispatchKey) throw conflict();
    const result = await db.$transaction(async tx => {
      if (await aiTaskHasUnresolvedEffects(tx, scopeId, dispatch.taskId,
        { kind: 'TENANT', tenantId: principal.tenantId, workspaceId: null })) throw conflict();
      return followup.sources.readAnalysisOn(tx, scopeId, dispatch.taskId);
    }, options);
    const expected = manifests.get(node.nodeId);
    if (!expected || hash(result.manifest) !== hash(expected) || dispatch.inputHash !== hash(expected)
      || result.node.nodeId !== node.nodeId || result.readUntil <= clock().getTime()) throw conflict();
    results.set(node.nodeId, { role: node.role, text: result.text, reference: { nodeId: node.nodeId,
      taskId: dispatch.taskId, resultId: result.resultId, contentHash: result.contentHash, manifestHash: dispatch.inputHash } });
  }
  function frozenInputs() {
    return new Map([...manifests].map(([id, value]) => [id, { inputHash: hash(value), inputRevision: value.inputRevision }]));
  }
  // 单独核对某个岗位时只重读其直接依赖，不触发后续岗位或汇总。
  if (recovery && recovery.participantTaskId !== taskId) {
    const target = await db.aiCollaborationDispatch.findFirst({ where: { scopeId, collaborationId: taskId,
      taskId: recovery.participantTaskId }, select: { nodeId: true } });
    const node = plan.nodes.find(item => item.nodeId === target?.nodeId && item.nodeId !== lead);
    if (!node) throw conflict();
    for (const id of node.dependsOn) {
      const base = plan.nodes.find(item => item.nodeId === id);
      if (!base || base.role !== node.role || base.generation !== 1) throw conflict();
      freeze(base, stages.inputPlan(base));
      await readSpecialist(base);
    }
    freeze(node, stages.inputPlan(node));
    const result = await advance(node);
    if (!result) throw conflict();
    return result;
  }
  for (const node of plan.nodes.filter(item => item.nodeId !== lead)) {
    freeze(node, stages.inputPlan(node));
    if (command.action === 'analyze' || command.action === 'specialists') await advance(node);
    await readSpecialist(node);
  }
  if (command.action === 'specialists') return { taskId, state: 'read_original' as const };
  if (command.action === 'supplement') {
    const base = plan.nodes.find(node => results.get(node.nodeId)?.reference.taskId === command.participantTaskId);
    if (!base || base.role === 'coordinator' || base.generation !== 1 || previous(base.nodeId).reference.resultId !== command.resultId) throw conflict();
    const { proposal, next } = reviseRenewalPlan(plan, base.role);
    const added = next.nodes.find(node => node.role === base.role && node.generation === 2);
    if (!added) throw conflict();
    freeze(added, next);
    const waiting = waitingRenewalInput(next, scopeId, principal.tenantId, ownerId, root.confirmedInputHash, original.original.hash);
    supplement = { waiting, role: base.role };
    const inputs = frozenInputs();
    inputs.set(lead, waiting);
    const saved = await collaboration.replacePlan({ collaborationId: taskId, expectedRevision: revision }, proposal, inputs);
    supplement = undefined;
    if (saved.replayed || hash(saved.plan) !== hash(next)) throw conflict();
    revision = saved.revision;
    planRevision = saved.plan.revision;
    await advance(added);
    await readSpecialist(added);
    return { taskId, state: 'read_original' as const };
  }
  if (stages.ready) freeze(coordinator, plan);
  else {
    if (command.action !== 'analyze') throw conflict();
    const { proposal, next } = reviseRenewalPlan(plan);
    freeze(coordinator, next);
    const saved = await collaboration.replacePlan({ collaborationId: taskId, expectedRevision: revision }, proposal, frozenInputs());
    if (saved.replayed || hash(saved.plan) !== hash(next)) throw conflict();
    revision = saved.revision;
    planRevision = saved.plan.revision;
  }
  const receipt = await advance(coordinator);
  if (receipt) return receipt;
  if (command.action === 'save_draft') throw conflict();
  return { taskId, state: command.action === 'propose' ? 'awaiting_approval' as const : 'read_original' as const };
}
