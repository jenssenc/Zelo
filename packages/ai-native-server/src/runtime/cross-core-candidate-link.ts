/** Cross-Core two-tier candidate discovery, human confirmation promotion, and
 * active CollaborationMapping commit gate (AGW-04.3 / §12.5).
 * Never synthesizes ACL permissions, never leaks unauthorized target counts,
 * and fail-closes commit actions whenever only an unverified candidate exists. */
import { z } from 'zod';
import {
  AI_CANDIDATE_LINK_LIMITS,
  AI_CANDIDATE_LINK_VERSION,
  validateAiCandidateLinkDraft,
  type AiCandidateLinkConfirmationRequestDraft,
  type AiCandidateLinkConfirmationResultDraft,
  type AiCandidateLinkDraft,
  type AiCandidateLinkListResultDraft,
  type AiCrossCoreCommitMappingGateDraft,
  type AiCrossCoreObjectRefDraft
} from '@rental-os/platform-contracts/ai-candidate-link';

const coreIdSchema = z.string().min(1).max(64).regex(/^[a-z][a-z0-9-]*$/u);
const idSchema = z.string().min(1).max(191).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u);
const definitionIdSchema = z.string().min(1).max(128).regex(/^[a-z][a-z0-9._-]*$/u);
const positiveRevisionSchema = z.number().int().min(1).max(2_000_000_000);
const expectedRevisionSchema = z.number().int().min(0).max(1_999_999_999);
const reasonSchema = z.string().trim().min(1).max(AI_CANDIDATE_LINK_LIMITS.maxReasonLength);

const objectRefSchema = z.object({
  coreId: coreIdSchema,
  tenantId: idSchema,
  container: z.object({ type: idSchema, id: idSchema }).strict().optional(),
  objectType: idSchema,
  objectId: idSchema,
  revision: idSchema.optional()
}).strict();

const objectRefWithRevisionSchema = objectRefSchema.extend({ revision: idSchema }).strict();

const confirmationRequestSchema = z.object({
  contractVersion: z.literal(AI_CANDIDATE_LINK_VERSION),
  operationId: idSchema,
  expectedRevision: expectedRevisionSchema,
  existingMappingId: idSchema.optional(),
  candidateId: idSchema,
  definitionId: definitionIdSchema,
  definitionVersion: positiveRevisionSchema,
  sourceRef: objectRefWithRevisionSchema,
  targetRef: objectRefWithRevisionSchema,
  reason: reasonSchema
}).strict().superRefine((value, ctx) => {
  if (Boolean(value.existingMappingId) !== (value.expectedRevision > 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['expectedRevision'], message: 'New mapping starts at revision 0; update requires existingMappingId' });
  }
});

export interface CrossCoreLiveActor {
  tenantId: string;
  subjectId: string;
  audience: 'operator' | 'staff';
}

export interface CrossCoreObjectAccessDecision {
  allowed: boolean;
  /** Current authoritative revision returned by the owning Core, when allowed. */
  currentRevision?: string;
}

export interface CrossCoreObjectAccessPort {
  verifyObjectAccess(input: {
    actor: Readonly<CrossCoreLiveActor>;
    reference: Readonly<AiCrossCoreObjectRefDraft>;
    intent: 'read' | 'link' | 'execute';
    fields?: readonly string[];
  }): Promise<CrossCoreObjectAccessDecision>;
}

export interface CrossCoreCandidateDiscoveryPort {
  findCandidates(input: {
    actor: Readonly<CrossCoreLiveActor>;
    taskId: string;
    sourceRef: Readonly<AiCrossCoreObjectRefDraft>;
    definitionId: string;
    definitionVersion: number;
    cursor?: string;
    limit: number;
  }): Promise<{
    candidates: readonly AiCandidateLinkDraft[];
    hasMore: boolean;
    nextCursor: string | null;
  }>;
}

export interface FormalCollaborationMappingRecord {
  id: string;
  tenantId: string;
  definitionId: string;
  definitionVersion: number;
  revision: number;
  source: AiCrossCoreObjectRefDraft & { revision: string };
  target: AiCrossCoreObjectRefDraft & { revision: string };
  active: boolean;
}

