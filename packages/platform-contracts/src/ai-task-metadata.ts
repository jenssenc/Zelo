/** Original Task metadata and explicit related-task read contracts.
 * Filters, relation locators and cursors grant no access. */
import { AI_TASK_STATUSES_DRAFT, AI_STEP_STATUSES_DRAFT, type AiTaskStatusDraft, type AiTaskSnapshotDraft } from './ai-task';
import { leafClosed, leafEnum, leafId, leafInt, leafList, leafTime, type AiLeafSchemaDraft } from './ai-leaf-schema';
import { validateAiLeafSchemaValue } from './ai-leaf-schema-validation';
export const AI_TASK_READ_RELATIONS = ['assignee', 'participant', 'supervisor'] as const;
export type AiTaskReadRelation = typeof AI_TASK_READ_RELATIONS[number];
export const AI_TASK_READ_PROJECTIONS = ['metadata', 'timeline'] as const;
export type AiTaskReadProjection = typeof AI_TASK_READ_PROJECTIONS[number];
/** Current server-owned relation evidence, never accepted as a browser grant.
 * Only the closed metadata/timeline projections are shared; bodies, financial
 * information, approvals and execution continue through their original ACLs. */
export interface AiTaskReadRelationEvidence {
  version: 'task-read-relation-1'; taskId: string; scopeId: string; tenantId: string; subjectId: string;
  audience: 'operator' | 'staff'; relation: AiTaskReadRelation; state: 'active' | 'revoked'; revision: number;
  projections: readonly AiTaskReadProjection[]; requiredPermissions: readonly string[]; expiresAt: string;
  producerId: string; sourceKey: string; sourceRevision: string;
}
export const AI_TASK_READ_RELATION_SCHEMA = leafClosed({ version: leafEnum('task-read-relation-1'), taskId: leafId(), scopeId: leafId(),
  tenantId: leafId(), subjectId: leafId(), audience: leafEnum('operator', 'staff'), relation: leafEnum(...AI_TASK_READ_RELATIONS),
  state: leafEnum('active', 'revoked'), revision: leafInt(1, 4294967294),
  projections: { ...leafList(leafEnum(...AI_TASK_READ_PROJECTIONS), 2, 1), uniqueItems: true },
  requiredPermissions: { ...leafList({ type: 'string', minLength: 1, maxLength: 191 }, 64, 1), uniqueItems: true },
  expiresAt: leafTime, producerId: { type: 'string', minLength: 1, maxLength: 80, pattern: '^[a-z][a-z0-9.-]*$' },
  sourceKey: leafId(), sourceRevision: leafId() });
export const isAiTaskReadRelationEvidence = (value: unknown): value is AiTaskReadRelationEvidence =>
  validateAiLeafSchemaValue(AI_TASK_READ_RELATION_SCHEMA, value, {});

/** Only the current original owner can explicitly allow another member to
 * read the task summary, under this independent role permission. */
export const AI_TASK_PARTICIPANT_MANAGE_PERMISSION = 'system:ai-task:manage-participants';
export const AI_TASK_PARTICIPANT_HTTP = Object.freeze({ basePath: 'ai-native/task-participants',
  read: 'read', replace: 'replace', operation: 'operation' } as const);
export interface AiTaskParticipantQuery { taskId: string; subjectId: string }
export interface AiTaskParticipantOperationQuery extends AiTaskParticipantQuery { operationId: string }
export type AiTaskParticipantCommand = AiTaskParticipantOperationQuery & (
  | { state: 'active'; expectedRevision: number | null; expiresAt: string }
  | { state: 'revoked'; expectedRevision: number });
export interface AiTaskParticipantRead extends AiTaskParticipantQuery {
  state: 'active' | 'expired' | 'revoked'; revision: number; expiresAt: string;
}
export type AiTaskParticipantObservation = { state: 'not_observed' } | { state: 'observed'; participant: AiTaskParticipantRead };
/** An operation receipt describes the committed change, not current access. */
export type AiTaskParticipantOperation = { state: 'not_observed'; operationId: string }
  | { state: 'committed'; operationId: string; participant: Omit<AiTaskParticipantRead, 'state'> & { state: 'active' | 'revoked' } };

