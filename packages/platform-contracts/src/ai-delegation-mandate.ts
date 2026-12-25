/** Long-lived DelegationMandate & EventWakeupBridge contracts (AGW-07.1 / 07.2 / §12.5).
 * Separates persistent server-side delegation records from short-lived browser sessions
 * (never stores access/refresh tokens) and keeps money, token, and call quotas distinct.
 * Does not modify static deterministic `@rental-os/core-contracts/automation`. */
import {
  leafClosed as obj,
  leafEnum as choice,
  leafId as id,
  leafList as list,
  leafRef as ref,
  leafTime as time,
  type AiLeafSchemaDraft
} from './ai-leaf-schema';
import { isValidCrossCoreObjectRefDraft, type AiCrossCoreObjectRefDraft } from './ai-candidate-link';

export const AI_DELEGATION_MANDATE_VERSION = 'ai-delegation-mandate-1' as const;
export const AI_DELEGATION_MANDATE_LIMITS = Object.freeze({
  maxCapabilities: 64,
  maxTriggers: 32,
  maxCausalityDepth: 32,
  maxCoalescedEvents: 64,
  maxTitleLength: 160,
  maxPurposeLength: 500,
  maxReasonLength: 300,
  maxCoalesceWindowMs: 86_400_000
} as const);

export type AiDelegationMandateStatus = 'active' | 'paused' | 'revoked' | 'expired';
export type AiDelegationEffectLevel = 'read' | 'simulate' | 'draft' | 'commit';
export type AiDelegationBudgetPeriod = 'hourly' | 'daily' | 'weekly' | 'monthly';

export type AiDelegationScopeDraft =
  | { kind: 'tenant'; tenantId: string }
  | { kind: 'container'; tenantId: string; coreId: string; containerType: string; containerId: string };

/** Server-side principal reference only. Short-lived session tokens must NEVER be stored here. */
export interface AiDelegationPrincipalRefDraft {
  userId: string;
  audience: 'operator' | 'staff';
  rolePolicyDigest: string;
  grantAuditRef: string;
}

export interface AiDelegationCapabilityAllowDraft {
  id: string;
  version: string;
}

export interface AiDelegationPresetRefDraft {
  coreId: string;
  presetId: string;
  templateVersion: string;
  templateDigest: string;
}

export type AiDelegationTriggerRuleDraft =
  | { kind: 'domain_event'; coreId: string; eventType: string; eventVersion: number }
  | { kind: 'schedule'; scheduleId: string };

/** Separate non-interchangeable resource bounds: calls, tokens, and money are never mixed. */
export interface AiDelegationQuotaSliceDraft {
  maxCalls: number;
  maxInputTokens: number;
  maxOutputTokens: number;
  /** Optional monetary ceiling in smallest currency unit (e.g. cents); omitted != 0. */
  maxMoneyMinorUnits?: number;
  currencyCode?: string;
}

export interface AiDelegationBudgetPolicyDraft {
  periodWindow: AiDelegationBudgetPeriod;
  perWakeup: AiDelegationQuotaSliceDraft;
  period: AiDelegationQuotaSliceDraft;
}

export interface AiDelegationConcurrencyPolicyDraft {
  /** Caps actively executing runs (`running`/`claiming`). Waiting human/external runs do NOT occupy slots. */
  maxActiveRuns: number;
  /** Upper bound on total open/waiting tasks under this mandate to prevent unbounded backlog. */
  maxTotalPendingTasks: number;
  coalesceWindowMs: number;
  maxCoalescedEventsPerBatch: number;
}

