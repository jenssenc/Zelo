/** Long-lived DelegationMandate governance & live-authority verification (AGW-07.1).
 * Never treats short-lived browser sessions as permanent tokens; always re-verifies
 * tenant status, mandate status/expiry, live principal membership/permissions, and
 * non-mixed calls/tokens/money quotas before dispatch. Preserves read-only original
 * receipt reconciliation for in-flight/unknown operations even after pause/revoke. */
import { z } from 'zod';
import { isValidCrossCoreObjectRefDraft } from '@rental-os/platform-contracts/ai-candidate-link';
import {
  AI_DELEGATION_MANDATE_LIMITS,
  AI_DELEGATION_MANDATE_VERSION,
  isValidDelegationScopeDraft,
  isValidQuotaSliceDraft,
  isValidTriggerRuleDraft,
  validateAiDelegationMandateDraft,
  type AiDelegationCapabilityAllowDraft,
  type AiDelegationMandateDraft,
  type AiDelegationQuotaSliceDraft,
  type CreateAiDelegationMandateCommandDraft,
  type TransitionAiDelegationMandateCommandDraft
} from '@rental-os/platform-contracts/ai-delegation-mandate';
import { requestFingerprint } from '@rental-os/platform-contracts/request-fingerprint';

const idSchema = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const hashSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const coreIdSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/u);
const isoTimeSchema = z.string().max(40).datetime({ offset: true });

export interface DelegationManagementActor {
  tenantId: string;
  subjectId: string;
  audience: 'operator' | 'staff';
}

export interface DelegationOperationRecord {
  tenantId: string;
  subjectId: string;
  audience: DelegationManagementActor['audience'];
  action: 'create' | TransitionAiDelegationMandateCommandDraft['action'];
  operationId: string;
  requestHash: string;
  /** Only a proven refusal inside the original management transaction. */
  rejection?: {
    expectedRevision: number;
    reason: 'revision_conflict' | 'terminal_mandate_immutable' | 'invalid_transition';
  };
  mandate: AiDelegationMandateDraft;
}

export interface DelegationMandateStore<Tx> {
  withTransaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>;
  /** Original owner candidates, never a grant. Every head is locked and checked
   * again by the management service before leaving this transaction. */
  findOwnedIn?(tx: Tx, actor: Readonly<DelegationManagementActor>, input: {
    scope: AiDelegationMandateDraft['scope']; coreId: string; after?: string; limit: number;
    preset?: AiDelegationMandateDraft['presetRef'];
    statuses: readonly AiDelegationMandateDraft['status'][];
    effectiveAt?: string;
  }): Promise<readonly string[]>;
  findOperationIn(tx: Tx, tenantId: string, operationId: string): Promise<DelegationOperationRecord | null>;
  saveOperationIn(tx: Tx, record: DelegationOperationRecord): Promise<void>;
  lockMandateIn(tx: Tx, tenantId: string, mandateId: string): Promise<AiDelegationMandateDraft | null>;
  insertMandateIn(tx: Tx, mandate: AiDelegationMandateDraft): Promise<void>;
  updateMandateIn(tx: Tx, mandate: AiDelegationMandateDraft, expectedRevision: number): Promise<boolean>;
}

export interface DelegationBudgetUsageSnapshot {
  /** Only the trusted ledger for a read with no model path can attest to zero-token work. */
  readWithoutModel?: true;
  /** Missing fields or `available: false` MUST fail closed, never coerce to zero. */
  available: boolean;
  /** A host may narrow the original period limit in this transaction. Used calls stay on the original ledger. */
  effectivePeriodCalls?: number;
  /** The owning ledger defines calendar boundaries. Never carry a balance past its exclusive end. */
  period?: Readonly<{ start: string; end: string }>;
  periodCallsUsed?: number;
  periodInputTokensUsed?: number;
  periodOutputTokensUsed?: number;
  periodMoneyMinorUnitsUsed?: number;
  currencyCode?: string;
}

