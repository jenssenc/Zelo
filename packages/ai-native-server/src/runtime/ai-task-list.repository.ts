import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT } from '@rental-os/platform-contracts/ai-task';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { AI_TASK_SEARCH_SCENE_LIMIT, type AiTaskMetadataPageDraft } from '@rental-os/platform-contracts';
import { aiTaskAccessFromContext } from './task-owner-access';
import { AiTaskRepositoryError } from '../task-errors';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';

const taskId = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const statusSchema = z.enum(AI_TASK_STATUSES_DRAFT);
const instant = z.string().max(40).datetime({ offset: true }).transform(value => new Date(value).toISOString());
const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u);
const cursorPayload = z.union([
  z.object({ id: taskId, updatedAt: instant, binding: fingerprint }).strict(),
  z.object({ id: taskId, updatedAt: instant, filterHash: fingerprint }).strict(),
  // Old cursors carry their original two filters. They cannot attest the new
  // initiator/time filters and are accepted only when those remain absent.
  z.object({ id: taskId, updatedAt: instant, status: statusSchema.optional(), sceneCode: taskId.optional() }).strict()
]);
const cursorSchema = z.string().max(512).refine(value => {
  try { return cursorPayload.safeParse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))).success; }
  catch { return false; }
}, 'invalid cursor');
export const aiTaskMetadataQuerySchema = z.object({
  limit: z.number().int().min(1).max(50).default(20),
  cursor: cursorSchema.optional(),
  status: statusSchema.optional(),
  sceneCode: taskId.optional(), initiatorId: taskId.optional(),
  createdFrom: instant.optional(), createdBefore: instant.optional(),
  statuses: z.array(statusSchema).min(1).max(AI_TASK_STATUSES_DRAFT.length).refine(values => new Set(values).size === values.length)
    .transform(values => values.sort()).optional(),
  query: z.string().trim().min(1).max(160).optional(),
  searchSceneCodes: z.array(taskId).min(1).max(AI_TASK_SEARCH_SCENE_LIMIT).refine(values => new Set(values).size === values.length)
    .transform(values => values.sort()).optional(),
  taskIds: z.array(taskId).min(1).max(20).refine(values => new Set(values).size === values.length).transform(values => values.sort()).optional()
}).strict().refine(value => !value.searchSceneCodes || !!value.query, 'scene matches require a search term')
  .refine(value => !(value.status && value.statuses), 'conflicting status filters').refine(value => !value.createdFrom || !value.createdBefore
  || Date.parse(value.createdFrom) < Date.parse(value.createdBefore), 'invalid creation time range');

const taskSelect = {
  id: true, status: true, revision: true, sceneCode: true, sceneVersion: true,
  createdAt: true, updatedAt: true, cancelRequestedAt: true
} satisfies Prisma.AiTaskSelect;
const metadataPolicySelect = { scopeId: true, actionPolicies: { where: { operation: 'read_metadata' },
  select: { scopeId: true, taskId: true, operation: true, revision: true, requiredPermissions: true, expiresAt: true } } } as const;
type ListDb = Pick<PrismaClient, 'aiTask'>;
type ListRow = Prisma.AiTaskGetPayload<{ select: typeof taskSelect }>;
type MetadataPolicyRow = { id: string } & Partial<Prisma.AiTaskGetPayload<{ select: typeof metadataPolicySelect }>>;

type MetadataObservationOptions = {
  /** Server binding only: authorizeMetadata uses this same database's original read_metadata policy. */
  observePersistedMetadataPolicy?: true;
};

export interface AiTaskListAuthority extends MetadataObservationOptions {
  /** A collaboration inbox pages goals, not individual executions. Set by the host only. */
  collaborationRootsOnly?: true;
  /** Resolve a fresh server identity for the list action; caller scope is not authority. */
  resolveList(input: { status?: string; sceneCode?: string }): Promise<AiExecutionContext>;
  /** A composition may require the existing per-task metadata action policy as well. */
  authorizeMetadata?(taskId: string): Promise<AiExecutionContext>;
}

export type AiTaskMetadataPage = AiTaskMetadataPageDraft;

function filters(input: z.infer<typeof aiTaskMetadataQuerySchema>) {
  return { status: input.status, sceneCode: input.sceneCode, initiatorId: input.initiatorId,
    createdFrom: input.createdFrom, createdBefore: input.createdBefore, statuses: input.statuses, query: input.query, taskIds: input.taskIds,
    ...(input.searchSceneCodes ? { searchSceneCodes: input.searchSceneCodes } : {}) };
}
function encodeCursor(updatedAt: string, id: string, binding: string) {
  return Buffer.from(JSON.stringify({ updatedAt, id, binding }), 'utf8').toString('base64url');
}
const validDate = (value: unknown): value is Date => value instanceof Date && Number.isFinite(value.getTime());
const contextKey = ({ authorizedAt: _at, requestId: _request, ...rest }: AiExecutionContext) => requestFingerprint(rest);

