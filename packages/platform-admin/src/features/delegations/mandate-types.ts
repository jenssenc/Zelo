/** Frontend observation & control contracts for continuous delegated goals (AGW-07.3).
 * Keeps single-round execution outcomes separate from long-lived mandate status,
 * preserves non-mixed calls/tokens/money budget facts, and decouples UI from HTTP transport. */
import type {
  AiDelegationMandateDraft,
  AiDelegationMandateStatus,
  AiWakeupDispatchOutcomeDraft
} from '@rental-os/platform-contracts/ai-delegation-mandate';

export type AgentMandateWaitState =
  | 'waiting_event'
  | 'waiting_schedule'
  | 'waiting_budget'
  | 'waiting_human_approval'
  | 'waiting_external_receipt'
  | 'running_round'
  | 'unknown_reconcile_required'
  | 'stopped';

export interface AgentMandateBudgetUsageView {
  /** Original ledger window, with an exclusive upper bound. */
  period?: { start: string; end: string };
  /** Missing/null means ledger not observed — NEVER display as zero. */
  observed: boolean;
  periodCallsUsed: number | null;
  periodInputTokensUsed: number | null;
  periodOutputTokensUsed: number | null;
  periodMoneyMinorUnitsUsed: number | null;
  currencyCode: string | null;
}

export interface AgentMandateRoundOutcomeView {
  runId: string;
  taskId: string;
  roundStatus: 'succeeded' | 'partial' | 'waiting_human' | 'failed' | 'unknown';
  receiptSummary: string;
  finishedAt: string | null;
}

export interface AgentMandateWakeupLogItem {
  wakeupId: string;
  eventKey: string;
  occurredAt: string;
  disposition: AiWakeupDispatchOutcomeDraft['disposition'];
  dispatchKey?: string;
  summary: string;
}

export interface AgentContinuousMandateItem {
  /** Current authorized name, independent of the stored title and target revision. */
  targetLabel?: string;
  canResume?: boolean;
  /** Trigger checks within the visible source window. A dispatch still needs its own result receipt. */
  coverage?: { from: string; through: string; nextAt: string | null; awaiting: number; missed: number;
    interrupted?: number; historyTruncated?: boolean;
    unverified: number; firstGapAt: string | null; firstDeadline?: string | null; partial: boolean };
  mandate: AiDelegationMandateDraft;
  waitState: AgentMandateWaitState;
  nextWakeupSummary: string;
  activeRunningCount: number;
  waitingCount: number;
  lastRound: AgentMandateRoundOutcomeView | null;
  budgetUsage: AgentMandateBudgetUsageView;
  recentWakeups: readonly AgentMandateWakeupLogItem[];
  hasMoreWakeups?: boolean;
  pendingUnknownOperation?: {
    operationId: string;
    expectedRevision: number;
    action: 'pause' | 'resume' | 'revoke';
    submittedAt: string;
  } | null;
}

export type AgentMandateMutationOutcome =
  // Historical receipts are not current state. The panel rereads the list after reconciliation.
  | { status: 'observed'; tenantId: string; mandateId: string; operationId: string;
      action: 'pause' | 'resume' | 'revoke'; revision: number; outcome: 'paused' | 'active' | 'revoked' }
  | { status: 'unknown'; operationId: string; retryable: false; nextAction: 'reconcile' }
  | { status: 'unavailable' | 'not_observed' }
  | { status: 'rejected'; tenantId: string; mandateId: string; operationId: string;
      action: 'pause' | 'resume' | 'revoke'; expectedRevision: number; reason: string };

export interface AgentMandateCreateInput {
  operationId: string;
  target?: { objectId: string; revision: string };
  title: string;
  purpose: string;
  trigger: AiDelegationMandateDraft['triggerAllowlist'][number];
  periodWindow: AiDelegationMandateDraft['budget']['periodWindow'];
  perWakeupCalls: number;
  periodCalls: number;
  perWakeupInputTokens: number;
  periodInputTokens: number;
  perWakeupOutputTokens: number;
  periodOutputTokens: number;
  maxActiveRuns: number;
  maxTotalPendingTasks: number;
  coalesceWindowMs: number;
  maxCoalescedEventsPerBatch: number;
  expiresAt: string;
}

export type AgentMandateCreateOutcome =
  | { status: 'ok'; mandateId: string; operationId: string; revision: number; replayed: boolean }
  | { status: 'rejected'; reason: string };

export interface AgentContinuousMandatesSource {
  /** The Core supplies bounded lookups and registered triggers. Choices carry no execution rights. */
  readWatch?: {
    preset: { coreId: string; presetId: string; templateVersion: string };
    /** Only a registered page in this Core. The original read supplies the single object ID. */
    targetPage?: { pageId: string; objectType: string; parameter: string };
    title: readonly [string, string];
    purpose: readonly [string, string];
    targetLabel: readonly [string, string];
    triggers: readonly { label: readonly [string, string]; value: AgentMandateCreateInput['trigger'] }[];
    targets(input: { search: string; offset: number; signal: AbortSignal }): Promise<{
      items: readonly { objectId: string; revision: string; label: string }[];
      nextOffset: number | null;
    }>;
  };
  list(input: {
    statusFilter: 'all' | 'active_waiting' | 'paused' | 'ended';
    cursor?: string | null;
    signal: AbortSignal;
  }): Promise<{
    items: readonly AgentContinuousMandateItem[];
    checkedAt?: string;
    nextCursor: string | null;
    hostReady: boolean;
    watchEnabled?: boolean;
  }>;
  readMandate?(input: { mandateId: string; signal: AbortSignal }): ReturnType<AgentContinuousMandatesSource['list']>;
  listWakeups?(input: { mandateId: string; revision: number; beforeEventKey?: string; signal: AbortSignal }): Promise<{
    mandateId: string; revision: number; items: readonly AgentMandateWakeupLogItem[]; hasMore: boolean;
  }>;
  create?(input: AgentMandateCreateInput & { signal: AbortSignal }): Promise<AgentMandateCreateOutcome>;
  readWakeup?(input: { mandateId: string; eventKey: string; signal: AbortSignal }): Promise<
    | { status: 'observed'; mandateId: string; eventKey: string; wakeupId: string; dispatchKey: string; round: AgentMandateRoundOutcomeView }
    | { status: 'unknown'; retryable: false }
  >;
  reconcileCreation?(input: { operationId: string; signal: AbortSignal }): Promise<
    Extract<AgentMandateCreateOutcome, { status: 'ok' }> | { status: 'unknown'; operationId: string; retryable: false }
  >;
  transition(input: {
    mandateId: string;
    expectedRevision: number;
    operationId: string;
    action: 'pause' | 'resume' | 'revoke';
    reason: string;
    signal: AbortSignal;
  }): Promise<AgentMandateMutationOutcome>;
  reconcileOperation(input: {
    mandateId: string;
    operationId: string;
    signal: AbortSignal;
  }): Promise<AgentMandateMutationOutcome>;
}

export function mandateStatusBucket(status: AiDelegationMandateStatus): 'active_waiting' | 'paused' | 'ended' {
  if (status === 'active') return 'active_waiting';
  if (status === 'paused') return 'paused';
  return 'ended';
}
