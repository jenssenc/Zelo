/** 事件去重参加者留在内部，当前宿主不装配事件唤醒。 */
import { z } from 'zod';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import type { EventWakeupBridgeStore } from './event-wakeup-bridge';
import { createPrismaDelegationMandateStore } from './prisma-delegation-mandate.store';
import { type Database, coordinates, id, json, locked } from './prisma-delegation-rows';

const wakeup = z.object({
  schema: z.literal('delegation-wakeup-1'), tenantId: id, mandateId: id, eventKey: id,
  wakeupId: id, dispatchKey: id, batchId: id.optional(),
  status: z.enum(['dispatched', 'coalesced', 'unknown', 'blocked_self_trigger'])
}).strict().refine(row => (row.status === 'coalesced') === !!row.batchId);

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
    const key = coordinates(tenant, 'wakeup', requestFingerprint([id.parse(mandateId), id.parse(eventKey)]));
    if (!await store.lockMandateIn(tx, tenant, mandateId)) throw Error('AI_DELEGATION_HEAD_MISMATCH');
    const row = await locked(tx, key);
    if (!row) return { key, record: null };
    const { schema: _, ...record } = wakeup.parse(row.content);
    if (row.versionNo !== 1 || record.tenantId !== tenant || record.mandateId !== mandateId || record.eventKey !== eventKey)
      throw Error('AI_WAKEUP_RECEIPT_MISMATCH');
    return { key, record };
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
      return (await event(tx, tenantId, mandateId, eventKey)).record;
    },
    async recordWakeupIn(tx, record) {
      const content = wakeup.parse({ ...record, schema: 'delegation-wakeup-1' });
      const { key, record: existing } = await event(tx, content.tenantId, content.mandateId, content.eventKey);
      if (existing) throw Error('AI_WAKEUP_ALREADY_OBSERVED');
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