function checkedMetadataPolicy(row: MetadataPolicyRow) {
  const policies = row.actionPolicies;
  if (!row.scopeId || !Array.isArray(policies) || policies.length !== 1) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  const policy = policies[0];
  if (!policy || policy.scopeId !== row.scopeId || policy.taskId !== row.id || policy.operation !== 'read_metadata'
    || !Number.isSafeInteger(policy.revision) || policy.revision < 1 || !validDate(policy.expiresAt)
    || !Array.isArray(policy.requiredPermissions) || !policy.requiredPermissions.length || policy.requiredPermissions.length > 64
    || policy.requiredPermissions.some(code => typeof code !== 'string' || !code.length || code.length > 191)
    || new Set(policy.requiredPermissions).size !== policy.requiredPermissions.length) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
  return { scopeId: row.scopeId, revision: policy.revision, expiresAt: policy.expiresAt.toISOString(), permissionSet: requestFingerprint(policy.requiredPermissions) };
}

/** Read-only AIN-12 task-center adapter; it is not an HTTP route or action executor. */
export class AiTaskListRepository {
  constructor(private readonly db: ListDb, private readonly authority: AiTaskListAuthority, private readonly clock: () => Date = () => new Date()) {
    if (typeof db?.aiTask?.findMany !== 'function' || typeof authority?.resolveList !== 'function') throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
  }

