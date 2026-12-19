/** Explicit management of read relations on an existing Task. A trusted host
 * transaction owns current management/target authorization and its original
 * audit receipt. This repository neither selects permissions from HTTP nor
 * creates Tasks, action policies, approval rights or a second execution ledger. */
import type { Prisma } from '@prisma/client';
import { prismaRuntime as sql } from '@rental-os/platform-server/prisma-runtime';
import { isAiTaskReadRelationEvidence, type AiTaskReadRelation, type AiTaskReadRelationEvidence } from '@rental-os/platform-contracts';
import { AI_TASK_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AiTaskRepositoryError } from '../task-errors';
import { projectTaskReadRelation, taskReadRelationColumns, type TaskReadRelationRow } from './task-read-relation.source';

export interface TaskReadRelationMutation {
  taskId: string; subjectId: string; audience: 'operator' | 'staff'; relation: AiTaskReadRelation;
  state: 'active' | 'revoked'; expectedRevision: number | null;
}
export interface TaskReadRelationManagementLease {
  /** Produced by current server policy, not copied from a client command. */
  evidence: AiTaskReadRelationEvidence;
  /** Recheck current manager, target membership, original relationship, exact
   * permissions/data/field projection and selected scope before commit. */
  revalidate(): Promise<void>;
  /** Record this exact change using the original audit/operation receipt in the
   * same transaction. Ambiguous replies must be observed by that original key. */
  recordChange(before: AiTaskReadRelationEvidence | null, after: AiTaskReadRelationEvidence): Promise<void>;
}
export interface TaskReadRelationManagementAuthority {
  /** Enter the original authorized native transaction. Lock current principal,
   * selected scope and management policy before invoking the repository. Any
   * thrown error must roll back; no lease may outlive this callback. */
  run<T>(command: TaskReadRelationMutation, consume: (transaction: Prisma.TransactionClient,
    lease: TaskReadRelationManagementLease) => Promise<T>): Promise<T>;
}
export interface TaskReadRelationLocator {
  tenantId: string; scopeId: string; taskId: string; subjectId: string;
  audience: 'operator' | 'staff'; relation: AiTaskReadRelation;
}
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const conflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const id = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);

/** Only for a host that has already authorized management of the original Task.
 * The participant reader separately authorizes the current recipient. */
export async function readStoredTaskReadRelation(tx: Pick<Prisma.TransactionClient, '$queryRaw'>,
  key: Readonly<TaskReadRelationLocator>, lock = false): Promise<AiTaskReadRelationEvidence | null> {
  const rows = await tx.$queryRaw<TaskReadRelationRow[]>(sql.sql`SELECT ${taskReadRelationColumns}
    FROM ai_task_read_relations r JOIN ai_scopes s ON s.id = r.scope_id WHERE r.scope_id = ${key.scopeId}
    AND s."tenantId" = ${key.tenantId} AND r.task_id = ${key.taskId} AND r.subject_id = ${key.subjectId}
    AND r.audience = ${key.audience} AND r.relation = ${key.relation} LIMIT 2 ${lock ? sql.sql`FOR UPDATE OF r` : sql.sql``}`);
  if (!Array.isArray(rows) || rows.length > 1) throw unavailable();
  if (!rows.length) return null;
  const relation = projectTaskReadRelation(rows[0]);
  if (relation.tenantId !== key.tenantId || relation.scopeId !== key.scopeId || relation.taskId !== key.taskId
    || relation.subjectId !== key.subjectId || relation.audience !== key.audience || relation.relation !== key.relation) throw denied();
  return relation;
}

