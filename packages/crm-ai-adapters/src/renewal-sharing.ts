/** 本人续租任务的限时只读参与关系。原任务、成员分配、关系和操作收据在同一事务复核。
 * 参与人只进公共摘要读口，不能以任务关系读取客户、对话、专业分析或审批。 */
import type { Prisma, PrismaClient } from '@prisma/client';
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION, isAiTaskParticipantValue, type AiTaskParticipantQuery,
  type AiTaskParticipantOperation, type AiTaskParticipantOperationQuery, type AiTaskReadRelationEvidence,
  type SystemUserRow } from '@rental-os/platform-contracts';
import { AI_CONTRACT_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-gateway';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { createExplicitTaskReadRelationPolicy, createPersistedTaskReadRelationSource, createRelatedTaskObservation,
  createTaskReadRelationManagement, EXPLICIT_TASK_RELATION_PRODUCER, prepareExplicitTaskReadRelation,
  readStoredTaskReadRelation, type TaskRelationSubject } from '@rental-os/ai-native-server/task-observation';
import { aiPersistenceScopeColumns } from '@rental-os/ai-native-server/task-steps';
import { AiTaskRepositoryError } from '@rental-os/ai-native-server/task-errors';
import type { createPublicTenantTaskAuthority } from '@rental-os/ai-native-server/public-tenant-task-authority';
import { createCrmAgentGoalAuthority } from '@rental-os/crm-core/collaboration';
import { CRM_RENEWAL_SCENE as scene, CrmError, CrmCustomerAccessCandidatesSchema } from '@rental-os/crm-core/contracts';
import type { CrmHttpApplication } from '@rental-os/crm-core/nest';

type Tx = Prisma.TransactionClient;
type Reader = NonNullable<CrmHttpApplication['renewalTasks']>;
type Principal = Parameters<Reader['list']>[1];
type Request = Parameters<Reader['list']>[0];
type Bound = Awaited<ReturnType<ReturnType<typeof createPublicTenantTaskAuthority>['bind']>>;
type CandidateQuery = Parameters<Reader['shareCandidates']>[3];
type Sharing = Pick<Reader, 'shareRead' | 'shareReplace' | 'shareOperation' | 'shareCandidates'> & { sharedList: Reader['list'] };
export interface RenewalTaskMembers {
  revision(tx: Tx, tenantId: string, userId: string): Promise<number>;
  lock(tx: Tx, tenantId: string, userId: string): Promise<SystemUserRow>;
  candidates(tx: Tx, tenantId: string, query: CandidateQuery): Promise<{ id: string }[]>;
  user(tx: Tx, id: string): Promise<SystemUserRow | undefined>;
}
type Management = { tx: Tx; members: RenewalTaskMembers; scopeId: string; expiresAt: Date; revalidate(): Promise<void> };
const participant = { relation: 'participant', audience: 'operator' } as const;
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const notSubmitted = () => new CrmError('sharing_not_submitted', '共享条件已变化，请重新核对原任务与成员');
const auditAction = 'ai-task.participant-relation';
const auditId = (owner: Principal, operationId: string) => 'atp-' + hash([owner.tenantId, null, owner.subjectId, operationId]).slice(0, 32);
const eligible = (user: SystemUserRow | undefined, owner: Principal, id: string): user is SystemUserRow => !!user
  && user.id === id && id !== owner.subjectId && user.tenantId === owner.tenantId && user.isActive && !user.isSaasAdmin
  && !user.mustChangePassword && ['own', 'all'].includes(user.dataScope) && hasEffectivePermission(user.permissions, 'crm:agent:read');

async function existing(management: Management, owner: Principal, query: AiTaskParticipantQuery) {
  if (query.subjectId === owner.subjectId) throw denied();
  const item = await readStoredTaskReadRelation(management.tx, { ...participant, tenantId: owner.tenantId,
    scopeId: management.scopeId, taskId: query.taskId, subjectId: query.subjectId });
  if (item && (item.producerId !== EXPLICIT_TASK_RELATION_PRODUCER || item.projections.length !== 1
    || item.projections[0] !== 'metadata')) throw conflict();
  return item;
}

async function original({ tx, scopeId }: Management, owner: Principal, query: AiTaskParticipantOperationQuery) {
  const row = await tx.operationLog.findUnique({ where: { id: auditId(owner, query.operationId) } });
  if (!row) return null;
  const detail = row.detail;
  if (row.action !== auditAction || row.tenantId !== owner.tenantId || row.userId !== owner.subjectId || row.workspaceId !== null
    || !detail || typeof detail !== 'object' || Array.isArray(detail) || detail.scopeId !== scopeId
    || typeof detail.commandHash !== 'string' || !/^[a-f0-9]{64}$/u.test(detail.commandHash)
    || !isAiTaskParticipantValue('AiTaskParticipantOperation', detail.receipt) || detail.receipt.state !== 'committed'
    || detail.receipt.operationId !== query.operationId || detail.receipt.participant.taskId !== query.taskId
    || detail.receipt.participant.subjectId !== query.subjectId) throw conflict();
  return { receipt: detail.receipt, commandHash: detail.commandHash };
}

