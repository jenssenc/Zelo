/** Shared C05 binding, namespaced target guard and original receipt link checks.
 * Does not grant business permission, consume approvals or execute Core writes. */
import { z } from "zod";
import {
  AI_PROPOSAL_DRAFT_VERSION,
  AI_PROPOSAL_RECEIPT_LINK_VERSION,
  isAiExtensibleProposalTarget,
  isNamespacedCoreProposalTarget,
  parseNamespacedCoreProposalTarget,
  type AiApprovalBindingCheckDraft,
  type AiProposalActionDraft,
  type AiProposalReceiptLinkCheckDraft
} from '@rental-os/platform-contracts';
import type { AiExecutionContext, AiExecutionScope } from '@rental-os/platform-contracts/ai-gateway';
import { requestFingerprint } from "@rental-os/platform-contracts/request-fingerprint";

const id = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const coreIdSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/u);
const revision = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const time = z.string().max(40).datetime({ offset: true });
const audience = z.enum(["operator", "staff", "client"]);
const scope: z.ZodType<AiExecutionScope> = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("platform") }).strict(),
  z.object({ kind: z.literal("tenant"), tenantId: id }).strict(),
  z.object({ kind: z.literal("workspace"), tenantId: id, workspaceId: id }).strict()
]);
const actor = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saas_admin"), userId: id }).strict(),
  z.object({ kind: z.literal("user"), userId: id }).strict(),
  z.object({ kind: z.literal("customer"), customerId: id }).strict()
]);
const snapshot = z.object({ recordId: id, revision, contentHash: hash }).strict();
const coreReceiptRefSchema = z.object({
  coreId: coreIdSchema,
  receiptId: id,
  revision,
  contentHash: hash
}).strict();
/** The catalogue runs after strict shape validation, both at original binding
 * and at later approval use. It comes from the host, never the proposal. */