export interface DelegationAuthorityPort<Tx> {
  authorizeManagementIn(tx: Tx, input: {
    actor: Readonly<DelegationManagementActor>;
    action: 'create' | 'pause' | 'resume' | 'revoke';
    mandateId: string;
    tenantId: string;
    /** Creation must cover the proposed scope, principal, capabilities, triggers and budget. */
    proposal?: Readonly<CreateAiDelegationMandateCommandDraft>;
  }): Promise<{ allowed: boolean; reason?: string }>;
  verifyLivePrincipalIn(tx: Tx, input: {
    mandate: Readonly<AiDelegationMandateDraft>;
    requiredCapabilities: readonly AiDelegationCapabilityAllowDraft[];
    now: string;
  }): Promise<
    | { allowed: true; tenantActive: true }
    | { allowed: false; reason: 'tenant_inactive' | 'principal_disabled' | 'principal_permission_revoked' | 'policy_tightened' | 'authority_unavailable' }
  >;
  verifyOriginalReceiptReadIn(tx: Tx, input: {
    actor: Readonly<DelegationManagementActor>;
    mandate: Readonly<AiDelegationMandateDraft>;
  }): Promise<{ allowed: boolean; reason?: string }>;
}

export interface DelegationBudgetUsagePort<Tx> {
  readPeriodUsageIn(tx: Tx, input: {
    mandate: Readonly<AiDelegationMandateDraft>;
    now: string;
  }): Promise<DelegationBudgetUsageSnapshot>;
}

export interface DelegationMandateServicePorts<Tx> {
  store: DelegationMandateStore<Tx>;
  authority: DelegationAuthorityPort<Tx>;
  budgetUsage: DelegationBudgetUsagePort<Tx>;
  clock(): string;
}

export type DelegationMutationResult =
  | { status: 'ok'; mandate: AiDelegationMandateDraft; replayed: boolean }
  | {
      status: 'rejected';
      reason:
        | 'invalid_command'
        | 'unauthorized'
        | 'not_found'
        | 'already_exists'
        | 'revision_conflict'
        | 'idempotency_conflict'
        | 'terminal_mandate_immutable'
        | 'invalid_transition';
    };

export type DelegationDispatchAuthorizationResult =
  | { allowed: true; mandate: AiDelegationMandateDraft; remainingPeriodCalls: number;
      budgetPeriod?: Readonly<{ start: string; end: string }>;
      wakeupLimit: Readonly<AiDelegationQuotaSliceDraft> }
  | {
      allowed: false;
      reason:
        | 'mandate_not_found'
        | 'mandate_invalid'
        | 'mandate_paused'
        | 'mandate_revoked'
        | 'mandate_expired'
        | 'mandate_not_yet_valid'
        | 'capability_not_allowed'
        | 'tenant_inactive'
        | 'principal_disabled'
        | 'principal_permission_revoked'
        | 'policy_tightened'
        | 'authority_unavailable'
        | 'budget_unavailable'
        | 'budget_calls_exhausted'
        | 'budget_tokens_exhausted'
        | 'budget_money_exhausted';
    };

export type DelegationReceiptReadAuthorizationResult =
  | { allowed: true; mandate: AiDelegationMandateDraft; dispatchPermitted: false }
  | { allowed: false; reason: 'mandate_not_found' | 'unauthorized' };