  async readPage(value: unknown, options: MetadataObservationOptions = {}): Promise<AiTaskMetadataPage> {
    const parsed = aiTaskMetadataQuerySchema.safeParse(value);
    if (!parsed.success) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const observePolicy = (options.observePersistedMetadataPolicy ?? this.authority.observePersistedMetadataPolicy) === true;
    if (observePolicy && !this.authority.authorizeMetadata) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    const input = parsed.data, filterHash = requestFingerprint(filters(input));
    let cursor: { updatedAt: Date; id: string; binding?: string } | undefined;
    if (input.cursor) {
      try {
        const decoded = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as { updatedAt: string; id: string };
        const parsedCursor = cursorPayload.parse(decoded);
        const updatedAt = new Date(parsedCursor.updatedAt);
        const matches = 'binding' in parsedCursor || ('filterHash' in parsedCursor ? parsedCursor.filterHash === filterHash
          : parsedCursor.status === input.status && parsedCursor.sceneCode === input.sceneCode
            && input.initiatorId === undefined && input.createdFrom === undefined && input.createdBefore === undefined
            && input.statuses === undefined && input.query === undefined && input.taskIds === undefined);
        if (!Number.isFinite(updatedAt.getTime()) || !matches) throw new Error('cursor_scope_changed');
        cursor = { updatedAt, id: parsedCursor.id, binding: 'binding' in parsedCursor ? parsedCursor.binding : undefined };
      } catch { throw new AiTaskRepositoryError('AI_INVALID_INPUT'); }
    }
    const resolveList = async () => {
      try { return structuredClone(await this.authority.resolveList({ status: input.status, sceneCode: input.sceneCode })); }
      catch (error) {
        if (error instanceof AiTaskRepositoryError && (error.code === 'AI_STORAGE_UNAVAILABLE' || error.code === 'AI_RESOURCE_UNAVAILABLE')) throw error;
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      }
    };
    const context = await resolveList(), readStarted = this.clock();
    const access = aiTaskAccessFromContext(context, 'list-placeholder', readStarted);
    const identity = contextKey(context);
    if (input.initiatorId !== undefined && input.initiatorId !== access.actorId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    const { id: _ignored, ...owner } = access.where;
    const roots = this.authority.collaborationRootsOnly;
    const ownerScopeWhere: Prisma.AiTaskWhereInput = roots ? { ...owner,
      rootCollaborations: { some: { scopeKind: 'TENANT', ownerId: access.actorId } } } : owner;
    const binding = requestFingerprint([roots ? 'owner-collaboration-list' : 'owner-task-list', access.bindingKey, filterHash]);
    if (roots && cursor && !cursor.binding) throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    if (cursor?.binding !== undefined && cursor.binding !== binding)
      throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const authorizeMetadata = async (id: string) => {
      if (!this.authority.authorizeMetadata) return;
      const permitted = structuredClone(await this.authority.authorizeMetadata(id));
      if (aiTaskAccessFromContext(permitted, id, this.clock()).bindingKey !== access.bindingKey) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    };
    const assertCurrentList = async () => {
      const latest = await resolveList();
      if (aiTaskAccessFromContext(latest, 'list-placeholder', this.clock()).bindingKey !== access.bindingKey || contextKey(latest) !== identity)
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    };
    // Older cursors have no member or scope binding. Production readers also
    // reauthorize current anchors so a withdrawn Task cannot carry a page on.
    // An anchor that only changed status remains valid under the same filters.
    const anchorId = cursor && (cursor.binding === undefined || this.authority.authorizeMetadata) ? cursor.id : undefined;
    const requireAnchor = async (id: string) => {
      let anchors: MetadataPolicyRow[];
      try { anchors = await this.db.aiTask.findMany({ where: { ...ownerScopeWhere, contractVersion: AI_TASK_DRAFT_VERSION, id },
        select: observePolicy ? { id: true, ...metadataPolicySelect } : { id: true }, take: 2 }); }
      catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
      if (!Array.isArray(anchors) || anchors.length > 1 || anchors.some(row => row.id !== id))
        throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      if (!anchors.length) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
      await authorizeMetadata(id);
      return observePolicy ? checkedMetadataPolicy(anchors[0]) : undefined;
    };
    const initialAnchor = anchorId ? await requireAnchor(anchorId) : undefined;
    const where: Prisma.AiTaskWhereInput = {
      ...ownerScopeWhere, contractVersion: AI_TASK_DRAFT_VERSION,
      // Only a known expired policy can be excluded here. Missing evidence
      // still reaches the normal fail-closed per-task check.
      ...(observePolicy ? { actionPolicies: { none: { operation: 'read_metadata', expiresAt: { lte: readStarted } } } } : {}),
      ...(input.status ? { status: input.status.toUpperCase() as Prisma.AiTaskWhereInput['status'] } : {}),
      ...(input.statuses ? { status: { in: input.statuses.map(value => value.toUpperCase()) as import('@prisma/client').AiTaskStatus[] } } : {}),
      ...(input.taskIds ? { id: { in: input.taskIds } } : {}),
      ...(input.sceneCode ? { sceneCode: input.sceneCode } : {}),
      ...(input.query ? { AND: [{ OR: [{ id: { contains: input.query } }, { sceneCode: { contains: input.query } },
        ...(input.searchSceneCodes ? [{ sceneCode: { in: input.searchSceneCodes } }] : [])] }] } : {}),
      ...(input.createdFrom || input.createdBefore ? { createdAt: {
        ...(input.createdFrom ? { gte: new Date(input.createdFrom) } : {}),
        ...(input.createdBefore ? { lt: new Date(input.createdBefore) } : {}) } } : {}),
      ...(cursor ? { OR: [{ updatedAt: { lt: cursor.updatedAt } }, { updatedAt: cursor.updatedAt, id: { lt: cursor.id } }] } : {})
    };
    const readWindow = async () => {
      let rows: (ListRow & MetadataPolicyRow)[];
      try { rows = await this.db.aiTask.findMany({ where, select: observePolicy ? { ...taskSelect, ...metadataPolicySelect } : taskSelect,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: input.limit + 1 }); }
      catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
      if (!Array.isArray(rows) || rows.length > input.limit + 1 || rows.some(row => !row || !taskId.safeParse(row.id).success
        || !taskId.safeParse(row.sceneCode).success || !taskId.safeParse(row.sceneVersion).success
        || !Number.isSafeInteger(row.revision) || row.revision < 1 || typeof row.status !== 'string' || !statusSchema.safeParse(row.status.toLowerCase()).success
        || !validDate(row.createdAt) || !validDate(row.updatedAt) || (row.cancelRequestedAt != null && !validDate(row.cancelRequestedAt)))
        || new Set(rows.map(row => row.id)).size !== rows.length) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      const items = rows.map(row => ({ taskId: row.id, status: statusSchema.parse(row.status.toLowerCase()), revision: row.revision,
        sceneCode: row.sceneCode, sceneVersion: row.sceneVersion, createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(), cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null }));
      return { items, policies: observePolicy ? rows.map(checkedMetadataPolicy) : null };
    };
    const observed = await readWindow();
    if (this.authority.authorizeMetadata) for (const row of observed.items) await authorizeMetadata(row.taskId);
    await assertCurrentList();
    // A continuation needs a readable lookahead, and both the page and that
    // boundary must survive the authorization round without changing revision.
    if (this.authority.authorizeMetadata) for (const row of observed.items) await authorizeMetadata(row.taskId);
    const currentAnchor = anchorId ? await requireAnchor(anchorId) : undefined;
    const delivery = this.authority.authorizeMetadata ? await readWindow() : observed;
    await assertCurrentList();
    if (delivery !== observed && requestFingerprint([delivery, currentAnchor ?? null]) !== requestFingerprint([observed, initialAnchor ?? null]))
      throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    const items = delivery.items.slice(0, input.limit), boundary = items.at(-1);
    const nextCursor = delivery.items.length > input.limit && boundary ? encodeCursor(boundary.updatedAt, boundary.taskId, binding) : null;
    const { policies } = delivery;
    if (!policies) return { items, nextCursor };
    const checkedAt = this.clock(), deadlines = policies.map(policy => Date.parse(policy.expiresAt));
    if (!validDate(checkedAt) || deadlines.some(deadline => deadline <= checkedAt.getTime())
      || currentAnchor && Date.parse(currentAnchor.expiresAt) <= checkedAt.getTime()) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    // This is an upper bound for display, never a grant to use the cursor or to read again.
    return { items, nextCursor, readValidity: { checkedAt: checkedAt.toISOString(),
      items: items.map(({ taskId }, index) => ({ taskId, metadataUntil: policies[index].expiresAt })),
      ...(nextCursor ? { nextCursorUntil: new Date(Math.min(deadlines[input.limit - 1], deadlines[input.limit])).toISOString() } : {}) } };
  }
}
