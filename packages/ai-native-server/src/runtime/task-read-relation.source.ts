/** Current persisted relations to original Tasks. This is a registered read
 * producer, not an owner/action-policy override. The host must supply its actual
 * principal, object/data/field policy; missing policy or storage fails closed. */
import type { Prisma, PrismaClient } from '@prisma/client';
import { prismaRuntime as sql } from '@rental-os/platform-server/prisma-runtime';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { AI_TASK_DRAFT_VERSION } from '@rental-os/platform-contracts/ai-task';
import { isAiTaskMetadataQuery, isAiTaskReadRelationEvidence, type AiTaskReadRelation,
  type AiTaskReadRelationEvidence, type AiTaskMetadataQueryDraft } from '@rental-os/platform-contracts';
import { AiTaskRepositoryError } from '../task-errors';
import { aiTaskAccessFromContext } from './task-owner-access';
import type { TaskReadRelationSource, TaskRelationSubject } from './task-related-read';

export type TaskReadRelationDatabase = Pick<PrismaClient, '$queryRaw'>;
export interface TaskReadRelationPolicy {
  producerId: string;
  /** Verify the current principal, selected scope and membership. Return the
   * same current projection revision stored in the subject's relation evidence. */
  collection(subject: TaskRelationSubject, relation: AiTaskReadRelation): Promise<string>;
  /** Check original same-scope assignment/participation/supervision and the exact
   * allowed fields/data scope. False withdraws only this exact row for the same
   * current member. Failed producer or subject checks must throw. */
  revalidate(subject: TaskRelationSubject, evidence: AiTaskReadRelationEvidence): Promise<void | false>;
}
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const invalid = () => new AiTaskRepositoryError('AI_INVALID_INPUT');
const revisionConflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const instant = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
const json = (value: unknown): unknown => typeof value === 'string' ? JSON.parse(value) : value;
function readRelationRevision(value: unknown): number {
  // Prisma's raw MySQL path can expose UNSIGNED INT as bigint. Convert only
  // the original uint32 revision range; JSON/string coercion is not evidence.
  const revision = typeof value === 'bigint'
    ? value >= 1n && value <= 4294967294n ? Number(value) : undefined : value;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1 || revision > 4294967294) throw unavailable();
  return revision;
}
export type TaskReadRelationRow = Omit<AiTaskReadRelationEvidence, 'version' | 'revision' | 'expiresAt' | 'projections' | 'requiredPermissions'> & {
  revision: number | bigint; expiresAt: Date; projections: unknown; requiredPermissions: unknown;
};
export function projectTaskReadRelation(row: TaskReadRelationRow): AiTaskReadRelationEvidence {
  try {
    const value = { ...row, version: 'task-read-relation-1', revision: readRelationRevision(row.revision), expiresAt: row.expiresAt.toISOString(),
      projections: json(row.projections), requiredPermissions: json(row.requiredPermissions) };
    if (!isAiTaskReadRelationEvidence(value)) throw Error();
    return value;
  } catch { throw unavailable(); }
}
export const taskReadRelationColumns = sql.sql`r.scope_id AS scopeId, r.task_id AS taskId, s.tenantId AS tenantId,
  r.subject_id AS subjectId, r.audience, r.relation, r.state, r.revision, r.projections,
  r.required_permissions AS requiredPermissions, r.expires_at AS expiresAt,
  r.producer_id AS producerId, r.source_key AS sourceKey, r.source_revision AS sourceRevision`;