const participantLocator = { taskId: { ...leafId(), maxLength: 36 }, subjectId: leafId() };
const participantOperation = { ...participantLocator, operationId: { ...leafId(), maxLength: 36 } };
const participantRevision = leafInt(1, 4294967294);
const expectedParticipantRevision = leafInt(1, 4294967293);
const newParticipantRevision: AiLeafSchemaDraft = { oneOf: [expectedParticipantRevision, { type: 'null' }] };
const participantRead = leafClosed({ ...participantLocator, state: leafEnum('active', 'expired', 'revoked'),
  revision: participantRevision, expiresAt: leafTime });
const participantChange = leafClosed({ ...participantLocator, state: leafEnum('active', 'revoked'),
  revision: participantRevision, expiresAt: leafTime });
export const AI_TASK_PARTICIPANT_SCHEMAS = Object.freeze({
  AiTaskParticipantQuery: leafClosed(participantLocator),
  AiTaskParticipantOperationQuery: leafClosed(participantOperation),
  AiTaskParticipantCommand: { oneOf: [
    leafClosed({ ...participantOperation, state: leafEnum('active'), expectedRevision: newParticipantRevision, expiresAt: leafTime }),
    leafClosed({ ...participantOperation, state: leafEnum('revoked'), expectedRevision: expectedParticipantRevision }),
  ] },
  AiTaskParticipantObservation: { oneOf: [leafClosed({ state: leafEnum('not_observed') }),
    leafClosed({ state: leafEnum('observed'), participant: participantRead })] },
  AiTaskParticipantOperation: { oneOf: [
    leafClosed({ state: leafEnum('not_observed'), operationId: participantOperation.operationId }),
    leafClosed({ state: leafEnum('committed'), operationId: participantOperation.operationId, participant: participantChange }),
  ] },
} satisfies Record<string, AiLeafSchemaDraft>);
interface AiTaskParticipantValue {
  AiTaskParticipantQuery: AiTaskParticipantQuery;
  AiTaskParticipantOperationQuery: AiTaskParticipantOperationQuery;
  AiTaskParticipantCommand: AiTaskParticipantCommand;
  AiTaskParticipantObservation: AiTaskParticipantObservation;
  AiTaskParticipantOperation: AiTaskParticipantOperation;
}
export function isAiTaskParticipantValue<K extends keyof AiTaskParticipantValue>(name: K, value: unknown): value is AiTaskParticipantValue[K] {
  return validateAiLeafSchemaValue(AI_TASK_PARTICIPANT_SCHEMAS[name], value, {});
}
export const AI_TASK_SEARCH_SCENE_LIMIT = 64;

/** Filters narrow current authorized reads; they never grant sharing.
 * Creation times are explicit instants in [createdFrom, createdBefore). */
export interface AiTaskMetadataQueryDraft {
  limit?: number; cursor?: string; status?: AiTaskStatusDraft; sceneCode?: string;
  initiatorId?: string; createdFrom?: string; createdBefore?: string;
  /** Bounded union for attention views; mutually exclusive with status. */
  statuses?: readonly AiTaskStatusDraft[];
  /** Search original task IDs/scene codes only; no model/body text search. */
  query?: string;
  /** With query, also match these exact scene codes resolved from registered display names. */
  searchSceneCodes?: readonly string[];
  /** Reauthorize saved recent locators; never treat a cached title as current. */
  taskIds?: readonly string[];
  /** Explicit related-task reader; absent keeps the original initiator-only path. */
  relation?: AiTaskReadRelation;
}
const status = leafEnum(...AI_TASK_STATUSES_DRAFT), time = leafTime;
const taskMetadata = leafClosed({ taskId: leafId(), status, revision: leafInt(1, Number.MAX_SAFE_INTEGER),
  sceneCode: leafId(), sceneVersion: leafId(), createdAt: time, updatedAt: time,
  cancelRequestedAt: { ...time, type: ['string', 'null'] } });