export function createRenewalSharing(input: {
  db: PrismaClient; clock(): Date; members?: RenewalTaskMembers;
  crm: Parameters<typeof createCrmAgentGoalAuthority<Tx>>[0];
  withMember<T>(request: Request, principal: Principal, work: (bound: Bound) => Promise<T>): Promise<T>;
}): Sharing {
  const { db, clock, crm, members } = input;
  const human = createCrmAgentGoalAuthority(crm);
  async function memberBinding(tx: Tx, tenantId: string, userId: string) {
    if (!members) throw unavailable();
    const revision = await members.revision(tx, tenantId, userId);
    if (!Number.isSafeInteger(revision) || revision <= 0) throw denied();
    return hash(['crm', tenantId, userId, revision]);
  }
  function manage<T>(request: Request, owner: Principal, taskId: string, consume: (value: Management) => Promise<T>) {
    return input.withMember(request, owner, bound => db.$transaction(async tx => {
      if (!members) throw unavailable();
      const lease = await human.human(tx, owner, 'read', 'original_receipt');
      const context = await bound.readActionOn(tx, taskId, 'read_metadata');
      if (!('access' in context) || !context.access.permissions.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)) throw denied();
      const authorize = async () => {
        const task = await tx.aiTask.findFirst({ where: { id: taskId, ownerId: owner.subjectId, audience: 'OPERATOR',
          ownerKind: 'USER', sceneCode: scene.code, sceneVersion: scene.version, archivedAt: null,
          scope: aiPersistenceScopeColumns(context.scope), rootCollaborations: { some: { id: taskId, ownerId: owner.subjectId,
            templateId: scene.code, templateVersion: Number(scene.version) } } }, select: { scopeId: true,
            actionPolicies: { where: { operation: 'read_metadata' }, select: { expiresAt: true, revision: true } } } });
        if (!task || task.actionPolicies.length !== 1 || task.actionPolicies[0].expiresAt <= clock()) throw denied();
        return { scopeId: task.scopeId, revision: task.actionPolicies[0].revision, expiresAt: task.actionPolicies[0].expiresAt };
      };
      const task = await authorize();
      const revalidate = async () => {
        await lease.revalidate();
        const current = await authorize();
        if (current.scopeId !== task.scopeId || current.revision !== task.revision || current.expiresAt.getTime() !== task.expiresAt.getTime())
          throw conflict();
      };
      const result = await consume({ tx, members, scopeId: task.scopeId, expiresAt: task.expiresAt, revalidate });
      await revalidate();
      await bound.readActionOn(tx, taskId, 'read_metadata');
      return result;
    }, { isolationLevel: 'Serializable', maxWait: 2500, timeout: 5000 }));
  }
  return {
    sharedList(request, principal, query) {
      if (query.relation !== 'participant' || query.initiatorId || query.sceneCode && query.sceneCode !== scene.code) throw denied();
      return input.withMember(request, principal, bound => db.$transaction(async tx => {
        const lease = await human.human(tx, principal, 'read', 'original_receipt');
        const context = await bound.principalOn(tx);
        const scope = await tx.aiScope.findFirst({ where: aiPersistenceScopeColumns(context.scope), select: { id: true } });
        if (!scope) throw unavailable();
        const binding = await memberBinding(tx, principal.tenantId, principal.subjectId);
        // The original principal and assignment are held for the bounded page; no remote lookups in the relation reader.
        const subject = async () => {
          bound.assertCurrent();
          return { scopeId: scope.id, context, memberBinding: binding };
        };
        const policy = createExplicitTaskReadRelationPolicy({ db: tx, subject, clock });
        const source = createPersistedTaskReadRelationSource({ db: tx, relation: 'participant', policy, clock });
        const observation = createRelatedTaskObservation({ db: tx, subject, sources: [source], clock });
        const page = await observation.list({ ...query, sceneCode: scene.code });
        const roots = await tx.aiCollaboration.count({ where: { scopeId: scope.id, templateId: scene.code,
          templateVersion: Number(scene.version), rootTaskId: { in: page.items.map(task => task.taskId) } } });
        if (roots !== page.items.length || page.items.some(item => item.sceneVersion !== scene.version)) throw denied();
        await lease.revalidate();
        bound.assertCurrent();
        return page;
      }, { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 }));
    },
    shareCandidates(request, owner, taskId, query) {
      return manage(request, owner, taskId, async ({ tx, members, scopeId }) => {
        const { limit, sharedOnly } = query;
        if (!sharedOnly) await crm.access.requireBusinessAdmission(tx, 'crm');
        // Revocation remains available after the target's membership or permissions have been removed.
        const candidates = sharedOnly ? (await tx.aiTaskReadRelation.findMany({ where: { ...participant, scopeId, taskId,
          producerId: EXPLICIT_TASK_RELATION_PRODUCER, state: 'active', expiresAt: { gt: clock() }, subjectId: { gt: query.after ?? '' } },
          select: { subjectId: true }, orderBy: { subjectId: 'asc' }, take: limit + 1 })).map(row => ({ id: row.subjectId }))
          : await members.candidates(tx, owner.tenantId, query);
        const rows = [];
        for (const { id } of candidates.slice(0, limit)) {
          const user = await members.user(tx, id);
          if (eligible(user, owner, id)) rows.push({ memberId: id, displayName: user.displayName });
          else if (sharedOnly) rows.push({ memberId: id, displayName: id });
        }
        return CrmCustomerAccessCandidatesSchema.parse({ rows, next: candidates.length > limit ? candidates[limit - 1].id : undefined });
      });
    },
    shareRead(request, owner, query) {
      return manage(request, owner, query.taskId, async management => {
        const row = await existing(management, owner, query);
        if (!row) return { state: 'not_observed' as const };
        const state = row.state === 'active' && Date.parse(row.expiresAt) <= clock().getTime() ? 'expired' as const : row.state;
        return { state: 'observed' as const, participant: { ...query, revision: row.revision, state, expiresAt: row.expiresAt } };
      });
    },
    shareOperation(request, owner, query) {
      return manage(request, owner, query.taskId, async management => (await original(management, owner, query))?.receipt
        ?? { state: 'not_observed' as const, operationId: query.operationId });
    },
    shareReplace(request, owner, command) {
      return manage(request, owner, command.taskId, async management => {
        const { tx, scopeId, members } = management;
        const { taskId, subjectId, operationId, expectedRevision, state } = command;
        const commandHash = hash(command), previous = await original(management, owner, command);
        if (previous) {
          if (previous.commandHash !== commandHash) throw conflict();
          return previous.receipt;
        }
        const before = await existing(management, owner, command);
        const revision = (expectedRevision ?? 0) + 1;
        if ((before?.revision ?? null) !== expectedRevision || revision > 2147483647) throw notSubmitted();
        // Lock the target once. The host holds account, role and permission locks through commit.
        let lockedTarget: TaskRelationSubject | undefined;
        const target = async (): Promise<TaskRelationSubject> => {
          if (lockedTarget) return lockedTarget;
          const tenantId = owner.tenantId, user = await members.lock(tx, tenantId, subjectId);
          if (!eligible(user, owner, subjectId)) throw notSubmitted();
          await crm.access.requireMember(tx, user, 'crm');
          lockedTarget = { scopeId, memberBinding: await memberBinding(tx, tenantId, user.id), context: {
            contractVersion: AI_CONTRACT_DRAFT_VERSION, audience: 'operator', requestId: operationId, authorizedAt: clock().toISOString(),
            actor: { kind: 'user', userId: user.id }, scope: { kind: 'tenant', tenantId }, access: {
              permissions: [...user.permissions].sort(), dataScope: user.dataScope, locationScope: { mode: 'selected', locationIds: [] },
              ...(user.organizationId && { organizationId: user.organizationId }) } } };
          return lockedTarget;
        };
        let evidence: AiTaskReadRelationEvidence;
        if (command.state === 'active') {
          const expiry = Date.parse(command.expiresAt);
          if (!Number.isFinite(expiry) || expiry > management.expiresAt.getTime() || expiry <= clock().getTime()) throw notSubmitted();
          await crm.access.requireBusinessAdmission(tx, 'crm');
          await crm.access.requireNewBusiness(tx, owner.tenantId);
          evidence = await prepareExplicitTaskReadRelation({ db: tx, target: await target(), taskId, state, revision, clock,
            relation: 'participant', projections: ['metadata'], requiredPermissions: ['crm:agent:read'], expiresAt: command.expiresAt });
        } else {
          if (!before || before.state !== 'active') throw notSubmitted();
          evidence = { ...before, state, revision };
        }
        const receipt = { state: 'committed', operationId, participant: { taskId, subjectId, revision, state,
          expiresAt: evidence.expiresAt } } satisfies AiTaskParticipantOperation;
        const policy = createExplicitTaskReadRelationPolicy({ db: tx, subject: target, clock });
        const repository = createTaskReadRelationManagement({ run: (_command, consume) => consume(tx, {
          evidence,
          async revalidate() {
            await management.revalidate();
            if (state === 'active') await policy.revalidate(await target(), evidence);
          },
          async recordChange(_prior, after) {
            if (hash(after) !== hash(evidence)) throw conflict();
            await tx.operationLog.create({ data: { id: auditId(owner, operationId), tenantId: owner.tenantId,
              userId: owner.subjectId, action: auditAction, detail: { scopeId, commandHash, receipt } } });
          }
        }) }, clock);
        await repository.replace({ ...participant, taskId, subjectId, expectedRevision, state });
        return receipt;
      });
    }
  };
}