export function createPersistedTaskReadRelationSource(input: { db: TaskReadRelationDatabase; relation: AiTaskReadRelation;
  policy: TaskReadRelationPolicy; clock?: () => Date }): TaskReadRelationSource {
  const { db, relation, policy } = input, clock = input.clock ?? (() => new Date());
  if (typeof db?.$queryRaw !== 'function' || !['assignee', 'participant', 'supervisor'].includes(relation)
    || !policy || !/^[a-z][a-z0-9.-]{0,79}$/u.test(policy.producerId)
    || typeof policy.collection !== 'function' || typeof policy.revalidate !== 'function') throw unavailable();
  const producerId = policy.producerId;
  const subject = (value: TaskRelationSubject) => {
    if (!id(value.scopeId) || value.context.actor.kind !== 'user' || value.context.scope.kind === 'platform'
      || !['operator', 'staff'].includes(value.context.audience)) throw denied();
    const owner = aiTaskAccessFromContext(value.context, 'related-list', clock());
    return { owner, userId: value.context.actor.userId, tenantId: value.context.scope.tenantId };
  };
  const read = async <T>(statement: Prisma.Sql) => {
    try { return await db.$queryRaw<T>(statement); }
    catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
  };
  async function currentRevision(value: TaskRelationSubject) {
    subject(value);
    const revision = await policy.collection(structuredClone(value), relation);
    if (!id(revision)) throw unavailable();
    return revision;
  }
  async function assertAvailable(value: TaskRelationSubject) {
    const revision = await currentRevision(value);
    // Real table access is intentional. A missing migration is not zero tasks.
    await read(sql.sql`SELECT r.task_id FROM ai_task_read_relations r WHERE r.scope_id = ${value.scopeId} LIMIT 0`);
    return revision;
  }
  async function evidence(value: TaskRelationSubject, taskId: string) {
    const who = subject(value);
    if (!id(taskId)) throw invalid();
    const revision = await currentRevision(value);
    const rows = await read<TaskReadRelationRow[]>(sql.sql`SELECT ${taskReadRelationColumns}
      FROM ai_task_read_relations r JOIN ai_scopes s ON s.id = r.scope_id
      WHERE r.scope_id = ${value.scopeId} AND r.task_id = ${taskId} AND r.subject_id = ${who.userId}
      AND r.audience = ${value.context.audience} AND r.relation = ${relation} AND r.producer_id = ${producerId}
      AND r.source_revision = ${revision}
      AND s.tenantId = ${who.tenantId} AND s.scopeKey = ${who.owner.scope.scopeKey} LIMIT 2`);
    if (!Array.isArray(rows) || rows.length > 1) throw unavailable();
    if (!rows.length) return null;
    const result = projectTaskReadRelation(rows[0]);
    if (result.scopeId !== value.scopeId || result.taskId !== taskId || result.subjectId !== who.userId
      || result.audience !== value.context.audience || result.tenantId !== who.tenantId
      || result.relation !== relation || result.producerId !== producerId || result.sourceRevision !== revision) throw denied();
    return result;
  }
  function cursorAnchor(query: AiTaskMetadataQueryDraft, binding: string, sourceRevision: string) {
    if (!query.cursor) return undefined;
    let decoded: unknown;
    try {
      const bytes = Buffer.from(query.cursor, 'base64url');
      if (bytes.toString('base64url') !== query.cursor) throw Error();
      decoded = JSON.parse(bytes.toString('utf8'));
      if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)
        || Object.keys(decoded).sort().join(',') !== 'binding,id,relationRevision,sourceRevision,updatedAt'
        || !id((decoded as Record<string, unknown>).binding) || !id((decoded as Record<string, unknown>).id)
        || !id((decoded as Record<string, unknown>).sourceRevision)
        || !Number.isSafeInteger((decoded as Record<string, unknown>).relationRevision)
        || ((decoded as Record<string, unknown>).relationRevision as number) < 1
        || ((decoded as Record<string, unknown>).relationRevision as number) > 4294967294
        || typeof (decoded as Record<string, unknown>).updatedAt !== 'string'
        || ((decoded as Record<string, unknown>).updatedAt as string).length > 40
        || new Date((decoded as Record<string, unknown>).updatedAt as string).toISOString() !== (decoded as Record<string, unknown>).updatedAt) throw Error();
    } catch { throw invalid(); }
    const cursor = decoded as { binding: string; id: string; relationRevision: number; sourceRevision: string; updatedAt: string };
    // Check current identity/scope/filter before exposing whether this same
    // collection has advanced; a cursor from another subject remains invalid.
    if (cursor.binding !== binding) throw invalid();
    if (cursor.sourceRevision !== sourceRevision) throw revisionConflict();
    return { id: cursor.id, relationRevision: cursor.relationRevision, updatedAt: new Date(cursor.updatedAt) };
  }
  function queryBinding(value: TaskRelationSubject, query: AiTaskMetadataQueryDraft) {
    const { cursor: _cursor, limit: _limit, searchSceneCodes, ...filters } = query;
    return hash([value.scopeId, subject(value).owner.bindingKey, producerId, relation,
      searchSceneCodes ? { ...filters, searchSceneCodes: [...searchSceneCodes].sort() } : filters]);
  }
  return Object.freeze({ producerId, relation, assertAvailable, read: evidence,
    async cursorTask(value: TaskRelationSubject, query: AiTaskMetadataQueryDraft) {
      if (!isAiTaskMetadataQuery(query) || query.relation !== relation || !query.cursor) throw invalid();
      const revision = await currentRevision(value);
      const anchor = cursorAnchor(query, queryBinding(value, query), revision)!;
      return { taskId: anchor.id, updatedAt: anchor.updatedAt.toISOString(), relationRevision: anchor.relationRevision };
    },
    async revalidate(value: TaskRelationSubject, item: AiTaskReadRelationEvidence) {
      if (hash(await evidence(value, item.taskId)) !== hash(item)) throw denied();
      return policy.revalidate(structuredClone(value), structuredClone(item));
    },
    async locate(value: TaskRelationSubject, query: AiTaskMetadataQueryDraft) {
      if (!isAiTaskMetadataQuery(query) || query.relation !== relation) throw invalid();
      const who = subject(value), sourceRevision = await currentRevision(value), limit = query.limit ?? 20;
      const sceneMatches = query.searchSceneCodes && [...query.searchSceneCodes].sort();
      const binding = queryBinding(value, query);
      const after = cursorAnchor(query, binding, sourceRevision);
      const clauses = [sql.sql`r.scope_id = ${value.scopeId}`, sql.sql`r.subject_id = ${who.userId}`,
        sql.sql`r.audience = ${value.context.audience}`, sql.sql`r.relation = ${relation}`, sql.sql`r.producer_id = ${producerId}`,
        sql.sql`r.state = 'active'`, sql.sql`r.expires_at > ${clock()}`, sql.sql`r.source_revision = ${sourceRevision}`, sql.sql`s.tenantId = ${who.tenantId}`,
        // Raw SQL uses the stored enum values, not Prisma's generated names.
        sql.sql`s.scopeKey = ${who.owner.scope.scopeKey}`, sql.sql`t.scopeKind = ${value.context.scope.kind}`,
        sql.sql`t.audience = ${value.context.audience}`, sql.sql`t.archivedAt IS NULL`, sql.sql`t.contractVersion = ${AI_TASK_DRAFT_VERSION}`];
      if (query.status) clauses.push(sql.sql`t.status = ${query.status}`);
      if (query.statuses) clauses.push(sql.sql`t.status IN (${sql.join([...query.statuses])})`);
      if (query.sceneCode) clauses.push(sql.sql`t.sceneCode = ${query.sceneCode}`);
      if (query.taskIds) clauses.push(sql.sql`t.id IN (${sql.join([...query.taskIds])})`);
      if (query.createdFrom) clauses.push(sql.sql`t.createdAt >= ${new Date(query.createdFrom)}`);
      if (query.createdBefore) clauses.push(sql.sql`t.createdAt < ${new Date(query.createdBefore)}`);
      if (query.query) {
        const matches = [sql.sql`LOCATE(${query.query}, t.id) > 0`, sql.sql`LOCATE(${query.query}, t.sceneCode) > 0`];
        if (sceneMatches) matches.push(sql.sql`t.sceneCode IN (${sql.join(sceneMatches)})`);
        clauses.push(sql.sql`(${sql.join(matches, ' OR ')})`);
      }
      if (after) clauses.push(sql.sql`(t.updatedAt < ${after.updatedAt} OR (t.updatedAt = ${after.updatedAt} AND t.id < ${after.id}))`);
      const rawRows = await read<Array<{ id: string; updatedAt: Date; relationRevision: number | bigint }>>(sql.sql`SELECT t.id, t.updatedAt, r.revision AS relationRevision FROM ai_task_read_relations r
        JOIN ai_tasks t ON t.scopeId = r.scope_id AND t.id = r.task_id JOIN ai_scopes s ON s.id = r.scope_id
        WHERE ${sql.join(clauses, ' AND ')} ORDER BY t.updatedAt DESC, t.id DESC LIMIT ${limit + 1}`);
      if (!Array.isArray(rawRows) || rawRows.length > limit + 1
        || rawRows.some(row => !row || !id(row.id) || !instant(row.updatedAt))
        || new Set(rawRows.map(row => row.id)).size !== rawRows.length) throw unavailable();
      const rows = rawRows.map(row => ({ ...row, relationRevision: readRelationRevision(row.relationRevision) }));
      if (await currentRevision(value) !== sourceRevision) throw revisionConflict();
      const candidates = rows.slice(0, limit).map(row => {
        const updatedAt = row.updatedAt.toISOString();
        return { taskId: row.id, updatedAt, relationRevision: row.relationRevision,
          cursor: Buffer.from(JSON.stringify({ binding, id: row.id, relationRevision: row.relationRevision, sourceRevision, updatedAt })).toString('base64url') };
      });
      return { candidates, hasMore: rows.length > limit };
    },
  });
}