const readValiditySchema = (limit: number) => leafClosed({ checkedAt: time,
  items: leafList(leafClosed({ taskId: leafId(), metadataUntil: time }), limit), nextCursorUntil: time }, ['checkedAt', 'items']);

/** Bounds on a past observation. Every new request still needs the original guards. */
export interface AiTaskMetadataReadValidity {
  checkedAt: string;
  items: { taskId: string; metadataUntil: string }[];
  nextCursorUntil?: string;
}

function matchesReadValidity(validity: AiTaskMetadataReadValidity | undefined,
  tasks: readonly { taskId: string }[], hasContinuation: boolean): boolean {
  if (!validity) return true;
  const observed = Date.parse(validity.checkedAt);
  return Number.isFinite(observed) && validity.items.length === tasks.length && validity.items.every((item, index) => item.taskId === tasks[index].taskId
    && Date.parse(item.metadataUntil) > observed) && (hasContinuation
    ? Date.parse(validity.nextCursorUntil ?? '') > observed : validity.nextCursorUntil === undefined);
}
export interface AiTaskRelatedRead {
  version: 'task-related-read-1'; relation: AiTaskReadRelation; task: AiTaskMetadataPageDraft['items'][number];
  timeline: { state: 'not_granted' | 'unavailable' } | { state: 'available'; cursor: string;
    steps: Array<Omit<AiTaskSnapshotDraft['steps'][number], 'kind' | 'resultId'>> };
  /** Server observation times bound display of already returned fields. They
   * do not authorize a later request. Older observations may omit them. */
  readValidity?: { checkedAt: string; metadataUntil: string; timelineUntil?: string };
  execution: 'read_only_no_start_no_dispatch';
}
export const AI_TASK_RELATED_READ_SCHEMA = leafClosed({ version: leafEnum('task-related-read-1'),
  relation: leafEnum(...AI_TASK_READ_RELATIONS), task: taskMetadata,
  timeline: { oneOf: [leafClosed({ state: leafEnum('not_granted', 'unavailable') }), leafClosed({ state: leafEnum('available'),
    cursor: { type: 'string', minLength: 1, maxLength: 20, pattern: '^(0|[1-9][0-9]*)$' },
    steps: leafList(leafClosed({ stepId: leafId(), runId: leafId(), sequence: leafInt(1, 4294967295),
      revision: leafInt(1, 4294967295), status: leafEnum(...AI_STEP_STATUSES_DRAFT) }), 1000) })] },
  readValidity: leafClosed({ checkedAt: time, metadataUntil: time, timelineUntil: time }, ['checkedAt', 'metadataUntil']),
  execution: leafEnum('read_only_no_start_no_dispatch') }, ['version', 'relation', 'task', 'timeline', 'execution']);
