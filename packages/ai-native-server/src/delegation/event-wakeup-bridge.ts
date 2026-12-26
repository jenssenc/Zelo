/** Independent EventWakeupBridge (AGW-07.2 / §12.5).
 * Bridges reliable business events and schedules to persistent DelegationMandates
 * WITHOUT touching deterministic `@rental-os/core-contracts/automation`.
 * Enforces: trigger != authority, causalityChain self-trigger loop blocking,
 * (tenantId, mandateId, eventKey) idempotent dedupe with unknown-reconcile lock,
 * bounded coalescing window, and non-blocking slots for human/external waits. */
import { createHash } from 'node:crypto';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';
import { isValidCrossCoreObjectRefDraft } from '@rental-os/platform-contracts/ai-candidate-link';
import {
  AI_DELEGATION_MANDATE_LIMITS,
  validateAiDelegationMandateDraft,
  validateAiWakeupTriggerEnvelopeDraft,
  type AiDelegationMandateDraft,
  type AiDelegationQuotaSliceDraft,
  type AiDelegationTriggerRuleDraft,
  type AiWakeupCausalityEntryDraft,
  type AiWakeupDispatchOutcomeDraft,
  type AiWakeupTriggerEnvelopeDraft
} from '@rental-os/platform-contracts/ai-delegation-mandate';
import type { DelegationManagementActor, DelegationMandateService } from './delegation-mandate.service';

export interface WakeupDedupeRecord {
  tenantId: string;
  mandateId: string;
  eventKey: string;
  /** Older records only have their storage timestamp. */
  occurredAt?: string;
  wakeupId: string;
  dispatchKey: string;
  status: 'dispatched' | 'coalesced' | 'unknown' | 'blocked_self_trigger';
  batchId?: string;
}

export interface PendingCoalesceBatch {
  batchId: string;
  mandateId: string;
  windowEndsAt: string;
  eventKeys: readonly string[];
}

export interface MandateSlotOccupancy {
  /** Strictly actively executing runs (`running` / `claiming`). */
  activeRunningCount: number;
  /** Suspended tasks (`waiting_approval` / `waiting_clarification` / `waiting_external`); NEVER occupy active run slots. */
  waitingHumanOrExternalCount: number;
}

export interface EventWakeupBridgeStore<Tx> {
  withTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  listCandidateMandatesIn(tx: Tx, input: {
    tenantId: string;
    trigger: Readonly<AiDelegationTriggerRuleDraft>;
  }): Promise<readonly AiDelegationMandateDraft[]>;
  /** Serialize this exact key through commit, including the first (absent) read. */
  findWakeupByEventKeyIn(tx: Tx, tenantId: string, mandateId: string, eventKey: string): Promise<WakeupDedupeRecord | null>;
  /** Check the original event or schedule, current business scope, revision and causal references. */
  verifyTriggerIn(tx: Tx, mandate: Readonly<AiDelegationMandateDraft>,
    envelope: Readonly<AiWakeupTriggerEnvelopeDraft>): Promise<'current' | 'unmatched' | 'unavailable'>;
  recordWakeupIn(tx: Tx, record: WakeupDedupeRecord): Promise<void>;
  findOpenCoalesceBatchIn(tx: Tx, tenantId: string, mandateId: string, now: string): Promise<PendingCoalesceBatch | null>;
  appendToCoalesceBatchIn(tx: Tx, input: {
    tenantId: string;
    mandateId: string;
    batchId: string;
    eventKey: string;
  }): Promise<{ coalescedCount: number }>;
  readSlotOccupancyIn(tx: Tx, tenantId: string, mandateId: string): Promise<MandateSlotOccupancy>;
}

export interface EventWakeupRunDispatcher<Tx> {
  /** Observe the original dispatch and its currently readable Task/Run. The
   * management scope cannot substitute for Task/Run read authority. */
  readOriginalRunIn?(tx: Tx, input: {
    actor: Readonly<DelegationManagementActor>; record: Readonly<WakeupDedupeRecord>;
  }): Promise<null | {
    tenantId: string; mandateId: string; eventKey: string; wakeupId: string;
    dispatchKey: string; taskId: string; runId: string;
  }>;
  /** Join the caller's transaction to enqueue a Run. Never invoke a provider
   * or perform an external effect before the original dedupe marker commits. */
  dispatchWakeupRunIn(tx: Tx, input: {
    mandate: Readonly<AiDelegationMandateDraft>;
    /** Bind these limits to the round. Gateway and task reservations still apply. */
    wakeupLimit: Readonly<AiDelegationQuotaSliceDraft>;
    wakeupId: string;
    dispatchKey: string;
    eventKeys: readonly string[];
    envelope: Readonly<AiWakeupTriggerEnvelopeDraft>;
    nextCausalityChain: readonly AiWakeupCausalityEntryDraft[];
  }): Promise<
    | { status: 'dispatched'; taskId: string; runId: string }
    | { status: 'unknown' }
  >;
}

