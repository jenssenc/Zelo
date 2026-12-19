/** Closed client-side schemas for the five registered UIArc structured artifact
 * views (AGW-06.5 / §12.4). Validation here only protects rendering; server-side
 * Core authority still owns permissions, pricing precision, approvals and receipts. */

export const AGENT_STRUCTURED_ARTIFACT_VIEW_ROLES = Object.freeze([
  'scheme_comparison',
  'structured_draft',
  'approval_diff',
  'execution_receipt',
  'verification_summary'
] as const);

export type AgentStructuredArtifactViewRole = typeof AGENT_STRUCTURED_ARTIFACT_VIEW_ROLES[number];

/** Exact decimal money presentation; omitted/null NEVER renders as 0. */
export interface AgentMoneyDisplay {
  amountText: string;
  currencyCode: string;
}

/** Registered route locator; never accepts raw external URLs or arbitrary paths. */
export interface AgentRegisteredRouteLocator {
  coreId: string;
  pageId: string;
  resourceType?: string;
  resourceId?: string;
}

export interface AgentSchemeComparisonOption {
  optionId: string;
  title: string;
  recommended?: boolean;
  totalAmount: AgentMoneyDisplay | null;
  etaText: string | null;
  constraintsMet: boolean;
  constraintNotes: readonly string[];
  risks: readonly string[];
  missingFacts: readonly string[];
  selectable: boolean;
}

export interface AgentSchemeComparisonArtifact {
  title: string;
  summary?: string;
  options: readonly AgentSchemeComparisonOption[];
}

export type AgentDraftFieldSource = 'fact' | 'inferred' | 'user_input' | 'unverified_candidate';

export interface AgentStructuredDraftField {
  key: string;
  label: string;
  valueText: string | null;
  source: AgentDraftFieldSource;
  sourceRef?: string;
}

export interface AgentStructuredDraftLine {
  lineId: string;
  title: string;
  detailText: string;
  amount: AgentMoneyDisplay | null;
  source: AgentDraftFieldSource;
}

export interface AgentStructuredDraftArtifact {
  draftId: string;
  title: string;
  revision: number;
  status: 'draft' | 'needs_review' | 'superseded' | 'ready_for_approval';
  fields: readonly AgentStructuredDraftField[];
  lines: readonly AgentStructuredDraftLine[];
  editRoute?: AgentRegisteredRouteLocator;
}

export interface AgentApprovalDiffItem {
  field: string;
  beforeText: string | null;
  afterText: string | null;
}

export interface AgentApprovalDiffArtifact {
  proposalId: string;
  proposalRevision: number;
  payloadHash: string;
  status: 'pending_confirmation' | 'confirmed' | 'superseded' | 'cancelled' | 'expired';
  targetResourceType: string;
  targetResourceId: string;
  targetVersion: string;
  scopeSummary: string;
  amount: AgentMoneyDisplay | null;
  diffs: readonly AgentApprovalDiffItem[];
  manualRoute?: AgentRegisteredRouteLocator;
}

export interface AgentExecutionReceiptActionItem {
  actionId: string;
  label: string;
  businessIdempotencyKey: string;
  status: 'reserved' | 'committed' | 'unknown' | 'failed_no_effect';
  receiptId: string | null;
  detailText?: string;
  detailRoute?: AgentRegisteredRouteLocator;
}

export interface AgentExecutionReceiptArtifact {
  title: string;
  taskId: string;
  actions: readonly AgentExecutionReceiptActionItem[];
}

export interface AgentVerificationCriterionItem {
  criterionId: string;
  title: string;
  status: 'satisfied' | 'pending' | 'unverified' | 'degraded';
  sourceText?: string;
}

export interface AgentVerificationSummaryArtifact {
  title: string;
  /** Three independent axes — never collapsed into one optimistic boolean. */
  taskExecutionStatus: 'running' | 'waiting' | 'succeeded' | 'failed' | 'cancelled' | 'unknown';
  businessVerificationStatus: 'verified' | 'partial' | 'unverified' | 'failed';
  ledgerSettlementStatus: 'settled' | 'pending_settlement' | 'unknown' | 'unavailable';
  criteria: readonly AgentVerificationCriterionItem[];
  nextStepAdvice?: string;
}

