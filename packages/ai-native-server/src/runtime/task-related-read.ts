/** Explicit related-task observation. This service never alters owner access,
 * leases, approval, budgets or results. Current relations authorize only closed
 * metadata/timeline fields, and each delivery rechecks the registered producer. */
import type { PrismaClient, Prisma } from '@prisma/client';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT, type AiTaskSnapshotDraft } from '@rental-os/platform-contracts/ai-task';
import { AI_TASK_READ_RELATIONS, isAiTaskMetadataQuery, isAiTaskMetadataPage, isAiTaskReadRelationEvidence, isAiTaskRelatedRead, type AiTaskRelatedRead, type AiTaskMetadataPageDraft,
  type AiTaskMetadataQueryDraft, type AiTaskReadRelationEvidence, type AiTaskReadRelation, type AiTaskReadProjection } from '@rental-os/platform-contracts';
import { requestFingerprint as hash } from '@rental-os/platform-contracts/request-fingerprint';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
import { aiTaskAccessFromContext } from './task-owner-access';
import { AiTaskRepositoryError } from '../task-errors';
import { TaskEventReader, type TaskEventDatabase } from './task-event-reader';
import { isAiStepExecutionContext } from '../execution-context-validation';

type ReadDb = Pick<PrismaClient, 'aiTask' | 'aiTaskActionPolicy'>;
export interface TaskRelationSubject { context: AiExecutionContext; scopeId: string }
interface RelatedCandidate { taskId: string; updatedAt: string; cursor: string; relationRevision?: number }
/** A real same-scope service owns these facts. Missing provider/storage must throw
 * unavailable; it must not return an empty success to simulate integration. */
export interface TaskReadRelationSource {
  producerId: string;
  relation: AiTaskReadRelation;
  /** Verify storage/registration and current collection policy, even on an empty
   * page. Return its revision; unavailable storage is never an empty list. */
  assertAvailable(subject: TaskRelationSubject): Promise<string>;
  /** Private candidates in original order. Only a currently readable row's
   * cursor may leave the observation service. A versioned cursor must carry
   * the revision it anchors so a regrant cannot publish an obsolete cursor. */
  locate(subject: TaskRelationSubject, query: AiTaskMetadataQueryDraft): Promise<{ candidates: RelatedCandidate[]; hasMore: boolean }>;
  /** Decode a public continuation with the same current subject/filter binding and, when
   * supported, its anchor relationship revision. The observation service reauthorizes
   * this Task and verifies its membership through locate with the original filters and
   * one exact taskId; private scan cursors are not public grants. */
  cursorTask?(subject: TaskRelationSubject, query: AiTaskMetadataQueryDraft): Promise<string | { taskId: string; updatedAt: string; relationRevision?: number }>;
  /** Null means a confirmed absence for this exact Task/subject/scope. Failed
   * membership, producer, policy or storage checks must throw instead. */
  read(subject: TaskRelationSubject, taskId: string): Promise<AiTaskReadRelationEvidence | null>;
  /** Revalidate the original relationship and policy for this subject. False
   * means this exact row is no longer granted. A failed current subject or
   * producer check must still throw, including when reading an empty list. */
  revalidate(subject: TaskRelationSubject, evidence: AiTaskReadRelationEvidence): Promise<void | false>;
}
const unavailable = () => new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
const denied = () => new AiTaskRepositoryError('AI_ACCESS_DENIED');
const revisionConflict = () => new AiTaskRepositoryError('AI_REVISION_CONFLICT');
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(value);
const timelineUnavailable = (error: unknown) => error instanceof AiTaskRepositoryError
  && (error.code === 'AI_STORAGE_UNAVAILABLE' || error.code === 'AI_RESOURCE_UNAVAILABLE' || error.code === 'AI_REVISION_CONFLICT');
