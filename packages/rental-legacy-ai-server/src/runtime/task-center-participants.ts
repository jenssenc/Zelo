/** Explicit owner consent to read one Task's metadata. The selected Rental
 * host supplies original Core access and Auth; relation and audit commit together. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { AI_TASK_PARTICIPANT_MANAGE_PERMISSION, isAiTaskParticipantValue, type AiTaskParticipantCommand,
  type AiTaskParticipantObservation, type AiTaskParticipantOperation, type AiTaskParticipantOperationQuery,
  type AiTaskParticipantQuery, type AiTaskParticipantRead, type AiTaskReadRelationEvidence,
  type SystemUserRow } from '@rental-os/platform-contracts';
import { AI_TASK_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { AI_CONTRACT_DRAFT_VERSION, type AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { createExplicitTaskReadRelationPolicy, createTaskReadRelationManagement, EXPLICIT_TASK_RELATION_PRODUCER,
  prepareExplicitTaskReadRelation, readStoredTaskReadRelation, type TaskRelationSubject } from '@rental-os/ai-native-server/task-observation';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { prismaRuntime } from '@rental-os/platform-server/prisma-runtime';
import { getRequestIdentity } from '@rental-os/platform-server/request-identity';
import { resolveUserBusinessLocationScope } from '@rental-os/rental-core/business-location-scope';
import { assertRentalBusinessTenantAccessAfterLock, hasRentalBusinessTenantFence } from '@rental-os/rental-core/mysql-business-fence';
import type { RentalMysqlAuthenticationRepository } from '@rental-os/rental-core/mysql-auth-source';
import { AI_TASK_CENTER_ENTRY_PERMISSIONS } from '@rental-os/shared';
import { z } from 'zod';
import { AiTaskRepositoryError } from './ai-task.repository';
import { aiPersistenceScopeColumns } from './persistence-scope';
import type { AuthService } from './rental-adapters/auth.service';
import type { TaskCenterPersistedRelationRegistration } from './task-center-related-reads';

export interface RentalTaskParticipantCoreAccess {
  /** Same installed Core's current grant and target member assignment. The
   * selected original request separately holds the exact workspace binding. */
  requireMember(transaction: Prisma.TransactionClient, user: SystemUserRow): Promise<void>;
}
type Database = Pick<PrismaClient, '$transaction' | 'aiTask'>;
export interface RentalTaskParticipantAuthority {
  members: Pick<RentalMysqlAuthenticationRepository, 'resolveTrustedWorkspacePrincipal'>;
  core: RentalTaskParticipantCoreAccess;
}
export const RENTAL_TASK_PARTICIPANT_AUTHORITY = Symbol('RENTAL_TASK_PARTICIPANT_AUTHORITY');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
const auditAction = 'ai-task.participant-relation';
const memberId = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u), id = memberId.max(36);
const revision = z.number().int().min(1).max(4294967294);
const expiry = z.string().max(40).datetime({ offset: true });
const auditDetail = z.object({ taskId: id, subjectId: memberId, operationId: id, scopeId: id, workspaceId: memberId,
  commandHash: z.string().regex(/^[a-f0-9]{64}$/u), revision, state: z.enum(['active', 'revoked']), expiresAt: expiry });