export interface ProposalCatalogue {
  admits(action: Readonly<AiProposalActionDraft<string, string>>): boolean;
}
export interface ProposalBindingOptions {
  /** When true, only legacy 6 targets or `core:<coreId>:<resource>` targets are accepted. */
  strictExtensibleTargets?: boolean;
}
export function createAiProposalBinding(catalogue: ProposalCatalogue, options: ProposalBindingOptions = {}) {
  if (typeof catalogue?.admits !== 'function') throw new TypeError('Missing proposal catalogue');
  const admits = catalogue.admits.bind(catalogue);
  const targetResourceType = id.refine(value => {
    if (value.startsWith('core:')) return isNamespacedCoreProposalTarget(value);
    return options.strictExtensibleTargets ? isAiExtensibleProposalTarget(value) : true;
  });
  const action = z.object({
    actionId: id, toolCode: id, toolVersion: id, input: snapshot, preview: snapshot,
    target: z.object({ resourceType: targetResourceType, resourceId: id, version: id }).strict()
  }).strict().refine(value => {
    try { return admits(structuredClone(value)) === true; } catch { return false; }
  });
  const payloadSchema = z.object({
    contractVersion: z.literal(AI_PROPOSAL_DRAFT_VERSION), proposalId: id, taskId: id, revision, audience, scope,
    actions: z.array(action).min(1).max(20), atomicity: z.enum(["single_action", "ordered_partial"]),
    failurePolicy: z.literal("stop_and_reconcile"), expiresAt: time
  }).strict().refine(value => value.atomicity !== "single_action" || value.actions.length === 1)
    .refine(value => new Set(value.actions.map(item => item.actionId)).size === value.actions.length)
    .refine(value => value.scope.kind !== "platform" || value.audience === "operator");
  const recordSchema = z.object({ payload: payloadSchema, payloadHash: hash, status: z.enum(["pending_confirmation", "confirmed", "superseded", "cancelled", "expired"]) }).strict();
  const approvalSchema = z.object({
    contractVersion: z.literal(AI_PROPOSAL_DRAFT_VERSION), approvalId: id, proposalId: id, proposalRevision: revision,
    payloadHash: hash, audience, scope, actor, decision: z.enum(["approved", "rejected"]), issuedAt: time, expiresAt: time
  }).strict();
  const identitySchema = z.object({ audience, scope, actor }).refine(value => {
    if (value.actor.kind === "saas_admin") return value.audience === "operator" && value.scope.kind === "platform";
    if (value.scope.kind === "platform") return false;
    return value.actor.kind === "customer" ? value.audience === "client" : value.audience === "operator" || value.audience === "staff"
      || value.audience === "client" && value.scope.kind === "tenant";
  });
  const scopeKey = (value: AiExecutionScope) => JSON.stringify(value.kind === "platform" ? [value.kind]
    : value.kind === "tenant" ? [value.kind, value.tenantId] : [value.kind, value.tenantId, value.workspaceId]);
  const deny = (reason: Extract<AiApprovalBindingCheckDraft, { valid: false }>["reason"]): AiApprovalBindingCheckDraft => ({ valid: false, reason });

  /** Strictly validate before using Core's canonical fingerprint; do not silently hash a lossy JSON value. */
  function fingerprintAiProposalDraft(payload: unknown): string {
    const parsed = payloadSchema.safeParse(payload);
    if (!parsed.success) throw new Error("AI_INVALID_PROPOSAL");
    return requestFingerprint(parsed.data);
  }

  /**
   * Checks a persisted approval's binding, NOT business permission or single consumption.
   * Caller must still reauthorize, resolve immutable input/preview records, compare their hashes,
   * check Core state and atomically reserve/consume this action in the business transaction.
   */
  function checkAiApprovalBindingDraft(proposal: unknown, approval: unknown, currentContext: AiExecutionContext, actionId: string, now: string): AiApprovalBindingCheckDraft {
    const p = recordSchema.safeParse(proposal), a = approvalSchema.safeParse(approval);
    const current = identitySchema.safeParse(currentContext), clock = time.safeParse(now);
    if (!p.success || !a.success || !current.success || !clock.success || !id.safeParse(actionId).success) return deny("invalid_record");
    if (p.data.status !== "confirmed") return deny("proposal_inactive");
    if (a.data.decision !== "approved") return deny("approval_rejected");
    const payload = p.data.payload;
    if (requestFingerprint(payload) !== p.data.payloadHash || a.data.payloadHash !== p.data.payloadHash
      || a.data.proposalId !== payload.proposalId || a.data.proposalRevision !== payload.revision) return deny("proposal_changed");
    if (a.data.audience !== payload.audience || current.data.audience !== payload.audience
      || scopeKey(a.data.scope) !== scopeKey(payload.scope) || scopeKey(current.data.scope) !== scopeKey(payload.scope)
      || JSON.stringify(a.data.actor) !== JSON.stringify(current.data.actor)) return deny("context_changed");
    const nowMs = Date.parse(clock.data), expiresMs = Date.parse(a.data.expiresAt), issuedMs = Date.parse(a.data.issuedAt);
    if (issuedMs > nowMs || issuedMs >= expiresMs || expiresMs <= nowMs
      || Date.parse(payload.expiresAt) <= nowMs || expiresMs > Date.parse(payload.expiresAt)) return deny("approval_expired");
    if (!payload.actions.some(item => item.actionId === actionId)) return deny("action_missing");
    return { valid: true };
  }

  const receiptLinkSchema = z.object({
    contractVersion: z.literal(AI_PROPOSAL_RECEIPT_LINK_VERSION),
    taskId: id,
    proposalId: id,
    proposalRevision: revision,
    payloadHash: hash,
    approvalId: id,
    actionId: id,
    toolCode: id,
    toolVersion: id,
    target: z.object({ resourceType: targetResourceType, resourceId: id, version: id }).strict(),
    businessIdempotencyKey: id,
    stage: z.enum(['execution_reserved', 'core_committed', 'reconcile_required', 'failed_no_effect']),
    consumptionStatus: z.enum(['reserved', 'committed', 'unknown', 'failed_no_effect']),
    originalReceiptRef: coreReceiptRefSchema.nullable(),
    retryable: z.literal(false),
    nextAction: z.enum(['none', 'reconcile', 'revalidate_or_manual']),
    recordedAt: time
  }).strict();

  /** Verifies that an original receipt or unknown-reconcile record remains bound
   * to the exact confirmed proposal, approved payloadHash, task and target action. */
  function checkAiProposalReceiptLinkBinding(proposal: unknown, approval: unknown, receiptLink: unknown): AiProposalReceiptLinkCheckDraft {
    const fail = (reason: Extract<AiProposalReceiptLinkCheckDraft, { valid: false }>['reason']): AiProposalReceiptLinkCheckDraft => ({ valid: false, reason });
    const p = recordSchema.safeParse(proposal), a = approvalSchema.safeParse(approval), r = receiptLinkSchema.safeParse(receiptLink);
    if (!p.success || !a.success || !r.success) return fail('invalid_record');
    if (p.data.status !== 'confirmed') return fail('proposal_inactive');
    if (a.data.decision !== 'approved') return fail('approval_rejected');
    const payload = p.data.payload, link = r.data;
    if (requestFingerprint(payload) !== p.data.payloadHash || a.data.payloadHash !== p.data.payloadHash
      || link.payloadHash !== p.data.payloadHash || link.taskId !== payload.taskId
      || link.proposalId !== payload.proposalId || link.proposalRevision !== payload.revision
      || a.data.proposalId !== payload.proposalId || a.data.proposalRevision !== payload.revision
      || link.approvalId !== a.data.approvalId) return fail('binding_mismatch');
    const matchedAction = payload.actions.find(item => item.actionId === link.actionId);
    if (!matchedAction || matchedAction.toolCode !== link.toolCode || matchedAction.toolVersion !== link.toolVersion
      || matchedAction.target.resourceType !== link.target.resourceType
      || matchedAction.target.resourceId !== link.target.resourceId
      || matchedAction.target.version !== link.target.version) return fail('target_mismatch');
    const expectedStageByStatus: Record<typeof link.consumptionStatus, { stage: typeof link.stage; nextAction: typeof link.nextAction }> = {
      reserved: { stage: 'execution_reserved', nextAction: 'none' },
      committed: { stage: 'core_committed', nextAction: 'none' },
      unknown: { stage: 'reconcile_required', nextAction: 'reconcile' },
      failed_no_effect: { stage: 'failed_no_effect', nextAction: 'revalidate_or_manual' }
    };
    const expected = expectedStageByStatus[link.consumptionStatus];
    if (link.stage !== expected.stage || link.nextAction !== expected.nextAction) return fail('stage_status_mismatch');
    if (link.consumptionStatus === 'committed') {
      if (!link.originalReceiptRef) return fail('receipt_missing');
      const parsedTarget = parseNamespacedCoreProposalTarget(link.target.resourceType);
      if (parsedTarget && link.originalReceiptRef.coreId !== parsedTarget.coreId) return fail('target_mismatch');
    } else if (link.originalReceiptRef !== null) {
      return fail('receipt_unexpected');
    }
    return { valid: true };
  }

  return Object.freeze({ fingerprintAiProposalDraft, checkAiApprovalBindingDraft, checkAiProposalReceiptLinkBinding });
}