export interface EventWakeupBridgePorts<Tx> {
  store: EventWakeupBridgeStore<Tx>;
  mandates: DelegationMandateService<Tx>;
  dispatcher: EventWakeupRunDispatcher<Tx>;
  clock(): string;
}

function triggerMatchesRule(trigger: AiDelegationTriggerRuleDraft, rule: AiDelegationTriggerRuleDraft): boolean {
  if (trigger.kind !== rule.kind) return false;
  if (trigger.kind === 'schedule' && rule.kind === 'schedule') {
    return trigger.scheduleId === rule.scheduleId;
  }
  if (trigger.kind === 'domain_event' && rule.kind === 'domain_event') {
    return trigger.coreId === rule.coreId && trigger.eventType === rule.eventType && trigger.eventVersion === rule.eventVersion;
  }
  return false;
}

function deterministicKey(prefix: string, parts: readonly string[]): string {
  return `${prefix}_${createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32)}`;
}
const validId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u.test(id);

export function matchesDispatch(record: WakeupDedupeRecord, tenantId: string, mandateId: string, eventKey: string) {
  if (record.tenantId !== tenantId || record.mandateId !== mandateId || record.eventKey !== eventKey
    || !['dispatched', 'coalesced', 'unknown', 'blocked_self_trigger'].includes(record.status)
    || (record.status === 'coalesced' || record.status === 'unknown' && record.batchId !== undefined
      ? !validId(record.batchId) || record.batchId === eventKey : record.batchId !== undefined)) return false;
  return record.wakeupId === deterministicKey('wkp', [tenantId, mandateId, eventKey])
    && record.dispatchKey === deterministicKey('dsp', [tenantId, mandateId, record.batchId ?? eventKey]);
}