const createCommandSchema = z.object({
  contractVersion: z.literal(AI_DELEGATION_MANDATE_VERSION),
  operationId: idSchema,
  mandateId: idSchema,
  scope: z.custom<CreateAiDelegationMandateCommandDraft['scope']>(value => isValidDelegationScopeDraft(value)),
  target: z.custom<NonNullable<CreateAiDelegationMandateCommandDraft['target']>>(value => isValidCrossCoreObjectRefDraft(value)).optional(),
  title: z.string().trim().min(1).max(AI_DELEGATION_MANDATE_LIMITS.maxTitleLength),
  purpose: z.string().trim().min(1).max(AI_DELEGATION_MANDATE_LIMITS.maxPurposeLength),
  principal: z.object({
    userId: idSchema,
    audience: z.enum(['operator', 'staff']),
    rolePolicyDigest: hashSchema,
    grantAuditRef: idSchema
  }).strict(),
  presetRef: z.object({
    coreId: coreIdSchema,
    presetId: idSchema,
    templateVersion: idSchema,
    templateDigest: hashSchema
  }).strict(),
  autonomyBoundary: z.enum(['read', 'simulate', 'draft', 'commit']),
  allowedCapabilities: z.array(z.object({ id: idSchema, version: idSchema }).strict())
    .min(1).max(AI_DELEGATION_MANDATE_LIMITS.maxCapabilities),
  triggerAllowlist: z.array(z.custom<CreateAiDelegationMandateCommandDraft['triggerAllowlist'][number]>(v => isValidTriggerRuleDraft(v)))
    .min(1).max(AI_DELEGATION_MANDATE_LIMITS.maxTriggers),
  budget: z.object({
    periodWindow: z.enum(['hourly', 'daily', 'weekly', 'monthly']),
    perWakeup: z.custom<AiDelegationQuotaSliceDraft>(v => isValidQuotaSliceDraft(v)),
    period: z.custom<AiDelegationQuotaSliceDraft>(v => isValidQuotaSliceDraft(v))
  }).strict(),
  concurrency: z.object({
    maxActiveRuns: z.number().int().min(1).max(100),
    maxTotalPendingTasks: z.number().int().min(1).max(1000),
    coalesceWindowMs: z.number().int().min(0).max(AI_DELEGATION_MANDATE_LIMITS.maxCoalesceWindowMs),
    maxCoalescedEventsPerBatch: z.number().int().min(1).max(AI_DELEGATION_MANDATE_LIMITS.maxCoalescedEvents)
  }).strict(),
  validFrom: isoTimeSchema,
  expiresAt: isoTimeSchema
}).strict();

const transitionCommandSchema = z.object({
  contractVersion: z.literal(AI_DELEGATION_MANDATE_VERSION),
  operationId: idSchema,
  mandateId: idSchema,
  expectedRevision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
  action: z.enum(['pause', 'resume', 'revoke']),
  reason: z.string().trim().min(1).max(AI_DELEGATION_MANDATE_LIMITS.maxReasonLength)
}).strict();

const observedPeriod = z.object({ start: isoTimeSchema, end: isoTimeSchema }).strict();