export function isAiTaskRelatedRead(value: unknown, taskId: string, relation: AiTaskReadRelation): value is AiTaskRelatedRead {
  if (!validateAiLeafSchemaValue(AI_TASK_RELATED_READ_SCHEMA, value, {})) return false;
  const result = value as AiTaskRelatedRead;
  if (result.readValidity) {
    const { checkedAt, metadataUntil, timelineUntil } = result.readValidity;
    const observed = Date.parse(checkedAt), metadataEnd = Date.parse(metadataUntil);
    if (!(metadataEnd > observed)) return false;
    if (result.timeline.state === 'available') {
      const timelineEnd = Date.parse(timelineUntil ?? '');
      if (!(timelineEnd > observed && timelineEnd <= metadataEnd)) return false;
    } else if (timelineUntil !== undefined) return false;
  }
  return result.task.taskId === taskId && result.relation === relation && (result.timeline.state !== 'available'
    || new Set(result.timeline.steps.map(step => step.stepId)).size === result.timeline.steps.length
      && new Set(result.timeline.steps.map(step => JSON.stringify([step.runId, step.sequence]))).size === result.timeline.steps.length);
}
export const AI_TASK_METADATA_SCHEMAS: Readonly<Record<string, AiLeafSchemaDraft>> = Object.freeze({
  AiTaskRelatedRead: AI_TASK_RELATED_READ_SCHEMA,
  AiTaskMetadataQueryDraft: leafClosed({ limit: leafInt(1, 50), cursor: { type: 'string', minLength: 1, maxLength: 512 },
    status, sceneCode: leafId(), initiatorId: leafId(), createdFrom: time, createdBefore: time,
    statuses: { ...leafList(status, AI_TASK_STATUSES_DRAFT.length, 1), uniqueItems: true }, query: { type: 'string', minLength: 1, maxLength: 160 },
    searchSceneCodes: { ...leafList(leafId(), AI_TASK_SEARCH_SCENE_LIMIT, 1), uniqueItems: true },
    taskIds: { ...leafList(leafId(), 20, 1), uniqueItems: true }, relation: leafEnum(...AI_TASK_READ_RELATIONS) }, []),
  AiTaskMetadataPageDraft: leafClosed({ items: leafList(taskMetadata, 50),
    nextCursor: { type: ['string', 'null'], minLength: 1, maxLength: 512 },
    readValidity: readValiditySchema(50) }, ['items', 'nextCursor']),
});
export function isAiTaskMetadataQuery(value: unknown): value is AiTaskMetadataQueryDraft {
  if (!validateAiLeafSchemaValue(AI_TASK_METADATA_SCHEMAS.AiTaskMetadataQueryDraft, value, {})) return false;
  const query = value as AiTaskMetadataQueryDraft;
  return !(query.status && query.statuses) && !(query.relation && query.initiatorId) && (!query.query || query.query.trim().length > 0)
    && (!query.searchSceneCodes || !!query.query)
    && (!query.createdFrom || !query.createdBefore || Date.parse(query.createdFrom) < Date.parse(query.createdBefore));
}
/** Same closed source projection for task lists and saved-locator revalidation.
 * Validation cannot grant current identity, task or business access. */
export function isAiTaskMetadataPage(value: unknown, query: AiTaskMetadataQueryDraft): value is AiTaskMetadataPageDraft {
  if (!isAiTaskMetadataQuery(query) || !validateAiLeafSchemaValue(AI_TASK_METADATA_SCHEMAS.AiTaskMetadataPageDraft, value, {})) return false;
  const page = value as AiTaskMetadataPageDraft;
  if (page.items.length > (query.limit ?? 20) || new Set(page.items.map(row => row.taskId)).size !== page.items.length) return false;
  const validity = page.readValidity;
  if (!matchesReadValidity(validity, page.items, page.nextCursor !== null)) return false;
  if (validity && page.nextCursor !== null) {
    const boundary = validity.items.at(-1);
    if (!boundary || !(Date.parse(validity.nextCursorUntil ?? '') <= Date.parse(boundary.metadataUntil))) return false;
  }
  return page.items.every(row => (!query.status || row.status === query.status) && (!query.statuses || query.statuses.includes(row.status))
    && (!query.sceneCode || row.sceneCode === query.sceneCode) && (!query.taskIds || query.taskIds.includes(row.taskId))
    && (!query.createdFrom || Date.parse(row.createdAt) >= Date.parse(query.createdFrom))
    && (!query.createdBefore || Date.parse(row.createdAt) < Date.parse(query.createdBefore)));
}
export interface AiTaskMetadataPageDraft {
  items: Array<{ taskId: string; status: AiTaskStatusDraft; revision: number; sceneCode: string; sceneVersion: string;
    createdAt: string; updatedAt: string; cancelRequestedAt: string | null }>;
  nextCursor: string | null;
  /** Observation bounds only. The next request still uses the original guards. */
  readValidity?: AiTaskMetadataReadValidity;
}

function bindTaskReadDeadline(readValidity: AiTaskMetadataReadValidity | undefined, requestStartedAt: number, maxAgeMs: number) {
  const checkedAt = readValidity && Date.parse(readValidity.checkedAt);
  return (deadline: string | undefined) => requestStartedAt + (checkedAt !== undefined && deadline
    ? Math.min(maxAgeMs, Date.parse(deadline) - checkedAt) : maxAgeMs);
}