const accessDenied = (error: unknown) => error instanceof AiTaskRepositoryError && error.code === 'AI_ACCESS_DENIED';
/** Internal only: an ordinary access error cannot remove a row from a page. */
class RelatedRowExcluded extends AiTaskRepositoryError {
  constructor(readonly subjectKey: string) { super('AI_ACCESS_DENIED'); }
}
const relatedReadParallelism = 4, relatedScanWindows = 4, relatedDeliveryPasses = 3;
const metadataSelect = { id: true, status: true, revision: true, sceneCode: true, sceneVersion: true,
  createdAt: true, updatedAt: true, cancelRequestedAt: true } satisfies Prisma.AiTaskSelect;
const metadata = (row: Prisma.AiTaskGetPayload<{ select: typeof metadataSelect }>): AiTaskMetadataPageDraft['items'][number] => ({
  taskId: row.id, status: row.status.toLowerCase() as typeof AI_TASK_STATUSES_DRAFT[number], revision: row.revision,
  sceneCode: row.sceneCode, sceneVersion: row.sceneVersion, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
  cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null });

export function createRelatedTaskObservation(input: { db: ReadDb; timelineDb?: TaskEventDatabase;
  subject(): Promise<TaskRelationSubject>; sources: readonly TaskReadRelationSource[]; clock?: () => Date }) {
  const { db } = input, clock = input.clock ?? (() => new Date());
  if (typeof db?.aiTask?.findFirst !== 'function' || typeof db.aiTaskActionPolicy?.findUnique !== 'function'
    || typeof input.subject !== 'function') throw unavailable();
  const timelineDb = Object.is(input.timelineDb, db) ? input.timelineDb : undefined;
  const configured: readonly TaskReadRelationSource[] = Array.isArray(input.sources) ? input.sources : [];
  const sources = new Map<AiTaskReadRelation, TaskReadRelationSource>();
  for (const relation of AI_TASK_READ_RELATIONS) {
    const candidates = configured.filter(source => source?.relation === relation);
    const source = candidates.length === 1 ? candidates[0] : undefined;
    if (!source || typeof source.producerId !== 'string' || !/^[a-z][a-z0-9.-]{0,79}$/u.test(source.producerId)
      || typeof source.assertAvailable !== 'function' || typeof source.locate !== 'function'
      || typeof source.read !== 'function' || typeof source.revalidate !== 'function') continue;
    // Keep the selected original policy with its own receiver. A missing or
    // duplicate source only withholds that relation from this observation.
    sources.set(relation, Object.freeze({ relation, producerId: source.producerId,
      assertAvailable: source.assertAvailable.bind(source), locate: source.locate.bind(source),
      ...(typeof source.cursorTask === 'function' ? { cursorTask: source.cursorTask.bind(source) } : {}),
      read: source.read.bind(source), revalidate: source.revalidate.bind(source) }));
  }
  async function subject() {
    const value = structuredClone(await input.subject());
    if (!value || !identifier(value.scopeId) || !isAiStepExecutionContext(value.context)
      || value.context.actor.kind !== 'user' || value.context.scope.kind === 'platform'
      || !['operator', 'staff'].includes(value.context.audience)) throw denied();
    const owner = aiTaskAccessFromContext(value.context, 'related-read', clock());
    return { ...value, owner, key: hash([value.scopeId, owner.bindingKey]) };
  }
  type CurrentSubject = Awaited<ReturnType<typeof subject>>;
  async function excludeRow(value: CurrentSubject): Promise<never> {
    if ((await subject()).key !== value.key) throw denied();
    throw new RelatedRowExcluded(value.key);
  }
  async function readPolicies(value: CurrentSubject, taskId: string, projection: AiTaskReadProjection) {
    const operations = projection === 'timeline' ? ['read_metadata', 'read_events', 'read_step_terminal'] : ['read_metadata'];
    const policies = [];
    for (const operation of operations) {
      let row;
      try { row = await db.aiTaskActionPolicy.findUnique({ where: { scopeId_taskId_operation: { scopeId: value.scopeId, taskId, operation } },
        select: { scopeId: true, taskId: true, operation: true, revision: true, requiredPermissions: true, expiresAt: true } }); }
      catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
      if (row === null) return excludeRow(value);
      if (!row || row.scopeId !== value.scopeId || row.taskId !== taskId || row.operation !== operation || !Number.isSafeInteger(row.revision)
        || row.revision < 1 || !(row.expiresAt instanceof Date) || !Number.isFinite(row.expiresAt.getTime())
        || !Array.isArray(row.requiredPermissions) || !row.requiredPermissions.length || row.requiredPermissions.length > 64
        || row.requiredPermissions.some(permission => typeof permission !== 'string' || !permission || permission.length > 191)
        || new Set(row.requiredPermissions).size !== row.requiredPermissions.length) throw unavailable();
      const access = 'access' in value.context ? value.context.access : undefined;
      if (!access) throw denied();
      if (row.expiresAt.getTime() <= clock().getTime()
        || (row.requiredPermissions as string[]).some(permission => !hasEffectivePermission(access.permissions, permission))) return excludeRow(value);
      policies.push({ ...row, expiresAt: row.expiresAt.toISOString() });
    }
    return policies;
  }
  async function readGrant(source: TaskReadRelationSource, value: CurrentSubject, taskId: string, projection: AiTaskReadProjection) {
    const { context, scopeId } = value;
    if (context.actor.kind !== 'user' || context.scope.kind === 'platform' || !('access' in context)) throw denied();
    const evidence = structuredClone(await source.read(value, taskId));
    if (evidence === null) return excludeRow(value);
    if (!isAiTaskReadRelationEvidence(evidence) || evidence.producerId !== source.producerId || evidence.taskId !== taskId || evidence.scopeId !== scopeId
      || evidence.tenantId !== context.scope.tenantId || evidence.subjectId !== context.actor.userId
      || evidence.audience !== context.audience || evidence.relation !== source.relation) throw unavailable();
    const { permissions } = context.access;
    if (evidence.state !== 'active' || !evidence.projections.includes('metadata') || !evidence.projections.includes(projection)
      || Date.parse(evidence.expiresAt) <= clock().getTime()
      || evidence.requiredPermissions.some(permission => !hasEffectivePermission(permissions, permission))) return excludeRow(value);
    return evidence;
  }
  async function revalidateGrant(source: TaskReadRelationSource, value: CurrentSubject, evidence: AiTaskReadRelationEvidence, projection: AiTaskReadProjection) {
    let row: void | false;
    try { row = await source.revalidate(value, evidence); }
    catch (error) {
      if (!accessDenied(error)) throw error;
      const current = await subject();
      if (current.key !== value.key) throw denied();
      // Revocation can race the producer's own read. Only a fresh, explicit
      // negative from this relation or its original policy may skip the row.
      const latest = await readGrant(source, current, evidence.taskId, projection);
      if (hash(latest) !== hash(evidence)) throw revisionConflict();
      await readPolicies(current, evidence.taskId, projection);
      throw error;
    }
    if (row === false) await excludeRow(value);
  }
  async function authorize(taskId: string, relation: AiTaskReadRelation, projection: AiTaskReadProjection, expectedSubject?: string) {
    if (!identifier(taskId)) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const source = sources.get(relation);
    if (!source) throw unavailable();
    const before = await subject();
    if (expectedSubject !== undefined && before.key !== expectedSubject) throw denied();
    const evidence = await readGrant(source, before, taskId, projection);
    await revalidateGrant(source, before, evidence, projection);
    const policies = await readPolicies(before, taskId, projection);
    const after = await subject();
    if (after.key !== before.key) throw denied();
    const latest = await readGrant(source, after, taskId, projection);
    if (hash(latest) !== hash(evidence)) throw revisionConflict();
    await revalidateGrant(source, after, evidence, projection);
    const deliveryPolicies = await readPolicies(after, taskId, projection);
    if ((await subject()).key !== before.key) throw denied();
    if (hash(deliveryPolicies) !== hash(policies)) throw revisionConflict();
    const authorizedUntil = Math.min(Date.parse(evidence.expiresAt), ...policies.map(policy => Date.parse(policy.expiresAt)));
    if (!(authorizedUntil > clock().getTime())) throw new RelatedRowExcluded(before.key);
    // This predicate is local to the pure reader. It never impersonates the task
    // owner and cannot be handed to a mutation/lease/approval repository.
    const { ownerId: _ownerId, ownerKind: _ownerKind, ...scopeWhere } = before.owner.where;
    const where = { ...scopeWhere, id: taskId, scopeId: before.scopeId, contractVersion: AI_TASK_DRAFT_VERSION };
    const bindingKey = hash([before.key, evidence, policies]);
    return { before, evidence, where, bindingKey, authorizedUntil };
  }
  async function loadMetadata(taskId: string, access: Awaited<ReturnType<typeof authorize>>) {
    let row;
    try { row = await db.aiTask.findFirst({ where: access.where, select: metadataSelect }); }
    catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
    if (row === null) return excludeRow(access.before);
    if (!row) throw unavailable();
    const value = metadata(row);
    if (!isAiTaskMetadataPage({ items: [value], nextCursor: null }, { taskIds: [taskId] })) throw unavailable();
    return value;
  }
  async function assertUnchangedMetadata(value: AiTaskMetadataPageDraft['items'][number], access: Awaited<ReturnType<typeof authorize>>) {
    if (hash(await loadMetadata(value.taskId, access)) !== hash(value)) throw revisionConflict();
  }
  async function readMetadata(taskId: string, relation: AiTaskReadRelation) {
    const access = await authorize(taskId, relation, 'metadata');
    const value = await loadMetadata(taskId, access);
    const delivery = await authorize(taskId, relation, 'metadata');
    if (delivery.bindingKey !== access.bindingKey) throw denied();
    await assertUnchangedMetadata(value, delivery);
    if ((await subject()).key !== delivery.before.key || !(delivery.authorizedUntil > clock().getTime())) throw denied();
    return { value, key: delivery.bindingKey, projections: delivery.evidence.projections, authorizedUntil: delivery.authorizedUntil };
  }
  async function readSnapshot(taskId: string, relation: AiTaskReadRelation) {
    if (!timelineDb) throw unavailable();
    let bindingKey: string | undefined;
    const reader = new TaskEventReader(timelineDb, { async resolveAccess(id, operation) {
      if (!['read_metadata', 'read_events', 'read_step_terminal'].includes(operation)) throw denied();
      const access = await authorize(id, relation, 'timeline');
      if (bindingKey !== undefined && bindingKey !== access.bindingKey) throw denied();
      bindingKey = access.bindingKey;
      return { ...access.before.owner, where: access.where, bindingKey: access.bindingKey };
    } }, () => undefined);
    const value = await reader.readSnapshot({ taskId }, false);
    if (bindingKey === undefined) throw unavailable();
    return { value, bindingKey };
  }
  async function snapshot(taskId: string, relation: AiTaskReadRelation): Promise<AiTaskSnapshotDraft> {
    return (await readSnapshot(taskId, relation)).value;
  }
  return Object.freeze({
    async list(inputQuery: AiTaskMetadataQueryDraft): Promise<AiTaskMetadataPageDraft> {
      if (!isAiTaskMetadataQuery(inputQuery) || !inputQuery.relation) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
      const query = structuredClone(inputQuery);
      const relation = inputQuery.relation;
      const source = sources.get(relation);
      if (!source) throw unavailable();
      const before = await subject(), sourceRevision = await source.assertAvailable(before);
      if (!identifier(sourceRevision)) throw unavailable();
      const readAnchor = async () => {
        if (!query.cursor) return undefined;
        if (!source.cursorTask) throw unavailable();
        const cursor = await source.cursorTask(before, structuredClone(query));
        const taskId = typeof cursor === 'string' ? cursor : cursor?.taskId;
        if (!identifier(taskId) || typeof cursor !== 'string' && (!cursor || typeof cursor.updatedAt !== 'string'
          || !Number.isFinite(Date.parse(cursor.updatedAt)) || new Date(cursor.updatedAt).toISOString() !== cursor.updatedAt)) throw unavailable();
        if (typeof cursor !== 'string' && cursor.relationRevision !== undefined
          && (!Number.isSafeInteger(cursor.relationRevision) || cursor.relationRevision < 1 || cursor.relationRevision > 4294967294)) throw unavailable();
        try {
          const access = await authorize(taskId, relation, 'metadata', before.key);
          const value = await loadMetadata(taskId, access);
          if (typeof cursor !== 'string' && value.updatedAt !== cursor.updatedAt) throw revisionConflict();
          // A revoke/regrant of the anchor is a new relation lifetime, even if
          // the Task itself did not change while it was outside the current page.
          if (typeof cursor !== 'string' && cursor.relationRevision !== undefined
            && access.evidence.revision !== cursor.relationRevision) throw revisionConflict();
          // An opaque cursor cannot choose an otherwise readable Task outside
          // the original filters. Check the original source predicate only
          // after authorizing the exact anchor so it never proves membership
          // of a raw relationship row. This also preserves source text matching.
          const { cursor: _cursor, ...filters } = query;
          if (filters.taskIds && !filters.taskIds.includes(taskId)) throw revisionConflict();
          const anchor = await source.locate(access.before, structuredClone({ ...filters, taskIds: [taskId], limit: 1 }));
          if (!anchor || anchor.hasMore !== false || !Array.isArray(anchor.candidates) || anchor.candidates.length > 1) throw unavailable();
          const [matched] = anchor.candidates;
          if (matched && matched.taskId !== taskId) throw unavailable();
          if (!matched || matched.updatedAt !== value.updatedAt
            || matched.relationRevision !== undefined && matched.relationRevision !== access.evidence.revision) throw revisionConflict();
          return { taskId, updatedAt: value.updatedAt, relationRevision: access.evidence.revision,
            key: access.bindingKey, until: access.authorizedUntil };
        } catch (error) {
          // A confirmed withdrawal of this anchor requires a fresh first page;
          // it does not revoke all other tasks for the same current subject.
          if (error instanceof RelatedRowExcluded && error.subjectKey === before.key) throw revisionConflict();
          throw error;
        }
      };
      const initialAnchor = await readAnchor();
      const limit = query.limit ?? 20, windowSize = Math.min(50, Math.max(limit + 1, 12));
      const readRow = async <T>(read: () => Promise<T>): Promise<T | null> => {
        try { return await read(); }
        catch (error) {
          if (!(error instanceof RelatedRowExcluded)) throw error;
          if (error.subjectKey !== before.key) throw denied();
          return null;
        }
      };
      type Readable = { value: Awaited<ReturnType<typeof loadMetadata>>; key: string; cursor: string; authorizedUntil: number };
      type Scanned = { query: AiTaskMetadataQueryDraft; fingerprint: string };
      let readable: Readable[] = [], pending: RelatedCandidate[] = [];
      const scanned: Scanned[] = [];
      const seenTasks = new Set<string>(), seenCursors = new Set<string>();
      let cursor: string | undefined, hasMore = true;
      const restartScan = () => {
        readable = []; pending = []; scanned.length = 0;
        seenTasks.clear(); seenCursors.clear();
        cursor = query.cursor; hasMore = true;
        if (cursor) seenCursors.add(cursor);
      };
      restartScan();
      const hasCandidates = () => pending.length > 0 || hasMore;
      const locateWindow = async (request: AiTaskMetadataQueryDraft) => {
        const page = await source.locate(before, structuredClone(request));
        if (!page || typeof page.hasMore !== 'boolean' || !Array.isArray(page.candidates) || page.candidates.length > windowSize
          || page.hasMore && page.candidates.length !== windowSize) throw unavailable();
        for (const row of page.candidates) {
          if (!row || !identifier(row.taskId) || typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))
            || typeof row.cursor !== 'string' || !row.cursor || row.cursor.length > 512
            || row.relationRevision !== undefined && (!Number.isSafeInteger(row.relationRevision)
              || row.relationRevision < 1 || row.relationRevision > 4294967294)) throw unavailable();
        }
        return structuredClone(page);
      };
      // Compare ordering and original versions, not opaque cursor bytes: a
      // source can issue an equivalent cursor when the same page is read twice.
      const windowKey = ({ candidates, hasMore }: Awaited<ReturnType<typeof locateWindow>>) =>
        hash([hasMore, candidates.map(row => [row.taskId, row.updatedAt, row.relationRevision ?? null])]);
      const pull = async () => {
        if (scanned.length >= relatedScanWindows) throw unavailable();
        const request = { ...query, limit: windowSize, ...(cursor ? { cursor } : {}) };
        const page = await locateWindow(request);
        for (const row of page.candidates) {
          if (seenTasks.has(row.taskId) || seenCursors.has(row.cursor)) throw revisionConflict();
          seenTasks.add(row.taskId); seenCursors.add(row.cursor);
        }
        scanned.push({ query: request, fingerprint: windowKey(page) });
        pending = page.candidates;
        hasMore = page.hasMore;
        if (hasMore) cursor = pending.at(-1)!.cursor;
      };
      for (let pass = 0; pass < relatedDeliveryPasses; pass++) {
        while (readable.length <= limit && hasCandidates()) {
          if (!pending.length) await pull();
          const batch = pending.splice(0, Math.min(relatedReadParallelism, limit + 1 - readable.length));
          const results = await Promise.all(batch.map(row => readRow(async (): Promise<Readable> => {
            const access = await authorize(row.taskId, relation, 'metadata', before.key);
            const value = await loadMetadata(row.taskId, access);
            if (value.updatedAt !== row.updatedAt
              || row.relationRevision !== undefined && access.evidence.revision !== row.relationRevision) throw revisionConflict();
            return { value, key: access.bindingKey, cursor: row.cursor, authorizedUntil: access.authorizedUntil };
          })));
          for (const row of results) if (row) readable.push(row);
        }
        // A known revoke can remove one row while its neighbors remain readable.
        // A failed read or changed subject still invalidates the entire source.
        const rechecked: Readable[] = [];
        for (let offset = 0; offset < readable.length; offset += relatedReadParallelism) {
          const results = await Promise.all(readable.slice(offset, offset + relatedReadParallelism).map(row => readRow(async () => {
            const access = await authorize(row.value.taskId, relation, 'metadata', before.key);
            if (access.bindingKey !== row.key) throw revisionConflict();
            // A current relationship does not make a buffered status or
            // continuation current if the Task changed during reauthorization.
            await assertUnchangedMetadata(row.value, access);
            return row;
          })));
          for (const row of results) if (row) rechecked.push(row);
        }
        const after = await subject();
        if (after.key !== before.key) throw denied();
        const currentSourceRevision = await source.assertAvailable(after);
        if ((await subject()).key !== before.key) throw denied();
        if (!identifier(currentSourceRevision)) throw unavailable();
        if (currentSourceRevision !== sourceRevision) throw revisionConflict();
        // A new, removed or moved candidate may change the page even when
        // every buffered Task survived its individual authorization check.
        // Re-read the bounded source windows, then refill only this relation.
        let matchingWindows = true;
        for (const window of scanned) {
          if (windowKey(await locateWindow(window.query)) !== window.fingerprint) { matchingWindows = false; break; }
        }
        const finalAnchor = await readAnchor();
        if (initialAnchor?.taskId !== finalAnchor?.taskId || initialAnchor?.updatedAt !== finalAnchor?.updatedAt
          || initialAnchor?.relationRevision !== finalAnchor?.relationRevision
          || initialAnchor?.key !== finalAnchor?.key) throw revisionConflict();
        if ((await subject()).key !== before.key) throw denied();
        const deliveredAt = clock().getTime();
        // The subject is still current. An expiring anchor retires this
        // continuation, while independently authorized rows can be read anew.
        if (finalAnchor && finalAnchor.until <= deliveredAt) throw revisionConflict();
        if (!matchingWindows) { restartScan(); continue; }
        readable = rechecked.filter(row => row.authorizedUntil > deliveredAt);
        // Refill a lost item or lookahead from the private scan position. An
        // unseen or denied row cannot establish a public continuation.
        if (readable.length <= limit && hasCandidates()) continue;
        const page = readable.slice(0, limit), lookahead = readable[limit];
        const result: AiTaskMetadataPageDraft = {
          items: page.map(row => row.value), nextCursor: lookahead ? page[limit - 1].cursor : null,
          readValidity: { checkedAt: new Date(deliveredAt).toISOString(), items: page.map(row => ({ taskId: row.value.taskId,
            metadataUntil: new Date(row.authorizedUntil).toISOString() })),
          ...(lookahead ? { nextCursorUntil: new Date(Math.min(page[limit - 1].authorizedUntil, lookahead.authorizedUntil)).toISOString() } : {}) },
        };
        if (!isAiTaskMetadataPage(result, query)) throw unavailable();
        return result;
      }
      throw revisionConflict();
    },
    async metadata(taskId: string, relation: AiTaskReadRelation) { return (await readMetadata(taskId, relation)).value; },
    snapshot,
    async detail(taskId: string, relation: AiTaskReadRelation): Promise<AiTaskRelatedRead> {
      const initial = await readMetadata(taskId, relation);
      let timeline: AiTaskRelatedRead['timeline'] = { state: 'not_granted' };
      let observedVersion: { bindingKey: string; taskKey: string } | undefined;
      if (initial.projections.includes('timeline')) {
        try {
          const observed = await readSnapshot(taskId, relation), { contractVersion: _version, cursor, steps, ...task } = observed.value;
          observedVersion = { bindingKey: observed.bindingKey, taskKey: hash(task) };
          timeline = { state: 'available', cursor, steps: steps.map(({ stepId, runId, sequence, revision, status }) =>
            ({ stepId, runId, sequence, revision, status })) };
        } catch (error) {
          if (accessDenied(error)) timeline = { state: 'not_granted' };
          else if (timelineUnavailable(error)) timeline = { state: 'unavailable' };
          else throw error;
        }
      }
      let final = await readMetadata(taskId, relation);
      let timelineUntil: number | undefined;
      if (timeline.state === 'available') {
        try {
          // Metadata may take additional reads after the timeline completes.
          // Recheck its exact event/terminal policies at the delivery boundary;
          // a metadata-only grant cannot release the previously buffered steps.
          const current = await authorize(taskId, relation, 'timeline');
          if (current.bindingKey !== observedVersion?.bindingKey) throw denied();
          await assertUnchangedMetadata(final.value, current);
          if ((await subject()).key !== current.before.key) throw denied();
          timelineUntil = current.authorizedUntil;
        } catch (error) {
          if (accessDenied(error)) timeline = { state: 'not_granted' };
          else if (timelineUnavailable(error)) timeline = { state: 'unavailable' };
          else throw error;
          // The failure may be a broader identity/relation revocation. Only a
          // newly successful metadata check can retain the independent summary.
          final = await readMetadata(taskId, relation);
        }
      }
      if (final.key !== initial.key) throw denied();
      const checkedAt = clock().getTime();
      if (!(final.authorizedUntil > checkedAt)) throw denied();
      if (timeline.state === 'available' && !(timelineUntil !== undefined && timelineUntil > checkedAt)) timeline = { state: 'not_granted' };
      // The final summary was read with its own current authority. A concurrent
      // task update only withholds steps from a different original version.
      if (timeline.state === 'available' && hash(final.value) !== observedVersion?.taskKey)
        timeline = { state: 'unavailable' };
      const output: AiTaskRelatedRead = { version: 'task-related-read-1', relation, task: final.value, timeline,
        readValidity: { checkedAt: new Date(checkedAt).toISOString(), metadataUntil: new Date(final.authorizedUntil).toISOString(),
          ...(timeline.state === 'available' && timelineUntil !== undefined ? { timelineUntil: new Date(Math.min(timelineUntil, final.authorizedUntil)).toISOString() } : {}) },
        execution: 'read_only_no_start_no_dispatch' };
      if (!isAiTaskRelatedRead(output, taskId, relation)) throw unavailable();
      return output;
    },
  });
}