export type ParsedStructuredArtifact =
  | { view: 'scheme_comparison'; data: AgentSchemeComparisonArtifact }
  | { view: 'structured_draft'; data: AgentStructuredDraftArtifact }
  | { view: 'approval_diff'; data: AgentApprovalDiffArtifact }
  | { view: 'execution_receipt'; data: AgentExecutionReceiptArtifact }
  | { view: 'verification_summary'; data: AgentVerificationSummaryArtifact };

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/u;
const SCRIPT_SCHEME = /^\s*(?:javascript|vbscript|data):/iu;
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,190}$/u;
const CORE_ID_PATTERN = /^[a-z][a-z0-9-]{0,63}$/u;
const CURRENCY_PATTERN = /^[A-Z]{3}$/u;
const DECIMAL_TEXT_PATTERN = /^-?\d+(?:\.\d{1,8})?$/u;
const HASH_PATTERN = /^[a-f0-9]{64}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function safeText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || CONTROL_CHARS.test(trimmed) || SCRIPT_SCHEME.test(trimmed)) return null;
  return trimmed;
}

function safeId(value: unknown): string | null {
  return typeof value === 'string' && ID_PATTERN.test(value) ? value : null;
}

function parseMoney(value: unknown): AgentMoneyDisplay | null | undefined {
  if (value === null || value === undefined) return null;
  if (!isRecord(value)) return undefined;
  if (typeof value.amountText !== 'string' || !DECIMAL_TEXT_PATTERN.test(value.amountText)) return undefined;
  if (typeof value.currencyCode !== 'string' || !CURRENCY_PATTERN.test(value.currencyCode)) return undefined;
  return { amountText: value.amountText, currencyCode: value.currencyCode };
}

function parseRoute(value: unknown): AgentRegisteredRouteLocator | undefined | null {
  if (value === undefined) return undefined;
  if (!isRecord(value)) return null;
  if (typeof value.coreId !== 'string' || !CORE_ID_PATTERN.test(value.coreId)) return null;
  const pageId = safeId(value.pageId);
  if (!pageId) return null;
  const resourceType = value.resourceType === undefined ? undefined : safeId(value.resourceType);
  const resourceId = value.resourceId === undefined ? undefined : safeId(value.resourceId);
  if (value.resourceType !== undefined && !resourceType) return null;
  if (value.resourceId !== undefined && !resourceId) return null;
  return { coreId: value.coreId, pageId, resourceType: resourceType ?? undefined, resourceId: resourceId ?? undefined };
}

function parseStringList(value: unknown, maxItems: number, maxLen: number): string[] | null {
  if (!Array.isArray(value) || value.length > maxItems) return null;
  const out: string[] = [];
  for (const item of value) {
    const text = safeText(item, maxLen);
    if (!text) return null;
    out.push(text);
  }
  return out;
}

function parseSource(value: unknown): AgentDraftFieldSource | null {
  return value === 'fact' || value === 'inferred' || value === 'user_input' || value === 'unverified_candidate' ? value : null;
}

export function isRegisteredStructuredArtifactView(view: string): view is AgentStructuredArtifactViewRole {
  return (AGENT_STRUCTURED_ARTIFACT_VIEW_ROLES as readonly string[]).includes(view);
}

