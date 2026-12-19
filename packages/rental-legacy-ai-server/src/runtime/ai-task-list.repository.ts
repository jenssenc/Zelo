import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { AI_TASK_DRAFT_VERSION, AI_TASK_STATUSES_DRAFT } from '@rental-os/platform-contracts/ai-task';
import type { AiExecutionContext } from '@rental-os/platform-contracts/ai-gateway';
import { AI_TASK_SEARCH_SCENE_LIMIT, type AiTaskMetadataPageDraft } from '@rental-os/platform-contracts';
import { hasEffectivePermission } from '@rental-os/platform-server/permission-match';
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
type ListBoundary = { updatedAt: Date; id: string };
const metadataScanWindows = 4, metadataDeliveryPasses = 3;
const originalMetadataWindowMs = 30_000;

type MetadataObservationOptions = {
  /** Server binding only: authorizeMetadata uses this same database's original read_metadata policy. */
  observePersistedMetadataPolicy?: true;
};

export interface AiTaskListAuthority extends MetadataObservationOptions {
  /** Resolve a fresh server identity for the list action; caller scope is not authority. */
  resolveList(input: { status?: string; sceneCode?: string }): Promise<AiExecutionContext>;
  /** The original per-task metadata action policy and object ACL. */
  authorizeMetadata?(taskId: string): Promise<AiExecutionContext>;
  /** A registered scene whose original object owns history even after its
   * execution policies expire. This reader replaces the policy for that scene
   * only and must still authorize each row and continuation anchor. */
  originalMetadata?: {
    scene: Readonly<{ code: string; version: string }>;
    authorizeMetadata(taskId: string): Promise<AiExecutionContext>;
  };
}

/** Only the original object ACL may report that an exact row is invisible to
 * a revalidated subject. Ordinary authorization errors cannot skip a row. */
