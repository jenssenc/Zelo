/** Tenant-bound management state and immutable operation receipts in SystemParameterSet.
 * The caller supplies its original guarded transaction. No business execution,
 * budget, provider credentials or session tokens are stored here. */
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { validateAiDelegationMandateDraft, type AiDelegationMandateDraft } from '@rental-os/platform-contracts/ai-delegation-mandate';
import type { DelegationMandateStore, DelegationOperationRecord } from './delegation-mandate.service';
import { type Database, coordinates, id, json, locked, revision } from './prisma-delegation-rows';

const digest = z.string().regex(/^[a-f0-9]{64}$/u);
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
    async findOwnedIn(tx, actor, { scope, coreId, after, limit, preset, statuses }) {
      if ('$transaction' in tx || actor.tenantId !== tenant || scope.tenantId !== tenant
        || !Number.isInteger(limit) || limit < 1 || limit > 21) throw Error('AI_DELEGATION_INVALID_SCOPE');
      // The hash coordinate is immutable for the life of the original. Never
      // scan operation payloads or return another member's candidates.
      const anchor = after ? key(tenant, 'head', after).id : '';
      const rows = await tx.systemParameterSet.findMany({
        where: { tenantId: tenant, status: 'EFFECTIVE', module: { startsWith: 'ai-delegation-head:' },
          id: { gt: anchor }, AND: [
            { content: { path: ['schema'], equals: 'delegation-head-1' } },
            { content: { path: ['mandate', 'principal', 'userId'], equals: actor.subjectId } },
            { content: { path: ['mandate', 'principal', 'audience'], equals: actor.audience } },
            { content: { path: ['mandate', 'presetRef', 'coreId'], equals: coreId } },
            { OR: statuses.map(status => ({ content: { path: ['mandate', 'status'], equals: status } })) },
            { content: { path: ['mandate', 'scope'], equals: json(scope) } },
            ...(preset ? [{ content: { path: ['mandate', 'presetRef'], equals: json(preset) } }] : [])
          ] },
        take: limit, orderBy: { id: 'asc' }, select: { id: true, module: true, content: true, versionNo: true }
      });
      return rows.map(row => {
        const { mandate } = head.parse(row.content), coord = key(tenant, 'head', mandate.mandateId);
        if (coord.id !== row.id || coord.module !== row.module || row.versionNo !== mandate.revision
          || mandate.tenantId !== tenant || mandate.principal.userId !== actor.subjectId
          || mandate.principal.audience !== actor.audience) throw Error('AI_DELEGATION_HEAD_MISMATCH');
        return mandate.mandateId;
      });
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