/** Evaluates incoming reliable events / schedules against matching DelegationMandates. */
export function createAiEventWakeupBridge<Tx>(ports: EventWakeupBridgePorts<Tx>) {
  if (!ports || typeof ports.store?.verifyTriggerIn !== 'function' || typeof ports.mandates?.authorizeMandateDispatchIn !== 'function'
    || typeof ports.dispatcher?.dispatchWakeupRunIn !== 'function' || typeof ports.clock !== 'function') {
    throw new TypeError('Missing required EventWakeupBridge ports');
  }

  // A single read can cover multiple confirmed root events from the same window. Check
  // every key before consuming the last available call, then commit the whole batch.
  async function handleTrigger(rawEnvelope: unknown, related: readonly AiWakeupTriggerEnvelopeDraft[] = []): Promise<readonly AiWakeupDispatchOutcomeDraft[]> {
    if (!validateAiWakeupTriggerEnvelopeDraft(rawEnvelope)) {
      throw new Error('AI_INVALID_WAKEUP_TRIGGER_ENVELOPE');
    }
    const envelope: AiWakeupTriggerEnvelopeDraft = structuredClone(rawEnvelope);
    if (!Array.isArray(related) || related.length >= AI_DELEGATION_MANDATE_LIMITS.maxCoalescedEvents)
      throw new Error('AI_INVALID_WAKEUP_TRIGGER_ENVELOPE');
    const batch = structuredClone(related);

    return ports.store.withTransaction(async tx => {
      const candidates = await ports.store.listCandidateMandatesIn(tx, {
        tenantId: envelope.tenantId,
        trigger: envelope.trigger
      });

      const outcomes: AiWakeupDispatchOutcomeDraft[] = [];
      if (batch.length && candidates.length !== 1) throw new Error('AI_WAKEUP_BATCH_MISMATCH');
      const visited = new Set<string>();
      for (const candidate of candidates) {
        if (!validateAiDelegationMandateDraft(candidate) || candidate.tenantId !== envelope.tenantId
          || visited.has(candidate.mandateId)) throw new Error('AI_WAKEUP_SOURCE_MISMATCH');
        visited.add(candidate.mandateId);
        if (!candidate.triggerAllowlist.some(rule => triggerMatchesRule(envelope.trigger, rule))) {
          outcomes.push({
            disposition: 'rejected_unmatched_trigger',
            mandateId: candidate.mandateId,
            eventKey: envelope.eventKey,
            reason: 'Trigger is not declared in mandate allowlist'
          });
          continue;
        }

        // 1. Dedupe & unknown-reconcile guard BEFORE anything else.
        const existing = await ports.store.findWakeupByEventKeyIn(tx, envelope.tenantId, candidate.mandateId, envelope.eventKey);
        if (existing) {
          if (!matchesDispatch(existing, envelope.tenantId, candidate.mandateId, envelope.eventKey))
            throw new Error('AI_WAKEUP_RECEIPT_MISMATCH');
          if (existing.status === 'unknown') {
            outcomes.push({
              disposition: 'reconcile_required',
              mandateId: candidate.mandateId,
              eventKey: envelope.eventKey,
              existingWakeupId: existing.wakeupId,
              existingDispatchKey: existing.dispatchKey,
              retryable: false,
              nextAction: 'reconcile'
            });
          } else if (existing.status === 'blocked_self_trigger') {
            outcomes.push({
              disposition: 'blocked_self_trigger',
              mandateId: candidate.mandateId,
              eventKey: envelope.eventKey,
              loopMandateId: candidate.mandateId
            });
          } else {
            outcomes.push({
              disposition: 'duplicate_ignored',
              mandateId: candidate.mandateId,
              eventKey: envelope.eventKey,
              existingWakeupId: existing.wakeupId,
              existingDispatchKey: existing.dispatchKey
            });
          }
          continue;
        }

        // A truncated chain could lose the root mandate and allow an indirect loop.
        if (envelope.causalityChain.length >= AI_DELEGATION_MANDATE_LIMITS.maxCausalityDepth
          || envelope.causalityChain.some(entry => entry.origin === 'mandate_commit' && !entry.mandateId)) {
          outcomes.push({ disposition: 'unavailable', mandateId: candidate.mandateId, eventKey: envelope.eventKey,
            reason: 'Cannot extend the original causality chain safely' });
          continue;
        }
        // Verify before recording even a blocked trigger. An untrusted event cannot consume its key.
        const verified = await ports.store.verifyTriggerIn(tx, candidate, envelope);
        if (verified !== 'current') {
          outcomes.push({ disposition: verified === 'unmatched' ? 'rejected_unmatched_trigger' : 'unavailable',
            mandateId: candidate.mandateId, eventKey: envelope.eventKey, reason: 'Original trigger not confirmed' });
          continue;
        }
        // 2. Causality chain self-trigger loop blocker.
        const loopEntry = envelope.causalityChain.find(entry => entry.mandateId === candidate.mandateId);
        if (loopEntry) {
          const wakeupId = deterministicKey('wkp', [envelope.tenantId, candidate.mandateId, envelope.eventKey]);
          const dispatchKey = deterministicKey('dsp', [envelope.tenantId, candidate.mandateId, envelope.eventKey]);
          await ports.store.recordWakeupIn(tx, {
            tenantId: envelope.tenantId,
            mandateId: candidate.mandateId,
            eventKey: envelope.eventKey,
            occurredAt: envelope.occurredAt,
            wakeupId,
            dispatchKey,
            status: 'blocked_self_trigger'
          });
          outcomes.push({
            disposition: 'blocked_self_trigger',
            mandateId: candidate.mandateId,
            eventKey: envelope.eventKey,
            loopMandateId: candidate.mandateId
          });
          continue;
        }

        // 3. Live authority, validity window, and non-mixed budget verification.
        const auth = await ports.mandates.authorizeMandateDispatchIn(tx, {
          tenantId: envelope.tenantId,
          mandateId: candidate.mandateId
        });
        if (!auth.allowed) {
          const disposition =
            auth.reason === 'mandate_expired' || auth.reason === 'mandate_not_yet_valid'
              ? 'rejected_mandate_expired'
              : auth.reason === 'mandate_paused' || auth.reason === 'mandate_revoked' || auth.reason === 'mandate_not_found' || auth.reason === 'mandate_invalid'
                ? 'rejected_mandate_inactive'
                : auth.reason === 'budget_calls_exhausted' || auth.reason === 'budget_tokens_exhausted' || auth.reason === 'budget_money_exhausted'
                  ? 'rejected_budget_exhausted'
                  : auth.reason === 'budget_unavailable'
                    ? 'rejected_budget_unavailable'
                    : auth.reason === 'authority_unavailable'
                      ? 'unavailable'
                      : 'rejected_principal_unauthorized';
          outcomes.push({
            disposition,
            mandateId: candidate.mandateId,
            eventKey: envelope.eventKey,
            reason: auth.reason
          });
          continue;
        }
        const liveMandate = auth.mandate;
        if (!liveMandate.triggerAllowlist.some(rule => triggerMatchesRule(envelope.trigger, rule))
          || liveMandate.revision !== candidate.revision
          || await ports.store.verifyTriggerIn(tx, liveMandate, envelope) !== 'current') {
          outcomes.push({ disposition: 'unavailable', mandateId: candidate.mandateId,
            eventKey: envelope.eventKey, reason: 'Mandate or original trigger changed during authorization' });
          continue;
        }

        // 4. Coalescing window check: fold burst events into open batch without dropping references.
        if (batch.length) {
          const { coalesceWindowMs, maxCoalescedEventsPerBatch } = liveMandate.concurrency;
          const start = Date.parse(envelope.occurredAt);
          const seen = new Set([envelope.eventKey]);
          if (liveMandate.autonomyBoundary !== 'read' || envelope.trigger.kind !== 'domain_event'
            || !isValidCrossCoreObjectRefDraft(envelope.sourceRef) || envelope.sourceRef.coreId !== envelope.trigger.coreId
            || envelope.causalityChain.length !== 1 || envelope.causalityChain[0].origin !== 'external_event'
            || envelope.causalityChain[0].mandateId || envelope.causalityChain[0].eventId !== envelope.eventKey
            || batch.length >= maxCoalescedEventsPerBatch || !coalesceWindowMs) throw new Error('AI_WAKEUP_BATCH_MISMATCH');
          for (const item of batch) {
            if (!validateAiWakeupTriggerEnvelopeDraft(item) || item.tenantId !== envelope.tenantId
              || !triggerMatchesRule(item.trigger, envelope.trigger) || seen.has(item.eventKey)
              || Date.parse(item.occurredAt) < start || Date.parse(item.occurredAt) >= start + coalesceWindowMs
              || !isValidCrossCoreObjectRefDraft(item.sourceRef) || item.sourceRef.tenantId !== item.tenantId
              || item.sourceRef.coreId !== envelope.trigger.coreId
              || item.causalityChain.length !== 1 || item.causalityChain[0].origin !== 'external_event'
              || item.causalityChain[0].mandateId || item.causalityChain[0].eventId !== item.eventKey
              || await ports.store.findWakeupByEventKeyIn(tx, item.tenantId, liveMandate.mandateId, item.eventKey)
              || await ports.store.verifyTriggerIn(tx, liveMandate, item) !== 'current') throw new Error('AI_WAKEUP_BATCH_MISMATCH');
            seen.add(item.eventKey);
          }
        } else if (liveMandate.concurrency.coalesceWindowMs > 0) {
          const openBatch = await ports.store.findOpenCoalesceBatchIn(tx, envelope.tenantId, liveMandate.mandateId, ports.clock());
          if (openBatch && (openBatch.mandateId !== liveMandate.mandateId || !validId(openBatch.batchId)
            || openBatch.eventKeys.includes(envelope.eventKey) || !openBatch.eventKeys.every(validId)
            || openBatch.eventKeys.length !== new Set(openBatch.eventKeys).size
            || openBatch.eventKeys.length > liveMandate.concurrency.maxCoalescedEventsPerBatch
            || !(Date.parse(openBatch.windowEndsAt) > Date.parse(ports.clock())))) {
            outcomes.push({ disposition: 'unavailable', mandateId: liveMandate.mandateId,
              eventKey: envelope.eventKey, reason: 'Cannot confirm open coalescing window' });
            continue;
          }
          if (openBatch && openBatch.eventKeys.length < liveMandate.concurrency.maxCoalescedEventsPerBatch) {
            const expectedCount = openBatch.eventKeys.length + 1;
            const appended = await ports.store.appendToCoalesceBatchIn(tx, {
              tenantId: envelope.tenantId,
              mandateId: liveMandate.mandateId,
              batchId: openBatch.batchId,
              eventKey: envelope.eventKey
            });
            if (appended.coalescedCount !== expectedCount) throw Error('AI_WAKEUP_BATCH_MISMATCH');
            const wakeupId = deterministicKey('wkp', [envelope.tenantId, liveMandate.mandateId, envelope.eventKey]);
            const dispatchKey = deterministicKey('dsp', [envelope.tenantId, liveMandate.mandateId, openBatch.batchId]);
            await ports.store.recordWakeupIn(tx, {
              tenantId: envelope.tenantId,
              mandateId: liveMandate.mandateId,
              eventKey: envelope.eventKey,
              occurredAt: envelope.occurredAt,
              wakeupId,
              dispatchKey,
              status: 'coalesced',
              batchId: openBatch.batchId
            });
            outcomes.push({
              disposition: 'coalesced',
              mandateId: liveMandate.mandateId,
              batchId: openBatch.batchId,
              eventKey: envelope.eventKey,
              coalescedCount: appended.coalescedCount
            });
            continue;
          }
        }

        // 5. Slot occupancy check: waiting_approval / waiting_external NEVER occupy active running slots.
        const occupancy = await ports.store.readSlotOccupancyIn(tx, envelope.tenantId, liveMandate.mandateId);
        if (![occupancy.activeRunningCount, occupancy.waitingHumanOrExternalCount].every(n => Number.isSafeInteger(n) && n >= 0)
          || !(Date.parse(ports.clock()) < Date.parse(liveMandate.expiresAt))) {
          outcomes.push({ disposition: 'unavailable', mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey, reason: 'Slot occupancy or remaining mandate lifetime unavailable' });
          continue;
        }
        const totalOpen = occupancy.activeRunningCount + occupancy.waitingHumanOrExternalCount;
        if (occupancy.activeRunningCount >= liveMandate.concurrency.maxActiveRuns) {
          outcomes.push({
            disposition: 'rejected_slot_busy',
            mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey,
            reason: `Active run slots full (${occupancy.activeRunningCount}/${liveMandate.concurrency.maxActiveRuns})`
          });
          continue;
        }
        if (totalOpen >= liveMandate.concurrency.maxTotalPendingTasks) {
          outcomes.push({
            disposition: 'rejected_pending_limit',
            mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey,
            reason: `Pending task limit reached (${totalOpen}/${liveMandate.concurrency.maxTotalPendingTasks})`
          });
          continue;
        }

        // 6. Deterministic dispatch with propagated causalityChain for downstream writes.
        const wakeupId = deterministicKey('wkp', [envelope.tenantId, liveMandate.mandateId, envelope.eventKey]);
        const dispatchKey = deterministicKey('dsp', [envelope.tenantId, liveMandate.mandateId, envelope.eventKey]);
        const nextCausalityChain: AiWakeupCausalityEntryDraft[] = [
          ...envelope.causalityChain,
          { origin: 'mandate_commit', mandateId: liveMandate.mandateId, eventId: envelope.eventKey }
        ];

        // Slot reads may await a concurrent change. Recheck the original
        // source and live grants after those reads, before creating a Run.
        const gate = await ports.mandates.authorizeMandateDispatchIn(tx, {
          tenantId: envelope.tenantId, mandateId: liveMandate.mandateId
        });
        if (!gate.allowed || requestFingerprint(gate.mandate) !== requestFingerprint(liveMandate)
          || await ports.store.verifyTriggerIn(tx, gate.mandate, envelope) !== 'current'
          || !(Date.parse(ports.clock()) < Date.parse(gate.mandate.expiresAt))) {
          outcomes.push({ disposition: 'unavailable', mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey, reason: 'Unable to confirm dispatch authority' });
          continue;
        }
        for (const event of batch) {
          if (await ports.store.verifyTriggerIn(tx, gate.mandate, event) !== 'current') throw new Error('AI_WAKEUP_BATCH_MISMATCH');
        }
        const dispatchAt = Date.parse(ports.clock());
        // 最后一次复核同批事件也可能跨期。保留原键，下次按新周期重读余额。
        if (gate.budgetPeriod && !(dispatchAt >= Date.parse(gate.budgetPeriod.start) && dispatchAt < Date.parse(gate.budgetPeriod.end))) {
          outcomes.push({ disposition: 'rejected_budget_unavailable', mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey, reason: 'Budget period changed before dispatch' });
          continue;
        }
        if (!(dispatchAt >= Date.parse(gate.mandate.validFrom) && dispatchAt < Date.parse(gate.mandate.expiresAt))) {
          outcomes.push({ disposition: 'unavailable', mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey, reason: 'Mandate outside dispatch window' });
          continue;
        }
        const eventKeys = [envelope.eventKey, ...batch.map(item => item.eventKey)];
        const dispatched = await ports.dispatcher.dispatchWakeupRunIn(tx, {
          mandate: gate.mandate,
          wakeupLimit: gate.wakeupLimit,
          wakeupId,
          dispatchKey,
          eventKeys: [...eventKeys],
          envelope,
          nextCausalityChain
        });

        if (dispatched?.status !== 'dispatched' || !validId(dispatched.taskId) || !validId(dispatched.runId)) {
          for (const { eventKey, occurredAt } of [envelope, ...batch]) {
            await ports.store.recordWakeupIn(tx, {
              tenantId: envelope.tenantId, mandateId: liveMandate.mandateId, eventKey, occurredAt, dispatchKey,
              wakeupId: deterministicKey('wkp', [envelope.tenantId, liveMandate.mandateId, eventKey]),
              ...(eventKey !== envelope.eventKey ? { batchId: envelope.eventKey } : {}), status: 'unknown'
            });
          }
          outcomes.push({
            disposition: 'reconcile_required',
            mandateId: liveMandate.mandateId,
            eventKey: envelope.eventKey,
            existingWakeupId: wakeupId,
            existingDispatchKey: dispatchKey,
            retryable: false,
            nextAction: 'reconcile'
          });
          continue;
        }

        await ports.store.recordWakeupIn(tx, {
          tenantId: envelope.tenantId,
          mandateId: liveMandate.mandateId,
          eventKey: envelope.eventKey,
          occurredAt: envelope.occurredAt,
          wakeupId,
          dispatchKey,
          status: 'dispatched'
        });
        for (const item of batch) {
          await ports.store.recordWakeupIn(tx, {
            tenantId: item.tenantId, mandateId: liveMandate.mandateId, eventKey: item.eventKey, occurredAt: item.occurredAt,
            wakeupId: deterministicKey('wkp', [item.tenantId, liveMandate.mandateId, item.eventKey]),
            dispatchKey, status: 'coalesced', batchId: envelope.eventKey
          });
        }
        outcomes.push({
          disposition: 'dispatched',
          mandateId: liveMandate.mandateId,
          wakeupId,
          dispatchKey,
          taskId: dispatched.taskId,
          runId: dispatched.runId,
          coalescedEventKeys: eventKeys
        });
      }

      return outcomes;
    });
  }

  /** No retry, rescheduling or dispatch. A missing record cannot prove that
   * the earlier transaction failed. Keep the immutable original event key. */
  async function readOriginalWakeup(actor: Readonly<DelegationManagementActor>, mandateId: string, eventKey: string) {
    const owner = structuredClone(actor);
    const unavailable = { status: 'unavailable' } as const;
    const unknown = { status: 'not_observed', retryable: false } as const;
    if (!validId(owner.tenantId) || !validId(owner.subjectId) || !validId(mandateId) || !validId(eventKey)
      || !['operator', 'staff'].includes(owner.audience)) return unavailable;
    return ports.store.withTransaction(async tx => {
      const authorize = async () => {
        const access = await ports.mandates.authorizeMandateReceiptReadIn(tx, { actor: owner, mandateId });
        return access.allowed && access.mandate.principal.userId === owner.subjectId
          && access.mandate.principal.audience === owner.audience;
      };
      if (!await authorize()) return unavailable;
      const record = await ports.store.findWakeupByEventKeyIn(tx, owner.tenantId, mandateId, eventKey);
      if (!record) return unknown;
      if (!matchesDispatch(record, owner.tenantId, mandateId, eventKey)) return unavailable;
      if (record.status === 'blocked_self_trigger' || record.status === 'coalesced') {
        if (!await authorize()) return unavailable;
        return { status: record.status, mandateId, eventKey, wakeupId: record.wakeupId } as const;
      }
      if (typeof ports.dispatcher.readOriginalRunIn !== 'function') return unavailable;
      const proof = await ports.dispatcher.readOriginalRunIn(tx, { actor: structuredClone(owner), record: structuredClone(record) });
      if (!proof) return unknown;
      if (proof.tenantId !== owner.tenantId || proof.mandateId !== mandateId || proof.eventKey !== eventKey
        || proof.wakeupId !== record.wakeupId || proof.dispatchKey !== record.dispatchKey
        || !validId(proof.taskId) || !validId(proof.runId) || !await authorize()) return unavailable;
      return { status: 'dispatched', mandateId, eventKey, wakeupId: record.wakeupId,
        taskId: proof.taskId, runId: proof.runId } as const;
    });
  }

  return Object.freeze({ handleTrigger, readOriginalWakeup });
}