export function createRentalTaskParticipants(input: {
  db: Database;
  auth: Pick<AuthService, 'lockRequestWorkspaceAccess'>;
  clock?: () => Date;
} & RentalTaskParticipantAuthority) {
  const { db, auth, members, core } = input, clock = input.clock ?? (() => new Date());
  const check = (signal?: AbortSignal) => { if (signal?.aborted) throw denied(); };
  const manager = () => {
    const who = getRequestIdentity();
    if (!who?.tenantId || !who.workspaceId || !who.userId || !who.accessSession || who.audience !== 'operator' || who.staffApi
      || who.isSaasAdmin !== false || !who.permissions?.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)
      || !hasRentalBusinessTenantFence()) throw denied();
    return { who, tenantId: who.tenantId, workspaceId: who.workspaceId, userId: who.userId };
  };
  type Manager = ReturnType<typeof manager>;
  async function resolveOriginal(tx: Prisma.TransactionClient, actor: Manager, taskId: string, user: SystemUserRow) {
    const columns = aiPersistenceScopeColumns({ kind: 'workspace', tenantId: actor.tenantId, workspaceId: actor.workspaceId });
    const scope = await tx.aiScope.findFirst({ where: columns,
      select: { id: true, kind: true, scopeKey: true, tenantId: true, workspaceId: true } });
    if (!scope || !id.safeParse(scope.id).success || scope.kind !== columns.kind || scope.scopeKey !== columns.scopeKey
      || scope.tenantId !== actor.tenantId || scope.workspaceId !== actor.workspaceId) throw denied();
    const task = await tx.aiTask.findFirst({ where: { id: taskId, scopeId: scope.id, scopeKind: 'WORKSPACE',
      ownerId: actor.userId, ownerKind: 'USER', audience: 'OPERATOR', archivedAt: null, contractVersion: AI_TASK_DRAFT_VERSION },
      select: { id: true, scopeId: true, ownerId: true } });
    if (!task || task.id !== taskId || task.scopeId !== scope.id || task.ownerId !== actor.userId) throw denied();
    const policy = await tx.aiTaskActionPolicy.findUnique({ where: { scopeId_taskId_operation: {
      scopeId: scope.id, taskId, operation: 'read_metadata' } } });
    if (!policy || policy.scopeId !== scope.id || policy.taskId !== taskId || policy.operation !== 'read_metadata'
      || !revision.safeParse(policy.revision).success || !(policy.expiresAt instanceof Date) || !Number.isFinite(policy.expiresAt.getTime())
      || policy.expiresAt <= clock()
      || !Array.isArray(policy.requiredPermissions) || !policy.requiredPermissions.length || policy.requiredPermissions.length > 64
      || policy.requiredPermissions.some(code => typeof code !== 'string' || !code || code.length > 191)
      || new Set(policy.requiredPermissions).size !== policy.requiredPermissions.length) throw unavailable();
    const required = policy.requiredPermissions as string[];
    if (required.some(code => !hasEffectivePermission(user.permissions, code))) throw denied();
    return { scopeId: scope.id, policy: { revision: policy.revision, expiresAt: policy.expiresAt.toISOString(), required } };
  }
  async function withinOwner<T>(query: AiTaskParticipantQuery, purpose: 'history' | 'replace', signal: AbortSignal | undefined,
    consume: (tx: Prisma.TransactionClient, owner: Manager, original: Awaited<ReturnType<typeof resolveOriginal>>,
      revalidate: () => Promise<void>) => Promise<T>): Promise<T> {
    check(signal);
    const actor = manager();
    const identity = requestFingerprint(actor.who);
    if (query.subjectId === actor.userId) throw denied();
    return db.$transaction(async tx => {
      const lease = await auth.lockRequestWorkspaceAccess(tx);
      const current = async (user: SystemUserRow) => {
        check(signal);
        if (manager().who !== actor.who || requestFingerprint(actor.who) !== identity
          || !user.isActive || user.isSaasAdmin || user.mustChangePassword
          || user.id !== actor.userId || user.tenantId !== actor.tenantId
          || !user.permissions.includes(AI_TASK_PARTICIPANT_MANAGE_PERMISSION)
          || (purpose === 'replace' && !AI_TASK_CENTER_ENTRY_PERMISSIONS.some(code => hasEffectivePermission(user.permissions, code)))) throw denied();
        await assertRentalBusinessTenantAccessAfterLock(tx, actor.tenantId);
        // The independent relation permission and Task ownership do not survive
        // removal of the manager's current Rental Core assignment.
        await core.requireMember(tx, user);
        return resolveOriginal(tx, actor, query.taskId, user);
      };
      const original = await current(lease.user);
      const revalidate = async () => {
        if (requestFingerprint(await current(await lease.revalidate())) !== requestFingerprint(original)) throw conflict();
        check(signal);
      };
      const result = await consume(tx, actor, original, revalidate);
      await revalidate();
      return result;
    }, { isolationLevel: 'ReadCommitted', maxWait: 2500, timeout: 5000 });
  }
  const locator = (owner: Manager, scopeId: string, query: AiTaskParticipantQuery) => ({
    tenantId: owner.tenantId, scopeId, taskId: query.taskId, subjectId: query.subjectId,
    relation: 'participant' as const, audience: 'operator' as const,
  });
  async function readRelation(tx: Prisma.TransactionClient, owner: Manager, scopeId: string, query: AiTaskParticipantQuery) {
    const relation = await readStoredTaskReadRelation(tx, locator(owner, scopeId, query));
    if (relation && (relation.producerId !== EXPLICIT_TASK_RELATION_PRODUCER || relation.projections.length !== 1
      || relation.projections[0] !== 'metadata')) throw unavailable();
    return relation;
  }
  function present(relation: AiTaskReadRelationEvidence, at = clock()): AiTaskParticipantRead {
    return { taskId: relation.taskId, subjectId: relation.subjectId, revision: relation.revision, expiresAt: relation.expiresAt,
      state: relation.state === 'active' && Date.parse(relation.expiresAt) <= at.getTime() ? 'expired' : relation.state };
  }
  const auditId = (owner: Manager, operationId: string) =>
    'atp-' + requestFingerprint([owner.tenantId, owner.workspaceId, owner.userId, operationId]).slice(0, 32);
  async function readAudit(tx: Prisma.TransactionClient, owner: Manager, scopeId: string, query: AiTaskParticipantOperationQuery) {
    const row = await tx.operationLog.findUnique({ where: { id: auditId(owner, query.operationId) } });
    if (!row) return null;
    const detail = auditDetail.safeParse(row.detail);
    if (row.tenantId !== owner.tenantId || row.workspaceId !== owner.workspaceId || row.userId !== owner.userId || row.action !== auditAction || !detail.success
      || detail.data.scopeId !== scopeId || detail.data.workspaceId !== owner.workspaceId || detail.data.operationId !== query.operationId
      || detail.data.taskId !== query.taskId || detail.data.subjectId !== query.subjectId) throw conflict();
    return detail.data;
  }
  const receipt = (detail: NonNullable<Awaited<ReturnType<typeof readAudit>>>): AiTaskParticipantOperation => ({
    state: 'committed', operationId: detail.operationId,
    participant: { taskId: detail.taskId, subjectId: detail.subjectId, state: detail.state,
      expiresAt: detail.expiresAt, revision: detail.revision },
  });

  return Object.freeze({
    registrations(subject: () => Promise<TaskRelationSubject>): readonly TaskCenterPersistedRelationRegistration[] {
      const original = createExplicitTaskReadRelationPolicy({ db, subject, clock });
      const selected = (value: TaskRelationSubject) => {
        const { context } = value, who = getRequestIdentity();
        // The selected Task Center's original buffered response rechecks Core,
        // its exact workspace binding, and current Auth before and after this read.
        if (!hasRentalBusinessTenantFence() || !who?.accessSession || who.audience !== 'operator'
          || who.staffApi || who.isSaasAdmin !== false || context.audience !== 'operator'
          || context.actor.kind !== 'user' || context.scope.kind !== 'workspace'
          || context.actor.userId !== who.userId || context.scope.tenantId !== who.tenantId
          || context.scope.workspaceId !== who.workspaceId) throw denied();
      };
      return [{ relation: 'participant', policy: { producerId: original.producerId,
        async collection(value, relation) {
          selected(value);
          if (relation !== 'participant') throw denied();
          const revision = await original.collection(value, relation);
          selected(value);
          return revision;
        }, async revalidate(value, evidence) {
          selected(value);
          if (evidence.relation !== 'participant' || evidence.projections.length !== 1 || evidence.projections[0] !== 'metadata') throw denied();
          const result = await original.revalidate(value, evidence);
          selected(value);
          return result;
        } } }];
    },
    read: async (value: AiTaskParticipantQuery, signal?: AbortSignal): Promise<AiTaskParticipantObservation> => {
      const query = structuredClone(value);
      if (!isAiTaskParticipantValue('AiTaskParticipantQuery', query)) throw invalid();
      return withinOwner(query, 'history', signal, async (tx, owner, original) => {
        const relation = await readRelation(tx, owner, original.scopeId, query);
        return relation ? { state: 'observed', participant: present(relation) } : { state: 'not_observed' };
      });
    },
    operation: async (value: AiTaskParticipantOperationQuery, signal?: AbortSignal): Promise<AiTaskParticipantOperation> => {
      const query = structuredClone(value);
      if (!isAiTaskParticipantValue('AiTaskParticipantOperationQuery', query)) throw invalid();
      return withinOwner(query, 'history', signal, async (tx, owner, original) => {
        const operation = await readAudit(tx, owner, original.scopeId, query);
        return operation ? receipt(operation) : { state: 'not_observed', operationId: query.operationId };
      });
    },
    replace: async (value: AiTaskParticipantCommand, signal?: AbortSignal): Promise<AiTaskParticipantOperation> => {
      const command = structuredClone(value);
      if (!isAiTaskParticipantValue('AiTaskParticipantCommand', command)) throw invalid();
      return withinOwner(command, 'replace', signal, async (tx, owner, original, verifyOwner) => {
        const commandHash = requestFingerprint(command);
        const prior = await readAudit(tx, owner, original.scopeId, command);
        if (prior) {
          if (prior.commandHash !== commandHash) throw conflict();
          return receipt(prior);
        }
        const previous = await readRelation(tx, owner, original.scopeId, command);
        if ((previous?.revision ?? null) !== command.expectedRevision) throw conflict();
        const targetBinding = { tenantId: owner.tenantId, workspaceId: owner.workspaceId, userId: command.subjectId };
        const target = async (): Promise<TaskRelationSubject> => {
          check(signal);
          const observed = await members.resolveTrustedWorkspacePrincipal(targetBinding, tx);
          const user = observed?.user;
          if (!observed?.workspaceValid || observed.workspaceId !== owner.workspaceId || !user || user.id !== command.subjectId
            || user.tenantId !== owner.tenantId || !user.isActive || user.isSaasAdmin || user.mustChangePassword) throw denied();
          await core.requireMember(tx, user);
          const location = await resolveUserBusinessLocationScope(user, owner.workspaceId,
            user.locationScope ?? { mode: 'all', locationIds: [] }, tx);
          if (location.mode === 'all' && location.locationIds.length || user.dataScope === 'organization'
            && (location.mode !== 'selected' || !user.organizationId)) throw denied();
          const locationScope = location.mode === 'selected' ? { mode: 'selected' as const, locationIds: location.locationIds }
            : { mode: 'all' as const, locationIds: [] as [] };
          const context: AiExecutionContext = { contractVersion: AI_CONTRACT_DRAFT_VERSION, requestId: command.operationId,
            authorizedAt: clock().toISOString(), audience: 'operator', actor: { kind: 'user', userId: user.id },
            scope: { kind: 'workspace', tenantId: owner.tenantId, workspaceId: owner.workspaceId },
            access: { dataScope: user.dataScope, permissions: [...user.permissions], locationScope,
              ...(user.organizationId ? { organizationId: user.organizationId } : {}) } };
          return { context, scopeId: original.scopeId };
        };
        let next: AiTaskReadRelationEvidence;
        let checkTarget: () => Promise<void> = async () => {};
        if (command.state === 'active') {
          // Follow the original Tenant/member lock before reading the target's
          // current permissions. A later membership addition cannot grant this call.
          const lockedMembers = await tx.$queryRaw<Array<{ userId: string }>>(prismaRuntime.sql`SELECT userId FROM workspace_members
            WHERE tenantId = ${owner.tenantId} AND workspaceId = ${owner.workspaceId} AND userId = ${command.subjectId}
            AND isActive = TRUE FOR UPDATE`);
          if (lockedMembers.length !== 1 || lockedMembers[0].userId !== command.subjectId) throw denied();
          const until = Date.parse(command.expiresAt);
          if (!Number.isFinite(until) || until <= clock().getTime() || until > Date.parse(original.policy.expiresAt)) throw denied();
          const build = async () => prepareExplicitTaskReadRelation({ db: tx, target: await target(), taskId: command.taskId,
            relation: 'participant', revision: (command.expectedRevision ?? 0) + 1, state: 'active',
            projections: ['metadata'], requiredPermissions: original.policy.required, expiresAt: new Date(until).toISOString(), clock });
          next = await build();
          checkTarget = async () => { if (requestFingerprint(await build()) !== requestFingerprint(next)) throw denied(); };
        } else {
          // Removal remains possible for an existing participant who has already left the space.
          if (!previous || previous.state !== 'active') throw conflict();
          next = { ...previous, revision: previous.revision + 1, state: 'revoked' };
        }
        const management = createTaskReadRelationManagement({ async run(_mutation, consume) {
          return consume(tx, { evidence: next, async revalidate() { await verifyOwner(); await checkTarget(); },
            async recordChange(_previous, after) {
              const detail = { taskId: after.taskId, subjectId: after.subjectId, scopeId: after.scopeId, workspaceId: owner.workspaceId,
                operationId: command.operationId, commandHash, revision: after.revision, state: after.state, expiresAt: after.expiresAt };
              await tx.operationLog.create({ data: { id: auditId(owner, command.operationId),
                tenantId: owner.tenantId, workspaceId: owner.workspaceId, userId: owner.userId, action: auditAction, detail } });
            } });
        } }, clock);
        const updated = await management.replace({ taskId: command.taskId, subjectId: command.subjectId, audience: 'operator',
          relation: 'participant', state: command.state, expectedRevision: command.expectedRevision });
        return receipt({ taskId: updated.taskId, subjectId: updated.subjectId, scopeId: updated.scopeId, workspaceId: owner.workspaceId,
          operationId: command.operationId, commandHash, revision: updated.revision, state: updated.state, expiresAt: updated.expiresAt });
      });
    },
  });
}

export type RentalTaskParticipants = ReturnType<typeof createRentalTaskParticipants>;