export function createTaskReadRelationManagement(authority: TaskReadRelationManagementAuthority, clock: () => Date = () => new Date()) {
  if (typeof authority?.run !== 'function') throw unavailable();
  return Object.freeze({ async replace(value: TaskReadRelationMutation): Promise<AiTaskReadRelationEvidence> {
    const command = structuredClone(value);
    if (!command || Object.keys(command).sort().join(',') !== 'audience,expectedRevision,relation,state,subjectId,taskId'
      || !id(command.taskId) || !id(command.subjectId) || !['operator', 'staff'].includes(command.audience)
      || !['assignee', 'participant', 'supervisor'].includes(command.relation) || !['active', 'revoked'].includes(command.state)
      || command.expectedRevision !== null && (!Number.isSafeInteger(command.expectedRevision)
        || command.expectedRevision < 1 || command.expectedRevision >= 4294967294)
      || command.state === 'revoked' && command.expectedRevision === null) throw invalid();
    return authority.run(command, async (tx, lease) => {
      if (!tx || '$transaction' in tx || typeof tx.$queryRaw !== 'function' || typeof tx.$executeRaw !== 'function'
        || typeof lease?.revalidate !== 'function' || typeof lease.recordChange !== 'function') throw unavailable();
      const next = structuredClone(lease.evidence);
      if (!isAiTaskReadRelationEvidence(next) || next.taskId !== command.taskId || next.subjectId !== command.subjectId
        || next.audience !== command.audience || next.relation !== command.relation || next.state !== command.state
        || next.revision !== (command.expectedRevision ?? 0) + 1 || !next.projections.includes('metadata')
        || next.state === 'active' && Date.parse(next.expiresAt) <= clock().getTime()) throw denied();
      const revalidate = async () => {
        await lease.revalidate();
        if (hash(lease.evidence) !== hash(next) || next.state === 'active' && Date.parse(next.expiresAt) <= clock().getTime()) throw denied();
      };
      await revalidate();
      // Parent Task is the stable relation aggregate. This lock follows the host's
      // principal/Core/object locks; no execution ownership is changed here.
      const tasks = await tx.$queryRaw<Array<{ id: string; scopeId: string; tenantId: string }>>(sql.sql`
        SELECT t.id, t."scopeId", s."tenantId" FROM ai_tasks t JOIN ai_scopes s ON s.id = t."scopeId"
        WHERE t.id = ${next.taskId} AND t."scopeId" = ${next.scopeId} AND s."tenantId" = ${next.tenantId}
        AND t."contractVersion" = ${AI_TASK_DRAFT_VERSION} AND t.audience::text = ${next.audience.toLowerCase()}
        AND t."archivedAt" IS NULL FOR UPDATE OF t`);
      if (tasks.length !== 1 || tasks[0].id !== next.taskId || tasks[0].scopeId !== next.scopeId || tasks[0].tenantId !== next.tenantId) throw denied();
      const before = await readStoredTaskReadRelation(tx, next, true);
      if ((before?.revision ?? null) !== command.expectedRevision || before && before.producerId !== next.producerId) throw conflict();
      await revalidate();
      const affected = before ? await tx.$executeRaw(sql.sql`UPDATE ai_task_read_relations SET state = ${next.state}, revision = ${next.revision},
        projections = CAST(${JSON.stringify(next.projections)} AS JSONB), required_permissions = CAST(${JSON.stringify(next.requiredPermissions)} AS JSONB),
        expires_at = ${new Date(next.expiresAt)}, source_key = ${next.sourceKey}, source_revision = ${next.sourceRevision}, updated_at = ${clock()}
        WHERE scope_id = ${next.scopeId} AND task_id = ${next.taskId} AND subject_id = ${next.subjectId}
        AND audience = ${next.audience} AND relation = ${next.relation} AND revision = ${command.expectedRevision}`)
        : await tx.$executeRaw(sql.sql`INSERT INTO ai_task_read_relations
          (scope_id, task_id, subject_id, audience, relation, state, revision, projections, required_permissions,
            expires_at, producer_id, source_key, source_revision, updated_at)
          VALUES (${next.scopeId}, ${next.taskId}, ${next.subjectId}, ${next.audience}, ${next.relation}, ${next.state}, ${next.revision},
            CAST(${JSON.stringify(next.projections)} AS JSONB), CAST(${JSON.stringify(next.requiredPermissions)} AS JSONB), ${new Date(next.expiresAt)},
            ${next.producerId}, ${next.sourceKey}, ${next.sourceRevision}, ${clock()})`);
      if (affected !== 1) throw conflict();
      await lease.recordChange(before, structuredClone(next));
      await revalidate();
      return next;
    });
  } });
}