/** Convert a validated response to local monotonic deadlines. Counting from
 * the request start keeps clock skew and transport delay from extending reads. */
export function bindAiTaskMetadataWindow(page: AiTaskMetadataPageDraft, requestStartedAt: number, maxAgeMs = Infinity) {
  const { readValidity } = page;
  const until = bindTaskReadDeadline(readValidity, requestStartedAt, maxAgeMs);
  return {
    records: page.items.map((task, index) => ({ task, until: until(readValidity?.items[index]?.metadataUntil) })),
    next: page.nextCursor === null ? null : { cursor: page.nextCursor, until: until(readValidity?.nextCursorUntil) },
  };
}

type TaskMetadata = AiTaskMetadataPageDraft['items'][number];
const sameTaskMetadata = (left: TaskMetadata, right: TaskMetadata | undefined) => right !== undefined && left.taskId === right.taskId
  && left.revision === right.revision && left.status === right.status && left.sceneCode === right.sceneCode && left.sceneVersion === right.sceneVersion
  && left.createdAt === right.createdAt && left.updatedAt === right.updatedAt && left.cancelRequestedAt === right.cancelRequestedAt;

/** Carry only the original observation bounds for rows that survived recheck.
 * Recheck the same query/window: taskIds alone cannot reauthorize its lookahead. */
export function projectAiTaskPreviewMetadata<T extends { task: TaskMetadata }>(candidates: readonly T[],
  page: AiTaskMetadataPageDraft, verified: AiTaskMetadataPageDraft) {
  const validity = [page.readValidity, verified.readValidity].filter(value => value !== undefined);
  const observedAt = Math.max(...validity.map(value => Date.parse(value.checkedAt)));
  // Both deadlines are absolute server times. The later observation cannot
  // extend the earlier deadline. A missing row in either bound expires it.
  const deadlines = validity.map(source => new Map(source.items.map(item => [item.taskId, Date.parse(item.metadataUntil)])));
  const validThrough = (taskId: string) => {
    let until = Infinity;
    for (const source of deadlines) until = Math.min(until, source.get(taskId) ?? -Infinity);
    return until;
  };
  const initialById = new Map(page.items.map(task => [task.taskId, task]));
  const verifiedById = new Map(verified.items.map(task => [task.taskId, task]));
  const hasCurrentTask = (task: TaskMetadata) => sameTaskMetadata(task, initialById.get(task.taskId))
    && sameTaskMetadata(task, verifiedById.get(task.taskId));
  const sameWindow = page.items.length === verified.items.length
    && page.items.every((task, index) => sameTaskMetadata(task, verified.items[index]));
  const items = candidates.filter(({ task }) => hasCurrentTask(task) && validThrough(task.taskId) > observedAt);
  const anchor = page.items.at(-1);
  const cursorUntil = validity.length && page.nextCursor !== null
    ? page.readValidity?.nextCursorUntil && verified.readValidity?.nextCursorUntil && anchor
      ? Math.min(Date.parse(page.readValidity.nextCursorUntil), Date.parse(verified.readValidity.nextCursorUntil),
        validThrough(anchor.taskId)) : -Infinity
    : Infinity;
  const nextCursor = sameWindow && page.nextCursor === verified.nextCursor && page.nextCursor && anchor
    && hasCurrentTask(anchor) && cursorUntil > observedAt ? page.nextCursor : null;
  const readValidity = validity.length ? { checkedAt: new Date(observedAt).toISOString(),
    items: items.map(({ task }) => ({ taskId: task.taskId, metadataUntil: new Date(validThrough(task.taskId)).toISOString() })),
    ...(nextCursor ? { nextCursorUntil: new Date(cursorUntil).toISOString() } : {}) } : undefined;
  return { items, nextCursor, incomplete: !sameWindow || page.nextCursor !== verified.nextCursor
    || items.length !== candidates.length || nextCursor !== page.nextCursor,
    ...(readValidity ? { readValidity } : {}) };
}