export class AiTaskMetadataRowExcluded extends AiTaskRepositoryError {
  constructor(readonly taskId: string, readonly context: AiExecutionContext) { super('AI_ACCESS_DENIED'); }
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
  return { scopeId: row.scopeId, revision: policy.revision, expiresAt: policy.expiresAt.toISOString(),
    requiredPermissions: (policy.requiredPermissions as string[]).slice().sort() };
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
    const original = observePolicy ? this.authority.originalMetadata : undefined;
    const originalScene = original && { sceneCode: original.scene.code, sceneVersion: original.scene.version };
    const usesOriginal = (row: Partial<Pick<ListRow, 'sceneCode' | 'sceneVersion'>>) => !!originalScene
      && row.sceneCode === originalScene.sceneCode && row.sceneVersion === originalScene.sceneVersion;
    const input = parsed.data, filterHash = requestFingerprint(filters(input));
    let cursor: (ListBoundary & { binding?: string }) | undefined;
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
        const code = error instanceof Error && 'code' in error ? error.code : undefined;
        if (code === 'AI_STORAGE_UNAVAILABLE' || code === 'AI_RESOURCE_UNAVAILABLE') throw new AiTaskRepositoryError(code);
        if (!observePolicy || code === 'AI_ACCESS_DENIED' || code === 'AI_SCOPE_CHANGED' || code === 'FORBIDDEN')
          throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
        throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      }
    };
    const context = await resolveList(), readStarted = this.clock();
    const access = aiTaskAccessFromContext(context, 'list-placeholder', readStarted);
    const identity = contextKey(context);
    if (input.initiatorId !== undefined && input.initiatorId !== access.actorId) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    const { id: _ignored, ...ownerScopeWhere } = access.where;
    const binding = requestFingerprint(['owner-task-list', access.bindingKey, filterHash, ...(originalScene ? [originalScene] : [])]);
    if (cursor?.binding !== undefined && cursor.binding !== binding)
      throw new AiTaskRepositoryError('AI_INVALID_INPUT');
    const authorizeMetadata = async (id: string, originalRow = false) => {
      const authority = originalRow ? original : this.authority;
      if (!authority?.authorizeMetadata) return !originalRow;
      let permitted: AiExecutionContext, excluded = false;
      try { permitted = structuredClone(await authority.authorizeMetadata(id)); }
      catch (error) {
        if (!observePolicy || !(error instanceof AiTaskMetadataRowExcluded) || error.taskId !== id) throw error;
        permitted = structuredClone(error.context);
        excluded = true;
      }
      if (aiTaskAccessFromContext(permitted, id, this.clock()).bindingKey !== access.bindingKey
        || observePolicy && contextKey(permitted) !== identity) throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
      return !excluded;
    };
    const assertCurrentList = async () => {
      const latest = await resolveList();
      if (aiTaskAccessFromContext(latest, 'list-placeholder', this.clock()).bindingKey !== access.bindingKey || contextKey(latest) !== identity)
        throw new AiTaskRepositoryError('AI_ACCESS_DENIED');
    };
    const policyAllows = (policy: ReturnType<typeof checkedMetadataPolicy>) => {
      const now = this.clock();
      if (!validDate(now)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      return Date.parse(policy.expiresAt) > now.getTime() && (!('access' in context)
        || policy.requiredPermissions.every(permission => hasEffectivePermission(context.access.permissions, permission)));
    };
    // This is a presentation window from a fresh observation, not a new grant.
    // The original reader is called for both passes and on every next request.
    const originalUntil = original && new Date(readStarted.getTime() + originalMetadataWindowMs).toISOString();
    const metadataBasis = (row: MetadataPolicyRow & Partial<Pick<ListRow, 'sceneCode' | 'sceneVersion'>>) => {
      if (!usesOriginal(row)) return { kind: 'policy' as const, ...checkedMetadataPolicy(row) };
      if (!row.scopeId || !originalUntil) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      return { kind: 'original' as const, scopeId: row.scopeId, expiresAt: originalUntil };
    };
    type Basis = ReturnType<typeof metadataBasis>;
    const readExactCandidate = async (id: string) => {
      let rows: (MetadataPolicyRow & Partial<Pick<ListRow, 'sceneCode' | 'sceneVersion'>>)[];
      try { rows = await this.db.aiTask.findMany({ where: { ...ownerScopeWhere, contractVersion: AI_TASK_DRAFT_VERSION, id },
        select: observePolicy ? { id: true, sceneCode: true, sceneVersion: true, ...metadataPolicySelect } : { id: true }, take: 2 }); }
      catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
      if (!Array.isArray(rows) || rows.length > 1 || rows.some(row => !row || row.id !== id))
        throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      return rows.length ? { policy: observePolicy ? metadataBasis(rows[0]) : undefined } : null;
    };
    const canDeliverRow = async (id: string, policy?: Basis) => {
      if (policy?.kind === 'policy' && !policyAllows(policy)) return false;
      try { return await authorizeMetadata(id, policy?.kind === 'original'); }
      catch (error) {
        const code = error instanceof Error && 'code' in error ? error.code : undefined;
        if (policy?.kind !== 'policy' || code !== 'AI_ACCESS_DENIED' && code !== 'AI_RESOURCE_UNAVAILABLE') throw error;
        // The original policy can expire or be cleared during reauthorization.
        // Treat an action error as a row withdrawal only with fresh evidence.
        const current = await readExactCandidate(id);
        await assertCurrentList();
        if (!current || current.policy?.kind === 'policy' && !policyAllows(current.policy)) return false;
        throw error;
      }
    };
    // Older cursors have no member or scope binding. Production readers also
    // reauthorize current anchors so a withdrawn Task cannot carry a page on.
    // An anchor that only changed status remains valid under the same filters.
    const anchorId = cursor && (cursor.binding === undefined || this.authority.authorizeMetadata) ? cursor.id : undefined;
    const requireAnchor = async (id: string) => {
      const anchor = await readExactCandidate(id);
      if (!anchor || !await canDeliverRow(id, anchor.policy)) {
        await assertCurrentList();
        throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
      }
      return anchor.policy;
    };
    const initialAnchor = anchorId ? await requireAnchor(anchorId) : undefined;
    const baseWhere: Prisma.AiTaskWhereInput = {
      ...ownerScopeWhere, contractVersion: AI_TASK_DRAFT_VERSION,
      ...(input.status ? { status: input.status.toUpperCase() as Prisma.AiTaskWhereInput['status'] } : {}),
      ...(input.statuses ? { status: { in: input.statuses.map(value => value.toUpperCase()) as import('@prisma/client').AiTaskStatus[] } } : {}),
      ...(input.taskIds ? { id: { in: input.taskIds } } : {}),
      ...(input.sceneCode ? { sceneCode: input.sceneCode } : {}),
      ...(input.query ? { AND: [{ OR: [{ id: { contains: input.query } }, { sceneCode: { contains: input.query } },
        ...(input.searchSceneCodes ? [{ sceneCode: { in: input.searchSceneCodes } }] : [])] }] } : {}),
      ...(input.createdFrom || input.createdBefore ? { createdAt: {
        ...(input.createdFrom ? { gte: new Date(input.createdFrom) } : {}),
        ...(input.createdBefore ? { lt: new Date(input.createdBefore) } : {}) } } : {})
    };
    const readWindow = async (boundary: ListBoundary | undefined, take: number, checkedAt: Date, exactIds?: string[]) => {
      const unexpired: Prisma.AiTaskWhereInput = { actionPolicies: { none: { operation: 'read_metadata', expiresAt: { lte: checkedAt } } } };
      const where: Prisma.AiTaskWhereInput = {
        // A registered original history reader remains authoritative for its
        // exact scene; the execution-era row cannot suppress that history.
        ...(originalScene ? { AND: [baseWhere, { OR: [unexpired, originalScene] }] }
          : { ...baseWhere, ...(observePolicy ? unexpired : {}) }),
        ...(exactIds ? { id: { in: exactIds } } : {}),
        ...(boundary ? { OR: [{ updatedAt: { lt: boundary.updatedAt } }, { updatedAt: boundary.updatedAt, id: { lt: boundary.id } }] } : {}) };
      let rows: (ListRow & MetadataPolicyRow)[];
      try { rows = await this.db.aiTask.findMany({ where, select: observePolicy ? { ...taskSelect, ...metadataPolicySelect } : taskSelect,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take }); }
      catch { throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE'); }
      if (!Array.isArray(rows) || rows.length > take || rows.some(row => !row || !taskId.safeParse(row.id).success
        || !taskId.safeParse(row.sceneCode).success || !taskId.safeParse(row.sceneVersion).success
        || !Number.isSafeInteger(row.revision) || row.revision < 1 || typeof row.status !== 'string' || !statusSchema.safeParse(row.status.toLowerCase()).success
        || !validDate(row.createdAt) || !validDate(row.updatedAt) || (row.cancelRequestedAt != null && !validDate(row.cancelRequestedAt)))
        || new Set(rows.map(row => row.id)).size !== rows.length) throw new AiTaskRepositoryError('AI_STORAGE_UNAVAILABLE');
      const items = rows.map(row => ({ taskId: row.id, status: statusSchema.parse(row.status.toLowerCase()), revision: row.revision,
        sceneCode: row.sceneCode, sceneVersion: row.sceneVersion, createdAt: row.createdAt.toISOString(),
        updatedAt: row.updatedAt.toISOString(), cancelRequestedAt: row.cancelRequestedAt?.toISOString() ?? null }));
      return { rows, items };
    };
    if (observePolicy) {
      const authorizedWindow = async () => {
        const checkedAt = this.clock();
        if (!validDate(checkedAt)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
        const readable: { item: AiTaskMetadataPage['items'][number]; policy: Basis }[] = [];
        const seen = new Set(cursor ? [cursor.id] : []);
        let boundary: ListBoundary | undefined = cursor;
        for (let scan = 0; scan < metadataScanWindows; scan++) {
          const take = scan ? Math.max(input.limit + 1, 12) : input.limit + 1;
          const { rows, items } = await readWindow(boundary, take, checkedAt);
          for (const [index, row] of rows.entries()) {
            if (seen.has(row.id)) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
            seen.add(row.id);
            const policy = metadataBasis(row);
            if (!await canDeliverRow(row.id, policy)) continue;
            readable.push({ item: items[index], policy });
            if (readable.length > input.limit) return readable;
          }
          if (rows.length < take) return readable;
          const last = rows.at(-1)!;
          boundary = { id: last.id, updatedAt: last.updatedAt };
        }
        // A private scan boundary cannot be published as an authorized cursor.
        throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
      };
      let previous = await authorizedWindow();
      await assertCurrentList();
      for (let pass = 1; pass < metadataDeliveryPasses; pass++) {
        const delivery = await authorizedWindow();
        const currentAnchor = anchorId ? await requireAnchor(anchorId) : undefined;
        const matches = requestFingerprint(previous) === requestFingerprint(delivery);
        const confirmed = delivery.length && matches
          ? await readWindow(cursor, delivery.length, this.clock(), delivery.map(row => row.item.taskId)) : undefined;
        await assertCurrentList();
        const checkedAt = this.clock();
        if (!validDate(checkedAt)) throw new AiTaskRepositoryError('AI_RESOURCE_UNAVAILABLE');
        if (requestFingerprint(currentAnchor ?? null) !== requestFingerprint(initialAnchor ?? null)
          || currentAnchor && Date.parse(currentAnchor.expiresAt) <= checkedAt.getTime()) throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
        // A confirmed removal can refill the page without withholding its
        // neighbors. Publish only a settled window checked twice, including
        // the lookahead; newly exposed rows need their own second check.
        if (!matches || confirmed && requestFingerprint(confirmed.items.map((item, index) =>
          ({ item, policy: metadataBasis(confirmed.rows[index]) }))) !== requestFingerprint(delivery)
          || delivery.some(({ policy }) => Date.parse(policy.expiresAt) <= checkedAt.getTime())) {
          previous = delivery;
          continue;
        }
        const page = delivery.slice(0, input.limit), boundary = page.at(-1), lookahead = delivery[input.limit];
        const nextCursor = boundary && lookahead ? encodeCursor(boundary.item.updatedAt, boundary.item.taskId, binding) : null;
        return { items: page.map(row => row.item), nextCursor, readValidity: { checkedAt: checkedAt.toISOString(),
          items: page.map(({ item, policy }) => ({ taskId: item.taskId, metadataUntil: policy.expiresAt })),
          ...(boundary && lookahead ? { nextCursorUntil: new Date(Math.min(Date.parse(boundary.policy.expiresAt),
            Date.parse(lookahead.policy.expiresAt))).toISOString() } : {}) } };
      }
      throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    }
    const { items: observed } = await readWindow(cursor, input.limit + 1, readStarted);
    if (this.authority.authorizeMetadata) for (const row of observed) await authorizeMetadata(row.taskId);
    await assertCurrentList();
    // A continuation needs a readable lookahead, and both the page and that
    // boundary must survive the authorization round without changing revision.
    if (this.authority.authorizeMetadata) for (const row of observed) await authorizeMetadata(row.taskId);
    if (anchorId) await requireAnchor(anchorId);
    const delivery = this.authority.authorizeMetadata ? (await readWindow(cursor, input.limit + 1, readStarted)).items : observed;
    await assertCurrentList();
    if (delivery !== observed && requestFingerprint(delivery) !== requestFingerprint(observed))
      throw new AiTaskRepositoryError('AI_REVISION_CONFLICT');
    const items = delivery.slice(0, input.limit), boundary = items.at(-1);
    const nextCursor = delivery.length > input.limit && boundary ? encodeCursor(boundary.updatedAt, boundary.taskId, binding) : null;
    return { items, nextCursor };
  }
}