export function parseRegisteredStructuredArtifact(
  view: AgentStructuredArtifactViewRole,
  payload: unknown
): ParsedStructuredArtifact | null {
  if (!isRecord(payload)) return null;

  if (view === 'scheme_comparison') {
    const title = safeText(payload.title, 160);
    const summary = payload.summary === undefined ? undefined : safeText(payload.summary, 400);
    if (!title || (payload.summary !== undefined && !summary) || !Array.isArray(payload.options)
      || payload.options.length < 1 || payload.options.length > 12) return null;
    const options: AgentSchemeComparisonOption[] = [];
    for (const raw of payload.options) {
      if (!isRecord(raw)) return null;
      const optionId = safeId(raw.optionId);
      const optTitle = safeText(raw.title, 160);
      const totalAmount = parseMoney(raw.totalAmount);
      const etaText = raw.etaText === null || raw.etaText === undefined ? null : safeText(raw.etaText, 120);
      const constraintNotes = parseStringList(raw.constraintNotes ?? [], 12, 200);
      const risks = parseStringList(raw.risks ?? [], 12, 200);
      const missingFacts = parseStringList(raw.missingFacts ?? [], 12, 200);
      if (!optionId || !optTitle || totalAmount === undefined
        || (raw.etaText !== null && raw.etaText !== undefined && !etaText)
        || typeof raw.constraintsMet !== 'boolean' || typeof raw.selectable !== 'boolean'
        || !constraintNotes || !risks || !missingFacts) return null;
      options.push({
        optionId,
        title: optTitle,
        recommended: Boolean(raw.recommended),
        totalAmount,
        etaText,
        constraintsMet: raw.constraintsMet,
        constraintNotes,
        risks,
        missingFacts,
        selectable: raw.selectable
      });
    }
    return { view: 'scheme_comparison', data: { title, summary: summary ?? undefined, options } };
  }

  if (view === 'structured_draft') {
    const draftId = safeId(payload.draftId);
    const title = safeText(payload.title, 160);
    const editRoute = parseRoute(payload.editRoute);
    if (!draftId || !title || editRoute === null
      || typeof payload.revision !== 'number' || !Number.isSafeInteger(payload.revision) || payload.revision < 1
      || !['draft', 'needs_review', 'superseded', 'ready_for_approval'].includes(String(payload.status))
      || !Array.isArray(payload.fields) || payload.fields.length > 40
      || !Array.isArray(payload.lines) || payload.lines.length > 50) return null;
    const fields: AgentStructuredDraftField[] = [];
    for (const raw of payload.fields) {
      if (!isRecord(raw)) return null;
      const key = safeId(raw.key);
      const label = safeText(raw.label, 80);
      const valueText = raw.valueText === null || raw.valueText === undefined ? null : safeText(raw.valueText, 300);
      const source = parseSource(raw.source);
      const sourceRef = raw.sourceRef === undefined ? undefined : safeText(raw.sourceRef, 160);
      if (!key || !label || !source || (raw.valueText !== null && raw.valueText !== undefined && !valueText)
        || (raw.sourceRef !== undefined && !sourceRef)) return null;
      fields.push({ key, label, valueText, source, sourceRef: sourceRef ?? undefined });
    }
    const lines: AgentStructuredDraftLine[] = [];
    for (const raw of payload.lines) {
      if (!isRecord(raw)) return null;
      const lineId = safeId(raw.lineId);
      const lineTitle = safeText(raw.title, 160);
      const detailText = safeText(raw.detailText, 300);
      const amount = parseMoney(raw.amount);
      const source = parseSource(raw.source);
      if (!lineId || !lineTitle || !detailText || amount === undefined || !source) return null;
      lines.push({ lineId, title: lineTitle, detailText, amount, source });
    }
    return {
      view: 'structured_draft',
      data: {
        draftId,
        title,
        revision: payload.revision,
        status: payload.status as AgentStructuredDraftArtifact['status'],
        fields,
        lines,
        editRoute
      }
    };
  }

  if (view === 'approval_diff') {
    const proposalId = safeId(payload.proposalId);
    const targetResourceType = safeId(payload.targetResourceType);
    const targetResourceId = safeId(payload.targetResourceId);
    const targetVersion = safeId(payload.targetVersion);
    const scopeSummary = safeText(payload.scopeSummary, 240);
    const amount = parseMoney(payload.amount);
    const manualRoute = parseRoute(payload.manualRoute);
    if (!proposalId || !targetResourceType || !targetResourceId || !targetVersion || !scopeSummary
      || amount === undefined || manualRoute === null
      || typeof payload.proposalRevision !== 'number' || !Number.isSafeInteger(payload.proposalRevision) || payload.proposalRevision < 1
      || typeof payload.payloadHash !== 'string' || !HASH_PATTERN.test(payload.payloadHash)
      || !['pending_confirmation', 'confirmed', 'superseded', 'cancelled', 'expired'].includes(String(payload.status))
      || !Array.isArray(payload.diffs) || payload.diffs.length < 1 || payload.diffs.length > 40) return null;
    const diffs: AgentApprovalDiffItem[] = [];
    for (const raw of payload.diffs) {
      if (!isRecord(raw)) return null;
      const field = safeText(raw.field, 120);
      const beforeText = raw.beforeText === null || raw.beforeText === undefined ? null : safeText(raw.beforeText, 300);
      const afterText = raw.afterText === null || raw.afterText === undefined ? null : safeText(raw.afterText, 300);
      if (!field || (raw.beforeText !== null && raw.beforeText !== undefined && !beforeText)
        || (raw.afterText !== null && raw.afterText !== undefined && !afterText)) return null;
      diffs.push({ field, beforeText, afterText });
    }
    return {
      view: 'approval_diff',
      data: {
        proposalId,
        proposalRevision: payload.proposalRevision,
        payloadHash: payload.payloadHash,
        status: payload.status as AgentApprovalDiffArtifact['status'],
        targetResourceType,
        targetResourceId,
        targetVersion,
        scopeSummary,
        amount,
        diffs,
        manualRoute
      }
    };
  }

  if (view === 'execution_receipt') {
    const title = safeText(payload.title, 160);
    const taskId = safeId(payload.taskId);
    if (!title || !taskId || !Array.isArray(payload.actions) || payload.actions.length < 1 || payload.actions.length > 20) return null;
    const actions: AgentExecutionReceiptActionItem[] = [];
    for (const raw of payload.actions) {
      if (!isRecord(raw)) return null;
      const actionId = safeId(raw.actionId);
      const label = safeText(raw.label, 160);
      const businessIdempotencyKey = safeId(raw.businessIdempotencyKey);
      const receiptId = raw.receiptId === null || raw.receiptId === undefined ? null : safeId(raw.receiptId);
      const detailText = raw.detailText === undefined ? undefined : safeText(raw.detailText, 300);
      const detailRoute = parseRoute(raw.detailRoute);
      if (!actionId || !label || !businessIdempotencyKey || detailRoute === null
        || (raw.receiptId !== null && raw.receiptId !== undefined && !receiptId)
        || (raw.detailText !== undefined && !detailText)
        || !['reserved', 'committed', 'unknown', 'failed_no_effect'].includes(String(raw.status))) return null;
      actions.push({
        actionId,
        label,
        businessIdempotencyKey,
        status: raw.status as AgentExecutionReceiptActionItem['status'],
        receiptId,
        detailText: detailText ?? undefined,
        detailRoute
      });
    }
    return { view: 'execution_receipt', data: { title, taskId, actions } };
  }

  // verification_summary
  const title = safeText(payload.title, 160);
  const nextStepAdvice = payload.nextStepAdvice === undefined ? undefined : safeText(payload.nextStepAdvice, 400);
  if (!title || (payload.nextStepAdvice !== undefined && !nextStepAdvice)
    || !['running', 'waiting', 'succeeded', 'failed', 'cancelled', 'unknown'].includes(String(payload.taskExecutionStatus))
    || !['verified', 'partial', 'unverified', 'failed'].includes(String(payload.businessVerificationStatus))
    || !['settled', 'pending_settlement', 'unknown', 'unavailable'].includes(String(payload.ledgerSettlementStatus))
    || !Array.isArray(payload.criteria) || payload.criteria.length > 40) return null;
  const criteria: AgentVerificationCriterionItem[] = [];
  for (const raw of payload.criteria) {
    if (!isRecord(raw)) return null;
    const criterionId = safeId(raw.criterionId);
    const cTitle = safeText(raw.title, 200);
    const sourceText = raw.sourceText === undefined ? undefined : safeText(raw.sourceText, 200);
    if (!criterionId || !cTitle || (raw.sourceText !== undefined && !sourceText)
      || !['satisfied', 'pending', 'unverified', 'degraded'].includes(String(raw.status))) return null;
    criteria.push({
      criterionId,
      title: cTitle,
      status: raw.status as AgentVerificationCriterionItem['status'],
      sourceText: sourceText ?? undefined
    });
  }
  return {
    view: 'verification_summary',
    data: {
      title,
      taskExecutionStatus: payload.taskExecutionStatus as AgentVerificationSummaryArtifact['taskExecutionStatus'],
      businessVerificationStatus: payload.businessVerificationStatus as AgentVerificationSummaryArtifact['businessVerificationStatus'],
      ledgerSettlementStatus: payload.ledgerSettlementStatus as AgentVerificationSummaryArtifact['ledgerSettlementStatus'],
      criteria,
      nextStepAdvice: nextStepAdvice ?? undefined
    }
  };
}
