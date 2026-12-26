/** Tenant-bound management state and immutable operation receipts in SystemParameterSet.
 * The caller supplies its original guarded transaction. No business execution,
 * budget, provider credentials or session tokens are stored here. */
import type { Prisma } from '@prisma/client';
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { validateAiDelegationMandateDraft, type AiDelegationMandateDraft } from '@rental-os/platform-contracts/ai-delegation-mandate';
import type { DelegationMandateStore, DelegationOperationRecord } from './delegation-mandate.service';
import { matchesDispatch, type EventWakeupBridgeStore } from './event-wakeup-bridge';

type Database = Pick<Prisma.TransactionClient, 'systemParameterSet' | '$queryRaw'>;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const revision = z.number().int().positive().max(2147483647);
const head = z.object({
  schema: z.literal('delegation-head-1'),
  mandate: z.custom<AiDelegationMandateDraft>(validateAiDelegationMandateDraft)
}).strict();
const receipt = z.object({
  schema: z.literal('delegation-operation-1'),
  tenantId: id, operationId: id, mandateId: id, subjectId: id,
  audience: z.enum(['operator', 'staff']), action: z.enum(['create', 'pause', 'resume', 'revoke']),
  requestHash: digest, definitionHash: digest,
  state: z.object({
    revision, status: z.enum(['active', 'paused', 'revoked', 'expired']),
    pauseReason: z.string().nullable(), revokedAt: z.string().nullable(), updatedAt: z.string()
  }).strict(),
  rejection: z.object({
    reason: z.enum(['revision_conflict', 'terminal_mandate_immutable', 'invalid_transition']),
    expectedRevision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER - 1)
  }).strict().optional()
}).strict();

function parts(mandate: AiDelegationMandateDraft) {
  const { revision, status, pauseReason, revokedAt, updatedAt, ...definition } = mandate;
  return { definitionHash: requestFingerprint(definition), state: { revision, status, pauseReason, revokedAt, updatedAt } };
}

function coordinates(tenantId: string, kind: 'head' | 'operation' | 'wakeup', key: string) {
  const hash = requestFingerprint([id.parse(tenantId), kind, id.parse(key)]);
  return { id: 'ai-mandate-' + hash, module: 'ai-delegation-' + kind + ':' + hash, tenantId };
}

function json(value: unknown): Prisma.InputJsonObject {
  return JSON.parse(JSON.stringify(value));
}

type Row = { id: string; tenantId: string; module: string; versionNo: number; status: string; content: unknown };

const wakeup = z.object({
  schema: z.literal('delegation-wakeup-1'), tenantId: id, mandateId: id, eventKey: id,
  occurredAt: z.string().datetime({ offset: true }).optional(),
  wakeupId: id, dispatchKey: id, batchId: id.optional(),
  status: z.enum(['dispatched', 'coalesced', 'unknown', 'blocked_self_trigger'])
}).strict().refine(row => matchesDispatch(row, row.tenantId, row.mandateId, row.eventKey));

/** Validate the original coordinate as well as the event and dispatch pair before
 * presenting a wakeup or counting it against a mandate. */
export function readDelegationWakeupRecord(row: Pick<Row, 'id' | 'module' | 'content' | 'versionNo'>,
  tenantId: string, mandateId: string) {
  const parsed = wakeup.safeParse(row.content);
  if (!parsed.success || parsed.data.tenantId !== tenantId || parsed.data.mandateId !== mandateId || row.versionNo !== 1) return null;
  const { schema: _, ...record } = parsed.data;
  const expected = coordinates(tenantId, 'wakeup', requestFingerprint([mandateId, record.eventKey]));
  return row.id === expected.id && row.module === expected.module ? record : null;
}