export interface AiDelegationMandateDraft {
  contractVersion: typeof AI_DELEGATION_MANDATE_VERSION;
  mandateId: string;
  tenantId: string;
  scope: AiDelegationScopeDraft;
  /** Fixed business target, reauthorized on every wakeup. Historical unbound mandates grant no object access. */
  target?: AiCrossCoreObjectRefDraft;
  revision: number;
  title: string;
  purpose: string;
  principal: AiDelegationPrincipalRefDraft;
  presetRef: AiDelegationPresetRefDraft;
  /** Highest effect level allowed without extra prompt; mandatory_proposal actions still stop for human approval. */
  autonomyBoundary: AiDelegationEffectLevel;
  allowedCapabilities: readonly AiDelegationCapabilityAllowDraft[];
  triggerAllowlist: readonly AiDelegationTriggerRuleDraft[];
  budget: AiDelegationBudgetPolicyDraft;
  concurrency: AiDelegationConcurrencyPolicyDraft;
  validFrom: string;
  expiresAt: string;
  status: AiDelegationMandateStatus;
  pauseReason: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateAiDelegationMandateCommandDraft {
  contractVersion: typeof AI_DELEGATION_MANDATE_VERSION;
  operationId: string;
  mandateId: string;
  scope: AiDelegationScopeDraft;
  target?: AiCrossCoreObjectRefDraft;
  title: string;
  purpose: string;
  principal: AiDelegationPrincipalRefDraft;
  presetRef: AiDelegationPresetRefDraft;
  autonomyBoundary: AiDelegationEffectLevel;
  allowedCapabilities: readonly AiDelegationCapabilityAllowDraft[];
  triggerAllowlist: readonly AiDelegationTriggerRuleDraft[];
  budget: AiDelegationBudgetPolicyDraft;
  concurrency: AiDelegationConcurrencyPolicyDraft;
  validFrom: string;
  expiresAt: string;
}

export interface TransitionAiDelegationMandateCommandDraft {
  contractVersion: typeof AI_DELEGATION_MANDATE_VERSION;
  operationId: string;
  mandateId: string;
  expectedRevision: number;
  action: 'pause' | 'resume' | 'revoke';
  reason: string;
}

export interface AiWakeupCausalityEntryDraft {
  origin: 'mandate_commit' | 'human_action' | 'external_event' | 'schedule';
  mandateId?: string;
  taskId?: string;
  runId?: string;
  eventId?: string;
}

export interface AiWakeupTriggerEnvelopeDraft {
  contractVersion: typeof AI_DELEGATION_MANDATE_VERSION;
  tenantId: string;
  eventKey: string;
  trigger: AiDelegationTriggerRuleDraft;
  occurredAt: string;
  sourceRef?: AiCrossCoreObjectRefDraft;
  causalityChain: readonly AiWakeupCausalityEntryDraft[];
  summary?: string;
}

export type AiWakeupDispatchOutcomeDraft =
  | {
      disposition: 'dispatched';
      mandateId: string;
      wakeupId: string;
      dispatchKey: string;
      taskId: string;
      runId: string;
      coalescedEventKeys: readonly string[];
    }
  | {
      disposition: 'coalesced';
      mandateId: string;
      batchId: string;
      eventKey: string;
      coalescedCount: number;
    }
  | {
      disposition: 'duplicate_ignored';
      mandateId: string;
      eventKey: string;
      existingWakeupId: string;
      existingDispatchKey: string;
    }
  | {
      disposition: 'reconcile_required';
      mandateId: string;
      eventKey: string;
      existingWakeupId: string;
      existingDispatchKey: string;
      retryable: false;
      nextAction: 'reconcile';
    }
  | {
      disposition: 'blocked_self_trigger';
      mandateId: string;
      eventKey: string;
      loopMandateId: string;
    }
  | {
      disposition:
        | 'rejected_unmatched_trigger'
        | 'rejected_mandate_inactive'
        | 'rejected_mandate_expired'
        | 'rejected_principal_unauthorized'
        | 'rejected_budget_exhausted'
        | 'rejected_budget_unavailable'
        | 'rejected_slot_busy'
        | 'rejected_pending_limit'
        | 'unavailable';
      mandateId: string;
      eventKey: string;
      reason: string;
    };

const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u;
const CORE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const CURRENCY_PATTERN = /^[A-Z]{3}$/u;
const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/u;

function isSafeText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\u0000-\u001f\u007f]/u.test(value);
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isPositiveSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function isIsoTime(value: unknown): value is string {
  return typeof value === 'string' && ISO_TIME_PATTERN.test(value) && !Number.isNaN(Date.parse(value));
}

export function isValidQuotaSliceDraft(value: unknown): value is AiDelegationQuotaSliceDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  const allowed = new Set(['maxCalls', 'maxInputTokens', 'maxOutputTokens', 'maxMoneyMinorUnits', 'currencyCode']);
  if (Object.keys(r).some(key => !allowed.has(key))) return false;
  if (!isPositiveSafeInt(r.maxCalls) || !isNonNegativeSafeInt(r.maxInputTokens) || !isNonNegativeSafeInt(r.maxOutputTokens)) return false;
  const hasMoney = r.maxMoneyMinorUnits !== undefined;
  const hasCurrency = r.currencyCode !== undefined;
  if (hasMoney !== hasCurrency) return false;
  if (hasMoney && (!isNonNegativeSafeInt(r.maxMoneyMinorUnits) || typeof r.currencyCode !== 'string' || !CURRENCY_PATTERN.test(r.currencyCode))) {
    return false;
  }
  return true;
}