function observedUsage(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function matchesMandate(value: unknown, tenantId: string, mandateId: string): value is AiDelegationMandateDraft {
  return validateAiDelegationMandateDraft(value) && value.tenantId === tenantId && value.mandateId === mandateId;
}

function originalOperation(record: DelegationOperationRecord, actor: Readonly<DelegationManagementActor>,
  mandateId: string, operationId: string): boolean {
  if (record.tenantId !== actor.tenantId || record.subjectId !== actor.subjectId || record.audience !== actor.audience
    || record.operationId !== operationId || !matchesMandate(record.mandate, actor.tenantId, mandateId)) return false;
  const { status, revision } = record.mandate;
  if (record.rejection) return record.action !== 'create' && Number.isSafeInteger(record.rejection.expectedRevision)
    && record.rejection.expectedRevision > 0
    && ['revision_conflict', 'terminal_mandate_immutable', 'invalid_transition'].includes(record.rejection.reason);
  if (record.action === 'create') return revision === 1 && (status === 'active' || status === 'expired');
  return revision > 1 && ((record.action === 'pause' && status === 'paused') || (record.action === 'resume' && status === 'active')
    || (record.action === 'revoke' && status === 'revoked'));
}

function quotaWithinPeriodBounds(perWakeup: AiDelegationQuotaSliceDraft, period: AiDelegationQuotaSliceDraft): boolean {
  if (perWakeup.maxCalls > period.maxCalls) return false;
  if (perWakeup.maxInputTokens > period.maxInputTokens) return false;
  if (perWakeup.maxOutputTokens > period.maxOutputTokens) return false;
  if (perWakeup.maxMoneyMinorUnits !== undefined) {
    if (period.maxMoneyMinorUnits === undefined || period.currencyCode !== perWakeup.currencyCode) return false;
    if (perWakeup.maxMoneyMinorUnits > period.maxMoneyMinorUnits) return false;
  }
  return true;
}

export function createDelegationMandateService<Tx>(ports: DelegationMandateServicePorts<Tx>) {
  if (!ports || !ports.store || !ports.authority || !ports.budgetUsage || typeof ports.clock !== 'function') {
    throw new TypeError('Missing required delegation mandate ports');
  }

  async function createMandate(actor: Readonly<DelegationManagementActor>, rawCommand: unknown): Promise<DelegationMutationResult> {
    const parsed = createCommandSchema.safeParse(rawCommand);
    if (!parsed.success) return { status: 'rejected', reason: 'invalid_command' };
    const cmd = parsed.data;
    if (cmd.scope.tenantId !== actor.tenantId || cmd.target && cmd.target.tenantId !== actor.tenantId
      || Date.parse(cmd.validFrom) >= Date.parse(cmd.expiresAt)
      || !quotaWithinPeriodBounds(cmd.budget.perWakeup, cmd.budget.period)) {
      return { status: 'rejected', reason: 'invalid_command' };
    }
    const requestHash = requestFingerprint(cmd);

    return ports.store.withTransaction(async tx => {
      const auth = await ports.authority.authorizeManagementIn(tx, {
        actor, action: 'create', mandateId: cmd.mandateId, tenantId: actor.tenantId, proposal: structuredClone(cmd)
      });
      if (!auth.allowed) return { status: 'rejected', reason: 'unauthorized' };

      const existingOp = await ports.store.findOperationIn(tx, actor.tenantId, cmd.operationId);
      if (existingOp) {
        if (!originalOperation(existingOp, actor, cmd.mandateId, cmd.operationId)
          || existingOp.action !== 'create' || existingOp.requestHash !== requestHash) {
          return { status: 'rejected', reason: 'idempotency_conflict' };
        }
        return { status: 'ok', mandate: structuredClone(existingOp.mandate), replayed: true };
      }

      const existingMandate = await ports.store.lockMandateIn(tx, actor.tenantId, cmd.mandateId);
      if (existingMandate) return { status: 'rejected', reason: 'already_exists' };

      const now = ports.clock();
      if (!(Date.parse(now) < Date.parse(cmd.expiresAt))) return { status: 'rejected', reason: 'invalid_command' };
      const mandate: AiDelegationMandateDraft = {
        contractVersion: AI_DELEGATION_MANDATE_VERSION,
        mandateId: cmd.mandateId,
        tenantId: actor.tenantId,
        scope: structuredClone(cmd.scope),
        ...(cmd.target ? { target: structuredClone(cmd.target) } : {}),
        revision: 1,
        title: cmd.title,
        purpose: cmd.purpose,
        principal: structuredClone(cmd.principal),
        presetRef: structuredClone(cmd.presetRef),
        autonomyBoundary: cmd.autonomyBoundary,
        allowedCapabilities: structuredClone(cmd.allowedCapabilities),
        triggerAllowlist: structuredClone(cmd.triggerAllowlist),
        budget: structuredClone(cmd.budget),
        concurrency: structuredClone(cmd.concurrency),
        validFrom: cmd.validFrom,
        expiresAt: cmd.expiresAt,
        status: 'active',
        pauseReason: null,
        revokedAt: null,
        createdAt: now,
        updatedAt: now
      };

      if (!validateAiDelegationMandateDraft(mandate)) return { status: 'rejected', reason: 'invalid_command' };
      const live = await ports.authority.verifyLivePrincipalIn(tx, { mandate, requiredCapabilities: mandate.allowedCapabilities, now });
      if (!live.allowed || !live.tenantActive) return { status: 'rejected', reason: 'unauthorized' };
      if (!(Date.parse(ports.clock()) < Date.parse(mandate.expiresAt))) return { status: 'rejected', reason: 'invalid_command' };
      await ports.store.insertMandateIn(tx, mandate);
      await ports.store.saveOperationIn(tx, { tenantId: actor.tenantId, subjectId: actor.subjectId, audience: actor.audience,
        action: 'create', operationId: cmd.operationId, requestHash, mandate });
      return { status: 'ok', mandate: structuredClone(mandate), replayed: false };
    });
  }

  async function transitionMandate(actor: Readonly<DelegationManagementActor>, rawCommand: unknown): Promise<DelegationMutationResult> {
    const parsed = transitionCommandSchema.safeParse(rawCommand);
    if (!parsed.success) return { status: 'rejected', reason: 'invalid_command' };
    const cmd: TransitionAiDelegationMandateCommandDraft = parsed.data;
    const requestHash = requestFingerprint(cmd);

    return ports.store.withTransaction(async tx => {
      const auth = await ports.authority.authorizeManagementIn(tx, {
        actor, action: cmd.action, mandateId: cmd.mandateId, tenantId: actor.tenantId
      });
      if (!auth.allowed) return { status: 'rejected', reason: 'unauthorized' };

      const existingOp = await ports.store.findOperationIn(tx, actor.tenantId, cmd.operationId);
      if (existingOp) {
        if (!originalOperation(existingOp, actor, cmd.mandateId, cmd.operationId)
          || existingOp.action !== cmd.action || (existingOp.rejection
            ? existingOp.rejection.expectedRevision !== cmd.expectedRevision : existingOp.mandate.revision !== cmd.expectedRevision + 1)
          || existingOp.requestHash !== requestHash) return { status: 'rejected', reason: 'idempotency_conflict' };
        if (existingOp.rejection) return { status: 'rejected', reason: existingOp.rejection.reason };
        return { status: 'ok', mandate: structuredClone(existingOp.mandate), replayed: true };
      }

      const current = await ports.store.lockMandateIn(tx, actor.tenantId, cmd.mandateId);
      if (!matchesMandate(current, actor.tenantId, cmd.mandateId)) return { status: 'rejected', reason: 'not_found' };
      const refuse = async (reason: NonNullable<DelegationOperationRecord['rejection']>['reason']): Promise<DelegationMutationResult> => {
        await ports.store.saveOperationIn(tx, { tenantId: actor.tenantId, subjectId: actor.subjectId, audience: actor.audience,
          action: cmd.action, operationId: cmd.operationId, requestHash, mandate: current,
          rejection: { expectedRevision: cmd.expectedRevision, reason } });
        return { status: 'rejected', reason };
      };
      if (current.revision !== cmd.expectedRevision) return refuse('revision_conflict');

      let now = ports.clock();
      if (current.status === 'revoked' || current.status === 'expired'
        || cmd.action === 'resume' && !(Date.parse(now) < Date.parse(current.expiresAt))) {
        return refuse('terminal_mandate_immutable');
      }

      let nextStatus: AiDelegationMandateDraft['status'] = current.status;
      let nextPauseReason = current.pauseReason;
      let nextRevokedAt = current.revokedAt;

      if (cmd.action === 'pause') {
        if (current.status !== 'active') return refuse('invalid_transition');
        nextStatus = 'paused';
        nextPauseReason = cmd.reason;
      } else if (cmd.action === 'resume') {
        if (current.status !== 'paused') return refuse('invalid_transition');
        const live = await ports.authority.verifyLivePrincipalIn(tx, { mandate: current,
          requiredCapabilities: current.allowedCapabilities, now });
        if (!live.allowed || !live.tenantActive) return { status: 'rejected', reason: 'unauthorized' };
        // 等待复权期间发生的事件仍属于暂停区间。恢复从核准时刻起生效。
        now = ports.clock();
        if (!(Date.parse(now) < Date.parse(current.expiresAt))) return refuse('terminal_mandate_immutable');
        nextStatus = 'active';
        nextPauseReason = null;
      } else {
        nextStatus = 'revoked';
        nextPauseReason = cmd.reason;
        nextRevokedAt = now;
      }

      const updated: AiDelegationMandateDraft = {
        ...structuredClone(current),
        revision: current.revision + 1,
        status: nextStatus,
        pauseReason: nextPauseReason,
        revokedAt: nextRevokedAt,
        updatedAt: now
      };
      if (!validateAiDelegationMandateDraft(updated)) return { status: 'rejected', reason: 'invalid_transition' };
      const casOk = await ports.store.updateMandateIn(tx, updated, cmd.expectedRevision);
      if (!casOk) return { status: 'rejected', reason: 'revision_conflict' };
      await ports.store.saveOperationIn(tx, { tenantId: actor.tenantId, subjectId: actor.subjectId, audience: actor.audience,
        action: cmd.action, operationId: cmd.operationId, requestHash, mandate: updated });
      return { status: 'ok', mandate: structuredClone(updated), replayed: false };
    });
  }

  /** Live dispatch gate executed inside the wakeup/step transaction right before
   * creating a new Run or tool step. Never uses cached permission snapshots. */
  async function authorizeMandateDispatchIn(tx: Tx, input: {
    tenantId: string;
    mandateId: string;
    requiredCapabilities?: readonly AiDelegationCapabilityAllowDraft[];
    now?: string;
  }): Promise<DelegationDispatchAuthorizationResult> {
    const mandate = await ports.store.lockMandateIn(tx, input.tenantId, input.mandateId);
    if (!mandate) return { allowed: false, reason: 'mandate_not_found' };
    if (!matchesMandate(mandate, input.tenantId, input.mandateId)
      || !quotaWithinPeriodBounds(mandate.budget.perWakeup, mandate.budget.period)) {
      return { allowed: false, reason: 'mandate_invalid' };
    }
    if (mandate.status === 'paused') return { allowed: false, reason: 'mandate_paused' };
    if (mandate.status === 'revoked') return { allowed: false, reason: 'mandate_revoked' };
    if (mandate.status === 'expired') return { allowed: false, reason: 'mandate_expired' };

    const now = ports.clock();
    const nowMs = Date.parse(now);
    if (Number.isNaN(nowMs) || nowMs < Date.parse(mandate.validFrom)) return { allowed: false, reason: 'mandate_not_yet_valid' };
    if (nowMs >= Date.parse(mandate.expiresAt)) return { allowed: false, reason: 'mandate_expired' };

    const allowedKeys = new Set(mandate.allowedCapabilities.map(c => `${c.id}@${c.version}`));
    const requested = input.requiredCapabilities && input.requiredCapabilities.length > 0
      ? input.requiredCapabilities
      : mandate.allowedCapabilities;
    if (requested.some(c => !allowedKeys.has(`${c.id}@${c.version}`))) {
      return { allowed: false, reason: 'capability_not_allowed' };
    }

    const live = await ports.authority.verifyLivePrincipalIn(tx, { mandate, requiredCapabilities: requested, now });
    if (!live.allowed) return { allowed: false, reason: live.reason };
    if (!live.tenantActive) return { allowed: false, reason: 'tenant_inactive' };

    const usage = await ports.budgetUsage.readPeriodUsageIn(tx, { mandate, now });
    if (usage.available !== true || !observedUsage(usage.periodCallsUsed)
      || !observedUsage(usage.periodInputTokensUsed)
      || !observedUsage(usage.periodOutputTokensUsed)) {
      return { allowed: false, reason: 'budget_unavailable' };
    }
    // 授权和用量核对可能等待锁。核算时刻与返回时刻必须同属当前委托和原账周期。
    const checkedAt = Date.parse(ports.clock());
    if (!(checkedAt >= nowMs)) return { allowed: false, reason: 'authority_unavailable' };
    if (checkedAt >= Date.parse(mandate.expiresAt)) return { allowed: false, reason: 'mandate_expired' };
    const budgetPeriod = usage.period === undefined ? undefined : observedPeriod.safeParse(usage.period);
    if (budgetPeriod && (!budgetPeriod.success || !(Date.parse(budgetPeriod.data.start) <= nowMs
      && checkedAt < Date.parse(budgetPeriod.data.end)))) return { allowed: false, reason: 'budget_unavailable' };
    const { period, perWakeup } = mandate.budget;
    const ceiling = usage.effectivePeriodCalls === undefined ? period.maxCalls : usage.effectivePeriodCalls;
    if (!observedUsage(ceiling)) return { allowed: false, reason: 'budget_unavailable' };
    const remainingPeriodCalls = Math.min(period.maxCalls, ceiling) - usage.periodCallsUsed;
    if (remainingPeriodCalls <= 0) return { allowed: false, reason: 'budget_calls_exhausted' };
    // The last round of a period may have only a fraction of the normal allowance.
    // Preserve the original mandate for audit and pass the narrower bounds separately.
    const wakeupLimit: AiDelegationQuotaSliceDraft = {
      maxCalls: Math.min(perWakeup.maxCalls, remainingPeriodCalls),
      maxInputTokens: Math.min(perWakeup.maxInputTokens, period.maxInputTokens - usage.periodInputTokensUsed),
      maxOutputTokens: Math.min(perWakeup.maxOutputTokens, period.maxOutputTokens - usage.periodOutputTokensUsed),
    };
    const noModel = usage.readWithoutModel === true && mandate.autonomyBoundary === 'read'
      && period.maxInputTokens === 0 && period.maxOutputTokens === 0
      && usage.periodInputTokensUsed === 0 && usage.periodOutputTokensUsed === 0;
    if (!noModel && (wakeupLimit.maxInputTokens <= 0 || wakeupLimit.maxOutputTokens <= 0)) {
      return { allowed: false, reason: 'budget_tokens_exhausted' };
    }
    if (period.maxMoneyMinorUnits !== undefined) {
      if (!observedUsage(usage.periodMoneyMinorUnitsUsed) || usage.currencyCode !== period.currencyCode) {
        return { allowed: false, reason: 'budget_unavailable' };
      }
      wakeupLimit.currencyCode = period.currencyCode;
      wakeupLimit.maxMoneyMinorUnits = Math.min(perWakeup.maxMoneyMinorUnits ?? period.maxMoneyMinorUnits,
        period.maxMoneyMinorUnits - usage.periodMoneyMinorUnitsUsed);
      if (wakeupLimit.maxMoneyMinorUnits <= 0) return { allowed: false, reason: 'budget_money_exhausted' };
    }

    return {
      allowed: true,
      mandate: structuredClone(mandate),
      remainingPeriodCalls,
      ...(budgetPeriod && { budgetPeriod: Object.freeze(budgetPeriod.data) }),
      wakeupLimit: Object.freeze(wakeupLimit)
    };
  }

  /** Original-receipt reconciliation path: decoupled from new-dispatch permission
   * so in-flight / unknown operations remain verifiable after pause/revoke/expiry. */
  async function authorizeMandateReceiptReadIn(tx: Tx, input: {
    actor: Readonly<DelegationManagementActor>;
    mandateId: string;
    now?: string;
  }): Promise<DelegationReceiptReadAuthorizationResult> {
    const mandate = await ports.store.lockMandateIn(tx, input.actor.tenantId, input.mandateId);
    if (!matchesMandate(mandate, input.actor.tenantId, input.mandateId)) return { allowed: false, reason: 'mandate_not_found' };
    const receiptAuth = await ports.authority.verifyOriginalReceiptReadIn(tx, { actor: input.actor, mandate });
    if (!receiptAuth.allowed) return { allowed: false, reason: 'unauthorized' };
    // A receipt check never evaluates live capabilities or reserves budget.
    return { allowed: true, mandate: structuredClone(mandate), dispatchPermitted: false };
  }

  /** An absent receipt cannot prove rejection. Never issue another command from a lookup. */
  async function readOriginalOperation(actor: Readonly<DelegationManagementActor>, mandateId: string, operationId: string) {
    if (!idSchema.safeParse(mandateId).success || !idSchema.safeParse(operationId).success) {
      return { status: 'unavailable' } as const;
    }
    return ports.store.withTransaction(async tx => {
      const access = await authorizeMandateReceiptReadIn(tx, { actor, mandateId });
      if (!access.allowed) return { status: 'unavailable' } as const;
      const record = await ports.store.findOperationIn(tx, actor.tenantId, operationId);
      if (!record || !originalOperation(record, actor, mandateId, operationId)
        || record.mandate.revision > access.mandate.revision
        || record.mandate.createdAt !== access.mandate.createdAt
        || requestFingerprint(record.mandate.scope) !== requestFingerprint(access.mandate.scope)) {
        return { status: 'not_observed' } as const;
      }
      if (record.rejection) return { status: 'rejected', tenantId: actor.tenantId, mandateId, operationId,
        action: record.action, ...record.rejection } as const;
      // A later transition can already have superseded this receipt.
      return { status: 'observed', tenantId: actor.tenantId, mandateId, operationId, action: record.action,
        revision: record.mandate.revision, outcome: record.mandate.status } as const;
    });
  }

  /** Historical read of one's own delegations. A paused, expired or revoked
   * original may remain readable. Listing cannot make a mandate dispatchable. */
  async function listOwnedMandates(actor: Readonly<DelegationManagementActor>, raw: unknown) {
    const input = z.object({
      scope: createCommandSchema.shape.scope, coreId: coreIdSchema, mandateId: idSchema.optional(),
      statusFilter: z.enum(['all', 'active_waiting', 'paused', 'ended']).default('all'),
      limit: z.number().int().min(1).max(20).default(10), preset: createCommandSchema.shape.presetRef.optional(),
      cursor: z.object({ id: idSchema, revision: z.number().int().positive(), binding: hashSchema }).strict().optional()
    }).strict().parse(raw);
    const { cursor, mandateId, ...query } = input;
    if (mandateId && (cursor || query.statusFilter !== 'all')) throw Error('AI_INVALID_INPUT');
    const identity = z.object({ tenantId: idSchema, subjectId: idSchema, audience: z.enum(['operator','staff']) }).parse(actor);
    if (query.scope.tenantId !== identity.tenantId || query.scope.kind === 'container' && query.scope.coreId !== query.coreId
      || query.preset && query.preset.coreId !== query.coreId) throw Error('AI_ACCESS_DENIED');
    const binding = requestFingerprint({ identity, query });
    if (cursor && cursor.binding !== binding) throw Error('AI_INVALID_INPUT');
    // Apply filters before taking a page. The UI must never deduce an empty
    // bucket from an unfiltered page containing only different statuses.
    const effectiveAt = new Date(ports.clock()).toISOString();
    const statuses: AiDelegationMandateDraft['status'][] = query.statusFilter === 'active_waiting' ? ['active']
      : query.statusFilter === 'paused' ? ['paused'] : query.statusFilter === 'ended' ? ['revoked', 'expired']
      : ['active', 'paused', 'revoked', 'expired'];
    return ports.store.withTransaction(async tx => {
      const read = async (id: string) => {
        const access = await authorizeMandateReceiptReadIn(tx, { actor: identity, mandateId: id });
        if (!access.allowed) throw Error('AI_ACCESS_DENIED');
        const m = access.mandate;
        if (m.principal.userId !== identity.subjectId || m.principal.audience !== identity.audience
          || requestFingerprint(m.scope) !== requestFingerprint(query.scope) || m.presetRef.coreId !== query.coreId
          || query.preset && requestFingerprint(m.presetRef) !== requestFingerprint(query.preset)) throw Error('AI_ACCESS_DENIED');
        // Expiry is a time projection, not a synthetic revision of the signed head or its receipts.
        return m.status !== 'revoked' && Date.parse(m.expiresAt) <= Date.parse(effectiveAt)
          ? { ...m, status: 'expired' as const } : m;
      };
      // A receipt identifies one original even after it has left the current page
      // or changed status. It never replaces the live owner and scope checks above.
      if (mandateId) return { items: [await read(mandateId)], next: null };
      if (!ports.store.findOwnedIn) throw Error('AI_RESOURCE_UNAVAILABLE');
      if (cursor && (await read(cursor.id)).revision !== cursor.revision) throw Error('AI_REVISION_CONFLICT');
      const ids = await ports.store.findOwnedIn(tx, identity, { ...query, statuses, effectiveAt, after: cursor?.id, limit: query.limit + 1 });
      if (ids.length > query.limit + 1 || new Set(ids).size !== ids.length
        || ids.some(id => id === cursor?.id || !idSchema.safeParse(id).success)) throw Error('AI_RESOURCE_UNAVAILABLE');
      const items: AiDelegationMandateDraft[] = [];
      for (const id of ids) {
        const current = await read(id);
        if (!statuses.includes(current.status)) throw Error('AI_REVISION_CONFLICT');
        items.push(current);
      }
      const hasMore = items.length > query.limit;
      if (hasMore) items.pop();
      const last = items.at(-1);
      return { items, next: hasMore && last ? { id: last.mandateId, revision: last.revision, binding } : null };
    });
  }

  return Object.freeze({
    listOwnedMandates,
    createMandate,
    transitionMandate,
    readOriginalOperation,
    authorizeMandateDispatchIn,
    authorizeMandateReceiptReadIn
  });
}

export type DelegationMandateService<Tx> = ReturnType<typeof createDelegationMandateService<Tx>>;