async function locked(tx: Database, key: ReturnType<typeof coordinates>) {
  if ('$transaction' in tx) throw Error('AI_DELEGATION_TRANSACTION_REQUIRED');
  // A current read is required even after earlier snapshot reads in the same transaction.
  const rows = await tx.$queryRaw<Row[]>`
    SELECT "id", "tenantId", "module", "versionNo", "status"::text AS "status", "content" FROM "SystemParameterSet"
    WHERE "id" = ${key.id} AND "tenantId" = ${key.tenantId} FOR UPDATE`;
  if (!rows.length) return null;
  const row = rows[0];
  if (rows.length !== 1 || row.id !== key.id || row.tenantId !== key.tenantId
    || row.module !== key.module || row.status !== 'effective') throw Error('AI_DELEGATION_ROW_MISMATCH');
  revision.parse(row.versionNo);
  return row;
}

/** Read only under a previously authorized mandate head. The event key never grants access. */
export async function readDelegationWakeupOn(tx: Database, mandate: Readonly<AiDelegationMandateDraft>, eventKey: string) {
  const { tenantId, mandateId } = mandate;
  const key = coordinates(tenantId, 'wakeup', requestFingerprint([id.parse(mandateId), id.parse(eventKey)]));
  const row = await locked(tx, key);
  if (!row) return null;
  const record = readDelegationWakeupRecord(row, tenantId, mandateId);
  if (!record || record.eventKey !== eventKey) throw Error('AI_WAKEUP_RECEIPT_MISMATCH');
  return record;
}

/** 只在本人已获原收据读权的同一事务中调用。用连续的成功修订还原生效区间，
 * 便于回看暂停前的触发。历史区间不能用作补派授权。 */
export async function readDelegationActivePeriodsOn(tx: Database, mandate: Readonly<AiDelegationMandateDraft>) {
  if ('$transaction' in tx || !validateAiDelegationMandateDraft(mandate)) throw Error('AI_DELEGATION_INVALID_SCOPE');
  const { tenantId, mandateId, principal } = mandate;
  const { definitionHash, state: current } = parts(mandate);
  const limit = 32;
  // 单次创建后没有发生过控制，直接沿用原头。拒绝回执不会推进修订，也不应占用历史窗口。
  const rows = current.revision === 1 ? [] : await tx.$queryRaw<Pick<Row, 'id' | 'module' | 'versionNo' | 'content'>[]>
    `SELECT "id", "module", "versionNo", "content" FROM "SystemParameterSet"
     WHERE "tenantId" = ${tenantId} AND "status" = 'effective' AND "module" LIKE 'ai-delegation-operation:%'
       AND "content"->>'schema' = 'delegation-operation-1' AND "content"->>'mandateId' = ${mandateId}
       AND "content"->'rejection' IS NULL
     ORDER BY "content"#>'{state,revision}' DESC, "id" LIMIT ${limit}`;
  const mismatch = () => Error('AI_DELEGATION_RECEIPT_MISMATCH');
  if (current.revision > 1 && rows.length !== Math.min(current.revision, limit)) throw mismatch();
  const states = rows.map((row, index) => {
    const op = receipt.parse(row.content);
    const coordinate = coordinates(tenantId, 'operation', op.operationId);
    const { state } = op;
    const action = state.revision === 1 ? 'create' : state.status === 'active' ? 'resume'
      : state.status === 'paused' ? 'pause' : 'revoke';
    if (op.tenantId !== tenantId || op.mandateId !== mandateId || op.subjectId !== principal.userId
      || op.audience !== principal.audience || op.definitionHash !== definitionHash || op.rejection || op.action !== action
      || row.id !== coordinate.id || row.module !== coordinate.module || row.versionNo !== 1
      || state.revision !== current.revision - index || !validateAiDelegationMandateDraft({ ...mandate, ...state })
      || state.status === 'expired' || state.revision === 1 && (state.status !== 'active' || state.updatedAt !== mandate.createdAt)
      || index === 0 && requestFingerprint(state) !== requestFingerprint(current)) throw mismatch();
    return state;
  }).reverse();
  if (!states.length) states.push(current);
  const periods: { revision: number; start: number; end: number }[] = [];
  const expires = Date.parse(mandate.expiresAt);
  for (const [index, state] of states.entries()) {
    const next = states[index + 1];
    const changed = Date.parse(state.updatedAt);
    if (changed < Date.parse(mandate.createdAt) || next && (Date.parse(next.updatedAt) < changed
      || state.status === 'revoked' || state.status === next.status)) throw mismatch();
    if (state.status !== 'active') continue;
    const start = Math.max(changed, Date.parse(mandate.validFrom));
    const end = next ? Math.min(expires, Date.parse(next.updatedAt)) : expires;
    if (start < end) periods.push({ revision: state.revision, start, end });
  }
  return { periods, truncated: states[0].revision > 1 };
}