export function isValidTriggerRuleDraft(value: unknown): value is AiDelegationTriggerRuleDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  if (r.kind === 'domain_event') {
    return Object.keys(r).length === 4
      && typeof r.coreId === 'string' && CORE_ID_PATTERN.test(r.coreId)
      && typeof r.eventType === 'string' && ID_PATTERN.test(r.eventType)
      && isPositiveSafeInt(r.eventVersion);
  }
  if (r.kind === 'schedule') {
    return Object.keys(r).length === 2
      && typeof r.scheduleId === 'string' && ID_PATTERN.test(r.scheduleId);
  }
  return false;
}

export function isValidDelegationScopeDraft(value: unknown, expectedTenantId?: string): value is AiDelegationScopeDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  if (typeof r.tenantId !== 'string' || !ID_PATTERN.test(r.tenantId)) return false;
  if (expectedTenantId && r.tenantId !== expectedTenantId) return false;
  if (r.kind === 'tenant') return Object.keys(r).length === 2;
  if (r.kind === 'container') {
    return Object.keys(r).length === 5
      && typeof r.coreId === 'string' && CORE_ID_PATTERN.test(r.coreId)
      && typeof r.containerType === 'string' && ID_PATTERN.test(r.containerType)
      && typeof r.containerId === 'string' && ID_PATTERN.test(r.containerId);
  }
  return false;
}

export function validateAiDelegationMandateDraft(value: unknown): value is AiDelegationMandateDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  const required = new Set([
    'contractVersion', 'mandateId', 'tenantId', 'scope', 'revision', 'title', 'purpose',
    'principal', 'presetRef', 'autonomyBoundary', 'allowedCapabilities', 'triggerAllowlist',
    'budget', 'concurrency', 'validFrom', 'expiresAt', 'status', 'pauseReason', 'revokedAt',
    'createdAt', 'updatedAt'
  ]);
  if (Object.hasOwn(r, 'target')) {
    if (!isValidCrossCoreObjectRefDraft(r.target) || r.target.tenantId !== r.tenantId) return false;
    required.add('target');
  }
  if (Object.keys(r).length !== required.size || Object.keys(r).some(k => !required.has(k))) return false;
  if (r.contractVersion !== AI_DELEGATION_MANDATE_VERSION) return false;
  if (typeof r.mandateId !== 'string' || !ID_PATTERN.test(r.mandateId)) return false;
  if (typeof r.tenantId !== 'string' || !ID_PATTERN.test(r.tenantId)) return false;
  if (!isValidDelegationScopeDraft(r.scope, r.tenantId)) return false;
  if (!isPositiveSafeInt(r.revision)) return false;
  if (!isSafeText(r.title, AI_DELEGATION_MANDATE_LIMITS.maxTitleLength)) return false;
  if (!isSafeText(r.purpose, AI_DELEGATION_MANDATE_LIMITS.maxPurposeLength)) return false;
  const p = r.principal as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || Array.isArray(p) || Object.keys(p).length !== 4
    || typeof p.userId !== 'string' || !ID_PATTERN.test(p.userId)
    || (p.audience !== 'operator' && p.audience !== 'staff')
    || typeof p.rolePolicyDigest !== 'string' || !HASH_PATTERN.test(p.rolePolicyDigest)
    || typeof p.grantAuditRef !== 'string' || !ID_PATTERN.test(p.grantAuditRef)) return false;
  const preset = r.presetRef as Record<string, unknown> | null;
  if (!preset || typeof preset !== 'object' || Array.isArray(preset) || Object.keys(preset).length !== 4
    || typeof preset.coreId !== 'string' || !CORE_ID_PATTERN.test(preset.coreId)
    || typeof preset.presetId !== 'string' || !ID_PATTERN.test(preset.presetId)
    || typeof preset.templateVersion !== 'string' || !ID_PATTERN.test(preset.templateVersion)
    || typeof preset.templateDigest !== 'string' || !HASH_PATTERN.test(preset.templateDigest)) return false;
  if (!['read', 'simulate', 'draft', 'commit'].includes(String(r.autonomyBoundary))) return false;
  if (!Array.isArray(r.allowedCapabilities) || r.allowedCapabilities.length < 1
    || r.allowedCapabilities.length > AI_DELEGATION_MANDATE_LIMITS.maxCapabilities) return false;
  for (const cap of r.allowedCapabilities) {
    if (!cap || typeof cap !== 'object' || Array.isArray(cap) || Object.keys(cap).length !== 2) return false;
    const c = cap as Record<string, unknown>;
    if (typeof c.id !== 'string' || !ID_PATTERN.test(c.id) || typeof c.version !== 'string' || !ID_PATTERN.test(c.version)) return false;
  }
  if (!Array.isArray(r.triggerAllowlist) || r.triggerAllowlist.length < 1
    || r.triggerAllowlist.length > AI_DELEGATION_MANDATE_LIMITS.maxTriggers
    || r.triggerAllowlist.some(t => !isValidTriggerRuleDraft(t))) return false;
  const b = r.budget as Record<string, unknown> | null;
  if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).length !== 3
    || !['hourly', 'daily', 'weekly', 'monthly'].includes(String(b.periodWindow))
    || !isValidQuotaSliceDraft(b.perWakeup) || !isValidQuotaSliceDraft(b.period)) return false;
  const c = r.concurrency as Record<string, unknown> | null;
  if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).length !== 4
    || !isPositiveSafeInt(c.maxActiveRuns) || !isPositiveSafeInt(c.maxTotalPendingTasks)
    || !isNonNegativeSafeInt(c.coalesceWindowMs) || (c.coalesceWindowMs as number) > AI_DELEGATION_MANDATE_LIMITS.maxCoalesceWindowMs
    || !isPositiveSafeInt(c.maxCoalescedEventsPerBatch)
    || (c.maxCoalescedEventsPerBatch as number) > AI_DELEGATION_MANDATE_LIMITS.maxCoalescedEvents) return false;
  if (!isIsoTime(r.validFrom) || !isIsoTime(r.expiresAt) || Date.parse(r.validFrom) >= Date.parse(r.expiresAt)) return false;
  if (!['active', 'paused', 'revoked', 'expired'].includes(String(r.status))) return false;
  if (r.pauseReason !== null && !isSafeText(r.pauseReason, AI_DELEGATION_MANDATE_LIMITS.maxReasonLength)) return false;
  if (r.revokedAt !== null && !isIsoTime(r.revokedAt)) return false;
  if (!isIsoTime(r.createdAt) || !isIsoTime(r.updatedAt)) return false;
  return true;
}