export interface FormalCollaborationMappingPort {
  findMapping(input: {
    tenantId: string;
    definitionId: string;
    definitionVersion: number;
    sourceRef: Readonly<AiCrossCoreObjectRefDraft>;
    targetRef: Readonly<AiCrossCoreObjectRefDraft>;
    mappingId?: string;
  }): Promise<FormalCollaborationMappingRecord | null>;
  saveMapping(input: {
    actor: Readonly<CrossCoreLiveActor>;
    operationId: string;
    id?: string;
    expectedRevision: number;
    definitionId: string;
    definitionVersion: number;
    source: AiCrossCoreObjectRefDraft & { revision: string };
    target: AiCrossCoreObjectRefDraft & { revision: string };
    active: true;
    reason: string;
  }): Promise<
    | { status: 'saved'; mapping: FormalCollaborationMappingRecord; replayed: boolean }
    | { status: 'unknown' }
    | { status: 'conflict'; kind: 'revision_conflict' | 'idempotency_conflict' }
  >;
}

export interface CrossCoreCandidateLinkPorts {
  discovery: CrossCoreCandidateDiscoveryPort;
  accessByCore: Readonly<Record<string, CrossCoreObjectAccessPort>>;
  mappings: FormalCollaborationMappingPort;
}

function sameObjectIdentity(a: Readonly<AiCrossCoreObjectRefDraft>, b: Readonly<AiCrossCoreObjectRefDraft>): boolean {
  return a.coreId === b.coreId
    && a.tenantId === b.tenantId
    && a.objectType === b.objectType
    && a.objectId === b.objectId
    && (a.container?.type ?? null) === (b.container?.type ?? null)
    && (a.container?.id ?? null) === (b.container?.id ?? null);
}

/** Coordinates exploratory read-only CandidateLinks, human-confirmed promotion
 * to formal CollaborationMappings, and hard commit-time mapping gates. */