/** The original mandate head serializes even the first event for this mandate.
 * Persist only the idempotency reference. Task, Run, usage, matching candidates,
 * trigger authority and any open coalescing window remain with their owners. */
export function createPrismaDelegationWakeupStore<Tx extends Database>(input: {
  tenantId: string;
  withTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  sources: Omit<EventWakeupBridgeStore<Tx>, 'withTransaction' | 'findWakeupByEventKeyIn' | 'recordWakeupIn'>;
}): EventWakeupBridgeStore<Tx> {
  const tenant = id.parse(input.tenantId), { sources } = input;
  const store = createPrismaDelegationMandateStore<Tx>(input);
  const requireTenant = (tenantId: string) => {
    if (tenant !== tenantId) throw Error('AI_DELEGATION_TENANT_MISMATCH');
  };
  const event = async (tx: Tx, tenantId: string, mandateId: string, eventKey: string) => {
    requireTenant(tenantId);
    const mandate = await store.lockMandateIn(tx, tenant, mandateId);
    if (!mandate) throw Error('AI_DELEGATION_HEAD_MISMATCH');
    return readDelegationWakeupOn(tx, mandate, eventKey);
  };
  return {
    withTransaction: store.withTransaction,
    async listCandidateMandatesIn(tx, request) {
      requireTenant(request.tenantId);
      const candidates = await sources.listCandidateMandatesIn(tx, request);
      // Concurrent events that share several mandates take the same lock order.
      return [...candidates].sort((a, b) => a.mandateId < b.mandateId ? -1 : a.mandateId === b.mandateId ? 0 : 1);
    },
    async findWakeupByEventKeyIn(tx, tenantId, mandateId, eventKey) {
      return event(tx, tenantId, mandateId, eventKey);
    },
    async recordWakeupIn(tx, record) {
      const content = wakeup.parse({ ...record, schema: 'delegation-wakeup-1' });
      const existing = await event(tx, content.tenantId, content.mandateId, content.eventKey);
      if (existing) throw Error('AI_WAKEUP_ALREADY_OBSERVED');
      const key = coordinates(tenant, 'wakeup', requestFingerprint([content.mandateId, content.eventKey]));
      await tx.systemParameterSet.create({ data: { ...key, versionNo: 1, status: 'EFFECTIVE', content: json(content) } });
    },
    verifyTriggerIn(tx, mandate, envelope) {
      requireTenant(mandate.tenantId);
      requireTenant(envelope.tenantId);
      return sources.verifyTriggerIn(tx, mandate, envelope);
    },
    readSlotOccupancyIn(tx, tenantId, mandateId) {
      requireTenant(tenantId);
      return sources.readSlotOccupancyIn(tx, tenantId, mandateId);
    },
    findOpenCoalesceBatchIn(tx, tenantId, mandateId, now) {
      requireTenant(tenantId);
      return sources.findOpenCoalesceBatchIn(tx, tenantId, mandateId, now);
    },
    appendToCoalesceBatchIn(tx, batch) {
      requireTenant(batch.tenantId);
      return sources.appendToCoalesceBatchIn(tx, batch);
    }
  };
}