/** Validated preview items have separate row and continuation deadlines. */
export function bindAiTaskPreviewWindow<T>(page: { items: readonly T[]; readValidity?: AiTaskMetadataReadValidity },
  requestStartedAt: number, maxAgeMs: number) {
  const until = bindTaskReadDeadline(page.readValidity, requestStartedAt, maxAgeMs);
  return { until: until(undefined), records: page.items.map((item, index) => ({ item, until: until(page.readValidity?.items[index]?.metadataUntil) })),
    continuationUntil: until(page.readValidity?.nextCursorUntil) };
}
export type AiTaskMetadataWindow = ReturnType<typeof bindAiTaskMetadataWindow>;

export function projectAiTaskMetadataWindow(window: AiTaskMetadataWindow, now: number) {
  const items = window.records.filter(record => record.until > now);
  const next = window.next && window.next.until > now ? window.next : null;
  return {
    items: items.map(record => record.task),
    nextCursor: next?.cursor ?? null,
    needsRecheck: items.length !== window.records.length || next !== window.next,
    nextExpiry: Math.min(...items.map(record => record.until), next?.until ?? Infinity),
  };
}

/** Workbench projection of current original objects. A row only offers to
 * open the original task; it carries no submission, approval or claim grant. */
export const AI_TASK_ATTENTION_KINDS = ['input', 'approval', 'execution', 'exception', 'handoff', 'analysis_review'] as const;
export type AiTaskAttentionKind = typeof AI_TASK_ATTENTION_KINDS[number];
export const AI_TASK_ATTENTION_PAGE_SIZE = 5;
// Task snapshots already cap steps at 1000. Keep the original Task cursor
// even when one task has more than one verified work item.
const maxAttentionOriginals = 1000;
export interface AiTaskAttentionQuery { cursor?: string; taskId?: string }
export interface AiTaskAttentionOriginal { kind: AiTaskAttentionKind; id: string; revision: number; expiresAt: string | null }
export interface AiTaskAttentionItem {
  task: AiTaskMetadataPageDraft['items'][number];
  original: AiTaskAttentionOriginal;
  additionalOriginals?: readonly AiTaskAttentionOriginal[];
}
export const aiTaskAttentionOriginals = (item: AiTaskAttentionItem): AiTaskAttentionOriginal[] =>
  [item.original, ...(item.additionalOriginals ?? [])];
export function projectAiTaskAttentionItem(task: AiTaskAttentionItem['task'], originals: readonly AiTaskAttentionOriginal[]): AiTaskAttentionItem | null {
  const [original, ...additionalOriginals] = originals;
  return original ? { task, original, ...(additionalOriginals.length ? { additionalOriginals } : {}) } : null;
}
export interface AiTaskAttentionPage { items: AiTaskAttentionItem[]; nextCursor: string | null; incomplete: boolean; readValidity?: AiTaskMetadataReadValidity }
export interface AiTaskAttentionSource {
  attentionKinds: readonly AiTaskAttentionKind[];
  /** The registered source verifies a pending original proposal while its Task remains running. */
  approvalWhileRunning?: true;
  readAttention(query: AiTaskAttentionQuery, signal: AbortSignal, current: () => boolean): Promise<AiTaskAttentionPage>;
}
const attentionOriginal = leafClosed({
  kind: leafEnum(...AI_TASK_ATTENTION_KINDS), id: leafId(), revision: leafInt(1, 4294967295),
  expiresAt: { ...time, type: ['string', 'null'] },
});
const attentionPage = leafClosed({ items: leafList(leafClosed({ task: taskMetadata, original: attentionOriginal,
  additionalOriginals: leafList(attentionOriginal, maxAttentionOriginals - 1, 1),
}, ['task', 'original']), AI_TASK_ATTENTION_PAGE_SIZE), nextCursor: { type: ['string', 'null'], minLength: 1, maxLength: 512 },
incomplete: { type: 'boolean' }, readValidity: readValiditySchema(AI_TASK_ATTENTION_PAGE_SIZE) }, ['items', 'nextCursor', 'incomplete']);