export function validateAiWakeupTriggerEnvelopeDraft(value: unknown): value is AiWakeupTriggerEnvelopeDraft {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const r = value as Record<string, unknown>;
  const allowed = new Set(['contractVersion', 'tenantId', 'eventKey', 'trigger', 'occurredAt', 'sourceRef', 'causalityChain', 'summary']);
  if (Object.keys(r).some(k => !allowed.has(k))) return false;
  if (r.contractVersion !== AI_DELEGATION_MANDATE_VERSION) return false;
  if (typeof r.tenantId !== 'string' || !ID_PATTERN.test(r.tenantId)) return false;
  if (typeof r.eventKey !== 'string' || !ID_PATTERN.test(r.eventKey)) return false;
  if (!isValidTriggerRuleDraft(r.trigger)) return false;
  if (Object.hasOwn(r, 'sourceRef') && (!isValidCrossCoreObjectRefDraft(r.sourceRef)
    || r.sourceRef.tenantId !== r.tenantId || r.trigger.kind === 'domain_event' && r.sourceRef.coreId !== r.trigger.coreId)) return false;
  if (!isIsoTime(r.occurredAt)) return false;
  if (!Array.isArray(r.causalityChain) || r.causalityChain.length > AI_DELEGATION_MANDATE_LIMITS.maxCausalityDepth) return false;
  for (const item of r.causalityChain) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const e = item as Record<string, unknown>;
    const eAllowed = new Set(['origin', 'mandateId', 'taskId', 'runId', 'eventId']);
    if (Object.keys(e).some(k => !eAllowed.has(k))) return false;
    if (!['mandate_commit', 'human_action', 'external_event', 'schedule'].includes(String(e.origin))) return false;
    for (const optKey of ['mandateId', 'taskId', 'runId', 'eventId'] as const) {
      if (e[optKey] !== undefined && (typeof e[optKey] !== 'string' || !ID_PATTERN.test(e[optKey] as string))) return false;
    }
  }
  if (r.summary !== undefined && !isSafeText(r.summary, AI_DELEGATION_MANDATE_LIMITS.maxReasonLength)) return false;
  return true;
}