export function createPrismaDelegationMandateStore<Tx extends Database>(input: {
  tenantId: string;
  withTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
}): DelegationMandateStore<Tx> {
  const tenant = id.parse(input.tenantId);
  const key = (tenantId: string, kind: 'head' | 'operation', value: string) => {
    if (tenantId !== tenant) throw Error('AI_DELEGATION_TENANT_MISMATCH');
    return coordinates(tenant, kind, value);
  };

  async function lockMandateIn(tx: Tx, tenantId: string, mandateId: string) {
    const row = await locked(tx, key(tenantId, 'head', mandateId));
    if (!row) return null;
    const { mandate } = head.parse(row.content);
    if (mandate.tenantId !== tenant || mandate.mandateId !== mandateId || mandate.revision !== row.versionNo)
      throw Error('AI_DELEGATION_HEAD_MISMATCH');
    return mandate;
  }

  return {
    async findOwnedIn(tx, actor, { scope, coreId, after, limit, preset, statuses, effectiveAt }) {
      if ('$transaction' in tx || actor.tenantId !== tenant || scope.tenantId !== tenant
        || !Number.isInteger(limit) || limit < 1 || limit > 21) throw Error('AI_DELEGATION_INVALID_SCOPE');
      // The hash coordinate is immutable for the life of the original. Never
      // scan operation payloads or return another member's candidates.
      const anchor = after ? key(tenant, 'head', after).id : '';
      const lifecycle: Prisma.SystemParameterSetWhereInput = { OR: statuses.map(status => ({
        content: { path: ['mandate', 'status'], equals: status }
      })) };
      // Filter by the same instant as listOwnedMandates, before taking the page. PostgreSQL
      // compares actual instants, including older mandates with a non-UTC offset.
      if (effectiveAt && statuses.length < 4) {
        const ended = statuses.includes('expired');
        const rows = await tx.$queryRaw<{ id: string; module: string; content: unknown; versionNo: number }[]>
          `SELECT "id", "module", "content", "versionNo" FROM "SystemParameterSet"
          WHERE "tenantId" = ${tenant} AND "status" = 'effective' AND "id" > ${anchor}
            AND "module" LIKE 'ai-delegation-head:%' AND "content"->>'schema' = 'delegation-head-1'
            AND "content"#>>'{mandate,principal,userId}' = ${actor.subjectId}
            AND "content"#>>'{mandate,principal,audience}' = ${actor.audience}
            AND "content"#>>'{mandate,presetRef,coreId}' = ${coreId}
            AND "content"#>'{mandate,scope}' = ${JSON.stringify(scope)}::jsonb
            AND (${!preset} OR "content"#>'{mandate,presetRef}' = ${JSON.stringify(preset ?? null)}::jsonb)
            AND CASE WHEN ${ended} THEN "content"#>>'{mandate,status}' IN ('expired','revoked')
                  OR ("content"#>>'{mandate,expiresAt}')::timestamptz <= ${effectiveAt}::timestamptz
                ELSE "content"#>>'{mandate,status}' = ${statuses[0]}
                  AND ("content"#>>'{mandate,expiresAt}')::timestamptz > ${effectiveAt}::timestamptz END
          ORDER BY "id" LIMIT ${limit}`;
        return rows.map(verify);
      }
      const rows = await tx.systemParameterSet.findMany({
        where: { tenantId: tenant, status: 'EFFECTIVE', module: { startsWith: 'ai-delegation-head:' },
          id: { gt: anchor }, AND: [
            { content: { path: ['schema'], equals: 'delegation-head-1' } },
            { content: { path: ['mandate', 'principal', 'userId'], equals: actor.subjectId } },
            { content: { path: ['mandate', 'principal', 'audience'], equals: actor.audience } },
            { content: { path: ['mandate', 'presetRef', 'coreId'], equals: coreId } },
            lifecycle,
            { content: { path: ['mandate', 'scope'], equals: json(scope) } },
            ...(preset ? [{ content: { path: ['mandate', 'presetRef'], equals: json(preset) } }] : [])
          ] },
        take: limit, orderBy: { id: 'asc' }, select: { id: true, module: true, content: true, versionNo: true }
      });
      return rows.map(verify);
      function verify(row: { id: string; module: string; content: unknown; versionNo: number }) {
        const { mandate } = head.parse(row.content), coord = key(tenant, 'head', mandate.mandateId);
        if (coord.id !== row.id || coord.module !== row.module || row.versionNo !== mandate.revision
          || mandate.tenantId !== tenant || mandate.principal.userId !== actor.subjectId
          || mandate.principal.audience !== actor.audience) throw Error('AI_DELEGATION_HEAD_MISMATCH');
        return mandate.mandateId;
      }
    },
    withTransaction: work => input.withTransaction(async tx => {
      if ('$transaction' in tx || !tx.systemParameterSet || typeof tx.$queryRaw !== 'function')
        throw Error('AI_DELEGATION_TRANSACTION_REQUIRED');
      return work(tx);
    }),
    lockMandateIn,
    async insertMandateIn(tx, mandate) {
      const position = key(mandate.tenantId, 'head', mandate.mandateId);
      if (mandate.revision !== 1 || '$transaction' in tx) throw Error('AI_DELEGATION_INVALID_CREATE');
      const content = head.parse({ schema: 'delegation-head-1', mandate });
      await tx.systemParameterSet.create({ data: { ...position, versionNo: 1, status: 'EFFECTIVE', content: json(content) } });
    },
    async updateMandateIn(tx, mandate, expectedRevision) {
      const position = key(mandate.tenantId, 'head', mandate.mandateId);
      const current = await lockMandateIn(tx, tenant, mandate.mandateId);
      if (!current || current.revision !== expectedRevision || mandate.revision !== expectedRevision + 1) return false;
      if (parts(current).definitionHash !== parts(mandate).definitionHash) throw Error('AI_DELEGATION_DEFINITION_CHANGED');
      const content = head.parse({ schema: 'delegation-head-1', mandate });
      const updated = await tx.systemParameterSet.updateMany({
        where: { ...position, versionNo: expectedRevision, status: 'EFFECTIVE' },
        data: { versionNo: revision.parse(mandate.revision), content: json(content) }
      });
      return updated.count === 1;
    },
    async saveOperationIn(tx, record) {
      const { mandate, ...metadata } = record;
      const position = key(record.tenantId, 'operation', record.operationId);
      const current = await lockMandateIn(tx, tenant, mandate.mandateId);
      if (!current || requestFingerprint(current) !== requestFingerprint(mandate)) throw Error('AI_DELEGATION_RECEIPT_MISMATCH');
      const content = receipt.parse({ schema: 'delegation-operation-1', ...metadata, mandateId: mandate.mandateId, ...parts(mandate) });
      // A concurrent duplicate must roll back the entire mutation, not just the receipt.
      await tx.systemParameterSet.create({ data: { ...position, versionNo: 1, status: 'EFFECTIVE', content: json(content) } });
    },
    async findOperationIn(tx, tenantId, operationId): Promise<DelegationOperationRecord | null> {
      const row = await locked(tx, key(tenantId, 'operation', operationId));
      if (!row) return null;
      const { schema, mandateId, definitionHash, state, ...metadata } = receipt.parse(row.content);
      if (row.versionNo !== 1 || metadata.tenantId !== tenant || metadata.operationId !== operationId)
        throw Error('AI_DELEGATION_RECEIPT_MISMATCH');
      const current = await lockMandateIn(tx, tenant, mandateId);
      if (!current || definitionHash !== parts(current).definitionHash || current.revision < state.revision
        || (current.revision === state.revision && requestFingerprint(state) !== requestFingerprint(parts(current).state)))
        throw Error('AI_DELEGATION_RECEIPT_MISMATCH');
      // Restore the exact original control state without duplicating the policy and scope per operation.
      const mandate = { ...current, ...state };
      if (!validateAiDelegationMandateDraft(mandate)) throw Error('AI_DELEGATION_INVALID_RECEIPT');
      return { ...metadata, mandate };
    }
  };
}