export function isAiTaskAttentionPage(value: unknown, query: AiTaskAttentionQuery, kinds: readonly AiTaskAttentionKind[],
  { approvalWhileRunning }: Pick<AiTaskAttentionSource, 'approvalWhileRunning'> = {}): value is AiTaskAttentionPage {
  if (!validateAiLeafSchemaValue(attentionPage, value, {})) return false;
  const page = value as AiTaskAttentionPage;
  return (!query.cursor || page.nextCursor !== query.cursor) && (!query.taskId || page.nextCursor === null)
    && new Set(page.items.map(item => item.task.taskId)).size === page.items.length
    && matchesReadValidity(page.readValidity, page.items.map(item => item.task), page.nextCursor !== null)
    && page.items.every(item => {
      const { task } = item, originals = aiTaskAttentionOriginals(item);
      return (!query.taskId || task.taskId === query.taskId)
        && new Set(originals.map(original => JSON.stringify([original.kind, original.id]))).size === originals.length
        && originals.every(original => kinds.includes(original.kind)
          // The original collaboration revision changes independently of the queued coordinator Task.
          && (original.kind !== 'analysis_review' || task.status === 'queued' && task.cancelRequestedAt === null
            && original.id === task.taskId && original.expiresAt !== null)
          && (original.kind !== 'input' || task.status === 'waiting_input' && original.expiresAt !== null)
          // A verified human decision can still require a separate confirmation to execute.
          && (original.kind !== 'execution' || task.cancelRequestedAt === null && original.expiresAt !== null
            && (task.status === 'waiting_confirmation' || task.status === 'running'))
          && (original.kind !== 'approval' || task.cancelRequestedAt === null && original.expiresAt !== null
            && (task.status === 'waiting_confirmation' || approvalWhileRunning === true && task.status === 'running')));
    });
}

/** Bounded preview of original result observations. The metadata does not
 * expose result bodies, receipt fields, execution or financial settlement. */
export const AI_TASK_DELIVERY_WINDOW = 3;
export const AI_TASK_DELIVERY_KINDS = ['original_model_output', 'original_saved_output', 'original_core_receipt', 'unresolved'] as const;
export type AiTaskDeliveryKind = typeof AI_TASK_DELIVERY_KINDS[number];
export interface AiTaskDeliveryItem {
  task: AiTaskMetadataPageDraft['items'][number];
  observations: { kind: AiTaskDeliveryKind; observedAt: string }[];
}
export interface AiTaskDeliveryPage { items: AiTaskDeliveryItem[]; incomplete: boolean; hasMore: boolean; readValidity?: AiTaskMetadataReadValidity }
export interface AiTaskDeliverySource {
  readDeliveries(signal: AbortSignal, current: () => boolean): Promise<AiTaskDeliveryPage>;
}
const deliveryPage = leafClosed({ items: leafList(leafClosed({ task: taskMetadata,
  observations: leafList(leafClosed({ kind: leafEnum(...AI_TASK_DELIVERY_KINDS), observedAt: time }), AI_TASK_DELIVERY_KINDS.length, 1),
}), AI_TASK_DELIVERY_WINDOW), incomplete: { type: 'boolean' }, hasMore: { type: 'boolean' },
readValidity: readValiditySchema(AI_TASK_DELIVERY_WINDOW) }, ['items', 'incomplete', 'hasMore']);

export function isAiTaskDeliveryPage(value: unknown): value is AiTaskDeliveryPage {
  if (!validateAiLeafSchemaValue(deliveryPage, value, {})) return false;
  const { items, readValidity, hasMore } = value as AiTaskDeliveryPage;
  return new Set(items.map(item => item.task.taskId)).size === items.length
    && matchesReadValidity(readValidity, items.map(item => item.task), hasMore)
    && items.every(item => new Set(item.observations.map(observation => observation.kind)).size === item.observations.length);
}