export function createAiDelegationMandateLeafSchemas(): Record<string, AiLeafSchemaDraft> {
  const coreId = { type: 'string', minLength: 1, maxLength: 64, pattern: '^[a-z][a-z0-9-]{0,63}$' };
  const hash = { type: 'string', minLength: 64, maxLength: 64, pattern: '^[a-f0-9]{64}$' };
  const positiveInt = { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
  const nonNegativeInt = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
  const text = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
  return {
    AiDelegationScopeDraft: {
      oneOf: [
        obj({ kind: choice('tenant'), tenantId: id() }),
        obj({ kind: choice('container'), tenantId: id(), coreId, containerType: id(), containerId: id() })
      ]
    },
    AiDelegationPrincipalRefDraft: obj({
      userId: id(),
      audience: choice('operator', 'staff'),
      rolePolicyDigest: hash,
      grantAuditRef: id()
    }),
    AiDelegationQuotaSliceDraft: obj(
      {
        maxCalls: positiveInt,
        maxInputTokens: nonNegativeInt,
        maxOutputTokens: nonNegativeInt,
        maxMoneyMinorUnits: nonNegativeInt,
        currencyCode: { type: 'string', minLength: 3, maxLength: 3, pattern: '^[A-Z]{3}$' }
      },
      ['maxCalls', 'maxInputTokens', 'maxOutputTokens']
    ),
    AiDelegationTriggerRuleDraft: {
      oneOf: [
        obj({ kind: choice('domain_event'), coreId, eventType: id(), eventVersion: positiveInt }),
        obj({ kind: choice('schedule'), scheduleId: id() })
      ]
    },
    AiDelegationMandateDraft: obj({
      target: obj({ tenantId: id(), coreId, objectType: id(), objectId: id(), revision: id(),
        container: obj({ type: id(), id: id() }) }, ['tenantId', 'coreId', 'objectType', 'objectId']),
      contractVersion: choice(AI_DELEGATION_MANDATE_VERSION),
      mandateId: id(),
      tenantId: id(),
      scope: ref('AiDelegationScopeDraft'),
      revision: positiveInt,
      title: text(AI_DELEGATION_MANDATE_LIMITS.maxTitleLength),
      purpose: text(AI_DELEGATION_MANDATE_LIMITS.maxPurposeLength),
      principal: ref('AiDelegationPrincipalRefDraft'),
      presetRef: obj({ coreId, presetId: id(), templateVersion: id(), templateDigest: hash }),
      autonomyBoundary: choice('read', 'simulate', 'draft', 'commit'),
      allowedCapabilities: list(obj({ id: id(), version: id() }), AI_DELEGATION_MANDATE_LIMITS.maxCapabilities, 1),
      triggerAllowlist: list(ref('AiDelegationTriggerRuleDraft'), AI_DELEGATION_MANDATE_LIMITS.maxTriggers, 1),
      budget: obj({
        periodWindow: choice('hourly', 'daily', 'weekly', 'monthly'),
        perWakeup: ref('AiDelegationQuotaSliceDraft'),
        period: ref('AiDelegationQuotaSliceDraft')
      }),
      concurrency: obj({
        maxActiveRuns: positiveInt,
        maxTotalPendingTasks: positiveInt,
        coalesceWindowMs: { type: 'integer', minimum: 0, maximum: AI_DELEGATION_MANDATE_LIMITS.maxCoalesceWindowMs },
        maxCoalescedEventsPerBatch: { type: 'integer', minimum: 1, maximum: AI_DELEGATION_MANDATE_LIMITS.maxCoalescedEvents }
      }),
      validFrom: time,
      expiresAt: time,
      status: choice('active', 'paused', 'revoked', 'expired'),
      pauseReason: { oneOf: [text(AI_DELEGATION_MANDATE_LIMITS.maxReasonLength), { type: 'null' }] },
      revokedAt: { oneOf: [time, { type: 'null' }] },
      createdAt: time,
      updatedAt: time
    }, ['contractVersion', 'mandateId', 'tenantId', 'scope', 'revision', 'title', 'purpose', 'principal', 'presetRef',
      'autonomyBoundary', 'allowedCapabilities', 'triggerAllowlist', 'budget', 'concurrency', 'validFrom', 'expiresAt',
      'status', 'pauseReason', 'revokedAt', 'createdAt', 'updatedAt'])
  };
}