export function createCrossCoreCandidateLinkCoordinator(ports: CrossCoreCandidateLinkPorts) {
  if (!ports || typeof ports.discovery?.findCandidates !== 'function'
    || !ports.accessByCore || typeof ports.mappings?.findMapping !== 'function'
    || typeof ports.mappings?.saveMapping !== 'function') {
    throw new TypeError('Missing required cross-Core candidate link ports');
  }

  const resolveAccessPort = (coreId: string): CrossCoreObjectAccessPort | null => {
    if (!Object.prototype.hasOwnProperty.call(ports.accessByCore, coreId)) return null;
    const port = ports.accessByCore[coreId];
    return typeof port?.verifyObjectAccess === 'function' ? port : null;
  };

  /** Analysis-only read path. Re-checks live ACLs on both source and target Cores
   * per candidate; unauthorized items are silently dropped without leaking counts. */
  async function discoverCandidates(input: {
    actor: Readonly<CrossCoreLiveActor>;
    taskId: string;
    sourceRef: Readonly<AiCrossCoreObjectRefDraft>;
    definitionId: string;
    definitionVersion: number;
    cursor?: string;
    limit?: number;
  }): Promise<AiCandidateLinkListResultDraft> {
    const parsedSource = objectRefSchema.safeParse(input.sourceRef);
    const limit = Math.min(Math.max(1, Math.trunc(input.limit ?? 20)), AI_CANDIDATE_LINK_LIMITS.maxCandidatesPerPage);
    if (!parsedSource.success || parsedSource.data.tenantId !== input.actor.tenantId
      || !idSchema.safeParse(input.taskId).success
      || !definitionIdSchema.safeParse(input.definitionId).success
      || !positiveRevisionSchema.safeParse(input.definitionVersion).success) {
      throw new Error('AI_INVALID_CANDIDATE_DISCOVERY_REQUEST');
    }

    const sourcePort = resolveAccessPort(parsedSource.data.coreId);
    if (!sourcePort) throw new Error('AI_CROSS_CORE_AUTHORITY_UNAVAILABLE');
    const sourceAccess = await sourcePort.verifyObjectAccess({
      actor: input.actor,
      reference: parsedSource.data,
      intent: 'read'
    });
    if (!sourceAccess.allowed) throw new Error('AI_SOURCE_OBJECT_ACCESS_DENIED');

    const rawPage = await ports.discovery.findCandidates({
      actor: input.actor,
      taskId: input.taskId,
      sourceRef: parsedSource.data,
      definitionId: input.definitionId,
      definitionVersion: input.definitionVersion,
      cursor: input.cursor,
      limit
    });

    const visible: AiCandidateLinkDraft[] = [];
    for (const candidate of rawPage.candidates.slice(0, AI_CANDIDATE_LINK_LIMITS.maxCandidatesPerPage)) {
      if (!validateAiCandidateLinkDraft(candidate)) continue;
      if (candidate.tenantId !== input.actor.tenantId || candidate.taskId !== input.taskId
        || candidate.definitionId !== input.definitionId || candidate.definitionVersion !== input.definitionVersion
        || !sameObjectIdentity(candidate.sourceRef, parsedSource.data)) continue;

      const targetPort = resolveAccessPort(candidate.targetRef.coreId);
      if (!targetPort) continue;

      const sourceFields = candidate.evidenceFields.filter(f => f.side === 'source' || f.side === 'both').map(f => f.fieldName);
      const targetFields = candidate.evidenceFields.filter(f => f.side === 'target' || f.side === 'both').map(f => f.fieldName);
      const [recheckedSource, targetAccess] = await Promise.all([
        sourcePort.verifyObjectAccess({ actor: input.actor, reference: candidate.sourceRef, intent: 'read', fields: sourceFields }),
        targetPort.verifyObjectAccess({ actor: input.actor, reference: candidate.targetRef, intent: 'read', fields: targetFields })
      ]);
      if (!recheckedSource.allowed || !targetAccess.allowed) continue;

      visible.push(structuredClone({
        ...candidate,
        status: 'unverified_candidate' as const,
        sourceRef: recheckedSource.currentRevision ? { ...candidate.sourceRef, revision: recheckedSource.currentRevision } : candidate.sourceRef,
        targetRef: targetAccess.currentRevision ? { ...candidate.targetRef, revision: targetAccess.currentRevision } : candidate.targetRef
      }));
    }

    const partial = rawPage.hasMore || rawPage.nextCursor !== null || rawPage.candidates.length > AI_CANDIDATE_LINK_LIMITS.maxCandidatesPerPage;
    return {
      contractVersion: AI_CANDIDATE_LINK_VERSION,
      coverage: partial ? 'partial' : 'complete',
      nextCursor: partial ? rawPage.nextCursor : null,
      candidates: visible
    };
  }

  /** Promotes a candidate link into a formal CollaborationMapping ONLY on explicit
   * human confirmation with operationId + expectedRevision and live dual-Core ACL checks. */
  async function confirmCandidateToMapping(input: {
    actor: Readonly<CrossCoreLiveActor>;
    request: unknown;
  }): Promise<AiCandidateLinkConfirmationResultDraft> {
    const parsed = confirmationRequestSchema.safeParse(input.request);
    if (!parsed.success) {
      const opId = typeof (input.request as { operationId?: unknown })?.operationId === 'string'
        ? (input.request as { operationId: string }).operationId : 'invalid';
      return { status: 'rejected', operationId: opId, reason: 'invalid_request' };
    }
    const req: AiCandidateLinkConfirmationRequestDraft = parsed.data;
    if (req.sourceRef.tenantId !== input.actor.tenantId || req.targetRef.tenantId !== input.actor.tenantId) {
      return { status: 'rejected', operationId: req.operationId, reason: 'tenant_mismatch' };
    }
    if (req.sourceRef.coreId === req.targetRef.coreId) {
      return { status: 'rejected', operationId: req.operationId, reason: 'same_core_unsupported' };
    }

    const sourcePort = resolveAccessPort(req.sourceRef.coreId);
    const targetPort = resolveAccessPort(req.targetRef.coreId);
    if (!sourcePort || !targetPort) {
      return { status: 'rejected', operationId: req.operationId, reason: 'authority_unavailable' };
    }

    const [sourceAccess, targetAccess] = await Promise.all([
      sourcePort.verifyObjectAccess({ actor: input.actor, reference: req.sourceRef, intent: 'link' }),
      targetPort.verifyObjectAccess({ actor: input.actor, reference: req.targetRef, intent: 'link' })
    ]);
    if (!sourceAccess.allowed) return { status: 'rejected', operationId: req.operationId, reason: 'source_access_denied' };
    if (!targetAccess.allowed) return { status: 'rejected', operationId: req.operationId, reason: 'target_access_denied' };

    const saved = await ports.mappings.saveMapping({
      actor: input.actor,
      operationId: req.operationId,
      id: req.existingMappingId,
      expectedRevision: req.expectedRevision,
      definitionId: req.definitionId,
      definitionVersion: req.definitionVersion,
      source: { ...req.sourceRef, revision: sourceAccess.currentRevision ?? req.sourceRef.revision },
      target: { ...req.targetRef, revision: targetAccess.currentRevision ?? req.targetRef.revision },
      active: true,
      reason: req.reason
    });

    if (saved.status === 'unknown') {
      return { status: 'unknown', operationId: req.operationId, retryable: false, nextAction: 'reconcile' };
    }
    if (saved.status === 'conflict') {
      return { status: 'rejected', operationId: req.operationId, reason: saved.kind };
    }
    return {
      status: 'confirmed',
      operationId: req.operationId,
      mappingId: saved.mapping.id,
      mappingRevision: saved.mapping.revision,
      active: true,
      replayed: saved.replayed
    };
  }

  /** Hard commit-path gate: refuses any cross-Core write unless an active,
   * exact-matching formal CollaborationMapping exists and both sides pass live ACL. */
  async function assertActiveCollaborationMappingForCommit(input: {
    actor: Readonly<CrossCoreLiveActor>;
    definitionId: string;
    definitionVersion: number;
    sourceRef: Readonly<AiCrossCoreObjectRefDraft>;
    targetRef: Readonly<AiCrossCoreObjectRefDraft>;
    mappingId?: string;
    /** Explicit guard against callers accidentally passing an exploratory candidate link. */
    candidateStatus?: 'unverified_candidate';
  }): Promise<AiCrossCoreCommitMappingGateDraft> {
    if (input.candidateStatus === 'unverified_candidate' && !input.mappingId) {
      return { allowed: false, reason: 'unverified_candidate_only' };
    }
    const parsedSource = objectRefSchema.safeParse(input.sourceRef);
    const parsedTarget = objectRefSchema.safeParse(input.targetRef);
    if (!parsedSource.success || !parsedTarget.success
      || !definitionIdSchema.safeParse(input.definitionId).success
      || !positiveRevisionSchema.safeParse(input.definitionVersion).success) {
      return { allowed: false, reason: 'invalid_request' };
    }
    if (parsedSource.data.tenantId !== input.actor.tenantId || parsedTarget.data.tenantId !== input.actor.tenantId) {
      return { allowed: false, reason: 'tenant_mismatch' };
    }
    if (parsedSource.data.coreId === parsedTarget.data.coreId) {
      return { allowed: false, reason: 'same_core_unsupported' };
    }

    const sourcePort = resolveAccessPort(parsedSource.data.coreId);
    const targetPort = resolveAccessPort(parsedTarget.data.coreId);
    if (!sourcePort || !targetPort) {
      return { allowed: false, reason: 'authority_unavailable' };
    }

    const mapping = await ports.mappings.findMapping({
      tenantId: input.actor.tenantId,
      definitionId: input.definitionId,
      definitionVersion: input.definitionVersion,
      sourceRef: parsedSource.data,
      targetRef: parsedTarget.data,
      mappingId: input.mappingId
    });
    if (!mapping) {
      return { allowed: false, reason: input.candidateStatus === 'unverified_candidate' ? 'unverified_candidate_only' : 'mapping_missing' };
    }
    if (mapping.tenantId !== input.actor.tenantId
      || mapping.definitionId !== input.definitionId
      || mapping.definitionVersion !== input.definitionVersion
      || !sameObjectIdentity(mapping.source, parsedSource.data)
      || !sameObjectIdentity(mapping.target, parsedTarget.data)) {
      return { allowed: false, reason: 'mapping_reference_mismatch' };
    }
    if (!mapping.active) {
      return { allowed: false, reason: 'mapping_inactive' };
    }

    const [sourceAccess, targetAccess] = await Promise.all([
      sourcePort.verifyObjectAccess({ actor: input.actor, reference: mapping.source, intent: 'execute' }),
      targetPort.verifyObjectAccess({ actor: input.actor, reference: mapping.target, intent: 'execute' })
    ]);
    if (!sourceAccess.allowed) return { allowed: false, reason: 'source_access_denied' };
    if (!targetAccess.allowed) return { allowed: false, reason: 'target_access_denied' };

    return {
      allowed: true,
      mappingId: mapping.id,
      mappingRevision: mapping.revision,
      definitionId: mapping.definitionId,
      definitionVersion: mapping.definitionVersion,
      sourceRef: structuredClone(mapping.source),
      targetRef: structuredClone(mapping.target)
    };
  }

  return Object.freeze({
    discoverCandidates,
    confirmCandidateToMapping,
    assertActiveCollaborationMappingForCommit
  });
}
